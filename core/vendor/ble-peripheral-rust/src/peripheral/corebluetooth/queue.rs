// StudyDocs: phần xếp hàng không phụ thuộc vào đối tượng CoreBluetooth.
use std::collections::HashMap;
use tokio::sync::{mpsc::Sender, watch};

// Cùng đơn vị byte giá trị ở cả lúc đăng ký, nhận hello và gửi notify.
pub(super) fn payload(length: usize) -> usize {
    length.clamp(20, 512)
}

#[derive(Default)]
pub(super) struct Subscribers(HashMap<String, usize>);

impl Subscribers {
    pub(super) fn update(&mut self, id: &str, length: Option<usize>) -> Option<usize> {
        match length {
            Some(n) => self.0.insert(id.to_owned(), payload(n)),
            None => self.0.remove(id),
        };
        self.0.values().copied().min()
    }
}

pub(super) fn enqueue<T, E>(
    sender: &Sender<T>,
    count: usize,
    full: E,
    items: impl Iterator<Item = Result<T, E>>,
) -> Result<(), E> {
    // Đặt chỗ trước khi sao chép. Lỗi ở bất cứ vị trí nào cũng trả lại toàn bộ chỗ.
    let slots = sender.try_reserve_many(count).map_err(|_| full)?;
    let batch = items.collect::<Result<Vec<_>, _>>()?;
    for (slot, item) in slots.zip(batch) {
        slot.send(item);
    }
    Ok(())
}

pub(super) async fn send_when_ready(ready: &watch::Sender<()>, mut send: impl FnMut() -> bool) {
    // Đăng ký trước khi gửi để không mất callback đến ngay trong updateValue.
    // Mỗi mẩu có receiver mới nên không dùng nhầm tín hiệu của mẩu trước.
    let mut rx = ready.subscribe();
    while !send() {
        if rx.changed().await.is_err() {
            break;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::sync::mpsc;

    #[test]
    fn limit_tracks_subscriptions_before_hello() {
        let mut all = Subscribers::default();
        assert_eq!(all.update("A", Some(244)), Some(244));
        assert_eq!(all.update("B", Some(182)), Some(182));
        assert_eq!(all.update("C", Some(0)), Some(20));
        assert_eq!(all.update("C", Some(512)), Some(182));
        assert_eq!(all.update("B", None), Some(244));
        assert_eq!(all.update("A", None), Some(512));
        assert_eq!(all.update("C", None), None);
    }

    #[test]
    fn reject_whole_batch_and_preserve_order() {
        let (tx, mut rx) = mpsc::channel(3);
        let put = |items: Vec<Result<u8, u8>>| enqueue(&tx, items.len(), 9, items.into_iter());
        assert_eq!(put(vec![Ok(1), Err(2), Ok(3)]), Err(2));
        assert_eq!(tx.capacity(), 3);
        put(vec![Ok(4), Ok(5)]).unwrap();
        assert_eq!(put(vec![Ok(6), Ok(7)]), Err(9));
        assert_eq!(rx.try_recv(), Ok(4));
        assert_eq!(rx.try_recv(), Ok(5));
        assert!(rx.try_recv().is_err());
        drop(rx);
        assert_eq!(put(vec![Ok(8)]), Err(9));
    }

    #[tokio::test]
    async fn retry_only_after_ready_even_if_callback_is_immediate() {
        use std::cell::Cell;
        let ready = watch::channel(()).0;
        ready.send_replace(());
        let attempts = Cell::new(0);
        let sending = send_when_ready(&ready, || {
            let n = attempts.get() + 1;
            attempts.set(n);
            if n == 2 {
                ready.send_replace(());
            }
            n == 3
        });
        tokio::pin!(sending);
        tokio::select! {
            biased;
            _ = &mut sending => panic!("Gửi lại trước callback"),
            _ = std::future::ready(()) => {}
        }
        assert_eq!(attempts.get(), 1);
        ready.send_replace(());
        tokio::time::timeout(std::time::Duration::from_secs(1), sending)
            .await
            .unwrap();
        assert_eq!(attempts.get(), 3);
    }
}

//! Định dạng trên đường Bluetooth: cắt thông điệp thành mẩu nhỏ, ghép lại, kiểm CRC, xếp hàng gửi.
//! Phải khớp với `src/client/net.js`.
//! Mẩu: [id u16 BE][phòng u16 BE][cờ u8][dữ liệu]. Cuối mỗi thông điệp có CRC32 (BE).
//! Làn nặng (BULK, thông điệp >= 2 KB): sau 5 byte đầu, mỗi mẩu mang thêm [mã u16][vị trí u32][tổng u32].
//! Nó được gửi xen kẽ với làn thường để mọi người vẫn gõ được trong lúc một tấm ảnh đang đi, và nhờ có
//! vị trí nên bên nhận chỉ xin lại đúng các đoạn bị mất (lệnh `miss`) thay vì cả tấm ảnh.
use crate::lock::{Key, EXTRA};
use std::collections::{HashMap, VecDeque};
use std::time::{Duration, Instant};

pub const BROADCAST: u16 = 0xffff;
pub const FILES: u16 = 0xfffe; // phòng dành riêng cho các mẩu tệp đính kèm, không phải tài liệu nào
const FIRST: u8 = 1;
const LAST: u8 = 2;
const BULK: u8 = 4;
pub const BULK_MIN: usize = 2048;
const HEAD: usize = 5;
const BULK_HEAD: usize = 10;
const KEEP_SENT: usize = 12; // số thông điệp nặng giữ lại để gửi bù
const ASK_AGAIN: Duration = Duration::from_millis(1500);
pub type Ranges = Vec<(usize, usize)>;
const MAX_MSG: usize = 64 * 1024 * 1024;

pub const MSG_SYNC: u64 = 0;
pub const MSG_AWARENESS: u64 = 1;
pub const STEP1: u64 = 0;
pub const STEP2: u64 = 1;
pub const UPDATE: u64 = 2;

pub fn room_hash(name: &str) -> u16 {
    let h = name.bytes().fold(0x811c9dc5u32, |h, c| (h ^ c as u32).wrapping_mul(0x01000193));
    match (h ^ (h >> 16)) as u16 {
        0 | BROADCAST | FILES => 1,
        h => h,
    }
}

// ---------- varint của lib0 ----------
pub fn put_uint(out: &mut Vec<u8>, mut n: u64) {
    while n > 0x7f {
        out.push(0x80 | (n & 0x7f) as u8);
        n >>= 7;
    }
    out.push(n as u8);
}
pub fn put_bytes(out: &mut Vec<u8>, b: &[u8]) {
    put_uint(out, b.len() as u64);
    out.extend_from_slice(b);
}
pub fn get_uint(b: &mut &[u8]) -> Option<u64> {
    let (mut n, mut shift) = (0u64, 0);
    loop {
        let (&x, rest) = b.split_first()?;
        *b = rest;
        n |= ((x & 0x7f) as u64).checked_shl(shift)?;
        if x < 0x80 {
            return Some(n);
        }
        shift += 7;
    }
}
pub fn get_bytes<'a>(b: &mut &'a [u8]) -> Option<&'a [u8]> {
    let n = get_uint(b)? as usize;
    if n > b.len() {
        return None;
    }
    let (a, rest) = b.split_at(n);
    *b = rest;
    Some(a)
}
pub fn sync_msg(kind: u64, payload: &[u8]) -> Vec<u8> {
    let mut m = vec![MSG_SYNC as u8, kind as u8];
    put_bytes(&mut m, payload);
    m
}

// ---------- Hàng đợi gửi ----------
struct Item {
    id: u16,
    room: u16,
    msg: Vec<u8>,
    plain: bool,        // lúc bắt tay thì chưa mã hoá
    bulk: Option<Bulk>, // có giá trị = thông điệp nặng đã bắt đầu gửi
    pos: usize,
}
impl Item {
    /// đi làn thường? (đã gửi dở thì giữ nguyên làn, vì CRC vừa nối thêm có thể làm nó vượt ngưỡng)
    fn light(&self) -> bool {
        self.bulk.is_none() && (self.pos > 0 || self.msg.len() < BULK_MIN)
    }
}
struct Bulk {
    mid: u16,
    body: std::sync::Arc<Vec<u8>>,
    todo: VecDeque<(usize, usize)>,
}

#[derive(Default)]
pub struct Outbox {
    items: VecDeque<Item>,
    sent: VecDeque<(u16, u16, std::sync::Arc<Vec<u8>>)>, // (mã, phòng, nội dung)
    next_mid: u16,
    pub key: Option<(std::sync::Arc<Key>, u8)>, // phòng có mật khẩu: khoá và hướng gửi
    pub progress: Option<(usize, usize)>,
}

fn pack(key: &Option<(std::sync::Arc<Key>, u8)>, room: u16, plain: bool, msg: &[u8]) -> Vec<u8> {
    let mut b = match key {
        Some((k, dir)) if !plain => k.seal(*dir, room, msg),
        _ => msg.to_vec(),
    };
    b.extend_from_slice(&crc32fast::hash(&b).to_be_bytes());
    b
}
fn update_of(msg: &[u8]) -> Option<&[u8]> {
    let mut b = msg;
    (get_uint(&mut b)? == MSG_SYNC && get_uint(&mut b)? == UPDATE).then(|| get_bytes(&mut b))?
}

impl Outbox {
    pub fn push(&mut self, id: u16, room: u16, msg: Vec<u8>) {
        if let Some(last) = self.items.back_mut().filter(|l| l.id == id && l.room == room && room != 0 && l.pos == 0 && l.bulk.is_none() && !l.plain) {
            // vị trí con trỏ: chỉ cần cái mới nhất (chỉ gộp khi cùng một người, tức cùng nội dung ngoài trạng thái)
            if last.msg[0] == 1 && msg[0] == 1 && same_single_client(&last.msg, &msg) {
                last.msg = msg;
                return;
            }
            // các lần gõ đang chờ: gộp thành một cập nhật
            if last.msg.len() < BULK_MIN && msg.len() < BULK_MIN {
                if let (Some(a), Some(b)) = (update_of(&last.msg), update_of(&msg)) {
                    if let Ok(m) = yrs::merge_updates_v1([a, b]) {
                        last.msg = sync_msg(UPDATE, &m);
                        return;
                    }
                }
            }
        }
        self.items.push_back(Item { id, room, msg, plain: false, bulk: None, pos: 0 });
    }
    /// Lời bắt tay, gửi nguyên văn kể cả khi phòng có khoá
    pub fn push_plain(&mut self, id: u16, msg: Vec<u8>) {
        self.items.push_back(Item { id, room: 0, msg, plain: true, bulk: None, pos: 0 });
    }

    /// Đang có hàng nặng riêng cho máy này trong phòng này (đừng gửi lặp lại khi nó hỏi đồng bộ lần nữa)
    pub fn has_bulk(&self, id: u16, room: u16) -> bool {
        self.items.iter().any(|i| i.id == id && i.room == room && !i.light())
    }
    pub fn clear(&mut self) {
        *self = Self { key: self.key.take(), ..Self::default() };
    }
    pub fn drop_for(&mut self, id: u16) {
        self.items.retain(|i| i.id != id);
        if !self.items.iter().any(|i| i.bulk.is_some()) {
            self.progress = None;
        }
    }

    /// Máy `id` xin lại các đoạn bị mất. false = không còn giữ thông điệp đó nữa.
    pub fn resend(&mut self, id: u16, mid: u16, missing: &[(usize, usize)]) -> bool {
        if self.items.iter().any(|i| i.bulk.as_ref().is_some_and(|b| b.mid == mid)) {
            return true; // vẫn đang gửi, chưa cần bù
        }
        let Some((_, room, body)) = self.sent.iter().find(|s| s.0 == mid) else { return false };
        let todo: VecDeque<_> = missing.iter().filter(|(a, b)| a < b && *b <= body.len()).copied().collect();
        if !todo.is_empty() {
            self.items.push_back(Item { id, room: *room, msg: vec![], plain: false, bulk: Some(Bulk { mid, body: body.clone(), todo }), pos: 0 });
        }
        true
    }

    pub fn next_chunk(&mut self, size: usize) -> Option<Vec<u8>> {
        let size = size.max(20);
        let at = self.items.iter().position(Item::light).unwrap_or(0);
        let it = self.items.get_mut(at)?;
        let mut c = Vec::with_capacity(size);
        c.extend_from_slice(&it.id.to_be_bytes());
        c.extend_from_slice(&it.room.to_be_bytes());
        if it.light() {
            // làn thường
            if it.pos == 0 {
                it.msg = pack(&self.key, it.room, it.plain, &it.msg);
            }
            let end = (it.pos + size - HEAD).min(it.msg.len());
            let done = end == it.msg.len();
            c.push(if it.pos == 0 { FIRST } else { 0 } | if done { LAST } else { 0 });
            c.extend_from_slice(&it.msg[it.pos..end]);
            it.pos = end;
            if done {
                self.items.remove(at);
            }
            return Some(c);
        }
        if it.bulk.is_none() {
            let body = std::sync::Arc::new(pack(&self.key, it.room, it.plain, &it.msg));
            self.next_mid = self.next_mid.wrapping_add(1);
            self.sent.push_back((self.next_mid, it.room, body.clone()));
            if self.sent.len() > KEEP_SENT {
                self.sent.pop_front();
            }
            it.bulk = Some(Bulk { mid: self.next_mid, todo: [(0, body.len())].into(), body });
        }
        let b = it.bulk.as_mut()?;
        let (from, to) = b.todo.pop_front()?;
        let end = (from + size - HEAD - BULK_HEAD).min(to);
        if end < to {
            b.todo.push_front((end, to));
        }
        let done = b.todo.is_empty();
        c.push(BULK | if from == 0 { FIRST } else { 0 } | if done { LAST } else { 0 });
        c.extend_from_slice(&b.mid.to_be_bytes());
        c.extend_from_slice(&(from as u32).to_be_bytes());
        c.extend_from_slice(&(b.body.len() as u32).to_be_bytes());
        c.extend_from_slice(&b.body[from..end]);
        self.progress = (!done).then_some((end, b.body.len()));
        if done {
            self.items.remove(at);
        }
        Some(c)
    }
}

fn same_single_client(a: &[u8], b: &[u8]) -> bool {
    let one = |m: &[u8]| -> Option<u64> {
        let mut m = m;
        get_uint(&mut m)?;
        let mut u = get_bytes(&mut m)?;
        (get_uint(&mut u)? == 1).then(|| get_uint(&mut u))?
    };
    matches!((one(a), one(b)), (Some(x), Some(y)) if x == y)
}

// ---------- Ghép mẩu ----------
struct Partial {
    room: u16,
    buf: Vec<u8>,
}
struct BulkIn {
    room: u16,
    buf: Vec<u8>,
    have: Ranges, // các đoạn đã nhận, xếp tăng dần, không chồng nhau
    touched: Instant,
    asked: Instant,
}
/// `from` = bên gửi: mã phiên của khách (khi là chủ phòng), hoặc 0 (khi là khách, chỉ có một chủ phòng)
#[derive(Default)]
pub struct Inbox {
    parts: HashMap<u16, Partial>,
    bulk: HashMap<(u16, u16), BulkIn>,
    done: VecDeque<(u16, u16)>,
}
#[derive(Debug, PartialEq)]
pub enum Got {
    None,
    Message { id: u16, room: u16, msg: Vec<u8> },
    Broken { id: u16, room: u16 },
    Missing { from: u16, mid: u16, ranges: Ranges },
}

pub fn address(c: &[u8]) -> Option<(u16, u16)> {
    (c.len() >= HEAD).then(|| (u16::from_be_bytes([c[0], c[1]]), u16::from_be_bytes([c[2], c[3]])))
}
fn open_sealed(id: u16, room: u16, mut msg: Vec<u8>) -> Got {
    if msg.len() > 4 {
        let crc = msg.split_off(msg.len() - 4);
        if crc32fast::hash(&msg).to_be_bytes()[..] == crc[..] {
            return Got::Message { id, room, msg };
        }
    }
    Got::Broken { id, room }
}
impl BulkIn {
    fn add(&mut self, a: usize, b: usize) {
        self.have.push((a, b));
        self.have.sort_unstable();
        let mut out: Ranges = Vec::with_capacity(self.have.len());
        for &(a, b) in &self.have {
            match out.last_mut() {
                Some(l) if a <= l.1 => l.1 = l.1.max(b),
                _ => out.push((a, b)),
            }
        }
        self.have = out;
    }
    fn missing(&self) -> Ranges {
        let mut at = 0;
        let mut out = vec![];
        for &(a, b) in &self.have {
            if a > at {
                out.push((at, a));
            }
            at = b;
        }
        if at < self.buf.len() {
            out.push((at, self.buf.len()));
        }
        out.truncate(40); // đủ nhỏ để lệnh xin bù đi theo làn thường
        out
    }
}

impl Inbox {
    pub fn feed(&mut self, from: u16, c: &[u8]) -> Got {
        let Some((id, room)) = address(c) else { return Got::None };
        let (flags, data) = (c[4], &c[HEAD..]);
        if flags & BULK != 0 {
            return self.feed_bulk(from, id, room, flags, data);
        }
        if flags & FIRST != 0 {
            self.parts.insert(id, Partial { room, buf: vec![] });
        }
        let Some(p) = self.parts.get_mut(&id) else { return Got::None };
        // mẩu của phòng khác chen vào = mất mẩu đầu/cuối ở giữa
        if p.room != room || p.buf.len() > BULK_MIN + 4 + EXTRA {
            self.parts.remove(&id);
            return Got::Broken { id, room };
        }
        p.buf.extend_from_slice(data);
        if flags & LAST == 0 {
            return Got::None;
        }
        open_sealed(id, room, self.parts.remove(&id).unwrap().buf)
    }

    fn feed_bulk(&mut self, from: u16, id: u16, room: u16, flags: u8, data: &[u8]) -> Got {
        let Some((h, data)) = data.split_first_chunk::<BULK_HEAD>() else { return Got::None };
        let mid = u16::from_be_bytes([h[0], h[1]]);
        let at = u32::from_be_bytes([h[2], h[3], h[4], h[5]]) as usize;
        let total = u32::from_be_bytes([h[6], h[7], h[8], h[9]]) as usize;
        let key = (from, mid);
        if total > MAX_MSG || at + data.len() > total || self.done.contains(&key) {
            return Got::None;
        }
        let now = Instant::now();
        let fresh = || BulkIn { room, buf: vec![0; total], have: vec![], touched: now, asked: now - ASK_AGAIN };
        let b = self.bulk.entry(key).or_insert_with(fresh);
        if b.buf.len() != total || b.room != room {
            *b = fresh(); // mã bị dùng lại
        }
        b.buf[at..at + data.len()].copy_from_slice(data);
        b.add(at, at + data.len());
        b.touched = now;
        if b.have == [(0, total)] {
            let b = self.bulk.remove(&key).unwrap();
            self.done.push_back(key);
            if self.done.len() > 32 {
                self.done.pop_front();
            }
            return open_sealed(id, room, b.buf);
        }
        if flags & LAST != 0 && b.asked.elapsed() >= ASK_AGAIN {
            b.asked = now;
            return Got::Missing { from, mid, ranges: b.missing() };
        }
        Got::None
    }

    /// Gọi đều đặn: những thông điệp nặng im lặng quá lâu mà chưa đủ thì xin bù
    pub fn stalled(&mut self) -> Vec<(u16, u16, Ranges)> {
        self.bulk.retain(|_, b| b.touched.elapsed() < Duration::from_secs(30));
        let late = self.bulk.iter_mut().filter(|(_, b)| b.touched.elapsed() >= ASK_AGAIN && b.asked.elapsed() >= ASK_AGAIN);
        late.map(|((from, mid), b)| {
            b.asked = Instant::now();
            (*from, *mid, b.missing())
        })
        .collect()
    }
    /// Bên gửi không còn giữ: bỏ, trả về phòng để hỏi đồng bộ lại
    pub fn give_up(&mut self, from: u16, mid: u16) -> Option<u16> {
        self.bulk.remove(&(from, mid)).map(|b| b.room)
    }
    pub fn progress(&self) -> Option<(usize, usize)> {
        self.bulk.values().next().map(|b| (b.have.iter().map(|(a, b)| b - a).sum(), b.buf.len()))
    }
    pub fn drop_for(&mut self, id: u16) {
        self.parts.remove(&id);
        self.bulk.retain(|k, _| k.0 != id);
        self.done.retain(|k| k.0 != id);
    }
    pub fn clear(&mut self) {
        *self = Self::default();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn drain(o: &mut Outbox, size: usize) -> Vec<Vec<u8>> {
        std::iter::from_fn(|| o.next_chunk(size)).collect()
    }

    #[test]
    fn hash_matches_js() {
        // giá trị lấy từ roomHash() trong net.js
        assert_eq!(room_hash("dbg1"), 52760);
        assert_eq!(room_hash("abc-XYZ_09"), 54880);
    }

    #[test]
    fn roundtrip_every_size() {
        for size in [20, 180, 244] {
            for len in [1, 14, 15, 16, 171, 175, 2047, 2048, 2049, 100_000] {
                let msg: Vec<u8> = (0..len).map(|i| 2 + (i * 7 % 250) as u8).collect();
                let mut o = Outbox::default();
                o.push(9, 77, msg.clone());
                let mut i = Inbox::default();
                let chunks = drain(&mut o, size);
                assert!(chunks.iter().all(|c| c.len() <= size));
                let got: Vec<Got> = chunks.iter().map(|c| i.feed(0, c)).filter(|g| *g != Got::None).collect();
                assert_eq!(got, vec![Got::Message { id: 9, room: 77, msg }], "size {size} len {len}");
            }
        }
    }

    #[test]
    fn typing_passes_an_image_in_flight() {
        let mut o = Outbox::default();
        let mut i = Inbox::default();
        let image = vec![7u8; 50_000];
        o.push(BROADCAST, 5, image.clone());
        for _ in 0..10 {
            assert_eq!(i.feed(0, &o.next_chunk(180).unwrap()), Got::None);
        }
        assert!(i.progress().unwrap().1 > 50_000);
        o.push(BROADCAST, 5, b"\x02go".to_vec());
        assert_eq!(i.feed(0, &o.next_chunk(180).unwrap()), Got::Message { id: BROADCAST, room: 5, msg: b"\x02go".to_vec() });
        let rest: Vec<Got> = drain(&mut o, 180).iter().map(|c| i.feed(0, c)).filter(|g| *g != Got::None).collect();
        assert_eq!(rest, vec![Got::Message { id: BROADCAST, room: 5, msg: image }]);
    }

    #[test]
    fn only_lost_pieces_are_sent_again() {
        let msg: Vec<u8> = (0..60_000).map(|i| (i % 251) as u8).collect();
        let mut o = Outbox::default();
        o.push(BROADCAST, 2, msg.clone());
        let mut i = Inbox::default();
        let (mut total, mut got) = (0, Got::None);
        for (n, c) in drain(&mut o, 180).iter().enumerate() {
            total += 1;
            if n % 50 != 3 {
                got = i.feed(0, c);
            }
        }
        let Got::Missing { mid, ranges, .. } = got else { panic!("{got:?}") };
        assert!(o.resend(7, mid, &ranges));
        let again = drain(&mut o, 180);
        assert!(again.len() < total / 20, "gửi bù {} / {total}", again.len());
        let got = again.iter().map(|c| i.feed(0, c)).last().unwrap();
        assert_eq!(got, Got::Message { id: 7, room: 2, msg });
        assert_eq!(i.feed(0, &again[0]), Got::None); // mẩu trùng sau khi đã xong
        assert!(!o.resend(7, mid.wrapping_add(9), &[(0, 5)]));
        assert!(o.resend(7, mid, &[(5, 1), (0, usize::MAX)]));
        assert!(o.next_chunk(180).is_none());
    }

    #[test]
    fn garbage_does_not_panic() {
        let mut i = Inbox::default();
        for n in 0..40u8 {
            for f in 0..8 {
                let mut c = vec![0, 1, 0, 2, f];
                c.extend(std::iter::repeat_n(n, n as usize));
                i.feed(0, &c);
            }
        }
        assert_eq!(get_uint(&mut &[0xff; 12][..]), None);
        assert_eq!(get_bytes(&mut &[200, 1, 5][..]), None);
    }
}

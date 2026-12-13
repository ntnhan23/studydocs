//! Đường truyền: Bluetooth LE thật, hoặc "bus" giả lập qua WebSocket để kiểm thử trên một máy.
//! Chủ phòng = peripheral (ble-peripheral-rust). Khách = central (btleplug).
use crate::hub::Role;
use crate::lock::{self, Key};
use crate::mesh::{self, Crew};
use crate::wire::{chunk_for, is_bulk, is_bulk_end, Got, Inbox, Outbox};
use crate::App;
use ble_peripheral_rust::gatt::characteristic::Characteristic as LocalChar;
use ble_peripheral_rust::gatt::peripheral_event::{PeripheralEvent, ReadRequestResponse, RequestResponse, WriteRequestResponse};
use ble_peripheral_rust::gatt::properties::{AttributePermission as Perm, CharacteristicProperty as Prop};
use ble_peripheral_rust::gatt::service::Service;
use ble_peripheral_rust::{Peripheral as LocalPeripheral, PeripheralImpl};
use btleplug::api::{Central, CentralState, Characteristic, Manager as _, Peripheral as _, ScanFilter, WriteType};
use btleplug::platform::{Adapter, Manager, Peripheral};
use futures_util::{stream::FuturesUnordered, SinkExt, Stream, StreamExt};
use serde_json::{json, Value};
use std::collections::VecDeque;
use std::future::Future;
use std::sync::atomic::Ordering::Relaxed;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::sync::{mpsc, oneshot, watch, Mutex};
use tokio::time::{sleep, timeout};
use tokio_tungstenite::tungstenite::Message as Frame;
use uuid::Uuid;

const SERVICE: Uuid = Uuid::from_u128(0x5d0c0001_7a3b_4c1e_9f52_5ad0c5000004);
const RX: Uuid = Uuid::from_u128(0x5d0c0002_7a3b_4c1e_9f52_5ad0c5000004); // khách ghi vào đây
const TX: Uuid = Uuid::from_u128(0x5d0c0003_7a3b_4c1e_9f52_5ad0c5000004); // chủ phòng phát ở đây; đọc = tên máy
const OFF: &str = "Bluetooth đang tắt. Bật Bluetooth trong cài đặt máy, app sẽ tự thử lại.";

type Res<T> = Result<T, String>;
pub type Stop = watch::Receiver<bool>;
/// Chỗ có một phòng đang phát: máy Bluetooth thấy lúc quét, hoặc địa chỉ bus giả lập
#[derive(Clone)]
pub enum Spot {
    Ble(Peripheral),
    Bus(String),
}
/// Vai tiếp theo. Đổi vai giữa chừng (lên thay, nhường phòng) xảy ra trong cùng một task, nên "Rời phòng" lúc nào cũng dừng được.
enum Next {
    Stop,
    Lead,
    Follow(Option<Spot>),
}

/// Chờ tới khi có mẩu cần phát
async fn next_chunk(app: &App, limit: impl Fn() -> usize) -> Vec<u8> {
    let wake = app.hub().wake.clone();
    loop {
        let c = {
            let mut h = app.hub();
            h.next_chunk_limited(limit()).inspect(|_| app.sending.store(true, Relaxed))
        };
        match c {
            Some(c) => return c,
            None => wake.notified().await,
        }
    }
}
/// Phát liên tục. Mẩu làn nặng được gối đầu: tới WINDOW lần gửi cùng lúc, khỏi chờ từng cái xong; lệch thứ tự hay
/// mất mẩu thì bên nhận tự xếp lại và xin bù. Mẩu làn thường, mẩu cuối của thông điệp nặng, và cứ MARK mẩu nặng thì một mẩu,
/// là mốc: gửi chắc chắn (`send(mẩu, true)`) và phải xong mới gửi tiếp, nên không bao giờ có quá MARK mẩu lửng lơ.
/// Dừng đường nối ngay khi gửi lỗi để bắt tay lại, tránh mất mẩu chữ mà vẫn báo thành công.
const WINDOW: usize = 4;
const MARK: usize = 16;
async fn pump<F: Future<Output = Res<()>>>(app: &App, send: impl Fn(Vec<u8>, bool) -> F) -> String {
    app.sending.store(false, Relaxed);
    let mut flying = FuturesUnordered::new();
    let (mut since, mut hold) = (0, false);
    let mut next_send = Instant::now();
    loop {
        tokio::select! {
            Some((firm, r)) = flying.next() => {
                if flying.is_empty() { app.sending.store(false, Relaxed) }
                if firm { hold = false }
                if let Err(e) = r {
                    crate::log!("Lỗi gửi: {e}");
                    return e;
                }
            }
            // Chỉ giãn thời điểm bắt đầu gửi. Trong lúc chờ vẫn phải chạy các lượt
            // đang bay, kể cả khi lượt cuối là mốc phải chờ phản hồi.
            c = async {
                if next_send > Instant::now() { tokio::time::sleep_until(next_send.into()).await }
                next_chunk(app, || usize::MAX).await
            }, if !hold && flying.len() < WINDOW => {
                since += 1;
                hold = !is_bulk(&c) || is_bulk_end(&c) || since >= MARK;
                if hold { since = 0 }
                let (firm, sent) = (hold, send(c, hold));
                flying.push(async move { (firm, timeout(Duration::from_secs(10), sent).await.unwrap_or_else(|_| Err("Chủ phòng không nhận dữ liệu".into()))) });
                let hub = app.hub();
                if hub.role == Role::Host { next_send = Instant::now() + hub.gap }
            }
        }
    }
}
async fn stopped(stop: &mut Stop) {
    let _ = stop.wait_for(|s| *s).await;
}
/// Chờ hàng đang đợi được phát hết (vòng phát vẫn chạy song song), tối đa `most`
async fn drain(app: &App, most: Duration) {
    let _ = timeout(most, async { while !app.hub().idle() || app.sending.load(Relaxed) { sleep(Duration::from_millis(10)).await } }).await;
}

/// Bus giả lập: giữ mẩu đúng bằng thời gian nó chiếm sóng. `ack` = ghi có phản hồi, phải chờ thêm một vòng đi về.
async fn fly(app: &App, mut c: Vec<u8>, ack: bool) -> Vec<u8> {
    {
        let mut free = app.air.lock().await;
        if !app.cfg.bus_delay.is_zero() { sleep(app.cfg.bus_delay).await }
        if app.cfg.bus_rate > 0 {
            // đồng hồ hệ điều hành đếm thô: cho dồn tối đa 50 ms để tốc độ trung bình vẫn đúng
            let now = Instant::now();
            *free = (*free).max(now.checked_sub(Duration::from_millis(50)).unwrap_or(now)) + Duration::from_secs_f64(c.len() as f64 / app.cfg.bus_rate as f64);
            tokio::time::sleep_until((*free).into()).await;
        }
    }
    if ack && !app.cfg.bus_rtt.is_zero() { sleep(app.cfg.bus_rtt).await }
    if let Some(mtu) = app.cfg.bus_mtu { c.truncate(mtu.saturating_sub(3) as usize) }
    c
}

// ==================================================================== CHỦ PHÒNG
/// Giữ phòng cho tới khi bị dừng, phải nhường máy khác, hoặc lên thay mà không phát nổi
async fn host_loop(app: &Arc<App>, stop: &mut Stop) -> Next {
    let (halt, mut inner) = watch::channel(false);
    let serve = serve(app, &mut inner);
    tokio::pin!(serve);
    let (next, done) = tokio::select! {
        _ = stopped(stop) => (Next::Stop, false),
        to = reunite(app) => (Next::Follow(to), false),
        _ = &mut serve => (Next::Follow(None), true),
    };
    if !done {
        app.hub().farewell();
        let _ = halt.send(true);
        let _ = timeout(Duration::from_secs(4), serve).await;
    }
    next
}
async fn serve(app: &Arc<App>, stop: &mut Stop) {
    let heir = app.hub().rising();
    let mut fails = 0;
    loop {
        let r = if app.cfg.debug_bus { host_bus(app, stop).await } else { host_once(app, stop).await };
        let Err(e) = r else { return };
        crate::log!("Chủ phòng không phát được Bluetooth: {e}");
        {
            let mut h = app.hub();
            // Khi peripheral dừng, hệ điều hành có thể không báo từng lần huỷ đăng ký.
            h.disconnect_all();
            // máy lên thay mà không phát được: thôi, để máy sau trong danh sách
            fails = if h.ble == "on" { 0 } else { fails + 1 };
            if heir && fails >= 2 {
                h.can_host = false;
                return;
            }
            h.ble = "error";
            h.error = Some(e);
        }
        tokio::select! { _ = sleep(Duration::from_secs(3)) => {}, _ = stopped(stop) => return }
    }
}
async fn host_bus(app: &Arc<App>, stop: &mut Stop) -> Res<()> {
    if app.cfg.bus_mute { return Err("Card giả lập này không phát được".into()) }
    app.hub().ble = "on";
    let air = pump(app, |c, _| async { let _ = app.bus.send(fly(app, c, false).await); Ok(()) });
    tokio::select! { e = air => Err(e), _ = last_words(app, stop) => Ok(()) }
}
/// Chủ phòng được bảo dừng: để lời báo "tôi đi đây" và các cập nhật đang chờ đi nốt
async fn last_words(app: &App, stop: &mut Stop) {
    stopped(stop).await;
    drain(app, Duration::from_millis(1500)).await;
}

/// Đi dò xem có máy khác đang giữ cùng phòng này không. Trả về khi máy này phải nhường.
async fn reunite(app: &Arc<App>) -> Option<Spot> {
    let mut last = Instant::now();
    loop {
        // lệch nhau một chút để hai máy không cùng quét, cùng nối một lúc
        sleep(Duration::from_millis(700 + u64::from(app.cfg.port % 7) * 90)).await;
        if !app.hub().look_gap().is_some_and(|g| last.elapsed() >= g) { continue }
        let mine = app.hub().start_probe();
        for (spot, name) in look(app, 4).await.unwrap_or_default() {
            let _probe = app.probing.lock().await;
            let Ok(other) = meet(app, &spot, &mine).await else { continue };
            crate::log!("Gặp phòng trùng mã của {name:?}, nhiệm kỳ {} so với {}", other.term, mine.0.term);
            if mesh::wins((other.term, &other.host.id), (app.hub().claim().0.term, &mine.0.host.id)) {
                app.hub().yield_to = Some(other.host);
                return Some(spot);
            }
        }
        last = Instant::now();
    }
}
/// Ghé một phòng xem có đúng là phòng của mình không: đúng mã phòng, và nếu có khoá thì phải cùng mật khẩu.
/// Không vào phòng; nếu bên kia phải nhường thì báo cho nó rồi đi.
async fn meet(app: &App, spot: &Spot, mine: &(Crew, String)) -> Res<Crew> {
    let no = |e: btleplug::Error| e.to_string();
    let expected = app.hub().salt();
    let talk = async {
        match spot {
            Spot::Bus(url) => {
                let (w, r) = bus_dial(url).await?;
                let w = tokio::sync::Mutex::new(w);
                let write = |c: Vec<u8>| { let w = &w; async move { w.lock().await.send(Frame::binary(c)).await.map_err(|e| e.to_string()) } };
                handshake(r, write, mine, expected.as_deref(), app.cfg.bus_mtu.unwrap_or(247)).await
            }
            Spot::Ble(p) => {
                let go = async {
                    p.connect().await.map_err(no)?;
                    p.discover_services().await.map_err(no)?;
                    let notes = p.notifications().await.map_err(no)?;
                    let find = |u| p.characteristics().into_iter().find(|c| c.uuid == u).ok_or("thiếu đặc tính");
                    let (rx, tx) = (find(RX)?, find(TX)?);
                    p.subscribe(&tx).await.map_err(no)?;
                    let write = |c: Vec<u8>| { let rx = &rx; async move { p.write(rx, &c, WriteType::WithResponse).await.map_err(no) } };
                    handshake(notes.map(|n| n.value), write, mine, expected.as_deref(), p.mtu()).await
                };
                let r = go.await;
                let _ = p.disconnect().await;
                r
            }
        }
    };
    let r = timeout(Duration::from_secs(15), talk).await.unwrap_or_else(|_| Err("không trả lời".into()));
    if let (Spot::Ble(p), true) = (spot, r.is_err()) { let _ = p.disconnect().await; }
    if let Err(e) = &r { crate::log!("Dò phòng: {e}") }
    r
}
async fn handshake<W, F>(mut notes: impl Stream<Item = Vec<u8>> + Unpin, write: W, (crew, password): &(Crew, String), expected: Option<&[u8]>, mtu: u16) -> Res<Crew>
where
    W: Fn(Vec<u8>) -> F,
    F: Future<Output = Res<()>>,
{
    let sid = 1 + (Uuid::new_v4().as_u128() % 0xfffd) as u16;
    let (mut out, mut inbox) = (Outbox::default(), Inbox::default());
    let mut tries = tokio::time::interval(Duration::from_secs(2));
    let mut key: Option<(Arc<Key>, String)> = None;
    let mut asked = false;
    let text = |v: Value| v.to_string().into_bytes();
    loop {
        while let Some(c) = out.next_chunk(chunk_for(mtu as usize)) { write(c).await? }
        let (msg, zip) = tokio::select! {
            _ = tries.tick() => {
                // thư có thể rơi: nhắc lại bước đang dở
                match &key {
                    _ if asked => out.push(sid, 0, text(json!({"t": "heirq"}))),
                    Some((k, _)) => out.push_plain(sid, text(json!({"t": "auth", "p": k.proof(sid)}))),
                    None => out.push_plain(sid, text(json!({"t": "hello", "mtu": mtu}))),
                }
                continue;
            }
            c = notes.next() => match inbox.feed(0, &c.ok_or("ngắt kết nối")?) {
                Got::Message { id, room: 0, msg, zip } if id == sid => (msg, zip),
                _ => continue,
            }
        };
        let opened = key.as_ref().and_then(|(k, _)| k.open(lock::DOWN, 0, &msg));
        let sealed = opened.is_some();
        if !sealed && !password.is_empty() && (zip || asked) { continue }
        let msg = opened.unwrap_or(msg);
        let msg = if zip { crate::zip::inflate(&msg, 64 * 1024).ok_or("thư hỏng")? } else { msg };
        let Ok(m) = serde_json::from_slice::<Value>(&msg) else { continue };
        match m["t"].as_str().unwrap_or("") {
            "hello" if !sealed => {
                if m["room"].as_str() != Some(&crew.room) { return Err("phòng khác".into()) }
                match (m["lock"].as_str(), password.is_empty()) {
                    (None, true) if m.get("lock").is_none() => asked = true,
                    (Some(salt), false) if mesh::valid_salt(salt) => {
                        if key.as_ref().is_some_and(|k| k.1 == salt) { continue }
                        let bytes = lock::unhex(salt).filter(|s| s.len() == 16).ok_or("muối hỏng")?;
                        if expected != Some(bytes.as_slice()) { return Err("Phòng đã đổi khoá".into()) }
                        let k = Arc::new(Key::derive(password, &bytes));
                        out.push_plain(sid, text(json!({"t": "auth", "p": k.proof(sid)})));
                        out.key = Some((k.clone(), lock::UP));
                        key = Some((k, salt.into()));
                        continue;
                    }
                    _ => return Err("cùng mã phòng nhưng khoá khác".into()),
                }
                out.push(sid, 0, text(json!({"t": "heirq"})));
            }
            "in" if sealed && !asked => {
                asked = true;
                out.push(sid, 0, text(json!({"t": "heirq"})));
            }
            "denied" if m["reason"] == "full" => return Err("Phòng đã đầy".into()),
            "denied" if key.is_some() && !sealed => return Err("cùng mã phòng nhưng mật khẩu khác".into()),
            "heirs" if asked && (sealed || password.is_empty()) => {
                let other = Crew::read(&m).filter(|c| c.room == crew.room).ok_or("thư hỏng")?;
                if mesh::wins((crew.term, &crew.host.id), (other.term, &other.host.id)) {
                    out.push(sid, 0, text(json!({"t": "heirmeet", "term": crew.term, "id": crew.host.id, "name": crew.host.name})));
                }
                out.push(sid, 0, text(json!({"t": "bye"})));
                while let Some(c) = out.next_chunk(chunk_for(mtu as usize)) { write(c).await? }
                return Ok(other);
            }
            _ => {}
        }
    }
}

#[cfg(target_os = "macos")]
use ble_peripheral_rust::gatt::peripheral_event::MacState;

#[cfg(target_os = "macos")]
const DENIED: &str = "StudyDocs không có quyền Bluetooth. Vào System Settings → Privacy & Security → Bluetooth, bật StudyDocs rồi mở lại ứng dụng.";

#[cfg(target_os = "macos")]
const WAIT_STATE: &str = "Chưa nhận được trạng thái Bluetooth. Hãy kiểm tra hộp thoại xin quyền.";

#[cfg(target_os = "macos")]
fn check_mac(state: MacState) -> Res<bool> {
    match state {
        MacState::Pending | MacState::Resetting => Ok(false),
        MacState::On => Ok(true),
        MacState::Off => Err(OFF.into()),
        MacState::Denied => Err(DENIED.into()),
        MacState::Unsupported => Err("Máy này không hỗ trợ phát phòng Bluetooth.".into()),
    }
}

/// Phát phòng cho tới khi được bảo dừng (Ok) hoặc gặp lỗi (Err)
async fn host_once(app: &Arc<App>, stop: &mut Stop) -> Res<()> {
    let err = |e: ble_peripheral_rust::error::Error| {
        #[cfg(target_os = "macos")]
        if e.permission_denied() { return DENIED.to_string() }
        format!("Không phát được Bluetooth: {e:?}")
    };
    let (tx, mut events) = mpsc::channel(256);
    let mut p = LocalPeripheral::new(tx).await.map_err(err)?;
    #[cfg(target_os = "macos")]
    let mut state = {
        let mut state = p.state.clone();
        let wait = async {
            while !check_mac(*state.borrow_and_update())? {
                state.changed().await.map_err(|_| "Bluetooth ngừng hoạt động")?;
            }
            Ok::<_, String>(())
        };
        tokio::select! {
            _ = stopped(stop) => return Ok(()),
            r = timeout(Duration::from_secs(60), wait) => r.map_err(|_| WAIT_STATE)??,
        }
        state
    };
    #[cfg(not(target_os = "macos"))]
    {
        let mut powered = false;
        for _ in 0..10 {
            powered = p.is_powered().await.map_err(err)?;
            if powered { break }
            sleep(Duration::from_millis(300)).await;
        }
        if !powered { return Err(OFF.into()) }
    }
    let chars = vec![
        LocalChar { uuid: RX, properties: vec![Prop::Write, Prop::WriteWithoutResponse], permissions: vec![Perm::Writeable], ..Default::default() },
        LocalChar { uuid: TX, properties: vec![Prop::Read, Prop::Notify], permissions: vec![Perm::Readable], ..Default::default() },
    ];
    p.add_service(&Service { uuid: SERVICE, primary: true, characteristics: chars }).await.map_err(err)?;
    #[cfg(target_os = "macos")]
    let name = app.hub().host_name.clone();
    #[cfg(not(target_os = "macos"))]
    let name: String = app.hub().host_name.chars().take(20).collect();
    p.start_advertising(&name, &[SERVICE]).await.map_err(err)?;
    let mut on = false;
    for _ in 0..25 {
        on = p.is_advertising().await.map_err(err)?;
        if on {
            break;
        }
        sleep(Duration::from_millis(200)).await;
    }
    if !on {
        let _ = p.stop_advertising().await;
        return Err("Card Bluetooth của máy này không chịu phát phòng. Thử tắt rồi bật lại Bluetooth, hoặc để máy khác làm chủ phòng.".into());
    }
    {
        let mut h = app.hub();
        h.ble = "on";
        h.error = None;
    }
    crate::log!("Bluetooth: đang phát phòng \"{name}\"");

    let reader = async {
        while let Some(ev) = events.recv().await {
            match ev {
                PeripheralEvent::WriteRequest { request, value, responder, mtu, .. } => {
                    let _ = responder.send(WriteRequestResponse { response: RequestResponse::Success });
                    app.hub().peer_chunk(&request.client, mtu, &value);
                }
                PeripheralEvent::ReadRequest { responder, .. } => {
                    let value = app.hub().host_name.clone().into_bytes();
                    let _ = responder.send(ReadRequestResponse { value, response: RequestResponse::Success });
                }
                PeripheralEvent::StateUpdate { is_powered: false } => return OFF.to_string(),
                PeripheralEvent::CharacteristicSubscriptionUpdate { request, subscribed } => {
                    if !subscribed { app.hub().disconnected_peer(&request.client) }
                    if subscribed { crate::log!("Bluetooth đã nối: {}", request.client) }
                    else { crate::log!("Bluetooth đã rời: {}", request.client) }
                }
                _ => {}
            }
        }
        "Bluetooth ngừng hoạt động".to_string()
    };
    // CoreBluetooth xếp hàng tuần tự. Chờ callback dù lâu hơn hạn gửi
    // của pump, vẫn cho phép rời phòng hoặc đổi trạng thái trong lúc chờ.
    #[cfg(target_os = "macos")]
    {
        let air = async {
            app.sending.store(false, Relaxed);
            loop {
                let c = next_chunk(app, || *p.limit.borrow()).await;
                p.update_characteristic(TX, c).await.map_err(err)?;
                app.sending.store(false, Relaxed);
                let gap = app.hub().gap;
                if !gap.is_zero() { sleep(gap).await }
            }
        };
        let changes = async {
            loop {
                state.changed().await.map_err(|_| "Bluetooth ngừng hoạt động")?;
                if !check_mac(*state.borrow_and_update())? { return Err("Bluetooth đang khởi động lại.".into()) }
            }
        };
        tokio::select! { e = reader => Err(e), e = air => e, e = changes => e, _ = last_words(app, stop) => Ok(()) }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let p = Mutex::new(p);
        let notify = |c: Vec<u8>, _| {
            let p = &p;
            async move {
                // Windows: gọi phát xong thì nhả khoá rồi mới chờ, nên các mẩu gối đầu nhau. Linux: chờ tới khi hệ điều hành nhận mẩu.
                #[cfg(windows)]
                let r = { let op = p.lock().await.start_update(TX, c); match op { Ok(op) => op.await, Err(e) => Err(e) } };
                #[cfg(not(windows))]
                let r = p.lock().await.update_characteristic(TX, c).await;
                r.map_err(|e| format!("{e:?}"))
            }
        };
        let air = async {
            pump(app, notify).await;
            "Bluetooth phát lỗi, đang mở lại phòng.".to_string()
        };
        let r = tokio::select! { e = reader => Err(e), e = air => Err(e), _ = last_words(app, stop) => Ok(()) };
        let _ = p.lock().await.stop_advertising().await;
        r
    }
}

// ==================================================================== KHÁCH
async fn adapter(app: &App) -> Res<Adapter> {
    // btleplug đợi callback đầu tiên ngay trong adapters(), trước cả adapter_state().
    #[cfg(target_os = "macos")]
    {
        if LocalPeripheral::permission_denied() { return Err(DENIED.into()) }
        let result = timeout(Duration::from_secs(60), open_adapter(app)).await;
        if LocalPeripheral::permission_denied() { return Err(DENIED.into()) }
        result.map_err(|_| WAIT_STATE)?
    }
    #[cfg(not(target_os = "macos"))]
    open_adapter(app).await
}

async fn open_adapter(app: &App) -> Res<Adapter> {
    let mut slot = app.adapter.lock().await;
    if slot.is_none() {
        let m = Manager::new().await.map_err(|e| format!("Không mở được Bluetooth: {e}"))?;
        let a = m.adapters().await.map_err(|e| format!("Không mở được Bluetooth: {e}"))?.into_iter().next();
        *slot = Some(a.ok_or("Máy này không có Bluetooth, hoặc Bluetooth đang tắt.")?);
    }
    let a = slot.clone().unwrap();
    let attempts = if cfg!(target_os = "macos") { 300 } else { 10 };
    for _ in 0..attempts {
        #[cfg(target_os = "macos")]
        if LocalPeripheral::permission_denied() { return Err(DENIED.into()) }
        match a.adapter_state().await {
            Ok(CentralState::PoweredOff) => return Err(OFF.into()),
            Ok(CentralState::PoweredOn) => return Ok(a),
            #[cfg(target_os = "macos")]
            Err(e) => return Err(format!("Không mở được Bluetooth: {e}")),
            _ => sleep(Duration::from_millis(200)).await,
        }
    }
    #[cfg(target_os = "macos")]
    { Err(WAIT_STATE.into()) }
    #[cfg(not(target_os = "macos"))]
    Ok(a)
}

async fn find_rooms(app: &App, secs: u64) -> Res<Vec<Peripheral>> {
    let a = adapter(app).await?;
    let fail = |e| format!("Không quét được Bluetooth: {e}");
    // Windows nhớ cả máy đã tắt từ lâu; thử nối từng máy ấy thì mỗi vòng tìm mất thêm 8 giây
    if cfg!(windows) && app.using.lock().unwrap().is_none() { let _ = a.clear_peripherals().await; }
    a.start_scan(ScanFilter { services: vec![SERVICE] }).await.map_err(fail)?;
    sleep(Duration::from_secs(secs)).await;
    let all = a.peripherals().await.map_err(fail);
    let _ = a.stop_scan().await;
    let mut out = vec![];
    for p in all? {
        if let Ok(Some(i)) = p.properties().await {
            if i.services.contains(&SERVICE) {
                out.push(p);
            }
        }
    }
    Ok(out)
}

/// Windows không đưa tên máy vào gói quảng bá, nên phải nối thử và đọc tên.
async fn name_of(p: &Peripheral) -> Option<String> {
    if let Some(n) = p.properties().await.ok().flatten().and_then(|i| i.local_name).filter(|n| !n.is_empty() && n != "SD-Mac") {
        return Some(n);
    }
    if p.is_connected().await.ok()? { return None }
    let read = async {
        p.connect().await.ok()?;
        p.discover_services().await.ok()?;
        let c = p.characteristics().into_iter().find(|c| c.uuid == TX)?;
        String::from_utf8(p.read(&c).await.ok()?).ok()
    };
    let n = timeout(Duration::from_secs(8), read).await.ok().flatten();
    let _ = p.disconnect().await;
    n
}

/// Quét và đọc tên. Máy đang nối với mình thì không thăm dò: name_of nối rồi ngắt sẽ cắt luôn đường đang dùng.
async fn look(app: &App, secs: u64) -> Res<Vec<(Spot, String)>> {
    if app.cfg.bus.is_some() || app.cfg.debug_bus {
        let mut out = vec![];
        for url in &app.cfg.peers {
            if let Ok(Ok(n)) = timeout(Duration::from_secs(2), bus_name(url)).await { out.push((Spot::Bus(url.clone()), n)) }
        }
        return Ok(out);
    }
    let _probe = app.probing.lock().await;
    let busy = app.using.lock().unwrap().clone();
    let mut out = vec![];
    for p in find_rooms(app, secs).await?.into_iter().take(6) {
        let name = if busy.as_ref() == Some(&p.id().to_string()) { app.hub().peer_name.clone() } else { name_of(&p).await };
        let name = name.map(|n| mesh::clean_name(&n)).filter(|n| !n.is_empty()).unwrap_or_else(|| {
            #[cfg(target_os = "macos")]
            let id = p.id().to_string().chars().take(8).collect::<String>();
            #[cfg(not(target_os = "macos"))]
            let id = p.address();
            format!("Máy {id}")
        });
        out.push((Spot::Ble(p), name));
    }
    Ok(out)
}

pub async fn scan(app: &App) -> Res<Vec<Value>> {
    let found = match &app.cfg.bus {
        Some(url) => vec![("bus".to_string(), Spot::Bus(url.clone()), "bus giả lập".to_string())],
        None => look(app, 5).await?.into_iter().map(|(s, n)| (match &s { Spot::Ble(p) => p.id().to_string(), Spot::Bus(u) => u.clone() }, s, n)).collect(),
    };
    let out = found.iter().map(|(id, _, name)| json!({"id": id, "name": name})).collect();
    *app.found.lock().unwrap() = found.into_iter().map(|(id, s, n)| (id, (s, n))).collect();
    Ok(out)
}

/// Một phiên trong phòng, qua mọi lần đổi vai. `ready` báo kết quả lần nối đầu.
async fn stay(app: Arc<App>, mut next: Next, mut stop: Stop, mut ready: Option<oneshot::Sender<Res<()>>>) {
    loop {
        next = match next {
            Next::Stop => return,
            Next::Lead => match host_loop(&app, &mut stop).await {
                Next::Follow(spot) => {
                    app.hub().follow();
                    Next::Follow(spot)
                }
                n => n,
            },
            Next::Follow(spot) => match client_loop(&app, spot, &mut stop, &mut ready).await {
                Next::Lead => {
                    crate::log!("Chủ phòng không còn, máy này lên giữ phòng");
                    app.hub().lead();
                    Next::Lead
                }
                n => n,
            },
        }
    }
}

/// Vòng đời của khách: nối, đồng bộ, mất sóng thì tìm lại đúng phòng đó ở chủ cũ hoặc ở máy lên thay; tới lượt mình thì lên thay.
async fn client_loop(app: &Arc<App>, first: Option<Spot>, stop: &mut Stop, ready: &mut Option<oneshot::Sender<Res<()>>>) -> Next {
    let mut home = first.clone(); // chỗ vào được gần nhất
    let mut queue: VecDeque<Spot> = first.into_iter().collect();
    loop {
        while let Some(spot) = queue.pop_front() {
            let r = match &spot {
                Spot::Bus(url) => bus_once(app, url, stop, ready).await,
                Spot::Ble(p) => {
                    {
                        let _probe = tokio::select! {
                            lock = app.probing.lock() => lock,
                            _ = stopped(stop) => return Next::Stop,
                        };
                        *app.using.lock().unwrap() = Some(p.id().to_string());
                    }
                    let r = ble_once(app, p, stop, ready).await;
                    *app.using.lock().unwrap() = None;
                    r
                }
            };
            let was_in = app.hub().got_in();
            app.hub().link_down();
            let Err(e) = r else { return Next::Stop };
            if *stop.borrow() { return Next::Stop }
            if app.hub().full.is_some() {
                crate::log!("Phòng đã đầy");
                app.hub().ble = "off";
                return Next::Stop;
            }
            crate::log!("Khách mất kết nối: {e}");
            if e == CARD_BUSY { app.hub().error = Some(e.clone()) }
            if let Some(r) = ready.take() {
                let _ = r.send(Err(e)); // chưa từng vào được phòng
                return Next::Stop;
            }
            if app.hub().my_turn() { return Next::Lead }
            if was_in {
                home = Some(spot);
                queue.clear();
            }
        }
        if *stop.borrow() { return Next::Stop }
        if app.hub().my_turn() { return Next::Lead }
        let find = async {
            sleep(Duration::from_secs(2)).await;
            if let Some(url) = &app.cfg.bus { return vec![Spot::Bus(url.clone())] }
            // địa chỉ Bluetooth có thể đã đổi, và phòng có thể đã sang máy khác: tìm theo tên, vào rồi mới biết đúng phòng không
            let seen = look(app, 4).await.unwrap_or_default();
            let want = app.hub().wanted();
            let rank = |n: &str| want.iter().position(|w| mesh::same_name(n, w));
            // Tên có thể bị cắt, đổi hoặc đọc lỗi. Khi đã có mã phòng, thử cả những máy còn lại sau cùng.
            let marked = app.hub().has_room_mark();
            let mut hits: Vec<_> = seen.into_iter().filter_map(|(s, n)| Some((rank(&n).or(marked.then_some(usize::MAX))?, s))).collect();
            hits.sort_by_key(|h| h.0);
            let mut hits: Vec<_> = hits.into_iter().map(|h| h.1).collect();
            // chưa ai nhận giữ phòng thay thì cứ gọi thẳng chỗ cũ, có khi chỉ là quét hụt
            if hits.is_empty() && !app.hub().has_heirs() { hits.extend(home.clone()) }
            hits
        };
        tokio::select! { q = find => queue = q.into(), _ = stopped(stop) => return Next::Stop }
    }
}

const CARD_BUSY: &str = "Máy chủ phòng không nhận thêm kết nối Bluetooth, có thể card đã hết chỗ. Thử lại gần hơn hoặc nhờ ai đó rời phòng.";
fn card_error(e: impl std::fmt::Display) -> String {
    crate::log!("Bluetooth không nhận kết nối: {e}");
    CARD_BUSY.to_owned()
}

async fn ble_once(app: &App, p: &Peripheral, stop: &mut Stop, ready: &mut Option<oneshot::Sender<Res<()>>>) -> Res<()> {
    let setup = async {
        p.connect().await?;
        p.discover_services().await?;
        let notes = p.notifications().await?;
        let find = |u| p.characteristics().into_iter().find(|c| c.uuid == u).ok_or(btleplug::Error::DeviceNotFound);
        let (rx, tx) = (find(RX)?, find(TX)?);
        p.subscribe(&tx).await?;
        Ok::<_, btleplug::Error>((notes, rx))
    };
    let r = tokio::select! {
        r = timeout(Duration::from_secs(20), setup) => r,
        _ = stopped(stop) => { let _ = p.disconnect().await; return Ok(()) }
    };
    let (notes, rx): (_, Characteristic) = match r {
        Ok(Ok(v)) => v,
        e => {
            let _ = timeout(Duration::from_secs(3), p.disconnect()).await;
            return Err(match e {
                Ok(Err(e)) => card_error(e),
                _ => card_error("timeout (20s)"),
            });
        }
    };
    // MTU được thương lượng ngay sau khi nối; chậm thì chờ thêm, để cả buổi không phải đi bằng mẩu 20 byte
    for _ in 0..10 {
        if p.mtu() > 23 { break }
        sleep(Duration::from_millis(100)).await;
    }
    // ghi "có phản hồi" chắc chắn tới nơi và đúng thứ tự, nhưng mỗi mẩu mất một vòng đi về
    let write = |c: Vec<u8>, ack| {
        let rx = &rx;
        async move { p.write(rx, &c, if ack { WriteType::WithResponse } else { WriteType::WithoutResponse }).await.map_err(|e| format!("Mất Bluetooth: {e}")) }
    };
    let r = tokio::select! {
        r = run_link(app, Some(p.mtu()), notes.map(|n| n.value), write, stop, ready) => r,
        _ = boost(app, p) => unreachable!(),
    };
    let _ = timeout(Duration::from_secs(3), p.disconnect()).await;
    r
}

/// Windows 11: xin khoảng kết nối ngắn trong lúc có hàng nặng, trả lại sau 10 giây yên. Không xin suốt buổi vì tốn pin
/// và làm bớt số thiết bị Bluetooth nối được cùng lúc. Yêu cầu chỉ có hiệu lực khi đối tượng trả về còn sống, mà
/// request_connection_parameters của btleplug lại bỏ nó ngay, nên phải tự gọi. PHY (1M hay 2M) do hệ điều hành chọn.
#[cfg(windows)]
async fn boost(app: &App, p: &Peripheral) {
    use windows::Devices::Bluetooth::{BluetoothLEDevice, BluetoothLEPreferredConnectionParameters as Params, BluetoothLEPreferredConnectionParametersRequest as Request, BluetoothLEPreferredConnectionParametersRequestStatus as Status};
    struct Held(Request);
    impl Drop for Held { fn drop(&mut self) { let _ = self.0.Close(); } }
    let ready = async { Ok::<_, windows::core::Error>((Params::ThroughputOptimized()?, BluetoothLEDevice::FromBluetoothAddressAsync(p.address().into())?.await?)) };
    let (want, device) = match ready.await {
        Ok(v) => v,
        Err(e) => { crate::log!("Không xin được khoảng kết nối ngắn (cần Windows 11): {}", e.code()); return std::future::pending().await }
    };
    let mut held: Option<Held> = None;
    let mut last = Instant::now();
    loop {
        sleep(Duration::from_millis(250)).await;
        if app.hub().heavy() {
            last = Instant::now();
            if held.is_none() {
                match device.RequestPreferredConnectionParameters(&want) {
                    Ok(r) => { crate::log!("Xin khoảng kết nối ngắn: {}", if r.Status() == Ok(Status::Success) { "được" } else { "không được" }); held = Some(Held(r)) }
                    Err(e) => { crate::log!("Không xin được khoảng kết nối ngắn: {}", e.code()); return std::future::pending().await }
                }
            }
        } else if last.elapsed() > Duration::from_secs(10) { held = None }
    }
}
#[cfg(not(windows))]
async fn boost(_: &App, _: &Peripheral) {
    std::future::pending().await
}

type Ws = tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;
async fn bus_dial(url: &str) -> Res<(futures_util::stream::SplitSink<Ws, Frame>, std::pin::Pin<Box<dyn Stream<Item = Vec<u8>> + Send>>)> {
    let (ws, _) = tokio_tungstenite::connect_async(url).await.map_err(|e| format!("Không nối được bus: {e}"))?;
    let (w, r) = ws.split();
    Ok((w, Box::pin(r.filter_map(|m| async { m.ok().filter(|m| m.is_binary()).map(|m| m.into_data().to_vec()) }))))
}
/// Bus: tên chủ phòng là thư chữ đầu tiên (thay cho việc đọc đặc tính TX). Máy không giữ phòng thì từ chối nối.
async fn bus_name(url: &str) -> Res<String> {
    let (mut ws, _) = tokio_tungstenite::connect_async(url).await.map_err(|e| e.to_string())?;
    let m = ws.next().await.and_then(|m| m.ok()).and_then(|m| m.into_text().ok().map(|t| t.to_string()));
    let _ = ws.close(None).await;
    m.ok_or("không có tên".into())
}
async fn bus_once(app: &App, url: &str, stop: &mut Stop, ready: &mut Option<oneshot::Sender<Res<()>>>) -> Res<()> {
    let (w, reader) = bus_dial(url).await.map_err(card_error)?;
    let w = Mutex::new(w);
    let write = |c: Vec<u8>, ack| {
        let w = &w;
        async move {
            let c = fly(app, c, ack).await;
            w.lock().await.send(Frame::binary(c)).await.map_err(|e| e.to_string())
        }
    };
    run_link(app, Some(app.cfg.bus_mtu.unwrap_or(247)), reader, write, stop, ready).await
}

/// Phần chung sau khi đã nối: vừa đọc vừa ghi cho tới khi dừng hoặc mất kết nối
async fn run_link<S, W, F>(app: &App, mtu: Option<u16>, mut notes: S, write: W, stop: &mut Stop, ready: &mut Option<oneshot::Sender<Res<()>>>) -> Res<()>
where
    S: Stream<Item = Vec<u8>> + Unpin,
    W: Fn(Vec<u8>, bool) -> F,
    F: Future<Output = Res<()>>,
{
    let peer = app.using.lock().unwrap().clone();
    {
        let mut hub = app.hub();
        hub.link_up(mtu);
        if let Some(id) = peer { hub.files.peer(0, &id); }
    }
    crate::log!("Đã nối với chủ phòng, MTU {mtu:?}");
    if let Some(r) = ready.take() {
        let _ = r.send(Ok(()));
    }
    let reader = async {
        while let Some(c) = notes.next().await {
            let mut h = app.hub();
            if h.link_silent() { return "Không còn tín hiệu từ chủ phòng".into() }
            h.link_chunk(&c);
            if let Some(e) = h.link_over() { return e.to_string() }
        }
        "Chủ phòng đã ngắt kết nối".to_string()
    };
    let writer = pump(app, &write);
    let watchdog = async {
        loop {
            sleep(Duration::from_secs(1)).await;
            if app.hub().link_silent() {
                return "Không còn tín hiệu từ chủ phòng".to_string();
            }
        }
    };
    tokio::select! {
        e = reader => Err(e),
        e = writer => Err(e),
        e = watchdog => Err(e),
        // rời phòng: chữ vừa gõ còn trong hàng đợi phải tới nơi đã, rồi mới chào để chủ phòng xoá con trỏ của mình ngay
        _ = async {
            stopped(stop).await;
            drain(app, Duration::from_secs(3)).await;
            app.hub().say_bye();
            drain(app, Duration::from_secs(1)).await;
        } => Ok(()),
    }
}

// ==================================================================== đổi vai
/// Mọi lần đổi vai đều giữ khoá `task` từ đầu tới cuối, nên không chen vào nhau được
async fn quit(app: &App, slot: &mut Option<crate::Task>) {
    if let Some((stop, handle, _)) = slot.take() {
        let _ = stop.send(true);
        let abort = handle.abort_handle();
        if timeout(Duration::from_secs(6), handle).await.is_err() {
            abort.abort();
        }
    }
    *app.using.lock().unwrap() = None;
    app.hub().set_role(Role::None, "off");
}
pub async fn leave(app: &Arc<App>) {
    quit(app, &mut *app.task.lock().await).await;
}

pub async fn become_host(app: &Arc<App>, password: &str, limit: Option<usize>) {
    let mut slot = app.task.lock().await;
    quit(app, &mut slot).await;
    {
        let mut h = app.hub();
        h.can_host = app.cfg.can_host();
        h.set_role(Role::Host, "starting");
        if let Some(n) = limit { h.limit = n }
        h.open_room(password);
    }
    let (tx, rx) = watch::channel(false);
    *slot = Some((tx, tokio::spawn(stay(app.clone(), Next::Lead, rx, None)), Uuid::new_v4()));
}

pub async fn become_client(app: &Arc<App>, id: String) -> Res<()> {
    let spot = match app.found.lock().unwrap().get(&id).cloned() {
        Some((s, _)) => Some(s),
        None => app.cfg.bus.clone().map(Spot::Bus),
    };
    let Some(spot) = spot else { return Err("Không còn thấy phòng này. Bấm \"Vào phòng\" để tìm lại.".into()) };
    let turn = Uuid::new_v4();
    let (ok_tx, ok_rx) = oneshot::channel();
    {
        let mut slot = app.task.lock().await;
        quit(app, &mut slot).await;
        {
            let mut h = app.hub();
            h.can_host = app.cfg.can_host();
            h.set_role(Role::Client, "starting");
        }
        let (tx, rx) = watch::channel(false);
        *slot = Some((tx, tokio::spawn(stay(app.clone(), Next::Follow(Some(spot)), rx, Some(ok_tx))), turn));
    }
    let r = ok_rx.await.unwrap_or_else(|_| Err("Đã huỷ".into()));
    if r.is_err() {
        let mut slot = app.task.lock().await;
        // trong lúc chờ, người dùng có thể đã mở phòng khác: chỉ dọn phiên của chính lần vào này
        if slot.as_ref().is_some_and(|t| t.2 == turn) { quit(app, &mut slot).await }
    }
    r
}

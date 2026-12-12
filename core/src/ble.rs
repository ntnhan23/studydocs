//! Đường truyền: Bluetooth LE thật, hoặc "bus" giả lập qua WebSocket để kiểm thử trên một máy.
//! Chủ phòng = peripheral (ble-peripheral-rust). Khách = central (btleplug).
use crate::hub::Role;
use crate::wire::{is_bulk, is_bulk_end};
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
use std::future::Future;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::sync::{mpsc, oneshot, watch, Mutex};
use tokio::time::{sleep, timeout};
use uuid::Uuid;

const SERVICE: Uuid = Uuid::from_u128(0x5d0c0001_7a3b_4c1e_9f52_5ad0c5000004);
const RX: Uuid = Uuid::from_u128(0x5d0c0002_7a3b_4c1e_9f52_5ad0c5000004); // khách ghi vào đây
const TX: Uuid = Uuid::from_u128(0x5d0c0003_7a3b_4c1e_9f52_5ad0c5000004); // chủ phòng phát ở đây; đọc = tên máy
const OFF: &str = "Bluetooth đang tắt. Bật Bluetooth trong cài đặt máy, app sẽ tự thử lại.";

type Res<T> = Result<T, String>;
pub type Stop = watch::Receiver<bool>;

/// Chờ tới khi có mẩu cần phát
async fn next_chunk(app: &App) -> Vec<u8> {
    let wake = app.hub().wake.clone();
    loop {
        let c = app.hub().next_chunk();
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
    let mut flying = FuturesUnordered::new();
    let (mut since, mut hold) = (0, false);
    let mut next_send = Instant::now();
    loop {
        tokio::select! {
            Some((firm, r)) = flying.next() => {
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
                next_chunk(app).await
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
pub async fn host_loop(app: Arc<App>, mut stop: Stop) {
    if app.cfg.debug_bus {
        app.hub().ble = "on";
        let air = pump(&app, |c, _| async { let _ = app.bus.send(fly(&app, c, false).await); Ok(()) });
        tokio::select! { _ = air => {}, _ = stopped(&mut stop) => {} }
        return;
    }
    loop {
        match host_once(&app, &mut stop).await {
            Ok(()) => return,
            Err(e) => {
                crate::log!("Chủ phòng: {e}");
                let mut h = app.hub();
                h.ble = "error";
                h.error = Some(e);
            }
        }
        tokio::select! { _ = sleep(Duration::from_secs(3)) => {}, _ = stopped(&mut stop) => return }
    }
}

/// Phát phòng cho tới khi được bảo dừng (Ok) hoặc gặp lỗi (Err)
async fn host_once(app: &Arc<App>, stop: &mut Stop) -> Res<()> {
    let err = |e: ble_peripheral_rust::error::Error| format!("Không phát được Bluetooth: {e:?}");
    let (tx, mut events) = mpsc::channel(256);
    let mut p = LocalPeripheral::new(tx).await.map_err(err)?;
    let mut powered = false;
    for _ in 0..10 {
        powered = p.is_powered().await.unwrap_or(false);
        if powered {
            break;
        }
        sleep(Duration::from_millis(300)).await; // macOS cần một lúc để báo trạng thái
    }
    if !powered {
        return Err(OFF.into());
    }
    let chars = vec![
        LocalChar { uuid: RX, properties: vec![Prop::Write, Prop::WriteWithoutResponse], permissions: vec![Perm::Writeable], ..Default::default() },
        LocalChar { uuid: TX, properties: vec![Prop::Read, Prop::Notify], permissions: vec![Perm::Readable], ..Default::default() },
    ];
    p.add_service(&Service { uuid: SERVICE, primary: true, characteristics: chars }).await.map_err(err)?;
    let name: String = app.hub().host_name.chars().take(20).collect();
    p.start_advertising(&name, &[SERVICE]).await.map_err(err)?;
    let mut on = false;
    for _ in 0..25 {
        on = p.is_advertising().await.unwrap_or(false);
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
                    crate::log!("Bluetooth: {} {}", request.client, if subscribed { "đã nối" } else { "đã rời" });
                }
                _ => {}
            }
        }
        "Bluetooth ngừng hoạt động".to_string()
    };
    let p = Mutex::new(p);
    let notify = |c: Vec<u8>, _| {
        let p = &p;
        async move {
            // Windows: gọi phát xong thì nhả khoá rồi mới chờ, nên các mẩu gối đầu nhau. macOS, Linux: chờ tới khi hệ điều hành nhận mẩu.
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
    let r = tokio::select! { e = reader => Err(e), e = air => Err(e), _ = stopped(stop) => Ok(()) };
    let _ = p.lock().await.stop_advertising().await;
    r
}

// ==================================================================== KHÁCH
async fn adapter(app: &App) -> Res<Adapter> {
    let mut slot = app.adapter.lock().await;
    if slot.is_none() {
        let m = Manager::new().await.map_err(|e| format!("Không mở được Bluetooth: {e}"))?;
        let a = m.adapters().await.map_err(|e| format!("Không mở được Bluetooth: {e}"))?.into_iter().next();
        *slot = Some(a.ok_or("Máy này không có Bluetooth, hoặc Bluetooth đang tắt.")?);
    }
    let a = slot.clone().unwrap();
    for _ in 0..10 {
        match a.adapter_state().await {
            Ok(CentralState::PoweredOff) => return Err(OFF.into()),
            Ok(CentralState::PoweredOn) => break,
            _ => sleep(Duration::from_millis(200)).await,
        }
    }
    Ok(a)
}

async fn find_rooms(app: &App, secs: u64) -> Res<Vec<Peripheral>> {
    let a = adapter(app).await?;
    let fail = |e| format!("Không quét được Bluetooth: {e}");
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
    if let Some(n) = p.properties().await.ok().flatten().and_then(|i| i.local_name).filter(|n| !n.is_empty()) {
        return Some(n);
    }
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

pub async fn scan(app: &App) -> Res<Vec<Value>> {
    if app.cfg.bus.is_some() {
        return Ok(vec![json!({"id": "bus", "name": "bus giả lập"})]);
    }
    let found = find_rooms(app, 5).await?;
    let mut out = vec![];
    let mut keep = std::collections::HashMap::new();
    for p in found.into_iter().take(6) {
        let id = p.id().to_string();
        let name = name_of(&p).await.unwrap_or_else(|| format!("Máy {}", p.address()));
        out.push(json!({"id": id, "name": name}));
        keep.insert(id, (p, name));
    }
    *app.found.lock().unwrap() = keep;
    Ok(out)
}

/// Vòng đời của khách: nối, đồng bộ, mất sóng thì tự nối lại. `ready` báo kết quả lần nối đầu.
pub async fn client_loop(app: Arc<App>, id: String, mut stop: Stop, ready: oneshot::Sender<Res<()>>) {
    let mut ready = Some(ready);
    let target = app.found.lock().unwrap().get(&id).cloned();
    let mut target = match (&app.cfg.bus, target) {
        (Some(_), _) => None,
        (None, Some(t)) => Some(t),
        _ => {
            let _ = ready.take().unwrap().send(Err("Không còn thấy phòng này. Bấm \"Vào phòng\" để tìm lại.".into()));
            return;
        }
    };
    loop {
        let r = match &target {
            None => bus_once(&app, &mut stop, &mut ready).await,
            Some((p, _)) => ble_once(&app, p, &mut stop, &mut ready).await,
        };
        app.hub().link_down();
        let Err(e) = r else { return };
        crate::log!("Khách: {e}");
        if let Some(r) = ready.take() {
            let _ = r.send(Err(e)); // chưa từng vào được phòng
            return;
        }
        let again = async {
            sleep(Duration::from_secs(2)).await;
            // địa chỉ Bluetooth có thể đã đổi: tìm lại phòng trùng tên
            if let Some((_, name)) = &target {
                for p in find_rooms(&app, 4).await.unwrap_or_default() {
                    if name_of(&p).await.as_deref() == Some(name) {
                        return Some((p, name.clone()));
                    }
                }
            }
            None
        };
        tokio::select! { t = again => if t.is_some() { target = t }, _ = stopped(&mut stop) => return }
    }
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
            let _ = p.disconnect().await;
            return Err(match e {
                Ok(Err(e)) => format!("Không nối được với chủ phòng: {e}"),
                _ => "Chủ phòng không trả lời. Lại gần hơn rồi thử lại.".into(),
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

async fn bus_once(app: &App, stop: &mut Stop, ready: &mut Option<oneshot::Sender<Res<()>>>) -> Res<()> {
    use tokio_tungstenite::tungstenite::Message;
    let url = app.cfg.bus.clone().unwrap();
    let (ws, _) = tokio_tungstenite::connect_async(url).await.map_err(|e| format!("Không nối được bus: {e}"))?;
    let (w, r) = ws.split();
    let w = Mutex::new(w);
    let reader = r.filter_map(|m| async { m.ok().filter(|m| m.is_binary()).map(|m| m.into_data().to_vec()) });
    let write = |c: Vec<u8>, ack| {
        let w = &w;
        async move {
            let c = fly(app, c, ack).await;
            w.lock().await.send(Message::binary(c)).await.map_err(|e| e.to_string())
        }
    };
    run_link(app, Some(app.cfg.bus_mtu.unwrap_or(247)), Box::pin(reader), write, stop, ready).await
}

/// Phần chung sau khi đã nối: vừa đọc vừa ghi cho tới khi dừng hoặc mất kết nối
async fn run_link<S, W, F>(app: &App, mtu: Option<u16>, mut notes: S, write: W, stop: &mut Stop, ready: &mut Option<oneshot::Sender<Res<()>>>) -> Res<()>
where
    S: Stream<Item = Vec<u8>> + Unpin,
    W: Fn(Vec<u8>, bool) -> F,
    F: Future<Output = Res<()>>,
{
    app.hub().link_up(mtu);
    crate::log!("Đã nối với chủ phòng, MTU {mtu:?}");
    if let Some(r) = ready.take() {
        let _ = r.send(Ok(()));
    }
    let reader = async {
        while let Some(c) = notes.next().await {
            app.hub().link_chunk(&c);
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
        _ = stopped(stop) => {
            // chào tạm biệt để chủ phòng xoá con trỏ của mình ngay
            app.hub().say_bye();
            loop {
                let c = app.hub().next_chunk();
                let Some(c) = c else { break };
                if !matches!(timeout(Duration::from_secs(1), write(c, true)).await, Ok(Ok(()))) { break }
            }
            Ok(())
        }
    }
}

// ==================================================================== đổi vai
pub async fn leave(app: &Arc<App>) {
    let task = app.task.lock().await.take();
    if let Some((stop, handle)) = task {
        let _ = stop.send(true);
        let abort = handle.abort_handle();
        if timeout(Duration::from_secs(6), handle).await.is_err() {
            abort.abort();
        }
    }
    app.hub().set_role(Role::None, "off");
}

pub async fn become_host(app: &Arc<App>, password: &str) {
    leave(app).await;
    {
        let mut h = app.hub();
        h.set_role(Role::Host, "starting");
        h.lock_room(password);
    }
    let (tx, rx) = watch::channel(false);
    *app.task.lock().await = Some((tx, tokio::spawn(host_loop(app.clone(), rx))));
}

pub async fn become_client(app: &Arc<App>, id: String) -> Res<()> {
    leave(app).await;
    app.hub().set_role(Role::Client, "starting");
    let (tx, rx) = watch::channel(false);
    let (ok_tx, ok_rx) = oneshot::channel();
    *app.task.lock().await = Some((tx, tokio::spawn(client_loop(app.clone(), id, rx, ok_tx))));
    let r = ok_rx.await.unwrap_or_else(|_| Err("Đã huỷ".into()));
    if r.is_err() {
        leave(app).await;
    }
    r
}

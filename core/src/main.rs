//! StudyDocs: ghi chép chung qua Bluetooth LE, không cần wifi.
//! Một file chạy duy nhất: giữ tài liệu, nói chuyện Bluetooth, và hiện giao diện (127.0.0.1) trong cửa sổ riêng.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod awake;
mod ble;
// Kiểm cả logic hàng đợi của Mac trên các máy chạy test không có CoreBluetooth.
#[cfg(test)]
#[path = "../vendor/ble-peripheral-rust/src/peripheral/corebluetooth/queue.rs"]
mod mac_queue;
mod files;
mod history;
mod hub;
mod library;
mod lock;
mod speed;
mod mesh;
mod window;
mod wire;
mod zip;

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::body::Bytes;
use axum::extract::{DefaultBodyLimit, Path, Query, Request, State};
use axum::http::{header, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{Html, IntoResponse, Response};
use axum::routing::{delete, get, post};
use axum::{Json, Router};
use hub::{valid_id, Hub};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering::Relaxed};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};
use std::time::{Duration, Instant};
use tokio::sync::{broadcast, mpsc, watch};
use tokio::task::JoinHandle;

const PAGE: &str = include_str!("../../dist/StudyDocs.html");
const PORT: u16 = 47615;
const USAGE: &str = "studydocs [--port N] [--data THƯ_MỤC] [--no-open] [--host]
  --host     mở phòng ngay khi chạy
  Để kiểm thử: --debug-bus (chủ phòng giả lập), --max-people N (tính cả chủ phòng), --bus-refuse (card từ chối), --bus ws://127.0.0.1:PORT/busdebug (khách giả lập), --bus-delay MS, --bus-drop N (mất 1/N mẩu),
  --bus-rate BYTE/GIÂY (băng thông của sóng), --bus-rtt MS (chờ thêm cho mỗi lần ghi có phản hồi), --bus-mtu N (MTU giả, mẩu dài hơn bị cắt cụt như Windows)
  Nhiều máy đều có thể giữ phòng: --debug-bus --peers ws://127.0.0.1:P1/busdebug,ws://... (các máy khác), --bus-mute (card không phát được)";

pub struct Config {
    pub port: u16,
    pub debug_bus: bool,
    pub bus_refuse: bool,
    pub test_limit: Option<usize>,
    pub bus: Option<String>,
    pub bus_delay: Duration,
    pub bus_drop: usize,
    pub bus_rate: usize,
    pub bus_rtt: Duration,
    pub bus_mtu: Option<u16>,
    pub peers: Vec<String>, // bus của các máy khác: thứ "quét" thấy
    pub bus_mute: bool,     // giả làm máy có card không phát được phòng
}
impl Config {
    /// Máy này lên giữ phòng thay được không. Khách giả lập kiểu cũ (--bus) không ai tìm thấy nên không.
    pub fn can_host(&self) -> bool {
        self.bus.is_none() && (!self.debug_bus || !self.peers.is_empty())
    }
}
/// Ghi ra màn hình (nếu có) và vào file nhật ký, vì bản Windows không có cửa sổ console
static LOG: OnceLock<(Mutex<std::fs::File>, Instant)> = OnceLock::new();
// Giữ khoá đến khi tiến trình kết thúc
static DATA_LOCK: OnceLock<std::fs::File> = OnceLock::new();
// Nhật ký chia sẻ chỉ nhận phần cố định của mẫu, tuyệt đối không đưa đối số vào.
static RECENT: Mutex<std::collections::VecDeque<String>> = Mutex::new(std::collections::VecDeque::new());
fn remember(recent: &mut std::collections::VecDeque<String>, template: &'static str, elapsed: Duration) {
    let event = template.split(['{', '\n']).next().unwrap_or("").trim_end_matches([' ', ':']);
    if event.is_empty() { return }
    if recent.len() >= 32 { recent.pop_front(); }
    recent.push_back(format!("[{:.1}s] {event}", elapsed.as_secs_f32()));
}
pub fn write_log(template: &'static str, line: std::fmt::Arguments) {
    use std::io::Write;
    static START: OnceLock<Instant> = OnceLock::new();
    let elapsed = START.get_or_init(Instant::now).elapsed();
    remember(&mut RECENT.lock().unwrap_or_else(|e| e.into_inner()), template, elapsed);
    let _ = writeln!(std::io::stdout(), "{line}");
    if let Some((f, t0)) = LOG.get() {
        let _ = writeln!(f.lock().unwrap_or_else(|e| e.into_inner()), "[{:>8.1}s] {line}", t0.elapsed().as_secs_f32());
    }
}
#[test]
fn shared_log_keeps_only_recent_static_labels() {
    let mut events = Default::default();
    for i in 0..40 {
        remember(&mut events, "Không lưu được {path}: {error}", Duration::from_secs(i));
    }
    remember(&mut events, "{password}", Duration::ZERO);
    remember(&mut events, "Bluetooth: {}\n{document}", Duration::from_secs(40));
    assert_eq!(events.len(), 32);
    assert_eq!(events[0], "[9.0s] Không lưu được");
    assert_eq!(events[31], "[40.0s] Bluetooth");
}
#[macro_export]
macro_rules! log { ($fmt:literal $($a:tt)*) => { $crate::write_log($fmt, format_args!($fmt $($a)*)) } }

async fn diagnostics() -> Json<Value> {
    let recent = RECENT.lock().unwrap_or_else(|e| e.into_inner());
    Json(json!({"os": std::env::consts::OS, "events": *recent}))
}

type Task = (watch::Sender<bool>, JoinHandle<()>, uuid::Uuid);
pub struct App {
    hub: Mutex<Hub>,
    pub cfg: Config,
    pub bus: broadcast::Sender<Vec<u8>>,
    pub air: tokio::sync::Mutex<Instant>, // bus giả lập: lúc sóng rảnh trở lại
    pub adapter: tokio::sync::Mutex<Option<btleplug::platform::Adapter>>,
    pub found: Mutex<HashMap<String, (ble::Spot, String, String)>>,
    pub probing: tokio::sync::Mutex<()>, // loại trừ giữa quét, dò phòng và bắt đầu nối
    pub using: Mutex<Option<String>>, // máy Bluetooth đang nối tới: đừng thăm dò nó
    pub sending: AtomicBool,
    pub sending_up: AtomicBool,          // có một mẩu đang được phát
    pub task: tokio::sync::Mutex<Option<Task>>,
    window: Option<window::Proxy>, // cửa sổ riêng của app
    browser: AtomicBool,           // đang dùng tạm trình duyệt vì máy không có webview
    windows: AtomicUsize, // số cửa sổ giao diện đang mở
    had_window: AtomicBool,
    quit: tokio::sync::Notify,
}
impl App {
    pub fn hub(&self) -> MutexGuard<'_, Hub> {
        self.hub.lock().unwrap_or_else(|e| e.into_inner())
    }
}
type Ctx = State<Arc<App>>;

// ---------------------------------------------------------------- HTTP
/// Chỉ nhận yêu cầu từ chính trang của app: chặn trang web lạ trong trình duyệt gọi vào 127.0.0.1
async fn guard(State(app): Ctx, req: Request, next: Next) -> Response {
    let allowed = {
        let h = |k| req.headers().get(k).and_then(|v: &header::HeaderValue| v.to_str().ok());
        let hosts = [format!("127.0.0.1:{}", app.cfg.port), format!("localhost:{}", app.cfg.port)];
        let host_ok = h(header::HOST).is_some_and(|v| hosts.iter().any(|x| x == v));
        let origin_ok = h(header::ORIGIN).is_none_or(|o| hosts.iter().any(|x| o == format!("http://{x}")));
        host_ok && (origin_ok || (app.cfg.debug_bus && req.uri().path() == "/busdebug"))
    };
    if !allowed {
        return StatusCode::FORBIDDEN.into_response();
    }
    let mut r = next.run(req).await;
    r.headers_mut().insert(header::CACHE_CONTROL, header::HeaderValue::from_static("no-store"));
    r.headers_mut().insert(header::X_FRAME_OPTIONS, header::HeaderValue::from_static("DENY"));
    r
}

fn reply(r: Result<Value, String>) -> Response {
    match r {
        Ok(v) => Json(v).into_response(),
        Err(e) => (StatusCode::CONFLICT, Json(json!({"ok": false, "error": e}))).into_response(),
    }
}
async fn info(State(app): Ctx) -> Json<Value> {
    Json(json!({"app": "studydocs", "version": env!("CARGO_PKG_VERSION"), "port": app.cfg.port, "status": app.hub().status()}))
}
async fn docs(State(app): Ctx) -> Json<Value> {
    Json(json!(app.hub().list()))
}
async fn local_snapshot(State(app): Ctx, Path(id): Path<String>) -> Response {
    app.hub().local_snapshot(&id).map_or_else(|| StatusCode::NOT_FOUND.into_response(), |b| b.into_response())
}
/// Chờ chủ phòng trả lời một việc
async fn from_host(rx: tokio::sync::oneshot::Receiver<Value>, secs: u64) -> Result<Value, String> {
    match tokio::time::timeout(Duration::from_secs(secs), rx).await {
        Ok(Ok(m)) => Ok(m),
        _ => Err("Chủ phòng không trả lời. Thử lại sau.".into()),
    }
}
async fn del(State(app): Ctx, Path(id): Path<String>) -> Response {
    let remote = app.hub().delete_remote(&id);
    if let Some(rx) = remote {
        match from_host(rx, 15).await {
            Ok(m) if m["ok"] == true => {}
            Ok(m) => return reply(Err(m["error"].as_str().unwrap_or("Không xoá được").into())),
            Err(e) => return reply(Err(e)),
        }
    }
    reply(app.hub().delete_local(&id).map(|_| json!({"ok": true})).map_err(String::from))
}
/// Đổi môn/thẻ: {"subject": "...", "add": [...], "remove": [...]}
async fn set_meta(State(app): Ctx, Path(id): Path<String>, Json(patch): Json<Value>) -> Response {
    let remote = app.hub().set_meta_remote(&id, &patch);
    reply(match remote {
        Some(rx) => from_host(rx, 15).await.and_then(|m| if m["ok"] == true { Ok(json!({"ok": true})) } else { Err(m["error"].as_str().unwrap_or("Không đổi được").into()) }),
        None => app.hub().set_meta(&id, &patch).map(|_| json!({"ok": true})).map_err(String::from),
    })
}
/// Tìm trên máy này; đang ở phòng người khác thì tìm cả kho của chủ phòng. `partial` = chủ phòng không kịp trả lời.
async fn search(State(app): Ctx, Query(q): Query<HashMap<String, String>>) -> Json<Value> {
    let subject = q.get("findSubject").map(String::as_str);
    let q = q.get("q").map(String::as_str).unwrap_or("").trim().to_string();
    if q.is_empty() { return Json(json!({"docs": [], "partial": false})) }
    let remote = app.hub().search_remote(&q, subject);
    let (mut docs, mut partial) = (vec![], false);
    if let Some(rx) = remote {
        match from_host(rx, 6).await {
            Ok(m) => {
                docs = m["docs"].as_array().cloned().unwrap_or_default();
                // Chủ phòng bản cũ có thể trả đoạn PDF dù máy này chưa có tệp.
                docs.retain_mut(|d| {
                    let Some(hits) = d.get_mut("hits").and_then(Value::as_array_mut) else { return true };
                    let n = hits.len();
                    hits.retain(|h| h.get("page").is_none());
                    n == 0 || !hits.is_empty() || d["titleParts"].is_array()
                });
            }
            Err(_) => partial = true,
        }
    }
    let local = app.hub().search_in(&q, false, subject);
    if subject.is_some() {
        docs.extend(local);
        return Json(json!({"docs": docs, "partial": partial}))
    }
    for d in local {
        match docs.iter_mut().find(|x| x["id"] == d["id"]) {
            Some(x) if d["score"].as_u64() > x["score"].as_u64() => *x = d,
            Some(x) => {
                // Giữ đoạn khớp của chủ phòng và bổ sung trang PDF từ máy này.
                if let (Some(hits), Some(local)) = (x.get_mut("hits").and_then(Value::as_array_mut), d["hits"].as_array()) {
                    hits.extend(local.iter().filter(|h| h["page"].is_number()).cloned());
                }
            }
            None => docs.push(d),
        }
    }
    library::rank(&mut docs);
    Json(json!({"docs": docs, "partial": partial}))
}
async fn versions(State(app): Ctx, Path(id): Path<String>) -> Json<Value> {
    Json(json!(app.hub().versions(&id)))
}
async fn version(State(app): Ctx, Path((id, at)): Path<(String, u64)>) -> Response {
    app.hub().version(&id, at).map_or_else(|| StatusCode::NOT_FOUND.into_response(), |b| b.into_response())
}
/// Chụp bản hiện tại: {"keep": true} = người dùng tự đánh dấu, giữ mãi
async fn mark_version(State(app): Ctx, Path(id): Path<String>, Json(b): Json<Value>) -> Response {
    reply(app.hub().mark_version(&id, b["keep"] == true).map(|_| json!({"ok": true})).map_err(String::from))
}
// tệp đính kèm, xem files.rs
async fn put_file(State(app): Ctx, body: Bytes) -> Response {
    if body.is_empty() || body.len() as u64 > files::MAX { return reply(Err("Tệp rỗng hoặc lớn quá 64 MB".into())) }
    let (root, size) = (app.hub().files.root(), body.len());
    // băm và ghi ngoài khoá: tệp lớn không được làm đứng người đang gõ
    match tokio::task::spawn_blocking(move || files::store(&root, &body)).await {
        Ok(Ok(hash)) => {
            app.hub().files.stored(&hash);
            reply(Ok(json!({"ok": true, "hash": hash, "size": size})))
        }
        e => {
            log!("Không cất được tệp: {e:?}");
            reply(Err("Không lưu được tệp xuống ổ cứng".into()))
        }
    }
}
/// `?co`: chưa có thì trả 204 thay cho 404, để trang hỏi dò mà không bị trình duyệt ghi lỗi
async fn get_file(State(app): Ctx, Path(hash): Path<String>, Query(q): Query<HashMap<String, String>>) -> Response {
    let path = app.hub().files.path(&hash);
    // Kiểm cả kho cũ, ngoài khoá của phòng. Giữ nguyên bản lỗi tới khi có bản đúng thay thế.
    let expected = hash.clone();
    let read = tokio::task::spawn_blocking(move || {
        let p = path?;
        if std::fs::metadata(&p).ok()?.len() > files::MAX { return Some(Err(())) }
        let b = std::fs::read(p).ok()?;
        Some(if !b.is_empty() && files::hash_of(&b) == expected { Ok(b) } else { Err(()) })
    }).await;
    let b = match read {
        Ok(Some(Ok(b))) => {
            let mut h = app.hub();
            if h.files.damaged.contains(&hash) { h.files.stored(&hash) }
            b
        }
        Ok(Some(Err(()))) => {
            app.hub().files.damaged.insert(hash);
            let status = if q.contains_key("co") { StatusCode::NO_CONTENT } else { StatusCode::NOT_FOUND };
            return (status, [("x-file-damaged", "1")]).into_response()
        }
        _ => return if q.contains_key("co") { StatusCode::NO_CONTENT } else { StatusCode::NOT_FOUND }.into_response(),
    };
    // nội dung do máy khác gửi: không bao giờ được chạy như một trang web của app
    ([(header::CONTENT_TYPE, "application/octet-stream"), (header::X_CONTENT_TYPE_OPTIONS, "nosniff"), (header::CONTENT_DISPOSITION, "attachment"), (header::CONTENT_SECURITY_POLICY, "sandbox")], b).into_response()
}
async fn want_file(State(app): Ctx, Path(hash): Path<String>, Json(b): Json<Value>) -> Response {
    let mut h = app.hub();
    let r = h.files.request(&hash, b["size"].as_u64().unwrap_or(0), b["now"] == true, b["limit"].as_u64().unwrap_or(files::MAX));
    h.pump_files();
    reply(r.map(|_| json!({"ok": true})).map_err(String::from))
}
async fn stop_file(State(app): Ctx, Path(hash): Path<String>) -> Response {
    app.hub().stop_file(&hash);
    reply(Ok(json!({"ok": true})))
}
async fn file_text(State(app): Ctx, Path(hash): Path<String>, Json(mut b): Json<HashMap<String, Vec<String>>>) -> Response {
    let Some(pages) = b.remove("pages") else { return StatusCode::BAD_REQUEST.into_response() };
    let root = app.hub().files.root();
    let key = hash.clone();
    let result = tokio::task::spawn_blocking(move || files::save_text(&root, &key, pages)).await.unwrap_or_else(|e| Err(std::io::Error::other(e)));
    match result {
        Ok(pages) => {
            app.hub().files.indexed(hash, pages);
            reply(Ok(json!({"ok": true})))
        }
        Err(e) => { log!("Không lưu được chữ của tệp {hash}: {e}"); reply(Err("Không lưu được chữ của tệp".into())) }
    }
}
async fn pending_pdfs(State(app): Ctx) -> Json<Vec<String>> {
    Json(app.hub().pending_pdfs())
}
/// Dọn các tệp không còn tài liệu nào nhắc tới (xem files::sweep)
async fn clean_files(app: Arc<App>, data: PathBuf) {
    app.hub().save_all();
    match tokio::task::spawn_blocking(move || files::sweep(&data)).await {
        Ok(Ok(names)) if !names.is_empty() => {
            let mut h = app.hub();
            let open = h.open_docs();
            log!("Dọn kho tệp: xoá {} file cũ không còn dùng", h.files.remove(&names, &open));
        }
        Ok(Err(e)) => log!("Chưa dọn kho tệp được: {e}"),
        _ => {}
    }
}
/// Mở phòng: {"password": "..."}; bỏ trống = ai ở gần cũng vào được
async fn host(State(app): Ctx, Json(b): Json<Value>) -> Response {
    let limit = hub::capacity(&b["limit"]);
    if b.get("limit").is_some() && limit.is_none() {
        return reply(Err("Số người không hợp lệ".into()));
    }
    app.hub().configure(&b);
    ble::become_host(&app, b["password"].as_str().unwrap_or(""), limit).await;
    reply(Ok(json!({"ok": true})))
}
async fn scan(State(app): Ctx) -> Response {
    reply(ble::scan(&app).await.map(|d| json!({"devices": d})))
}
async fn join(State(app): Ctx, Json(b): Json<Value>) -> Response {
    let id = b["id"].as_str().unwrap_or("").to_string();
    app.hub().configure(&b);
    reply(ble::become_client(&app, id).await.map(|_| json!({"ok": true})))
}
/// Khách nhập mật khẩu phòng; kết quả xem ở trạng thái (`locked`)
async fn unlock(State(app): Ctx, Json(b): Json<Value>) -> Response {
    app.hub().unlock(b["password"].as_str().unwrap_or(""));
    reply(Ok(json!({"ok": true})))
}
/// Đo tốc độ tới chủ phòng: {} = bắt đầu, {"stop": true} = huỷ. Tiến độ và kết quả nằm ở trạng thái (`measure`, `speed`).
async fn speed_test(State(app): Ctx, Json(b): Json<Value>) -> Response {
    let mut h = app.hub();
    if b["stop"] == true { h.speed_stop(); return reply(Ok(json!({"ok": true}))) }
    reply(h.speed_start().map(|_| json!({"ok": true})).map_err(String::from))
}
async fn chat_list(State(app): Ctx) -> Json<Value> {
    Json(app.hub().chat_list())
}
async fn chat_send(State(app): Ctx, Json(b): Json<Value>) -> Response {
    reply(app.hub().chat_send(&b).then(|| json!({"ok":true})).ok_or_else(|| "Không gửi được tin nhắn".into()))
}
async fn leave(State(app): Ctx) -> Response {
    ble::leave(&app).await;
    reply(Ok(json!({"ok": true})))
}

/// Mở app lần hai: đưa cửa sổ đang có ra trước
async fn show(State(app): Ctx) -> Json<Value> {
    let own = !app.browser.load(Relaxed) && app.window.as_ref().is_some_and(|w| w.send_event(window::Cmd::Show).is_ok());
    Json(json!({"shown": own}))
}

async fn take_room(State(app): Ctx, Json(b): Json<Value>) -> Response {
    let mut h = app.hub();
    if b["stop"] == true { h.stop_batch() } else { h.start_batch() }
    reply(Ok(json!({"ok": true})))
}

async fn pomo(State(app): Ctx, Json(b): Json<Value>) -> Response {
    reply(app.hub().pomo_command(&b))
}

/// Đẩy trạng thái cho giao diện mỗi khi đổi; cũng là cách biết còn cửa sổ nào mở không
async fn events(State(app): Ctx, up: WebSocketUpgrade) -> Response {
    up.on_upgrade(move |mut ws| async move {
        app.windows.fetch_add(1, Relaxed);
        app.had_window.store(true, Relaxed);
        let mut last = Value::Null;
        let mut t = tokio::time::interval(Duration::from_millis(250));
        loop {
            tokio::select! {
                _ = t.tick() => {
                    let mut status = app.hub().status();
                    if status != last {
                        last = status.clone();
                        if !status["pomo"].is_null() { status["pomoNow"] = json!(hub::pomo_now()) }
                        if ws.send(Message::Text(status.to_string().into())).await.is_err() { break }
                    }
                }
                m = ws.recv() => if !matches!(m, Some(Ok(_))) { break }
            }
        }
        app.windows.fetch_sub(1, Relaxed);
    })
}

async fn doc_ws(State(app): Ctx, Path(id): Path<String>, up: WebSocketUpgrade) -> Response {
    if !valid_id(&id) {
        return StatusCode::BAD_REQUEST.into_response();
    }
    up.max_message_size(64 << 20).max_frame_size(64 << 20).on_upgrade(move |mut ws: WebSocket| async move {
        let (tx, mut rx) = mpsc::unbounded_channel();
        let conn = app.hub().ws_open(&id, tx);
        loop {
            tokio::select! {
                Some(m) = rx.recv() => if ws.send(Message::Binary(m.into())).await.is_err() { break },
                m = ws.recv() => match m {
                    Some(Ok(Message::Binary(b))) => app.hub().handle(&id, conn, &b),
                    // Cùng socket với Yjs nên mọi lần gõ trước mốc này đã tới Hub.
                    Some(Ok(Message::Text(t))) if t.starts_with("flush:") => {
                        let Ok(seq) = t[6..].parse::<u32>() else { continue };
                        let reply = if app.hub().save_all() { "flushed" } else { "save-error" };
                        if ws.send(Message::Text(format!("{reply}:{seq}").into())).await.is_err() { break }
                    }
                    Some(Ok(Message::Close(_))) | Some(Err(_)) | None => break,
                    _ => {}
                }
            }
        }
        app.hub().ws_close(&id, conn);
    })
}

/// "Sóng" giả lập: mẩu nhỏ, phát tới mọi máy, có thể làm rơi mẩu. Chỉ bật khi chạy --debug-bus.
async fn busdebug(State(app): Ctx, up: WebSocketUpgrade) -> Response {
    // nhiều máy cùng giữ phòng được: máy đang không phát thì coi như không có trên sóng
    let many = !app.cfg.peers.is_empty();
    let on_air = |app: &App| app.hub().on_air();
    if app.cfg.bus_refuse || (many && !on_air(&app)) { return StatusCode::SERVICE_UNAVAILABLE.into_response() }
    up.on_upgrade(move |mut ws| async move {
        let peer = uuid::Uuid::new_v4().to_string();
        let mut rx = app.bus.subscribe();
        let mut n = 0usize;
        let mut watch = tokio::time::interval(Duration::from_millis(200));
        if many {
            let name = { let h = app.hub(); format!("{}{}", h.beacon(), h.room_name()) };
            if ws.send(Message::Text(name.into())).await.is_err() { return }
        }
        loop {
            tokio::select! {
                _ = watch.tick() => if many && !on_air(&app) && rx.is_empty() { break },
                c = rx.recv() => {
                    n += 1;
                    let Ok(c) = c else { continue };
                    if app.cfg.bus_drop > 0 && n.is_multiple_of(app.cfg.bus_drop) { continue }
                    if ws.send(Message::Binary(c.into())).await.is_err() { break }
                }
                m = ws.recv() => match m {
                    Some(Ok(Message::Binary(b))) => if on_air(&app) { app.hub().peer_chunk(&peer, app.cfg.bus_mtu.unwrap_or(517), &b) },
                    Some(Ok(Message::Close(_))) | Some(Err(_)) | None => break,
                    _ => {}
                }
            }
        }
        app.hub().disconnected_peer(&peer);
    })
}

// ---------------------------------------------------------------- mở bằng trình duyệt (chỉ khi máy không có webview)
fn spawn(cmd: &str, args: &[&str]) -> bool {
    use std::process::{Command, Stdio};
    Command::new(cmd).args(args).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().is_ok()
}
pub fn open_browser(url: &str) {
    if cfg!(target_os = "windows") {
        spawn("rundll32", &["url.dll,FileProtocolHandler", url]);
    } else {
        spawn(if cfg!(target_os = "macos") { "open" } else { "xdg-open" }, &[url]);
    }
}
fn open_window(url: &str) {
    let app_arg = format!("--app={url}");
    let size = "--window-size=1200,860";
    if cfg!(target_os = "windows") {
        for base in ["ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA"] {
            let Ok(dir) = std::env::var(base) else { continue };
            for exe in [r"Microsoft\Edge\Application\msedge.exe", r"Google\Chrome\Application\chrome.exe"] {
                let path = PathBuf::from(&dir).join(exe);
                if path.exists() && spawn(&path.to_string_lossy(), &[&app_arg, size]) {
                    return;
                }
            }
        }
    } else if cfg!(target_os = "macos") {
        for name in ["Google Chrome", "Microsoft Edge"] {
            if std::path::Path::new(&format!("/Applications/{name}.app")).exists() && spawn("open", &["-na", name, "--args", &app_arg, size]) {
                return;
            }
        }
    } else {
        for exe in ["google-chrome", "microsoft-edge", "chromium", "chromium-browser"] {
            if spawn(exe, &[&app_arg, size]) {
                return;
            }
        }
    }
    open_browser(url);
}

/// App đã chạy sẵn ở cổng này thì nhờ nó hiện cửa sổ. None = không phải StudyDocs; Some(false) = nó không có cửa sổ riêng.
async fn show_running(port: u16) -> Option<bool> {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let ask = async {
        let mut s = tokio::net::TcpStream::connect(("127.0.0.1", port)).await.ok()?;
        s.write_all(format!("POST /api/show HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").as_bytes()).await.ok()?;
        let mut out = String::new();
        s.read_to_string(&mut out).await.ok()?;
        if out.contains(r#""shown":true"#) { Some(true) } else { out.contains(r#""shown":false"#).then_some(false) }
    };
    tokio::time::timeout(Duration::from_secs(3), ask).await.ok().flatten()
}

struct Args {
    cfg: Config,
    data: PathBuf,
    open: bool,
    host: bool,
    port: Option<u16>,
}

fn main() {
    let home = std::env::var("USERPROFILE").or_else(|_| std::env::var("HOME")).map(PathBuf::from).unwrap_or_default();
    let mut a = Args {
        cfg: Config { port: 0, debug_bus: false, bus_refuse: false, test_limit: None, bus: None, bus_delay: Duration::from_millis(5), bus_drop: 0, bus_rate: 0, bus_rtt: Duration::ZERO, bus_mtu: None, peers: vec![], bus_mute: false },
        data: home.join("StudyDocs"), open: true, host: false, port: None,
    };
    let mut args = std::env::args().skip(1);
    while let Some(k) = args.next() {
        let mut val = || args.next().unwrap_or_else(|| { eprintln!("Thiếu giá trị cho {k}\n{USAGE}"); std::process::exit(2) });
        match k.as_str() {
            "--port" => a.port = val().parse().ok(),
            "--data" => a.data = val().into(),
            "--no-open" => a.open = false,
            "--host" => a.host = true,
            "--bus-refuse" => a.cfg.bus_refuse = true,
            "--max-people" => {
                a.cfg.test_limit = val().parse::<usize>().ok().and_then(|n| hub::capacity(&json!(n)));
                if a.cfg.test_limit.is_none() { eprintln!("{USAGE}"); return }
            }
            "--debug-bus" => a.cfg.debug_bus = true,
            "--bus" => a.cfg.bus = Some(val()),
            "--peers" => a.cfg.peers = val().split(',').filter(|u| !u.is_empty()).map(String::from).collect(),
            "--bus-mute" => a.cfg.bus_mute = true,
            "--bus-delay" => a.cfg.bus_delay = Duration::from_millis(val().parse().unwrap_or(5)),
            "--bus-drop" => a.cfg.bus_drop = val().parse().unwrap_or(0),
            "--bus-rate" => a.cfg.bus_rate = val().parse().unwrap_or(0),
            "--bus-rtt" => a.cfg.bus_rtt = Duration::from_millis(val().parse().unwrap_or(0)),
            "--bus-mtu" => a.cfg.bus_mtu = val().parse().ok(),
            _ => { println!("{USAGE}"); return }
        }
    }
    if !a.cfg.debug_bus && (a.cfg.bus_refuse || a.cfg.test_limit.is_some()) { eprintln!("{USAGE}"); return }
    let (open, profile) = (a.open, a.data.join(".app").join("webview"));
    let rt = tokio::runtime::Runtime::new().expect("không tạo được runtime");
    // Bluetooth luôn chạy ở luồng phụ: luồng chính dành cho cửa sổ
    if !open {
        rt.block_on(rt.spawn(async move {
            if let Some((app, _)) = start(a, None).await { stop_signal(&app).await; shutdown(&app).await }
        })).unwrap();
        return;
    }
    let el = window::event_loop();
    let proxy = el.create_proxy();
    let Some((app, url)) = rt.block_on(rt.spawn(start(a, Some(proxy.clone())))).unwrap() else { return };
    let b = app.clone();
    rt.spawn(async move { stop_signal(&b).await; let _ = proxy.send_event(window::Cmd::Quit); });
    let (c, page) = (app.clone(), url.clone());
    let fallback = move |e: String| {
        log!("Máy này không mở được webview ({e}), chuyển sang trình duyệt");
        c.browser.store(true, Relaxed);
        open_window(&page);
    };
    window::run(el, url, &profile, fallback, move || {
        let app = app.clone();
        let _ = rt.block_on(rt.spawn(async move { shutdown(&app).await }));
    })
}

fn lock_data(inner: &std::path::Path) -> std::io::Result<std::fs::File> {
    std::fs::create_dir_all(inner)?;
    let f = std::fs::OpenOptions::new().read(true).write(true).create(true).truncate(false).open(inner.join("khoa"))?;
    f.try_lock().map_err(std::io::Error::from)?;
    Ok(f)
}

#[cfg(test)]
#[test]
fn data_lock_is_exclusive_and_released_on_drop() {
    let dir = std::env::temp_dir().join(format!("studydocs-lock-{}", uuid::Uuid::new_v4()));
    let inner = dir.join(".app");
    let first = lock_data(&inner).unwrap();
    assert_eq!(lock_data(&inner).unwrap_err().kind(), std::io::ErrorKind::WouldBlock);
    drop(first);
    drop(lock_data(&inner).unwrap());
    std::fs::remove_dir_all(dir).unwrap();
}

/// Mở cổng, nạp tài liệu và chạy mọi việc nền. None = app đã chạy sẵn, chỉ cần hiện cửa sổ cũ.
async fn start(a: Args, proxy: Option<window::Proxy>) -> Option<(Arc<App>, String)> {
    let Args { mut cfg, data, open, host: host_now, port } = a;
    let want = port.unwrap_or(PORT);
    let listener = match tokio::net::TcpListener::bind(("127.0.0.1", want)).await {
        Ok(l) => l,
        Err(e) => {
            if let Some(shown) = show_running(want).await {
                if open && !shown { open_window(&format!("http://127.0.0.1:{want}/")) }
                return None;
            }
            if port.is_some() { eprintln!("Không mở được cổng {want}: {e}"); std::process::exit(1) }
            tokio::net::TcpListener::bind(("127.0.0.1", 0)).await.expect("không mở được cổng nào")
        }
    };
    let inner = data.join(".app");
    let lock = match lock_data(&inner) {
        // cổng mặc định bị chương trình khác chiếm nên app kia chạy ở cổng riêng: gọi cửa sổ của nó ra
        Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
            let at = std::fs::read_to_string(inner.join("cong")).ok().and_then(|s| s.trim().parse().ok());
            if let Some(p) = at {
                if let Some(shown) = show_running(p).await {
                    if open && !shown { open_window(&format!("http://127.0.0.1:{p}/")) }
                    return None;
                }
            }
            eprintln!("Một phiên StudyDocs khác đang dùng thư mục dữ liệu {}. Hãy đóng phiên đó trước.", data.display());
            std::process::exit(1)
        }
        Err(e) => { eprintln!("Không khoá được thư mục dữ liệu {}: {e}", data.display()); std::process::exit(1) }
        Ok(l) => l,
    };
    DATA_LOCK.set(lock).expect("đã giữ khoá thư mục dữ liệu");
    cfg.port = listener.local_addr().unwrap().port();
    let _ = std::fs::write(inner.join("cong"), cfg.port.to_string());
    let url = format!("http://127.0.0.1:{}/", cfg.port);
    let name = ["COMPUTERNAME", "HOSTNAME"].iter().find_map(|k| std::env::var(k).ok())
        .or_else(|| std::process::Command::new("hostname").output().ok().map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string()))
        .filter(|n| !n.is_empty()).unwrap_or_else(|| "StudyDocs".into());
    let hub = match Hub::new(data.clone(), name) {
        Ok(h) => h,
        Err(e) => { eprintln!("Không tạo được thư mục {}: {e}", data.display()); std::process::exit(1) }
    };
    if let Ok(f) = std::fs::File::create(inner.join("studydocs.log")) { let _ = LOG.set((Mutex::new(f), Instant::now())); }
    std::panic::set_hook(Box::new(|p| log!("LỖI: {p}")));
    let app = Arc::new(App {
        hub: Mutex::new(hub), cfg, bus: broadcast::channel(8192).0, air: tokio::sync::Mutex::new(Instant::now()), adapter: Default::default(), found: Default::default(), probing: Default::default(), using: Default::default(), sending: AtomicBool::new(false), sending_up: AtomicBool::new(false), task: Default::default(),
        window: proxy, browser: AtomicBool::new(false), windows: AtomicUsize::new(0), had_window: AtomicBool::new(false), quit: Default::default(),
    });

    let router = Router::new()
        .route("/", get(|| async { Html(PAGE) }))
        .route("/api/diagnostics", get(diagnostics)).route("/api/info", get(info)).route("/api/docs", get(docs)).route("/api/docs/{id}", delete(del))
        .route("/api/docs/{id}/meta", post(set_meta))
        .route("/api/docs/{id}/local", get(local_snapshot))
        .route("/api/docs/{id}/history", get(versions).post(mark_version)).route("/api/docs/{id}/history/{at}", get(version)).route("/api/search", get(search))
        .route("/api/files", post(put_file).layer(DefaultBodyLimit::max(files::MAX as usize + 1024))).route("/api/files/{hash}", get(get_file))
        .route("/api/files/pdf-pending", get(pending_pdfs))
        .route("/api/files/{hash}/want", post(want_file).delete(stop_file)).route("/api/files/{hash}/text", post(file_text).layer(DefaultBodyLimit::max(32 << 20)))
        .route("/api/host", post(host)).route("/api/scan", post(scan)).route("/api/join", post(join)).route("/api/leave", post(leave)).route("/api/unlock", post(unlock))
        .route("/api/take-room", post(take_room))
        .route("/api/pomo", post(pomo))
        .route("/api/chat", get(chat_list).post(chat_send))
        .route("/api/speed", post(speed_test)).route("/api/show", post(show)).route("/api/events", get(events)).route("/ws/{id}", get(doc_ws));
    let router = if app.cfg.debug_bus { router.route("/busdebug", get(busdebug)) } else { router };
    let router = router.layer(middleware::from_fn_with_state(app.clone(), guard)).with_state(app.clone());
    tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
    log!("StudyDocs đang chạy: {url}\nTài liệu lưu ở: {}", data.display());

    // nhịp mỗi giây: lưu file, dọn phiên; nếu đang dùng tạm trình duyệt thì tự tắt khi không còn cửa sổ nào
    let b = app.clone();
    tokio::spawn(async move {
        let mut t = tokio::time::interval(Duration::from_secs(1));
        let mut alone = Instant::now();
        let mut awake = awake::Awake::new();
        for n in 1u64.. {
            t.tick().await;
            if n % 86_400 == 600 { tokio::spawn(clean_files(b.clone(), data.clone())); } // 10 phút sau khi mở, rồi mỗi ngày
            let (busy, in_room) = { let mut h = b.hub(); h.tick(n); (h.on_air() && h.peers() > 0, h.role != hub::Role::None) };
            awake.set(in_room);
            if b.windows.load(Relaxed) > 0 || busy || !b.browser.load(Relaxed) || !b.had_window.load(Relaxed) { alone = Instant::now() }
            if alone.elapsed() > Duration::from_secs(15) { b.quit.notify_one(); return }
        }
    });
    if host_now { let b = app.clone(); tokio::spawn(async move { ble::become_host(&b, "", b.cfg.test_limit).await }); }
    Some((app, url))
}

async fn stop_signal(app: &App) {
    #[cfg(unix)]
    let term = async {
        match tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
            Ok(mut s) => { s.recv().await; }
            Err(_) => std::future::pending().await,
        }
    };
    #[cfg(not(unix))]
    let term = std::future::pending::<()>();
    tokio::select! {
        _ = app.quit.notified() => {}
        _ = term => {}
        // bản Windows không có console nên ctrl_c có thể báo lỗi ngay: khi đó bỏ qua
        _ = async { if tokio::signal::ctrl_c().await.is_err() { std::future::pending::<()>().await } } => {}
    }
}

async fn shutdown(app: &Arc<App>) {
    app.hub().save_all(); // lưu trước, lỡ Bluetooth kẹt cũng không mất chữ
    let _ = tokio::time::timeout(Duration::from_secs(5), ble::leave(app)).await;
    let mut saved = {
        let mut h = app.hub();
        h.closing = true;
        h.save_all()
    };
    for _ in 0..4 {
        if saved { break }
        log!("Chưa lưu được hết tài liệu, sẽ thử lại sau 500 ms.");
        tokio::time::sleep(Duration::from_millis(500)).await;
        saved = app.hub().save_all();
    }
    if saved {
        log!("Đã lưu và tắt.");
    } else {
        log!("LỖI: Không lưu được hết tài liệu sau nhiều lần thử. Một số thay đổi có thể bị mất khi tắt.");
    }
}

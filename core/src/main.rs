//! StudyDocs: ghi chép chung qua Bluetooth LE, không cần wifi.
//! Một file chạy duy nhất: giữ tài liệu, nói chuyện Bluetooth và mở giao diện ở 127.0.0.1.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod ble;
mod hub;
mod wire;

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Path, Request, State};
use axum::http::{header, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{Html, IntoResponse, Response};
use axum::routing::{delete, get, post};
use axum::{Json, Router};
use hub::{valid_id, Hub, Role};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering::Relaxed};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};
use tokio::sync::{broadcast, mpsc, watch};
use tokio::task::JoinHandle;

const PAGE: &str = include_str!("../../dist/StudyDocs.html");
const PORT: u16 = 47615;
const USAGE: &str = "studydocs [--port N] [--data THƯ_MỤC] [--no-open] [--host]
  --host     mở phòng ngay khi chạy
  Để kiểm thử: --debug-bus (chủ phòng giả lập), --bus ws://127.0.0.1:PORT/busdebug (khách giả lập), --bus-delay MS, --bus-drop N (mất 1/N mẩu)";

pub struct Config {
    pub port: u16,
    pub debug_bus: bool,
    pub bus: Option<String>,
    pub bus_delay: Duration,
    pub bus_drop: usize,
}
type Task = (watch::Sender<bool>, JoinHandle<()>);
pub struct App {
    hub: Mutex<Hub>,
    pub cfg: Config,
    pub bus: broadcast::Sender<Vec<u8>>,
    pub adapter: tokio::sync::Mutex<Option<btleplug::platform::Adapter>>,
    pub found: Mutex<HashMap<String, (btleplug::platform::Peripheral, String)>>,
    pub task: tokio::sync::Mutex<Option<Task>>,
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
async fn del(State(app): Ctx, Path(id): Path<String>) -> Response {
    let remote = app.hub().delete_remote(&id);
    if let Some(rx) = remote {
        match tokio::time::timeout(Duration::from_secs(15), rx).await {
            Ok(Ok(m)) if m["ok"] == true => {}
            Ok(Ok(m)) => return reply(Err(m["error"].as_str().unwrap_or("Không xoá được").into())),
            _ => return reply(Err("Chủ phòng không trả lời. Thử lại sau.".into())),
        }
    }
    reply(app.hub().delete_local(&id).map(|_| json!({"ok": true})).map_err(String::from))
}
async fn host(State(app): Ctx) -> Response {
    ble::become_host(&app).await;
    reply(Ok(json!({"ok": true})))
}
async fn scan(State(app): Ctx) -> Response {
    reply(ble::scan(&app).await.map(|d| json!({"devices": d})))
}
async fn join(State(app): Ctx, Json(b): Json<Value>) -> Response {
    let id = b["id"].as_str().unwrap_or("").to_string();
    reply(ble::become_client(&app, id).await.map(|_| json!({"ok": true})))
}
async fn leave(State(app): Ctx) -> Response {
    ble::leave(&app).await;
    reply(Ok(json!({"ok": true})))
}

/// Đẩy trạng thái cho giao diện mỗi khi đổi; cũng là cách biết còn cửa sổ nào mở không
async fn events(State(app): Ctx, up: WebSocketUpgrade) -> Response {
    up.on_upgrade(move |mut ws| async move {
        app.windows.fetch_add(1, Relaxed);
        app.had_window.store(true, Relaxed);
        let mut last = String::new();
        let mut t = tokio::time::interval(Duration::from_millis(250));
        loop {
            tokio::select! {
                _ = t.tick() => {
                    let s = app.hub().status().to_string();
                    if s != last {
                        if ws.send(Message::Text(s.clone().into())).await.is_err() { break }
                        last = s;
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
    up.on_upgrade(move |mut ws| async move {
        let mut rx = app.bus.subscribe();
        let mut n = 0usize;
        loop {
            tokio::select! {
                c = rx.recv() => {
                    n += 1;
                    let Ok(c) = c else { continue };
                    if app.cfg.bus_drop > 0 && n.is_multiple_of(app.cfg.bus_drop) { continue }
                    if ws.send(Message::Binary(c.into())).await.is_err() { break }
                }
                m = ws.recv() => match m {
                    Some(Ok(Message::Binary(b))) => if app.hub().role == Role::Host { app.hub().host_chunk(&b) },
                    Some(Ok(Message::Close(_))) | Some(Err(_)) | None => break,
                    _ => {}
                }
            }
        }
    })
}

// ---------------------------------------------------------------- mở cửa sổ giao diện
fn spawn(cmd: &str, args: &[&str]) -> bool {
    use std::process::{Command, Stdio};
    Command::new(cmd).args(args).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().is_ok()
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
        spawn("rundll32", &["url.dll,FileProtocolHandler", url]);
    } else if cfg!(target_os = "macos") {
        for name in ["Google Chrome", "Microsoft Edge"] {
            if std::path::Path::new(&format!("/Applications/{name}.app")).exists() && spawn("open", &["-na", name, "--args", &app_arg, size]) {
                return;
            }
        }
        spawn("open", &[url]);
    } else {
        for exe in ["google-chrome", "microsoft-edge", "chromium", "chromium-browser"] {
            if spawn(exe, &[&app_arg, size]) {
                return;
            }
        }
        spawn("xdg-open", &[url]);
    }
}

/// App đã chạy sẵn ở cổng này chưa?
async fn already_running(port: u16) -> bool {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let ask = async {
        let mut s = tokio::net::TcpStream::connect(("127.0.0.1", port)).await.ok()?;
        s.write_all(format!("GET /api/info HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n").as_bytes()).await.ok()?;
        let mut out = String::new();
        s.read_to_string(&mut out).await.ok()?;
        Some(out.contains(r#""app":"studydocs""#))
    };
    tokio::time::timeout(Duration::from_secs(3), ask).await.ok().flatten().unwrap_or(false)
}

#[tokio::main]
async fn main() {
    let home = std::env::var("USERPROFILE").or_else(|_| std::env::var("HOME")).map(PathBuf::from).unwrap_or_default();
    let mut cfg = Config { port: 0, debug_bus: false, bus: None, bus_delay: Duration::from_millis(5), bus_drop: 0 };
    let (mut data, mut open, mut host_now, mut port) = (home.join("StudyDocs"), true, false, None);
    let mut args = std::env::args().skip(1);
    while let Some(a) = args.next() {
        let mut val = || args.next().unwrap_or_else(|| { eprintln!("Thiếu giá trị cho {a}\n{USAGE}"); std::process::exit(2) });
        match a.as_str() {
            "--port" => port = val().parse().ok(),
            "--data" => data = val().into(),
            "--no-open" => open = false,
            "--host" => host_now = true,
            "--debug-bus" => cfg.debug_bus = true,
            "--bus" => cfg.bus = Some(val()),
            "--bus-delay" => cfg.bus_delay = Duration::from_millis(val().parse().unwrap_or(5)),
            "--bus-drop" => cfg.bus_drop = val().parse().unwrap_or(0),
            _ => { println!("{USAGE}"); return }
        }
    }

    let want = port.unwrap_or(PORT);
    let listener = match tokio::net::TcpListener::bind(("127.0.0.1", want)).await {
        Ok(l) => l,
        Err(_) if already_running(want).await => {
            if open { open_window(&format!("http://127.0.0.1:{want}/")) }
            return;
        }
        Err(e) if port.is_some() => { eprintln!("Không mở được cổng {want}: {e}"); std::process::exit(1) }
        Err(_) => tokio::net::TcpListener::bind(("127.0.0.1", 0)).await.expect("không mở được cổng nào"),
    };
    cfg.port = listener.local_addr().unwrap().port();
    let url = format!("http://127.0.0.1:{}/", cfg.port);
    let name = ["COMPUTERNAME", "HOSTNAME"].iter().find_map(|k| std::env::var(k).ok())
        .or_else(|| std::process::Command::new("hostname").output().ok().map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string()))
        .filter(|n| !n.is_empty()).unwrap_or_else(|| "StudyDocs".into());
    let hub = match Hub::new(data.clone(), name) {
        Ok(h) => h,
        Err(e) => { eprintln!("Không tạo được thư mục {}: {e}", data.display()); std::process::exit(1) }
    };
    let app = Arc::new(App {
        hub: Mutex::new(hub), cfg, bus: broadcast::channel(8192).0, adapter: Default::default(), found: Default::default(), task: Default::default(),
        windows: AtomicUsize::new(0), had_window: AtomicBool::new(false), quit: Default::default(),
    });

    let router = Router::new()
        .route("/", get(|| async { Html(PAGE) }))
        .route("/api/info", get(info)).route("/api/docs", get(docs)).route("/api/docs/{id}", delete(del))
        .route("/api/host", post(host)).route("/api/scan", post(scan)).route("/api/join", post(join)).route("/api/leave", post(leave))
        .route("/api/events", get(events)).route("/ws/{id}", get(doc_ws));
    let router = if app.cfg.debug_bus { router.route("/busdebug", get(busdebug)) } else { router };
    let router = router.layer(middleware::from_fn_with_state(app.clone(), guard)).with_state(app.clone());
    tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });

    println!("StudyDocs đang chạy: {url}\nTài liệu lưu ở: {}", data.display());
    if host_now { ble::become_host(&app).await }
    if open { open_window(&url) }

    // nhịp mỗi giây: lưu file, dọn phiên, và tự tắt khi không còn cửa sổ nào
    let a = app.clone();
    tokio::spawn(async move {
        let mut t = tokio::time::interval(Duration::from_secs(1));
        let mut alone = Instant::now();
        for n in 1u64.. {
            t.tick().await;
            let busy = { let mut h = a.hub(); h.tick(n); h.role == Role::Host && h.peers() > 0 };
            if a.windows.load(Relaxed) > 0 || busy || !open || !a.had_window.load(Relaxed) { alone = Instant::now() }
            if alone.elapsed() > Duration::from_secs(15) { a.quit.notify_one(); return }
        }
    });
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
        // app cửa sổ trên Windows không có console nên ctrl_c có thể báo lỗi ngay: khi đó bỏ qua
        _ = async { if tokio::signal::ctrl_c().await.is_err() { std::future::pending::<()>().await } } => {}
    }
    ble::leave(&app).await;
    app.hub().save_all();
    println!("Đã lưu và tắt.");
}

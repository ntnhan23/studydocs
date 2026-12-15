//! Cửa sổ riêng của app: nhúng webview có sẵn của hệ điều hành (WebView2 / WKWebView / WebKitGTK).
use std::path::Path;
use tao::event::{Event, StartCause, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoop, EventLoopBuilder, EventLoopProxy};
use tao::window::{Icon, WindowBuilder};
use wry::{NewWindowResponse, WebContext, WebViewBuilder};

pub enum Cmd {
    Show,
    Title(String),
    Print,
    #[cfg_attr(windows, allow(dead_code))]
    Saved,
    #[cfg(target_os = "macos")]
    Flush,
    /// Menu "Paste and Match Style": báo cho trang trước
    #[cfg(target_os = "macos")]
    PastePlain,
    /// Trang đã sẵn sàng: ra lệnh dán
    #[cfg(target_os = "macos")]
    PasteNow,
    Quit,
}
pub type Proxy = EventLoopProxy<Cmd>;

pub fn event_loop() -> EventLoop<Cmd> {
    EventLoopBuilder::with_user_event().build()
}

/// Chạy tới khi đóng app. Không mở được webview thì gọi `fallback` (mở bằng trình duyệt) và chờ Cmd::Quit.
pub fn run(el: EventLoop<Cmd>, url: String, profile: &Path, fallback: impl FnOnce(String), mut on_exit: impl FnMut() + 'static) -> ! {
    let proxy = el.create_proxy();
    #[cfg(target_os = "macos")]
    let _menu = mac_menu(proxy.clone());
    let icon = Icon::from_rgba(include_bytes!("../../packaging/icon-64.rgba").to_vec(), 64, 64).ok();
    let mut ctx = WebContext::new(Some(profile.to_path_buf()));
    let built = WindowBuilder::new()
        .with_title("StudyDocs")
        .with_window_icon(icon)
        .with_inner_size(tao::dpi::LogicalSize::new(1200.0, 820.0))
        .with_min_inner_size(tao::dpi::LogicalSize::new(380.0, 480.0))
        .build(&el)
        .map_err(|e| e.to_string())
        .and_then(|window| {
            let (title, ipc, home) = (proxy.clone(), proxy.clone(), url.clone());
            let b = WebViewBuilder::new_with_web_context(&mut ctx)
                .with_url(&url)
                .with_clipboard(true)
                .with_hotkeys_zoom(true)
                .with_document_title_changed_handler(move |t| { let _ = title.send_event(Cmd::Title(t)); })
                .with_ipc_handler(move |r| match r.body().as_str() {
                    "print" => { let _ = ipc.send_event(Cmd::Print); }
                    #[cfg(target_os = "macos")]
                    "flushed" => { let _ = ipc.send_event(Cmd::Quit); }
                    #[cfg(target_os = "macos")]
                    "paste-plain" => { let _ = ipc.send_event(Cmd::PasteNow); }
                    _ => {}
                })
                // cửa sổ này chỉ hiện trang của app; liên kết ra ngoài thì nhờ trình duyệt
                .with_navigation_handler(move |u| u.starts_with(&home) || u.starts_with("blob:") || u == "about:blank")
                .with_new_window_req_handler(|u, _| {
                    if u.starts_with("http://") || u.starts_with("https://") { crate::open_browser(&u) }
                    NewWindowResponse::Deny
                });
            // Windows tự hiện khung tải về; hai hệ kia im lặng nên phải tự báo
            #[cfg(not(windows))]
            let b = { let p = proxy.clone(); b.with_download_completed_handler(move |_, _, ok| if ok { let _ = p.send_event(Cmd::Saved); }) };
            #[cfg(not(target_os = "linux"))]
            let view = b.build(&window);
            #[cfg(target_os = "linux")]
            let view = {
                use tao::platform::unix::WindowExtUnix;
                use wry::WebViewBuilderExtUnix;
                b.build_gtk(window.default_vbox().unwrap())
            };
            view.map(|v| (window, v)).map_err(|e| e.to_string())
        });
    let mut ui = match built {
        Ok(ui) => Some(ui),
        Err(e) => { fallback(e); None }
    };
    el.run(move |event, _, flow| {
        let _ = &ctx; // phải sống cùng webview
        if matches!(event, Event::NewEvents(StartCause::Init)) { *flow = ControlFlow::Wait }
        match event {
            #[cfg(target_os = "macos")]
            Event::WindowEvent { event: WindowEvent::CloseRequested, .. } | Event::UserEvent(Cmd::Flush) => {
                if let Some((_, v)) = &ui {
                    if let Err(e) = v.evaluate_script("window.flushEditor ? window.flushEditor() : window.ipc.postMessage('flushed')") {
                        crate::log!("Không yêu cầu lưu được: {e}");
                        *flow = ControlFlow::Exit;
                    }
                } else { *flow = ControlFlow::Exit }
            }
            #[cfg(not(target_os = "macos"))]
            Event::WindowEvent { event: WindowEvent::CloseRequested, .. } => {
                if let Some((w, _)) = &ui { w.set_visible(false) }
                *flow = ControlFlow::Exit;
            }
            Event::UserEvent(Cmd::Quit) => {
                if let Some((w, _)) = &ui { w.set_visible(false) }
                *flow = ControlFlow::Exit;
            }
            Event::UserEvent(cmd) => if let Some((w, v)) = &ui {
                match cmd {
                    Cmd::Show => { w.set_minimized(false); w.set_visible(true); w.set_focus() }
                    Cmd::Title(t) => w.set_title(if t.is_empty() { "StudyDocs" } else { &t }),
                    Cmd::Print => { let _ = v.print(); }
                    Cmd::Saved => { let _ = v.evaluate_script("window.savedNotice && window.savedNotice()"); }
                    #[cfg(target_os = "macos")]
                    Cmd::PastePlain => { let _ = v.evaluate_script("window.plainPaste ? window.plainPaste() : window.ipc.postMessage('paste-plain')"); }
                    #[cfg(target_os = "macos")]
                    Cmd::PasteNow => paste_as_plain_text(),
                    _ => {}
                }
            },
            Event::LoopDestroyed => { on_exit(); ui = None }
            _ => {}
        }
    })
}

/// macOS chỉ nhận Cmd+C/V/X/Z/Q khi app có menu tương ứng
#[cfg(target_os = "macos")]
fn mac_menu(proxy: Proxy) -> muda::Menu {
    use muda::accelerator::{Accelerator, Code, Modifiers};
    let quit = muda::MenuItem::with_id("quit", P::quit(None).text(), true, Some(Accelerator::new(Modifiers::META, Code::KeyQ)));
    // WKWebView không tự có phím dán không định dạng như Windows và Linux
    let plain = muda::MenuItem::with_id("paste-plain", "Paste and Match Style", true, Some(Accelerator::new(Modifiers::META | Modifiers::SHIFT, Code::KeyV)));
    let _ = muda::MenuEvent::set_event_handler(Some(std::sync::Arc::new(move |event| {
        if event.id.0 == "quit" { let _ = proxy.send_event(Cmd::Flush); }
        if event.id.0 == "paste-plain" { let _ = proxy.send_event(Cmd::PastePlain); }
    })));
    use muda::{Menu, PredefinedMenuItem as P, Submenu};
    let menu = Menu::new();
    let app = Submenu::with_items("StudyDocs", true, &[&P::about(None, None), &P::separator(), &P::hide(None), &P::separator(), &quit]);
    let edit = Submenu::with_items("Edit", true, &[&P::undo(None), &P::redo(None), &P::separator(), &P::cut(None), &P::copy(None), &P::paste(None), &plain, &P::select_all(None)]);
    let win = Submenu::with_items("Window", true, &[&P::minimize(None), &P::fullscreen(None), &P::close_window(None)]);
    for m in [app, edit, win].into_iter().flatten() { let _ = menu.append(&m); }
    menu.init_for_nsapp();
    menu
}

/// Gửi lệnh "dán chữ trơn" cho ô đang nhận phím (webview), như một mục menu có sẵn của macOS
#[cfg(target_os = "macos")]
fn paste_as_plain_text() {
    use std::ffi::{c_char, c_void};
    type Id = *mut c_void;
    #[link(name = "objc")]
    unsafe extern "C" {
        fn objc_getClass(name: *const c_char) -> Id;
        fn sel_registerName(name: *const c_char) -> Id;
        fn objc_msgSend();
    }
    unsafe {
        let send = objc_msgSend as unsafe extern "C" fn();
        let get: unsafe extern "C" fn(Id, Id) -> Id = std::mem::transmute(send);
        let act: unsafe extern "C" fn(Id, Id, Id, Id, Id) -> i8 = std::mem::transmute(send);
        let app = get(objc_getClass(c"NSApplication".as_ptr()), sel_registerName(c"sharedApplication".as_ptr()));
        if !app.is_null() {
            act(app, sel_registerName(c"sendAction:to:from:".as_ptr()), sel_registerName(c"pasteAsPlainText:".as_ptr()), std::ptr::null_mut(), std::ptr::null_mut());
        }
    }
}

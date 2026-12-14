//! Giữ máy thức và giữ app chạy đủ nhịp trong lúc đang ở trong phòng.
//! Máy tự ngủ khi để yên, hoặc macOS ghìm app đang nằm sau cửa sổ khác (App Nap), thì nhịp giữ
//! kết nối Bluetooth trễ quá 16-20 giây và các máy khác coi như máy này đã rời phòng.

pub struct Awake { wanted: bool, hold: Option<imp::Hold> }
impl Awake {
    pub fn new() -> Self { Awake { wanted: false, hold: None } }
    /// Gọi mỗi nhịp; chỉ làm việc khi trạng thái đổi
    pub fn set(&mut self, on: bool) {
        if on == self.wanted { return }
        self.wanted = on;
        self.hold = if on { imp::hold() } else { None };
        crate::log!("Giữ máy thức: {}", if !on { "thôi" } else if self.hold.is_some() { "bật" } else { "không bật được" });
    }
}

#[cfg(target_os = "macos")]
mod imp {
    use std::ffi::{c_char, c_void, CStr};
    type Id = *mut c_void;
    #[link(name = "objc")]
    unsafe extern "C" {
        fn objc_getClass(name: *const c_char) -> Id;
        fn sel_registerName(name: *const c_char) -> Id;
        fn objc_msgSend();
        fn objc_autoreleasePoolPush() -> *mut c_void;
        fn objc_autoreleasePoolPop(pool: *mut c_void);
    }
    #[link(name = "Foundation", kind = "framework")]
    unsafe extern "C" {}
    // NSActivityUserInitiated: không App Nap, máy không tự ngủ khi để yên. Màn hình vẫn được tắt.
    const USER_INITIATED: u64 = 0x00FF_FFFF;
    type Plain = unsafe extern "C" fn(Id, Id) -> Id;
    type Text = unsafe extern "C" fn(Id, Id, *const c_char) -> Id;
    type Begin = unsafe extern "C" fn(Id, Id, u64, Id) -> Id;
    type End = unsafe extern "C" fn(Id, Id, Id);
    unsafe fn sel(name: &CStr) -> Id { unsafe { sel_registerName(name.as_ptr()) } }
    unsafe fn class(name: &CStr) -> Id { unsafe { objc_getClass(name.as_ptr()) } }
    /// Mã hoạt động do NSProcessInfo trả về, đã retain
    pub struct Hold(usize);
    pub fn hold() -> Option<Hold> {
        unsafe {
            let send = objc_msgSend as unsafe extern "C" fn();
            let (plain, text, begin): (Plain, Text, Begin) = (std::mem::transmute(send), std::mem::transmute(send), std::mem::transmute(send));
            let pool = objc_autoreleasePoolPush();
            let info = plain(class(c"NSProcessInfo"), sel(c"processInfo"));
            let why = text(class(c"NSString"), sel(c"stringWithUTF8String:"), c"StudyDocs: in a shared room".as_ptr());
            let token = if info.is_null() || why.is_null() { std::ptr::null_mut() } else { begin(info, sel(c"beginActivityWithOptions:reason:"), USER_INITIATED, why) };
            let kept = (!token.is_null()).then(|| Hold(plain(token, sel(c"retain")) as usize));
            objc_autoreleasePoolPop(pool);
            kept
        }
    }
    impl Drop for Hold {
        fn drop(&mut self) {
            unsafe {
                let send = objc_msgSend as unsafe extern "C" fn();
                let (plain, end): (Plain, End) = (std::mem::transmute(send), std::mem::transmute(send));
                let pool = objc_autoreleasePoolPush();
                let info = plain(class(c"NSProcessInfo"), sel(c"processInfo"));
                if !info.is_null() { end(info, sel(c"endActivity:"), self.0 as Id) }
                plain(self.0 as Id, sel(c"release"));
                objc_autoreleasePoolPop(pool);
            }
        }
    }
}

#[cfg(windows)]
mod imp {
    use std::sync::mpsc::{channel, Sender};
    #[link(name = "kernel32")]
    unsafe extern "system" { fn SetThreadExecutionState(flags: u32) -> u32; }
    const CONTINUOUS: u32 = 0x8000_0000;
    const SYSTEM_REQUIRED: u32 = 0x0000_0001;
    /// Yêu cầu gắn với luồng đã gọi, nên có riêng một luồng giữ cho tới khi buông
    pub struct Hold(#[allow(dead_code)] Sender<()>);
    pub fn hold() -> Option<Hold> {
        let (tx, rx) = channel::<()>();
        std::thread::Builder::new().name("awake".into()).spawn(move || {
            unsafe { SetThreadExecutionState(CONTINUOUS | SYSTEM_REQUIRED) };
            let _ = rx.recv(); // trả về khi Hold bị bỏ
            unsafe { SetThreadExecutionState(CONTINUOUS) };
        }).ok()?;
        Some(Hold(tx))
    }
}

#[cfg(target_os = "linux")]
mod imp {
    use std::process::{Child, Command, Stdio};
    use std::time::{Duration, Instant};
    /// Lệnh systemd-inhibit đang giữ khoá của logind; khoá còn chừng nào lệnh còn chạy
    pub struct Hold(Child);
    pub fn hold() -> Option<Hold> {
        // Lệnh con chỉ ngồi đọc stdin, nên nó tự thoát khi app buông ống (rời phòng) hoặc app chết
        // giữa chừng: không bao giờ để lại khoá mồ côi làm máy thức mãi.
        let mut child = Command::new("systemd-inhibit")
            .args(["--what=sleep:idle", "--who=StudyDocs", "--why=StudyDocs: in a shared room", "--mode=block", "sh", "-c", "read _"])
            .stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().ok()?;
        // Máy không có logind hoặc bị từ chối thì lệnh thoát ngay
        std::thread::sleep(Duration::from_millis(150));
        match child.try_wait() { Ok(None) => Some(Hold(child)), _ => None }
    }
    impl Drop for Hold {
        fn drop(&mut self) {
            drop(self.0.stdin.take());
            let end = Instant::now() + Duration::from_millis(500);
            while Instant::now() < end {
                if let Ok(Some(_)) = self.0.try_wait() { return }
                std::thread::sleep(Duration::from_millis(20));
            }
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }
}

#[cfg(not(any(target_os = "macos", windows, target_os = "linux")))]
mod imp {
    pub struct Hold;
    pub fn hold() -> Option<Hold> { None }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn hold_and_release() {
        let mut a = Awake::new();
        a.set(true);
        // Linux: có logind thì giữ được, máy không có (máy chạy thử trong hộp kín) thì thôi, app vẫn chạy
        if cfg!(any(target_os = "macos", windows)) { assert!(a.hold.is_some()) }
        #[cfg(target_os = "linux")]
        {
            let listed = || std::process::Command::new("systemd-inhibit").arg("--list").output().ok()
                .filter(|o| o.status.success()).map(|o| String::from_utf8_lossy(&o.stdout).contains("StudyDocs"));
            let held = a.hold.is_some();
            eprintln!("giữ máy thức trên Linux: {held}, logind liệt kê: {:?}", listed());
            if held { assert_ne!(listed(), Some(false)) }
            a.set(false);
            if held { assert_ne!(listed(), Some(true)) }
        }
        // macOS liệt kê các yêu cầu giữ máy thức kèm lý do; của mình phải có trong đó
        #[cfg(target_os = "macos")]
        {
            let list = || String::from_utf8_lossy(&std::process::Command::new("pmset").args(["-g", "assertions"]).output().unwrap().stdout).into_owned();
            assert!(list().contains("StudyDocs: in a shared room"), "{}", list());
            a.set(false);
            assert!(!list().contains("StudyDocs: in a shared room"), "{}", list());
        }
        a.set(false);
        a.set(true);
        a.set(false);
        assert!(a.hold.is_none());
    }
}

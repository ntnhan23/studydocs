fn main() {
    #[cfg(windows)]
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        let mut r = winresource::WindowsResource::new();
        r.set_icon("../packaging/icon.ico").set("ProductName", "StudyDocs").set("FileDescription", "StudyDocs");
        r.compile().expect("không gắn được icon");
    }
    println!("cargo:rerun-if-changed=../packaging/icon.ico");
}

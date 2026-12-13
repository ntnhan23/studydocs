<img src="packaging/icon.png" width="96" alt="">

# StudyDocs

*[English below](#english)*

Ghi chép chung kiểu Google Docs cho nhóm ngồi cùng phòng, nối với nhau bằng Bluetooth LE. Không cần wifi, mạng LAN, tài khoản hay máy chủ.

**Tải app:** [trang Releases](https://github.com/ntnhan23/studydocs/releases/latest) có bản macOS, Windows và Linux, không cần đăng nhập. Mọi máy trong phòng dùng cùng một bản.

- Nhiều người gõ cùng lúc, thấy con trỏ của nhau, mất sóng vẫn ghi được rồi tự gộp lại
- Xếp trang theo môn học và thẻ, ghim trang hay dùng
- Tra cứu toàn bộ bằng Ctrl+K, gõ không dấu vẫn ra, mở đúng đoạn tìm thấy
- Công thức LaTeX: gõ `$...$` trong dòng, `$$...$$` thành khối, bấm để sửa
- Khối Định nghĩa, Định lý, Ví dụ, Lưu ý; khối code tô màu; gõ `/` để chèn nhanh
- Liên kết giữa các trang bằng `[[tên trang]]`, trang kia tự hiện "Được nhắc tới ở"
- Thẻ hỏi đáp ngay trong bài và mục Ôn tập giãn cách ngày, tiến độ riêng từng người
- 13 phông chữ đủ dấu tiếng Việt đóng gói sẵn
- Định dạng chữ, tiêu đề và mục lục, danh sách, bảng, dán ảnh, in/lưu PDF
- Tiếng Việt và tiếng Anh, nền sáng và tối
- Ẩn/hiện con trỏ của từng người
- App có cửa sổ riêng, một file chạy duy nhất, lõi Rust, cho Windows, macOS và Linux

Cách dùng và các giới hạn: [HUONG-DAN.md](HUONG-DAN.md).

**Tình trạng:** bản đầu. Đồng bộ nhiều máy mới được kiểm tra bằng đường truyền giả lập, kể cả khi sóng chậm và mất mẩu. Trên Windows đã phát phòng và quét bằng Bluetooth thật. Phòng có thể đặt mật khẩu: khi đó dữ liệu trên sóng được mã hoá (scrypt và ChaCha20-Poly1305). Phòng không đặt mật khẩu thì ai ở gần có app cũng vào được.

### Giới hạn nên biết

- Cả nhóm dùng chung khoá nên thành viên có thể giả làm chủ phòng. Người ghi lại tín hiệu có thể dò mật khẩu yếu khi không có mạng. Hãy dùng mật khẩu dài, khó đoán.
- Phòng có mật khẩu chưa chống phát lại. Máy nhận có thể chấp nhận lại gói xác thực hoặc lệnh cũ, kể cả từ phiên trước.
- Ai biết mã băm của tệp có thể xin tệp đó. Ảnh nhúng trực tiếp trong tài liệu chưa được tính vào giới hạn dung lượng đĩa.
- Chưa thử Bluetooth thật giữa hai máy. Chưa chạy thử trên macOS và Linux.
- Chế độ chuyển tiếp mới chạy bằng giả lập 20 máy trên một máy tính: độ trễ chữ trung vị khoảng 30 ms qua 1 chặng, 125 ms qua 2 chặng, 200 ms qua 3 chặng, lúc mất gói có khi 1–3 giây. Chưa biết card Bluetooth thật có vừa nối lên vừa nhận máy con cùng lúc ổn không.

## Tự build

Cần Node 22 và Rust bản ổn định. Linux cần thêm `libdbus-1-dev`, `libwebkit2gtk-4.1-dev` và `pkg-config`.

```sh
npm ci
npm run build            # phải chạy trước, lõi Rust nhúng file giao diện này
cd core
cargo build --release    # ra core/target/release/studydocs
```

Đóng gói kèm: phông chữ (giấy phép OFL), KaTeX (MIT), highlight.js (BSD-3) và lowlight (MIT), biểu tượng Lucide (ISC), pdf.js (Apache-2.0) cùng bộ giải ảnh OpenJPEG và JBIG2 của PDFium (BSD) và hai phông ký hiệu Foxit (BSD). Logo nằm ở `packaging/logo/`, đổi xong thì chạy `node packaging/icons.mjs` để dựng lại icon.

Chạy test: `cargo test` trong `core/`. Test giao diện bằng đường truyền giả lập: chép file chạy vào `dist/`, đặt biến `PLAYWRIGHT_CORE` trỏ tới thư mục `playwright-core`, rồi `bash test/all.sh`.

## English

Google Docs style shared notes for a group in the same room, connected over Bluetooth LE. No wifi, LAN, account or server.

**Download:** the [Releases page](https://github.com/ntnhan23/studydocs/releases/latest) has macOS, Windows and Linux builds, no sign-in needed. Every computer in a room must use the same release.

- Several people type at once and see each other's cursors. Lose the signal, keep writing, and it merges later
- Pages sorted by subject and tag, with pins
- Ctrl+K searches everything, with or without Vietnamese accents, and opens the matching passage
- LaTeX formulas: `$...$` inline, `$$...$$` as a block, click to edit
- Definition, Theorem, Example and Note blocks, highlighted code, and `/` to insert anything
- Link pages with `[[page name]]`; the other page shows "Mentioned in"
- Flashcards inside your notes with a spaced Review screen; progress is yours alone
- 13 bundled fonts with full Vietnamese support
- Text formatting, headings with an outline, lists, tables, pasted images, print/PDF
- Vietnamese and English, light and dark
- Show or hide each person's cursor
- Runs in its own window. A single executable with a Rust core for Windows, macOS and Linux

**How to use it:** everyone turns Bluetooth on and opens the app. One computer presses **Create room**, the others press **Join room** and pick it. On macOS, allow Bluetooth when asked. Expect about 5 to 7 computers per room, and slow images.

**Status:** first version. Multi-computer sync has only been tested over a simulated link, including slow and lossy ones. Broadcasting and scanning have run on real Bluetooth on Windows. A room can have a password, which also encrypts data over the air (scrypt and ChaCha20-Poly1305). Without one, anyone nearby with the app can read, edit and delete the host's documents.

### Known limitations

- The group shares a key, so a member can impersonate the host. Anyone who records the signal can try to guess a weak password offline. Use a long, hard-to-guess password.
- Password-protected rooms lack replay protection. A device may accept old authentication messages or commands again, even from a previous session.
- Anyone who knows a file’s hash can request it. Images embedded directly in documents do not count toward the disk quota yet.
- Bluetooth between two real computers remains untested. The app has not been run on macOS or Linux.
- Relay mode has only run in a 20-computer simulation on one PC: median text delay about 30 ms over 1 hop, 125 ms over 2, 200 ms over 3, sometimes 1–3 s under packet loss. Whether real Bluetooth adapters handle joining and accepting at the same time is unknown.

**How it works:** documents are [Yjs](https://github.com/yjs/yjs) CRDTs, with [yrs](https://github.com/y-crdt/y-crdt) in the Rust core. The host is a BLE peripheral and everyone else connects to it. Messages are cut into small chunks, checked with CRC32, and only lost chunks are sent again.

**Build:** use the commands above (Node 22, stable Rust, plus `libdbus-1-dev`, `libwebkit2gtk-4.1-dev` and `pkg-config` on Linux).

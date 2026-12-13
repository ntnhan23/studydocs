<img src="packaging/icon.png" width="96" alt="">

# StudyDocs

*[English below](#english)*

Ghi chép chung kiểu Google Docs cho cả nhóm ngồi cùng phòng. Các máy nối với nhau bằng Bluetooth LE: không cần wifi, mạng LAN, tài khoản hay máy chủ.

![Ba người cùng soạn một trang ôn tập Vật lý, thấy con trỏ của nhau](docs/anh/soan-thao.png)

### [⬇ Tải StudyDocs](https://github.com/ntnhan23/studydocs/releases/latest)

| Máy | File trên trang tải |
|---|---|
| macOS (chip M và Intel) | `StudyDocs-macos.zip` |
| Windows 10/11 | `studydocs.exe` |
| Linux | `studydocs-linux-x64.tar.gz` |

Trang tải không cần đăng nhập. **Mọi máy trong phòng phải dùng cùng một bản.**

## Kết nối phòng học chung

Một máy **tạo phòng**, các máy khác ngồi gần **vào phòng**. Từ lúc đó mọi người cùng đọc và sửa các trang của chủ phòng, gõ đến đâu máy khác thấy đến đó.

### 1. Cài và mở app

**macOS**
1. Giải nén `StudyDocs-macos.zip`, kéo **StudyDocs.app** vào thư mục Applications.
2. Mở app. Lần đầu macOS sẽ chặn vì app chưa có chữ ký của Apple. Vào **System Settings → Privacy & Security**, kéo xuống dưới, bấm **Open Anyway** (Vẫn mở). Chỉ làm vậy khi bạn tải app từ trang tải ở trên.
3. App hỏi quyền dùng Bluetooth thì bấm **Allow**. Nếu lỡ từ chối, vào **Privacy & Security → Bluetooth**, bật StudyDocs, nhấn **Cmd+Q** rồi mở lại app.

**Windows**
1. Bật Bluetooth: **Settings → Bluetooth & devices**. Tắt chế độ máy bay.
2. Chạy `studydocs.exe`. Nếu SmartScreen cảnh báo, bấm **More info → Run anyway**.

**Linux**
1. Cần BlueZ đang chạy và đã cài WebKitGTK 4.1.
2. Giải nén `studydocs-linux-x64.tar.gz`, rồi chạy `./studydocs` trong thư mục vừa giải nén.

Lần đầu mở, app hỏi tên của bạn. Tên này hiện cho người khác thấy trong phòng.

### 2. Một máy tạo phòng

Ở thanh bên trái, vào **Phòng học** rồi bấm **Tạo phòng**.

![Hộp thoại Tạo phòng: ô mật khẩu và số người tối đa](docs/anh/tao-phong.png)

- **Mật khẩu phòng** (không bắt buộc): đặt mật khẩu thì chỉ ai biết mới vào được, và dữ liệu trên sóng được mã hoá. Nên dài từ 8 ký tự. Bỏ trống thì ai ở gần có app cũng vào được.
- **Số người tối đa**, kể cả chủ phòng: từ 2 đến 24, mặc định 24.

Máy tạo phòng nên là máy để yên một chỗ suốt buổi, ví dụ laptop của người dẫn nhóm.

### 3. Các máy khác vào phòng

Nếu phòng báo khác phiên bản, cả nhóm cần tải cùng một bản StudyDocs ở trang Releases để vào chung phòng.

Vào **Phòng học**, bấm **Vào phòng**. App quét các phòng ở gần và hiện danh sách. Bấm vào phòng của nhóm mình. Nếu phòng có mật khẩu thì nhập mật khẩu.

![Danh sách phòng ở gần sau khi bấm Vào phòng](docs/anh/vao-phong.png)

*Ảnh chụp ở chế độ giả lập trên một máy tính, nên tên phòng hiện là "bus giả lập". Với Bluetooth thật, danh sách hiện tên máy của chủ phòng.*

Nên cho từng người vào lần lượt: chờ số người trên máy chủ phòng tăng lên rồi mới cho người tiếp theo vào.

### 4. Biết là đã nối

Trang **Phòng học** cho biết số người trong phòng và mỗi người đang mở trang nào.

| Máy chủ phòng | Máy đã vào phòng |
|---|---|
| ![Phòng học trên máy chủ: 3/24 người, đang giữ 2 kết nối Bluetooth](docs/anh/phong-hoc.png) | ![Phòng học trên máy khách: 3 người, nối qua MacBook của An, tầng 1](docs/anh/phong-hoc-khach.png) |

- Máy chủ phòng thấy dạng **"3/24 người, tầng 0"** và số kết nối Bluetooth đang giữ.
- Máy khách thấy mình **nối qua máy nào** và đang ở **tầng** mấy. Tầng 1 là nối thẳng vào chủ phòng.
- Góc trên trang soạn thảo hiện hình đại diện của những người đang mở cùng trang. Có thể ẩn ở **Cài đặt**.

### 5. Nhóm đông: máy tự nối qua nhau

Một card Bluetooth chỉ giữ được một số kết nối. Vì vậy với nhóm 15–20 người, máy đã vào phòng sẽ nhận thêm tối đa 3 máy khác (chế độ **chuyển tiếp**). Máy mới tự chọn chỗ nối gần nhất còn trống. Chữ đi qua từng tầng tới mọi máy.

Trong **Phòng học → Sơ đồ phòng**, ngôi sao đánh dấu chủ phòng, thẻ vàng là máy của bạn. Mỗi thẻ ghi tầng và số máy con nối trực tiếp. Khi một máy vào, rời hoặc đổi chỗ nối, sơ đồ tự cập nhật. Nếu đã đo tốc độ, đường nối tương ứng hiện độ trễ khứ hồi (ms).

```mermaid
graph TD
  H["Máy chủ phòng · tầng 0"] --> A["Máy A · tầng 1"]
  H --> B["Máy B · tầng 1"]
  H --> C["Máy C · tầng 1"]
  A --> A1["tầng 2"]
  A --> A2["tầng 2"]
  B --> B1["tầng 2"]
  C --> C1["tầng 2"]
  C --> C2["tầng 2"]
```

- Một máy chuyển tiếp rời phòng thì các máy nối qua nó tự tìm chỗ khác. Không mất chữ.
- Máy chủ phòng rời thì một máy khác lên thay, nhưng chỉ chia sẻ được các trang đã đồng bộ trong phòng.
- Chế độ này mặc định bật. Muốn tắt thì vào **Cài đặt → Cho máy khác nối qua máy này**. Ở đó cũng chỉnh được số máy nối trực tiếp tối đa.
- Nếu chuyển tiếp chập chờn, tắt nó trên mọi máy và chia nhóm thành 2–3 phòng nhỏ.

### 6. Chưa cài app vẫn vào được phòng

Mở file `StudyDocs.html` (có sẵn trong gói tải) bằng Chrome hoặc Edge, vào **Phòng học** rồi bấm **Vào phòng**. Cách này chỉ vào được phòng, không tạo được phòng. Trên Linux, Chrome thường phải bật `chrome://flags/#enable-experimental-web-platform-features`.

### Không nối được thì làm gì

| Gặp lỗi | Thử cách này |
|---|---|
| Bấm **Vào phòng** không thấy phòng nào | Kiểm tra chủ phòng đã bấm **Tạo phòng** chưa. Ngồi gần nhau hơn rồi quét lại. Mọi máy phải dùng cùng một bản app. |
| Mac không thấy ai, hoặc không tạo được phòng | Vào **System Settings → Privacy & Security → Bluetooth**, bật StudyDocs, **Cmd+Q** rồi mở lại. |
| Windows báo không dùng được Bluetooth | Bật Bluetooth, tắt chế độ máy bay. Nếu cửa sổ app không mở, cài Edge. |
| "Phòng đã đầy" | Phòng đã đủ số người đặt khi tạo. Nhờ một người rời phòng, hoặc chủ phòng tạo lại phòng với số người lớn hơn. |
| "Máy chủ phòng không nhận thêm kết nối Bluetooth" | Card Bluetooth của máy chủ đã hết chỗ. Bật chế độ chuyển tiếp trên các máy đã vào, để máy mới nối qua họ. |
| Sai mật khẩu | Hỏi lại chủ phòng. Mật khẩu phân biệt chữ hoa và chữ thường. |
| Bị rớt khỏi phòng | App tự nối lại. Chữ gõ lúc mất sóng vẫn được giữ và gộp lại khi nối lại. |

Gặp lỗi khác thì vào **Phòng học**, bấm **Sao chép nhật ký** rồi dán vào tin nhắn gửi người làm app. Nhật ký đã lọc bớt dữ liệu nhạy cảm, nhưng vẫn nên đọc qua trước khi gửi.

Các bước chi tiết hơn và kịch bản chạy thử cả nhóm nằm trong [HUONG-DAN.md](HUONG-DAN.md).

## Tính năng

**Soạn thảo cùng lúc.** Nhiều người gõ cùng một trang, thấy con trỏ và tên của nhau. Mất sóng vẫn gõ tiếp được, nối lại thì tự gộp. Có định dạng chữ, tiêu đề kèm mục lục, danh sách, bảng, dán ảnh bằng Ctrl+V, đính kèm PDF và xem PDF ngay trong app. Có 13 phông chữ đủ dấu tiếng Việt.

**Công thức và khối học tập.** Gõ `$...$` cho công thức trong dòng, `$$...$$` cho công thức riêng một khối, bấm vào để sửa. Có khối Định nghĩa, Định lý, Ví dụ, Lưu ý, và khối code tô màu. Gõ `/` để chèn nhanh mọi thứ.

**Thẻ hỏi đáp và Ôn tập.** Viết thẻ hỏi đáp ngay trong bài. Mục **Ôn tập** nhắc lại theo lịch giãn cách, mỗi người có tiến độ riêng.

**Môn học, thẻ và liên kết.** Xếp trang theo môn, tô màu môn, gắn thẻ, ghim trang hay dùng. Gõ `[[tên trang]]` để liên kết sang trang khác, trang kia tự hiện mục "Được nhắc tới ở".

![Trang tổng quan: các môn học, trang viết tiếp và thẻ cần ôn hôm nay](docs/anh/thu-vien.png)

**Tra cứu bằng Ctrl+K.** Tìm trong mọi trang, gõ không dấu vẫn ra, bấm vào kết quả là mở đúng đoạn đó.

![Hộp tra cứu Ctrl+K tìm "dong nang" ra các đoạn có chữ "động năng"](docs/anh/tra-cuu.png)

**Bảng trắng.** Vẽ hình, mũi tên, chữ và vẽ tay, cả nhóm cùng vẽ. Khay bút có bút bi, bút máy, bút chì, bút lông, dạ quang và bút chỉ laser. Mỗi cây nhớ màu và độ đậm riêng, chỉnh bằng thanh kéo. Tẩy xoá cả nét hoặc xoá từng đoạn. Tải về dạng PNG hoặc SVG.

![Bảng trắng với hình tròn, mũi tên, chữ và bảng chỉnh nét vẽ](docs/anh/bang-ve.png)

**Bình luận và trò chuyện.** Chọn chữ rồi bấm Ctrl+Alt+M để bình luận bên lề, trả lời theo luồng, đánh dấu đã xong, gõ @tên để nhắc ai đó. Cả phòng có một khung trò chuyện riêng, không lẫn vào trang.

**Làm việc nhóm trong phòng.** Bình chọn nhanh cho cả phòng. Pomodoro chung để cả nhóm học và nghỉ cùng nhịp. Bật **Tô màu theo người viết** để thấy đoạn nào do ai gõ. Khách đưa được trang của mình vào phòng. Lưu cả phòng về máy để giữ lại sau khi rời.

**Mẫu trang.** Tạo trang mới từ mẫu Cornell, đề cương, biên bản hoặc giải bài tập. Ctrl+F để tìm trong trang đang mở.

**Lịch sử, xuất và nhập.** Xem lại và khôi phục các phiên bản cũ của trang. Xuất trang ra Markdown, in hoặc lưu PDF. Nhập file `.md`.

**Sáng, tối và hai ngôn ngữ.** Nền sáng hoặc tối, giao diện tiếng Việt hoặc tiếng Anh. Tắt được hiệu ứng chuyển động. Ẩn được con trỏ của từng người, trạng thái lưu và hình đại diện.

| Nền tối | Cài đặt |
|---|---|
| ![Trang soạn thảo ở nền tối](docs/anh/nen-toi.png) | ![Hộp Cài đặt: tên, ngôn ngữ, nền tối, chuyển tiếp, hiện con trỏ](docs/anh/cai-dat.png) |

## Cách hoạt động

- **Không có máy chủ.** Mọi trang nằm trên máy của chủ phòng. Khách giữ bản sao để gõ tiếp khi mất sóng.
- **Bluetooth LE.** Máy chủ phòng phát sóng, các máy khác nối vào. Dữ liệu được cắt thành mẩu nhỏ, kiểm tra bằng CRC32, chỉ gửi lại mẩu bị mất. Ảnh và tệp đi riêng một làn để chữ không phải chờ.
- **Gộp tự động.** Trang là CRDT [Yjs](https://github.com/yjs/yjs) ([yrs](https://github.com/y-crdt/y-crdt) trong lõi Rust), nên nhiều người sửa cùng lúc vẫn ra cùng một kết quả, không cần khoá.
- **Hình sao và chuyển tiếp.** Nhóm nhỏ nối thẳng vào chủ phòng. Nhóm đông thì xếp thành cây như sơ đồ ở trên.
- **Mật khẩu.** Mật khẩu được biến thành khoá bằng scrypt, dữ liệu mã hoá bằng ChaCha20-Poly1305.

## Giới hạn đã biết

Đây là bản đầu. Nói thật những gì đã và chưa thử:

- **Đã thử bằng Bluetooth thật:** hai máy, MacBook làm chủ phòng (bản 0.2.0) và máy Windows làm khách (bản thử 0.3), gõ chung một trang. Khoảng 17 KB/s chiều lên, 37 KB/s chiều xuống.
- **Mới thử bằng giả lập:** các tính năng của bản 0.3 (bình luận, trò chuyện, bình chọn, Pomodoro, tô màu người viết, đưa trang vào phòng, lưu cả phòng, kiểu bút) và đồng bộ nhiều máy khi sóng chậm, mất mẩu. Chưa thử các tính năng này giữa hai máy thật.
- **Chưa thử:** app trên Linux thật.
- **Cả phòng phải dùng cùng một bản StudyDocs.** Bản 0.3 và bản 0.2 không được hỗ trợ dùng chung một phòng. Tải bản mới ở trang Releases.
- **Chế độ chuyển tiếp** mới chạy bằng giả lập 20 máy trên một máy tính. Độ trễ chữ trung vị khoảng 30 ms qua 1 tầng, 125 ms qua 2 tầng, 200 ms qua 3 tầng, lúc mất gói có khi 1–3 giây. Chưa biết card Bluetooth thật có vừa nối lên vừa nhận máy khác cùng lúc ổn không.
- Cả nhóm dùng chung một khoá, nên thành viên có thể giả làm chủ phòng. Người ghi lại tín hiệu có thể dò mật khẩu yếu khi không có mạng. Hãy dùng mật khẩu dài, khó đoán.
- Phòng có mật khẩu chưa chống phát lại: máy nhận có thể chấp nhận lại gói xác thực hoặc lệnh cũ, kể cả từ phiên trước.
- Ai biết mã băm của tệp có thể xin tệp đó. Ảnh nhúng thẳng trong trang chưa được tính vào giới hạn dung lượng.
- App macOS chưa có chữ ký Developer ID của Apple, nên lần đầu phải bấm **Open Anyway**.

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

## Giấy phép

Copyright (C) 2026 ntnhan23

StudyDocs là phần mềm tự do theo giấy phép [GNU GPL phiên bản 3](LICENSE) (GPL-3.0-only). Bạn được dùng, sửa và chia sẻ lại, nhưng phải giữ ghi công, và khi phát hành bản đã sửa thì phải công khai mã nguồn theo cùng giấy phép GPL-3.0. Các thư viện đi kèm giữ giấy phép riêng của chúng, xem [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

## English

Google Docs style shared notes for a group sitting in the same room, connected over Bluetooth LE. No wifi, LAN, account or server.

**[Download StudyDocs](https://github.com/ntnhan23/studydocs/releases/latest)** for macOS (Apple silicon and Intel), Windows and Linux. No sign-in needed. **Every computer in a room must use the same release.**

### Joining a shared room

1. **Install and open.** On macOS, unzip, move StudyDocs.app to Applications, open it, then allow it under **System Settings → Privacy & Security → Open Anyway** and press **Allow** when asked for Bluetooth. On Windows, turn Bluetooth on and run `studydocs.exe`. On Linux, you need BlueZ and WebKitGTK 4.1.
2. **One computer creates the room.** Go to **Study room → Create room**. A password is optional; with one, only people who know it can join and data over the air is encrypted. Choose a limit of 2 to 24 people, including the host.
3. **Everyone else joins.** Go to **Study room → Join room** and pick the room from the list. Join one person at a time.
4. **Check the connection.** The Study room page shows the people count, which computer you connect through and your level (level 1 connects straight to the host).
5. **Large groups relay automatically.** Each computer in the room accepts up to 3 more, forming a tree, so 15–20 people do not all hang off the host. Turn it off under **Settings → Let other computers connect through this one**. If relaying is unstable, turn it off everywhere and split into 2–3 smaller rooms.
6. **No app?** Open `StudyDocs.html` in Chrome or Edge and press **Join room**. It can join but not create a room.

Under **Study room → Room map**, a star marks the host and a yellow card marks your device. Each card shows the level and direct child count. The tree updates as devices join, leave or reconnect through a different parent. A link shows its round-trip time in milliseconds when a speed test has measured it.

If something fails, press **Copy log** in the Study room and send it to whoever maintains the app. See [HUONG-DAN.md](HUONG-DAN.md) for the full guide.

### Features

Typing together with live cursors and offline merging · margin comments with threads and @mentions, plus a room chat · polls, a shared Pomodoro timer and author colors · page templates and Ctrl+F · pen tray with ballpoint, fountain pen, pencil, felt pen, highlighter and laser · headings, lists, tables, images and PDF attachments · LaTeX formulas · Definition, Theorem, Example and Note blocks · flashcards with a spaced Review screen · subjects, tags, pins and `[[page links]]` · Ctrl+K search that ignores Vietnamese accents · a shared whiteboard · version history · Markdown and PDF export · light and dark themes · Vietnamese and English.

### Known limitations

- Everyone in a room must run the same StudyDocs version; mixing 0.3 and 0.2 in one room is not supported.
- Real Bluetooth has been tested between two computers: a MacBook hosting (version 0.2.0) and a Windows guest (0.3 test build) typing on the same page. The 0.3 features (comments, chat, polls, Pomodoro, author colors, sharing pages into a room, saving the whole room, pen types) and relay mode have only been tested over a simulated link. Linux remains untested on real hardware.
- The group shares one key, so a member can impersonate the host, and a weak password can be guessed offline from a recording. Password-protected rooms lack replay protection.
- Anyone who knows a file's hash can request it. Images embedded directly in pages do not count toward the disk quota.
- The macOS app has no Apple Developer ID signature.

### Build

Node 22 and stable Rust; on Linux also `libdbus-1-dev`, `libwebkit2gtk-4.1-dev` and `pkg-config`. Run `npm ci`, then `npm run build` (the Rust core embeds this UI file), then `cargo build --release` in `core/`.

### License

Copyright (C) 2026 ntnhan23

StudyDocs is free software under the [GNU GPL version 3](LICENSE) (GPL-3.0-only). You may use, modify and share it, but you must keep the attribution, and any modified version you distribute must be released as source code under GPL-3.0. Bundled libraries keep their own licenses; see [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

<img src="packaging/icon.png" width="96" alt="">

# StudyDocs

*[English below](#english)*

StudyDocs là app ghi chép chung cho một nhóm ngồi cùng phòng. Một máy tạo phòng, các máy khác ngồi gần vào phòng, rồi cả nhóm cùng viết, vẽ và bình luận trên cùng các trang. Các máy nối với nhau bằng Bluetooth: không cần wifi, mạng, tài khoản hay máy chủ.

![Ba người An, Bình, Chi cùng soạn một trang ôn tập Vật lý, thấy con trỏ của nhau](docs/anh/soan-thao.png)

## Mục lục

- [Tải và mở app](#tải-và-mở-app)
- [Phòng học chung](#phòng-học-chung)
  - [Tạo phòng](#tạo-phòng) · [Vào phòng](#vào-phòng) · [Biết là đã nối](#biết-là-đã-nối)
  - [Chia sẻ tài liệu vào phòng](#chia-sẻ-tài-liệu-vào-phòng) · [Bình luận](#bình-luận) · [Khoá trang](#khoá-trang-chỉ-xem) · [Bình chọn](#bình-chọn-nhanh) · [Tô màu theo người viết](#tô-màu-theo-người-viết)
  - [Nhóm đông](#nhóm-đông-máy-tự-nối-qua-nhau) · [Lưu cả phòng](#lưu-cả-phòng-về-máy) · [Khi chủ phòng rời đi](#khi-chủ-phòng-rời-đi) · [Đo tốc độ](#đo-tốc-độ-bluetooth) · [Không nối được](#không-nối-được-thì-làm-gì)
- [Cài đặt](#cài-đặt)
- [Các tính năng](#các-tính-năng)
- [Giới hạn hiện tại](#giới-hạn-hiện-tại)
- [Phím tắt](#phím-tắt)
- [Cách hoạt động](#cách-hoạt-động) · [Tự build](#tự-build) · [Giấy phép](#giấy-phép)

## Tải và mở app

### [⬇ Tải StudyDocs](https://github.com/ntnhan23/studydocs/releases/latest)

| Máy | File trên trang tải |
|---|---|
| macOS (chip M và Intel) | `StudyDocs-macos.dmg` |
| Windows 10/11 | `studydocs.exe` |
| Linux | `studydocs-linux-x64.tar.gz` |

Trang tải không cần đăng nhập. **Cả phòng nên dùng cùng bản 0.3.9.** Các bản 0.3.x vào chung phòng được, bản 0.2.0 thì không.

**macOS**
1. Mở `StudyDocs-macos.dmg`, kéo **StudyDocs** sang thư mục **Applications** ngay trong cửa sổ vừa hiện, rồi mở StudyDocs từ Applications.
2. Mở app. Lần đầu macOS sẽ chặn vì app chưa có chữ ký của Apple. Vào **System Settings → Privacy & Security**, kéo xuống dưới, bấm **Open Anyway** (Vẫn mở). Chỉ làm vậy khi bạn tải app từ trang tải ở trên.
3. App hỏi quyền dùng Bluetooth thì bấm **Allow**. Nếu lỡ từ chối, vào **Privacy & Security → Bluetooth**, bật StudyDocs, nhấn **Cmd+Q** rồi mở lại app.

**Windows**
1. Bật Bluetooth: **Settings → Bluetooth & devices**. Tắt chế độ máy bay.
2. Chạy `studydocs.exe`. Nếu SmartScreen cảnh báo, bấm **More info → Run anyway**.

**Linux**
1. Cần BlueZ đang chạy và đã cài WebKitGTK 4.1.
2. Giải nén `studydocs-linux-x64.tar.gz`, rồi chạy `./studydocs` trong thư mục vừa giải nén.

Lần đầu mở, app hỏi tên của bạn. Tên này hiện cho người khác thấy trong phòng, đổi lại được trong [Cài đặt](#cài-đặt).

**Chưa cài app?** Mở file `StudyDocs.html` (có trên trang tải) bằng Chrome hoặc Edge, vào **Phòng học** rồi bấm **Vào phòng**. Cách này chỉ vào được phòng, không tạo được phòng. Trên Linux, Chrome thường phải bật `chrome://flags/#enable-experimental-web-platform-features`.

## Phòng học chung

Một máy **tạo phòng**, các máy khác ngồi gần **vào phòng**. Từ lúc đó mọi người cùng đọc và sửa các trang trong phòng, gõ đến đâu máy khác thấy đến đó. Mọi thứ về phòng nằm ở mục **Phòng học** trên thanh bên trái.

### Tạo phòng

Vào **Phòng học**, bấm **Tạo phòng**.

![Hộp thoại Tạo phòng: ô mật khẩu và số người tối đa](docs/anh/tao-phong.png)

- **Mật khẩu phòng** (không bắt buộc): đặt mật khẩu thì chỉ ai biết mới vào được, và dữ liệu trên sóng được mã hoá. Nên dài từ 8 ký tự. Bỏ trống thì ai ở gần có app cũng vào được.
- **Số người tối đa**, kể cả chủ phòng: từ 2 đến 24, mặc định 24.

Máy tạo phòng nên là máy để yên một chỗ suốt buổi, ví dụ laptop của người dẫn nhóm.

> **Lưu ý về riêng tư:** khi bạn là chủ phòng, **mọi trang trong máy bạn đều thành tài liệu của phòng**. Ai vào phòng cũng đọc và sửa được hết. Trang nào không muốn chia sẻ thì đừng để trên máy chủ phòng, hoặc để người khác làm chủ phòng.

### Vào phòng

Vào **Phòng học**, bấm **Vào phòng**. App quét các phòng ở gần, mỗi phòng hiện bằng tên máy của chủ phòng. Bấm vào phòng của nhóm mình. Nếu phòng có mật khẩu thì nhập mật khẩu.

![Thẻ Kết nối sau khi bấm Vào phòng: danh sách có phòng "Máy của An"](docs/anh/vao-phong.png)

- Lúc đang nối, dòng trạng thái báo **Đang nối tới…**. Nối xong thì chấm cạnh **Phòng học** chuyển màu xanh.
- Nếu tên phòng có thêm chữ **(Khác phiên bản)**, phòng đó dùng bản StudyDocs không tương thích với bạn. App sẽ báo: *"Phòng này dùng bản StudyDocs khác. Mọi người cần cùng một bản (tải ở trang Releases)."* Cả nhóm tải cùng bản 0.3.2 là được.
- Nên cho từng người vào lần lượt: chờ số người trên máy chủ phòng tăng lên rồi mới cho người tiếp theo vào.

### Biết là đã nối

Trang **Phòng học** cho biết số người trong phòng và mỗi người đang mở trang nào.

![Phòng học trên máy chủ phòng: sơ đồ phòng, 3/24 người, đang giữ 2 kết nối Bluetooth, danh sách người trong phòng](docs/anh/phong-hoc.png)

- Máy chủ phòng thấy dạng **"3/24 người, tầng 0"** và số kết nối Bluetooth đang giữ.
- Máy khách thấy mình **nối qua máy nào** và ở **tầng** mấy. Tầng 1 là nối thẳng vào chủ phòng.

![Thẻ Kết nối trên máy khách: 3 người, nối qua Máy của An, tầng 1](docs/anh/phong-hoc-khach.png)

Con trỏ của người khác mặc định được ẩn cho đỡ rối. Muốn thấy con trỏ có tên của từng người khi mở cùng một trang, bấm nút hình con trỏ ở góc phải rồi bật **Hiện con trỏ của mọi người**. Muốn thấy thêm hình đại diện của những ai đang ở trong trang (góc trên), bật **Hiện hình đại diện người đang ở trong trang** trong [Cài đặt](#cài-đặt).

### Chia sẻ tài liệu vào phòng

**Chủ phòng** không cần làm gì: toàn bộ thư viện của chủ phòng chính là tài liệu của phòng (xem lưu ý riêng tư ở trên).

**Khách** muốn đưa bài của mình cho cả nhóm thì:
1. Vào **Phòng học**, kéo xuống thẻ **Trang của bạn trên máy này**.
2. Tick cả môn, hoặc chỉ vài trang.
3. Bấm **Đưa vào phòng**.

![Thẻ "Trang của bạn trên máy này": tick môn Hoá học với 2 trang, nút Đưa vào phòng và Đưa tệp vào phòng](docs/anh/dua-vao-phong.png)

App gửi **bản sao** vào phòng. Bản gốc vẫn ở máy bạn, ảnh và tệp đính kèm tới sau phần chữ. Cả phòng thấy thông báo kiểu *"Bình vừa đưa 2 trang vào phòng"*. Cũng có thể bấm nút hình máy bay giấy ngay trên hàng của trang trong danh sách, hoặc mở trang rồi bấm menu **⋮ → Đưa vào phòng**.

Muốn đưa file từ máy vào: bấm **Đưa tệp vào phòng**, hoặc thả thẳng file `.md`, PDF hay ảnh vào thẻ đó.

### Bình luận

Chọn một đoạn chữ, bấm **Ctrl+Alt+M** (Mac: **Cmd+Option+M**) hoặc nút bình luận trên thanh công cụ, rồi gõ ý kiến. Gõ `@` kèm đầy đủ tên người đó (ví dụ `@Bình`) để nhắc họ: người đó thấy chấm đỏ ở mục **Nhắc tới bạn**.

![Khung bình luận bên lề: An nhắc Bình xem lại công thức, Bình đang trả lời](docs/anh/binh-luan.png)

- Bấm **Trả lời** để trả lời theo luồng.
- Bấm **Đã xong** khi xử lý xong. Bình luận chuyển sang mục **Đã xong**, không mất.

### Khoá trang: chỉ xem

Chủ phòng, hoặc người tạo ra trang, bấm nút **Khoá: chỉ xem** ở góc trên trang. Người khác vẫn đọc được nhưng không sửa được, và thấy dòng **"Chủ phòng đang khoá trang này"** (hoặc "Người tạo đang khoá trang này"). Bấm **Mở khoá** để cho sửa lại.

![Máy của Bình thấy dòng "Chủ phòng đang khoá trang này", thanh công cụ soạn thảo bị ẩn](docs/anh/khoa-trang.png)

Đây là khoá mềm để tránh sửa nhầm, không phải bảo mật: ai cố tình dùng bản app sửa đổi vẫn có thể bỏ qua.

### Bình chọn nhanh

Trong trang, gõ `/binh chon` rồi Enter (hoặc **Chèn → Bình chọn**). Nhập câu hỏi và các lựa chọn, có thể bật **Ẩn danh**. Mỗi người bấm một lựa chọn, kết quả hiện ngay trên mọi máy. Người tạo bấm **Đóng bình chọn** khi chốt.

![Bình chọn "Hôm nào cả nhóm ôn chương 4?": Thứ Bảy 2 phiếu (Bình, Chi), Chủ Nhật 1 phiếu (An)](docs/anh/binh-chon.png)

### Tô màu theo người viết

Menu **⋮ → Tô màu theo người viết** tô mỗi đoạn theo màu của người đã gõ, để biết đoạn nào do ai viết. Bấm lần nữa để tắt.

![Trang có các đoạn tô màu theo người viết, kèm con trỏ của Bình](docs/anh/mau-nguoi-viet.png)

### Nhóm đông: máy tự nối qua nhau

Một card Bluetooth chỉ giữ được một số kết nối. Vì vậy với nhóm 15–20 người, máy đã vào phòng sẽ nhận thêm máy khác (chế độ **chuyển tiếp**, mặc định mỗi máy nhận tối đa 3). Máy mới tự chọn chỗ nối gần nhất còn trống. Chữ đi qua từng tầng tới mọi máy.

Thẻ **Sơ đồ phòng** cho thấy ai nối qua ai: ngôi sao đánh dấu chủ phòng, thẻ vàng là máy của bạn, mỗi thẻ ghi tầng và số máy con. Nếu đã đo tốc độ, đường nối hiện độ trễ khứ hồi (ms).

![Sơ đồ phòng: An là chủ phòng ở tầng 0, Bình và Chi ở tầng 1](docs/anh/so-do-phong.png)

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
- Tắt chế độ này hoặc đổi số máy nhận tối đa ở **[Cài đặt](#cài-đặt) → Cho máy khác nối qua máy này**.
- Nếu chuyển tiếp chập chờn, tắt nó trên mọi máy và chia nhóm thành 2–3 phòng nhỏ.

### Lưu cả phòng về máy

Khách bấm **Phòng học → Lưu cả phòng về máy này** để chép mọi trang của phòng về máy mình, giữ lại đọc sau khi rời phòng. Có thanh tiến độ, bấm lần nữa để dừng.

### Khi chủ phòng rời đi

Một máy khác trong phòng tự lên thay làm chủ phòng, mọi người không phải vào lại. Máy mới chỉ chia sẻ được những trang đã đồng bộ trong phòng trước đó. Chữ gõ lúc mất sóng vẫn được giữ và gộp lại khi nối lại.

### Đo tốc độ Bluetooth

Khách bấm **Phòng học → Đo tốc độ**. App gửi thử 200 KB tới máy nối trực tiếp rồi nhận ngược lại, mất từ vài giây đến nửa phút. Trong lúc đo vẫn ghi bình thường. Chủ phòng thấy số đo gần nhất.

### Không nối được thì làm gì

| Gặp lỗi | Thử cách này |
|---|---|
| Bấm **Vào phòng** không thấy phòng nào | Kiểm tra chủ phòng đã bấm **Tạo phòng** chưa. Ngồi gần nhau hơn rồi quét lại. |
| Tên phòng có chữ **(Khác phiên bản)** | Cả nhóm tải cùng bản 0.3.9 ở trang tải. |
| Mac không thấy ai, hoặc không tạo được phòng | Vào **System Settings → Privacy & Security → Bluetooth**, bật StudyDocs, **Cmd+Q** rồi mở lại. |
| Windows báo không dùng được Bluetooth | Bật Bluetooth, tắt chế độ máy bay. Nếu cửa sổ app không mở, cài Edge. |
| "Phòng đã đầy" | Phòng đã đủ số người đặt khi tạo. Nhờ một người rời phòng, hoặc chủ phòng tạo lại phòng với số người lớn hơn. |
| "Máy chủ phòng không nhận thêm kết nối Bluetooth" | Card Bluetooth của máy chủ đã hết chỗ. Bật chế độ chuyển tiếp trên các máy đã vào, để máy mới nối qua họ. |
| Sai mật khẩu | Hỏi lại chủ phòng. Mật khẩu phân biệt chữ hoa và chữ thường. |
| Bị rớt khỏi phòng | App tự nối lại. Chữ gõ lúc mất sóng vẫn được giữ và gộp lại khi nối lại. |

Gặp lỗi khác thì vào **Phòng học**, bấm **Sao chép nhật ký** rồi dán vào tin nhắn gửi người làm app. Nhật ký đã lọc bớt dữ liệu nhạy cảm, nhưng vẫn nên đọc qua trước khi gửi.

Các bước chi tiết hơn và kịch bản chạy thử cả nhóm nằm trong [HUONG-DAN.md](HUONG-DAN.md).

## Cài đặt

Bấm **biểu tượng bánh răng** cạnh tên bạn ở góc dưới bên trái.

| Nền sáng | Nền tối |
|---|---|
| ![Hộp Cài đặt ở nền sáng](docs/anh/cai-dat.png) | ![Hộp Cài đặt ở nền tối](docs/anh/cai-dat-toi.png) |

- **Tên của bạn**: tên hiện cho người khác trong phòng, cạnh con trỏ và bình luận.
- **Ngôn ngữ**: Tiếng Việt hoặc English.
- **Chế độ tối**: đổi nền sáng/tối.
- **Hiệu ứng chuyển động**: tắt nếu thấy rối mắt hoặc máy chậm.
- **Hiện trạng thái Bluetooth ở Tổng quan**: hiện dòng trạng thái kết nối ở trang Tổng quan.
- **Cho máy khác nối qua máy này**: bật/tắt chế độ chuyển tiếp cho nhóm đông.
- **Số máy nối trực tiếp tối đa**: từ 1 đến 23, mặc định 3. Hai mục này áp dụng khi tạo hoặc vào phòng lần sau.
- Dòng **Bluetooth: …**: cho biết đang trong phòng hay chưa và có bao nhiêu người.
- **Hiện trạng thái lưu và ghi chung** (mặc định tắt): bật lên thì góc trên trang hiện dòng "Đã lưu, đang ghi chung". Kể cả khi tắt, lỗi lưu hay mất kết nối vẫn luôn hiện.
- **Hiện hình đại diện người đang ở trong trang** (mặc định tắt): bật lên thì góc trên trang hiện các chấm tên của người đang mở cùng trang.
- **Con trỏ của người khác**: mặc định ẩn. Bật con trỏ của mọi người, rồi tắt riêng từng người nếu muốn. Công tắc này dùng chung cho trang và bảng vẽ (vệt laser trong bảng vẽ thì luôn hiện).

**Sao chép nhật ký** và **Đo tốc độ** nằm ở trang **Phòng học**, không nằm trong Cài đặt.

## Các tính năng

### Trang tổng quan và môn học

Trang **Tổng quan** có các cuốn vở theo môn, trang đang viết dở và thẻ cần ôn hôm nay. Bấm **+ Thêm môn** để tạo môn; trong trang của môn có **Đổi tên môn** (các trang đi theo tên mới) và **Đổi màu vở**. Muốn đổi tên một trang thì bấm biểu tượng cây bút ở dòng của trang đó, hoặc sửa thẳng ô tên khi đang mở trang. Gắn thẻ cho trang bằng nút **+ Môn, thẻ**, ghim trang hay dùng bằng biểu tượng ghim.

![Trang Tổng quan: 4 môn Hoá học, Lịch sử, Toán, Vật lý; danh sách Viết tiếp; thẻ Ôn tập hôm nay](docs/anh/thu-vien.png)

### Viết và định dạng

Có định dạng chữ, tiêu đề kèm mục lục tự động, danh sách, danh sách việc, bảng, căn lề, màu chữ, tô nền chữ và 13 phông chữ đủ dấu tiếng Việt. Phông mặc định của trang đổi được trong **Cài đặt** hoặc ở đầu menu phông (chỉ đổi trên máy mình). Chọn một tấm ảnh rồi bấm căn lề để đưa ảnh vào giữa hoặc sang phải. Dán ảnh bằng Ctrl+V. Mất sóng vẫn gõ tiếp được, nối lại thì tự gộp.

### Menu "/"

Gõ `/` ở đầu dòng để chèn nhanh: khối Định nghĩa, Định lý, Ví dụ, Lưu ý, thẻ hỏi đáp, bình chọn, liên kết tới trang, bảng vẽ, tệp PDF, công thức, khối code, mẫu trang… Gõ tiếp vài chữ không dấu để lọc.

Từ bản 0.3.5 có thêm: **khối thu gọn** (bấm mũi tên để mở, hợp để giấu lời giải, mỗi người tự mở trên máy mình), **câu trắc nghiệm** (gõ câu hỏi và các lựa chọn, bấm chữ cái của đáp án đúng; người làm bài chọn xong mới thấy đáp án), **hai cột**, **mục lục** tự gom các tiêu đề trong trang, và **ngắt trang** cho lúc in hoặc xuất PDF. Máy còn dùng bản 0.3 cũ hơn vẫn đọc được các khối này nhưng chỉ thấy chúng như khối Lưu ý.

![Menu "/" mở trong trang, liệt kê các khối có thể chèn](docs/anh/menu-lenh.png)

### Công thức và khối code

Gõ `$...$` cho công thức trong dòng, `$$...$$` cho công thức riêng một khối, bấm vào công thức để sửa. Khối code có tô màu theo ngôn ngữ (C++, Python, Java, JavaScript, TypeScript, Go, Rust, SQL, YAML, JSON, Dockerfile… chọn ở góc phải của khối), **Tab** và **Shift+Tab** để thụt lề, xuống dòng giữ nguyên mức thụt, và nút **Sao chép** ở góc trái.

### Liên kết giữa các trang

Gõ `[[tên trang]]` để liên kết sang trang khác. Trang được nhắc tới tự hiện mục **Được nhắc tới ở**.

### Tra cứu bằng Ctrl+K

Tìm trong mọi trang, kể cả chữ trong các file PDF đã đính kèm. Gõ không dấu vẫn ra. Bấm vào kết quả là mở đúng đoạn đó.

![Hộp tra cứu Ctrl+K: gõ "dong nang" ra các đoạn có chữ "động năng"](docs/anh/tra-cuu.png)

### Tìm và thay trong trang (Ctrl+F)

Tìm chữ trong trang đang mở, nhảy qua từng chỗ, bấm **▸** để hiện ô **Thay thế** / **Thay tất cả**.

![Thanh tìm trong trang: "động năng", 1/4 kết quả, các chỗ khớp được tô vàng](docs/anh/tim-thay.png)

### Thẻ hỏi đáp và Ôn tập

Viết thẻ **Hỏi / Đáp** ngay trong bài (gõ `/hoi dap`). Mục **Ôn tập** nhắc lại theo lịch giãn cách 1, 3, 7, 14, 30 rồi 60 ngày. Mỗi người có tiến độ riêng, lưu trên máy mình.

![Trang Ôn tập: thẻ "Vận tốc tăng gấp đôi thì động năng tăng mấy lần?" và nút Lật thẻ](docs/anh/on-tap.png)

### Mẫu trang

Bấm mũi tên cạnh **Trang mới** để tạo trang từ mẫu: Ghi chép Cornell, Đề cương ôn tập, Biên bản họp nhóm, Giải bài tập.

![Menu mẫu trang trong môn Lịch sử: Trang trắng, Ghi chép Cornell, Đề cương ôn tập, Biên bản họp nhóm, Giải bài tập](docs/anh/mau-trang.png)

### Ảnh và PDF

Kéo thả hoặc dán ảnh vào trang. Đính kèm PDF và xem ngay trong app, có tìm chữ trong PDF. Qua Bluetooth, ảnh và tệp đi riêng một làn để chữ không phải chờ, nhưng file lớn sẽ tới chậm.

### Bảng trắng và khối vẽ

Bấm **Bảng trắng** để tạo một trang toàn bảng vẽ, hoặc gõ `/bang ve` để chèn khối vẽ vào giữa bài. Cả nhóm vẽ cùng lúc.

![Bảng trắng: hình chữ nhật "Thế năng" nối mũi tên tới hình elip "Động năng", bảng thuộc tính bên phải](docs/anh/bang-ve.png)

- **Hình, mũi tên, chữ**: chọn trên thanh công cụ hoặc bấm phím số 1–0.
- **Bảng thuộc tính bên phải**: chỉnh **Màu nét**, **Màu tô**, **Kiểu tô** (gạch chéo, gạch lưới, tô đặc), độ đậm nét, kiểu nét, độ nguệch ngoạc. Nút nhỏ phía trên bảng để thu gọn hoặc mở lại.
- **Chấm nối**: rê chuột lên hình sẽ hiện 4 chấm. Kéo từ chấm ra là có mũi tên dính vào hình, di chuyển hình thì mũi tên đi theo.
- **Khay bút** ở góc phải: bút bi, bút máy, bút chì, bút lông, bút dạ quang và con trỏ laser (cả phòng thấy vệt laser, tự mờ khi dừng tay). Bấm lại vào bút đang chọn để chỉnh màu, độ đậm nét và độ đậm nhạt bằng thanh kéo. Mỗi cây nhớ cài đặt riêng.
- **Tẩy**: chọn **Xoá cả nét/hình** hoặc **Xoá một đoạn**, chỉnh cỡ đầu tẩy.
- Tải bảng về dạng PNG hoặc SVG từ menu **⋮**.

![Ô chỉnh bút máy: bảng màu, Độ đậm nét 3.5 px, Độ đậm nhạt 100%](docs/anh/khay-but.png)

### Lịch sử phiên bản

Menu **⋮ → Lịch sử phiên bản**: app tự chụp mốc khi bạn sửa trang, cách nhau ít nhất 10 phút. Chọn một mốc để xem, giữ nút **Giữ để khôi phục** để quay lại bản đó.

### Xuất và nhập

- Menu **⋮** của trang: **In hoặc lưu thành PDF (.pdf)** (Ctrl+P), tải về Markdown (.md), HTML (.html) hoặc file chữ (.txt).
- Trong một môn: **Xuất cả môn ra PDF** gộp mọi trang của môn thành một file.
- Nhập file `.md`: bấm **Nhập file .md** trong môn (khi đang trong phòng nút này là **Đưa tệp vào phòng**).

## Giới hạn hiện tại

Nói thật những gì đã và chưa thử:

- **Đã thử bằng Bluetooth thật:** hai máy, MacBook làm chủ phòng (bản 0.2.0) và máy Windows làm khách (bản thử 0.3), gõ chung một trang. Khoảng 17 KB/s chiều lên, 37 KB/s chiều xuống.
- **Mới thử bằng giả lập:** các tính năng của bản 0.3 (bình luận, bình chọn, khoá trang, tô màu người viết, đưa trang vào phòng, lưu cả phòng, khay bút, chấm nối) và đồng bộ nhiều máy khi sóng chậm, mất mẩu. Chưa thử các tính năng này giữa nhiều máy thật.
- **Chế độ chuyển tiếp** mới chạy bằng giả lập 20 máy trên một máy tính. Độ trễ chữ trung vị khoảng 30 ms qua 1 tầng, 125 ms qua 2 tầng, 200 ms qua 3 tầng, lúc mất gói có khi 1–3 giây. Chưa biết card Bluetooth thật có vừa nối lên vừa nhận máy khác cùng lúc ổn không.
- **Chưa thử:** app trên Linux thật.
- **Bluetooth chậm:** chữ đi nhanh, nhưng ảnh và PDF lớn mất khá lâu mới tới các máy.
- **Chưa chèn được ảnh vào bảng vẽ.**
- **Khoá trang là khoá mềm**, chỉ để tránh sửa nhầm.
- **Chủ phòng chia sẻ toàn bộ thư viện**, chưa chọn được chỉ chia sẻ vài môn.
- Cả nhóm dùng chung một khoá, nên thành viên có thể giả làm chủ phòng. Người ghi lại tín hiệu có thể dò mật khẩu yếu khi không có mạng. Hãy dùng mật khẩu dài, khó đoán.
- Phòng có mật khẩu chưa chống phát lại: máy nhận có thể chấp nhận lại gói xác thực hoặc lệnh cũ, kể cả từ phiên trước.
- Ai biết mã băm của tệp có thể xin tệp đó. Ảnh nhúng thẳng trong trang chưa được tính vào giới hạn dung lượng.
- App macOS chưa có chữ ký Developer ID của Apple, nên lần đầu phải bấm **Open Anyway**.
- Các bản 0.3.x dùng chung một phòng được, bản 0.2.0 thì không.

## Phím tắt

Trên Mac, dùng **Cmd** thay cho **Ctrl** và **Option** thay cho **Alt**.

| Phím | Việc |
|---|---|
| Ctrl+K | Tra cứu trong mọi trang |
| Ctrl+F | Tìm và thay trong trang đang mở |
| Ctrl+Alt+M | Bình luận đoạn đang chọn |
| Ctrl+Shift+K | Chèn liên kết |
| Ctrl+P | In hoặc lưu thành PDF |
| Ctrl+B / Ctrl+I / Ctrl+U | Đậm / nghiêng / gạch chân |
| Ctrl+Z / Ctrl+Shift+Z | Hoàn tác / làm lại |
| Ctrl+Shift+V | Dán chữ không kèm định dạng |
| `/` | Mở menu chèn nhanh |
| `[[` | Liên kết tới trang khác |
| `$...$` | Công thức |
| 1–0 (trên bảng vẽ) | Chọn công cụ vẽ |

## Cách hoạt động

- **Không có máy chủ.** Mọi trang nằm trên máy của chủ phòng. Khách giữ bản sao để gõ tiếp khi mất sóng.
- **Bluetooth LE.** Máy chủ phòng phát sóng, các máy khác nối vào. Dữ liệu được cắt thành mẩu nhỏ, kiểm tra bằng CRC32, chỉ gửi lại mẩu bị mất. Ảnh và tệp đi riêng một làn để chữ không phải chờ.
- **Gộp tự động.** Trang là CRDT [Yjs](https://github.com/yjs/yjs) ([yrs](https://github.com/y-crdt/y-crdt) trong lõi Rust), nên nhiều người sửa cùng lúc vẫn ra cùng một kết quả, không cần khoá.
- **Hình sao và chuyển tiếp.** Nhóm nhỏ nối thẳng vào chủ phòng. Nhóm đông thì xếp thành cây như sơ đồ ở trên.
- **Mật khẩu.** Mật khẩu được biến thành khoá bằng scrypt, dữ liệu mã hoá bằng ChaCha20-Poly1305.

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

Shared study notes for a group sitting in the same room. One computer creates a room, nearby computers join, and everyone writes, draws and comments on the same pages. The computers talk over Bluetooth LE: no Wi-Fi, internet, account or server.

**[Download StudyDocs](https://github.com/ntnhan23/studydocs/releases/latest)** for macOS (Apple silicon and Intel), Windows and Linux. No sign-in needed. **Everyone in a room should use 0.3.9.** All 0.3.x versions can share a room; 0.2.0 cannot.

### Install and open

- **macOS:** open `StudyDocs-macos.dmg`, drag StudyDocs to Applications and open it from there. The first time, allow it under **System Settings → Privacy & Security → Open Anyway**, then press **Allow** when asked for Bluetooth.
- **Windows:** turn Bluetooth on and run `studydocs.exe` (SmartScreen: **More info → Run anyway**).
- **Linux:** you need BlueZ and WebKitGTK 4.1; unzip and run `./studydocs`.
- **No app?** Open `StudyDocs.html` in Chrome or Edge and press **Join room**. It can join but not create a room.

### Joining a shared room

1. **Create a room** on one computer: **Study room → Create room**. A password is optional; with one, only people who know it can join and data over the air is encrypted. Choose a limit of 2 to 24 people, including the host. **The host's whole library becomes the room's documents**, so everyone in the room can read and edit all of it.
2. **Join** from the others: **Study room → Join room**, then pick the room (listed by the host computer's name). A room marked **(Different version)** needs everyone on the same release. Join one person at a time.
3. **Check the connection** on the Study room page: people count, which computer you connect through, your level, and the room map.
4. **Share your own pages** as a guest: **Study room → Your pages on this device**, tick a subject or pages, **Add to room**. The room gets a copy; your original stays. **Add files to room** (or drag and drop) brings in `.md`, PDF or image files.
5. **Large groups relay automatically.** Each computer in the room accepts up to 3 more by default, forming a tree. Change it under **Settings → Let other computers connect through this one**.
6. If the host leaves, another computer takes over with the pages already synced. Guests can **Save the whole room to this device** to keep everything.

If something fails, press **Copy log** in the Study room and send it to whoever maintains the app. See [HUONG-DAN.md](HUONG-DAN.md) for the full guide (in Vietnamese).

### Settings

Click the gear next to your name at the bottom left: your name, language (Vietnamese or English), dark mode, motion, Bluetooth status on the overview, relay on/off and the number of direct connections (1–23, default 3), save/sync status and avatars on the page (both off by default; save errors and lost connections always show), and other people's cursors (all or per person).

### Features

- **In the room:** typing together with live cursors (hidden by default, one click to show) and offline merging · margin comments with threads and `@mentions` (Ctrl+Alt+M) · view-only page lock for the host or the page's creator · quick polls, optionally anonymous · color by author · room map · speed test.
- **Writing:** headings with an outline, lists, checklists, tables, 13 fonts with full Vietnamese support · `/` menu · Definition, Theorem, Example and Note blocks · collapsible blocks, multiple-choice questions, two columns, table of contents, page breaks · LaTeX formulas · code blocks with Tab indentation and a copy button · `[[page links]]` with backlinks · page templates (Cornell, revision outline, meeting notes, worked problems).
- **Finding things:** Ctrl+K search across all pages and attached PDFs, ignoring Vietnamese accents · Ctrl+F find and replace · subjects, tags and pins.
- **Studying:** Q&A flashcards inside notes with a spaced Review screen (1, 3, 7, 14, 30, 60 days).
- **Whiteboard:** full-page board or a drawing block inside a page · shapes, arrows and text with a properties panel on the right (stroke color, fill color, fill style) · connection dots that keep arrows attached to shapes · pen tray with ballpoint, fountain pen, pencil, felt pen, highlighter and a laser pointer the whole room sees · stroke and partial erasers · PNG/SVG export.
- **Files:** images and PDF attachments with a built-in viewer · version history · print or save as PDF, Markdown, HTML and text export · export a whole subject to one PDF · import `.md`.

### Known limitations

- Real Bluetooth has been tested between two computers only: a MacBook hosting (version 0.2.0) and a Windows guest (0.3 test build). The 0.3 features and relay mode have only been tested over a simulated link. Linux remains untested on real hardware.
- Bluetooth is slow: text arrives quickly, large images and PDFs take a while. Images cannot be placed on the whiteboard yet.
- The page lock is a soft lock against accidental edits. The host shares its whole library; picking only some subjects is not possible yet.
- The group shares one key, so a member can impersonate the host, and a weak password can be guessed offline from a recording. Password-protected rooms lack replay protection.
- Anyone who knows a file's hash can request it. Images embedded directly in pages do not count toward the disk quota.
- The macOS app has no Apple Developer ID signature.

### Build

Node 22 and stable Rust; on Linux also `libdbus-1-dev`, `libwebkit2gtk-4.1-dev` and `pkg-config`. Run `npm ci`, then `npm run build` (the Rust core embeds this UI file), then `cargo build --release` in `core/`.

### License

Copyright (C) 2026 ntnhan23

StudyDocs is free software under the [GNU GPL version 3](LICENSE) (GPL-3.0-only). You may use, modify and share it, but you must keep the attribution, and any modified version you distribute must be released as source code under GPL-3.0. Bundled libraries keep their own licenses; see [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

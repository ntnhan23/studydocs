# Hướng dẫn dùng StudyDocs

StudyDocs là app ghi chép chung cho nhóm ngồi cùng phòng. Các máy nối với nhau bằng Bluetooth, không cần wifi, mạng LAN hay dây cáp.

**Tải app:** [trang Releases](https://github.com/ntnhan23/studydocs/releases/latest) có bản macOS, Windows và Linux, không cần đăng nhập GitHub. Mọi máy trong phòng phải dùng cùng một bản. / **Download:** the [Releases page](https://github.com/ntnhan23/studydocs/releases/latest) has macOS, Windows and Linux builds, no sign-in needed. Every computer in a room must use the same release.

## Chạy thử tối nay

1. Chép cùng một bản StudyDocs cho từng máy, đúng hệ điều hành. Bật Bluetooth, ngồi gần nhau và chỉ dùng tài liệu thử.
2. Trên Mac, mở **Phòng học → Tạo phòng**. Chọn trần từ 2 đến 24 người, kể cả chủ phòng. Để mặc định 24 khi đo sức chứa của card. Tạo một trang thử.
3. Cho từng máy bấm **Vào phòng**, chọn Mac và nhập mật khẩu nếu có. Chờ số người trên Mac tăng rồi mới thêm máy tiếp theo.
4. Mở cùng trang, mỗi người gõ một dòng và kiểm tra các máy khác đều thấy. Một khách vào **Phòng học → Đo tốc độ**. Ghi tốc độ lên, xuống và độ trễ.
5. Cho các khách rời phòng, đóng rồi mở lại phòng trên Mac. Vào lại, kiểm tra các dòng cũ rồi thêm dần từng người. Sau mỗi lượt, thử gõ và đo lại.
6. Ghi số người tối đa vẫn gõ được, số kết nối Bluetooth Mac đang giữ và số đo tương ứng. Khi lỗi, ghi giờ, bấm **Sao chép nhật ký** trên cả hai máy và dán vào ghi chú thử nghiệm trước khi tắt app.

**Xử lý nhanh.** Trên Mac, kiểm tra quyền Bluetooth của StudyDocs rồi mở lại app. Trên Windows, bật Bluetooth, tắt chế độ máy bay và thử Edge nếu cửa sổ app không mở. Trên Linux, kiểm tra BlueZ đang chạy và đã cài WebKitGTK 4.1. Nếu phòng đầy, nhờ một người rời phòng. Nếu card từ chối trước trần, đưa máy lại gần rồi thử giảm một kết nối.

**Chế độ chuyển tiếp.** Mặc định bật: máy đã vào phòng nhận thêm tối đa 3 máy khác, nên phòng 15–20 người không dồn hết vào Mac. Máy mới tự chọn chỗ nối gần nhất còn chỗ. Máy chuyển tiếp rời thì các máy nối qua nó tự tìm chỗ khác. Tắt ở **Cài đặt → Cho máy khác nối qua máy này**. Tối nay nên thử cả hai: bật chuyển tiếp với cả nhóm, rồi tắt trên mọi máy để so. Nếu chuyển tiếp chập chờn thì tắt nó và chia thành 2–3 phòng nhỏ.

## Tonight's test run

1. Copy the same release for each operating system. Turn on Bluetooth, sit close together and use test documents only.
2. On the Mac, create a room. The limit includes the host. Leave it at 24 to test the adapter. Create a test page.
3. Join one computer at a time. Select the Mac, enter the password if needed and wait for the Mac's people count to increase.
4. Each person types one line on the same page. Check that everyone sees every line. Have one guest run the speed test in the room view. Record upload, download and latency.
5. Have guests leave, then close and reopen the room on the Mac. Rejoin, check the earlier lines and add people one by one. Repeat typing and speed checks after each addition.
6. Record the largest working group, the Mac's Bluetooth connection count and the speed results. On failure, note the time and use **Copy log** on both computers. Paste each report into your test notes before quitting.

**Quick fixes.** On Mac, check Bluetooth permission and reopen StudyDocs. On Windows, enable Bluetooth, turn off airplane mode and try Edge if the app window fails to open. On Linux, check that BlueZ is running and WebKitGTK 4.1 is installed. If the room is full, ask someone to leave. If the adapter refuses a connection below the limit, move closer and try with one fewer connection.

**Relay mode.** On by default: a computer already in the room accepts up to 3 more, so a 15–20 person room does not all hang off the Mac. New computers pick the nearest spot with room. If a relay leaves, the computers behind it find another spot. Turn it off in **Settings → Let other computers connect through this one**. Tonight, try both: relay on with the whole group, then off on every computer to compare. If relay is unstable, turn it off and split into 2–3 smaller rooms.

## Mở app

**Windows 10/11:** bấm đúp `studydocs.exe`. App có cửa sổ riêng, không cần mở Chrome. Lần đầu Windows có thể hiện "Windows protected your PC" vì app chưa mua chữ ký số: bấm **More info**, rồi **Run anyway**.

**macOS 11 trở lên, kể cả Mac dùng chip Apple Silicon**

1. Mở `StudyDocs-macos.dmg`, kéo StudyDocs sang Applications rồi mở một lần từ Applications.
2. Bản này chưa có chữ ký Developer ID được Apple xác minh. Nếu macOS chặn vì chưa xác minh nhà phát triển, chỉ tiếp tục khi tin nguồn tải. Vào **System Settings → Privacy & Security**, tìm StudyDocs, chọn **Open Anyway** và xác nhận bằng mật khẩu hoặc Touch ID nếu được hỏi. Nếu máy báo tệp hỏng hoặc chữ ký không hợp lệ, tải lại từ nguồn tin cậy.
3. Bật Bluetooth của máy. Lần đầu tạo hoặc vào phòng, chọn **Allow** khi macOS hỏi quyền Bluetooth.
4. Nếu đã từ chối, vào **System Settings → Privacy & Security → Bluetooth**, bật StudyDocs rồi nhấn **Cmd+Q** và mở lại. Cũng thử mở lại nếu máy đã cấp quyền và bật Bluetooth mà app vẫn báo tắt.
5. Trong Finder, nhấn **Cmd+Shift+G** và nhập `~/StudyDocs` để mở thư mục tài liệu.
6. Với các phím tắt bên dưới, thay Ctrl bằng Cmd trên Mac. Ví dụ, dán ảnh bằng **Cmd+V** và làm lại bằng **Cmd+Shift+Z**.

**macOS 11 or later, including Apple Silicon**

1. Open `StudyDocs-macos.dmg`, drag StudyDocs to Applications and open it once from there.
2. This build lacks a verified Developer ID signature. If macOS cannot verify the developer, proceed only if you trust the download. Find StudyDocs under **System Settings → Privacy & Security**, choose **Open Anyway** and confirm with your password or Touch ID if prompted. If the app is damaged or the signature is invalid, download it again from a trusted source.
3. Turn on Bluetooth. Choose **Allow** when macOS asks for Bluetooth access the first time you host or join a room.
4. If you denied access, enable StudyDocs under **System Settings → Privacy & Security → Bluetooth**, quit with **Cmd+Q** and reopen it. Also try reopening if access is granted and Bluetooth is on but the app still reports it as off.
5. In Finder, press **Cmd+Shift+G** and enter `~/StudyDocs` to open your documents folder.
6. Use Cmd in place of Ctrl for the shortcuts below. Press **Cmd+V** to paste an image and **Cmd+Shift+Z** to redo.

**Linux:** cần BlueZ đang chạy và thư viện WebKitGTK 4.1. Ubuntu/Debian: `sudo apt install libwebkit2gtk-4.1-0`. Fedora: `sudo dnf install webkit2gtk4.1`. Giải nén, rồi chạy `./studydocs`.

Đóng cửa sổ là app lưu lại rồi tắt luôn. Nếu máy Windows hoặc macOS không mở được cửa sổ riêng (ví dụ Windows cũ thiếu WebView2), app tự chuyển sang dùng Edge, Chrome hoặc trình duyệt mặc định; khi đó đóng hết cửa sổ thì app tắt sau khoảng 15 giây.

## Ghi chung

Nếu thấy “Khác phiên bản” khi chọn phòng, hãy tải cùng một bản StudyDocs cho cả nhóm ở trang Releases.

1. Cả nhóm bật Bluetooth, mở app và ghi tên mình.
2. **Một** máy mở **Phòng học**, bấm **Tạo phòng**. Nên chọn máy pin khoẻ và ngồi giữa nhóm. Máy này phải mở suốt buổi.
3. Các máy còn lại mở **Phòng học**, bấm **Vào phòng**, chờ khoảng 5 giây rồi chọn tên máy chủ phòng. Không cần ghép đôi trong cài đặt Bluetooth.
4. Bấm **Trang mới**, hoặc mở một trang trong danh sách. Ai gõ gì, cả nhóm cùng thấy.

Trong trang có định dạng chữ, tiêu đề và mục lục, danh sách, bảng, dán ảnh bằng Ctrl+V, dán chữ không kèm định dạng bằng Ctrl+Shift+V. Menu ba chấm ở góc phải có in/lưu PDF, tải về HTML và tải về file chữ. Con trỏ của người khác mặc định ẩn. Nút hình con trỏ ở góc phải để hiện/ẩn con trỏ của người khác: một công tắc chung và một công tắc cho từng người. Nó chỉ đổi trên máy bạn và được nhớ cho lần sau. Bấm tên bạn ở góc dưới bên trái để mở **Cài đặt**: đổi tên, tiếng Việt/Anh, nền sáng/tối, ẩn/hiện trạng thái Bluetooth và con trỏ, bật/tắt hiệu ứng chuyển động.

Nút xoá phải giữ khoảng một giây mới chạy, để khỏi lỡ tay.

Mất sóng giữa chừng vẫn gõ tiếp được. App tự nối lại rồi gộp phần của mọi người.

## Bình luận

Bôi đoạn chữ rồi bấm **Bình luận** hoặc **Ctrl+Alt+M**. Ghi chú nằm bên phải, trên màn hẹp bấm nút Bình luận hoặc đoạn tô vàng để mở ô nổi. Bấm **Trả lời** để tiếp tục luồng, **Đã xong** để cất luồng và bỏ tô sáng. Chọn bộ lọc **Đã xong** để mở lại.

Gõ `@` kèm đầy đủ tên đang dùng trong phòng, ví dụ `@Trần Bình`. Chấm đỏ báo lời nhắc mới. **Nhắc tới bạn** ở thanh bên dẫn đến trang có lời nhắc, còn trong khung bình luận thì lọc theo trang hiện tại. Người trùng tên có thể cùng nhận lời nhắc.

**Phiên bản tương thích.** Các bản 0.3.x (0.3.0 đến 0.3.9) vào chung phòng được. Bản 0.3 và bản 0.2 không được hỗ trợ dùng chung một phòng.
### Khoá trang chỉ xem

Chủ phòng hoặc người tạo trang bấm **Khoá: chỉ xem** trên thanh trên. Máy đặt khoá vẫn sửa được. Các máy khác nhận khoá sẽ thấy dải báo và vẫn cuộn, chọn chữ, sao chép và xem con trỏ của nhau được. Khoá lưu cùng trang, kể cả khi mở lại hoặc vào sau. Chủ phòng hoặc người tạo bấm **Mở khoá** để cả nhóm sửa tiếp.

App nhận ra người tạo bằng mã lưu trong hồ sơ trình duyệt khi tạo trang. Với trang cũ chưa có mã hoặc khi mất mã, hãy nhờ chủ phòng mở khoá.

Đây là **khoá mềm**. Không có máy chủ kiểm soát quyền sửa. Chỉ giao diện app bản mới tôn trọng khoá sau khi đồng bộ.

### Lock a page for viewing

The host or page creator can click **Lock: view only** in the top bar. The device that set the lock can keep editing. Other devices show a banner and still allow scrolling, text selection, copying and viewing other people's cursors. The lock stays with the page when you reopen it or join later. The host or creator can click **Unlock** to let everyone edit again.

The app remembers the creator through an ID saved in the browser profile when the page was created. If that ID is lost or the page predates this feature, ask the host to unlock it.

This is a **soft lock**. There is no server enforcing access rights. Only the interface in newer versions respects the lock after syncing. The lock cannot prevent deliberate edits or changes from devices that have yet to receive it.

## Xếp và tra cứu bài

- **Môn học:** bấm dấu cộng cạnh "Môn học" để thêm một cuốn vở. Mở cuốn vở rồi bấm **Trang mới** thì trang nằm luôn trong môn đó. Màu vở đổi được, cả nhóm cùng thấy.
- **Thẻ và ghim:** mỗi trang gắn được nhiều thẻ (ví dụ #thi, #chương3). Trang ghim nằm ở Tổng quan. Ghim và thẻ là chung cho cả nhóm.
- **Tra cứu:** bấm **Ctrl+K** ở bất kỳ đâu. App tìm trong tên, môn, thẻ, nội dung và công thức của mọi trang. Gõ không dấu cũng ra. Dùng phím mũi tên và Enter để mở đúng đoạn. Khi đang ở trong phòng, app tìm cả ở máy chủ phòng.
- **Trong tệp PDF** liệt kê các đoạn khớp trong tệp đã tải xong trên máy. Chọn một đoạn để mở đúng trang và tô chữ. Chỉ mục được tạo ngầm và chỉ lưu trên máy này. Mỗi tệp được đọc tối đa 500 trang đầu hoặc 2 triệu ký tự, dừng khi một trang đạt 65.536 ký tự hoặc 10.000 mẩu chữ. Bản quét không có lớp chữ sẽ không có kết quả.
- **In PDF files** lists matches in PDFs already on this device. Select a match to open the page and highlight the words. The background index stays on this device. It covers up to the first 500 pages or 2 million characters per file and stops if a page reaches 65,536 characters or 10,000 text items. Scans without a text layer have no matches.

## Công thức và phông chữ

- Gõ `$F=ma$` để có công thức trong dòng. Gõ `$$E=mc^2$$` ở đầu dòng để có công thức nằm riêng. Hoặc bấm nút Σ, có xem trước. Bấm vào công thức để sửa.
- Nút phông chữ có 13 phông đóng gói sẵn, máy nào mở cũng giống nhau. Nhóm "Phông của máy" ở dưới thì máy khác có thể không có.
- Chèn liên kết: **Ctrl+Shift+K**.

## Chèn nhanh, liên kết và ôn tập

- **Gõ `/`** ở bất kỳ đâu trong bài để chèn: khối Định nghĩa, Định lý, Ví dụ, Lưu ý, thẻ hỏi đáp, code, công thức, bảng, ảnh, khối thu gọn, câu trắc nghiệm, hai cột, mục lục, ngắt trang... Gõ tiếp vài chữ để lọc, không cần dấu. Nút dấu cộng trên thanh công cụ có các khối hay dùng.
- **Gõ `[[`** rồi tên trang để liên kết sang trang khác. Chưa có trang đó thì chọn "Tạo trang". Cuối trang được liên kết có mục "Được nhắc tới ở".
- **Khối code** có ô chọn ngôn ngữ ở góc phải, để trống thì app tự đoán. Trong khối code, Tab và Shift+Tab để thụt lề; nút Sao chép ở góc trái.
- **Thẻ hỏi đáp:** gõ `/the`, ghi câu hỏi, bấm Tab để sang đáp án. Enter hai lần ở đáp án để ra khỏi thẻ. Bôi đen chữ rồi bấm dấu cộng, chọn "Thẻ hỏi đáp" thì chữ đó thành câu hỏi.
- **Ôn tập** gom thẻ từ mọi trang. Phím cách để lật, 1 là chưa nhớ, 2 là nhớ rồi. Nhớ được thì hôm khác mới hỏi lại: sau 1, 3, 7, 14, 30 rồi 60 ngày. Thẻ là của chung, còn tiến độ chỉ lưu trên máy bạn.

## Bảng vẽ

- **Bảng trắng:** bấm **Bảng trắng** ở Tổng quan hoặc Thư viện để có cả trang vẽ. Bảng nằm trong môn như trang thường.
- **Bảng trong trang:** gõ `/bảng vẽ` hoặc bấm nút **+**, vẽ xong bấm **Xong**. Bấm vào hình để vẽ tiếp.
- Bấm lại bút đang chọn trong khay góc phải để chỉnh màu, độ đậm nét và độ đậm nhạt. Cả nhóm thấy nét vẽ khi bạn nhấc bút.
- Bảng chưa nhận ảnh. Trong menu ba chấm của Bảng trắng có mục tải về PNG và SVG.

## Lịch sử, xuất và nhập

- **Lịch sử phiên bản** (menu ba chấm của trang): app tự chụp khi bạn sửa, cách nhau ít nhất 10 phút. Chọn một mốc để xem, giữ nút để khôi phục, đổi ý thì Ctrl+Z. Với bảng vẽ thì quay lại bằng mốc app vừa chụp trước khi khôi phục. Lịch sử chỉ nằm trên máy bạn.
- **Markdown:** menu ba chấm có mục tải về `.md`; nút **Nhập file .md** nằm ở Thư viện và trong từng môn. Ảnh nằm ngoài file `.md` không nhập được.
- **PDF:** chọn **In hoặc lưu thành PDF (.pdf)**, rồi chọn máy in PDF trong hộp in.

## Chưa cài app mà vẫn muốn vào phòng

Mở file `StudyDocs.html` bằng Chrome hoặc Edge, vào **Phòng học** rồi bấm **Vào phòng**. Cách này chỉ vào phòng được, không tạo phòng được. Trên Linux, Chrome thường cần bật `chrome://flags/#enable-experimental-web-platform-features`.

## Giới hạn nên biết

- **Trần phòng mặc định là 24 người**, kể cả chủ phòng. Card Bluetooth có thể hết chỗ sớm hơn. Số kết nối tính cả phiên đang chờ nhập mật khẩu.
- Số máy phụ thuộc thiết bị, chưa đo trên macOS. Hãy thử trước với đúng số máy dự kiến.
- **Chữ đi nhanh, ảnh đi chậm.** App nén mỗi ảnh xuống khoảng 120 KB. Ảnh của một bạn phải tới chủ phòng trước, rồi mới phát cho cả nhóm, nên có thể mất từ vài giây đến cả chục giây. Trong lúc đó chữ vẫn đi bình thường.
- **Ngồi gần nhau**, tốt nhất trong vòng 10 m. Tường và thân người làm yếu sóng.
- **Nên đặt mật khẩu khi tạo phòng,** từ 8 ký tự trở lên và đừng dùng thứ dễ đoán. Khi có mật khẩu, dữ liệu trên sóng được mã hoá. Bỏ trống thì ai ở gần và có app đều vào phòng được, xem, sửa và xoá được mọi tài liệu trong danh sách của chủ phòng. Đừng ghi mật khẩu hay chuyện riêng tư.
- Một số card Bluetooth cũ vào phòng được nhưng không làm chủ phòng được. App sẽ báo, lúc đó để máy khác tạo phòng.
- Cả nhóm dùng chung khoá nên thành viên có thể giả làm chủ phòng. Người ghi lại tín hiệu có thể dò mật khẩu yếu khi không có mạng. Hãy dùng mật khẩu dài, khó đoán.
- Phòng có mật khẩu chưa chống phát lại. Máy nhận có thể chấp nhận lại gói xác thực hoặc lệnh cũ, kể cả từ phiên trước.
- Ai biết mã băm của tệp có thể xin tệp đó. Ảnh nhúng trực tiếp trong tài liệu chưa được tính vào giới hạn dung lượng đĩa.
- Chưa thử Bluetooth thật giữa hai máy. Chưa chạy thử trên macOS và Linux.
- Chế độ chuyển tiếp mới chạy bằng giả lập 20 máy trên một máy tính: độ trễ chữ trung vị khoảng 30 ms qua 1 chặng, 125 ms qua 2 chặng, 200 ms qua 3 chặng, lúc mất gói có khi 1–3 giây. Chưa biết card Bluetooth thật có vừa nối lên vừa nhận máy con cùng lúc ổn không.

### Known limitations

- Room capacity depends on the devices and has not been measured on macOS. Test ahead with the exact number of devices you plan to use.
- The group shares a key, so a member can impersonate the host. Anyone who records the signal can try to guess a weak password offline. Use a long, hard-to-guess password.
- Password-protected rooms lack replay protection. A device may accept old authentication messages or commands again, even from a previous session.
- Anyone who knows a file’s hash can request it. Images embedded directly in documents do not count toward the disk quota yet.
- Bluetooth between two real computers remains untested. The app has not been run on macOS or Linux.
- Relay mode has only run in a 20-computer simulation on one PC: median text delay about 30 ms over 1 hop, 125 ms over 2, 200 ms over 3, sometimes 1–3 s under packet loss. Whether real Bluetooth adapters handle joining and accepting at the same time is unknown.

## Kiểm tra trước buổi demo trên Mac

- Mở bản sẽ trình diễn, kiểm tra quyền Bluetooth. Gõ tiếng Việt rồi nhấn ngay Cmd+Q, mở lại xem còn ký tự cuối không.
- Tạo rồi rời phòng ba lần trong cùng lần mở app. Mỗi lần cho Windows vào, gõ cả hai chiều và xem CPU trong Activity Monitor.
- Thử phòng khoá, ảnh, PDF, Chrome trên máy khác, ngắt rồi vào lại và chuyển chủ phòng.
- Tắt Wi-Fi, dùng đủ số máy dự kiến trong 30 phút. Chuẩn bị một máy Windows làm chủ dự phòng.
- **Mac demo check** — Verify Bluetooth access and the last character after Cmd+Q. Host three times without restarting, reconnect Windows each time, type both ways and check CPU use.
- Test a locked room, images, PDFs, Chrome on another device, reconnecting and handover. Rehearse for 30 minutes with Wi-Fi off and all devices present. Keep a Windows host ready.

## Tài liệu nằm ở đâu

Tài liệu nằm trong `StudyDocs` ở thư mục cá nhân, ví dụ `C:\Users\<tên bạn>\StudyDocs` trên Windows hoặc `~/StudyDocs` trên Mac. Mỗi tài liệu là một file `.ydoc`. Thư mục con `.app` giữ nhật ký chạy (`studydocs.log`) và kho tệp đính kèm. Trên Mac, WebKit có thể lưu cài đặt cửa sổ ở nơi khác. Muốn giữ bản dự phòng tài liệu thì chép cả thư mục StudyDocs.

## App chạy thế nào

**Bluetooth.** Bluetooth kiểu cũ (tai nghe, loa) thường nối 1-1. StudyDocs dùng Bluetooth Low Energy: một máy ở giữa (chủ phòng) nối cùng lúc với nhiều máy, theo hình ngôi sao. Mỗi lần chỉ gửi được một mẩu rất nhỏ, cỡ 20 đến 244 byte, nên app cắt dữ liệu thành mẩu, ghép lại ở đầu kia, kiểm tra mã CRC và chỉ xin lại đúng mẩu bị mất.

**CRDT.** Thay vì gửi cả trang mỗi lần sửa, app gửi từng thay đổi nhỏ. Mỗi chữ có một mã riêng, gồm máy nào gõ và là chữ thứ mấy. Nhờ vậy các máy nhận thay đổi theo thứ tự nào thì cuối cùng cũng ra cùng một trang, không ai đè mất chữ của ai. Phần này dùng thư viện Yjs ở giao diện và yrs ở lõi Rust.

## Khi gặp trục trặc

| Hiện tượng | Cách xử lý |
|---|---|
| Không thấy phòng nào | Kiểm tra chủ phòng đã bấm Tạo phòng, lại gần hơn, bấm Vào phòng lần nữa. Kiểm tra phiên bản có tương thích không |
| Không phát được Bluetooth | Tắt bật lại Bluetooth, hoặc để máy khác làm chủ phòng |
| Vào được nhưng hay rớt | Ngồi gần hơn, bớt tai nghe/chuột Bluetooth trên máy chủ phòng |
| Mac không thấy ai | Kiểm tra quyền Bluetooth trong Privacy & Security |

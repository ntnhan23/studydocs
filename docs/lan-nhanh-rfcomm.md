# Làn nhanh cho ảnh và PDF bằng Bluetooth Classic (RFCOMM)

Khuyến nghị: **chưa đưa vào app.** Làm xong phần tăng tốc BLE trước, rồi đo bản thử này giữa hai máy thật. Chỉ làm tiếp nếu đạt đủ ba điều ở mục cuối. Trần lý thuyết của RFCOMM chỉ hơn BLE khoảng 1,5 lần, nên phần lợi chưa chắc đáng công.

Nhãn dùng bên dưới: **[máy này]** là đã chạy trên một máy Windows 11; **[tài liệu]** là đọc được, có link; **[chưa biết]** là phải có hai máy mới trả lời được. Chưa có số đo tốc độ Bluetooth nào là của chúng ta.

## Đã kiểm trên máy này
- Card có Classic, BLE, vai trò máy chủ BLE và BLE 2M PHY.
- Phát được dịch vụ ở cả hai mức không đòi xác thực (`PlainSocket`, `BluetoothEncryptionAllowNullAuthentication`), không lỗi (không nhìn màn hình nên chưa xác nhận có hộp thoại nào hay không). Hỏi SDP của chính máy qua Winsock: lúc nghe có đúng một bản ghi; dừng bằng hẹn giờ thì hết, giết ngang tiến trình cũng hết.
- Không tự nối được vào chính mình: hỏi SDP trả về 0 dịch vụ, không có mã lỗi. Một địa chỉ không có thật cũng cho kết quả y hệt sau vài giây, nên app sẽ không phân biệt được "ngoài tầm" với "chưa mở app".
- Một lượt quét thiết bị mất khoảng 30 giây.
- Khung tin, CRC và chặn độ dài chạy đúng qua `StreamSocket` trên 127.0.0.1. Việc này chỉ chứng minh bản thử đúng, không nói gì về tốc độ sóng.

## Có cần ghép đôi không
- Windows: không. [tài liệu] Microsoft ghi rõ từ Windows 10 1607 chỉ cần [tìm rồi nối, không phải ghép đôi](https://learn.microsoft.com/en-us/windows/apps/develop/devices-sensors/bluetooth-dev-faq). Mã nguồn Nearby của Google cũng [nghe bằng `PlainSocket`](https://github.com/google/nearby/blob/main/internal/platform/implementation/windows/bluetooth_classic_server_socket.cc).
- [chưa biết] Hai máy lạ nối nhau lần đầu có bật hộp thoại nào không, ở từng mức. `BluetoothEncryptionAllowNullAuthentication` [vẫn có thể chạy không mã hoá](https://learn.microsoft.com/en-us/uwp/api/windows.networking.sockets.socketprotectionlevel). Nối không xác thực thì [không chống được kẻ đứng giữa](https://developer.android.com/reference/android/bluetooth/BluetoothDevice#createInsecureRfcommSocketToServiceRecord(java.util.UUID)), nên dữ liệu vẫn phải niêm phong bằng khoá phòng như trên BLE.
- Mẫu của Microsoft cảnh báo: app chạy được lúc chưa ghép đôi [có thể hỏng sau khi người dùng ghép đôi](https://github.com/microsoft/Windows-universal-samples/blob/main/Samples/BluetoothRfcommChat/cs/Scenario1_ChatClient.xaml.cs) nếu chưa gọi `RequestAccessAsync`.

## Tìm nhau khi không ghép đôi
Không nên quét: chậm, buộc máy kia phải hiện ra với mọi người, và muốn biết ai có dịch vụ thì phải hỏi SDP từng máy lạ. Cách hợp lý là gửi địa chỉ Classic qua kênh BLE đã niêm phong, rồi gọi `FromBluetoothAddressAsync`. [chưa biết] Cách này có nối được tới máy chưa từng quét thấy và đang ẩn hay không; bản thử làm đúng như vậy nên sẽ trả lời được. Địa chỉ Classic là cố định, chỉ nên đưa cho người đã vào phòng.

## Tốc độ
| | KB/giây | Loại số |
|---|---|---|
| Classic EDR 3 Mbit/s, một chiều | khoảng 266 | lý thuyết, từ [2178,1 kbit/s](https://www.electronics-notes.com/articles/connectivity/bluetooth/bluetooth-classic-technology-operation.php) |
| Classic không EDR | khoảng 88 | lý thuyết, từ 723,2 kbit/s, cùng nguồn |
| BLE 2M PHY, gói 251 byte | khoảng 175 | lý thuyết, [Memfault](https://interrupt.memfault.com/blog/ble-throughput-primer) |
| Truyền tệp Classic có EDR | 20 đến 150 | [người dùng FreeBSD tự đo năm 2010](https://lists.freebsd.org/pipermail/freebsd-bluetooth/2010-January/001515.html), máy cũ, qua OBEX |

Phỏng chừng hai laptop đời mới đạt 80 đến 200 KB/giây, tức PDF 10 MB mất 1 đến 2 phút. Đây là đoán, không phải số đo. Không tìm thấy số đo RFCOMM nào trên Windows 11.

## Chạy cùng BLE có tranh sóng không
Có. Hai loại dùng chung băng 2,4 GHz và thường chung một bộ thu phát, chia nhau theo thời gian; tài liệu ESP32 mô tả rõ [các lát thời gian riêng cho Classic và BLE](https://docs.espressif.com/projects/esp-idf/en/stable/esp32/api-guides/coexist.html) (chip khác, chỉ để tham khảo). Windows [hỗ trợ chạy cả hai cùng lúc](https://learn.microsoft.com/en-us/windows-hardware/design/component-guidelines/bluetooth). [chưa biết] Việc gõ chung chậm đi bao nhiêu khi đang gửi tệp, và tai nghe Bluetooth có bị giật không.

## Vì sao không dùng BLE L2CAP CoC
Nhận định "Windows không có API" đúng theo tài liệu hiện hành: không gian tên [Windows.Devices.Bluetooth](https://learn.microsoft.com/en-us/uwp/api/windows.devices.bluetooth) không có lớp L2CAP nào, [socket Bluetooth của Winsock](https://learn.microsoft.com/en-us/windows/win32/bluetooth/bluetooth-and-socket) chỉ nhận RFCOMM, còn L2CAP chỉ mở cho [driver](https://learn.microsoft.com/en-us/previous-versions/ff536674(v=vs.85)). Microsoft không có câu nào nói thẳng "không hỗ trợ"; đây là kết luận từ việc không thấy trong danh mục.

## Linux và macOS
- Linux [tài liệu]: khả thi. BlueZ có `Profile1` qua D-Bus, đăng ký bằng [ProfileManager1](https://github.com/bluez/bluez/blob/master/doc/org.bluez.ProfileManager.rst) với `RequireAuthentication` để tắt đòi ghép đôi, hoặc socket `AF_BLUETOOTH` trực tiếp. [chưa biết] Nối chéo với Windows khi chưa ghép đôi.
- macOS [tài liệu]: rủi ro cao. IOBluetooth còn đó nhưng có báo cáo [mở kênh RFCOMM sai số kênh từ macOS 12, người dùng nói Ventura vẫn chưa sửa](https://developer.apple.com/forums/thread/697032) và [hỏi SDP theo UUID không bao giờ trả lời](https://developer.apple.com/forums/thread/722228). Một số báo cáo khác nói đã đỡ ở 12.3. Chưa thử trên máy Mac nào.

## Công sức và rủi ro (ước lượng)
Windows 4 đến 6 ngày: trao địa chỉ qua BLE, kênh thứ hai trong bộ truyền tệp, tự lùi về BLE khi đứt. Linux thêm 3 đến 4 ngày. macOS 5 ngày trở lên, có thể không dùng được. Bản web làm khách không có RFCOMM. Dù làm hay không, BLE vẫn phải là đường chính. Rủi ro lớn nhất: hộp thoại ghép đôi bất ngờ, card hoặc chính sách công ty chặn Classic, lỗi nối không rõ lý do, và hai đường truyền phải bảo trì.

## Cách đo với hai máy Windows
Build: `cd thu/rfcomm && cargo build --release`, chép `target/release/thu-rfcomm.exe` sang máy thứ hai. Để hai máy chưa ghép đôi, bật Bluetooth, cách nhau 1 đến 3 mét.

    Máy A:  thu-rfcomm nghe --muc thuong          (dòng đầu in địa chỉ máy A; Enter để dừng)
    Máy B:  thu-rfcomm noi <địa chỉ A>            (thử lần lượt hai mức, in lỗi nguyên văn và độ trễ)
            thu-rfcomm do <địa chỉ A> --mb 5      (KB/giây hai chiều, có kiểm CRC)

Làm lại với `nghe --muc mahoa` và `do ... --muc mahoa`. Nếu B không thấy dịch vụ, chạy A với `--hien`, gọi `thu-rfcomm noi` ở B để quét một lần, rồi thử lại. Ghi lại: có hộp thoại nào hiện ra không, dòng "sau khi nối" là đã hay chưa ghép đôi, và đo thêm một lượt khi StudyDocs đang gõ chung qua BLE. Nếu Windows hỏi ghép đôi thì bấm huỷ và ghi là không đạt.

## Khi nào thì làm
Đủ cả ba, đo trên ít nhất hai cặp máy có card khác hãng:
1. Nối lần đầu không ghép đôi, không hộp thoại, ở ít nhất một mức.
2. Nhanh gấp 3 lần trở lên so với BLE đã tối ưu, đo cùng chỗ.
3. Gõ chung qua BLE vẫn mượt trong lúc gửi tệp.

Không đạt thì bỏ, giữ một đường BLE.

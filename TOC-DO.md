# Đo đường Bluetooth

Mở ứng dụng trên hai máy. Trong Phòng học, một máy mở phòng, máy kia vào phòng rồi bấm **Đo tốc độ**. Giữ hai máy ở khoảng cách thường dùng, chờ kết quả, đo lại ba lần rồi đổi vai. Ghi cả cỡ mẩu và trung vị độ trễ. Có thể huỷ trong lúc đo. Bản mở trực tiếp bằng file HTML không có nút đo.

Mỗi lượt có 5 ping và 25 khối ngẫu nhiên 8.000 byte mỗi chiều. Bên nhận tính tốc độ từ khối đầu tiên nhận đủ đến khi nhận đủ cả 25 khối, không đếm trùng khối bù. 1 KB = 1.000 byte. Hết 60 giây hoặc mất tiến triển 15 giây thì lượt đo thất bại. Chủ phòng chỉ nhận một lượt mỗi lần và cách nhau ít nhất 8 giây.

### Độ trễ khi gõ

Sau 5 ping, máy khách gửi 30 yêu cầu nhỏ trên làn thường, cách nhau 100 ms, trước khi gửi các khối lớn. Chủ phòng đang giữ lượt đo nên trả lời từng yêu cầu khác bằng `speedno` kèm mã lượt, kể cả ở v0.2.0. Mỗi mã chỉ tính một lần. Máy khách chờ thêm tối đa một giây sau mẫu cuối. Khi có ít nhất 10 phản hồi, thẻ hiện trung vị và p90 của thời gian khứ hồi. Có ít nhất 90% số phản hồi về trong thời gian p90.

Khi chụp thẻ trên máy khách, dòng nhỏ cho biết nhịp kết nối hiện tại, số nhịp mà thiết bị ngoại vi được phép bỏ qua, PHY, MTU và trạng thái cấp tăng tốc. Windows 11 có thể cấp yêu cầu tăng tốc mà nhịp thực tế vẫn giữ nguyên. Thông số nào hệ điều hành không cung cấp sẽ hiện “không rõ”.

## Cỡ mẩu

btleplug 0.13.5 lấy ATT MTU qua MaxPduSize trên Windows, độ dài ghi không phản hồi cộng 3 trên macOS và thông tin characteristic trên BlueZ. Khách báo lại giới hạn trong hello. Chủ phòng kiểm tra thêm MaxPduSize của GattSession trên Windows, maximumUpdateValueLength của CBCentral trên macOS hoặc MTU của yêu cầu ghi trên BlueZ rồi phát chung theo giới hạn thấp nhất. Web Bluetooth không cho đọc MTU nên dùng 20 byte cả hai chiều.

Với LL 251 byte, trừ đầu đề L2CAP 4 và ATT 3, một gói chở 244 byte, hai gói chở 495 byte. Dùng hết 512 byte sẽ tốn gói thứ ba cho 17 byte cuối. Mỗi mẩu nặng còn mất 15 byte đầu đề StudyDocs. Windows 11 được yêu cầu ưu tiên thông lượng khi đang tải nặng và giữ thêm 10 giây. Hệ điều hành chọn PHY.

## Đo lại trên một máy

Chạy node test/do-nen.mjs từ gốc kho mã. Hai cột đầu là byte trước và sau quyết định nén. Hai cột sau là số mẩu ước tính cả CRC, không mật khẩu, trước ở cỡ 180 và sau ở cỡ 495. Đây là số liệu kích thước, không phải tốc độ Bluetooth.

Kết quả với Node 24.21 trên Windows, dùng hàm deflate của bản web với CompressionStream của Node. Trang chữ là HUONG-DAN.md đưa vào Y.Text. Bảng là mẫu mô phỏng theo định dạng Y.Map của ứng dụng với 150 nét hình sin, mỗi nét 60 điểm đã mã hoá hiệu toạ độ. Ảnh lấy từ packaging/icon.png. Tỉ lệ của bảng phụ thuộc nhiều vào mức lặp lại của các nét.

| Mẫu | Byte gốc | Byte gửi | Mẩu trước | Mẩu sau |
|---|---:|---:|---:|---:|
| Trang chữ | 9.388 | 4.025 | 57 | 9 |
| Bảng vẽ | 32.839 | 3.529 | 200 | 8 |
| PNG | 7.193 | 7.193 | 44 | 15 |

Để đo qua bus, dùng cùng bộ cờ `--bus-delay 0 --bus-rate 40000 --bus-rtt 30 --bus-mtu 527` trên cả ba tiến trình. Mỗi máy có `--no-open --data` với thư mục tạm riêng. Chủ phòng dùng `--port 4570 --debug-bus --host`, hai khách dùng cổng 4571 và 4572 với `--bus ws://127.0.0.1:4570/busdebug`. Chạy `node test/toc-do.mjs http://127.0.0.1:4570 http://127.0.0.1:4571 http://127.0.0.1:4572 40000`. Đổi MTU thành 247 hoặc 23 để kiểm tra giới hạn mẩu. Với MTU 23, chỉ 5 byte mỗi mẩu là dữ liệu hữu ích nên không áp dụng ngưỡng tốc độ của test giao diện.

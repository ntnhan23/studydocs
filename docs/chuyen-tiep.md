# Chuyển tiếp qua Bluetooth LE

Trong **Cài đặt**, **Cho máy khác nối qua máy này** mặc định bật. Mỗi máy nhận tối đa 3 con, chỉnh từ 1 đến 23. Thay đổi áp dụng lần tạo hoặc vào phòng tiếp theo. Tắt để làm lá khi vào phòng. Người tạo phòng vẫn phải phát. Trần phòng mặc định 24 máy kể cả chủ.

## Cách hoạt động

- Ứng dụng quét dịch vụ cũ, đọc đặc tính TREE (mã phòng, tầng, còn chỗ), gộp theo mã phòng và ưu tiên tầng thấp rồi RSSI mạnh. Người dùng chọn phòng. Trang HTML độc lập dùng bộ chọn Web Bluetooth của trình duyệt và chỉ làm lá.
- Mỗi máy có một cha (`Kind::Uplink`, central) và các phiên con (`Kind::Ble`, peripheral). Hai hướng có hàng gửi riêng. Trong phòng khoá, máy đã vào dùng cùng muối và khoá phòng để kiểm tra từng con. Mỗi chặng tự mã hoá, ghép mẩu và xin bù. Thành viên biết mật khẩu có thể đọc dữ liệu phòng.
- Hub áp cập nhật Yjs rồi gửi phần thay đổi cho các kết nối khác. Mỗi nhánh báo các trang đang có người xem. Chủ phổ biến danh sách này để các máy mở bản sao nền (tối đa 64 trang, bỏ qua trang riêng trùng mã). Danh mục lấy từ cha, yêu cầu tìm, sửa nhãn, xoá đi lên chủ. Con trỏ được gộp theo người trong 100 ms, nhịp giây gửi nốt vị trí cuối.
- Tệp được xin theo SHA-256 khi tài liệu chung có tham chiếu. Máy thiếu có thể hỏi cha, tìm nguồn trong nhánh con và chuyển tiếp mẩu đã có. Chữ đi trước tệp. Đo tốc độ chỉ đo tới máy cha.
- Mỗi nhánh báo số máy lên cha, tổng truyền xuống theo nhịp. Khi nhiều nhánh tranh chỗ cuối, tổng có thể vượt trần tạm thời. Cha chia lại số chỗ theo thứ tự vào, nhánh vượt hạn phải nối lại.
- Mất cha thì ngừng phát, giữ bản Yjs, quét lại đúng mã phòng và từ chối đường chứa chính mình hoặc mã lặp. Sau khi mở lại, hai đầu trao vector trạng thái để bù thay đổi. Chủ chọn ứng viên trực tiếp theo [quy tắc kế nhiệm](luoi.md). Chữ chỉ có trên máy tắt đột ngột phải chờ máy đó trở lại. Trang chưa đồng bộ có thể thiếu khi đổi chủ.

## Thử hai vai trên máy thật

- [Windows WinRT](https://learn.microsoft.com/en-us/uwp/api/windows.devices.bluetooth.bluetoothadapter) có hai cờ IsCentralRoleSupported và IsPeripheralRoleSupported. Cần kiểm tra cả hai và thử đồng thời trên từng card và driver.
- [Core Bluetooth](https://developer.apple.com/library/archive/documentation/NetworkingInternetWeb/Conceptual/CoreBluetooth_concepts/AboutCoreBluetooth/Introduction.html) hỗ trợ Mac làm central và peripheral từ macOS 10.9. Tài liệu không bảo đảm số kết nối đồng thời trên MacBook M2 Pro.
- [BlueZ Adapter1](https://bluez.readthedocs.io/en/latest/adapter-api/) ghi rõ giá trị `central-peripheral` trong Roles cho biết hỗ trợ hai vai đồng thời. Kiểm tra thêm quyền đăng ký GATT và quảng bá.

Trước buổi học, thử một máy nối lên MacBook và nhận lần lượt 1–3 con trong lúc gõ. Thử tắt máy trung gian. Quét nhiều máy cần kết nối dò, có thể chậm hoặc làm rớt đường đang dùng. Nếu card không phát được, dùng máy đó làm lá.

## Kiểm tra giả lập

Chạy `node test/chuyen-tiep.mjs 4700` với `EXE` trỏ tới bản đã build. Chương trình chọn 20 cổng trống trong 4700–4759, chạy 20 app với dữ liệu tạm và client Yjs riêng. Phòng có mật khẩu, MTU 247, 30.000 byte/s, trễ 5 ms, bỏ mỗi mẩu thứ 50 chiều xuống. Kiểm cây, con trỏ, danh sách, gõ đồng thời, xoá khi mất nối, tắt máy trung gian rồi tắt chủ. Độ trễ tính từ lúc chèn tới lúc client bên kia thấy chữ, gộp hai chiều giữa chủ và từng tầng.

Một lượt bản release trên bus giả lập có 1, 3, 9, 7 máy ở các tầng 0–3. Sau khi tắt máy tầng 1, 19 máy còn lại nối lại và hội tụ trong 16,7 giây. Tắt tiếp chủ, 18 máy còn lại mất 36,8 giây. Các số này bao gồm thời gian phát hiện mất nối, chọn cha hoặc đổi chủ và đồng bộ bù.

| Chặng | Số mẫu | Trung vị (ms) | p90 (ms) | Lớn nhất (ms) |
| --- | ---: | ---: | ---: | ---: |
| 1 | 72 | 32 | 824 | 936 |
| 2 | 216 | 107 | 1667 | 2415 |
| 3 | 168 | 185 | 2338 | 5176 |

Chưa đo trên Bluetooth thật. Tốc độ, số chỗ và thời gian nối lại phụ thuộc thiết bị và môi trường.

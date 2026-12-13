# Từ hình sao đến lưới

**Bước đang dùng** vẫn là hình sao. Mỗi máy giữ bản CRDT của bài đang mở. Cửa sổ soạn thảo nối với ứng dụng cục bộ suốt lúc đổi vai. Khi nối lại, hai đầu trao vector trạng thái và gửi phần thiếu, kể cả khi cả hai đã gõ lúc mất sóng. Chữ chỉ có trên máy bị tắt phải chờ máy ấy quay lại với bản đã lưu. Máy kế nhiệm không tự có những bài chưa từng nhận.

## Giới hạn cần đo

- [Windows](https://learn.microsoft.com/en-us/uwp/api/windows.devices.bluetooth.bluetoothadapter) báo khả năng central và peripheral riêng. Khi thiếu tên trong quảng bá, nối và đọc đặc tính TX. Tránh thăm dò máy đang nối.
- macOS có [CBCentralManager](https://developer.apple.com/documentation/corebluetooth/cbcentralmanager) để quét và [CBPeripheralManager](https://developer.apple.com/documentation/corebluetooth/cbperipheralmanager) để phát dịch vụ.
- Trên Linux, [BlueZ Adapter1.Roles](https://github.com/bluez/bluez/blob/master/doc/org.bluez.Adapter.rst) có giá trị central-peripheral cho hai vai đồng thời.

Không giả định số kết nối chung cho mọi card. Trên từng tổ hợp hệ điều hành, driver và card, thử 1 đến 9 khách, vừa phát vừa quét và mở thêm một kết nối đi. Đo số đường giữ ổn định, mất mẩu và trễ khi cùng gõ. Cần thử hai chủ phòng tìm nhau trong khi phát. Nếu không thể kiêm vai, hai nhóm có thể phải chọn lại máy thủ công. Bậc 3 dưới đây là tham số giả lập.

## Lưới trong giả lập

Ưu tiên nối máy không nghe thấy qua lưới trong 7 giây, chọn máy còn nhiều chỗ, bằng nhau chọn mã nhỏ. Thêm đường dự phòng khi cả hai còn dư chỗ. Khi một nhóm kín chỗ, chỉ bỏ đường còn nghe được qua ngả khác. Nhịp báo còn sống mỗi 2 giây mang số thứ tự để ngừng chuyển vòng.

Chỉ chuyển phần mới mà yrs áp dụng, trừ hướng vừa nhận. So cả vector và tập xoá vì xoá có thể không làm tăng đồng hồ. Khi nối lại hoặc thấy lỗ hổng, xin chênh lệch theo vector. Mỗi 5 giây so mã kiểm, nếu vẫn lệch mà bản cục bộ đứng yên thì xin bản đầy đủ. Con trỏ chỉ giữ số thứ tự mới nhất của từng nguồn, TTL 5 chặng, không xin lại.

Với N máy, E cạnh, một cập nhật tới đủ nhóm qua cây cần N−1 lượt gửi. Khi có vòng, mỗi máy chuyển một lần trừ cạnh đến, tối đa 2E−N+1 lượt nếu không mất thư. Còn phải cộng nhịp, con trỏ và đồng bộ bù. Hình sao thật có thể gộp nhiều người nhận trong một lệnh phát. Giả lập đếm từng đường, 30 KB/s mỗi máy, trễ 15–45 ms mỗi chặng. Chạy `cargo test --offline mesh_ -- --nocapture` trong core để xem số đo với 5, 7, 10 máy.

Đo với 3 người gõ 30 giây, cùng lịch gõ, không mất mẩu. Tổng gồm cả thời gian dựng mạng và theo dõi sau khi ngừng gõ. P95 đo từ lúc chèn tới lúc từng máy khác có chữ.

| Máy | Thư sao / lưới | KB sao / lưới | P95 sao / lưới (ms) |
|---|---:|---:|---:|
| 5 | 2064 / 7195 | 70,0 / 201,3 | 82 / 65 |
| 7 | 3240 / 9908 | 113,4 / 270,9 | 83 / 111 |
| 10 | 4515 / 18407 | 152,8 / 451,4 | 87 / 91 |

## Bàn giao và nhập phòng

Đo bằng `node test/ke-nhiem.mjs 4550` với EXE bản debug, bus cục bộ 3–4 tiến trình, từ lúc yêu cầu rời hoặc dừng tiến trình đến lúc chữ mới tới mọi máy còn lại. Rời bình thường 2.238 ms, mất đột ngột có mật khẩu 19.769 ms, rời có báo trước nhưng máy đầu không phát được 17.366 ms. Đây là một lượt chạy, gồm cả thời gian quét giả lập và dẫn xuất khoá.

Khi mở bài, khách chờ `opened` xác nhận đúng ID đầy đủ và mã lượt mở `g` (16 chữ số hex). Tám byte mã lượt mở đứng đầu mỗi thông điệp tài liệu trước khi nén. Các máy cùng mở một bài dùng chung mã này đến khi khách cuối đóng bài. Lệnh `close` mang ID đầy đủ. Nếu nhận `clash`, bài vẫn gõ được tại máy và sẽ thử mở lại sau.

1. Sau khi chứng minh mật khẩu, ứng dụng có thể phát gửi `heir` kèm mã máy ngẫu nhiên và tên giới hạn 32 ký tự. Chủ gửi `heirs` theo thứ tự vào, tối đa 5 ứng viên, khi đổi hoặc khi cần bù thư rơi. Trang web chỉ nhận danh sách, cần bấm chọn thiết bị mới.
2. Khi nhận `heirgo` lúc chủ đóng phòng, khách cập nhật danh sách và nhiệm kỳ từ `crew`, máy đầu lên ngay. Máy lên thay chỉ chia sẻ các trang của phòng. Muốn chia sẻ cả thư viện thì tự mở phòng. Mất đột ngột thì đợi ít nhất 10 giây sau khi phát hiện mất nối để thử lại (nghỉ 2 giây, quét 4 giây, còn thời gian đọc tên). Mỗi thứ hạng thêm 15 giây để máy trước bật phát và được tìm thấy. Máy tự rời dừng cả vòng bầu. Máy không phát được trở về làm khách.
3. Tên chỉ để ưu tiên tìm. Kiểm mã phòng ngẫu nhiên trong lời chào trước khi mở bài. Mở lại trong 12 giờ từ lần ghi mã và nhiệm kỳ vào `.app/phong.json` thì dùng lại mã và muối của phòng. Mật khẩu chỉ giữ trong bộ nhớ. Máy lên thay giữ nguyên muối và khách chứng minh lại mật khẩu. Mã công khai không chống mạo danh. Phòng mở tin mọi người ở gần, phòng khoá vẫn phải tin thành viên biết mật khẩu.
4. `heirmeet` chỉ gợi ý đi dò. Khi hai chủ gặp nhau và xác nhận cùng phòng, cùng mật khẩu hoặc cùng mở, nhiệm kỳ lớn hơn thắng, hoà thì mã máy nhỏ hơn thắng. Máy lên thay ở số lẻ dưới chủ cũ cho tới khi có khách, rồi vượt lên số chẵn tiếp theo. Bên nhường thành khách, báo hướng mới và đồng bộ lại. Trong lúc mạng bị chia vẫn có thể có hai chủ.
5. Sau khi đo trên máy thật, thử chuyển tiếp nhiều chặng trên nhóm nhỏ, giới hạn bậc theo kết quả từng card, giữ hình sao cho máy chỉ làm được một vai.

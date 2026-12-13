# Đảo vai Bluetooth khi Mac làm chủ phòng

Đây là phương án dự phòng. Đo trước trên M2 Pro. Nếu Mac nhận đủ khách và cả nhóm sửa bài ổn định, cứ giữ cách hiện tại. Nếu chỉ nhận được ít khách, thử cho Mac chủ động nối ra từng máy. Chủ phòng vẫn giữ thư viện, xét mật khẩu và điều phối việc ghi chung.

## Đo trước khi quyết định

1. Ghi phiên bản macOS, loại máy khách và các thiết bị Bluetooth khác đang dùng. Tắt Wi-Fi. Tăng từ một khách đến đúng số dự kiến, thử riêng khách ứng dụng rồi thêm Chrome. Lặp lại sau khi đóng và tạo phòng ba lần.
2. Ghi riêng từng bước thấy UUID, nối GATT, đăng ký TX, nhận lời chào và vào phòng. Đếm số máy cùng nhận được chữ, kể cả máy vào đầu tiên. Nếu chỉ mất UUID khi quét hoặc rớt khi gửi tệp thì chưa đủ lý do để đảo vai.
3. Đảo chiều thử bằng nhiều máy phát dịch vụ độc lập. Trên Mac giữ đồng thời các kết nối đi, đăng ký và trao đổi dữ liệu ở tất cả các đường. Thử cả khi Mac vẫn phát phòng cũ. Đo lại trên Windows nếu máy đó có thể lên thay.
4. Mỗi lượt chạy 30 phút, cùng gõ và chuyển ảnh, PDF. So độ trễ chữ ở phân vị 95, tốc độ từng máy, số lần xin bù, mất nối và thời gian vào lại. Rút một máy chậm, kiểm tra các máy còn lại. Chỉ làm tiếp nếu chiều đi đủ chỗ, đủ nhanh và giữ được các đường cũ khi thêm máy.

[Apple mô tả cách central nối peripheral](https://developer.apple.com/library/archive/documentation/NetworkingInternetWeb/Conceptual/CoreBluetooth_concepts/PerformingCommonCentralRoleTasks/PerformingCommonCentralRoleTasks.html). [Kỹ sư Apple trả lời về visionOS](https://developer.apple.com/forums/thread/786117) cho biết số kết nối thay đổi theo thiết bị và trạng thái hệ thống. Không suy ra con số cho macOS từ đó. [Windows báo khả năng làm central](https://learn.microsoft.com/en-us/uwp/api/windows.devices.bluetooth.bluetoothadapter.iscentralrolesupported), chỉ có giá trị có hoặc không. Chưa có số đo điển hình đáng tin về số kết nối chủ động trên hai cấu hình này. Báo cáo cũ về Mac chỉ nhận một khách nói về chiều ngược lại và không đo M2 Pro.

## Tìm đúng nhóm

- Chủ bấm nhận khách trong thời gian ngắn. Đưa trực tiếp cho từng khách một mã mời ngẫu nhiên dùng một lần, ví dụ quét QR chứa 128 bit bí mật. Mỗi mã chỉ ứng với một phòng, hết hạn sau vài phút. Không dùng mật khẩu phòng làm mã mời.
- Khách bật dịch vụ với UUID riêng chung cho mọi lời mời. Chỉ phát tên ngắn chung, không phát tên người, mã phòng, tên bài hay dấu kiểm mật khẩu. Người gần vẫn biết có máy chờ vào StudyDocs.
- Chủ quét UUID này, nối thử có giới hạn thời gian và số đường chờ. Trên đặc tính riêng, khách đưa số ngẫu nhiên mới và HMAC của số đó bằng mã mời. Chủ thử các mã đang mở, trả số ngẫu nhiên mới và HMAC của cả hai số. Khách kiểm rồi xác nhận lại. Dùng nhãn khác nhau cho từng chiều và bước. Hết hạn, sai hoặc phát lại thì ngắt, chưa đưa gì vào Hub.
- Chỉ sau khi hai bên xác nhận mới dùng mã một lần và mở kênh dữ liệu cho đúng central đó. Chặn máy khác ghi hoặc nhận notify. Làm mới mã nếu bắt tay dở. Cần thử khả năng gửi riêng từng central trên mỗi hệ. Nếu không cô lập được, tắt chế độ này trên hệ đó.
- Lời chào hiện có gửi rõ tên chủ, mã phòng và muối. Muốn giấu cả với người nghe lén phải bọc đường đảo vai bằng kênh mã hoá đã xác thực từ bước mời, kể cả trước lời chào. Trừ phần đầu đề của kênh này khi tính cỡ mẩu. Phòng mở theo cách cũ vẫn lộ thông tin của nó.

## Giữ giao thức ứng dụng

| Việc | Hiện tại | Đảo vai |
|---|---|---|
| Quét và nối GATT | Khách | Chủ, một đường mỗi khách |
| Đưa mẩu từ khách vào `Hub::peer_chunk` | Khách ghi RX | Chủ nhận notify từ khách |
| Đưa mẩu từ chủ vào `Hub::link_chunk` | Khách nhận notify TX | Chủ ghi vào khách |
| Bắt đầu phiên | Khách gọi `link_up` | Vẫn là khách, sau khi chủ đăng ký nhận và xác minh lời mời |

Khách chọn mã phiên và gửi `hello` kèm MTU. Chủ trả `hello`. Với phòng khoá, giữ nguyên kiểm tra mã phòng và muối đã ghim, scrypt, `auth` chứng minh theo mã phiên và `in` đã niêm phong. `UP` luôn là khách gửi, `DOWN` luôn là chủ gửi. Không hoán đổi hai hằng này. Mã mời chỉ chọn đường nối, khách vẫn phải biết mật khẩu.

Giữ `Inbox`, `Outbox`, mã phiên, mã trang, cờ, CRC, nén trước khi niêm phong, vị trí mẩu nặng và `miss`. Giữ đồng bộ Yjs, mã lượt mở bài và giao thức tệp. Dùng định danh đường nối ổn định trong phiên cho `peer_chunk`. Không tin mã phiên do đường khác khai.

Phải tách `host_once` và `ble_once` khỏi vai chủ và khách. `run_link` hiện phục vụ một khách nối đến một chủ. `app.using` chỉ giữ một máy. Cần bảng đường nối, tác vụ đọc ghi và hủy riêng. `pump` vẫn dùng được quy tắc cửa sổ, mốc và nhịp phát trên đường ghi. Notify không có xác nhận từ đầu kia như write có phản hồi. Phải chờ hệ điều hành nhận mẩu, giữ thứ tự và thử mất mẩu ở cả hai chiều.

## Phòng hỗn hợp và kế nhiệm

| Máy khách | Đường vào phòng |
|---|---|
| App mới, phát được dịch vụ | Khách phát yêu cầu, chủ nối ra |
| Chrome, app cũ hoặc card chỉ quét được | Chủ phát như hiện tại, khách nối vào |
| Chủ không kiêm được hai vai | Chọn một kiểu khi mở phòng. Nếu cần Chrome thì dùng chủ đã thử đủ tải theo kiểu cũ |

Thử giới hạn từng chiều riêng, sau đó thử cả hai chiều cùng lúc. Không cộng hai kết quả đo riêng để dự đoán sức chứa. Khi thêm máy thất bại, dừng nhận khách mới, báo cho chủ phòng và giữ các kết nối đang hoạt động.

Chủ có thể tiếp tục phát dịch vụ cũ cho Chrome và khách chỉ làm central nếu card kiêm được hai vai. Một khách chỉ dùng một đường. Đọc `Hub::next_chunk` một lần ở chủ, chia bản sao theo đích. Mẩu chung tới mọi đường và phát một lần trên dịch vụ cũ. Mẩu riêng theo mã phiên. Chọn cỡ nhỏ nhất trước khi cắt, tính cả giới hạn ghi, notify và khách vừa đăng ký. Giới hạn hàng từng máy, ngắt và đồng bộ lại máy quá chậm. Không để nhiều tác vụ tranh nhau rút cùng một hàng.

Giữ `heir`, `heirs`, `heirgo`, thứ tự chờ, nhiệm kỳ và `mesh::wins`. Chỉ đề cử máy giữ được kiểu phòng cần dùng. Máy lên thay thôi phát yêu cầu, bắt đầu quét, giữ mã phòng và muối. Khi bàn giao có báo trước, phát mã mời mới riêng cho từng khách qua đường đã bảo mật. Nếu chủ mất đột ngột và chưa có mã dự phòng thì trao lại mã trực tiếp. Khách xác thực lại và đồng bộ phần thiếu. Hai chủ chỉ quét sẽ không thấy nhau qua `reunite`. Cần một đợt phát để dò nhau hoặc cho người dùng ghép lại thủ công. Vẫn xác minh trước khi nhường.

## Công dự kiến cho một người

- 1–2 ngày đo hai chiều, thử kiêm vai và gửi riêng trên máy thật.
- 3–5 ngày làm lời mời, xác thực, bảo vệ đường nối và giới hạn hàng.
- 3–4 ngày tách đường truyền, chia mẩu cho nhiều máy, hỗ trợ khách cũ.
- 3–5 ngày thử bàn giao, mất sóng, khách chậm và tổng duyệt trên Mac và Windows.

Tổng 10–16 ngày công nếu các card đáp ứng. Rủi ro lớn nhất là chiều đi cũng ít chỗ, máy khách không phát được dịch vụ hoặc một lần gửi chung biến thành nhiều lần ghi làm nghẽn sóng. Nếu chỉ cần cứu buổi demo, chuẩn bị máy Windows đã thử đủ tải làm chủ dự phòng.

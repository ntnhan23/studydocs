// Hai lựa chọn của người dùng, nhớ trong trình duyệt: ngôn ngữ (vi | en) và giao diện sáng / tối.
// Tiếng Việt là bản gốc viết ngay trong mã; từ điển này dịch sang tiếng Anh. test/i18n.mjs kiểm tra đủ câu.
const EN = {
  'Bình chọn': 'Poll', 'Câu hỏi': 'Question', 'Lựa chọn {n}': 'Option {n}', 'Thêm lựa chọn': 'Add option',
  'Ẩn danh': 'Anonymous', 'Đóng bình chọn': 'Close poll', 'Đã đóng bình chọn': 'Poll closed',
  '{n} phiếu': '{n} votes', '1 phiếu': '1 vote', 'Không chèn được bình chọn': 'Could not insert poll',
  'Khay bút': 'Pen tray', 'Bút đen': 'Black pen', 'Bút xanh lá': 'Green pen', 'Dạ quang hồng': 'Pink highlighter', 'Tẩy': 'Eraser',
  'Màu mực': 'Ink color', 'Độ đậm nét': 'Stroke width', 'Độ đậm nhạt': 'Opacity', 'Cỡ đầu tẩy': 'Eraser size',
  'Xoá cả nét/hình': 'Erase whole strokes or shapes', 'Xoá một đoạn': 'Erase part of a stroke',
  'Chỉ tẩy nét vẽ tay. Bỏ qua hình khối, mũi tên và chữ.': 'Only freehand strokes are erased. Shapes, arrows and text are skipped.',
  'Thu gọn bảng thuộc tính': 'Collapse properties', 'Mở bảng thuộc tính': 'Expand properties',
  'Đưa tệp vào phòng': 'Add files to room',
  'Đưa vào phòng': 'Add to room',
  '{name} vừa đưa {n} trang vào phòng': '{name} added {n} pages to the room',
  'Không đọc được trang gốc.': 'Could not read the original page.',
  'Thiếu tệp trên máy này. Hãy tải đủ tệp rồi thử lại.': 'A file is missing on this device. Download all attachments and try again.',
  'Chọn file .md, PDF hoặc ảnh.': 'Choose a Markdown file, PDF or image.',
  'Hãy chờ lượt gửi hiện tại kết thúc.': 'Please wait for the current transfer to finish.',
  'Đang đưa vào phòng… {n}/{total}': 'Adding to room… {n}/{total}',
  'Trang quá lớn để đồng bộ.': 'Page too large to sync.',
  'Đang chờ xác nhận… {n}/{total}': 'Waiting for confirmation… {n}/{total}',
  'Chưa xác nhận đủ trang. Kiểm tra kết nối và thư viện trước khi gửi lại.': 'Some pages are unconfirmed. Check your connection and library before retrying.',
  'Đã đưa {n}/{total} trang vào phòng.': 'Added {n}/{total} pages to the room.',
  'Trang của bạn trên máy này': 'Your pages on this device',
  'Chọn trang hoặc cả môn để gửi bản sao. Bản gốc vẫn ở đây. Ảnh và tệp sẽ tới sau.': 'Select pages or a whole subject to share copies. Originals stay here. Images and attachments follow separately.',
  'Chưa có trang riêng.': 'No private pages yet.',
  'Hoặc thả file .md, PDF hay ảnh vào đây.': 'Or drop Markdown files, PDFs or images here.',
  'Lưu cả phòng về máy này': 'Save the whole room to this device',
  'Từ phòng {name}': 'From room {name}',
  '{p}/{n} trang, {f}/{m} tệp': '{p}/{n} pages, {f}/{m} files',
  'Đã lưu cả phòng': 'Room saved',
  'Chủ phòng cần bản mới': 'The host needs a newer version',
  'Không đủ chỗ hoặc không ghi được vào đĩa. Đã dừng lưu.': 'Storage limit reached or disk write failed. Saving stopped.',
  'Trang đã mất hoặc trùng mã với trang khác. Đã dừng lưu.': 'Page missing or page ID conflict. Saving stopped.',
  'Không tải được trang hoặc tệp. Hãy thử lại.': 'Could not download a page or file. Try again.',
  'Chưa lưu được tài liệu': 'Document could not be saved',
  'Kiểm tra kết nối và dung lượng đĩa rồi thử thoát lại.': 'Check your connection and free disk space, then try quitting again.',
  'Đang giữ một kết nối Bluetooth': 'Holding 1 Bluetooth connection',
  'Phòng đã đầy ({y}/{y} người). Nhờ ai đó rời phòng hoặc mở phòng khác.': 'This room is full ({y}/{y}). Ask someone to leave or open another room.',
  'Máy chủ phòng không nhận thêm kết nối Bluetooth, có thể card đã hết chỗ. Thử lại gần hơn hoặc nhờ ai đó rời phòng.': 'The host cannot accept another Bluetooth connection. The adapter may be at capacity. Move closer and try again or ask someone to leave.',
  'Số người không hợp lệ': 'Invalid room size',
  'Số người tối đa (kể cả bạn)': 'Maximum people (including you)',
  '{x}/{y} người': '{x}/{y} people',
  'Phòng đã đầy': 'Room full',
  'Đang giữ {n} kết nối Bluetooth': 'Holding {n} Bluetooth connections',
  'Hiện trạng thái lưu và ghi chung': 'Show save and sync status',
  'Hiện hình đại diện người đang ở trong trang': 'Show avatars of people on this page',
  'Sao chép nhật ký': 'Copy log',
  'Đã sao chép nhật ký': 'Log copied',
  'Không sao chép được nhật ký': 'Could not copy log',
  'Đang sao chép...': 'Copying...',
  'Đã mất kết nối với app.': 'Disconnected from the app.',
  // chung
  'Ảnh chưa tải được': 'Image not loaded yet', 'Ảnh bị lỗi': 'Image is broken',
  'Thử tải lại': 'Retry', 'Thay ảnh': 'Replace', 'Thay tệp': 'Replace', 'Tệp bị lỗi': 'File is broken',
  'Xong': 'Done', 'Huỷ': 'Cancel', 'Xoá': 'Delete', 'Chưa đặt tên': 'Untitled', 'Không tên': 'No name',
  'Tên của bạn': 'Your name', 'Mọi người thấy tên này cạnh con trỏ của bạn.': 'Others see this name next to your cursor.',
  'Họ và tên': 'Full name', 'Lưu tên': 'Save name',
  'Chế độ tối': 'Dark mode', 'Chế độ sáng': 'Light mode',
  'Cho máy khác nối qua máy này': 'Let other computers connect through this one',
  'Số máy nối trực tiếp tối đa': 'Maximum direct connections',
  'Áp dụng khi tạo hoặc vào phòng lần sau.': 'Applies the next time you create or join a room.',
  '{x}/{y} người, tầng 0': '{x}/{y} people, level 0',
  '{n} người, nối qua {name}, tầng {depth}': '{n} people, connected via {name}, level {depth}',
  'Đường nối tạo vòng': 'Connection would create a loop',
  'Phòng đầy': 'Room full',
  'Chọn phòng:': 'Choose a room:',
  // phòng
  'Card giả lập này không phát được': 'This simulated adapter cannot advertise',
  'thiếu đặc tính': 'missing characteristic', 'không trả lời': 'no response',
  'ngắt kết nối': 'disconnected', 'phòng khác': 'different room', 'muối hỏng': 'invalid salt',
  'cùng mã phòng nhưng khoá khác': 'same room ID but different lock settings',
  'cùng mã phòng nhưng mật khẩu khác': 'same room ID but different password',
  'thư hỏng': 'invalid message', 'không có tên': 'missing name',
  'Máy {from} đã rời, máy {to} giữ phòng tiếp.': '{from} left. {to} is now hosting.',
  'Máy {to} đang giữ phòng. Bạn đã nối lại.': '{to} is hosting. You have reconnected.',
  'Chọn máy giữ phòng': 'Choose host',
  'Vào Phòng học và bấm “Chọn máy giữ phòng” để nối lại qua Bluetooth.': 'Open the study room and click “Choose host” to reconnect over Bluetooth.',
  'Máy đã chọn không giữ phòng cũ. Hãy chọn lại.': 'This device is not hosting your previous room. Choose again.',
  'App StudyDocs đã tắt. Mở lại app để ghi tiếp.': 'The StudyDocs app has closed. Open it again to keep writing.',
  'Đang bật Bluetooth...': 'Turning on Bluetooth...', 'Không phát được Bluetooth.': 'Bluetooth could not broadcast.',
  '{n} máy đang trong phòng': 'Computers in the room: {n}', 'Phòng đã mở, chờ máy khác vào': 'Room is open, waiting for others',
  'Đã vào phòng của {name}': 'In the room of {name}', 'chủ phòng': 'the host',
  'Mất Bluetooth với chủ phòng. Vẫn ghi được, app đang tự nối lại.': 'Lost Bluetooth to the host. You can keep writing while the app reconnects.',
  'Chưa vào phòng nào': 'Not in a room',
  'Đang gửi ảnh {n}%': 'Sending image {n}%', 'Đang nhận ảnh {n}%': 'Receiving image {n}%',
  'Ghi tên bạn vào đây': 'Write your name here',
  'Tạo phòng': 'Create room', 'Vào phòng': 'Join room', 'Đóng phòng': 'Close room', 'Rời phòng': 'Leave room',
  'Đang mở...': 'Opening...', 'Đang vào...': 'Joining...', 'Đang đóng...': 'Closing...', 'Đang tìm...': 'Searching...',
  'Chọn máy của chủ phòng:': 'Choose the host computer:', 'Máy không tên': 'Unnamed computer',
  'Không thấy phòng nào ở gần. Nhờ chủ phòng bấm "Tạo phòng", lại gần nhau hơn rồi bấm "Vào phòng" lần nữa. Cả nhóm phải dùng cùng một bản app.': 'No room found nearby. Ask the host to press "Create room", move closer, then press "Join room" again. Everyone must use the same version of the app.',
  'Trình duyệt này không dùng được Bluetooth. Mở file bằng Chrome hoặc Edge.': 'This browser cannot use Bluetooth. Open the file in Chrome or Edge.',
  'Chưa làm được': 'That did not work', 'Ứng dụng không trả lời': 'The app did not respond',
  // đo tốc độ
  'Tốc độ Bluetooth': 'Bluetooth speed', 'Đo tốc độ': 'Measure speed', 'Đo lại': 'Measure again', 'Đang đo...': 'Measuring...',
  'Gửi đi': 'Sending', 'Nhận về': 'Receiving', 'Độ trễ': 'Delay', 'Cỡ mẩu': 'Chunk size', '{n} KB/giây': '{n} KB/s', '{n} ms': '{n} ms', '{n} byte': '{n} bytes',
  'Với tốc độ này, một ảnh 150 KB mất khoảng {a} giây để gửi đi và {b} giây để nhận về.': 'At this speed, a 150 KB image takes about {a} seconds to send and {b} seconds to receive.',
  'App gửi thử 200 KB tới máy nối trực tiếp rồi nhận ngược lại, mất từ vài giây đến nửa phút. Trong lúc đo vẫn ghi bình thường.': 'The app sends 200 KB to the directly connected computer and receives the same back, which takes from a few seconds to half a minute. You can keep writing meanwhile.',
  'Do một máy trong phòng đo gần đây nhất.': 'Latest measurement by a computer in the room.',
  'Vào phòng của bạn khác rồi mới đo được.': "Join someone else's room to measure.",
  'Máy khác đang đo. Chờ một lát rồi thử lại.': 'Another computer is measuring. Wait a moment and try again.',
  'Vừa đo xong. Chờ vài giây rồi đo lại.': 'Just measured. Wait a few seconds before measuring again.',
  'Đo không xong vì sóng quá yếu. Lại gần chủ phòng hơn rồi thử lại.': 'Could not finish because the signal is too weak. Move closer to the host and try again.',
  'Mất kết nối trong lúc đo. Thử lại sau.': 'Lost the connection while measuring. Try again later.',
  // danh sách
  'Tài liệu mới': 'New document', 'Chỉ có trên máy này': 'Only on this computer',
  'Chưa có tài liệu nào. Bấm "Tài liệu mới" để bắt đầu ghi.': 'No documents yet. Press "New document" to start writing.',
  'Xoá "{title}"?': 'Delete "{title}"?',
  'Tài liệu biến mất khỏi danh sách. File cũ vẫn nằm trong thư mục dữ liệu, đuôi .deleted.': 'The document leaves the list. The old file stays in the data folder, ending in .deleted.',
  'Chưa xoá được': 'Not deleted', 'Thử lại sau.': 'Try again later.',
  // ảnh
  'Bạn đang giữ phòng thay {from}. Chỉ các trang của phòng được chia sẻ.': 'You took over from {from}. Only pages from this room are shared.',
  'Không đọc được ảnh này. Thử ảnh PNG hoặc JPG.': 'This image cannot be read. Try a PNG or JPG.', 'Chưa chèn được ảnh': 'Image not inserted',
  // soạn thảo
  'Tuỳ chọn tài liệu': 'Document options', 'Định dạng': 'Formatting', 'Mục lục': 'Outline',
  'Nội dung tài liệu': 'Document text', 'Ghi ở đây. Dán ảnh bằng Ctrl + V.': 'Write here. Paste images with Ctrl + V.',
  'Đã lưu trên máy này': 'Saved on this computer', 'Đã lưu, đang ghi chung': 'Saved, writing together',
  '{name} (bạn). Bấm để đổi tên': '{name} (you). Click to rename',
  'Hoàn tác (Ctrl+Z)': 'Undo (Ctrl+Z)', 'Làm lại (Ctrl+Y)': 'Redo (Ctrl+Y)', 'Kiểu đoạn': 'Paragraph style', 'Chữ thường': 'Normal text',
  'Tiêu đề 1': 'Heading 1', 'Tiêu đề 2': 'Heading 2', 'Tiêu đề 3': 'Heading 3', 'Tiêu đề 4': 'Heading 4',
  'Cỡ chữ': 'Font size', 'Cỡ chữ, gõ số rồi Enter': 'Font size: type a number, then Enter',
  'Đậm (Ctrl+B)': 'Bold (Ctrl+B)', 'Nghiêng (Ctrl+I)': 'Italic (Ctrl+I)', 'Gạch chân (Ctrl+U)': 'Underline (Ctrl+U)', 'Màu chữ': 'Text colour', 'Tô sáng': 'Highlight',
  'Danh sách chấm': 'Bulleted list', 'Danh sách số': 'Numbered list', 'Việc cần làm': 'Checklist', 'Căn lề': 'Align',
  'Chèn ảnh (hoặc Ctrl+V)': 'Insert image (or Ctrl+V)', 'Bảng': 'Table', 'Định dạng khác': 'More formatting',
  'Liên kết': 'Link', 'Địa chỉ (để trống để bỏ liên kết)': 'Address (leave empty to remove the link)', 'Lưu liên kết': 'Save link',
  'Căn trái': 'Align left', 'Căn giữa': 'Centre', 'Căn phải': 'Align right', 'Căn đều hai bên': 'Justify',
  'Gạch ngang chữ': 'Strikethrough', 'Chỉ số trên (x²)': 'Superscript (x²)', 'Chỉ số dưới (H₂O)': 'Subscript (H₂O)', 'Trích dẫn': 'Quote', 'Khối code': 'Code block',
  'Đường kẻ ngang': 'Horizontal line', 'Thụt vào (trong danh sách)': 'Indent (in a list)', 'Thụt ra (trong danh sách)': 'Outdent (in a list)',
  'Chèn ngày giờ': 'Insert date and time', 'Xoá định dạng': 'Clear formatting',
  'Không màu / mặc định': 'No colour / default', 'Chèn bảng': 'Insert table',
  'Chèn hàng phía trên': 'Insert row above', 'Chèn hàng phía dưới': 'Insert row below', 'Chèn cột bên trái': 'Insert column left', 'Chèn cột bên phải': 'Insert column right',
  'Xoá hàng': 'Delete row', 'Xoá cột': 'Delete column', 'Gộp / tách ô': 'Merge / split cells', 'Bật/tắt hàng tiêu đề': 'Toggle header row', 'Xoá bảng': 'Delete table',
  'In hoặc lưu thành PDF': 'Print or save as PDF', 'Tải về file HTML': 'Download as HTML', 'Tải về file chữ (.txt)': 'Download as text (.txt)', 'Đổi tên của tôi': 'Change my name',
  'Con trỏ của người khác': "Other people's cursors", 'Chưa có ai khác mở tài liệu này.': 'Nobody else has this document open.',
  'Đã tải về': 'Downloaded', 'File nằm trong thư mục Downloads (Tải về) của máy.': 'The file is in your Downloads folder.',
  '(trống)': '(empty)', '{n} từ': 'Words: {n}',
  // thanh trên, thư viện
  'StudyDocs, về thư viện': 'StudyDocs, back to library', 'Điều hướng': 'Navigation', 'Thư viện': 'Library', 'Phòng học': 'Study room',
  'App đã tắt': 'App closed', 'đang bật': 'turning on', 'không phát được': 'not broadcasting', '{n} bạn trong phòng': '{n} in the room', 'chờ bạn vào': 'waiting for others',
  'đã vào phòng': 'in the room', 'mất kết nối': 'disconnected', 'chưa vào phòng': 'not in a room',
  'Đang nối…': 'Connecting…', 'Đang nối tới {name}…': 'Connecting to {name}…',
  'Chưa nối được': 'Still trying to connect',
  'Chưa nối được. Hãy lại gần chủ phòng và kiểm tra Bluetooth. App vẫn đang thử nối.': 'Could not connect yet. Move closer to the host and check Bluetooth. The app is still trying to connect.',
  'Chào {name}, hôm nay ôn gì nào?': 'Hi {name}, what are we studying today?', '{n} tài liệu trong {m} môn': 'Documents: {n}, subjects: {m}', 'Chào bạn, bạn tên gì?': 'Hello, what is your name?',
  'Tìm công thức, định nghĩa, bài ghi…': 'Find a formula, definition or note…', 'Kệ sách của nhóm': 'Group bookshelf', 'Thêm môn': 'Add subject', 'Tên môn': 'Subject name',
  'Thêm môn đầu tiên, ví dụ Toán hay Lịch sử': 'Add your first subject, such as Maths or History', 'Chưa có bài nào': 'No pages yet', '{n} trang': 'Pages: {n}',
  '{name} đang mở': '{name} has it open', '{name} sửa {when}': '{name} edited {when}', 'Sửa {when}': 'Edited {when}', 'vừa xong': 'just now', 'Bạn': 'You',
  'Mới cập nhật': 'Recently updated', 'Xem tất cả': 'See all', 'Tất cả tài liệu': 'All documents', 'Chưa xếp môn': 'No subject',
  'Đã ghim': 'Pinned', 'Ghim': 'Pin', 'Bỏ ghim': 'Unpin',
  'Ghim những bài hay mở lại để chúng luôn nằm ở đây. Bấm hình cái ghim cạnh tên tài liệu.': 'Pin the pages you return to and they stay here. Press the pin next to a document name.',
  'Vào "Phòng học" để nối với chủ phòng, tài liệu sẽ hiện ở đây.': 'Go to "Study room" to connect to the host. Documents will appear here.',
  'Đổi màu': 'Change colour', 'Màu {n}': 'Colour {n}', 'Bỏ môn này': 'Remove this subject',
  'Môn học và thẻ': 'Subject and tags', 'Môn học': 'Subjects', 'Thẻ, cách nhau bằng dấu phẩy': 'Tags, separated by commas', 'Môn, thẻ': 'Subject, tags', 'Lưu': 'Save', 'Chưa lưu được': 'Not saved',
  // phòng học
  'Kết nối': 'Connection', 'Trong phòng': 'In the room', 'Hiển thị': 'Display', 'Hiện trạng thái Bluetooth trên thanh trên': 'Show Bluetooth status in the top bar',
  'Một máy tạo phòng, các máy ngồi gần bấm vào phòng. Người trong phòng đọc và sửa được mọi tài liệu của chủ phòng. Phòng không đặt mật khẩu thì ai ở gần có app cũng vào được.': 'One computer creates the room and those nearby join it. Everyone in the room can read and edit all of the host\'s documents. Without a password, anyone nearby with the app can join.',
  'cần mật khẩu': 'password needed', 'Phòng của {name} có khoá. Nhập mật khẩu để vào.': '{name}\'s room is locked. Enter the password to join.', 'sai mật khẩu': 'wrong password', 'Sai mật khẩu. Hỏi lại chủ phòng rồi nhập lần nữa.': 'Wrong password. Check with the host and try again.', 'phòng mất khoá': 'room no longer locked', 'Phòng này vừa nãy có mật khẩu, giờ thì không. Hỏi chủ phòng xem có đúng là họ mở lại không, rồi rời phòng và vào lại.': 'This room had a password and now it does not. Ask the host whether they reopened it, then leave and join again.',
  'Có mật khẩu, dữ liệu trên sóng được mã hoá.': 'Password set; data over the air is encrypted.', 'Mật khẩu phòng': 'Room password', 'Mở khoá': 'Unlock', 'Đặt mật khẩu thì chỉ bạn nào biết mới vào được, và dữ liệu trên sóng được mã hoá. Nên dài từ 8 ký tự. Bỏ trống thì ai ở gần cũng vào được.': 'With a password, only people who know it can join, and data over the air is encrypted. Use at least 8 characters. Leave it empty to let anyone nearby join.', 'Mật khẩu phòng (không bắt buộc)': 'Room password (optional)',
  'đang mở "{title}"': 'has "{title}" open', 'đang ở thư viện': 'in the library', 'Chưa có ai khác. Tạo phòng hoặc vào phòng để ghi cùng nhau.': 'Nobody else yet. Create or join a room to write together.',
  'Hiện con trỏ của mọi người': "Show everyone's cursors", 'Hiện con trỏ của {name}': 'Show the cursor of {name}',
  // tra cứu
  'Tra cứu': 'Search', 'Kết quả': 'Results', 'chọn': 'select', 'mở': 'open', 'đóng': 'close',
  'Tìm trong trang': 'Find in page', 'Thay bằng': 'Replace with', 'Thay thế': 'Replace', 'Thay tất cả': 'Replace all',
  'Tìm trong môn này': 'Search this subject', 'Ctrl+F để tìm trong trang này': 'Ctrl+F to search this page',
  'Chủ phòng chưa trả lời, mới tìm trên máy này.': 'The host has not answered. These results are from this computer only.',
  'Không thấy "{q}" trong tài liệu nào. Thử ít từ hơn.': 'No document contains "{q}". Try fewer words.', 'Chưa có tài liệu nào để tra cứu.': 'There are no documents to search yet.', 'Chưa tìm được. Thử lại sau.': 'Search failed. Try again later.',
  // công thức, phông
  'Công thức': 'Formula', 'Công thức LaTeX': 'LaTeX formula', 'Đặt riêng một dòng': 'On its own line', 'Chèn công thức': 'Insert formula', 'Lưu công thức': 'Save formula',
  'Phông chữ': 'Font', 'Phông của máy, máy khác có thể không có': 'Fonts on this computer; others may not have them', 'Trang liên quan': 'Related pages', 'Liên kết (Ctrl+Shift+K)': 'Link (Ctrl+Shift+K)',
  'Ẩn/hiện thanh bên': 'Show or hide sidebar', 'Tên trang': 'Page name',
  // Tổng quan, thanh bên, cài đặt
  'StudyDocs, về Tổng quan': 'StudyDocs, back to overview',
  'Tìm trong vở': 'Find in notes',
  'Tổng quan': 'Overview',
  'Chưa có môn nào.': 'No subjects yet.',
  'Cài đặt': 'Settings',
  'Chưa có tên': 'No name yet',
  'Ngôn ngữ': 'Language',
  'Hiện trạng thái Bluetooth ở Tổng quan': 'Show Bluetooth status on the overview',
  'Khi có bạn vào phòng, tên từng người hiện ở đây.': 'When others join the room, their names appear here.',
  'Trang biến mất khỏi danh sách. File cũ vẫn nằm trong thư mục dữ liệu, đuôi .deleted.': 'The page leaves the list. The old file stays in the data folder, ending in .deleted.',
  'Mở "Phòng học" để nối với chủ phòng, trang ghi chép sẽ hiện ở đây.': 'Open "Study room" to connect to the host. Pages will appear here.',
  'Chưa có trang nào. Bấm "Trang mới" để bắt đầu ghi.': 'No pages yet. Press "New page" to start writing.',
  'Trang mới': 'New page',
  'Mẫu trang': 'Page templates', 'Trang trắng': 'Blank page', 'Ghi chép Cornell': 'Cornell notes',
  'Đề cương ôn tập': 'Study outline', 'Biên bản họp nhóm': 'Group meeting minutes', 'Giải bài tập': 'Problem solving',
  'Gợi ý': 'Cues', 'Ghi chép': 'Notes', 'Tóm tắt': 'Summary',
  'Từ khoá hoặc câu hỏi…': 'Keywords or questions…', 'Ý chính và ví dụ…': 'Key ideas and examples…',
  'Tóm tắt bằng lời của bạn…': 'Summarize in your own words…',
  'Chương 1': 'Chapter 1', 'Chương 2': 'Chapter 2', 'Mục 1.1': 'Section 1.1', 'Mục 2.1': 'Section 2.1',
  'Những ý cần nhớ…': 'Key points to remember…', 'Giải thích khái niệm…': 'Explain the concept…',
  'Đặt câu hỏi ôn tập…': 'Write a review question…', 'Viết câu trả lời…': 'Write the answer…',
  'Ngày họp: {date}': 'Meeting date: {date}', 'Người có mặt': 'Attendees', 'Nội dung': 'Discussion',
  'Tên các thành viên…': 'Names of attendees…', 'Ý kiến và quyết định của nhóm…': 'Ideas and decisions…',
  'Ai làm gì, hạn khi nào?': 'Who will do what, and by when?',
  'Đề bài': 'Problem', 'Lời giải': 'Solution', 'Đáp số': 'Answer', 'Ghi lại đề bài…': 'Write the problem here…',
  'Dữ kiện và yêu cầu…': 'What is given and what do you need to find?',
  'Trình bày từng bước…': 'Show your steps…', 'Kết quả và đơn vị…': 'Result and units…',
  'Vở của nhóm': 'Group notebooks',
  'Viết tiếp': 'Keep writing',
  '{n} trang, {name} sửa {when}': 'Pages: {n}, {name} edited {when}',
  'ai đó': 'someone',
  'Chưa có trang nào': 'No pages yet',
  'Môn': 'Subject',
  '{n} trang ghi chép trong {m} cuốn vở của nhóm.': 'Pages: {n}. Group notebooks: {m}.',
  'Thêm cuốn vở đầu tiên, ví dụ Toán hay Lịch sử': 'Add the first notebook, such as Maths or History',
  'Trang nào hay mở lại thì bấm hình cái ghim, nó sẽ được dán ở đây.': 'Press the pin on a page you return to often and it will be stuck here.',
  'Đổi màu vở': 'Change notebook colour',
  '{name} (bạn)': '{name} (you)',
  'đang ở đây': 'here',
  'đang xem danh sách': 'browsing',
  'Mở thanh bên': 'Open sidebar', 'Đóng thanh bên': 'Close sidebar', 'Thanh bên': 'Sidebar',
  'Quay lại {name}': 'Back to {name}', 'Kết quả tìm': 'Search results', 'Bài ghi': 'Note',
  // khối ghi nhớ, liên kết trang, ôn tập
  'Định nghĩa': 'Definition', 'Định lý': 'Theorem', 'Ví dụ': 'Example', 'Lưu ý': 'Note', 'Hỏi': 'Ask', 'Đáp': 'Answer',
  'Khối Định nghĩa': 'Definition block', 'Khối Định lý': 'Theorem block', 'Khối Ví dụ': 'Example block', 'Khối Lưu ý': 'Note block', 'Thẻ hỏi đáp': 'Flashcard', 'để ôn tập': 'for review', 'Liên kết tới trang': 'Link to a page', 'Ảnh': 'Image', 'Ngày giờ': 'Date and time', 'Chèn': 'Insert',
  'Tự nhận ra': 'Detect', 'Ngôn ngữ lập trình': 'Programming language', 'Tạo trang "{name}"': 'Create page "{name}"', 'Được nhắc tới ở': 'Mentioned in', 'Ghi ở đây. Gõ / để chèn nhanh, [[ để liên kết trang.': 'Write here. Type / to insert, [[ to link a page.',
  'Ôn tập': 'Review', 'Ôn tập hôm nay': "Today's review", 'Mở rộng': 'Open', '{n} thẻ cần ôn hôm nay': 'Cards due today: {n}', 'Tất cả': 'All', 'Đã ôn': 'Reviewed', 'Lật thẻ': 'Flip', 'Chưa nhớ': 'Not yet', 'Nhớ rồi': 'Got it', 'Đang mở thẻ...': 'Opening card...',
  'Xong! Hôm nay bạn đã ôn {n} thẻ.': 'Done! Cards reviewed today: {n}.', 'Hôm nay không còn thẻ nào cần ôn.': 'No cards are due today.', 'Đợt ôn tiếp theo: ngày mai.': 'Next review: tomorrow.', 'Đợt ôn tiếp theo: {n} ngày nữa.': 'Next review: in {n} days.', 'Chưa có thẻ hỏi đáp nào.': 'No flashcards yet.',
  'Trong một trang, gõ / rồi chọn "Thẻ hỏi đáp". Bôi đen chữ trước thì chữ đó thành câu hỏi.': 'In a page, type / and choose "Flashcard". Select text first and it becomes the question.',
  'Phím cách để lật, 1 là chưa nhớ, 2 là nhớ rồi. Thẻ nhớ được sẽ giãn dần: 1, 3, 7, 14, 30 rồi 60 ngày. Tiến độ chỉ lưu trên máy bạn.': 'Space flips, 1 is not yet, 2 is got it. Remembered cards return after 1, 3, 7, 14, 30, then 60 days. Progress stays on your computer.',
  'Hiệu ứng chuyển động': 'Animations', 'Thả ảnh hoặc tệp vào đây': 'Drop images or files here', 'Giữ để xoá': 'Hold to delete', 'Giữ để bỏ môn này': 'Hold to remove this subject',
  // bảng vẽ
  'Bảng vẽ': 'Drawing board', 'vẽ tay, sơ đồ': 'sketches, diagrams', 'Mở bảng': 'Open board', 'Đang mở bảng...': 'Opening board...', 'Không mở được bảng vẽ.': 'Could not open the board.', 'Bút mực': 'Ink pen', 'Bút dạ quang': 'Highlighter', 'Bút đỏ': 'Red pen', 'Bảng vẽ còn trống.': 'The board is empty.', 'Bảng vẽ còn trống. Bấm để vẽ.': 'The board is empty. Click to draw.', 'Vẽ thoải mái, nhấc bút là cả nhóm thấy.': 'Draw freely. Everyone sees it when you lift the pen.',
  'Bảng trắng': 'Whiteboard', 'Tải ảnh PNG': 'Download PNG', 'Tải ảnh SVG': 'Download SVG', 'Bảng còn trống, chưa có gì để tải.': 'The board is empty, there is nothing to download.',
  // Markdown
  'Tải về file Markdown (.md)': 'Download as Markdown (.md)', 'Nhập file .md': 'Import .md files', 'Không đọc được: {names}.': 'Could not read: {names}.', 'Có {n} ảnh nằm ngoài file .md nên chỉ còn lại tên ảnh. Dán lại ảnh vào trang nếu cần.': '{n} images live outside the .md file, so only their names were kept. Paste them into the page if you need them.', 'Đã nhập {n} trang': '{n} pages imported',
  // tệp đính kèm
  'Tải lại': 'Try again', 'Chưa máy nào gửi ảnh này.': 'No computer has sent this image yet.', 'Đang tìm ảnh...': 'Looking for the image...', 'Đã dừng tải.': 'Download stopped.', 'Còn khoảng {n} giây': 'About {n} seconds left',
  'Đang chờ ảnh tải về': 'Waiting for images', 'Còn {n} ảnh chưa tải xong. Cứ để đây, đủ ảnh là app làm tiếp. Không muốn chờ thì các ảnh đó sẽ là bản nhỏ và mờ.': '{n} images are still downloading. Leave this open and the app continues once they arrive. If you do not want to wait, those images will be small and blurry.', 'Dùng ảnh nhỏ': 'Use small images',
  'ảnh thu nhỏ, lúc xuất chưa tải xong ảnh thật': 'small preview, the full image had not arrived yet', 'trang {n}': 'page {n}',
  'Tệp rỗng hoặc lớn quá 64 MB': 'The file is empty or larger than 64 MB', 'Mã tệp không hợp lệ': 'Invalid file code', 'Không lưu được tệp xuống ổ cứng': 'Could not save the file to disk', 'Không lưu được chữ của tệp': 'Could not save the text of the file', 'Đang chờ quá nhiều tệp': 'Too many files are waiting',
  // lịch sử
  'Lịch sử phiên bản': 'Version history', 'Đóng': 'Close', 'Đánh dấu bản này': 'Mark this version', 'Chọn một mốc ở bên trái để xem.': 'Pick a version on the left to view it.', 'Giữ để khôi phục': 'Hold to restore', 'bạn đánh dấu': 'marked by you',
  'Chưa có mốc nào. App tự chụp khi bạn sửa trang, cách nhau ít nhất 10 phút.': 'No versions yet. The app saves one as you edit, at least 10 minutes apart.', 'Vạch vàng: chỗ khác với bản hiện tại ({n}).': 'Yellow bar: differs from the current version ({n}).', 'Mọi đoạn ở đây vẫn còn trong bản hiện tại.': 'Everything here is still in the current version.',
  'Không mở được mốc này': 'Could not open this version', 'Không lưu được mốc': 'Could not save the version',
  // câu báo lỗi do app Rust gửi lên (phần sau dấu ": " là chi tiết kỹ thuật, giữ nguyên)
  'StudyDocs không có quyền Bluetooth. Vào System Settings → Privacy & Security → Bluetooth, bật StudyDocs rồi mở lại ứng dụng.': 'Bluetooth access denied. Go to System Settings → Privacy & Security → Bluetooth, enable StudyDocs and reopen the app.',
  'Máy này không hỗ trợ phát phòng Bluetooth.': 'This computer cannot host a Bluetooth room.',
  'Bluetooth đang khởi động lại.': 'Bluetooth is restarting.',
  'Chưa nhận được trạng thái Bluetooth. Hãy kiểm tra hộp thoại xin quyền.': 'Still waiting for Bluetooth. Check for a permission prompt.',
  'Bluetooth đang tắt. Bật Bluetooth trong cài đặt máy, app sẽ tự thử lại.': 'Bluetooth is off. Turn it on in your system settings and the app will retry.',
  'Không phát được Bluetooth': 'Bluetooth could not broadcast',
  'Card Bluetooth của máy này không chịu phát phòng. Thử tắt rồi bật lại Bluetooth, hoặc để máy khác làm chủ phòng.': 'This Bluetooth adapter will not broadcast a room. Turn Bluetooth off and on, or let another computer host.',
  'Bluetooth ngừng hoạt động': 'Bluetooth stopped working', 'Bluetooth phát lỗi, đang mở lại phòng.': 'Bluetooth send failed, reopening the room.',
  'Không mở được Bluetooth': 'Could not open Bluetooth', 'Máy này không có Bluetooth, hoặc Bluetooth đang tắt.': 'This computer has no Bluetooth, or it is off.',
  'Không quét được Bluetooth': 'Could not scan for Bluetooth', 'Không còn thấy phòng này. Bấm "Vào phòng" để tìm lại.': 'That room is gone. Press "Join room" to search again.',
  'Không nối được với chủ phòng': 'Could not connect to the host', 'Chủ phòng không trả lời. Lại gần hơn rồi thử lại.': 'The host did not respond. Move closer and try again.',
  'Không nối được bus': 'Could not connect to the test bus', 'Đã huỷ': 'Cancelled', 'Chủ phòng không trả lời. Thử lại sau.': 'The host did not respond. Try again later.',
  'Không có tài liệu này': 'That document does not exist', 'Không đổi được': 'Could not change it',
  'Không xoá được': 'Could not delete', 'Không xoá được file': 'Could not delete the file', 'Mã tài liệu không hợp lệ': 'Invalid document code', 'Đang có người mở tài liệu này': 'Someone has this document open',
  'Mất Bluetooth': 'Bluetooth lost', 'Chủ phòng đã ngắt kết nối': 'The host disconnected', 'Chủ phòng không nhận dữ liệu': 'The host is not accepting data', 'Không còn tín hiệu từ chủ phòng': 'No signal from the host',
  'máy chủ không trả lời': 'the host did not respond', 'chưa kết nối': 'not connected', 'không mở được bus': 'could not open the test bus',
  'Chưa sao lưu được ảnh cũ. Hãy kiểm tra chỗ trống và quyền ghi rồi đồng bộ lại.': 'Could not back up the original image. Check free space and write permissions, then sync again.',
  'Chỉ tìm được trong một phần văn bản.': 'Only part of the text could be searched.',
  'Máy này chỉ chia sẻ các trang đã đồng bộ trong phòng. Để chia sẻ thêm, hãy đóng rồi tự tạo phòng.': 'Only pages synced in this room are shared. To share more, close the room and create one yourself.',
  // tệp đính kèm, trình xem PDF (pdf.js, pdfview.js)
  'Tệp PDF': 'PDF file', 'hoặc tệp khác': 'or any other file', 'Tệp': 'File',
  '{n} giây': '{n} s', '{n} phút': '{n} min', '{n} giờ': '{n} h',
  'Chưa đính kèm được': 'Not attached', 'Tệp trống, không có gì để đính kèm.': 'The file is empty, there is nothing to attach.', 'Tệp nặng {size}, quá mức 64 MB.': 'The file is {size}, over the 64 MB limit.',
  'Đính kèm tệp {size}?': 'Attach a {size} file?', 'Đính kèm': 'Attach', 'Chưa đo được tốc độ Bluetooth nên chưa biết gửi cho một máy mất bao lâu.': 'Bluetooth speed has not been measured yet, so the time to send it to one computer is unknown.',
  'Gửi cho một máy khác mất khoảng {time}.': 'Sending it to one computer takes about {time}.', 'Máy khác chỉ tải khi có người bấm.': 'Other computers only download it when someone asks.', 'Đang đọc {name}...': 'Reading {name}...',
  'Không đọc được tệp. Nếu tệp nằm trên USB, kiểm tra USB còn cắm.': 'The file could not be read. If it is on a USB drive, check that the drive is still plugged in.', 'Tệp PDF này hỏng hoặc không đúng dạng nên không đọc được.': 'This PDF is damaged or not a real PDF, so it cannot be read.', 'PDF này khoá bằng mật khẩu nên không mở được. Bỏ mật khẩu rồi đính kèm lại.': 'This PDF is locked with a password and cannot be opened. Remove the password, then attach it again.',
  'Tiến độ tải': 'Download progress', 'Chưa đo được tốc độ nên chưa biết tải mất bao lâu.': 'Speed has not been measured yet, so the download time is unknown.', 'Tải mất khoảng {time}.': 'Downloading takes about {time}.',
  'Lấy từ USB': 'Get from USB', 'Mở': 'Open', 'Lưu ra máy': 'Save to computer',
  'Đã tải {have} trong {size}.': 'Downloaded {have} of {size}.', 'Đang đo tốc độ...': 'Measuring speed...', 'Còn khoảng {time}.': 'About {time} left.',
  'Dừng': 'Stop', 'Chưa dừng được': 'Could not pause the download', 'Đang chờ một máy có tệp này gửi sang.': 'Waiting for a computer that has this file.', 'Tạm dừng ở {have} trong {size}.': 'Paused at {have} of {size}.',
  'Tiếp tục': 'Resume', 'Chưa có trên máy này.': 'Not on this computer yet.', 'Tải': 'Download',
  'Thẻ tệp này bị hỏng.': 'This file card is damaged.', 'Chưa tải được': 'Not downloaded', 'Chưa mở được': 'Not opened',
  'Không phải cùng một tệp': 'Not the same file', '"{name}" có nội dung khác với tệp trong bài nên không dùng thay được. Tên giống nhau chưa chắc là cùng bản.': '"{name}" has different content from the file in this page, so it cannot be used instead. The same name does not mean the same version.', 'Chưa lấy được tệp': 'Could not get the file',
  'Trang': 'Page', 'Số trang': 'Page number',
  'Thu nhỏ (Ctrl -)': 'Zoom out (Ctrl -)', 'Phóng to (Ctrl +)': 'Zoom in (Ctrl +)', 'Mức phóng': 'Zoom level',
  'Vừa bề ngang': 'Fit width', 'Vừa bề ngang (Ctrl 0)': 'Fit width (Ctrl 0)', 'Tìm trong tệp (Ctrl+F)': 'Find in file (Ctrl+F)',
  'Tìm trong tệp, gõ không dấu cũng được': 'Find in file', 'Kết quả trước': 'Previous result', 'Kết quả sau': 'Next result',
  'Đóng tìm kiếm': 'Close search', 'Đang mở tệp...': 'Opening file...', 'Không vẽ được trang này.': 'This page could not be drawn.',
  '{n} trên {all}': '{n} of {all}', 'Không thấy': 'Not found', 'Tệp này không có chữ để tìm, có lẽ là bản quét.': 'This file has no text to search. It is probably a scan.'
}

const read = (k) => { try { return localStorage.getItem(k) } catch { return null } }
const write = (k, v) => { try { localStorage.setItem(k, v) } catch {} }

export const prefs = {
  board: (() => {
    try {
      const v = JSON.parse(read('studydocs-board'))
      if (v && typeof v === 'object' && !Array.isArray(v)) return v
    } catch (e) { console.warn(e) }
    return {}
  })(),
  saveBoard () { write('studydocs-board', JSON.stringify(this.board)) },
  lang: read('studydocs-lang') === 'en' ? 'en' : 'vi',
  theme: read('studydocs-theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'),
  setLang (l) { this.lang = l; write('studydocs-lang', l); apply() },
  // Con trỏ của người khác: công tắc chung + danh sách tên đang ẩn. Chỉ ẩn trên máy mình.
  carets: (() => { try { const c = JSON.parse(read('studydocs-carets')); return { on: c.on !== false, off: Array.isArray(c.off) ? c.off.map(String) : [] } } catch { return { on: true, off: [] } } })(),
  showCarets (on) { this.carets.on = on; this.saveCarets() },
  showCaret (name, on) { this.carets.off = this.carets.off.filter((n) => n !== name); if (!on) this.carets.off.push(name); this.saveCarets() },
  saveCarets () { write('studydocs-carets', JSON.stringify(this.carets)); applyCarets() },
  // viên trạng thái Bluetooth trên thanh trên, bật/tắt ở trang Phòng học
  status: read('studydocs-status') !== 'off',
  avatars: read('studydocs-avatars') !== 'off',
  showOnPage (key, on) { this[key] = on; write('studydocs-' + key, on ? 'on' : 'off'); apply() },
  relay: read('studydocs-relay') !== 'off',
  children: Math.max(1, Math.min(23, parseInt(read('studydocs-children'), 10) || 3)),
  setRelay (on, n) {
    this.relay = on
    this.children = n
    write('studydocs-relay', on ? 'on' : 'off')
    write('studydocs-children', String(n))
  },
  pill: read('studydocs-pill') === 'on',
  showPill (on) { this.pill = on; write('studydocs-pill', on ? 'on' : 'off') },
  // thanh bên thu gọn khi soạn thảo
  folded: read('studydocs-side') === 'off',
  foldSide (on) { this.folded = on; write('studydocs-side', on ? 'off' : 'on') },
  // hiệu ứng chuyển động
  motion: read('studydocs-motion') !== 'off',
  setMotion (on) { this.motion = on; write('studydocs-motion', on ? 'on' : 'off') },
  toggleTheme () { this.theme = this.theme === 'dark' ? 'light' : 'dark'; write('studydocs-theme', this.theme); apply() },
  get locale () { return this.lang === 'en' ? 'en-GB' : 'vi-VN' }
}
function apply () {
  document.documentElement.dataset.status = prefs.status ? 'on' : 'off'
  document.documentElement.dataset.avatars = prefs.avatars ? 'on' : 'off'
  document.documentElement.lang = prefs.lang
  document.documentElement.dataset.theme = prefs.theme
}
apply()
const caretCss = document.head.appendChild(document.createElement('style'))
function applyCarets () {
  const { on, off } = prefs.carets
  caretCss.textContent = (on ? off.map((n) => `[data-user="${CSS.escape(n)}"]`) : ['']).map((s) =>
    `.collaboration-carets__caret${s}{display:none}.collaboration-carets__selection${s}{background-color:transparent!important}`).join('\n')
}
applyCarets()

export function t (s, args) {
  let out = s
  if (prefs.lang === 'en') {
    const i = s.indexOf(': ')
    out = EN[s] ?? (i > 0 && EN[s.slice(0, i)] ? EN[s.slice(0, i)] + s.slice(i) : s)
  }
  if (/Mac/.test(globalThis.navigator?.platform)) out = out.replace('Ctrl+Y', 'Cmd+Shift+Z').replace(/\bCtrl\b/g, 'Cmd')
  return args ? out.replace(/\{(\w+)\}/g, (_, k) => args[k]) : out
}

// Hai lựa chọn của người dùng, nhớ trong trình duyệt: ngôn ngữ (vi | en) và giao diện sáng / tối.
// Tiếng Việt là bản gốc viết ngay trong mã; từ điển này dịch sang tiếng Anh. test/i18n.mjs kiểm tra đủ câu.
const EN = {
  // chung
  'Xong': 'Done', 'Huỷ': 'Cancel', 'Xoá': 'Delete', 'Chưa đặt tên': 'Untitled', 'Không tên': 'No name',
  'Tên của bạn': 'Your name', 'Mọi người thấy tên này cạnh con trỏ của bạn.': 'Others see this name next to your cursor.',
  'Họ và tên': 'Full name', 'Lưu tên': 'Save name',
  'Chế độ tối': 'Dark mode', 'Chế độ sáng': 'Light mode',
  // phòng
  'App StudyDocs đã tắt. Mở lại app để ghi tiếp.': 'The StudyDocs app has closed. Open it again to keep writing.',
  'Đang bật Bluetooth...': 'Turning on Bluetooth...', 'Không phát được Bluetooth.': 'Bluetooth could not broadcast.',
  '{n} máy đang trong phòng': 'Computers in the room: {n}', 'Phòng đã mở, chờ máy khác vào': 'Room is open, waiting for others',
  'Đã vào phòng của {name}': 'In the room of {name}', 'chủ phòng': 'the host',
  'Mất Bluetooth với chủ phòng. Vẫn ghi được, app đang tự nối lại.': 'Lost Bluetooth to the host. You can keep writing while the app reconnects.',
  'Chưa vào phòng nào': 'Not in a room',
  'Đang gửi ảnh {n}%': 'Sending image {n}%', 'Đang nhận ảnh {n}%': 'Receiving image {n}%',
  'Nhãn vở': 'Notebook label', 'Phòng': 'Room', 'Ghi tên bạn vào đây': 'Write your name here',
  'Tạo phòng': 'Create room', 'Vào phòng': 'Join room', 'Đóng phòng': 'Close room', 'Rời phòng': 'Leave room',
  'Đang mở...': 'Opening...', 'Đang vào...': 'Joining...', 'Đang đóng...': 'Closing...', 'Đang tìm...': 'Searching...',
  'Chọn máy của chủ phòng:': 'Choose the host computer:', 'Máy không tên': 'Unnamed computer',
  'Không thấy phòng nào ở gần. Nhờ chủ phòng bấm "Tạo phòng", lại gần nhau hơn rồi bấm "Vào phòng" lần nữa.': 'No room found nearby. Ask the host to press "Create room", move closer, then press "Join room" again.',
  'Trình duyệt này không dùng được Bluetooth. Mở file bằng Chrome hoặc Edge.': 'This browser cannot use Bluetooth. Open the file in Chrome or Edge.',
  'Chưa làm được': 'That did not work', 'Ứng dụng không trả lời': 'The app did not respond',
  // danh sách
  'Tài liệu': 'Documents', 'Tài liệu mới': 'New document', '{n} người đang mở': 'Open by {n}', 'Chỉ có trên máy này': 'Only on this computer',
  'Chưa có tài liệu nào. Bấm "Tài liệu mới" để bắt đầu ghi.': 'No documents yet. Press "New document" to start writing.',
  'Xoá "{title}"?': 'Delete "{title}"?',
  'Tài liệu biến mất khỏi danh sách. File cũ vẫn nằm trong thư mục dữ liệu, đuôi .deleted.': 'The document leaves the list. The old file stays in the data folder, ending in .deleted.',
  'Chưa xoá được': 'Not deleted', 'Thử lại sau.': 'Try again later.',
  // ảnh
  'Không đọc được ảnh này. Thử ảnh PNG hoặc JPG.': 'This image cannot be read. Try a PNG or JPG.', 'Chưa chèn được ảnh': 'Image not inserted',
  // soạn thảo
  'Về danh sách tài liệu': 'Back to documents', 'Tên tài liệu': 'Document name', 'Tuỳ chọn tài liệu': 'Document options', 'Định dạng': 'Formatting', 'Mục lục': 'Outline',
  'Nội dung tài liệu': 'Document text', 'Ghi ở đây. Dán ảnh bằng Ctrl + V.': 'Write here. Paste images with Ctrl + V.',
  'Đã lưu trên máy này': 'Saved on this computer', 'Đã lưu, đang ghi chung': 'Saved, writing together',
  '{name} (bạn). Bấm để đổi tên': '{name} (you). Click to rename',
  'Hoàn tác (Ctrl+Z)': 'Undo (Ctrl+Z)', 'Làm lại (Ctrl+Y)': 'Redo (Ctrl+Y)', 'Kiểu đoạn': 'Paragraph style', 'Chữ thường': 'Normal text',
  'Tiêu đề 1': 'Heading 1', 'Tiêu đề 2': 'Heading 2', 'Tiêu đề 3': 'Heading 3', 'Tiêu đề 4': 'Heading 4',
  'Cỡ chữ': 'Font size', 'Cỡ chữ, gõ số rồi Enter': 'Font size: type a number, then Enter',
  'Đậm (Ctrl+B)': 'Bold (Ctrl+B)', 'Nghiêng (Ctrl+I)': 'Italic (Ctrl+I)', 'Gạch chân (Ctrl+U)': 'Underline (Ctrl+U)', 'Màu chữ': 'Text colour', 'Tô sáng': 'Highlight',
  'Danh sách chấm': 'Bulleted list', 'Danh sách số': 'Numbered list', 'Việc cần làm': 'Checklist', 'Căn lề': 'Align',
  'Chèn ảnh (hoặc Ctrl+V)': 'Insert image (or Ctrl+V)', 'Bảng': 'Table', 'Liên kết (Ctrl+K)': 'Link (Ctrl+K)', 'Định dạng khác': 'More formatting',
  'Liên kết': 'Link', 'Địa chỉ (để trống để bỏ liên kết)': 'Address (leave empty to remove the link)', 'Lưu liên kết': 'Save link',
  'Căn trái': 'Align left', 'Căn giữa': 'Centre', 'Căn phải': 'Align right', 'Căn đều hai bên': 'Justify',
  'Gạch ngang chữ': 'Strikethrough', 'Chỉ số trên (x²)': 'Superscript (x²)', 'Chỉ số dưới (H₂O)': 'Subscript (H₂O)', 'Trích dẫn': 'Quote', 'Khối code': 'Code block',
  'Đường kẻ ngang': 'Horizontal line', 'Thụt vào (trong danh sách)': 'Indent (in a list)', 'Thụt ra (trong danh sách)': 'Outdent (in a list)',
  'Đổi phông chữ': 'Change font', 'Phông mặc định': 'Default font', 'Chèn ngày giờ': 'Insert date and time', 'Xoá định dạng': 'Clear formatting',
  'Không màu / mặc định': 'No colour / default', 'Chèn bảng': 'Insert table',
  'Chèn hàng phía trên': 'Insert row above', 'Chèn hàng phía dưới': 'Insert row below', 'Chèn cột bên trái': 'Insert column left', 'Chèn cột bên phải': 'Insert column right',
  'Xoá hàng': 'Delete row', 'Xoá cột': 'Delete column', 'Gộp / tách ô': 'Merge / split cells', 'Bật/tắt hàng tiêu đề': 'Toggle header row', 'Xoá bảng': 'Delete table',
  'In hoặc lưu thành PDF': 'Print or save as PDF', 'Tải về file HTML': 'Download as HTML', 'Tải về file chữ (.txt)': 'Download as text (.txt)', 'Đổi tên của tôi': 'Change my name',
  'Con trỏ của người khác': "Other people's cursors", 'Hiện con trỏ': 'Show cursors', 'Chưa có ai khác mở tài liệu này.': 'Nobody else has this document open.',
  'Đã tải về': 'Downloaded', 'File nằm trong thư mục Downloads (Tải về) của máy.': 'The file is in your Downloads folder.',
  '(trống)': '(empty)', '{n} từ': 'Words: {n}',
  // câu báo lỗi do app Rust gửi lên (phần sau dấu ": " là chi tiết kỹ thuật, giữ nguyên)
  'Bluetooth đang tắt. Bật Bluetooth trong cài đặt máy, app sẽ tự thử lại.': 'Bluetooth is off. Turn it on in your system settings and the app will retry.',
  'Không phát được Bluetooth': 'Bluetooth could not broadcast',
  'Card Bluetooth của máy này không chịu phát phòng. Thử tắt rồi bật lại Bluetooth, hoặc để máy khác làm chủ phòng.': 'This Bluetooth adapter will not broadcast a room. Turn Bluetooth off and on, or let another computer host.',
  'Bluetooth ngừng hoạt động': 'Bluetooth stopped working', 'Bluetooth phát lỗi liên tục, đang mở lại phòng.': 'Bluetooth keeps failing, reopening the room.',
  'Không mở được Bluetooth': 'Could not open Bluetooth', 'Máy này không có Bluetooth, hoặc Bluetooth đang tắt.': 'This computer has no Bluetooth, or it is off.',
  'Không quét được Bluetooth': 'Could not scan for Bluetooth', 'Không còn thấy phòng này. Bấm "Vào phòng" để tìm lại.': 'That room is gone. Press "Join room" to search again.',
  'Không nối được với chủ phòng': 'Could not connect to the host', 'Chủ phòng không trả lời. Lại gần hơn rồi thử lại.': 'The host did not respond. Move closer and try again.',
  'Không nối được bus': 'Could not connect to the test bus', 'Đã huỷ': 'Cancelled', 'Chủ phòng không trả lời. Thử lại sau.': 'The host did not respond. Try again later.',
  'Không xoá được': 'Could not delete', 'Không xoá được file': 'Could not delete the file', 'Mã tài liệu không hợp lệ': 'Invalid document code', 'Đang có người mở tài liệu này': 'Someone has this document open',
  'Mất Bluetooth': 'Bluetooth lost', 'Chủ phòng đã ngắt kết nối': 'The host disconnected', 'Chủ phòng không nhận dữ liệu': 'The host is not accepting data', 'Không còn tín hiệu từ chủ phòng': 'No signal from the host',
  'mất kết nối': 'connection lost', 'máy chủ không trả lời': 'the host did not respond', 'chưa kết nối': 'not connected', 'không mở được bus': 'could not open the test bus'
}

const read = (k) => { try { return localStorage.getItem(k) } catch { return null } }
const write = (k, v) => { try { localStorage.setItem(k, v) } catch {} }

export const prefs = {
  lang: read('studydocs-lang') === 'en' ? 'en' : 'vi',
  theme: read('studydocs-theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'),
  setLang (l) { this.lang = l; write('studydocs-lang', l); apply() },
  // Con trỏ của người khác: công tắc chung + danh sách tên đang ẩn. Chỉ ẩn trên máy mình.
  carets: (() => { try { const c = JSON.parse(read('studydocs-carets')); return { on: c.on !== false, off: Array.isArray(c.off) ? c.off.map(String) : [] } } catch { return { on: true, off: [] } } })(),
  showCarets (on) { this.carets.on = on; this.saveCarets() },
  showCaret (name, on) { this.carets.off = this.carets.off.filter((n) => n !== name); if (!on) this.carets.off.push(name); this.saveCarets() },
  saveCarets () { write('studydocs-carets', JSON.stringify(this.carets)); applyCarets() },
  toggleTheme () { this.theme = this.theme === 'dark' ? 'light' : 'dark'; write('studydocs-theme', this.theme); apply() },
  get locale () { return this.lang === 'en' ? 'en-GB' : 'vi-VN' }
}
function apply () {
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
  return args ? out.replace(/\{(\w+)\}/g, (_, k) => args[k]) : out
}

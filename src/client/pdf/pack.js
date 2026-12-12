// Gói riêng để đọc PDF (pdf.js), chỉ nạp khi cần. Đóng gói bởi build.mjs, nạp bởi pdfview.js.
// Không gói: bộ chạy JavaScript trong PDF, lớp liên kết và biểu mẫu, bảng mã chữ Hán/Nhật/Hàn (cmaps), WebAssembly.
import { getDocument, PDFWorker, TextLayer } from 'pdfjs-dist/legacy/build/pdf.mjs'
globalThis.StudyPdf = { getDocument, PDFWorker, TextLayer }

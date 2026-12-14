// Biểu tượng nét từ Lucide (giấy phép ISC), đóng gói sẵn trong file
import {
  Undo2, Redo2, Bold, Italic, Underline, Baseline, Highlighter, List, ListOrdered, ListChecks, AlignLeft, Image, Table, Link, Sigma,
  EllipsisVertical, Search, Pin, Tag, MousePointer2, Trash2, Plus, House, LibraryBig, Users, Settings, PanelLeft, PanelLeftOpen, ArrowLeft, FileText, Layers, Lock, PenLine, Presentation,
  Minus, MoveHorizontal, Download, ChevronUp, ChevronDown, X, Paperclip, MessageSquareText, Send
} from 'lucide'

const P = {
  chat: MessageSquareText,
  undo: Undo2, redo: Redo2, bold: Bold, italic: Italic, underline: Underline, color: Baseline, highlight: Highlighter, bullet: List, numbered: ListOrdered,
  checklist: ListChecks, alignLeft: AlignLeft, image: Image, table: Table, link: Link, formula: Sigma, more: EllipsisVertical, search: Search, pin: Pin, label: Tag,
  cursor: MousePointer2, trash: Trash2, plus: Plus, home: House, library: LibraryBig, people: Users, settings: Settings, side: PanelLeft, expand: PanelLeftOpen, back: ArrowLeft, doc: FileText, review: Layers, lock: Lock, pen: PenLine, board: Presentation,
  minus: Minus, fit: MoveHorizontal, download: Download, up: ChevronUp, down: ChevronDown, close: X, clip: Paperclip, send: Send
}
export const icon = (name, size = 20) =>
  `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name].map(([tag, a]) => `<${tag} ${Object.entries(a).map(([k, v]) => `${k}="${v}"`).join(' ')}/>`).join('')}</svg>`

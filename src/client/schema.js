// Các loại khối và định dạng mà một trang có thể chứa; dùng chung cho trình soạn thảo và màn Ôn tập.
// LƯU Ý: app thiếu một loại khối sẽ xoá khối đó khi mở trang. Thêm loại mới thì phải đổi mã dịch vụ Bluetooth
// (SERVICE trong core/src/ble.rs và SERVICE_UUID trong net.js) để bản cũ không vào chung phòng.
import StarterKit from '@tiptap/starter-kit'
import { TextStyle, Color, FontFamily, FontSize, BackgroundColor } from '@tiptap/extension-text-style'
import TextAlign from '@tiptap/extension-text-align'
import Highlight from '@tiptap/extension-highlight'
import { TableKit } from '@tiptap/extension-table'
import { TaskList, TaskItem } from '@tiptap/extension-list'
import Subscript from '@tiptap/extension-subscript'
import Superscript from '@tiptap/extension-superscript'
import { getSchema } from '@tiptap/core'
import { DOMSerializer, Node as PMNode } from '@tiptap/pm/model'
import { yXmlFragmentToProsemirrorJSON } from '@tiptap/y-tiptap'
import { mathExtensions, drawMath } from './math.js'
import { studyBlocks } from './blocks.js'
import { TemplateHints } from './templates.js'
import { Board } from './board.js'
import { Picture } from './images.js'
import { File } from './pdf.js'

export const contentExtensions = (getEditor = () => null) => [
  StarterKit.configure({ undoRedo: false, codeBlock: false, link: { openOnClick: false, autolink: true } }), // undo/redo do Collaboration lo
  TextStyle, Color, FontFamily, FontSize, BackgroundColor,
  Highlight.configure({ multicolor: true }),
  TextAlign.configure({ types: ['heading', 'paragraph'] }),
  TemplateHints,
  Picture.configure({ allowBase64: true, resize: { enabled: true, directions: ['bottom-right', 'bottom-left', 'top-right', 'top-left'], minWidth: 60, minHeight: 40, alwaysPreserveAspectRatio: true } }),
  TableKit.configure({ table: { resizable: true } }),
  TaskList, TaskItem.configure({ nested: true }),
  Subscript, Superscript,
  ...mathExtensions(getEditor),
  ...studyBlocks(),
  Board,
  File
]

// ---------- Đọc một trang mà không cần mở trình soạn thảo ----------
let schema = null
export const pageSchema = () => (schema ||= getSchema(contentExtensions()))
/// Nội dung của một Y.Doc thành cây ProseMirror
export const contentOf = (ydoc) => PMNode.fromJSON(pageSchema(), yXmlFragmentToProsemirrorJSON(ydoc.getXmlFragment('content')))
/// HTML để hiện (không sửa được) của một khối, hoặc của phần ruột nếu inside = true
export function htmlOf (node, inside = false) {
  const box = document.createElement('div'); const ser = DOMSerializer.fromSchema(pageSchema())
  box.append(inside ? ser.serializeFragment(node.content) : ser.serializeNode(node)); drawMath(box)
  return box.innerHTML
}

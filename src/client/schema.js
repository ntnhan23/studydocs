// Các loại khối và định dạng mà một trang có thể chứa; dùng chung cho trình soạn thảo và màn Ôn tập.
// LƯU Ý: app thiếu một loại khối sẽ xoá khối đó khi mở trang. Thêm loại mới thì phải đổi mã dịch vụ Bluetooth
// (SERVICE trong core/src/ble.rs và SERVICE_UUID trong net.js) để bản cũ không vào chung phòng.
import StarterKit from '@tiptap/starter-kit'
import Image from '@tiptap/extension-image'
import { TextStyle, Color, FontFamily, FontSize, BackgroundColor } from '@tiptap/extension-text-style'
import TextAlign from '@tiptap/extension-text-align'
import Highlight from '@tiptap/extension-highlight'
import { TableKit } from '@tiptap/extension-table'
import { TaskList, TaskItem } from '@tiptap/extension-list'
import Subscript from '@tiptap/extension-subscript'
import Superscript from '@tiptap/extension-superscript'
import { mathExtensions } from './math.js'
import { studyBlocks } from './blocks.js'

export const contentExtensions = (getEditor = () => null) => [
  StarterKit.configure({ undoRedo: false, codeBlock: false, link: { openOnClick: false, autolink: true } }), // undo/redo do Collaboration lo
  TextStyle, Color, FontFamily, FontSize, BackgroundColor,
  Highlight.configure({ multicolor: true }),
  TextAlign.configure({ types: ['heading', 'paragraph'] }),
  Image.configure({ allowBase64: true, resize: { enabled: true, directions: ['bottom-right', 'bottom-left', 'top-right', 'top-left'], minWidth: 60, minHeight: 40, alwaysPreserveAspectRatio: true } }),
  TableKit.configure({ table: { resizable: true } }),
  TaskList, TaskItem.configure({ nested: true }),
  Subscript, Superscript,
  ...mathExtensions(getEditor),
  ...studyBlocks()
]

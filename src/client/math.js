// Công thức LaTeX (KaTeX đóng gói sẵn, không cần mạng).
// $...$ thành công thức trong dòng, $$...$$ nằm riêng một dòng thành khối. Bấm vào công thức để sửa.
import { InputRule, PasteRule, nodePasteRule } from '@tiptap/core'
import { TextSelection } from '@tiptap/pm/state'
import { InlineMath, BlockMath } from '@tiptap/extension-mathematics'
import katex from 'katex'
import { t } from './prefs.js'

// maxSize/maxExpand: công thức do máy khác gửi không được làm treo hay phủ kín trang
const KATEX = { throwOnError: false, trust: false, maxSize: 40, maxExpand: 500, strict: 'ignore' }
// Sau $ mở và trước $ đóng không được là dấu cách, để "giá $5 hay $6" không bị hiểu nhầm
const INLINE = /\$([^\s$](?:[^$\n]*[^\s$])?)\$$/
const BLOCK = /^\s*\$\$([^$]+)\$\$$/
const PASTED = /\$([^\s$](?:[^$\n]*?[^\s$])?)\$(?!\$)/g
const escaped = (text, i) => /[$\\]/.test(text[i - 1] || '')

const Inline = InlineMath.extend({
  addInputRules () {
    return [new InputRule({
      find: (text) => {
        const m = INLINE.exec(text)
        return m && !escaped(text, m.index) ? { index: m.index, text: m[0], data: { latex: m[1] } } : null
      },
      handler: ({ state, range, match }) => { state.tr.replaceWith(range.from, range.to, this.type.create({ latex: match.data.latex })) }
    })]
  },
  addPasteRules () {
    return [nodePasteRule({
      type: this.type,
      find: (text) => [...text.matchAll(PASTED)].filter((m) => !escaped(text, m.index)).map((m) => ({ index: m.index, text: m[0], data: { latex: m[1] } })),
      getAttributes: (m) => ({ latex: m.data.latex })
    })]
  }
})
const Block = BlockMath.extend({
  addInputRules () {
    return [new InputRule({
      find: BLOCK,
      handler: ({ state, range, match }) => {
        const $from = state.doc.resolve(range.from); const latex = match[1].trim()
        if (!latex || $from.parent.type.name !== 'paragraph' || range.from !== $from.start() || range.to !== $from.end()) return null
        const at = $from.before(); const { tr } = state
        tr.replaceWith(at, $from.after(), [this.type.create({ latex }), state.schema.nodes.paragraph.create()])
        tr.setSelection(TextSelection.create(tr.doc, at + 2)) // gõ tiếp ở dòng dưới công thức
      }
    })]
  },
  addPasteRules () {
    return [new PasteRule({
      find: /\$\$([^$\n]+)\$\$/g,
      handler: ({ chain, range, match }) => { chain().deleteRange(range).insertContentAt(range.from, { type: this.name, attrs: { latex: match[1].trim() } }).run() }
    })]
  }
})

// Hộp soạn công thức, xem trước ngay khi gõ. Trả về { latex, block } hoặc null nếu huỷ.
function ask (latex, block, isNew) {
  return new Promise((resolve) => {
    const d = document.createElement('dialog'); d.className = 'math-dialog'
    d.innerHTML = `<form method="dialog"><h2>${t('Công thức')}</h2>
      <label>LaTeX<textarea rows="3" spellcheck="false" autocomplete="off" placeholder="\\frac{-b \\pm \\sqrt{\\Delta}}{2a}"></textarea></label>
      <div class="math-preview" aria-live="polite"></div>
      ${isNew ? `<label class="check"><input type="checkbox"${block ? ' checked' : ''}> ${t('Đặt riêng một dòng')}</label>` : ''}
      <div class="dialog-actions"><button type="button" class="btn" data-cancel>${t('Huỷ')}</button><button class="btn primary" value="ok">${isNew ? t('Chèn công thức') : t('Lưu công thức')}</button></div></form>`
    document.body.append(d)
    const ta = d.querySelector('textarea'); const box = d.querySelector('input'); let result = null
    const draw = () => katex.render(ta.value || '\\phantom{x}', d.querySelector('.math-preview'), { ...KATEX, displayMode: box ? box.checked : block })
    ta.value = latex; ta.oninput = draw; if (box) box.onchange = draw
    ta.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); d.querySelector('form').requestSubmit() } }
    d.querySelector('form').onsubmit = () => { result = { latex: ta.value.trim(), block: box ? box.checked : block } }
    d.querySelector('[data-cancel]').onclick = () => d.close()
    d.onclose = () => { setTimeout(() => d.remove(), 160); resolve(result) }
    draw(); d.showModal(); ta.select()
  })
}

export function mathExtensions (getEditor) {
  const edit = async (node, pos) => {
    const editor = getEditor(); let gone = false
    if (!editor.isEditable) return
    // trong lúc sửa, người khác vẫn gõ: dời vị trí theo họ
    const follow = ({ transaction }) => { const r = transaction.mapping.mapResult(pos); pos = r.pos; gone ||= r.deletedAfter }
    editor.on('transaction', follow)
    const r = await ask(node.attrs.latex, node.type.name === 'blockMath', false)
    editor.off('transaction', follow)
    if (!r || editor.isDestroyed) return
    const now = editor.state.doc.nodeAt(pos)
    if (now?.type.name !== node.type.name || (gone && now.attrs.latex !== node.attrs.latex)) return // đã bị xoá
    const { tr } = editor.state
    editor.view.dispatch(r.latex ? tr.setNodeMarkup(pos, null, { ...now.attrs, latex: r.latex }) : tr.delete(pos, pos + now.nodeSize))
    editor.commands.focus()
  }
  return [
    Inline.configure({ katexOptions: KATEX, onClick: edit }),
    Block.configure({ katexOptions: { ...KATEX, displayMode: true }, onClick: edit })
  ]
}
export async function insertMath (editor) {
  const { from, to, empty } = editor.state.selection
  const r = await ask(empty ? '' : editor.state.doc.textBetween(from, to, ' '), false, true)
  if (!r?.latex || editor.isDestroyed) return
  editor.chain().focus().insertContent({ type: r.block ? 'blockMath' : 'inlineMath', attrs: { latex: r.latex } }).run()
}
export function drawMath (root, output = 'htmlAndMathml') {
  root.querySelectorAll('[data-latex]').forEach((el) => { el.innerHTML = katex.renderToString(el.dataset.latex, { ...KATEX, displayMode: el.dataset.type === 'block-math', output }) })
}
// Xuất ra ngoài: HTML dùng MathML (trình duyệt nào cũng đọc được), file chữ thì giữ nguyên LaTeX
export function mathToHTML (html) {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  drawMath(doc, 'mathml')
  return doc.body.innerHTML
}
export const mathText = { inlineMath: ({ node }) => `$${node.attrs.latex}$`, blockMath: ({ node }) => `$$${node.attrs.latex}$$` }

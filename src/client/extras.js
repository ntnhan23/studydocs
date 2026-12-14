// Các khối thêm: thu gọn, mục lục, trắc nghiệm, hai cột, ngắt trang.
// App thiếu một loại khối sẽ xoá khối đó khi đồng bộ, nên các khối này vẫn là callout
// mà bản 0.3 cũ đọc được (ở đó chúng hiện thành khối Lưu ý). Chỉ thuộc tính kind nói đây là khối gì.
import { Extension } from '@tiptap/core'
import { Plugin, NodeSelection, TextSelection } from '@tiptap/pm/state'
import { t } from './prefs.js'
import { icon } from './icons.js'

const QUIZ = /^quiz(?:-([0-5]))?$/ // số đi kèm là vị trí đáp án đúng
export const EXTRA = { fold: () => t('Thu gọn'), toc: () => t('Mục lục'), break: () => t('Ngắt trang'), cols: () => t('Hai cột'), col: () => t('Cột'), quiz: () => t('Trắc nghiệm') }
/// Loại khối thêm ứng với một kind; kind thường (Định nghĩa, bình chọn…) thì không có
export const extraOf = (kind) => typeof kind !== 'string' ? undefined : QUIZ.test(kind) ? 'quiz' : Object.hasOwn(EXTRA, kind) ? kind : undefined
/// Nhãn in ở góc khối; khối thu gọn và cột không cần nhãn
export const extraLabel = (kind) => { const w = extraOf(kind); return w === 'toc' || w === 'break' || w === 'quiz' ? EXTRA[w]() : '' }
const ATOMS = ['toc', 'break'] // không gõ chữ vào trong được
const LETTERS = 'ABCDEF'

const shell = (what) => { const dom = document.createElement('div'); dom.dataset.type = 'callout'; dom.dataset.kind = what; dom.className = 'live'; const l = extraLabel(what); if (l) dom.dataset.label = l; return dom }
const same = (n, what) => n.type.name === 'callout' && extraOf(n.attrs.kind) === what
const el = (tag, cls, text) => { const x = document.createElement(tag); if (cls) x.className = cls; if (text != null) x.textContent = text; if (tag === 'button') x.type = 'button'; return x }

function breakView () {
  const dom = shell('break'); dom.contentEditable = 'false'
  return { dom, update: (n) => same(n, 'break'), ignoreMutation: () => true }
}

function tocView (editor) {
  const dom = shell('toc'); dom.contentEditable = 'false'
  const list = el('div', 'toc-list'); dom.append(list)
  const heads = () => { const out = []; editor.state.doc.descendants((n, pos) => { if (n.type.name === 'heading' && n.textContent.trim()) out.push({ pos, level: n.attrs.level, text: n.textContent.trim() }); return !n.isTextblock }); return out }
  let was = null; let timer = 0
  const draw = () => {
    const hs = heads(); const sig = JSON.stringify(hs.map((h) => [h.level, h.text]))
    if (sig === was) return
    was = sig
    list.replaceChildren(...(hs.length
      ? hs.map((h, i) => { const b = el('button', 'toc-item l' + h.level, h.text); b.dataset.i = i; return b })
      : [el('p', 'toc-empty', t('Chưa có tiêu đề nào. Đặt Tiêu đề 1, 2, 3 trong trang thì mục lục tự hiện.'))]))
  }
  list.onclick = (e) => {
    const b = e.target.closest('button'); const h = b && heads()[+b.dataset.i]
    if (!h) return
    editor.commands.setTextSelection(h.pos + 1)
    editor.view.nodeDOM(h.pos)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
  const later = () => { clearTimeout(timer); timer = setTimeout(draw, 250) }
  editor.on('update', later); draw()
  return { dom, update: (n) => same(n, 'toc'), stopEvent: (e) => !!e.target.closest?.('button'), ignoreMutation: () => true, destroy: () => { clearTimeout(timer); editor.off('update', later) } }
}

function foldView (editor, node, getPos) {
  const dom = shell('fold'); let open = false
  const btn = el('button', 'fold-toggle'); btn.contentEditable = 'false'; btn.innerHTML = icon('down', 18)
  const inner = el('div', 'fold-in'); inner.style.setProperty('--hint', JSON.stringify(t('Tiêu đề. Bấm mũi tên để mở phần bên trong.')))
  dom.append(btn, inner)
  const set = (v) => { open = v; dom.classList.toggle('open', v); btn.setAttribute('aria-expanded', String(v)); btn.title = v ? t('Thu gọn lại') : t('Mở ra'); btn.setAttribute('aria-label', btn.title) }
  const inBody = (pos, at) => at > pos + 1 + node.firstChild.nodeSize && at < pos + node.nodeSize
  btn.onmousedown = (e) => e.preventDefault() // giữ con trỏ trong trang
  btn.onclick = () => {
    const pos = getPos()
    // đang đứng trong phần sắp bị giấu thì đưa con trỏ về dòng tiêu đề
    if (open && pos != null && inBody(pos, editor.state.selection.from)) editor.view.dispatch(editor.state.tr.setSelection(TextSelection.near(editor.state.doc.resolve(pos + 1), 1)))
    set(!open)
  }
  // con trỏ (hoặc kết quả tìm kiếm) đi vào phần đang giấu thì tự mở
  const onSel = () => { if (open) return; const pos = getPos(); if (pos == null) return; const { from, to } = editor.state.selection; if (inBody(pos, from) || inBody(pos, to)) set(true) }
  editor.on('selectionUpdate', onSel); set(false)
  return {
    dom, contentDOM: inner,
    update: (n) => { if (!same(n, 'fold')) return false; node = n; return true },
    stopEvent: (e) => btn.contains(e.target),
    ignoreMutation: (m) => m.type !== 'selection' && !inner.contains(m.target),
    destroy: () => editor.off('selectionUpdate', onSel)
  }
}

function quizView (editor, node, getPos) {
  const dom = shell('quiz'); let picked = null; let setting = false; let mode = 'none'
  const inner = el('div', 'quiz-in'); inner.style.setProperty('--hint', JSON.stringify(t('Câu hỏi')))
  const bar = el('div', 'quiz-bar'); bar.contentEditable = 'false'
  dom.append(inner, bar)
  const right = () => { const m = QUIZ.exec(node.attrs.kind); return m?.[1] == null ? null : +m[1] }
  const count = () => { const l = node.lastChild; return node.childCount > 1 && l.type.name === 'orderedList' ? Math.min(LETTERS.length, l.childCount) : 0 }
  const draw = () => {
    const n = count(); const r = right(); const known = r != null && r < n; const can = editor.isEditable
    if (picked != null && picked >= n) picked = null
    mode = !n ? 'none' : known && !setting ? (picked == null ? 'ask' : 'done') : can ? 'set' : 'none'
    for (const k of ['picked', 'right']) delete dom.dataset[k]
    if (mode === 'done') { dom.dataset.picked = picked; dom.dataset.right = r } else if (mode === 'set' && known) dom.dataset.right = r
    const says = mode === 'set' ? t('Bấm chữ cái của đáp án đúng:')
      : mode === 'ask' ? t('Bạn chọn:')
        : mode === 'done' ? (picked === r ? t('Đúng rồi!') : t('Chưa đúng. Đáp án là {x}.', { x: LETTERS[r] }))
          : n ? t('Câu này chưa có đáp án.') : t('Thêm một danh sách đánh số ở cuối khối để làm các lựa chọn.')
    const parts = [el('span', mode === 'done' ? (picked === r ? 'quiz-ok' : 'quiz-no') : '', says)]
    if (mode === 'set' || mode === 'ask') for (let i = 0; i < n; i++) { const b = el('button', 'quiz-pick', LETTERS[i]); b.dataset.i = i; if (mode === 'set' && known) b.setAttribute('aria-pressed', String(i === r)); parts.push(b) }
    if (mode === 'done') { const b = el('button', 'link', t('Làm lại')); b.dataset.a = 'again'; parts.push(b) }
    if (can && (mode === 'ask' || mode === 'done')) { const b = el('button', 'link quiz-edit', t('Đổi đáp án')); b.dataset.a = 'set'; parts.push(b) }
    bar.replaceChildren(...parts)
  }
  bar.onmousedown = (e) => e.preventDefault()
  bar.onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return
    if (b.dataset.a === 'again') picked = null
    else if (b.dataset.a === 'set') { setting = true; picked = null } else if (b.dataset.i != null) {
      const i = +b.dataset.i
      if (mode === 'set') { setting = false; picked = null; const pos = getPos(); if (pos != null && editor.isEditable) editor.view.dispatch(editor.state.tr.setNodeAttribute(pos, 'kind', 'quiz-' + i)) } else picked = i
    }
    draw()
  }
  draw()
  return {
    dom, contentDOM: inner,
    update: (n) => { if (!same(n, 'quiz')) return false; node = n; draw(); return true },
    stopEvent: (e) => bar.contains(e.target),
    ignoreMutation: (m) => m.type !== 'selection' && !inner.contains(m.target)
  }
}

/// Khung hiển thị riêng cho các khối thêm; khối thường và hai cột dùng cách vẽ mặc định
export function extraView (editor, node, getPos) {
  const what = extraOf(node.attrs.kind)
  return what === 'break' ? breakView() : what === 'toc' ? tocView(editor) : what === 'fold' ? foldView(editor, node, getPos) : what === 'quiz' ? quizView(editor, node, getPos) : undefined
}

const p = () => ({ type: 'paragraph' })
const box = (kind, content) => ({ type: 'callout', attrs: { kind }, content })
const BUILD = {
  fold: () => box('fold', [p(), p()]),
  toc: () => box('toc', [p()]),
  break: () => box('break', [p()]),
  cols: () => box('cols', [box('col', [p()]), box('col', [p()])]),
  quiz: () => box('quiz', [p(), { type: 'orderedList', content: Array.from({ length: 4 }, () => ({ type: 'listItem', content: [p()] })) }])
}

/// Xoá lùi ở đầu một khối thêm còn trống: bỏ luôn khối
function dropEmpty (editor) {
  const { $from, empty } = editor.state.selection
  if (!empty || $from.parentOffset) return false
  let top = 0
  for (let d = $from.depth; d > 0; d--) {
    const n = $from.node(d); if (n.type.name !== 'callout') continue
    const w = extraOf(n.attrs.kind); if (w === 'col') continue
    if (w === 'fold' || w === 'quiz' || w === 'cols') top = d
    break
  }
  if (!top) return false
  const node = $from.node(top); let filled = !!node.textContent
  node.descendants((n) => { if (n.isLeaf && !n.isText) filled = true })
  if (filled || TextSelection.near(editor.state.doc.resolve($from.start(top)), 1).from !== $from.pos) return false
  return editor.commands.command(({ tr }) => {
    const from = $from.before(top)
    tr.replaceWith(from, $from.after(top), editor.schema.nodes.paragraph.create()); tr.setSelection(TextSelection.create(tr.doc, from + 1))
    return true
  })
}

export const ExtraBlocks = Extension.create({
  name: 'extraBlocks',
  addCommands () {
    return {
      insertExtra: (what) => ({ state, chain }) => {
        const { $from, from } = state.selection
        for (let d = $from.depth; d > 0; d--) if (/^(flashcard|cardQ|cardA)$/.test($from.node(d).type.name)) return false
        return chain().insertContent([BUILD[what](), p()]).command(({ tr }) => {
          let at = null
          tr.doc.nodesBetween(Math.max(0, from - 2), tr.doc.content.size, (n, pos) => { if (at == null && pos >= from - 2 && n.type.name === 'callout' && extraOf(n.attrs.kind) === what) at = pos; return at == null })
          // con trỏ vào ô đầu tiên của khối; khối không gõ được thì đứng ở dòng ngay sau
          if (at != null) tr.setSelection(TextSelection.near(tr.doc.resolve(ATOMS.includes(what) ? at + tr.doc.nodeAt(at).nodeSize : at + 1), 1))
          return true
        }).run()
      }
    }
  },
  addKeyboardShortcuts () {
    return {
      Backspace: () => dropEmpty(this.editor),
      // Enter ở cuối tiêu đề khối thu gọn: xuống dòng trống sẵn có bên trong thay vì tạo thêm dòng
      Enter: () => {
        const { $from, empty } = this.editor.state.selection; const d = $from.depth - 1
        if (!empty || d < 1 || !$from.parent.isTextblock || $from.parentOffset !== $from.parent.content.size) return false
        const fold = $from.node(d)
        if (fold.type.name !== 'callout' || extraOf(fold.attrs.kind) !== 'fold' || $from.index(d) !== 0 || fold.childCount < 2) return false
        const next = fold.child(1)
        if (next.type.name !== 'paragraph' || next.content.size) return false
        return this.editor.commands.setTextSelection($from.after() + 1)
      }
    }
  },
  addProseMirrorPlugins () {
    // Mục lục và ngắt trang không có chỗ gõ: con trỏ lỡ lọt vào thì chọn cả khối
    return [new Plugin({
      appendTransaction: (trs, old, state) => {
        const sel = state.selection
        if (sel instanceof NodeSelection || !trs.some((tr) => tr.selectionSet || tr.docChanged)) return
        for (let d = sel.$from.depth; d > 0; d--) { const n = sel.$from.node(d); if (n.type.name === 'callout' && ATOMS.includes(extraOf(n.attrs.kind))) return state.tr.setSelection(NodeSelection.create(state.doc, sel.$from.before(d))) }
      }
    })]
  }
})

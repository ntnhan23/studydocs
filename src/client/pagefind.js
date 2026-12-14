import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { yUndoPluginKey } from '@tiptap/y-tiptap'
import { t } from './prefs.js'

const key = new PluginKey('pageFind')
const fold = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\u0111/g, 'd')

// Ghép các đoạn khác định dạng, ngắt ở ảnh, công thức và ranh giới khối.
function matches (doc, query) {
  const hits = []
  if (!query) return hits
  doc.descendants((block, pos) => {
    if (!block.isTextblock) return
    let text = ''; let start
    const flush = () => {
      if (!text) return
      // Vị trí ProseMirror đếm đơn vị UTF-16, kể cả dấu tổ hợp đã bỏ khi tìm.
      let plain = ''; const offsets = []
      let p = start
      for (const c of text) {
        const part = fold(c)
        for (let i = 0; i < part.length; i++) offsets.push(p)
        plain += part
        p += c.length
      }
      offsets.push(p)
      for (let i = plain.indexOf(query); i >= 0; i = plain.indexOf(query, i + query.length)) {
        const end = i + query.length
        if (offsets[i - 1] !== offsets[i] && offsets[end - 1] !== offsets[end]) hits.push({ from: offsets[i], to: offsets[end] })
      }
      text = ''
    }
    block.forEach((node, offset) => {
      if (!node.isText) return flush()
      if (!text) start = pos + offset + 1
      text += node.text
    })
    flush()
    return false
  })
  return hits
}

const empty = { query: '', hits: [], at: -1, decorations: DecorationSet.empty }
export const PageFind = Extension.create({
  name: 'pageFind',
  addProseMirrorPlugins () {
    return [new Plugin({
      key,
      state: {
        init: () => empty,
        apply (tr, old) {
          const action = tr.getMeta(key)
          if (!action && (!old.query || !tr.docChanged)) return old
          const query = action?.query ?? old.query
          if (!query) return empty
          const hits = tr.docChanged || query !== old.query ? matches(tr.doc, query) : old.hits
          const anchor = tr.mapping.map(old.hits[old.at]?.from ?? 0)
          let at = action?.at ?? hits.findIndex((h) => h.from >= anchor)
          if (at < 0 || at >= hits.length) at = hits.length ? 0 : -1
          const decorations = DecorationSet.create(tr.doc, hits.map(({ from, to }, i) =>
            Decoration.inline(from, to, { class: i === at ? 'page-hit current' : 'page-hit', 'data-hit': String(i) })))
          return { query, hits, at, decorations }
        }
      },
      props: { decorations: (state) => key.getState(state).decorations }
    })]
  }
})

export function mountFind (editor, view, signal) {
  const bar = document.createElement('div')
  bar.className = 'page-find'; bar.hidden = true
  bar.setAttribute('role', 'search')
  const field = (label) => `<input type="text" placeholder="${label}" aria-label="${label}" autocomplete="off" spellcheck="false">`
  const button = (label, glyph) => `<button class="icon-btn" title="${label}" aria-label="${label}">${glyph}</button>`
  bar.innerHTML = `<div>${button(t('Thay thế'), '▸')}${field(t('Tìm trong trang'))}<output></output>
    ${button(t('Kết quả trước'), '↑')}${button(t('Kết quả sau'), '↓')}${button(t('Đóng tìm kiếm'), '&times;')}</div>
    <div hidden>${field(t('Thay bằng'))}<button class="btn">${t('Thay thế')}</button><button class="btn">${t('Thay tất cả')}</button></div>`
  // Ô tìm nổi ở góc phải, ngay dưới thanh công cụ; khung giữ chỗ cao 0 để nội dung trang không bị đẩy xuống
  const slot = document.createElement('div'); slot.className = 'page-find-slot'; slot.append(bar)
  view.querySelector('.toolbar').after(slot)
  const [input, replacement] = bar.querySelectorAll('input')
  const [toggle, prev, next, close, one, all] = bar.querySelectorAll('button')
  const row = replacement.parentElement
  const state = () => key.getState(editor.state)
  const send = (action) => editor.view.dispatch(editor.state.tr.setMeta(key, action))
  const reveal = () => editor.view.dom.querySelector('.page-hit.current')?.scrollIntoView({ block: 'center', inline: 'nearest' })
  const refresh = () => {
    const { at, hits } = state()
    bar.querySelector('output').textContent = (at + 1) + '/' + hits.length
    prev.disabled = next.disabled = one.disabled = all.disabled = !hits.length
  }
  editor.on('transaction', ({ transaction }) => {
    if (!bar.hidden && (transaction.docChanged || transaction.getMeta(key))) refresh()
  })
  const move = (step) => {
    const { hits, at } = state()
    if (!hits.length) return
    send({ at: (at + step + hits.length) % hits.length })
    reveal()
  }
  const replace = (every) => {
    const { hits, at } = state()
    if (!hits.length || !editor.isEditable) return
    const tr = editor.state.tr
    const typing = document.activeElement === replacement
    for (const { from, to } of every ? hits.slice().reverse() : [hits[at]]) {
      if (replacement.value) tr.replaceWith(from, to, editor.schema.text(replacement.value, tr.doc.nodeAt(from).marks))
      else tr.delete(from, to)
    }
    const { undoManager } = yUndoPluginKey.getState(editor.state)
    undoManager.stopCapturing()
    try { editor.view.dispatch(tr) } finally { undoManager.stopCapturing() }
    if (!typing) editor.view.focus()
    reveal()
  }
  toggle.setAttribute('aria-expanded', 'false')
  toggle.onclick = () => {
    row.hidden = !row.hidden
    toggle.setAttribute('aria-expanded', String(!row.hidden))
    toggle.textContent = row.hidden ? '▸' : '▾'
    const target = row.hidden ? input : replacement
    target.focus()
  }
  const search = () => { send({ query: fold(input.value), at: 0 }); reveal() }
  input.oninput = search
  prev.onclick = () => move(-1)
  next.onclick = () => move(1)
  one.onclick = () => replace(false)
  all.onclick = () => replace(true)
  close.onclick = () => { bar.hidden = true; send({ query: '' }); editor.view.focus() }
  window.addEventListener('keydown', (e) => {
    if (e.isComposing || view.classList.contains('board-view') || document.querySelector('#app[inert], dialog[open], .pdf-full')) return
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f') {
      e.preventDefault()
      bar.hidden = false; input.focus(); input.select(); search()
    } else if (!bar.hidden && e.key === 'Escape') {
      e.preventDefault(); close.click()
    } else if (e.key === 'Enter' && (e.target === input || e.target === replacement)) {
      e.preventDefault()
      if (e.target === replacement) replace(false)
      else move(e.shiftKey ? -1 : 1)
    }
  }, { signal })
}

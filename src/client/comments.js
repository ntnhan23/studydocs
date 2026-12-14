import * as Y from 'yjs'
import { ySyncPluginKey, absolutePositionToRelativePosition, relativePositionToAbsolutePosition } from '@tiptap/y-tiptap'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { $, esc, user, menu, onRename, randomId } from './util.js'
import { t } from './prefs.js'
import { lib } from './lib.js'
import { icon } from './icons.js'

const lower = s => String(s || '').normalize('NFC').toLowerCase()
function mentions (text, name) {
  if (!name) return false
  const escaped = lower(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(^|[^\\p{L}\\p{M}\\d_])@${escaped}(?![\\p{L}\\p{M}\\d_])`, 'u').test(lower(text))
}

let pending
const seen = new Set()
function unread (id) {
  if (seen.has(id)) return false
  try { return !localStorage.getItem('studydocs-mention-' + id) } catch { return true }
}
function read (id) {
  seen.add(id)
  try { localStorage.setItem('studydocs-mention-' + id, '1') } catch (e) { console.warn(e) }
}

// _mon chỉ giữ địa chỉ lời nhắc, không chép nội dung trang vào danh sách chung.
export function drawMentions () {
  const button = $('#mentions')
  if (!button) return
  const items = []
  for (const [id, m] of lib.mentions) {
    if (!Array.isArray(m?.names) || !m.names.includes(lower(user.name)) || typeof m.author !== 'string' || m.author.length > 40) continue
    const page = lib.docs.find(d => d.id === m.doc)
    if (page) items.push({ id, m, title: page.title || t('Chưa đặt tên') })
  }
  button.hidden = !items.length
  button.classList.toggle('unread', items.some(i => unread(i.id)))
  button.onclick = () => menu(button, items.reverse().map(({ id, m, title }) => [
    m.author + ' — ' + title, () => {
      pending = { doc: m.doc, thread: m.thread }
      $('#app').classList.remove('side-open')
      if (location.hash === '#/d/' + m.doc) window.dispatchEvent(new Event('show-comment'))
      else location.hash = '#/d/' + m.doc
    }
  ]))
}

export function comments (editor, doc, docId, signal, readersHere) {
  const notes = doc.getArray('comments')
  const done = doc.getMap('resolved')
  const box = $('#comments'); const button = $('[data-cmd=comment]')
  button.setAttribute('aria-keyshortcuts', 'Control+Alt+M')
  box.innerHTML = `<header><h2>${t('Bình luận')}</h2><button class="icon-btn" aria-label="${t('Đóng')}">${icon('close')}</button></header>
    <div class="note-actions"><button class="btn" id="mine">${t('Nhắc tới bạn')}</button><button class="btn" id="finished">${t('Đã xong')}</button></div>
    <form hidden><b></b><textarea rows="3" maxlength="1500" required aria-label="${t('Bình luận')}" placeholder="${t('Viết ghi chú, dùng @tên để nhắc bạn')}"></textarea>
    <div class="note-actions"><button class="btn primary">${t('Gửi')}</button><button type="button" class="btn">${t('Huỷ')}</button></div></form>
    <div id="threads"></div>`
  const form = $('form', box); const input = $('textarea', form); const list = $('#threads')
  let draft = null; let filter = ''; let threads = []; let closed = false
  const mine = $('#mine'); const finished = $('#finished')

  // Lưu hai vị trí tương đối, không chèn mark vào content của các bản cũ.
  const sync = () => ySyncPluginKey.getState(editor.state)
  function anchor (pos) {
    const { type, binding } = sync()
    return Y.relativePositionToJSON(absolutePositionToRelativePosition(pos, type, binding.mapping))
  }
  function range (note) {
    const { type, binding } = sync()
    const position = p => relativePositionToAbsolutePosition(doc, type, Y.createRelativePositionFromJSON(p), binding.mapping)
    try {
      const from = position(note.from); const to = position(note.to)
      if (from != null && from >= 0 && from < to && to <= editor.state.doc.content.size) return { from, to }
    } catch (e) { console.warn(e) }
  }
  const key = new PluginKey('comments')
  editor.registerPlugin(new Plugin({
    key,
    state: {
      init: () => DecorationSet.empty,
      apply: (tr, old) => tr.getMeta(key) || old.map(tr.mapping, tr.doc)
    },
    props: { decorations: state => key.getState(state) }
  }))
  function highlight () {
    if (signal.aborted) return
    const marks = []
    for (const note of threads) {
      if (done.get(note.id)) continue
      const r = range(note)
      if (r) marks.push(Decoration.inline(r.from, r.to, { class: 'note-mark', 'data-note': note.id }))
    }
    const { state, view } = editor
    view.dispatch(state.tr.setMeta(key, DecorationSet.create(state.doc, marks)).setMeta('addToHistory', false))
  }
  const forMe = m => mentions(m.text, user.name)
  function draw () {
    const ids = threads.flatMap(n => n.messages.filter(forMe).map(m => m.id))
    if (!box.hidden && filter === 'mine') { ids.forEach(read); drawMentions() }
    for (const b of [button, mine]) b.classList.toggle('unread', ids.some(unread))
    mine.setAttribute('aria-pressed', filter === 'mine')
    finished.setAttribute('aria-pressed', filter === 'finished')
    const shown = threads.filter(n => filter === 'mine' ? n.messages.some(forMe) : !!done.get(n.id) === (filter === 'finished'))
    list.innerHTML = shown.map(n => `<article data-thread="${n.id}">
      <button class="quote">${esc(n.quote)}</button>
      ${n.messages.map(m => `<p><b>${esc(m.name)}</b><br>${esc(m.text)}</p>`).join('')}
      <div class="note-actions">${done.get(n.id) ? '' : `<button class="btn reply">${t('Trả lời')}</button>`}
      <button class="btn resolve">${done.get(n.id) ? t('Mở lại') : t('Đã xong')}</button></div></article>`).join('') ||
      `<p>${filter ? t('Chưa có bình luận.') : t('Bôi một đoạn rồi bấm Bình luận hoặc Ctrl+Alt+M.')}</p>`
  }
  function open (mode = '') {
    closed = false; box.hidden = false; filter = mode; draw()
  }
  function show (id) {
    const note = threads.find(n => n.id === id)
    if (!note) return
    note.messages.filter(forMe).forEach(m => read(m.id))
    drawMentions()
    open(done.get(id) ? 'finished' : '')
    $(`[data-thread="${id}"]`, list)?.scrollIntoView({ block: 'nearest' })
    const r = range(note)
    if (r) editor.chain().setTextSelection(r).scrollIntoView().run()
  }
  function jump () {
    if (pending?.doc === docId && threads.some(n => n.id === pending.thread)) {
      const id = pending.thread; pending = null; show(id)
    }
  }
  function refresh () {
    const all = notes.toArray().filter(m => typeof m?.id === 'string' && /^[a-z0-9]{1,32}$/.test(m.id) &&
      typeof m.text === 'string' && m.text.length <= 1500 && typeof m.name === 'string' && m.name.length <= 40)
    const roots = new Map()
    for (const m of all) if (!m.parent && typeof m.quote === 'string' && m.quote.length <= 100) roots.set(m.id, { ...m, messages: [m] })
    for (const m of all) if (m.parent) roots.get(m.parent)?.messages.push(m)
    threads = [...roots.values()]
    if (!closed && threads.some(n => !done.get(n.id)) && matchMedia('(min-width: 1281px)').matches) box.hidden = false
    draw()
    queueMicrotask(() => { if (!signal.aborted) { highlight(); jump() } })
  }
  function compose (data, label) {
    if (draft && input.value.trim()) {
      open(); input.focus()
      return
    }
    draft = data; open(); form.hidden = false
    $('b', form).textContent = label
    input.focus()
  }
  function cancel () { draft = null; input.value = ''; form.hidden = true }
  form.onsubmit = e => {
    e.preventDefault()
    const text = input.value.trim()
    if (!draft || !text) return
    const id = randomId(); const thread = draft.parent || id
    const m = { ...draft, text, id, name: user.name }
    cancel()
    notes.push([m])
    const people = [...lib.people(), ...readersHere()]
    const names = [...new Set(people.map(p => p.name).filter(name => typeof name === 'string' && name.length <= 40 && mentions(text, name)).map(lower))]
    if (names.length) lib.mentions.set(id, { doc: docId, thread, names, author: user.name })
    show(thread)
  }
  $('[type=button]', form).onclick = cancel
  $('header button', box).onclick = () => { box.hidden = true; closed = true }
  mine.onclick = () => open(filter === 'mine' ? '' : 'mine')
  finished.onclick = () => open(filter === 'finished' ? '' : 'finished')
  list.onclick = e => {
    const article = e.target.closest('article')
    if (!article) return
    const id = article.dataset.thread
    if (e.target.closest('.quote')) show(id)
    if (e.target.closest('.reply')) compose({ parent: id }, t('Trả lời') + ' — ' + $('.quote', article).textContent)
    if (e.target.closest('.resolve')) {
      if (draft?.parent === id) cancel()
      done.set(id, !done.get(id))
    }
  }
  editor.view.dom.addEventListener('click', e => {
    const mark = e.target.closest('[data-note]')
    if (mark && editor.state.selection.empty) show(mark.dataset.note)
  }, { signal })
  window.addEventListener('show-comment', jump, { signal })
  const off = onRename(draw)
  signal.addEventListener('abort', off)
  notes.observe(refresh); done.observe(refresh)
  editor.on('update', () => { if (threads.length) queueMicrotask(highlight) })
  refresh()
  return () => {
    const { from, to } = editor.state.selection
    const quote = editor.state.doc.textBetween(from, to, ' ').trim().slice(0, 100)
    if (quote) compose({ from: anchor(from), to: anchor(to), quote }, quote)
    else if (!box.hidden && form.hidden) { box.hidden = true; closed = true } // bấm lại khi bảng đang mở: đóng
    else open()
  }
}

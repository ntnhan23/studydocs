import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import Collaboration from '@tiptap/extension-collaboration'
import { CollaborationCaret } from '@tiptap/extension-collaboration-caret'
import Image from '@tiptap/extension-image'
import { TextStyle, Color, FontFamily, FontSize, BackgroundColor } from '@tiptap/extension-text-style'
import TextAlign from '@tiptap/extension-text-align'
import Highlight from '@tiptap/extension-highlight'
import { TableKit } from '@tiptap/extension-table'
import { TaskList, TaskItem } from '@tiptap/extension-list'
import Placeholder from '@tiptap/extension-placeholder'
import Subscript from '@tiptap/extension-subscript'
import Superscript from '@tiptap/extension-superscript'
import * as Y from 'yjs'
import { IndexeddbPersistence } from 'y-indexeddb'
import { icon } from './icons.js'
import { net } from './net.js'
import { prefs, t } from './prefs.js'

const $ = (s, el = document) => el.querySelector(s)
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const COLORS = ['#c2413b', '#b35c00', '#1f7a3d', '#1c62b9', '#4a2c8f', '#b0287a', '#0d7c88', '#6d4c41']

// ---------- Người dùng (tên + màu, nhớ trong trình duyệt) ----------
const user = (() => {
  try { const u = JSON.parse(localStorage.getItem('studydocs-user')); if (u && u.color) return u } catch {}
  return { name: '', color: COLORS[Math.floor(Math.random() * COLORS.length)] }
})()
const saveUser = (name) => { user.name = name.trim().slice(0, 40); localStorage.setItem('studydocs-user', JSON.stringify(user)) }
const initial = (n) => ([...(n || '?').trim()][0] || '?').toUpperCase()
let fresh = null // tài liệu vừa tạo ở máy này
const randomId = () => Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4)

// ---------- Hộp thoại ----------
// fields: [{ name, label, value }]; trả về giá trị các ô, hoặc null nếu bấm Huỷ / Esc
function dialog ({ title, text = '', fields = [], ok = 'Xong', cancel = t('Huỷ'), danger = false }) {
  return new Promise((resolve) => {
    const d = document.createElement('dialog')
    d.innerHTML = `<form method="dialog"><h2>${esc(title)}</h2>${text ? `<p>${esc(text)}</p>` : ''}
      ${fields.map((f) => `<label>${esc(f.label)}<input name="${f.name}" value="${esc(f.value || '')}" autocomplete="off" spellcheck="false"></label>`).join('')}
      <div class="dialog-actions">${cancel ? `<button type="button" class="btn" data-cancel>${esc(cancel)}</button>` : ''}<button class="btn ${danger ? 'danger' : 'primary'}" value="ok">${esc(ok)}</button></div></form>`
    document.body.append(d)
    let result = null
    d.querySelector('form').onsubmit = () => { result = Object.fromEntries(new FormData(d.querySelector('form'))) }
    d.querySelector('[data-cancel]')?.addEventListener('click', () => d.close())
    d.onclose = () => { d.remove(); resolve(result) }
    d.showModal()
    d.querySelector('input')?.select()
  })
}
const notice = (title, text) => dialog({ title, text, cancel: '' })
async function askName () {
  const r = await dialog({ title: t('Tên của bạn'), text: t('Mọi người thấy tên này cạnh con trỏ của bạn.'), fields: [{ name: 'name', label: t('Họ và tên'), value: user.name }], ok: t('Lưu tên') })
  if (r && r.name.trim()) saveUser(r.name)
}

// ---------- Nút sáng / tối ----------
const themeLabel = () => prefs.theme === 'dark' ? t('Chế độ sáng') : t('Chế độ tối')
const themeButton = () => `<button class="icon-btn" id="theme" aria-label="${themeLabel()}" title="${themeLabel()}">${icon(prefs.theme === 'dark' ? 'sun' : 'moon', 22)}</button>`
function bindTheme () { $('#theme').onclick = () => { prefs.toggleTheme(); $('#theme').outerHTML = themeButton(); bindTheme() } }

// ---------- Câu mô tả tình trạng phòng ----------
const pct = (p) => Math.min(99, Math.round(p.done / Math.max(1, p.total) * 100))
function roomState (s) {
  if (!s.alive) return { cls: 'bad', text: t('App StudyDocs đã tắt. Mở lại app để ghi tiếp.') }
  if (s.role === 'host') {
    if (s.ble === 'starting') return { cls: '', text: t('Đang bật Bluetooth...') }
    if (s.ble === 'error') return { cls: 'bad', text: t(s.error || t('Không phát được Bluetooth.')) }
    return { cls: 'ok', text: s.peers ? t('{n} máy đang trong phòng', { n: s.peers }) : t('Phòng đã mở, chờ máy khác vào') }
  }
  if (s.role === 'client') {
    if (s.connected) return { cls: 'ok', text: t('Đã vào phòng của {name}', { name: s.room || t('chủ phòng') }) }
    return { cls: 'bad', text: t(s.error || t('Mất Bluetooth với chủ phòng. Vẫn ghi được, app đang tự nối lại.')) }
  }
  return { cls: '', text: t('Chưa vào phòng nào') }
}
function transferText (s) {
  if (s.tx) return t('Đang gửi ảnh {n}%', { n: pct(s.tx) })
  if (s.rx) return t('Đang nhận ảnh {n}%', { n: pct(s.rx) })
  return ''
}

// =====================================================================
// TRANG ĐẦU: nhãn vở (tên + phòng) và danh sách tài liệu
// =====================================================================
function renderHome () {
  document.title = 'StudyDocs'
  $('#app').className = 'home'
  $('#app').innerHTML = `
    <div class="sheet">
      <div class="prefs"><button class="btn" id="lang" lang="${prefs.lang === 'vi' ? 'en' : 'vi'}">${prefs.lang === 'vi' ? 'English' : 'Tiếng Việt'}</button>${themeButton()}</div>
      <section class="label" aria-label="${t('Nhãn vở')}">
        <h1>StudyDocs</h1>
        <label class="line"><span>${t('Họ và tên')}</span><input id="name" value="${esc(user.name)}" maxlength="40" autocomplete="off" spellcheck="false" placeholder="${t('Ghi tên bạn vào đây')}"></label>
        <div class="line"><span>${t('Phòng')}</span><output id="room"></output></div>
        <div class="label-actions" id="room-actions"></div>
        <div id="scan" class="scan" hidden></div>
      </section>
      <section class="docs">
        <div class="docs-head"><h2>${t('Tài liệu')}</h2><button class="btn primary" id="new">${icon('plus', 18)} ${t('Tài liệu mới')}</button></div>
        <div id="list"></div>
      </section>
    </div>`
  $('#lang').onclick = () => { prefs.setLang(prefs.lang === 'vi' ? 'en' : 'vi'); route() }
  bindTheme()
  const nameEl = $('#name')
  nameEl.oninput = () => saveUser(nameEl.value)
  const needName = () => { if (user.name) return false; nameEl.focus(); nameEl.classList.add('need'); return true }
  $('#new').onclick = () => { if (needName()) return; fresh = randomId(); location.hash = '#/d/' + fresh }

  // ----- phòng -----
  const run = async (btn, busy, fn) => {
    const old = btn.innerHTML
    btn.disabled = true; btn.textContent = busy
    try { await fn() } catch (e) { if (e.name !== 'NotFoundError') await notice(t('Chưa làm được'), t(e.message)) } finally { btn.disabled = false; btn.innerHTML = old }
  }
  const scanBox = $('#scan')
  const doScan = (btn) => run(btn, t('Đang tìm...'), async () => {
    const list = await net.scan()
    scanBox.hidden = false
    scanBox.innerHTML = list.length
      ? `<p>${t('Chọn máy của chủ phòng:')}</p>` + list.map((d) => `<button class="btn" data-join="${esc(d.id)}">${esc(d.name || t('Máy không tên'))}</button>`).join('')
      : `<p>${t('Không thấy phòng nào ở gần. Nhờ chủ phòng bấm "Tạo phòng", lại gần nhau hơn rồi bấm "Vào phòng" lần nữa.')}</p>`
    scanBox.querySelectorAll('[data-join]').forEach((b) => { b.onclick = () => run(b, t('Đang vào...'), async () => { await net.join(b.dataset.join); scanBox.hidden = true }) })
  })
  let lastKey = ''
  const draw = () => {
    const s = net.status; const st = roomState(s)
    $('#room').textContent = st.text; $('#room').className = st.cls
    const key = s.role + net.mode + s.connected
    if (key === lastKey) return
    lastKey = key
    const box = $('#room-actions')
    if (s.role === 'none') {
      box.innerHTML = net.mode === 'ble'
        ? (net.bleSupported() ? `<button class="btn primary" data-a="ble">${t('Vào phòng')}</button>` : `<p class="bad">${t('Trình duyệt này không dùng được Bluetooth. Mở file bằng Chrome hoặc Edge.')}</p>`)
        : `<button class="btn primary" data-a="host">${t('Tạo phòng')}</button><button class="btn" data-a="scan">${t('Vào phòng')}</button>`
    } else {
      scanBox.hidden = true
      box.innerHTML = `<button class="btn" data-a="leave">${s.role === 'host' ? t('Đóng phòng') : t('Rời phòng')}</button>`
    }
    $('#new').disabled = net.mode === 'ble' && !s.connected
    load()
  }
  $('#room-actions').onclick = (e) => {
    const b = e.target.closest('[data-a]'); if (!b) return
    const a = b.dataset.a
    if (a !== 'leave' && needName()) return
    if (a === 'host') run(b, t('Đang mở...'), () => net.host())
    if (a === 'scan') doScan(b)
    if (a === 'ble') run(b, t('Đang vào...'), () => net.bleConnect())
    if (a === 'leave') run(b, t('Đang đóng...'), () => net.leave())
  }

  // ----- danh sách -----
  let alive = true; let shown = null
  const when = (t) => new Date(t).toLocaleString(prefs.locale, { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'numeric' })
  const load = async () => {
    let docs
    try { docs = await net.listDocs() } catch { return }
    const html = docs.length
      ? docs.map((d) => {
        const title = esc(d.title || t('Chưa đặt tên'))
        const note = d.online ? t('{n} người đang mở', { n: d.online }) : d.local ? t('Chỉ có trên máy này') : when(d.updatedAt)
        return `<div class="doc"><a href="#/d/${esc(d.id)}">${title}</a><span class="doc-note">${note}</span>
          <button class="icon-btn" data-del="${esc(d.id)}" data-title="${title}" aria-label="${t('Xoá')} ${title}" title="${t('Xoá')}">${icon('trash', 18)}</button></div>`
      }).join('')
      : `<p class="empty">${t('Chưa có tài liệu nào. Bấm "Tài liệu mới" để bắt đầu ghi.')}</p>`
    if (!alive || html === shown) return
    shown = html; $('#list').innerHTML = html
  }
  $('#list').onclick = async (e) => {
    const b = e.target.closest('[data-del]')
    if (!b) { if (e.target.closest('a') && needName()) e.preventDefault(); return }
    const id = b.dataset.del
    if (!await dialog({ title: t('Xoá "{title}"?', { title: b.dataset.title }), text: t('Tài liệu biến mất khỏi danh sách. File cũ vẫn nằm trong thư mục dữ liệu, đuôi .deleted.'), ok: t('Xoá'), danger: true })) return
    const r = await net.deleteDoc(id).catch((err) => ({ ok: false, error: err.message }))
    if (!r.ok) return notice(t('Chưa xoá được'), t(r.error || t('Thử lại sau.')))
    indexedDB.deleteDatabase('studydocs-' + id) // để bản lưu trong trình duyệt không "sống lại"
    load()
  }
  const off = net.onStatus(draw); draw()
  const iv = setInterval(() => { if (!document.hidden) load() }, net.mode === 'ws' ? 3000 : 6000)
  if (!user.name) nameEl.focus()
  return () => { alive = false; off(); clearInterval(iv) }
}

// =====================================================================
// TRANG SOẠN THẢO
// =====================================================================

// Ảnh đi qua Bluetooth rất chậm (vài chục KB mỗi giây) nên ép ảnh về dưới khoảng 120 KB:
// thử lần lượt cạnh dài và chất lượng nhỏ dần tới khi vừa.
const IMG_BUDGET = 120 * 1024
const readDataURL = (file) => new Promise((resolve, reject) => {
  const r = new FileReader(); r.onerror = () => reject(r.error); r.onload = () => resolve(r.result); r.readAsDataURL(file)
})
async function compressImage (file) {
  const original = await readDataURL(file)
  const img = new window.Image()
  img.src = original
  try { await img.decode() } catch { throw new Error(t('Không đọc được ảnh này. Thử ảnh PNG hoặc JPG.')) }
  if (original.length <= IMG_BUDGET / 2) return original // ảnh đã nhỏ (kể cả GIF động) thì giữ nguyên
  const W = img.naturalWidth || 800; const H = img.naturalHeight || 600
  const c = document.createElement('canvas'); let best = original
  for (const [side, q] of [[1100, 0.75], [1100, 0.55], [900, 0.55], [700, 0.5], [500, 0.45]]) {
    const k = Math.min(1, side / Math.max(W, H))
    c.width = Math.max(1, Math.round(W * k)); c.height = Math.max(1, Math.round(H * k))
    const ctx = c.getContext('2d')
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height)
    ctx.drawImage(img, 0, 0, c.width, c.height)
    let out = c.toDataURL('image/webp', q)
    if (!out.startsWith('data:image/webp')) out = c.toDataURL('image/jpeg', q)
    if (out.length < best.length) best = out
    if (best.length <= IMG_BUDGET) break
  }
  return best
}

async function insertImages (editor, files, pos) {
  for (const f of files) {
    if (!f.type.startsWith('image/')) continue
    try {
      const src = await compressImage(f)
      if (editor.isDestroyed) return
      const chain = editor.chain().focus()
      if (pos != null) chain.insertContentAt(Math.min(pos, editor.state.doc.content.size), { type: 'image', attrs: { src } })
      else chain.setImage({ src })
      chain.run()
    } catch (e) { await notice(t('Chưa chèn được ảnh'), e.message) }
  }
}
// Dán từ Word/Excel có cả chữ lẫn ảnh chụp của chính nó: ưu tiên chữ. Chỉ lấy ảnh khi không có chữ.
function imagesToPaste (data) {
  const files = [...(data?.files || [])].filter((f) => f.type.startsWith('image/'))
  if (!files.length) return []
  const html = data.getData('text/html')
  return html && new DOMParser().parseFromString(html, 'text/html').body.textContent.trim() ? [] : files
}
// Ảnh trỏ ra ngoài mạng không tải được (app không dùng mạng) nên bỏ khi dán
function dropRemoteImages (html) {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  doc.querySelectorAll('img').forEach((i) => { if (!(i.getAttribute('src') || '').startsWith('data:image/')) i.remove() })
  return doc.body.innerHTML
}

const FONTS = ['Arial', 'Times New Roman', 'Georgia', 'Verdana', 'Tahoma', 'Courier New', 'Comic Sans MS']
const TEXT_COLORS = ['#000000', '#434343', '#666666', '#999999', '#cccccc', '#ffffff', '#e6194b', '#f58231', '#ffe119', '#3cb44b', '#4363d8', '#911eb4', '#c5221f', '#b45f06', '#bf9000', '#38761d', '#1155cc', '#741b47']
const HL_COLORS = ['#fff475', '#ccff90', '#a7ffeb', '#cbf0f8', '#aecbfa', '#d7aefb', '#fdcfe8', '#f28b82', '#fbbc04', '#e8eaed']

function renderEditor (docId) {
  const ydoc = new Y.Doc()
  const meta = ydoc.getMap('meta')
  // App Rust tự lưu xuống ổ cứng. Chỉ khi mở thẳng file HTML mới cần bản sao trong trình duyệt.
  const local = net.mode === 'ble' ? new IndexeddbPersistence('studydocs-' + docId, ydoc) : null
  const provider = net.provider(docId, ydoc)
  const ac = new AbortController() // gỡ mọi trình nghe toàn cục khi rời trang

  $('#app').className = 'doc-view'
  $('#app').innerHTML = `
    <header class="doc-head">
      <a href="#/" class="icon-btn" aria-label="${t('Về danh sách tài liệu')}" title="${t('Về danh sách tài liệu')}">${icon('back', 22)}</a>
      <input id="title" class="title" placeholder="${t('Chưa đặt tên')}" aria-label="${t('Tên tài liệu')}" spellcheck="false" autocomplete="off">
      <span id="status" class="status" role="status"></span>
      <span id="transfer" class="transfer" hidden><span id="transfer-text"></span><progress id="transfer-bar" max="100"></progress></span>
      <div class="spacer"></div>
      <div id="people" class="people"></div>
      <button class="icon-btn" id="carets" aria-label="${t('Con trỏ của người khác')}" title="${t('Con trỏ của người khác')}">${icon('cursor', 22)}</button>
      ${themeButton()}
      <button class="icon-btn" data-menu="file" aria-label="${t('Tuỳ chọn tài liệu')}" title="${t('Tuỳ chọn tài liệu')}">${icon('more', 22)}</button>
    </header>
    <div class="toolbar" id="toolbar" role="toolbar" aria-label="${t('Định dạng')}"></div>
    <div class="workspace">
      <nav class="outline" id="outline" aria-label="${t('Mục lục')}" hidden></nav>
      <main class="canvas"><div class="page" id="page"></div><p class="count" id="count"></p></main>
    </div>
    <div id="dropdown" class="dropdown" hidden></div>
    <input type="file" id="file" accept="image/*" multiple hidden>`

  bindTheme()
  const editor = new Editor({
    element: $('#page'),
    extensions: [
      StarterKit.configure({ undoRedo: false, link: { openOnClick: false, autolink: true } }), // undo/redo do Collaboration lo
      Collaboration.configure({ document: ydoc, field: 'content' }),
      CollaborationCaret.configure({ provider,
        user: { name: user.name, color: user.color },
        render: (u) => { // gắn tên vào để ẩn/hiện theo từng người bằng CSS (xem prefs.js)
          const caret = document.createElement('span'); caret.className = 'collaboration-carets__caret'; caret.dataset.user = u.name || ''; caret.style.borderColor = u.color
          const label = document.createElement('div'); label.className = 'collaboration-carets__label'; label.style.backgroundColor = u.color; label.textContent = u.name || t('Không tên')
          caret.append(label)
          return caret
        },
        selectionRender: (u) => ({ class: 'collaboration-carets__selection', 'data-user': u.name || '', style: `background-color: ${u.color}70` })
      }),
      TextStyle, Color, FontFamily, FontSize, BackgroundColor,
      Highlight.configure({ multicolor: true }),
      TextAlign.configure({ types: ['heading', 'paragraph'] }),
      Image.configure({ allowBase64: true, resize: { enabled: true, directions: ['bottom-right', 'bottom-left', 'top-right', 'top-left'], minWidth: 60, minHeight: 40, alwaysPreserveAspectRatio: true } }),
      TableKit.configure({ table: { resizable: true } }),
      TaskList, TaskItem.configure({ nested: true }),
      Subscript, Superscript,
      Placeholder.configure({ placeholder: t('Ghi ở đây. Dán ảnh bằng Ctrl + V.') })
    ],
    editorProps: {
      attributes: { class: 'prose', spellcheck: 'false', 'aria-label': t('Nội dung tài liệu') },
      transformPastedHTML: dropRemoteImages,
      handlePaste (view, event) {
        const files = imagesToPaste(event.clipboardData)
        if (!files.length) return false
        event.preventDefault()
        insertImages(editor, files)
        return true
      },
      handleDrop (view, event) {
        const files = [...(event.dataTransfer?.files || [])].filter((f) => f.type.startsWith('image/'))
        if (!files.length) return false
        event.preventDefault()
        const pos = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos
        insertImages(editor, files, pos)
        return true
      }
    }
  })
  window.editor = editor // để kiểm thử

  // ----- Tiêu đề đồng bộ -----
  const titleEl = $('#title')
  const syncTitle = (_, txn) => {
    if (ac.signal.aborted) return
    const local = txn?.local // chính mình đang gõ
    const title = meta.get('title') || ''
    if (titleEl.value !== title && !(local && document.activeElement === titleEl)) titleEl.value = title
    document.title = (title || t('Chưa đặt tên')) + ' | StudyDocs'
  }
  meta.observe(syncTitle)
  titleEl.addEventListener('input', () => meta.set('title', titleEl.value))
  titleEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); editor.view.focus(); editor.commands.setTextSelection(1) } })
  titleEl.addEventListener('blur', () => syncTitle())

  // ----- Trạng thái -----
  const statusEl = $('#status')
  const drawStatus = () => {
    if (ac.signal.aborted) return // đã rời trang, kết nối mới đóng xong
    const s = net.status
    let cls = ''; let text = t('Đang mở...')
    if (!s.alive || (s.role === 'host' && s.ble === 'error') || (s.role === 'client' && !s.connected)) ({ cls, text } = roomState(s))
    else if (provider.wsconnected && provider.synced) { cls = 'ok'; text = s.role === 'none' ? t('Đã lưu trên máy này') : t('Đã lưu, đang ghi chung') }
    if (statusEl.textContent !== text) statusEl.textContent = text
    statusEl.className = 'status ' + cls
    const p = s.tx || s.rx
    $('#transfer').hidden = !p
    if (p) { $('#transfer-text').textContent = transferText(s); $('#transfer-bar').value = pct(p) }
  }
  provider.on('status', drawStatus); provider.on('sync', drawStatus)
  const offStatus = net.onStatus(drawStatus); drawStatus()

  // ----- Người đang mở -----
  const rename = async () => { await askName(); if (!editor.isDestroyed) editor.commands.updateUser({ name: user.name, color: user.color }) }
  const renderPeople = () => {
    if (ac.signal.aborted) return
    $('#people').innerHTML = [...provider.awareness.getStates()].filter(([, s]) => s.user)
      .sort(([a], [b]) => (a === ydoc.clientID) - (b === ydoc.clientID))
      .map(([id, s]) => {
        const color = /^#[0-9a-f]{6}$/i.test(s.user.color) ? s.user.color : '#666666'; const name = esc(s.user.name || t('Không tên'))
        return id === ydoc.clientID
          ? `<button class="avatar" data-me style="background:${color}" title="${t('{name} (bạn). Bấm để đổi tên', { name })}">${esc(initial(s.user.name))}</button>`
          : `<span class="avatar" style="background:${color}" title="${name}">${esc(initial(s.user.name))}</span>`
      }).join('')
  }
  $('#people').onclick = (e) => { if (e.target.closest('[data-me]')) rename() }
  provider.awareness.on('change', renderPeople); renderPeople()

  // ----- Bật/tắt con trỏ của người khác (chung và từng người), chỉ áp dụng trên máy này -----
  const caretBtn = $('#carets')
  const drawCaretMenu = () => {
    const box = $('#caret-menu'); if (!box || ac.signal.aborted) return
    const people = new Map([...provider.awareness.getStates()].filter(([id, s]) => s.user && id !== ydoc.clientID).map(([, s]) => [s.user.name || '', s.user.color]))
    const row = (key, label, on, color, disabled) => `<label class="switch${disabled ? ' dim' : ''}">${color ? `<i style="background:${/^#[0-9a-f]{6}$/i.test(color) ? color : '#666666'}"></i>` : ''}<span>${esc(label)}</span><input type="checkbox" role="switch" data-k="${key}"${on ? ' checked' : ''}${disabled ? ' disabled' : ''}></label>`
    const names = [...people.keys()]; const { on, off } = prefs.carets
    const focused = box.contains(document.activeElement) ? document.activeElement.dataset.k : null
    box.innerHTML = row('all', t('Hiện con trỏ'), on) + '<hr>' +
      (names.length ? names.map((n, i) => row(i, n || t('Không tên'), !off.includes(n), people.get(n), !on)).join('') : `<p>${t('Chưa có ai khác mở tài liệu này.')}</p>`)
    if (focused != null) box.querySelector(`[data-k="${focused}"]`)?.focus()
    box.onchange = (e) => {
      const k = e.target.dataset.k
      if (k === 'all') prefs.showCarets(e.target.checked); else prefs.showCaret(names[+k], e.target.checked)
      drawCaretMenu(); drawCaretBtn()
    }
  }
  const drawCaretBtn = () => caretBtn.classList.toggle('off', !prefs.carets.on)
  caretBtn.onclick = () => { openDropdown(caretBtn, '<div id="caret-menu" class="caret-menu"></div>', drawCaretMenu) }
  let peopleKey = ''
  provider.awareness.on('change', () => { // chỉ vẽ lại khi người ra/vào, không phải mỗi lần con trỏ nhích
    const k = [...provider.awareness.getStates()].map(([id, s]) => id + (s.user?.name || '')).join()
    if (k !== peopleKey) { peopleKey = k; drawCaretMenu() }
  })
  drawCaretBtn()
  if (!user.name) rename()

  // ----- Thanh công cụ -----
  const tb = $('#toolbar')
  const B = (cmd, ic, title) => `<button class="tb" data-cmd="${cmd}" title="${title}" aria-label="${title}">${icon(ic)}</button>`
  const SEP = '<span class="sep"></span>'
  tb.innerHTML = [
    B('undo', 'undo', t('Hoàn tác (Ctrl+Z)')), B('redo', 'redo', t('Làm lại (Ctrl+Y)')), SEP,
    `<select id="block" aria-label="${t('Kiểu đoạn')}">
      <option value="p">${t('Chữ thường')}</option><option value="h1">${t('Tiêu đề 1')}</option><option value="h2">${t('Tiêu đề 2')}</option>
      <option value="h3">${t('Tiêu đề 3')}</option><option value="h4">${t('Tiêu đề 4')}</option></select>`,
    `<input id="size" class="size" inputmode="numeric" aria-label="${t('Cỡ chữ')}" title="${t('Cỡ chữ, gõ số rồi Enter')}">`, SEP,
    B('bold', 'bold', t('Đậm (Ctrl+B)')), B('italic', 'italic', t('Nghiêng (Ctrl+I)')), B('underline', 'underline', t('Gạch chân (Ctrl+U)')),
    B('color', 'color', t('Màu chữ')), B('highlight', 'highlight', t('Tô sáng')), SEP,
    B('bullet', 'bullet', t('Danh sách chấm')), B('ordered', 'numbered', t('Danh sách số')), B('task', 'checklist', t('Việc cần làm')), B('align', 'alignLeft', t('Căn lề')), SEP,
    B('image', 'image', t('Chèn ảnh (hoặc Ctrl+V)')), B('table', 'table', t('Bảng')), B('link', 'link', t('Liên kết (Ctrl+K)')), SEP,
    B('more', 'more', t('Định dạng khác'))
  ].join('')

  const ch = () => editor.chain().focus()
  const listType = () => editor.isActive('taskItem') ? 'taskItem' : 'listItem'
  const curSize = () => parseFloat(editor.getAttributes('textStyle').fontSize) || 11
  const setSize = (pt) => { pt = Math.max(6, Math.min(96, Math.round(pt))); ch().setFontSize(pt + 'pt').run() }

  const actions = {
    undo: () => ch().undo().run(),
    redo: () => ch().redo().run(),
    bold: () => ch().toggleBold().run(),
    italic: () => ch().toggleItalic().run(),
    underline: () => ch().toggleUnderline().run(),
    color: (btn) => palette(btn, TEXT_COLORS, (c) => c ? ch().setColor(c).run() : ch().unsetColor().run()),
    highlight: (btn) => palette(btn, HL_COLORS, (c) => c ? ch().setHighlight({ color: c }).run() : ch().unsetHighlight().run()),
    link: async () => {
      const empty = editor.state.selection.empty
      const r = await dialog({ title: t('Liên kết'), fields: [{ name: 'url', label: t('Địa chỉ (để trống để bỏ liên kết)'), value: editor.getAttributes('link').href || '' }], ok: t('Lưu liên kết') })
      if (!r) return
      const url = r.url.trim()
      if (!url) return ch().extendMarkRange('link').unsetLink().run()
      const href = /^(https?:|mailto:)/i.test(url) ? url : 'http://' + url
      if (empty && !editor.isActive('link')) ch().insertContent({ type: 'text', text: url, marks: [{ type: 'link', attrs: { href } }] }).run()
      else ch().extendMarkRange('link').setLink({ href }).run()
    },
    image: () => $('#file').click(),
    table: (btn) => tableMenu(btn),
    align: (btn) => menu(btn, [[t('Căn trái'), 'left'], [t('Căn giữa'), 'center'], [t('Căn phải'), 'right'], [t('Căn đều hai bên'), 'justify']].map(([t, v]) => [t, () => ch().setTextAlign(v).run()])),
    task: () => ch().toggleTaskList().run(),
    bullet: () => ch().toggleBulletList().run(),
    ordered: () => ch().toggleOrderedList().run(),
    more: (btn) => menu(btn, [
      [t('Gạch ngang chữ'), () => ch().toggleStrike().run()],
      [t('Chỉ số trên (x²)'), () => ch().toggleSuperscript().run()],
      [t('Chỉ số dưới (H₂O)'), () => ch().toggleSubscript().run()],
      [t('Trích dẫn'), () => ch().toggleBlockquote().run()],
      [t('Khối code'), () => ch().toggleCodeBlock().run()],
      [t('Đường kẻ ngang'), () => ch().setHorizontalRule().run()],
      [t('Thụt vào (trong danh sách)'), () => ch().sinkListItem(listType()).run()],
      [t('Thụt ra (trong danh sách)'), () => ch().liftListItem(listType()).run()],
      [t('Đổi phông chữ'), () => menu(btn, [[t('Phông mặc định'), () => ch().unsetFontFamily().run()], ...FONTS.map((f) => [f, () => ch().setFontFamily(f).run()])])],
      [t('Chèn ngày giờ'), () => ch().insertContent(new Date().toLocaleString(prefs.locale)).run()],
      [t('Xoá định dạng'), () => ch().unsetAllMarks().clearNodes().run()]
    ])
  }
  tb.addEventListener('mousedown', (e) => { if (e.target.closest('button.tb')) e.preventDefault() }) // giữ vùng chọn
  tb.addEventListener('click', (e) => {
    const b = e.target.closest('[data-cmd]'); if (!b) return
    actions[b.dataset.cmd]?.(b)
  })
  $('#block').onchange = (e) => {
    const v = e.target.value
    if (v === 'p') ch().setParagraph().run()
    else ch().setHeading({ level: Number(v[1]) }).run()
  }
  $('#size').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); setSize(parseFloat(e.target.value) || 11) } })
  $('#file').onchange = (e) => { insertImages(editor, [...e.target.files]); e.target.value = '' }

  // Phím tắt thêm
  window.addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey
    if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); actions.link() }
  }, { signal: ac.signal })

  // ----- Dropdown dùng chung -----
  const dd = $('#dropdown')
  function openDropdown (anchor, html, bind) {
    const r = anchor.getBoundingClientRect()
    dd.innerHTML = html; dd.hidden = false
    dd.style.left = Math.max(8, Math.min(r.left, window.innerWidth - dd.offsetWidth - 8)) + 'px'; dd.style.top = r.bottom + 4 + 'px'
    dd.onmousedown = (e) => e.preventDefault()
    bind(dd)
    setTimeout(() => document.addEventListener('mousedown', closeDd, { signal: ac.signal }), 0)
  }
  function menu (anchor, items) {
    openDropdown(anchor, items.map(([t], i) => `<button class="dd-item" data-i="${i}">${esc(t)}</button>`).join(''),
      (el) => el.querySelectorAll('[data-i]').forEach((b) => { b.onclick = () => { closeDd(); items[+b.dataset.i][1]() } }))
  }
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDd() }, { signal: ac.signal })
  function closeDd (e) { if (!e || !dd.contains(e.target)) { dd.hidden = true; document.removeEventListener('mousedown', closeDd) } }
  function palette (anchor, colors, cb) {
    openDropdown(anchor, `<button class="dd-item" data-c="">${t('Không màu / mặc định')}</button><div class="swatches">${colors.map((c) => `<button class="sw" data-c="${c}" style="background:${c}" title="${c}"></button>`).join('')}</div>`,
      (el) => el.querySelectorAll('[data-c]').forEach((b) => b.onclick = () => { cb(b.dataset.c); closeDd() }))
  }
  function tableMenu (anchor) {
    if (!editor.isActive('table')) {
      // lưới chọn kích thước như Google Docs
      let cells = ''
      for (let r = 1; r <= 8; r++) for (let c = 1; c <= 10; c++) cells += `<span class="gc" data-r="${r}" data-c="${c}"></span>`
      openDropdown(anchor, `<div class="grid-label">${t('Chèn bảng')}</div><div class="grid">${cells}</div>`, (el) => {
        const label = $('.grid-label', el)
        el.querySelectorAll('.gc').forEach((g) => {
          g.onmouseenter = () => {
            const R = +g.dataset.r, C = +g.dataset.c
            el.querySelectorAll('.gc').forEach((x) => x.classList.toggle('on', +x.dataset.r <= R && +x.dataset.c <= C))
            label.textContent = `${C} x ${R}`
          }
          g.onclick = () => { ch().insertTable({ rows: +g.dataset.r, cols: +g.dataset.c, withHeaderRow: true }).run(); closeDd() }
        })
      })
      return
    }
    const items = [
      ['addRowBefore', t('Chèn hàng phía trên')], ['addRowAfter', t('Chèn hàng phía dưới')], ['addColumnBefore', t('Chèn cột bên trái')], ['addColumnAfter', t('Chèn cột bên phải')],
      ['deleteRow', t('Xoá hàng')], ['deleteColumn', t('Xoá cột')], ['mergeOrSplit', t('Gộp / tách ô')], ['toggleHeaderRow', t('Bật/tắt hàng tiêu đề')], ['deleteTable', t('Xoá bảng')]
    ]
    openDropdown(anchor, items.map(([c, t]) => `<button class="dd-item" data-t="${c}">${t}</button>`).join(''),
      (el) => el.querySelectorAll('[data-t]').forEach((b) => b.onclick = () => { ch()[b.dataset.t]().run(); closeDd() }))
  }

  // ----- Menu tài liệu -----
  window.savedNotice = () => notice(t('Đã tải về'), t('File nằm trong thư mục Downloads (Tải về) của máy.')) // app gọi trên macOS/Linux
  const download = (name, mime, text) => {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: mime })); a.download = name; a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }
  const fname = () => (meta.get('title') || 'tai-lieu').replace(/[\\/:*?"<>|]+/g, '_')
  $('[data-menu=file]').onclick = (e) => menu(e.currentTarget, [
    [t('In hoặc lưu thành PDF'), () => window.ipc ? window.ipc.postMessage('print') : window.print()],
    [t('Tải về file HTML'), () => download(fname() + '.html', 'text/html', `<!doctype html><meta charset="utf-8"><title>${esc(meta.get('title') || '')}</title><style>body{font-family:Arial;max-width:800px;margin:40px auto;line-height:1.5}img{max-width:100%}table{border-collapse:collapse}td,th{border:1px solid #999;padding:4px 8px}</style><h1>${esc(meta.get('title') || '')}</h1>${editor.getHTML()}`)],
    [t('Tải về file chữ (.txt)'), () => download(fname() + '.txt', 'text/plain', editor.getText({ blockSeparator: '\n\n' }))],
    [t('Đổi tên của tôi'), rename]
  ])

  // ----- Cập nhật trạng thái nút + mục lục + đếm từ -----
  const updateToolbar = () => {
    if (ac.signal.aborted) return
    const is = (n, a) => editor.isActive(n, a)
    const on = { bold: is('bold'), italic: is('italic'), underline: is('underline'), link: is('link'), task: is('taskList'), bullet: is('bulletList'), ordered: is('orderedList'), table: is('table') }
    tb.querySelectorAll('[data-cmd]').forEach((b) => b.classList.toggle('active', !!on[b.dataset.cmd]))
    let blk = 'p'
    for (let l = 1; l <= 4; l++) if (is('heading', { level: l })) blk = 'h' + l
    $('#block').value = blk
    if (document.activeElement !== $('#size')) $('#size').value = curSize()
  }
  let outlineTimer
  const updateOutline = () => {
    if (ac.signal.aborted) return
    clearTimeout(outlineTimer)
    outlineTimer = setTimeout(() => {
      const items = []
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === 'heading') items.push({ level: node.attrs.level, text: node.textContent, pos })
        return node.type.name !== 'heading'
      })
      const nav = $('#outline'); nav.hidden = !items.length // chưa có tiêu đề thì không chiếm chỗ
      nav.innerHTML = items.map((h, i) => `<button class="ol l${h.level}" data-i="${i}">${esc(h.text || t('(trống)'))}</button>`).join('')
      nav.querySelectorAll('[data-i]').forEach((a) => a.onclick = () => {
        const h = items[+a.dataset.i]
        const dom = editor.view.nodeDOM(h.pos)
        dom?.scrollIntoView({ behavior: 'smooth', block: 'start' })
        editor.commands.setTextSelection(h.pos + 1)
      })
      const text = editor.getText()
      $('#count').textContent = t('{n} từ', { n: (text.match(/\S+/g) || []).length })
    }, 200)
  }
  editor.on('selectionUpdate', updateToolbar)
  editor.on('transaction', updateToolbar)
  editor.on('update', updateOutline)
  local?.on('synced', () => { updateOutline(); syncTitle() })
  provider.on('sync', () => { updateOutline(); syncTitle() })
  updateToolbar(); updateOutline(); syncTitle()

  // Tài liệu mới: đặt con trỏ vào ô tên
  provider.once('sync', () => { if (docId === fresh && user.name) titleEl.focus(); fresh = null })

  return () => {
    ac.abort(); clearTimeout(outlineTimer); offStatus()
    provider.awareness.off('change', renderPeople)
    editor.destroy(); provider.destroy(); local?.destroy(); ydoc.destroy()
  }
}

// ---------- Điều hướng bằng hash (không tải lại trang nên không rớt Bluetooth) ----------
let cleanup = null
function route () {
  cleanup?.()
  const m = location.hash.match(/^#\/d\/([a-zA-Z0-9_-]{1,64})$/)
  cleanup = m && (net.mode === 'ws' || net.status.role === 'client') ? renderEditor(m[1]) : renderHome()
}
net.start().then(() => { route(); window.addEventListener('hashchange', route) })

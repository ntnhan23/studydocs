// Trang soạn thảo một tài liệu (TipTap + Yjs)
import { Editor, Extension } from '@tiptap/core'
import { Plugin } from '@tiptap/pm/state'
import { PageFind, mountFind } from './pagefind.js'
import Collaboration, { isChangeOrigin } from '@tiptap/extension-collaboration'
import { CollaborationCaret } from '@tiptap/extension-collaboration-caret'
import Placeholder from '@tiptap/extension-placeholder'
import * as Y from 'yjs'
import { IndexeddbPersistence } from 'y-indexeddb'
import { icon } from './icons.js'
import { net, docDB } from './net.js'
import { rememberPdfs } from './pdfindex.js'
import { prefs, profileId, t } from './prefs.js'
import { isViewer } from './page-lock.js'
import { $, esc, hex, user, initial, dialog, notice, askName, onRename, popover, menu, closePopover, printDocument } from './util.js'
import { lib, newPageId, setMeta, askLabels } from './lib.js'
import { caretSwitches } from './carets.js'
import { authorColors } from './authors.js'
import { contentExtensions } from './schema.js'
import { QuickInsert, insertables, toText, toHTML } from './blocks.js'
import { insertMath } from './math.js'
import { roomState, transferText, takeJump, takeFresh, toggleSide, drawBack } from './app.js'
import { shake, repaint, glideCarets, TICK, SPIN } from './motion.js'
import { storeImage, adoptImages, gatherImages, settleImages } from './images.js'
import { validFile } from './files.js'
import { openHistory } from './history.js'
import { toMarkdown } from './markdown.js'
import { openBoard, boardElements, boardSVG, boardPNG } from './board.js'
import { attachFiles } from './pdf.js'
import { comments } from './comments.js'
import { wantNarrow, narrowTyping } from './narrow.js'
import PACKED_FONTS from './fonts.json'

async function insertImages (editor, files, pos) {
  for (const f of files) {
    if (!f.type.startsWith('image/')) continue
    try {
      const attrs = await storeImage(f)
      if (editor.isDestroyed || !editor.isEditable) return
      // ảnh vừa chèn đang được chọn: ảnh kế tiếp phải nằm sau nó chứ không thay nó
      const sel = editor.state.selection; const at = pos ?? (sel.node ? sel.to : { from: sel.from, to: sel.to })
      editor.chain().focus().insertContentAt(typeof at === 'number' ? Math.min(at, editor.state.doc.content.size) : at, { type: 'image', attrs }).run()
      if (pos != null) pos++
    } catch (e) { await notice(t('Chưa chèn được ảnh'), t(e.message)) }
  }
}
// Dán từ Word/Excel có cả chữ lẫn ảnh chụp của chính nó: ưu tiên chữ. Chỉ lấy ảnh khi không có chữ.
function imagesToPaste (data) {
  const files = [...(data?.files || [])].filter((f) => f.type.startsWith('image/'))
  if (!files.length) return []
  const html = data.getData('text/html')
  if (!html) return files
  const body = new DOMParser().parseFromString(html, 'text/html').body
  // Clipboard có thể kèm bản bitmap của ảnh thu nhỏ. Giữ mã tệp từ HTML khi chép trong app.
  return body.textContent.trim() || [...body.querySelectorAll('img[data-file]')].some((i) => validFile(i.dataset.file)) ? [] : files
}
// Ảnh trỏ ra ngoài mạng không tải được (app không dùng mạng) nên bỏ khi dán
function dropRemoteImages (html) {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  doc.querySelectorAll('img').forEach((i) => { if (!(i.getAttribute('src') || '').startsWith('data:image/') && !validFile(i.dataset.file)) i.remove() })
  return doc.body.innerHTML
}

// Phông gói sẵn (fonts.json) máy nào cũng có; phông dưới đây tuỳ máy, thiếu thì trình duyệt tự thay
const SYSTEM_FONTS = ['Arial', 'Times New Roman', 'Georgia', 'Verdana', 'Tahoma', 'Courier New', 'Comic Sans MS']
// Phông mặc định của trang là lựa chọn riêng của máy này (Cài đặt hoặc menu phông); chữ đã đặt phông riêng thì giữ nguyên
export const ALL_FONTS = [{ name: 'Be Vietnam Pro' }, ...PACKED_FONTS, ...SYSTEM_FONTS.map((name) => ({ name, system: true }))]
// Dán không định dạng. Trên macOS phím Cmd+Shift+V do menu của app bắt: app gọi plainPaste() rồi mới
// ra lệnh dán, nên trang biết lần dán sắp tới phải bỏ định dạng. Windows và Linux thì tự có phím này.
let plainUntil = 0
window.plainPaste = () => { plainUntil = Date.now() + 1500; window.ipc?.postMessage('paste-plain') }

const pageFont = () => ALL_FONTS.some((f) => f.name === prefs.font) ? prefs.font : 'Be Vietnam Pro'
const TEXT_COLORS = ['#000000', '#434343', '#666666', '#999999', '#cccccc', '#ffffff', '#e6194b', '#f58231', '#ffe119', '#3cb44b', '#4363d8', '#911eb4', '#c5221f', '#b45f06', '#bf9000', '#38761d', '#1155cc', '#741b47']
const HL_COLORS = ['#fff475', '#ccff90', '#a7ffeb', '#cbf0f8', '#aecbfa', '#d7aefb', '#fdcfe8', '#f28b82', '#fbbc04', '#e8eaed']

/// Tạo một trang trống có sẵn tên (khi gõ [[Tên chưa có]]); trả về mã trang
/// Tạo trang mà không mở nó. fill(ydoc) điền sẵn nội dung.
export function createPage (title, subject, fill = null, id = newPageId()) {
  const ydoc = new Y.Doc(); const m = ydoc.getMap('meta')
  ydoc.transact(() => { m.set('creator', profileId); m.set('title', title); if (subject) m.set('subject', subject); if (user.name) m.set('by', user.name); fill?.(ydoc) })
  publishPage(id, ydoc)
  return id
}

export function publishPage (id, ydoc) {
  const p = net.provider(id, ydoc)
  const done = () => { if (net.busy()) return setTimeout(done, 1000); p.destroy(); ydoc.destroy(); lib.load() } // chờ gửi xong
  p.once('sync', () => setTimeout(done, 1500))
}

/// Đổi tên một trang mà không mở nó. Chờ đồng bộ xong mới ghi tên, để tên mới chắc chắn đè lên tên cũ.
export function renamePage (id, title) {
  return new Promise((resolve, reject) => {
    const ydoc = new Y.Doc(); const p = net.provider(id, ydoc)
    const stop = () => { p.destroy(); ydoc.destroy(); lib.load() }
    const late = setTimeout(() => { stop(); reject(new Error(t('Chưa đổi được tên trang. Thử lại sau.'))) }, 10000)
    p.once('sync', () => {
      clearTimeout(late)
      const meta = ydoc.getMap('meta')
      if (isViewer(meta)) { stop(); return reject(new Error(t('Trang đang bị khoá nên chưa đổi tên được.'))) }
      meta.set('title', title)
      const done = () => { if (net.busy()) return setTimeout(done, 1000); stop(); resolve() } // chờ gửi xong
      setTimeout(done, 1500)
    })
  })
}

export function renderEditor (docId, view, sendPage) {
  const ydoc = new Y.Doc()
  const meta = ydoc.getMap('meta')
  // App Rust tự lưu xuống ổ cứng. Chỉ khi mở thẳng file HTML mới cần bản sao trong trình duyệt.
  const local = net.mode === 'ble' ? new IndexeddbPersistence(docDB(docId), ydoc) : null
  const provider = net.provider(docId, ydoc)
  const ac = new AbortController() // gỡ mọi trình nghe toàn cục khi rời trang

  view.className = 'doc-view'
  view.innerHTML = `
    <div class="doc-head">
      <button class="btn go-back" id="doc-back">${icon('back')}<span></span></button>
      <button class="icon-btn" id="fold" aria-label="${t('Ẩn/hiện thanh bên')}" title="${t('Ẩn/hiện thanh bên')}">${icon('side')}</button>
      <p class="crumb" id="crumb"></p>
      <span id="status" class="status" role="status"></span>
      <span id="transfer" class="transfer" hidden><span id="transfer-text"></span><progress id="transfer-bar" max="100"></progress></span>
      <div id="people" class="people"></div>
      <button class="btn" id="page-lock" hidden>${icon('lock', 16)}<span></span></button>
      <button class="icon-btn" id="carets" aria-label="${t('Con trỏ của người khác')}" title="${t('Con trỏ của người khác')}">${icon('cursor', 20)}</button>
      <button class="icon-btn" data-menu="file" aria-label="${t('Tuỳ chọn tài liệu')}" title="${t('Tuỳ chọn tài liệu')}">${icon('more', 20)}</button>
    </div>
    <div id="lock-note" role="status" hidden></div>
    <div class="toolbar" id="toolbar" role="toolbar" aria-label="${t('Định dạng')}"></div>
    <div class="workspace">
      <nav class="outline" aria-label="${t('Mục lục')}"><div id="outline" hidden></div></nav>
      <div class="canvas">
        <div class="paper" data-drop="${t('Thả ảnh hoặc tệp vào đây')}">
          <input id="title" class="doc-title" placeholder="${t('Chưa đặt tên')}" aria-label="${t('Tên trang')}" spellcheck="false" autocomplete="off">
          <div class="tags" id="tags"></div>
          <div id="page" style="position:relative"></div>
        </div><p class="count" id="count"></p>
        <div id="backlinks" hidden></div>
      </div>
      <aside class="aside"><div id="comments" hidden></div><div id="related" hidden></div></aside>
      <div class="authors" hidden></div>
    </div>
    <input type="file" id="file" accept="image/*" multiple hidden>`

  $('#fold').onclick = toggleSide
  const authors = authorColors(ydoc, $('.authors'))
  const editor = new Editor({
    element: $('#page'),
    extensions: [
      ...contentExtensions(() => editor),
      PageFind,
      // Chặn cả lệnh từ hộp thoại mở trước lúc khoá. Vẫn nhận nội dung Yjs và vùng chọn.
      Extension.create({
        name: 'pageLock',
        addProseMirrorPlugins: () => [new Plugin({
          filterTransaction: tr => !tr.docChanged || !isViewer(meta) || isChangeOrigin(tr)
        })]
      }),
      Collaboration.configure({ document: ydoc, field: 'content' }),
      authors.extension,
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
      QuickInsert.configure({ docId, actions: () => actions, createPage: (name) => createPage(name, labels().subject) }),
      Placeholder.configure({ placeholder: t('Ghi ở đây. Gõ / để chèn nhanh, [[ để liên kết trang.') })
    ],
    editorProps: {
      attributes: { class: 'prose', spellcheck: 'false', autocorrect: 'off', autocapitalize: 'off', 'aria-label': t('Nội dung tài liệu') },
      transformPastedHTML: dropRemoteImages,
      handleDOMEvents: {
        // Ctrl/Cmd + Shift + V: dán chữ trơn, bỏ hết định dạng của nơi chép
        keydown (view, e) { if ((e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === 'v') plainUntil = Date.now() + 1500; return false },
        paste (view, e) {
          if (Date.now() > plainUntil) return false
          plainUntil = 0
          const text = e.clipboardData?.getData('text/plain')
          if (!text) return false
          e.preventDefault()
          view.pasteText(text, e)
          return true
        }
      },
      handlePaste (view, event) {
        const files = imagesToPaste(event.clipboardData)
        if (!files.length) return false
        event.preventDefault()
        insertImages(editor, files, null)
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
  mountFind(editor, view, ac.signal)

  // ----- Ảnh đang chèn: khung "thả vào đây" -----
  const paper = $('.paper'); let overs = 0
  const hasFiles = (e) => editor.isEditable && [...(e.dataTransfer?.types || [])].includes('Files')
  paper.addEventListener('dragenter', (e) => { if (hasFiles(e)) { overs++; paper.classList.add('dropping') } })
  paper.addEventListener('dragleave', (e) => { if (hasFiles(e) && --overs <= 0) { overs = 0; paper.classList.remove('dropping') } })
  paper.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault() })
  paper.addEventListener('drop', (e) => {
    overs = 0; paper.classList.remove('dropping')
    if (hasFiles(e) && !e.defaultPrevented) { e.preventDefault(); const files = [...e.dataTransfer.files]; insertImages(editor, files, null); attachFiles(editor, files.filter((f) => !f.type.startsWith('image/'))) } // thả ngoài vùng chữ
  })
  const glide = glideCarets($('#page')); editor.on('transaction', glide)
  const offNarrow = wantNarrow() ? narrowTyping(editor) : () => {} // gõ tiếng Việt trên Mac: xem narrow.js

  // ----- Tiêu đề đồng bộ -----
  const titleEl = $('#title')
  const labels = () => ({ id: docId, subject: String(meta.get('subject') || ''), tags: [...meta.keys()].filter((k) => k.startsWith('tag:')).map((k) => k.slice(4)).sort() })
  const drawLabels = () => {
    const { subject, tags } = labels(); const name = esc(subject || t('Chưa xếp môn'))
    $('#crumb').innerHTML = `<a href="${esc(subject ? '#/m/' + encodeURIComponent(subject) : '#/all')}"><i class="chip ${lib.chalk(subject)}"></i><span>${subject ? name : t('Thư viện')}</span></a> / <span>${esc(meta.get('title') || t('Chưa đặt tên'))}</span>`
    drawBack()
    const html = `<button class="tag subject ${lib.chalk(subject)}">${name}</button>${tags.map((x) => `<button class="tag">#${esc(x)}</button>`).join('')}<button class="tag">+ ${t('Môn, thẻ')}</button>`
    const box = $('#tags'); if (box.shown !== html) { box.shown = html; repaint(box, html) }
  }
  $('#tags').onclick = (e) => { if (e.target.closest('button')) askLabels(labels()) }
  const offLib = lib.onChange(() => { drawLabels(); drawRelated() })
  const syncTitle = (_, txn) => {
    if (ac.signal.aborted) return
    const local = txn?.local // chính mình đang gõ
    const title = meta.get('title') || ''
    if (titleEl.value !== title && !(local && document.activeElement === titleEl)) titleEl.value = title
    document.title = (title || t('Chưa đặt tên')) + ' | StudyDocs'
    drawLabels()
  }
  meta.observe(syncTitle)
  titleEl.addEventListener('input', () => { if (!titleEl.readOnly) meta.set('title', titleEl.value) })
  titleEl.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return
    e.preventDefault()
    if (isBoard) return titleEl.blur()
    const first = editor.view.dom.querySelector('p[data-hint]')
    editor.view.focus()
    editor.commands.setTextSelection(first ? editor.view.posAtDOM(first, 0) : 1)
  })
  titleEl.addEventListener('blur', () => syncTitle())

  // ----- Người sửa cuối (hiện ở thư viện), ghi tối đa mỗi phút một lần cho đỡ tốn sóng -----
  let signed = 0
  const sign = (update, origin, d, txn) => {
    if (!txn.local || origin === 'by' || origin === 'tep' || origin === 'vote' || !user.name || Date.now() - signed < 60000) return
    signed = Date.now()
    if (meta.get('by') !== user.name) queueMicrotask(() => ydoc.transact(() => meta.set('by', user.name), 'by'))
  }
  ydoc.on('update', sign)

  // ----- Ảnh kiểu cũ nằm trong tài liệu: đưa ra kho tệp -----
  const adopt = adoptImages(ydoc); let adoptTimer
  const adoptSoon = () => { clearTimeout(adoptTimer); adoptTimer = setTimeout(adopt, 700) }
  ydoc.on('update', adoptSoon); provider.once('sync', adoptSoon)

  // ----- Bài cùng môn hoặc cùng thẻ -----
  const drawRelated = () => {
    if (ac.signal.aborted) return
    const { subject, tags } = labels()
    const list = lib.docs.filter((d) => d.id !== docId).map((d) => [(subject && d.subject === subject) + (d.tags || []).filter((x) => tags.includes(x)).length * 2, d]).filter(([n]) => n).sort((a, b) => b[0] - a[0]).slice(0, 8)
    $('#related').hidden = !list.length
    $('#related').innerHTML = `<h2>${t('Trang liên quan')}</h2>` + list.map(([, d]) => `<a href="#/d/${esc(d.id)}" title="${esc(d.title || '')}">${esc(d.title || t('Chưa đặt tên'))}</a>`).join('')
    const from = lib.docs.filter((d) => d.links?.includes(docId) && d.id !== docId); const html = `<h2>${t('Được nhắc tới ở')}</h2>` + from.map((d) => `<a href="#/d/${esc(d.id)}"><i class="chip ${lib.chalk(d.subject)}"></i>${esc(d.title || t('Chưa đặt tên'))}</a>`).join('')
    const box = $('#backlinks'); box.hidden = !from.length; if (box.shown !== html) { box.shown = html; box.innerHTML = html }
  }

  // ----- Trạng thái -----
  const statusEl = $('#status')
  const lockButton = $('#page-lock'); const note = $('#lock-note')
  const canLock = () => net.status.role === 'host' || meta.get('creator') === profileId
  lockButton.onclick = () => {
    if (!canLock()) return
    if (meta.has('pageLock')) meta.delete('pageLock')
    else meta.set('pageLock', { id: profileId, host: net.status.role === 'host' })
  }
  const drawLock = () => {
    if (ac.signal.aborted) return
    const lock = meta.get('pageLock'); const reading = isViewer(meta)
    lockButton.hidden = !canLock()
    const label = lock ? t('Mở khoá') : t('Khoá: chỉ xem')
    if (lockButton.lastElementChild.textContent !== label) lockButton.lastElementChild.textContent = label
    lockButton.classList.toggle('primary', !!lock)
    if (lock) note.textContent = lock.host ? t('Chủ phòng đang khoá trang này') : t('Người tạo đang khoá trang này')
    note.hidden = !reading
    if (titleEl.readOnly === reading) return
    titleEl.readOnly = reading
    $('#toolbar').hidden = reading
    $('#tags').inert = reading
    if (reading) { closePopover(); paper.classList.remove('dropping'); overs = 0 }
    editor.setEditable(!reading, false)
  }
  // Yjs báo meta trước khi cập nhật phần chữ. Chờ TipTap nhận hết cùng giao dịch
  // rồi mới đổi editable để không ghi ngược nội dung cũ khi mở trang.
  meta.observe(e => {
    if (e.keysChanged.has('pageLock') || e.keysChanged.has('creator')) queueMicrotask(drawLock)
  })
  let wasConnected = false
  const drawStatus = () => {
    if (ac.signal.aborted) return // đã rời trang, kết nối mới đóng xong
    const s = net.status
    lockButton.hidden = !canLock()
    wasConnected ||= provider.wsconnected
    let cls = ''; let text = t('Đang mở...')
    if (!s.alive || (s.role === 'host' && s.ble === 'error') || (s.role === 'client' && !s.connected)) ({ cls, text } = roomState(s))
    else if (s.saveError || s.fileError || s.backupError) { cls = 'bad'; text = t('Không lưu được tệp xuống ổ cứng') }
    else if (!provider.wsconnected && provider.shouldConnect && (wasConnected || provider.wsUnsuccessfulReconnects > 0)) { cls = 'bad'; text = t('Đã mất kết nối với app.') }
    else if (provider.wsconnected && provider.synced) { cls = 'ok'; text = s.role === 'none' || privatePage() ? t('Đã lưu trên máy này') : t('Đã lưu, đang ghi chung') }
    const p = transferText(s); const face = cls + (p ? '+' : '') + text
    if (statusEl.face !== face) { // vòng xoay khi đang mở hoặc đang gửi, xong thì vẽ dấu tick, mất nối thì lắc một cái
      const lost = cls === 'bad' && statusEl.face && !statusEl.face.startsWith('bad')
      statusEl.face = face; statusEl.innerHTML = (cls === 'bad' ? '' : cls === 'ok' && !p ? TICK : SPIN) + `<span>${esc(text)}</span>`; if (lost) shake(statusEl)
    }
    statusEl.className = 'status ' + cls
    $('#transfer').hidden = !p
    if (p) { $('#transfer-text').textContent = p.text; $('#transfer-bar').value = p.value }
  }
  function privatePage () { return net.status.connected && lib.docs.some(d => d.local && !d.sending && d.id === docId) }
  provider.on('status', drawStatus); provider.on('sync', drawStatus)
  const offStatus = net.onStatus(drawStatus); drawStatus(); drawLock()

  // ----- Người đang mở -----
  const rename = askName
  const offRename = onRename(() => { if (!editor.isDestroyed) editor.commands.updateUser({ name: user.name, color: user.color }) })
  const renderPeople = () => {
    if (ac.signal.aborted) return
    const html = [...provider.awareness.getStates()].filter(([, s]) => s.user)
      .sort(([a], [b]) => (a === ydoc.clientID) - (b === ydoc.clientID))
      .map(([id, s]) => {
        const color = hex(s.user.color); const name = esc(s.user.name || t('Không tên'))
        return id === ydoc.clientID
          ? `<button class="avatar" data-me style="background:${color}" title="${t('{name} (bạn). Bấm để đổi tên', { name })}">${esc(initial(s.user.name))}</button>`
          : `<span class="avatar" style="background:${color}" title="${name}">${esc(initial(s.user.name))}</span>`
      }).join('')
    const box = $('#people'); if (box.shown !== html) { box.shown = html; repaint(box, html) }
  }
  $('#people').onclick = (e) => { if (e.target.closest('[data-me]')) rename() }
  provider.awareness.on('change', renderPeople); renderPeople()

  // Gói vị trí cuối có thể rơi dù chữ đã được đồng bộ lại. Gửi nhắc một lần
  // khi ngừng gõ, kể cả khi vừa rời vùng soạn thảo (cursor = null).
  let cursorTimer
  const repeatCursor = (_, origin) => {
    if (origin !== 'local') return
    clearTimeout(cursorTimer)
    cursorTimer = setTimeout(() => {
      const state = provider.awareness.getLocalState()
      // Cùng trạng thái chỉ tăng đồng hồ và phát update, không lặp lại change.
      if (state && 'cursor' in state) provider.awareness.setLocalState(state)
    }, 1000)
  }
  provider.awareness.on('change', repeatCursor)

  // ----- Bật/tắt con trỏ của người khác -----
  const readersHere = () => [...new Map([...provider.awareness.getStates()].filter(([id, s]) => s.user && id !== ydoc.clientID).map(([, s]) => [s.user.name || '', { name: s.user.name || '', color: s.user.color }])).values()]
  const drawCarets = () => {
    if (ac.signal.aborted) return
    $('#carets').classList.toggle('off', !prefs.carets.on)
    const box = $('#caret-menu'); if (box) caretSwitches(box, readersHere(), t('Chưa có ai khác mở tài liệu này.'), drawCarets)
  }
  $('#carets').onclick = (e) => popover(e.currentTarget, '<div id="caret-menu" class="caret-menu switches"></div>', drawCarets)
  provider.awareness.on('change', drawCarets); drawCarets()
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
    `<button class="font" data-cmd="font" title="${t('Phông chữ')}" aria-label="${t('Phông chữ')}"><span id="font-name"></span></button>`,
    `<input id="size" class="size" inputmode="numeric" aria-label="${t('Cỡ chữ')}" title="${t('Cỡ chữ, gõ số rồi Enter')}">`, SEP,
    B('bold', 'bold', t('Đậm (Ctrl+B)')), B('italic', 'italic', t('Nghiêng (Ctrl+I)')), B('underline', 'underline', t('Gạch chân (Ctrl+U)')),
    B('color', 'color', t('Màu chữ')), B('highlight', 'highlight', t('Tô sáng')), SEP,
    B('bullet', 'bullet', t('Danh sách chấm')), B('ordered', 'numbered', t('Danh sách số')), B('task', 'checklist', t('Việc cần làm')), B('align', 'alignLeft', t('Căn lề')), SEP,
    B('insert', 'plus', t('Chèn')), B('image', 'image', t('Chèn ảnh (hoặc Ctrl+V)')), B('table', 'table', t('Bảng')), B('link', 'link', t('Liên kết (Ctrl+Shift+K)')), B('math', 'formula', t('Công thức LaTeX')), SEP,
    B('comment', 'chat', t('Bình luận')), B('more', 'more', t('Định dạng khác'))
  ].join('')

  // Đo cả các nút đang ẩn, bỏ dần từ ít dùng nhất. Chỉ giữ vạch giữa hai nhóm còn nút.
  const controls = [...tb.children]
  const priority = ['math', 'link', 'table', 'image', 'align', 'highlight', 'color', 'task', 'size', 'font', 'comment', 'ordered', 'bullet', 'underline', 'italic', 'block', 'bold', 'redo', 'undo']
  const byKey = new Map(controls.map(el => [el.dataset.cmd || el.id, el]))
  const fitToolbar = () => {
    if (!tb.clientWidth) return
    for (const el of controls) el.hidden = false
    const style = getComputedStyle(tb)
    const gap = parseFloat(style.columnGap)
    const limit = tb.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
    const widths = controls.map(el => {
      const css = getComputedStyle(el)
      return el.offsetWidth + parseFloat(css.marginLeft) + parseFloat(css.marginRight)
    })
    for (const key of [...priority, null]) {
      let width = 0; let sep = null
      controls.forEach((el, i) => {
        if (el.classList.contains('sep')) { el.hidden = true; sep = i; return }
        if (el.hidden) return
        if (width && sep != null && widths[sep]) { controls[sep].hidden = false; width += widths[sep] + gap }
        sep = null
        width += widths[i] + (width ? gap : 0)
      })
      if (width <= limit || !key) break
      byKey.get(key).hidden = true
    }
  }
  const sizing = new ResizeObserver(fitToolbar)
  sizing.observe(view)
  document.fonts.ready.then(fitToolbar)

  const ch = () => editor.chain().focus()
  const listType = () => editor.isActive('taskItem') ? 'taskItem' : 'listItem'
  const curSize = () => parseFloat(editor.getAttributes('textStyle').fontSize) || 11
  const setSize = (pt) => { pt = Math.max(6, Math.min(96, Math.round(pt))); ch().setFontSize(pt + 'pt').run() }

  const actions = {
    comment: comments(editor, ydoc, docId, ac.signal, readersHere),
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
    math: () => insertMath(editor),
    insert: (btn) => menu(btn, insertables(actions).filter((x) => x.main).map((x) => [x.name, () => x.run(editor)])),
    font: (btn) => fontMenu(btn),
    table: (btn) => tableMenu(btn),
    align: (btn) => menu(btn, [[t('Căn trái'), 'left'], [t('Căn giữa'), 'center'], [t('Căn phải'), 'right'], [t('Căn đều hai bên'), 'justify']].map(([t, v]) => [t, () => {
      // ảnh đang được chọn: căn cả tấm ảnh, không phải dòng chữ
      if (editor.state.selection.node?.type.name === 'image') ch().updateAttributes('image', { align: v === 'center' || v === 'right' ? v : null }).run()
      else ch().setTextAlign(v).run()
    }])),
    task: () => ch().toggleTaskList().run(),
    bullet: () => ch().toggleBulletList().run(),
    ordered: () => ch().toggleOrderedList().run(),
    block: (btn) => menu(btn, [...$('#block').options].map(o => [o.text, () => setBlock(o.value)])),
    size: async () => {
      const r = await dialog({ title: t('Cỡ chữ'), fields: [{ name: 'size', label: t('Cỡ chữ'), value: String(curSize()) }] })
      if (r) setSize(parseFloat(r.size) || 11)
    },
    more: (btn) => menu(btn, [
      ...controls.filter(el => el.hidden && !el.classList.contains('sep')).map(el =>
        [el.getAttribute('aria-label'), () => actions[el.dataset.cmd || el.id](btn)]),
      [t('Gạch ngang chữ'), () => ch().toggleStrike().run()],
      [t('Chỉ số trên (x²)'), () => ch().toggleSuperscript().run()],
      [t('Chỉ số dưới (H₂O)'), () => ch().toggleSubscript().run()],
      [t('Trích dẫn'), () => ch().toggleBlockquote().run()],
      [t('Đường kẻ ngang'), () => ch().setHorizontalRule().run()],
      [t('Thụt vào (trong danh sách)'), () => ch().sinkListItem(listType()).run()],
      [t('Thụt ra (trong danh sách)'), () => ch().liftListItem(listType()).run()],
      [t('Chèn ngày giờ'), () => ch().insertContent(new Date().toLocaleString(prefs.locale)).run()],
      [t('Xoá định dạng'), () => ch().unsetAllMarks().clearNodes().run()]
    ])
  }
  tb.addEventListener('mousedown', (e) => { if (e.target.closest('button')) e.preventDefault() }) // giữ vùng chọn
  tb.addEventListener('click', (e) => {
    const b = e.target.closest('[data-cmd]'); if (!b) return
    actions[b.dataset.cmd]?.(b)
  })
  $('#block').onchange = (e) => setBlock(e.target.value)
  function setBlock (v) {
    if (v === 'p') ch().setParagraph().run()
    else ch().setHeading({ level: Number(v[1]) }).run()
  }
  $('#size').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); setSize(parseFloat(e.target.value) || 11) } })
  $('#file').onchange = (e) => { insertImages(editor, [...e.target.files], null); e.target.value = '' }

  // Phím tắt thêm
  window.addEventListener('keydown', (e) => {
    if ($('#app').inert) return
    const mod = e.ctrlKey || e.metaKey
    if (mod && e.altKey && e.code === 'KeyM' && !isBoard) { e.preventDefault(); actions.comment() }
    if (mod && !e.shiftKey && e.key.toLowerCase() === 'p' && !isBoard) { e.preventDefault(); print() }
    if (editor.isEditable && mod && e.shiftKey && e.key.toLowerCase() === 'k') { e.preventDefault(); actions.link() }
  }, { signal: ac.signal })

  function fontMenu (anchor) {
    const it = (f, kind) => `<button class="dd-item" data-f="${esc(f)}" style="font-weight:400;font-family:'${f}'${kind ? ',' + kind : ''}">${esc(f)}</button>`
    const base = pageFont()
    popover(anchor, `<button class="dd-item" data-f="" style="font-weight:400;font-family:'${base}'">${esc(base)} (${t('mặc định')})</button><button class="dd-item" data-default>${t('Đổi phông mặc định')}</button><hr>${ALL_FONTS.filter((f) => f.name !== base && !f.system).map((f) => it(f.name, f.kind)).join('')}<div class="grid-label">${t('Phông của máy, máy khác có thể không có')}</div>${SYSTEM_FONTS.filter((f) => f !== base).map((f) => it(f)).join('')}`,
      (el) => {
        el.querySelectorAll('[data-f]').forEach((b) => { b.onclick = () => { closePopover(); b.dataset.f ? ch().setFontFamily(b.dataset.f).run() : ch().unsetFontFamily().run() } })
        $('[data-default]', el).onclick = () => { closePopover(); menu(anchor, ALL_FONTS.map((f) => [f.name + (f.name === base ? ' ✓' : ''), () => { prefs.setFont(f.name); updateToolbar() }])) }
      })
  }
  function palette (anchor, colors, cb) {
    popover(anchor, `<button class="dd-item" data-c="">${t('Không màu / mặc định')}</button><div class="swatches">${colors.map((c) => `<button class="sw" data-c="${c}" style="background:${c}" title="${c}"></button>`).join('')}</div>`,
      (el) => el.querySelectorAll('[data-c]').forEach((b) => b.onclick = () => { cb(b.dataset.c); closePopover() }))
  }
  function tableMenu (anchor) {
    if (!editor.isActive('table')) {
      // lưới chọn kích thước như Google Docs
      let cells = ''
      for (let r = 1; r <= 8; r++) for (let c = 1; c <= 10; c++) cells += `<span class="gc" data-r="${r}" data-c="${c}"></span>`
      popover(anchor, `<div class="grid-label">${t('Chèn bảng')}</div><div class="grid">${cells}</div>`, (el) => {
        const label = $('.grid-label', el)
        el.querySelectorAll('.gc').forEach((g) => {
          g.onmouseenter = () => {
            const R = +g.dataset.r, C = +g.dataset.c
            el.querySelectorAll('.gc').forEach((x) => x.classList.toggle('on', +x.dataset.r <= R && +x.dataset.c <= C))
            label.textContent = `${C} x ${R}`
          }
          g.onclick = () => { ch().insertTable({ rows: +g.dataset.r, cols: +g.dataset.c, withHeaderRow: true }).run(); closePopover() }
        })
      })
      return
    }
    const items = [
      ['addRowBefore', t('Chèn hàng phía trên')], ['addRowAfter', t('Chèn hàng phía dưới')], ['addColumnBefore', t('Chèn cột bên trái')], ['addColumnAfter', t('Chèn cột bên phải')],
      ['deleteRow', t('Xoá hàng')], ['deleteColumn', t('Xoá cột')], ['mergeOrSplit', t('Gộp / tách ô')], ['toggleHeaderRow', t('Bật/tắt hàng tiêu đề')], ['deleteTable', t('Xoá bảng')]
    ]
    popover(anchor, items.map(([c, t]) => `<button class="dd-item" data-t="${c}">${t}</button>`).join(''),
      (el) => el.querySelectorAll('[data-t]').forEach((b) => b.onclick = () => { ch()[b.dataset.t]().run(); closePopover() }))
  }

  // ----- Menu tài liệu -----
  window.savedNotice = () => notice(t('Đã tải về'), t('File nằm trong thư mục Downloads (Tải về) của máy.')) // app gọi trên macOS/Linux
  const download = (name, mime, text) => {
    const a = document.createElement('a'); a.href = URL.createObjectURL(text instanceof Blob ? text : new Blob([text], { type: mime })); a.download = name; a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }
  const fname = () => (meta.get('title') || 'tai-lieu').replace(/[\\/:*?"<>|]+/g, '_')
  // ảnh của mọi bảng vẽ trong trang, để kèm vào file xuất ra
  const pics = async () => { const out = {}; const ids = []; editor.state.doc.descendants((n) => { if (n.type.name === 'board') ids.push(n.attrs.bid) }); for (const id of ids) out[id] = await boardSVG(boardElements(ydoc, id)); return out }
  const exportAs = (f) => async () => { try { const photos = await gatherImages(editor.state.doc); if (photos) f(await pics(), photos) } catch (e) { console.error(e); notice(t('Chưa làm được'), t('Không mở được bảng vẽ.')) } }
  const print = async () => {
    const photos = await gatherImages(editor.state.doc)
    if (!photos || ac.signal.aborted) return
    const restore = await settleImages($('#page'), photos)
    if (ac.signal.aborted) return restore()
    window.addEventListener('afterprint', restore, { once: true, signal: ac.signal })
    printDocument()
  }
  const boardMenu = () => [
    [t('Tải ảnh PNG'), async () => { const els = boardElements(ydoc, 'main'); if (els.length) download(fname() + '.png', '', await boardPNG(els)); else notice(t('Bảng trắng'), t('Bảng còn trống, chưa có gì để tải.')) }],
    [t('Tải ảnh SVG'), async () => { const svg = await boardSVG(boardElements(ydoc, 'main')); if (svg) download(fname() + '.svg', 'image/svg+xml', svg); else notice(t('Bảng trắng'), t('Bảng còn trống, chưa có gì để tải.')) }]
  ]
  $('[data-menu=file]').onclick = (e) => menu(e.currentTarget, [
    ...(privatePage() ? [[t('Đưa vào phòng'), () => sendPage(docId, provider.synced ? ydoc : null)]] : []),
    ...(isBoard ? boardMenu() : pageMenu()),
    ...(titleEl.readOnly ? [] : [[t('Đổi tên trang'), () => { titleEl.focus(); titleEl.select() }]]),
    ...(editor.isEditable ? [[t('Môn học và thẻ'), () => askLabels(labels())]] : []),
    [meta.get('pin') ? t('Bỏ ghim') : t('Ghim'), () => setMeta(docId, { pin: !meta.get('pin') })],
    ...(net.hasHistory() ? [[t('Lịch sử phiên bản'), () => openHistory({ docId, editor, ydoc })]] : []),
    [t('Đổi tên của tôi'), rename]
  ])
  const pageMenu = () => [
    [t('Tô màu theo người viết'), authors.toggle, authors.enabled],
    [t('In hoặc lưu thành PDF (.pdf)'), print],
    [t('Tải về file Markdown (.md)'), exportAs((p, photos) => download(fname() + '.md', 'text/markdown', toMarkdown(editor.state.doc, { title: meta.get('title') || '', ...labels(), ydoc }, p, photos)))],
    [t('Tải về file HTML (.html)'), exportAs((p, photos) => download(fname() + '.html', 'text/html', `<!doctype html><meta charset="utf-8"><title>${esc(meta.get('title') || '')}</title><style>body{font-family:Arial;max-width:800px;margin:40px auto;line-height:1.5}img{max-width:100%}table{border-collapse:collapse}td,th{border:1px solid #999;padding:4px 8px}[data-type=callout],[data-type=flashcard]{border:1px solid #999;border-radius:8px;padding:8px 14px;margin:14px 0}pre{background:#f4f4f4;padding:10px;overflow:auto}</style><h1>${esc(meta.get('title') || '')}</h1>${toHTML(editor, p, photos)}`))],
    [t('Tải về file chữ (.txt)'), () => download(fname() + '.txt', 'text/plain', toText(editor))]
  ]

  // ----- Trang loại "Bảng trắng": cả trang là một bảng vẽ -----
  let isBoard = false; let closeBoard = null
  const asBoard = () => {
    if (isBoard || meta.get('kind') !== 'board' || ac.signal.aborted) return
    isBoard = true; view.classList.add('board-view')
    const head = document.createElement('div'); head.className = 'board-title'; head.append(titleEl, $('#tags')); $('.doc-head').after(head)
    const host = document.createElement('div'); $('.workspace').append(host); closeBoard = openBoard(host, { ydoc, provider, id: 'main' })
  }
  meta.observe(asBoard); asBoard()

  // ----- Đến từ tra cứu: cuộn tới đoạn tìm thấy (chờ tối đa 15 giây cho nội dung về tới) -----
  const doJump = async () => {
    const want = takeJump(docId); if (!want) return
    for (let i = 0; i < 75 && !ac.signal.aborted; i++, await new Promise((resolve) => setTimeout(resolve, 200))) {
      if (!provider.synced && !(want.file && local?.synced)) continue
      const inFile = want.file || want.page
      let n = 0; let pos = null // thứ tự khối trùng với core/src/library.rs
      editor.state.doc.descendants((node, p) => {
        if (pos != null) return false
        if (inFile) {
          if (node.type.name === 'file' && (want.file ? node.attrs.file === want.file : node.attrs.pages >= want.page)) pos = p
        } else if (['paragraph', 'heading', 'codeBlock', 'blockMath'].includes(node.type.name) && n++ === want.block) pos = p
        return pos == null
      })
      if (pos == null) continue
      const el = editor.view.nodeDOM(pos); const flash = document.createElement('div'); flash.className = 'flash'
      if (editor.state.doc.nodeAt(pos).isTextblock) editor.commands.setTextSelection(pos + 1)
      el.scrollIntoView({ block: 'center' })
      const page = $('#page').getBoundingClientRect(); const r = el.getBoundingClientRect()
      flash.style.top = r.top - page.top - 4 + 'px'; flash.style.height = r.height + 8 + 'px'
      $('#page').append(flash); setTimeout(() => flash.remove(), 2400)
      if (inFile) el.dispatchEvent(new CustomEvent('open-file', { detail: { page: want.page || 1, find: want.find || '' } }))
      return
    }
  }
  window.addEventListener('studydocs-jump', doJump, { signal: ac.signal }); doJump()

  // ----- Cập nhật trạng thái nút + mục lục + đếm từ -----
  const updateToolbar = () => {
    if (ac.signal.aborted) return
    const is = (n, a) => editor.isActive(n, a)
    const on = { bold: is('bold'), italic: is('italic'), underline: is('underline'), link: is('link'), task: is('taskList'), bullet: is('bulletList'), ordered: is('orderedList'), table: is('table') }
    tb.querySelectorAll('[data-cmd]').forEach((b) => b.classList.toggle('active', !!on[b.dataset.cmd]))
    // Vạch dưới chữ A và đầu bút tô sáng mang màu đang dùng ở chỗ con trỏ, để nhìn là biết nút nào đổi màu chữ, nút nào đổi màu nền
    tb.querySelector('[data-cmd=color]')?.style.setProperty('--cur', editor.getAttributes('textStyle').color || '')
    tb.querySelector('[data-cmd=highlight]')?.style.setProperty('--cur', editor.getAttributes('highlight').color || '')
    let blk = 'p'
    for (let l = 1; l <= 4; l++) if (is('heading', { level: l })) blk = 'h' + l
    $('#block').value = blk
    $('#font-name').textContent = (editor.getAttributes('textStyle').fontFamily || '').split(',')[0].replace(/["']/g, '').trim() || pageFont()
    if (document.activeElement !== $('#size')) $('#size').value = curSize()
  }
  let outlineTimer
  const remember = local && rememberPdfs(docId, editor)
  const updateOutline = () => {
    if (ac.signal.aborted) return
    clearTimeout(outlineTimer)
    outlineTimer = setTimeout(() => {
      if (local?.synced) remember()
      const items = []
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === 'heading') items.push({ level: node.attrs.level, text: node.textContent, pos })
        return node.type.name !== 'heading'
      })
      const nav = $('#outline'); nav.hidden = !items.length // chưa có tiêu đề thì không chiếm chỗ
      nav.innerHTML = `<h2>${t('Mục lục')}</h2>` + items.map((h, i) => `<button class="ol l${h.level}" data-i="${i}">${esc(h.text || t('(trống)'))}</button>`).join('')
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
  // Gom về một lần mỗi khung hình: mỗi lần chạy phải dò kiểu chữ trên cả vùng chọn, chọn hết trang dài thì rất nặng
  let toolbarFrame = 0
  const toolbarSoon = () => { toolbarFrame ||= requestAnimationFrame(() => { toolbarFrame = 0; updateToolbar() }) }
  editor.on('selectionUpdate', toolbarSoon)
  editor.on('transaction', toolbarSoon)
  editor.on('update', updateOutline)
  local?.on('synced', () => { updateOutline(); syncTitle() })
  provider.on('sync', () => { updateOutline(); syncTitle() })
  updateToolbar(); updateOutline(); syncTitle()

  // Tài liệu mới: đặt con trỏ vào ô tên
  const fresh = takeFresh(docId)
  if (fresh) provider.once('sync', () => {
    ydoc.transact(() => {
      meta.set('creator', profileId)
      if (fresh.subject) meta.set('subject', fresh.subject)
      if (fresh.kind) meta.set('kind', fresh.kind)
    })
    if (fresh.template) editor.commands.insertContentAt(editor.isEmpty ? 1 : 0, fresh.template())
    if (user.name) titleEl.focus()
  })
  lib.here(docId); drawRelated()

  // Cmd+Q trên Mac. Kết thúc bộ gõ, chờ Yjs gửi thay đổi rồi đánh dấu
  // trên chính WebSocket của trang. Lỗi ghi thì giữ cửa sổ để thử lại.
  let flushing = false
  let seq = 0
  window.flushEditor = async () => {
    if (flushing) return
    flushing = true
    const id = ++seq
    document.activeElement?.blur()
    await new Promise(resolve => setTimeout(resolve, 0))
    if (ac.signal.aborted) return
    const ws = provider.ws
    let changed = false
    const track = (_, origin, doc, txn) => { if (txn.local) changed = true }
    const done = ok => {
      clearTimeout(timer)
      ydoc.off('update', track)
      flushing = false
      if (ac.signal.aborted) return
      // Nếu vẫn gõ khi đĩa đang ghi, đợi cả lượt sửa mới.
      if (ok && changed) return window.flushEditor()
      if (ok) window.ipc.postMessage('flushed')
      else notice(t('Chưa lưu được tài liệu'), t('Kiểm tra kết nối và dung lượng đĩa rồi thử thoát lại.'))
    }
    const ack = e => {
      if (e.data !== 'flushed:' + id && e.data !== 'save-error:' + id) return
      e.stopImmediatePropagation()
      ws.removeEventListener('message', ack, true)
      if (flushing && seq === id) done(e.data === 'flushed:' + id)
    }
    const timer = setTimeout(() => done(false), 8000)
    if (!provider.synced || ws?.readyState !== WebSocket.OPEN) return done(false)
    ydoc.on('update', track)
    ws.addEventListener('message', ack, true)
    ws.send('flush:' + id)
  }

  return () => {
    sizing.disconnect()
    delete window.flushEditor
    if (local?.synced) remember()
    closeBoard?.(); ac.abort(); clearTimeout(outlineTimer); clearTimeout(adoptTimer); offStatus(); offLib(); offRename(); lib.here(null)
    clearTimeout(cursorTimer); provider.awareness.off('change', repeatCursor)
    provider.awareness.off('change', renderPeople); provider.awareness.off('change', drawCarets)
    offNarrow(); editor.destroy(); provider.destroy(); local?.destroy(); ydoc.destroy()
  }
}

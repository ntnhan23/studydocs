// Tệp đính kèm trong trang: khối "file" (thẻ có ảnh trang đầu, tiến độ tải, nút mở và lưu), chèn, kéo thả, dán.
// Trong bài chỉ có mã băm, tên, cỡ và ảnh nhỏ; ruột tệp nằm ở kho tệp (files.js) và chỉ đi qua Bluetooth khi có người cần.
// Trình xem PDF ở pdfview.js. Tệp không phải PDF thì chỉ cho lưu ra máy, app không bao giờ tự mở.
import { Node } from '@tiptap/core'
import { Plugin } from '@tiptap/pm/state'
import { dropPoint } from '@tiptap/pm/transform'
import { Fragment, Slice } from '@tiptap/pm/model'
import { prefs, t } from './prefs.js'
import { $, esc, dialog, notice } from './util.js'
import { icon } from './icons.js'
import { MAX_FILE as MAX, validFile, hashOf, putFile, getFile, watchFile, stopFile, saveText, roughTime } from './files.js'
import { readPdf, thumbOf, pagesText, openPdf } from './pdfview.js'

const ASK = 1024 * 1024; const AUTO = 200 * 1024
const PDF = 'application/pdf'

// ---------- Chữ cho người đọc ----------
const num = (n, d = 1) => n.toLocaleString(prefs.locale, { maximumFractionDigits: d })
export const sizeText = (n) => n >= 1048576 ? num(n / 1048576) + ' MB' : num(Math.max(1, Math.round(n / 1024))) + ' KB'
const timeText = (s) => s < 60 ? t('{n} giây', { n: Math.max(1, Math.round(s)) }) : s < 3570 ? t('{n} phút', { n: Math.round(s / 60) }) : t('{n} giờ', { n: num(s / 3600) })
// tên tệp từ máy khác: bỏ ký tự điều khiển và ký tự đảo chiều chữ (hay dùng để giấu đuôi .exe), thay ký tự không đặt tên được
const cleanName = (s) => String(s || '').replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/[\\/:*?"<>|]+/g, '_').trim().slice(-180).replace(/^\.+/, '') || 'file'
const isPdf = (a) => a.mime === PDF
async function pdfHeader (blob) {
  try { return new TextDecoder('latin1').decode(await blob.slice(0, 1024).arrayBuffer()).includes('%PDF-') } catch { throw new Error(t('Không đọc được tệp. Nếu tệp nằm trên USB, kiểm tra USB còn cắm.')) }
}
const kindText = (a) => isPdf(a) ? 'PDF' : (/\.([\w]{1,8})$/.exec(a.name)?.[1] || t('Tệp')).toUpperCase()
const facts = (a) => [kindText(a), ...(a.pages ? [t('{n} trang', { n: a.pages })] : []), sizeText(a.size)]
/// Một dòng thay cho tệp khi xuất ra ngoài
export const fileLine = (attrs) => { const a = tidy(attrs); return `${a.name} (${facts(a).join(', ')})` }

const saveAs = (blob, name) => { // ép về kiểu "bytes" để trình duyệt chỉ lưu chứ không mở
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([blob], { type: 'application/octet-stream' })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000)
}
const pick = (multiple = false) => new Promise((resolve) => { // hộp chọn tệp của máy, thấy cả ổ USB
  const i = document.createElement('input'); i.type = 'file'; i.multiple = multiple; i.hidden = true; document.body.append(i)
  const end = () => { const files = [...i.files]; i.remove(); resolve(files) }; i.onchange = end; i.oncancel = end; i.click()
})

// ---------- Đính kèm ----------
let busyBox = null; let busyCount = 0
function busy (text) {
  busyCount++; busyBox ||= document.body.appendChild(Object.assign(document.createElement('div'), { className: 'file-busy', role: 'status' })); busyBox.textContent = text
  return () => { if (!--busyCount) { busyBox.remove(); busyBox = null } }
}
let reading = Promise.resolve() // đọc chữ lần lượt từng tệp, không làm nghẽn máy khi thả cả chục tệp
const keepText = (hash, pages) => {
  if (pages.partial || pages.more) return notice(t('Tìm trong tệp (Ctrl+F)'), t('Chỉ tìm được trong một phần văn bản.'))
  if (pages.some(Boolean)) return saveText(hash, pages)
} // bản quét không có chữ thì thôi

/// Đính kèm các tệp vào trang. pos = chỗ thả (trống thì chèn ở con trỏ)
export async function attachFiles (editor, files, pos = null) {
  if (files.length === 0 || editor.isDestroyed) return
  let mark = editor.state.selection.getBookmark()
  const follow = ({ transaction }) => {
    if (pos != null) pos = transaction.mapping.map(pos)
    else mark = mark.map(transaction.mapping)
  }
  const where = () => pos ?? mark.resolve(editor.state.doc)
  const moved = (p) => { if (pos != null) pos = p; else mark = editor.state.selection.getBookmark() }
  editor.on('transaction', follow)
  try {
    for (const f of await files) {
      // Chỉ xếp hàng tệp gốc. Đọc xong chữ và đóng worker rồi mới mở tệp kế.
      reading = reading.then(() => { if (!editor.isDestroyed) return attach(editor, f, attrs => put(editor, attrs, where(), moved)) })
        .catch(async (e) => { console.warn(e); await notice(t('Chưa đính kèm được'), `${f.name}: ${t(e.message)}`) })
      await reading
    }
  } finally { editor.off('transaction', follow) }
}
async function attach (editor, f, insert) {
  const name = cleanName(f.name.normalize('NFC'))
  if (!f.size) throw new Error(t('Tệp trống, không có gì để đính kèm.'))
  if (f.size > MAX) throw new Error(t('Tệp nặng {size}, quá mức 64 MB.', { size: sizeText(f.size) }))
  if (f.size > ASK) {
    const s = roughTime(f.size)
    const r = await dialog({ title: t('Đính kèm tệp {size}?', { size: sizeText(f.size) }), text: `${name}. ${s == null ? t('Chưa đo được tốc độ Bluetooth nên chưa biết gửi cho một máy mất bao lâu.') : t('Gửi cho một máy khác mất khoảng {time}.', { time: timeText(s) })} ${t('Máy khác chỉ tải khi có người bấm.')}`, ok: t('Đính kèm') })
    if (!r) return
  }
  const done = busy(t('Đang đọc {name}...', { name })); let doc = null
  try {
    const pdf = await pdfHeader(f); if (!pdf && /\.pdf$/i.test(name)) throw new Error(t('Tệp PDF này hỏng hoặc không đúng dạng nên không đọc được.'))
    const attrs = { name, mime: pdf ? PDF : f.type !== PDF && MIME.test(f.type) ? f.type : '', pages: 0, thumb: '' }
    if (pdf) { doc = await readPdf(f); attrs.pages = doc.pages; attrs.thumb = await thumbOf(doc.pdf) }
    Object.assign(attrs, await putFile(f, { durable: true })); attrs.file = attrs.hash; delete attrs.hash
    if (editor.isDestroyed) return
    insert(attrs)
    if (doc) {
      try { await keepText(attrs.file, await pagesText(doc.pdf)) } catch (e) { console.warn('PDF', e) }
    }
  } finally { done(); await doc?.stop() }
}
function put (editor, attrs, pos, moved) {
  const nodes = [{ type: 'file', attrs }, { type: 'paragraph' }]
  if (typeof pos !== 'number') { const s = pos; editor.chain().focus().insertContentAt(s.node ? s.to : { from: s.from, to: s.to }, nodes).run(); moved(); return }
  const doc = editor.state.doc; pos = Math.min(pos, doc.content.size)
  const at = dropPoint(doc, pos, new Slice(Fragment.from(editor.schema.nodes.file.create(attrs)), 0, 0)) ?? doc.content.size
  editor.chain().insertContentAt(at, nodes[0]).run(); moved(at + 1)
}
export const pickFiles = (editor) => attachFiles(editor, pick(true))
const others = (dt) => [...(dt?.files || [])].filter((f) => !f.type.startsWith('image/')) // ảnh do editor.js lo

// ---------- Khối trong trang ----------
const MIME = /^[\w.+-]{1,60}\/[\w.+-]{1,80}$/
// Chỉ nhận WebP tĩnh một khối VP8 như canvas tạo ra, kiểm tra kích thước trước khi đưa cho trình duyệt.
function thumbnail (url) {
  if (typeof url !== 'string' || url.length > 4096 || !/^data:image\/webp;base64,[A-Za-z0-9+/]+={0,2}$/.test(url)) return ''
  let b
  try { b = atob(url.slice(23)) } catch { return '' }
  const u16 = (i) => b.charCodeAt(i) + 256 * b.charCodeAt(i + 1)
  if (b.slice(0, 4) !== 'RIFF' || b.slice(8, 12) !== 'WEBP' || u16(6) || u16(4) !== b.length - 8) return ''
  let i = 12
  // Một số máy gắn thêm thông tin màu. Không nhận ảnh động hay nhiều khung.
  if (b.slice(i, i + 4) === 'VP8X') {
    if (u16(16) !== 10 || u16(18) || (b.charCodeAt(20) & ~32) || u16(24) >= 168 || b.charCodeAt(26) || u16(27) >= 168 || b.charCodeAt(29)) return ''
    i = 30
    if (b.slice(i, i + 4) === 'ICCP' && !u16(i + 6)) { const n = u16(i + 4); i += 8 + n + (n & 1) }
  }
  const len = u16(i + 4)
  if (b.slice(i, i + 4) !== 'VP8 ' || u16(i + 6) || len + (len & 1) !== b.length - i - 8 || b.slice(i + 11, i + 14) !== '\x9d\x01\x2a') return ''
  return [u16(i + 14), u16(i + 16)].every((n) => n > 0 && n <= 168) ? url : ''
}
/// Thuộc tính đến từ máy khác hoặc từ chỗ dán: sai dạng thì coi như trống
const tidy = (a) => ({ // thẻ PDF thì tên phải có đuôi .pdf: không để thứ khác giả làm PDF rồi lưu ra máy thành tệp chạy được
  file: validFile(a.file) ? a.file : '', name: cleanName(a.name) + (a.mime === PDF && !/\.pdf$/i.test(a.name) ? '.pdf' : ''), size: Math.max(0, Math.min(MAX, Math.floor(+a.size) || 0)),
  mime: MIME.test(a.mime) ? a.mime : '', pages: Math.max(0, Math.min(99999, Math.floor(+a.pages) || 0)), thumb: thumbnail(a.thumb)
})
const tried = new Set() // tệp nhỏ đã tự tải trong phiên này; người dùng bấm dừng thì không tự tải lại
const texted = new Set()

export const File = Node.create({
  name: 'file', group: 'block', atom: true, draggable: true, selectable: true,
  addAttributes () { return Object.fromEntries(Object.entries({ file: '', name: '', size: 0, mime: '', pages: 0, thumb: '' }).map(([k, v]) => [k, { default: v, parseHTML: (el) => tidy(el.dataset)[k], renderHTML: (a) => a[k] ? { ['data-' + k]: a[k] } : {} }])) },
  parseHTML () { return [{ tag: 'div[data-type=file]' }] },
  renderHTML ({ node, HTMLAttributes }) { return ['div', { ...HTMLAttributes, 'data-type': 'file' }, fileLine(node.attrs)] },
  renderText ({ node }) { return fileLine(node.attrs) },
  addNodeView () { return ({ node, editor, getPos }) => card(node, editor, getPos) },
  addProseMirrorPlugins () {
    const take = (get) => (view, e) => {
      const dt = get(e); const files = others(dt); if (!files.length || dt.getData('text/html')) return false
      const images = files.length < dt.files.length; if (!images) e.preventDefault() // có lẫn ảnh thì để phần ảnh chạy tiếp
      attachFiles(this.editor, files, e.type === 'drop' ? view.posAtCoords({ left: e.clientX, top: e.clientY })?.pos : null); return !images
    }
    return [new Plugin({ props: { handleDOMEvents: { paste: take((e) => e.clipboardData), drop: take((e) => e.dataTransfer) } } })]
  }
})

function card (node, editor, getPos) {
  let generation = 0; let a = tidy(node.attrs); let now = null; let shown = ''; let page = 1; let find = ''; let off = () => {}
  const dom = document.createElement('div'); dom.className = 'file-block'; dom.contentEditable = 'false'
  const B = (act, ic, label, cls = '') => `<button type="button" class="btn ${cls}" data-act="${act}">${icon(ic, 17)} ${label}</button>`
  const edit = () => B('replace', 'clip', t('Thay tệp')) + B('delete', 'trash', t('Xoá'))
  const meta = () => {
    dom.dataset.file = a.file; dom.classList.toggle('plain-file', !isPdf(a))
    dom.innerHTML = `<button type="button" class="file-pic" data-act="main" tabindex="-1" aria-hidden="true">${a.thumb ? `<img src="${a.thumb}" alt="" draggable="false">` : icon(isPdf(a) ? 'doc' : 'clip', 34)}</button>
      <div class="file-info"><b>${esc(a.name)}</b><small>${facts(a).map((x) => `<span>${esc(x)}</span>`).join('')}</small><p class="file-state" role="status"></p><progress max="100" hidden aria-label="${t('Tiến độ tải')}"></progress></div><div class="file-acts"></div>`
    shown = ''
  }
  const guess = (n) => { const s = roughTime(n); return s == null ? t('Chưa đo được tốc độ nên chưa biết tải mất bao lâu.') : t('Tải mất khoảng {time}.', { time: timeText(s) }) }
  const draw = () => {
    const s = now; if (!s) return
    const have = Math.min(a.size, s.have || 0); const usb = B('usb', 'clip', t('Lấy từ USB'))
    const [key, text, acts] = s.bad ? ['broken', t('Tệp bị lỗi'), B('get', 'download', t('Thử tải lại')) + usb]
      : s.state === 'ready' ? ['ready', '', (isPdf(a) ? B('open', 'doc', t('Mở'), 'primary') : '') + B('save', 'download', t('Lưu ra máy'))]
      : s.state === 'run' ? ['run', t('Đã tải {have} trong {size}.', { have: sizeText(have), size: sizeText(a.size) }) + ' ' + (s.eta == null ? t('Đang đo tốc độ...') : t('Còn khoảng {time}.', { time: timeText(s.eta) })), B('stop', 'close', t('Dừng'))]
        : s.state === 'wait' ? ['wait', t('Đang chờ một máy có tệp này gửi sang.'), B('stop', 'close', t('Dừng')) + usb]
          : have ? ['part', t('Tạm dừng ở {have} trong {size}.', { have: sizeText(have), size: sizeText(a.size) }) + ' ' + guess(a.size - have), B('get', 'download', t('Tiếp tục'), 'primary') + usb]
            : ['none', t('Chưa có trên máy này.') + ' ' + guess(a.size), B('get', 'download', t('Tải'), 'primary') + usb]
    $('.file-state', dom).textContent = text
    const bar = $('progress', dom); bar.hidden = key === 'ready' || key === 'none'; bar.value = a.size ? have / a.size * 100 : 0
    if (shown !== key) { const focus = dom.contains(document.activeElement) && document.activeElement.closest('.file-acts'); shown = key; dom.dataset.state = key; $('.file-acts', dom).innerHTML = acts + (key === 'ready' ? '' : edit()); if (focus) $('.file-acts button', dom)?.focus() }
  }
  let request = new AbortController()
  const cancel = () => { request.abort(); request = new AbortController() }
  const watch = () => {
    cancel()
    const id = ++generation; off(); now = null; page = 1; find = ''; delete dom.dataset.state; meta(); if (!a.file || !a.size) { $('.file-state', dom).textContent = t('Thẻ tệp này bị hỏng.'); $('.file-acts', dom).innerHTML = edit(); return }
    off = watchFile(a.file, a.size, (s) => {
      if (id !== generation) return
      if (s.size > 0 && s.size <= MAX && s.size !== a.size) { a.size = s.size; meta() }
      now = s; draw()
      if (s.state !== 'ready' && s.state !== 'run' && a.size < AUTO && !tried.has(a.file)) { tried.add(a.file); get(false) }
    })
  }
  const get = async (hurry) => {
    const id = generation
    cancel()
    try {
      await getFile(a.file, a.size, { now: hurry, limit: hurry ? MAX : AUTO - 1, signal: request.signal })
    } catch (e) {
      if (e.name === 'AbortError' || id !== generation) return
      console.warn('file', e)
      now = { ...now, bad: true }; draw()
    }
  }
  const fail = (title, e) => { console.warn(e); return notice(title, t(e?.message || t('Thử lại sau.'))) }
  const save = async () => { const { file, size, name } = a; try { saveAs(await getFile(file, size, { signal: request.signal }), name) } catch (e) { if (e.name !== 'AbortError') fail(t('Chưa lưu được'), e) } }
  const acts = {
    delete () {
      const pos = getPos()
      if (pos !== undefined) editor.chain().focus().deleteRange({ from: pos, to: pos + 1 }).run()
    },
    async replace () {
      const id = generation; const [f] = await pick()
      if (!f || id !== generation) return
      try {
        await attach(editor, f, attrs => {
          if (id !== generation) return
          const pos = getPos()
          if (pos !== undefined) editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, null, attrs))
        })
      } catch (e) { fail(t('Chưa đính kèm được'), e) }
    },
    get: () => get(true), stop: () => { cancel(); tried.add(a.file); stopFile(a.file).catch((e) => fail(t('Chưa dừng được'), e)) }, save,
    async open () {
      const { file, size, name } = a; const id = generation
      const [p, q] = [page, find]; page = 1; find = ''
      try {
        const blob = await getFile(file, size, { signal: request.signal })
        if (id !== generation) return
        if (blob.size > MAX || (blob.size !== size && hashOf(new Uint8Array(await blob.arrayBuffer())) !== file) || !await pdfHeader(blob)) throw new Error(t('Tệp PDF này hỏng hoặc không đúng dạng nên không đọc được.'))
        if (id !== generation) return
        openPdf({
          blob, name, page: p, find: q, from: $('[data-act=open]', dom), onSave: () => saveAs(blob, name),
          onText: async (pages) => {
            if (texted.has(file)) return
            try { await keepText(file, pages); texted.add(file) } catch (e) { console.warn('PDF', e) }
          }
        })
      } catch (e) { if (e.name !== 'AbortError' && id === generation) fail(t('Chưa mở được'), e) }
    },
    // tệp có sẵn trên máy hoặc USB: đúng mã băm thì khỏi tải qua Bluetooth
    async usb () {
      const id = generation; const [f] = await pick(); if (!f || id !== generation) return
      const wrong = () => notice(t('Không phải cùng một tệp'), t('"{name}" có nội dung khác với tệp trong bài nên không dùng thay được. Tên giống nhau chưa chắc là cùng bản.', { name: f.name }))
      if (f.size !== a.size) return wrong()
      const done = busy(t('Đang đọc {name}...', { name: f.name }))
      try {
        const bytes = new Uint8Array(await f.arrayBuffer())
        if (id !== generation) return
        if (hashOf(bytes) !== a.file) return wrong()
        await putFile(new Blob([bytes]), { durable: true })
      } catch (e) { if (id === generation) fail(t('Chưa lấy được tệp'), e) } finally { done() }
    }
  }
  dom.onclick = (e) => { const b = e.target.closest('[data-act]'); if (!b) return; const k = b.dataset.act; if (k !== 'main') acts[k](); else if (now?.state === 'ready' && isPdf(a)) acts.open() }
  dom.ondblclick = (e) => { if (!e.target.closest('button') && now?.state === 'ready' && isPdf(a)) acts.open() }
  // đến từ Ctrl+K: tệp đã có thì mở đúng trang, chưa có thì nhớ trang đó cho lần bấm Mở
  dom.addEventListener('open-file', async (e) => { const id = generation; ({ page, find } = e.detail); for (let i = 0; i < 20 && !now; i++) await new Promise((resolve) => setTimeout(resolve, 100)); if (id === generation && now?.state === 'ready' && isPdf(a)) acts.open() })
  watch()
  return {
    dom, destroy: () => { generation++; cancel(); off() }, ignoreMutation: () => true, stopEvent: (e) => !!e.target.closest?.('button') && !/^drag/.test(e.type),
    update: (n) => { if (n.type !== node.type) return false; if (n.attrs !== node.attrs) { const b = tidy(n.attrs); const same = b.file === a.file && b.size === a.size; node = n; a = b; if (same) { meta(); draw() } else watch() } return true }
  }
}

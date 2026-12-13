// Đưa bản sao vào phòng bằng cùng đường với Trang mới. Chỉ mã tệp nằm trong Yjs.
import * as Y from 'yjs'
import { prosemirrorToYXmlFragment } from '@tiptap/y-tiptap'
import { net } from './net.js'
import { lib, newPageId } from './lib.js'
import { publishPage } from './editor.js'
import { t } from './prefs.js'
import { esc, user, notice } from './util.js'
import { readHead, fromMarkdown } from './markdown.js'
import { adoptDoc, adoptImages, storeImage } from './images.js'
import { MAX_FILE, validFile } from './files.js'
import { prepareFile, sizeText } from './pdf.js'
import { pageSchema } from './schema.js'

export const inRoom = () => net.status.alive && (net.status.role === 'client' ? net.status.connected : net.status.role === 'host' && !net.status.limitedHost)
const key = s => s.trim().normalize('NFC').toLowerCase()
const titleOf = d => d.title || t('Chưa đặt tên')
let busy = false
let message
function show (text, done = false) {
  message?.remove()
  const el = document.createElement('div')
  el.className = 'room-change'; el.setAttribute('role', 'status'); el.textContent = text
  document.body.append(el); message = el
  if (done) setTimeout(() => el.remove(), 6500)
}

// Tín hiệu ngắn hạn, không ghi lịch sử thông báo vào thư viện.
const seen = new Set()
lib.onChange(() => {
  if (net.status.role !== 'host') return
  for (const [, state] of lib.announcements()) {
    const event = state?.sent
    if (typeof event?.id !== 'string' || !/^[a-z0-9]{6,16}$/.test(event.id) || seen.has(event.id)) continue
    if (!Number.isSafeInteger(event.count) || event.count < 1 || event.count > 65535) continue
    if (seen.size >= 256) seen.delete(seen.values().next().value)
    seen.add(event.id)
    const name = typeof state.user?.name === 'string' && state.user.name.slice(0, 60)
    show(t('{name} vừa đưa {n} trang vào phòng', { name: name || t('Không tên'), n: event.count }), true)
    lib.load()
  }
})

export async function markdownContent (p, find) {
  const r = fromMarkdown(p.body, find)
  const doc = await adoptDoc(r.doc)
  return { lost: r.lost, fill (ydoc) {
    prosemirrorToYXmlFragment(doc, ydoc.getXmlFragment('content'))
    for (const x of p.tags) ydoc.getMap('meta').set('tag:' + x.replace(/^#/, ''), true)
  } }
}

async function copyLocal (p, doc, ids) {
  let bytes = p.bytes
  if (!bytes) {
    const r = await fetch('/api/docs/' + encodeURIComponent(p.source) + '/local', { cache: 'no-store' })
    if (!r.ok) throw new Error(t('Không đọc được trang gốc.'))
    bytes = new Uint8Array(await r.arrayBuffer())
  }
  Y.applyUpdate(doc, bytes)
  await adoptImages(doc, true)()
  const checked = new Set()
  for (const el of doc.getXmlFragment('content').createTreeWalker(x => x instanceof Y.XmlElement)) {
    const page = el.getAttribute('page')
    if (el.nodeName === 'pageLink' && ids.has(page)) el.setAttribute('page', ids.get(page))
    if (!['image', 'file'].includes(el.nodeName)) continue
    const hash = el.getAttribute('file')
    if (!hash || checked.has(hash)) continue
    if (!validFile(hash) || !(await fetch('/api/files/' + hash, { method: 'HEAD' })).ok) throw new Error(t('Thiếu tệp trên máy này. Hãy tải đủ tệp rồi thử lại.'))
    checked.add(hash)
  }
}

async function attach (f, doc) {
  const image = f.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(f.name)
  let attrs
  if (image) attrs = await storeImage(f, false)
  else if (/\.pdf$/i.test(f.name)) await prepareFile(f, a => { attrs = a })
  else throw new Error(t('Chọn file .md, PDF hoặc ảnh.'))
  if (!attrs) return false
  const schema = pageSchema()
  const node = schema.node(image ? 'image' : 'file', attrs)
  prosemirrorToYXmlFragment(schema.node('doc', null, [node, schema.node('paragraph')]), doc.getXmlFragment('content'))
  return true
}

export function sendPage (id, ydoc) {
  const d = lib.docs.find(d => d.local && d.id === id)
  if (d && inRoom()) send([{ source: id, title: d.title, bytes: ydoc && Y.encodeStateAsUpdate(ydoc) }])
}

async function send (pages, subject = '') {
  if (!pages.length || !inRoom()) return
  if (busy) { await notice(t('Đưa vào phòng'), t('Hãy chờ lượt gửi hiện tại kết thúc.')); return }
  busy = true
  const guest = net.status.role === 'client'
  let stopped = false
  const off = net.onStatus(() => { if (!inRoom() || guest !== (net.status.role === 'client')) stopped = true })
  const errors = []; const pending = new Set(); const confirmed = new Set(); const ids = new Map()
  let lost = 0; let sent = 0; let timedOut = false
  const progress = n => show(t('Đang đưa vào phòng… {n}/{total}', { n, total: pages.length }))
  progress(0)
  // Đợi danh mục của chủ, không tính bản lưu tạm trên máy khách. Giới hạn số
  // trang đang gửi để cả môn lớn không mở hàng trăm kết nối cùng lúc.
  const confirm = async () => {
    const end = Date.now() + 120000
    while (!stopped && pending.size && Date.now() < end) {
      await lib.load()
      if (stopped) break
      for (const d of lib.docs) if (!d.local && pending.delete(d.id)) confirmed.add(d.id)
      if (!pending.size) break
      show(t('Đang chờ xác nhận… {n}/{total}', { n: confirmed.size, total: sent }))
      await new Promise(resolve => setTimeout(resolve, 1000))
    }
    timedOut = pending.size > 0 && !stopped
  }
  try {
    await lib.load()
    const reserved = []
    for (const p of pages) {
      p.id = newPageId(reserved); reserved.push(p.id)
      if (p.source) ids.set(p.source, p.id)
      const f = p.file
      if (!f) continue
      p.title = f.name.replace(/\.[^.]+$/, '').slice(0, 200)
      if (f.size > MAX_FILE) p.error = t('Tệp nặng {size}, quá mức 64 MB.', { size: sizeText(f.size) })
      else if (/\.(md|markdown|txt)$/i.test(f.name)) {
        try { Object.assign(p, readHead(await f.text(), f.name)) } catch (e) { p.error = e.message }
      }
    }
    const room = lib.docs.filter(d => !d.local)
    const taken = new Set(room.map(d => key(titleOf(d))))
    const find = name => [...pages, ...room].find(d => key(titleOf(d)) === key(name))?.id
    for (const [i, p] of pages.entries()) {
      if (pending.size >= 8) {
        await confirm()
        if (pending.size) break
      }
      if (stopped) break
      const doc = new Y.Doc()
      try {
        if (p.error) throw new Error(p.error)
        const m = doc.getMap('meta')
        if (p.source) await copyLocal(p, doc, ids)
        else {
          if (subject || p.subject) m.set('subject', subject || p.subject)
          if (user.name) m.set('by', user.name)
          if (p.body != null) {
            const md = await markdownContent(p, find); lost += md.lost; md.fill(doc)
          } else if (!await attach(p.file, doc)) continue
        }
        const base = m.get('title') || titleOf(p)
        let title = base
        for (let n = 2; taken.has(key(title)); n++) title = base + ' (' + n + ')'
        m.set('title', title)
        if (Y.encodeStateAsUpdate(doc).length + 64 > MAX_FILE) throw new Error(t('Trang quá lớn để đồng bộ.'))
        if (stopped) break
        publishPage(p.id, doc)
        pending.add(p.id); taken.add(key(title)); sent++
      } catch (e) { errors.push(titleOf(p) + ': ' + t(e.message)) } finally {
        if (!pending.has(p.id)) doc.destroy()
        progress(i + 1)
      }
    }
    if (!timedOut) await confirm()
    const n = confirmed.size
    if (guest && n && !stopped) lib.announce(n)
    if (stopped || pending.size) errors.push(t('Chưa xác nhận đủ trang. Kiểm tra kết nối và thư viện trước khi gửi lại.'))
    if (lost) errors.push(t('Có {n} ảnh nằm ngoài file .md nên chỉ còn lại tên ảnh. Dán lại ảnh vào trang nếu cần.', { n: lost }))
    const result = t('Đã đưa {n}/{total} trang vào phòng.', { n, total: pages.length })
    show(result, true)
    if (errors.length) await notice(result, errors.join('\n'))
    return pages.filter(p => confirmed.has(p.id)).map(p => p.source)
  } catch (e) { message?.remove(); await notice(t('Chưa làm được'), t(e.message)) } finally { off(); busy = false }
}

export function pickRoomFiles (subject) {
  const i = document.createElement('input')
  i.type = 'file'; i.multiple = true; i.accept = '.md,.markdown,.txt,.pdf,image/*'
  i.onchange = () => send([...i.files].map(file => ({ file })), subject)
  i.click()
}

export function roomPicker (box) {
  let last = ''
  const selected = new Set()
  const refresh = () => {
    for (const group of box.querySelectorAll('fieldset')) {
      const all = group.querySelector('legend input')
      const items = [...group.querySelectorAll('[data-page]')]
      for (const input of items) input.checked = selected.has(input.value)
      all.checked = items.every(i => i.checked)
      all.indeterminate = !all.checked && items.some(i => i.checked)
    }
    const button = box.querySelector('#send-pages')
    if (button) button.disabled = !selected.size || busy
  }
  box.onchange = e => {
    const input = e.target
    const items = input.hasAttribute('data-page') ? [input] : input.closest('fieldset').querySelectorAll('[data-page]')
    for (const item of items) {
      if (input.checked) selected.add(item.value)
      else selected.delete(item.value)
    }
    refresh()
  }
  box.onclick = async e => {
    if (e.target.id === 'room-files') pickRoomFiles('')
    if (e.target.id !== 'send-pages') return
    const pages = lib.docs.filter(d => d.local && !d.sending && selected.has(d.id)).map(d => ({ title: d.title, source: d.id }))
    e.target.disabled = true
    const done = await send(pages)
    done?.forEach(id => selected.delete(id))
    refresh()
  }
  return () => {
    box.hidden = !inRoom()
    if (box.hidden) { last = ''; selected.clear(); return }
    const guest = net.status.role === 'client' && net.mode === 'ws'
    const groups = new Map()
    if (guest) for (const d of lib.docs) {
      if (!d.local || d.sending) continue
      const subject = d.subject || t('Chưa xếp môn')
      if (!groups.has(subject)) groups.set(subject, [])
      groups.get(subject).push(`<label><input type="checkbox" data-page value="${esc(d.id)}">${esc(titleOf(d))}</label>`)
    }
    const rows = [...groups].map(([name, pages]) => `<fieldset><legend><label><input type="checkbox">${esc(name)}</label></legend>${pages.join('')}</fieldset>`).join('')
    const html = (guest ? `<h2>${t('Trang của bạn trên máy này')}</h2><p>${t('Chọn trang hoặc cả môn để gửi bản sao. Bản gốc vẫn ở đây. Ảnh và tệp sẽ tới sau.')}</p>${rows || t('Chưa có trang riêng.')}<p><button class="btn primary" id="send-pages" disabled>${t('Đưa vào phòng')}</button></p>` : '') +
      `<div class="row"><button class="btn" id="room-files">${t('Đưa tệp vào phòng')}</button>${t('Hoặc thả file .md, PDF hay ảnh vào đây.')}</div>`
    if (html !== last) {
      last = html; box.innerHTML = html
      for (const id of selected) if (!lib.docs.some(d => d.local && !d.sending && d.id === id)) selected.delete(id)
    }
    refresh()
  }
}

export function roomDrop (view, subject = '') {
  const over = e => { if (inRoom() && e.dataTransfer.types.includes('Files')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy' } }
  const drop = e => {
    if (!inRoom() || !e.dataTransfer.files.length) return
    e.preventDefault()
    send([...e.dataTransfer.files].map(file => ({ file })), subject)
  }
  view.addEventListener('dragover', over); view.addEventListener('drop', drop)
  return () => { view.removeEventListener('dragover', over); view.removeEventListener('drop', drop) }
}

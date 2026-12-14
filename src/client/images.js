// Ảnh trong trang: nội dung nằm ở kho tệp (files.js), tài liệu chỉ ghi { file, size, thumb, w, h }.
// thumb là ảnh tí hon vài trăm byte hiện mờ ngay khi mở trang, rồi được thay khi ảnh thật về tới.
import Image from '@tiptap/extension-image'
import { ResizableNodeView } from '@tiptap/core'
import * as Y from 'yjs'
import { putFile, getFile, watchFile, readyURL, validFile, hashOf } from './files.js'
import { t } from './prefs.js'
import { dialog, notice } from './util.js'
import { imageProgress } from './motion.js'

const BLANK = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'
const THUMB_MAX = 3000
// do máy khác gửi tới nên chỉ nhận đúng dạng ảnh nhỏ
const safeThumb = (s) => typeof s === 'string' && s.length < 8000 && /^data:image\/(webp|jpeg|png|gif);base64,[\w+/=]*$/.test(s) ? s : BLANK
const num = (v) => { const n = Math.round(Number(v)); return n > 0 && n < 1e8 ? n : null }

// ---------- Ảnh mới -> kho ----------
// Ảnh đi qua Bluetooth rất chậm (vài chục KB mỗi giây) nên ép ảnh về dưới khoảng 90 KB:
// thử lần lượt cạnh dài và chất lượng nhỏ dần tới khi vừa.
const BUDGET = 90 * 1024
async function open (blob) {
  const img = new window.Image(); const url = URL.createObjectURL(blob); img.src = url
  try { await img.decode() } catch { throw new Error(t('Không đọc được ảnh này. Thử ảnh PNG hoặc JPG.')) } finally { setTimeout(() => URL.revokeObjectURL(url), 10000) }
  return img
}
const sizeOf = (img) => [img.naturalWidth || 800, img.naturalHeight || 600]
function draw (img, side, paper) {
  const [W, H] = sizeOf(img); const k = Math.min(1, side / Math.max(W, H)); const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(W * k)); c.height = Math.max(1, Math.round(H * k))
  const ctx = c.getContext('2d'); if (paper) { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height) }
  ctx.drawImage(img, 0, 0, c.width, c.height)
  return c
}
function thumbOf (img) {
  for (const [side, q] of [[96, 0.5], [64, 0.5], [48, 0.4], [32, 0.3], [16, 0.3]]) {
    let s = draw(img, side).toDataURL('image/webp', q)
    if (!s.startsWith('data:image/webp')) s = draw(img, side, true).toDataURL('image/jpeg', q)
    if (s.length <= THUMB_MAX) return s
  }
  return null
}
const toBlob = (c, type, q) => new Promise((resolve) => c.toBlob(resolve, type, q))
async function shrink (file, img) {
  if (file.size <= BUDGET / 2) return file // ảnh đã nhỏ (kể cả GIF động) thì giữ nguyên
  let best = file
  for (const [side, q] of [[1100, 0.75], [1100, 0.55], [900, 0.55], [700, 0.5], [500, 0.45]]) {
    const c = draw(img, side, true); let out = await toBlob(c, 'image/webp', q)
    if (out?.type !== 'image/webp') out = await toBlob(c, 'image/jpeg', q)
    if (out && out.size < best.size) best = out
    if (best.size <= BUDGET) break
  }
  return best
}
/// Cất ảnh vào kho, trả về thuộc tính cho nút image. small = ép nhỏ trước khi cất
export async function storeImage (file, small = true) {
  let img = await open(file); const blob = small ? await shrink(file, img) : file
  if (blob !== file) img = await open(blob)
  const { hash, size } = await putFile(blob, { durable: true }); const [w, h] = sizeOf(img)
  return { src: null, file: hash, size, thumb: thumbOf(img), w, h }
}

// ---------- Trang cũ: ảnh nằm thẳng trong tài liệu ----------
const bytesOf = (url) => { const m = /^data:[^,]*;base64,/.exec(url); if (!m) return null; try { return Uint8Array.from(atob(url.slice(m[0].length)), (c) => c.charCodeAt(0)) } catch { return null } }
const isInline = (src) => typeof src === 'string' && src.startsWith('data:image/')
const fromURL = async (url) => { const b = bytesOf(url); if (!b) throw new Error(t('Không đọc được ảnh này. Thử ảnh PNG hoặc JPG.')); return storeImage(new Blob([b], { type: /^data:([^;,]*)/.exec(url)[1] }), false) }

/// Đưa ảnh kiểu cũ trong `ydoc` ra kho. Chỉ thay thuộc tính sau khi kho báo đã ghi xong, và sửa ngay trên nút Yjs có sẵn:
/// hai máy cùng làm thì cùng ra một mã nên không mất, không thành hai ảnh. Nguồn 'tep' không vào lịch sử hoàn tác.
/// Trả về hàm gọi mỗi khi trang đổi.
export function adoptImages (ydoc, strict = false) {
  const bad = new Set(); let busy = false; let again = false
  const run = async () => {
    if (busy) { again = true; return }
    busy = true
    try {
      do {
        again = false
        for (const el of [...ydoc.getXmlFragment('content').createTreeWalker((x) => x instanceof Y.XmlElement && x.nodeName === 'image')]) {
          const src = el.getAttribute('src'); if (!isInline(src) || el.getAttribute('file') || bad.has(src)) continue
          let a; try { a = await fromURL(src) } catch (e) { if (strict) throw e; console.warn('adoptImages', e.message); bad.add(src); setTimeout(() => bad.delete(src), 60000); continue }
          if (ydoc.isDestroyed || !el.doc || el.getAttribute('src') !== src) continue // trong lúc chờ, ảnh đã bị xoá hoặc máy khác đổi rồi
          ydoc.transact(() => { for (const [k, v] of Object.entries(a)) if (v != null) el.setAttribute(k, v); el.removeAttribute('src') }, 'tep')
        }
      } while (again)
    } finally { busy = false }
  }
  return strict ? run : () => { run().catch((e) => console.error(e)) }
}
/// Như trên cho một trang chưa vào Yjs (nhập từ file .md)
export async function adoptDoc (doc) {
  const walk = async (n) => {
    if (n.type === 'image' && isInline(n.attrs?.src)) {
      try { Object.assign(n.attrs, await fromURL(n.attrs.src)) } catch (e) { console.warn('adoptDoc', e) }
    }
    for (const c of n.content || []) await walk(c)
    return n
  }
  return doc.type.schema.nodeFromJSON(await walk(doc.toJSON()))
}
/// Khối viết lại sao cho cùng một ảnh, lưu kiểu cũ hay mới, đều ra một chuỗi (để so hai phiên bản)
export function sameKey (node) {
  return JSON.stringify(node.toJSON(), (k, v) => {
    if (v?.type !== 'image' || !v.attrs) return v
    const { src, file, size, thumb, w, h, ...rest } = v.attrs
    return { ...v, attrs: { ...rest, pic: file || (isInline(src) && bytesOf(src) ? hashOf(bytesOf(src)) : src) } }
  })
}

// ---------- Hiện ảnh ----------
function frame (img, a) { // giữ đúng khung từ đầu để trang không nhảy khi ảnh về
  const w = num(a.width) || num(a.w); const r = num(a.width) && num(a.height) ? [num(a.width), num(a.height)] : num(a.w) && num(a.h) ? [num(a.w), num(a.h)] : null
  img.classList.toggle('img-auto-width', !w)
  img.classList.toggle('img-auto-height', !r)
  img.style.width = w ? w + 'px' : ''; img.style.height = ''; img.style.aspectRatio = r ? r.join(' / ') : ''
}
const small = (img, a) => { img.src = safeThumb(a.thumb); img.classList.add('img-small') }
const real = (img, url) => { if (img.getAttribute('src') !== url) img.src = url; img.classList.remove('img-small') }

// ảnh nào đang nằm trong màn hình thì tải trước
const seen = new WeakMap()
const eyes = new IntersectionObserver((all) => { for (const e of all) if (e.isIntersecting) { seen.get(e.target)?.(); eyes.unobserve(e.target) } }, { rootMargin: '200px' })

const ALIGN = { center: 'display:block;margin-left:auto;margin-right:auto', right: 'display:block;margin-left:auto' }
export const Picture = Image.extend({
  addAttributes () {
    const data = (key, read = (v) => v) => ({ default: null, parseHTML: (el) => validFile(el.dataset.file) ? read(el.dataset[key]) ?? null : null, renderHTML: (a) => a.file && a[key] != null ? { ['data-' + key]: a[key] } : {} })
    return {
      ...this.parent?.(),
      src: { default: null, parseHTML: (el) => validFile(el.dataset.file) ? null : el.getAttribute('src'), renderHTML: (a) => ({ src: a.file ? safeThumb(a.thumb) : a.src }) },
      file: data('file'), size: data('size', num), w: data('w', num), h: data('h', num),
      // căn giữa hoặc phải; có style để bản tải về HTML và bản in cũng căn đúng
      align: { default: null, parseHTML: (el) => ALIGN[el.dataset.align] ? el.dataset.align : null, renderHTML: (a) => ALIGN[a.align] ? { 'data-align': a.align, style: ALIGN[a.align] } : {} },
      thumb: { default: null, parseHTML: (el) => validFile(el.dataset.file) && safeThumb(el.getAttribute('src')) !== BLANK ? el.getAttribute('src') : null, renderHTML: () => ({}) }
    }
  },
  addNodeView () {
    const { directions, minWidth, minHeight } = this.options.resize
    return ({ node, getPos, editor }) => {
      const img = document.createElement('img'); let current; let turn = 0; let off = () => {}
      const view = new ResizableNodeView({
        element: img, editor, node, getPos,
        onResize: (w, h) => { img.style.width = w + 'px'; img.style.height = h + 'px' },
        onCommit: (width, height) => { const pos = getPos(); if (pos !== undefined) editor.chain().setNodeSelection(pos).updateAttributes('image', { width, height }).run() },
        onUpdate: (n) => { if (n.type !== node.type) return false; paint(n); return true },
        options: { directions, min: { width: minWidth, height: minHeight }, preserveAspectRatio: true }
      })
      view.stopEvent = (e) => !!e.target.closest?.('.img-wait')
      const select = () => {
        const pos = getPos()
        if (pos !== undefined) editor.chain().focus().setNodeSelection(pos).run()
      }
      const replace = () => {
        const input = document.createElement('input'); input.type = 'file'; input.accept = 'image/*'
        const mine = turn
        input.onchange = async () => {
          if (!input.files[0]) return
          try {
            const attrs = await storeImage(input.files[0])
            if (mine !== turn || editor.isDestroyed) return
            const pos = getPos(); const n = pos == null ? null : editor.state.doc.nodeAt(pos)
            if (n?.type === node.type) editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, null, { ...n.attrs, ...attrs }))
          } catch (e) { notice(t('Chưa chèn được ảnh'), t(e.message)) }
        }
        input.click()
      }
      const load = async (a, now = false) => {
        const mine = ++turn; off()
        const ac = new AbortController(); const { signal } = ac
        const retry = () => load(current, true)
        const bar = imageProgress(view.wrapper, {
          retry, replace, select,
          delete: () => { const pos = getPos(); if (pos !== undefined) editor.chain().focus().deleteRange({ from: pos, to: pos + 1 }).run() }
        })
        let stop = () => {}; let own; let waiting = false
        const unwatch = () => { stop(); seen.delete(img); eyes.unobserve(img) }
        off = () => { ac.abort(); unwatch(); bar(null); if (own) URL.revokeObjectURL(own) }
        small(img, a); bar({})
        try {
          let url
          if (validFile(a.file)) {
            url = readyURL(a.file)
            if (!url) {
              waiting = true
              stop = watchFile(a.file, a.size, (p) => bar(p))
              if (!now) {
                seen.set(img, () => getFile(a.file, a.size, { now: true, signal }).catch((e) => { if (!signal.aborted) console.warn(e) }))
                eyes.observe(img)
              }
              const b = await getFile(a.file, a.size, { now, signal })
              if (mine !== turn) return
              url = readyURL(a.file) || (own = URL.createObjectURL(b))
            }
          } else {
            if (!isInline(a.src) || (a.src.includes(';base64,') && !bytesOf(a.src)?.length)) return bar({ bad: true })
            url = a.src
          }
          waiting = false
          unwatch()
          const decoded = new window.Image(); decoded.src = url; await decoded.decode()
          if (mine === turn) { real(img, url); bar({ state: 'decoded' }) }
        } catch (e) {
          if (mine !== turn) return
          unwatch(); bar({ bad: true }); console.warn('image', e)
          // Mất kết nối với app lúc xin tệp: giữ theo dõi để tự hiện khi kho có bản đủ.
          if (waiting) stop = watchFile(a.file, a.size, (p) => {
            if (p.state === 'ready' && mine === turn) retry()
          })
        }
      }
      const paint = (n) => {
        const a = n.attrs; frame(img, a); for (const k of ['alt', 'title']) if (a[k]) img.setAttribute(k, a[k]); else img.removeAttribute(k)
        if (validFile(a.file)) img.dataset.file = a.file; else delete img.dataset.file
        if (ALIGN[a.align]) view.dom.dataset.align = a.align; else delete view.dom.dataset.align
        const same = current && ['file', 'src', 'size'].every((k) => current[k] === a[k])
        current = a
        if (!same) load(a)
      }
      paint(node)
      const destroy = view.destroy.bind(view); view.destroy = () => { turn++; off(); eyes.unobserve(img); destroy() }
      return view
    }
  }
})
/// Các ảnh trong một mảng HTML chỉ để xem (lịch sử, thẻ ôn tập)
export function drawImages (box) {
  for (const img of box.querySelectorAll('img[data-file]')) {
    const { file, size, w, h } = img.dataset; if (!validFile(file)) continue
    frame(img, { w, h, width: img.getAttribute('width'), height: img.getAttribute('height') }); const url = readyURL(file)
    if (url) real(img, url); else { img.classList.add('img-small'); getFile(file, num(size), { now: true }).then((b) => { if (img.isConnected) real(img, readyURL(file) || URL.createObjectURL(b)) }, () => {}) }
  }
}

// ---------- Xuất ra ngoài ----------
const dataURL = (blob) => new Promise((resolve, reject) => { const r = new FileReader(); r.onerror = () => reject(r.error); r.onload = () => resolve(r.result); r.readAsDataURL(blob) })
/// Ảnh thật của cả trang: Map mã -> { url, small }. Chờ ảnh đang tải; người dùng có thể chọn dùng ảnh nhỏ cho các ảnh còn thiếu
/// (small = true). null = người dùng thôi không xuất nữa.
export async function gatherImages (doc) {
  const want = new Map(); const out = new Map()
  doc.descendants((n) => { if (n.type.name === 'image' && validFile(n.attrs.file)) want.set(n.attrs.file, n.attrs) })
  const all = Promise.all([...want].map(async ([h, a]) => {
    try { const url = await dataURL(await getFile(h, a.size, { now: true })); out.set(h, { url }) } catch (e) { console.warn(e) }
  })).then(() => out.size === want.size ? 'du' : 'thieu')
  if (await Promise.race([all, new Promise((resolve) => setTimeout(resolve, 600))]) === 'du') return out
  const ask = dialog({ title: t('Đang chờ ảnh tải về'), text: t('Còn {n} ảnh chưa tải xong. Cứ để đây, đủ ảnh là app làm tiếp. Không muốn chờ thì các ảnh đó sẽ là bản nhỏ và mờ.', { n: want.size - out.size }), ok: t('Dùng ảnh nhỏ') })
  const box = [...document.querySelectorAll('dialog[open]')].at(-1)
  const r = await Promise.race([all, ask])
  if (r === 'du') box.close()
  else if (!(r === 'thieu' ? await ask : r)) return null
  for (const [h, a] of want) if (!out.has(h)) out.set(h, { url: safeThumb(a.thumb), small: true })
  return new Map(out)
}
export const smallNote = () => t('ảnh thu nhỏ, lúc xuất chưa tải xong ảnh thật')
/// Chờ các ảnh đã có hiện hẳn lên trang, để bản in không bị trống
export async function settleImages (page, photos) {
  const undo = []
  await Promise.all([...page.querySelectorAll('.prose img[src]')].map(async (img) => {
    const p = photos.get(img.dataset.file)
    if (p) {
      const old = img.src
      img.src = p.url
      if (p.small) img.parentElement.dataset.printNote = smallNote()
      undo.push(() => {
        if (img.src === p.url) img.src = old
        if (img.parentElement) delete img.parentElement.dataset.printNote
      })
    }
    try { await img.decode() } catch (e) { console.warn(e) }
  }))
  return () => undo.forEach((f) => f())
}

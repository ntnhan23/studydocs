// Tách khỏi hàng đợi đính kèm. Chỉ mở một worker đọc chữ tại một thời điểm.
import { net } from './net.js'
import { localFile, pendingPdfs, saveText, validFile, webIndex, savePdfRefs, hasWebFile } from './files.js'
import { readPdf, pagesText } from './pdfview.js'

const waiting = new Set()
const unreadable = new Set()
let timer, running = false
export function indexPdfs (hash) {
  if (validFile(hash)) waiting.add(hash)
  if (!timer) timer = setTimeout(run, 250)
}
async function run () {
  timer = null
  if (running) return
  running = true
  try {
    // Nhiều cửa sổ có thể cùng thấy một tệp vừa tải. Kiểm tra lại sau khi giữ khoá.
    if (navigator.locks) await navigator.locks.request('studydocs-pdf', drain)
    else await drain()
  } catch (e) { console.warn('PDF', e) } finally {
    running = false
    if (waiting.size) indexPdfs()
  }
}
async function drain () {
  const web = net.mode === 'ble'
  const hashes = [...waiting]; waiting.clear()
  const pending = web ? hashes : await pendingPdfs()
  for (const hash of pending) {
    if (!validFile(hash) || unreadable.has(hash)) continue
    let doc
    try {
      if (web && await webIndex('pdf:' + hash)) continue
      const blob = await localFile(hash)
      if (!blob) continue
      const signal = AbortSignal.timeout(120000)
      let pages
      try {
        if (!new TextDecoder().decode(await blob.slice(0, 1024).arrayBuffer()).includes('%PDF-')) {
          unreadable.add(hash); continue
        }
        doc = await readPdf(blob, signal)
        const timeout = new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
        pages = await Promise.race([pagesText(doc.pdf, null, () => !signal.aborted), timeout])
      } catch (e) { unreadable.add(hash); throw e }
      signal.throwIfAborted()
      // Bản quét cũng được đánh dấu đã đọc để không thử lại sau mỗi lần mở.
      await saveText(hash, pages.some(Boolean) ? pages : [])
    } catch (e) { console.warn('PDF', e) } finally { await doc?.stop() }
  }
}
export function startPdfIndex () {
  if (net.mode !== 'ws') return
  indexPdfs()
  // Kể cả bản tải xong sau khi đã rời trang có thẻ tệp.
  setInterval(() => { if (!document.hidden) indexPdfs() }, 30000)
}

// Bản HTML không có kho Rust. Giữ liên kết trang → tệp ngay trong IndexedDB,
// chỉ tra những trang thuộc phòng hiện tại hoặc trang đang mở từ bộ nhớ máy.
export function rememberPdfs (id, editor) {
  let last
  return () => {
    const refs = new Map()
    editor.state.doc.descendants(({ type, attrs }) => {
      if (type.name === 'file' && attrs.mime === 'application/pdf' && validFile(attrs.file)) refs.set(attrs.file, String(attrs.name).slice(-180))
    })
    const value = JSON.stringify([...refs])
    if (value !== last) { last = value; savePdfRefs(id, [...refs]).catch(e => console.warn('IndexedDB', e)) }
  }
}
const fold = s => s.normalize('NFD').replace(/\p{M}/gu, '').replace(/\u0111/gi, 'd').toLowerCase()
function snippet (text, terms) {
  const plain = fold(text)
  if (!terms.every(term => plain.includes(term))) return
  const first = Math.min(...terms.map(term => plain.indexOf(term)))
  const parts = []; let pos = 0
  const ranges = []
  for (const term of terms) {
    for (let i = plain.indexOf(term); i >= 0 && i < first + 120; i = plain.indexOf(term, i + term.length)) ranges.push([i, i + term.length])
  }
  for (const c of text) {
    const at = pos; pos += fold(c).length
    if (pos <= first - 45) continue
    if (at >= first + 200) break
    const on = ranges.some(([a, b]) => at >= a && at < b)
    if (parts.at(-1)?.[1] === on) parts.at(-1)[0] += c
    else parts.push([c, on])
  }
  return parts
}
export async function webPdfHits (docs, q, alive = () => true) {
  const terms = [...new Set(fold(q.slice(0, 200)).split(/\s+/).filter(Boolean))].slice(0, 8)
  const found = []
  if (!terms.length) return found
  for (const d of docs) {
    if (!alive()) return []
    const refs = await webIndex('refs:' + d.id) || []
    for (const [file, name] of refs) {
      if (!await hasWebFile(file)) continue
      const pages = await webIndex('pdf:' + file)
      if (!pages) { indexPdfs(file); continue }
      let count = 0; let since = performance.now()
      for (const [i, text] of pages.entries()) {
        if (!alive()) return []
        if (performance.now() - since > 12) { await new Promise(resolve => setTimeout(resolve)); since = performance.now() }
        const parts = snippet(text, terms)
        if (!parts) continue
        found.push([d, { file, name, page: i + 1, parts }])
        if (found.length >= 60) return found
        if (++count === 3) break
      }
    }
  }
  return found
}

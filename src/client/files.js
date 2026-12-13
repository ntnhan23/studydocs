// Tệp đính kèm (ảnh, PDF...): cất theo mã nội dung (sha256), tài liệu chỉ ghi mã. Mở bằng app thì core/src/files.rs giữ kho
// và lo tải; mở thẳng file HTML thì phần "web" dưới đây làm việc đó qua net.js, theo đúng giao thức của files.rs.
import { sha256 } from '@noble/hashes/sha2.js'
import { net, link, FILES } from './net.js'
import { t } from './prefs.js'
import { hex, unhex } from './lock.js'

export const MAX_FILE = 64 << 20
const PIECE = 12 * 1024; const HEAD = 40; const WINDOW = 3; const COLD = 4000; const AGAIN = 8000
export const validFile = (h) => typeof h === 'string' && /^[0-9a-f]{64}$/.test(h)
export const hashOf = (bytes) => hex(sha256(bytes))

// kiểu tệp đoán theo mấy byte đầu; kho không ghi kiểu
async function typed (blob) {
  const b = new Uint8Array(await blob.slice(0, 16).arrayBuffer()); const s = String.fromCharCode(...b)
  const type = s.startsWith('\x89PNG') ? 'image/png' : b[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg' : s.startsWith('GIF8') ? 'image/gif' : s.startsWith('RIFF') && s.slice(8, 12) === 'WEBP' ? 'image/webp'
    : s.startsWith('BM') ? 'image/bmp' : s.slice(4, 12) === 'ftypavif' ? 'image/avif' : s.startsWith('%PDF') ? 'application/pdf' : /^\s*<(svg|\?xml)/.test(s) ? 'image/svg+xml' : ''
  return new Blob([blob], { type })
}
/// Đo tốc độ thật trong 8 giây gần nhất (byte/giây)
function meter () {
  let from = 0; let recent = []; let last = null
  return {
    get last () { return last },
    start () { const t = recent.at(-1)?.[0] || from; if (Date.now() - t > AGAIN) { recent = []; from = Date.now() } },
    add (n) { const now = Date.now(); while (recent.length && now - recent[0][0] > AGAIN) from = recent.shift()[0]; recent.push([now, n]); if (now - from > 20) last = Math.round(recent.reduce((s, r) => s + r[1], 0) / (now - from) * 1000) }
  }
}

// ---------------------------------------------------------------- mở bằng app
const call = async (path, opt) => { const r = await fetch('/api/files' + path, opt); if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || t('Ứng dụng không trả lời')); return r }
const json = (body) => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
const damaged = new Set()
async function probe (hash, method) {
  const r = await call(`/${hash}?co`, { method })
  if (r.headers.has('x-file-damaged')) damaged.add(hash)
  else if (r.status === 200) damaged.delete(hash)
  return r
}
const app = {
  async put (blob) { const { hash, size } = await (await call('', { method: 'POST', body: blob })).json(); return { hash, size } },
  async get (hash) { const r = await probe(hash, 'GET'); return r.status === 200 ? r.blob() : null },
  has: async (hash) => (await probe(hash, 'HEAD')).status === 200,
  want: (hash, size, now, limit) => call(`/${hash}/want`, json({ size, now, limit })),
  stop: (hash) => call(`/${hash}/want`, { method: 'DELETE' }),
  text: (hash, pages) => call(`/${hash}/text`, json({ pages })),
  list: () => net.status.files || [],
  rate: () => net.status.fileRate ?? null
}

// ---------------------------------------------------------------- mở thẳng file HTML
// Kho trong IndexedDB: 'tep' = tệp đủ (mã -> Blob), 'do' = mẩu của tệp đang dở ('mã/vị trí' -> bytes). Trình duyệt không cho thì giữ trong bộ nhớ.
const memory = new Map()
const base = () => (base.open ||= new Promise((resolve) => {
  try {
    const r = indexedDB.open('studydocs:attachments', 1)
    r.onupgradeneeded = () => { r.result.createObjectStore('tep'); r.result.createObjectStore('do') }
    r.onsuccess = () => {
      const db = r.result
      cleanParts(db)
      resolve(db)
    }
    r.onerror = () => resolve(null)
  } catch { resolve(null) }
}))
// Đọc kho cũ theo nhu cầu. Không nâng phiên bản hay xoá kho vì có thể là tài liệu "tep".
async function legacy (hash) {
  const blob = await new Promise((resolve) => {
    let r
    try { r = indexedDB.open('studydocs-tep') } catch { return resolve(null) }
    r.onupgradeneeded = () => r.transaction.abort()
    r.onerror = r.onblocked = () => resolve(null)
    r.onsuccess = () => {
      const db = r.result
      try {
        if (!db.objectStoreNames.contains('tep')) return resolve(null)
        const q = db.transaction('tep').objectStore('tep').get(hash)
        q.onsuccess = () => resolve(q.result); q.onerror = () => resolve(null)
      } finally { db.close() }
    }
  })
  if (!(blob instanceof Blob) || blob.size > MAX_FILE || hashOf(new Uint8Array(await blob.arrayBuffer())) !== hash) return null
  await save(hash, blob)
  return blob
}
async function store (name, mode, f) {
  const d = await base(); if (!d) return undefined
  return new Promise((resolve, reject) => { const x = d.transaction(name, mode); const r = f(x.objectStore(name)); x.oncomplete = () => resolve(r?.result); x.onabort = x.onerror = () => reject(x.error) })
}
// Bản web chỉ nối một chủ phòng. Đếm trong cùng giao dịch để cả các thẻ khác cũng dùng chung trần.
function cleanParts (db) {
  const s = db.transaction('do', 'readwrite').objectStore('do')
  const keys = s.getAllKeys()
  keys.onsuccess = () => {
    for (const hash of new Set(keys.result.map((k) => k.split('/')[0]).filter(validFile))) {
      const at = s.get('@' + hash)
      at.onsuccess = () => {
        if (!at.result || Date.now() - at.result > 86400000) {
          s.delete(pieces(hash)); s.delete('@' + hash)
        }
      }
    }
  }
}
function savePart (hash, at, data) {
  store('do', 'readwrite', (s) => {
    const count = s.count()
    count.onsuccess = () => {
      if ((count.result + 2) * PIECE > (128 << 20)) return
      s.put(Date.now(), '@' + hash)
      s.put(data, hash + '/' + at)
    }
  }).catch((e) => console.warn('IndexedDB', e))
}
async function save (key, value, durable = false) { // kho đầy hay bị chặn thì vẫn giữ được tới khi đóng trang
  try { if (await base()) { await store('tep', 'readwrite', (s) => s.put(value, key)); memory.delete(key); link.fileError = memory.size > 0; return } } catch (e) { console.warn('IndexedDB', e) }
  if (durable) throw new Error(t('Không lưu được tệp xuống ổ cứng'))
  memory.set(key, value)
  link.fileError = true; link.emit()
}
const pieces = (hash) => IDBKeyRange.bound(hash + '/', hash + '0') // '0' đứng ngay sau '/'
const wants = new Map() // mã -> { size, now, stopped, parts: Map(vị trí -> bytes), got, asked: Map(vị trí -> lúc xin), tried, rx }
const down = meter(); const up = meter(); let air = 0; const sent = new Map(); const changed = new Set()
const tell = () => { if (!tell.timer) tell.timer = setTimeout(() => { tell.timer = 0; changed.forEach((f) => f()) }, 100) }
// Giữ Blob bất biến của lần đọc gần nhất để không băm lại cả tệp lớn với mỗi mẩu 12 KB.
let checked
const web = {
  async put (blob, durable) {
    const bytes = new Uint8Array(await blob.arrayBuffer()); const hash = hashOf(bytes)
    await save(hash, new Blob([bytes]), durable); wants.delete(hash); tell()
    return { hash, size: bytes.length }
  },
  async get (hash) {
    const cached = memory.get(hash) || recentFiles.get(hash)?.blob
    if (cached) return cached
    if (checked?.hash === hash) return checked.blob
    const b = await store('tep', 'readonly', (s) => s.get(hash))
    if (!b) return legacy(hash)
    if (!(b instanceof Blob) || !b.size || b.size > MAX_FILE || hex(new Uint8Array(await crypto.subtle.digest('SHA-256', await b.arrayBuffer()))) !== hash) {
      damaged.add(hash)
      return null
    }
    damaged.delete(hash)
    checked = { hash, blob: b }
    return b
  },
  has: async (hash) => !!await web.get(hash),
  async want (hash, size, now, limit, signal) {
    if (await web.has(hash)) return
    signal?.throwIfAborted()
    let w = wants.get(hash)
    if (!w) {
      wants.set(hash, w = { size, limit, loading: true, now: false, stopped: true, parts: new Map(), got: 0, asked: new Map(), tried: 0, rx: 0 })
      const keys = await store('do', 'readonly', (s) => s.getAllKeys(pieces(hash), Math.ceil(size / PIECE))).catch(() => []) || []; const data = await store('do', 'readonly', (s) => s.getAll(pieces(hash), Math.ceil(size / PIECE))).catch(() => []) || []
      keys.forEach((k, i) => { const at = Number(k.split('/')[1]); if (!w.parts.has(at) && data[i]?.length === Math.min(PIECE, size - at)) { w.parts.set(at, data[i]); w.got += data[i].length } })
      w.loading = false
      if (signal?.aborted && w.stopped && wants.get(hash) === w) wants.delete(hash)
      if (w.got === size) { w.got -= w.parts.get(0).length; w.parts.delete(0) } // đủ mẩu mà lần trước chưa kịp kiểm: xin lại một mẩu để chốt
    }
    signal?.throwIfAborted()
    // Ảnh vừa lọt vào màn hình chỉ cần lên đầu hàng, không xin lại mẩu đang đi.
    if (w.stopped || (now && !w.rx)) w.tried = 0
    if (w.stopped) w.bad = 0
    w.stopped = false; w.now ||= now; w.limit = w.now ? MAX_FILE : limit; pump(); tell()
  },
  async stop (hash) { const w = wants.get(hash); if (w) { w.stopped = true; w.now = false; w.asked.clear(); link.sendCtrl({ t: 'filestop', f: hash }); tell() } },
  text: (hash, pages) => save('pdf:' + hash, pages),
  list: () => [...wants].map(([hash, w]) => { const run = !w.stopped && Date.now() - w.rx < 6000; return { hash, bad: !!w.bad, have: w.got, size: w.size, rate: run ? down.last || 0 : 0, state: w.stopped ? 'stop' : run ? 'run' : 'wait' } }),
  rate: () => down.last ?? up.last
}
/// Xin các mẩu còn thiếu: xem `asks` trong files.rs
function pump () {
  if (!link.connected) return
  const now = Date.now(); const recent = (t) => now - t < COLD; const patience = recent(air) ? AGAIN * 3 : AGAIN
  const order = [...wants].filter(([, w]) => !w.stopped && !w.loading).sort(([, a], [, b]) => b.now - a.now || a.size - b.size)
  const free = (w) => { const out = []; for (let at = 0; at < w.size; at += PIECE) if (!w.parts.has(at) && !w.asked.has(at)) { out.push(at); if (out.length === WINDOW) break } return out }
  for (const [hash, w] of order) if (!recent(w.rx) && [...w.asked.values()].some((x) => now - x > patience)) {
    w.asked.clear()
    w.timeouts = (w.timeouts || 0) + 1
    if (w.timeouts >= 2) resetParts(hash, w)
  }
  // Mọi tệp cùng đi qua một chủ phòng. Giới hạn chung để mẩu đang xếp hàng
  // không hết hạn trước khi tới lượt phát. Chỉ dò một mẩu nếu chưa thấy nguồn.
  let room = WINDOW
  for (const [, w] of order) if (!w.absent) room -= w.asked.size
  for (const [hash, w] of order) {
    if (room <= 0) break
    const hot = recent(w.rx)
    if (!hot && (w.asked.size || now - w.tried <= AGAIN)) continue
    const a = free(w).slice(0, hot ? room : 1)
    if (!a.length) continue
    room -= a.length
    if (!hot) w.tried = now
    w.absent = false; a.forEach((at) => w.asked.set(at, now)); down.start(); link.sendCtrl({ t: 'fileget', f: hash, s: w.size, a })
  }
}
function clearParts (hash) {
  return store('do', 'readwrite', (s) => { s.delete(pieces(hash)); s.delete('@' + hash) }).catch((e) => console.warn('IndexedDB', e))
}
function resetParts (hash, w) {
  w.asked.clear(); w.parts.clear(); w.got = w.timeouts = 0
  clearParts(hash)
}
async function onPiece (msg) {
  if (msg.length <= HEAD) return
  const hash = hex(msg.subarray(0, 32)); const dv = new DataView(msg.buffer, msg.byteOffset); const size = dv.getUint32(32); const at = dv.getUint32(36); const data = msg.slice(HEAD); const w = wants.get(hash)
  if (!w || w.stopped || !size || size > MAX_FILE || at % PIECE || at >= size || data.length !== Math.min(PIECE, size - at)) return
  if (!w.asked.has(at)) return
  if (w.size !== size) { resetParts(hash, w); w.size = size }
  if (size > w.limit) { w.stopped = true; w.asked.clear(); tell(); return }
  w.timeouts = 0
  w.asked.delete(at); w.rx = air = Date.now()
  if (w.parts.has(at)) return pump()
  down.add(data.length); w.parts.set(at, data); w.got += data.length; savePart(hash, at, data); tell()
  if (w.got < size) return pump()
  const all = new Uint8Array(size); w.parts.forEach((d, at) => all.set(d, at))
  if (hashOf(all) === hash) {
    await save(hash, new Blob([all])); damaged.delete(hash); wants.delete(hash)
  } else {
    console.warn('sha256', hash); w.parts.clear(); w.got = 0; w.bad = (w.bad || 0) + 1
    if (w.bad >= 3) { w.stopped = true }
  }
  if (!memory.has(hash)) await clearParts(hash)
  pump(); tell()
}
async function serve (m) {
  if (!validFile(m.f) || !link.sharedFile(m.f)) return
  const session = link.joined
  const blob = await web.get(m.f)
  if (session !== link.joined || !link.sharedFile(m.f)) return
  if (!blob) return link.sendCtrl({ t: 'fileno', f: m.f })
  for (const at of Array.isArray(m.a) ? m.a.slice(0, 8) : []) {
    if (!Number.isInteger(at) || at < 0 || at % PIECE || at >= blob.size) continue
    const key = m.f + '/' + at; if (Date.now() - (sent.get(key) || 0) < AGAIN) continue
    sent.set(key, Date.now()); if (sent.size > 500) sent.delete(sent.keys().next().value)
    const data = new Uint8Array(await blob.slice(at, at + PIECE).arrayBuffer()); const msg = new Uint8Array(HEAD + data.length)
    msg.set(unhex(m.f)); new DataView(msg.buffer).setUint32(32, blob.size); new DataView(msg.buffer).setUint32(36, at); msg.set(data, HEAD)
    if (session !== link.joined || !link.sharedFile(m.f)) return
    link.send(FILES, msg, m.f)
  }
}
link.files = {
  wanting: () => [...wants.values()].some((w) => !w.stopped),
  air: () => { air = Date.now() },
  piece: (msg) => { onPiece(msg).catch((e) => console.error(e)) },
  async ctrl (m) {
    if (m.t === 'fileget') return serve(m)
    if (m.t === 'filehave' && Array.isArray(m.f)) {
      for (const h of m.f.slice(0, 32)) link.uploads.delete(h)
      link.trimFiles()
    }
    if (m.t === 'filewho' && Array.isArray(m.f)) {
      const session = link.joined; const have = []
      for (const h of m.f.slice(0, 32)) if (validFile(h) && link.sharedFile(h) && await web.has(h)) have.push(h)
      const f = have.filter((h) => link.sharedFile(h))
      if (session === link.joined && f.length) link.sendCtrl({ t: 'filehave', f })
    }
    if (m.t === 'fileno') { const w = wants.get(m.f); if (w && Date.now() - w.rx > COLD) { w.absent = true; pump() } }
  }
}
// filewho chỉ nhận filehave nếu chủ đã ghép và kiểm mã xong. Hỏi luân phiên để chịu được mất lời đáp.
setInterval(() => {
  if (!link.connected || !link.uploads.size) return
  const f = [...link.uploads.keys()].slice(0, 32)
  for (const h of f) { const id = link.uploads.get(h); link.uploads.delete(h); link.uploads.set(h, id) }
  link.sendCtrl({ t: 'filewho', f })
}, AGAIN)
let joined = false
link.onChange(() => { if (link.connected === joined) return; joined = link.connected; for (const w of wants.values()) { w.asked.clear(); w.tried = w.rx = 0 } sent.clear(); pump(); tell() })
setInterval(() => { if (wants.size) { pump(); tell() } }, 1000)

// ---------------------------------------------------------------- phần dùng chung
const kho = () => net.mode === 'ws' ? app : web
const recentFiles = new Map(); let held = 0 // tệp nhỏ vừa dùng, để hiện lại ngay: mã -> { blob, url }
function remember (hash, blob) {
  if (blob.size > 8 << 20 || recentFiles.has(hash)) return
  recentFiles.set(hash, { blob, url: URL.createObjectURL(blob) }); held += blob.size
  while (held > 96 << 20) { const [h, x] = recentFiles.entries().next().value; recentFiles.delete(h); held -= x.blob.size; URL.revokeObjectURL(x.url) }
}
/// Địa chỉ blob: của một tệp nhỏ đang có sẵn trong bộ nhớ, không thì null
export const readyURL = (hash) => recentFiles.get(hash)?.url || null

export async function putFile (blob, { durable = true } = {}) {
  if (!blob.size || blob.size > MAX_FILE) throw new Error(t('Tệp rỗng hoặc lớn quá 64 MB'))
  const r = await kho().put(blob, durable)
  if (net.mode === 'ble' && (link.connected || link.roomId)) link.staged.add(r.hash)
  damaged.delete(r.hash)
  remember(r.hash, await typed(blob)); look(r.hash)
  return r
}
/// Chờ tới khi máy này có tệp. now = người dùng đang nhìn: tải trước các tệp khác
export async function getFile (hash, size, { now = false, limit = MAX_FILE, signal } = {}) {
  if (!validFile(hash)) throw new Error(t('Mã tệp không hợp lệ'))
  for (;;) {
    signal?.throwIfAborted()
    const had = recentFiles.get(hash)?.blob; if (had) return had
    const got = await kho().get(hash).catch(() => null)
    if (got) { const b = await typed(got); signal?.throwIfAborted(); remember(hash, b); return b }
    if (!Number.isSafeInteger(size) || size < 1 || size > MAX_FILE) throw new Error(t('Tệp rỗng hoặc lớn quá 64 MB'))
    signal?.throwIfAborted()
    await new Promise((resolve, reject) => {
      const w = watcher(hash, size); w.wanted = true; w.limit = limit; w.again = Date.now()
      const finish = () => { off(); signal?.removeEventListener('abort', abort) }
      const abort = () => { finish(); reject(signal.reason) }
      const off = join(hash, (s) => {
        if (s.state === 'ready') { finish(); resolve() }
        if (s.state === 'stop' && limit < MAX_FILE) { w.wanted = false; finish(); reject(new DOMException('stop', 'AbortError')) }
      })
      signal?.addEventListener('abort', abort, { once: true })
      kho().want(hash, size, now, limit, signal).then(() => look(hash), (e) => { finish(); reject(e) })
    })
  }
}
/// Theo dõi một tệp mà không bắt đầu tải. cb({ state, have, size, rate, eta })
export function watchFile (hash, size, cb) {
  if (!validFile(hash)) { cb({ state: 'stop', have: 0, size, rate: 0, eta: null }); return () => {} }
  watcher(hash, size); const off = join(hash, cb); look(hash); return off
}
export function stopFile (hash) { const w = watching.get(hash); if (w) w.wanted = false; return kho().stop(hash).then(() => look(hash)) }
export const saveText = (hash, pages) => kho().text(hash, pages)
// Đọc tại chỗ, tuyệt đối không gọi want khi lập chỉ mục.
export const localFile = (hash) => validFile(hash) && kho().get(hash)
export const pendingPdfs = async () => (await call('/pdf-pending', { cache: 'no-store' })).json()
export const webIndex = (key) => memory.get(key) || store('tep', 'readonly', s => s.get(key))
// Kiểm tra khoá thay vì đọc lại cả tệp khi gõ từng chữ.
export const hasWebFile = async hash => validFile(hash) && !damaged.has(hash) &&
  (memory.has(hash) || recentFiles.has(hash) || !!await store('tep', 'readonly', s => s.getKey(hash)))
export const savePdfRefs = (id, refs) => save('refs:' + id, refs)
export const roughTime = (bytes) => { const r = kho().rate(); return r ? bytes / r : null }

const watching = new Map() // mã -> { size, cbs, last, wanted }
function watcher (hash, size) { let w = watching.get(hash); if (!w) watching.set(hash, w = { size, cbs: new Set(), last: '', wanted: false }); return w }
function join (hash, cb) { const w = watching.get(hash); w.cbs.add(cb); w.last = ''; return () => { w.cbs.delete(cb); if (!w.cbs.size && watching.get(hash) === w) watching.delete(hash) } }
async function look (hash) {
  const w = watching.get(hash); if (!w || w.busy || (w.done && w.last)) return
  const f = kho().list().find((x) => x.hash === hash); let s
  if (f) {
    w.size = f.size
    s = { state: f.state, have: f.have, size: f.size, rate: f.rate, eta: f.rate ? Math.max(0, f.size - f.have) / f.rate : null }
  } else {
    w.busy = true; const has = recentFiles.has(hash) || await kho().has(hash).catch(() => null); w.busy = false
    if (has === null) return // app không trả lời: để nguyên trạng thái cũ
    w.done = has
    if (has) s = { state: 'ready', have: w.size, size: w.size, rate: 0, eta: 0 }
    else {
      if (w.wanted && Date.now() - (w.again || 0) > 3000) { w.again = Date.now(); kho().want(hash, w.size, false, w.limit).catch(() => {}) }
      s = { state: w.wanted ? 'wait' : 'stop', have: 0, size: w.size, rate: 0, eta: null }
    }
  }
  if (s.state !== 'ready' && (f?.bad || damaged.has(hash))) s.bad = true
  const face = JSON.stringify(s); if (face === w.last) return
  w.last = face; for (const cb of [...w.cbs]) cb(s)
}
const lookAll = () => { for (const h of watching.keys()) look(h) }
net.onStatus(() => { if (net.mode === 'ws') for (const [h, w] of watching) { const on = app.list().some((x) => x.hash === h); if (on || w.on) look(h); w.on = on } })
changed.add(lookAll); setInterval(lookAll, 2000)

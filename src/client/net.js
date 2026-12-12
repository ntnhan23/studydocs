// Tầng "đường truyền": trang web nói chuyện với máy chủ bằng 1 trong 2 cách
//   - 'ws'  : WebSocket tới app StudyDocs đang chạy ngay trên máy này (127.0.0.1); app lo phần Bluetooth
//   - 'ble' : Web Bluetooth, khi mở thẳng file StudyDocs.html mà không chạy app
// Phía trên (Yjs + y-websocket) không cần biết đang đi đường nào: ở chế độ BLE ta đưa cho
// y-websocket một "WebSocket giả" (BleSocket) mà bên dưới là các mẩu dữ liệu Bluetooth.
import * as Y from 'yjs'
import { WebsocketProvider } from 'y-websocket'
import { deriveKey, unhex, UP, DOWN } from './lock.js'

export const SERVICE_UUID = '5d0c0001-7a3b-4c1e-9f52-5ad0c5000004'
const RX_UUID = '5d0c0002-7a3b-4c1e-9f52-5ad0c5000004'
const TX_UUID = '5d0c0003-7a3b-4c1e-9f52-5ad0c5000004'
const BROADCAST = 0xffff
export const FILES = 0xfffe // phòng dành riêng cho các mẩu tệp đính kèm, không phải tài liệu nào
const F_FIRST = 1; const F_LAST = 2
// Làn "hàng nặng" (ảnh): được cắt xen kẽ với làn thường để người khác vẫn gõ được trong lúc ảnh đang gửi.
// Mỗi mẩu của làn này mang thêm [mã u16][vị trí u32][tổng u32] để bên nhận chỉ xin lại đúng đoạn bị mất.
const F_BULK = 4; const BULK_MIN = 2048; const BULK_HEAD = 10

const params = new URLSearchParams(location.search)
const CHUNK = Math.max(20, Math.min(500, Number(params.get('chunk')) || 180))

// ---------- tiện ích ----------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0 }
  return t
})()
function crc32 (buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
export function roomHash (name) {
  let h = 0x811c9dc5
  for (const c of new TextEncoder().encode(name)) h = Math.imul(h ^ c, 0x01000193) >>> 0
  h = (h ^ (h >>> 16)) & 0xffff
  return h === 0 || h === BROADCAST || h === FILES ? 1 : h
}
// Tách thông điệp "cập nhật Yjs" [0][2][varbytes] để gộp các cập nhật đang chờ gửi
function parseUpdate (msg) {
  if (msg[0] !== 0 || msg[1] !== 2) return null
  let len = 0; let shift = 0; let pos = 2
  for (;;) { const b = msg[pos++]; len |= (b & 0x7f) << shift; if (b < 0x80) break; shift += 7 }
  return msg.subarray(pos, pos + len)
}
// Thông điệp con trỏ chỉ chứa đúng một người thì trả về mã người đó (để chỉ gộp con trỏ của cùng một người)
function cursorOwner (msg) {
  let p = 1
  while (msg[p++] & 0x80);
  if (msg[p++] !== 1) return null
  const from = p
  while (msg[p++] & 0x80);
  return msg.subarray(from, p).join()
}
function buildUpdate (upd) {
  const head = [0, 2]
  let n = upd.length
  while (n > 0x7f) { head.push(0x80 | (n & 0x7f)); n >>>= 7 }
  head.push(n)
  const out = new Uint8Array(head.length + upd.length)
  out.set(head); out.set(upd, head.length)
  return out
}

// ---------- "Bus": thứ thật sự chuyển từng mẩu byte ----------
class WebBluetoothBus {
  constructor () { this.device = null; this.rx = null; this.onchunk = null; this.ondisconnect = null }
  static supported () { return !!navigator.bluetooth }
  async pick (showAll) {
    const opts = showAll ? { acceptAllDevices: true, optionalServices: [SERVICE_UUID] } : { filters: [{ services: [SERVICE_UUID] }] }
    this.device = await navigator.bluetooth.requestDevice(opts) // hộp chọn thiết bị của trình duyệt
    this.device.addEventListener('gattserverdisconnected', () => { this.rx = null; this.ondisconnect && this.ondisconnect() })
  }
  get name () { return this.device?.name || 'máy chủ' }
  async open () {
    const gatt = await this.device.gatt.connect()
    const svc = await gatt.getPrimaryService(SERVICE_UUID)
    this.rx = await svc.getCharacteristic(RX_UUID)
    const tx = await svc.getCharacteristic(TX_UUID)
    tx.addEventListener('characteristicvaluechanged', (e) => {
      const v = e.target.value
      this.onchunk && this.onchunk(new Uint8Array(v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength)))
    })
    await tx.startNotifications()
  }
  async write (chunk) {
    if (!this.rx) throw new Error('mất kết nối')
    // Ghi "có phản hồi": chậm hơn một chút nhưng chắc chắn tới nơi, đúng thứ tự
    if (this.rx.writeValueWithResponse) await this.rx.writeValueWithResponse(chunk)
    else await this.rx.writeValue(chunk)
  }
  close () { try { this.device?.gatt?.disconnect() } catch {} }
}

// Bus giả lập qua WebSocket (?bus=ws://...) – chỉ để kiểm thử giao thức khi không có sóng Bluetooth
class DebugBus {
  constructor (url) { this.url = url; this.onchunk = null; this.ondisconnect = null }
  async pick () {}
  get name () { return 'bus giả lập' }
  open () {
    return new Promise((resolve, reject) => {
      const ws = this.ws = new WebSocket(this.url)
      ws.binaryType = 'arraybuffer'
      ws.onopen = () => resolve()
      ws.onerror = () => reject(new Error('không mở được bus'))
      ws.onmessage = (e) => this.onchunk && this.onchunk(new Uint8Array(e.data))
      ws.onclose = () => this.ondisconnect && this.ondisconnect()
    })
  }
  async write (chunk) { if (this.ws.readyState !== 1) throw new Error('mất kết nối'); this.ws.send(chunk) }
  close () { try { this.ws.close() } catch {} }
}

// ---------- BleLink: ghép/cắt mẩu, chia "phòng", lệnh điều khiển ----------
class BleLink {
  constructor () {
    this.sid = 1 + Math.floor(Math.random() * 0xfffd)
    this.bus = null
    this.up = false // có đường sóng
    this.connected = false // chủ phòng đã cho vào
    this.password = ''; this.salt = ''; this.key = null; this.locked = ''
    this.sockets = new Map() // roomHash -> BleSocket
    this.queue = []
    this.sending = false
    this.partial = null; this.bulk = new Map(); this.done = []; this.mid = 0; this.tx = this.rx = null
    this.rpc = new Map(); this.rpcN = 1
    this.listeners = new Set()
    this.retryTimer = null
  }
  onChange (fn) { this.listeners.add(fn); return () => this.listeners.delete(fn) }
  emit () { this.listeners.forEach((f) => { try { f() } catch (e) { console.error(e) } }) }
  emitSoon () { if (!this.emitTimer) this.emitTimer = setTimeout(() => { this.emitTimer = null; this.emit() }, 150) }

  async connect (bus) {
    this.bus = bus
    bus.onchunk = (c) => this.onChunk(c)
    bus.ondisconnect = () => this.onDisconnect()
    await this.open()
  }
  async open () {
    await this.bus.open()
    this.up = true; this.connected = false; this.salt = ''; this.key = null; this.locked = ''
    this.queue = []; this.partial = null; this.bulk.clear(); this.done = []
    this.sendPlain({ t: 'hello' })
    clearInterval(this.bulkTimer); this.bulkTimer = setInterval(() => this.stalled(), 1000)
    clearInterval(this.pingTimer)
    this.pingTimer = setInterval(() => {
      if (this.connected && this.queue.length === 0) this.sendCtrl({ t: 'ping' })
      if (!this.connected) { this.sendPlain({ t: 'hello' }); if (this.key) this.prove() } // lời chào có thể đã rơi; cũng để giữ đường nối
    }, 4000)
    this.emit()
  }
  // ---------- mật khẩu phòng (khớp với phần cùng tên trong hub.rs) ----------
  unlock (password) { this.password = password.trim(); this.prove(); this.emit() }
  prove () {
    if (!this.up || this.connected || !this.salt) return
    if (!this.password) { this.locked ||= 'need'; return }
    this.key = deriveKey(this.password, unhex(this.salt)); this.locked = ''
    this.sendPlain({ t: 'auth', p: this.key.proof(this.sid) })
  }
  onHello (m) {
    this.hostName = m.name
    if (m.lock) {
      if (this.connected && m.lock === this.salt) return // lời chào tới trễ
      if (this.connected) this.lostRoom()
      if (m.lock !== this.salt || !this.key) { this.salt = m.lock; this.prove() }
    } else if (this.password) this.locked = 'open' // phòng bỗng mất khoá: có thể là máy khác giả tên
    else this.enter()
    this.emit()
  }
  enter () { this.connected = true; this.locked = ''; this.emit() }
  lostRoom () {
    this.connected = false
    this.queue = []; this.partial = null; this.bulk.clear(); this.tx = this.rx = null
    for (const s of [...this.sockets.values()]) s._closed()
    for (const { reject } of this.rpc.values()) reject(new Error('mất kết nối'))
    this.rpc.clear()
    this.emit()
  }
  onDisconnect () {
    if (!this.up && this.retryTimer) return
    this.up = false
    clearInterval(this.pingTimer); clearInterval(this.bulkTimer)
    this.lostRoom()
    // tự nối lại (không cần bấm chọn thiết bị lần nữa)
    const retry = async () => {
      this.retryTimer = null
      if (this.up) return
      try { await this.open() } catch { this.retryTimer = setTimeout(retry, 3000) }
    }
    this.retryTimer = setTimeout(retry, 1500)
  }

  // gửi 1 thông điệp tới máy chủ (room 0 = điều khiển)
  send (room, msg) {
    if (!this.connected) return
    const last = this.queue[this.queue.length - 1]
    if (last && last.room === room && !last.body && !last.plain) {
      if (msg[0] === 1 && last.msg[0] === 1 && cursorOwner(msg) && cursorOwner(msg) === cursorOwner(last.msg)) { last.msg = msg; return } // vị trí con trỏ: chỉ cần cái mới nhất
      const a = last.msg.length < BULK_MIN && msg.length < BULK_MIN && parseUpdate(last.msg); const b = a && parseUpdate(msg)
      if (a && b) { last.msg = buildUpdate(Y.mergeUpdates([a, b])); return } // gộp các lần gõ đang chờ
    }
    this.queue.push({ room, msg, body: null, pos: 0 })
    this.pump()
  }
  sendCtrl (obj) { this.send(0, new TextEncoder().encode(JSON.stringify(obj))) }
  sendPlain (obj) { if (!this.up) return; this.queue.push({ room: 0, msg: new TextEncoder().encode(JSON.stringify(obj)), plain: true, body: null, pos: 0 }); this.pump() } // lời bắt tay: không mã hoá
  nextChunk () {
    // làn thường luôn đi trước; làn nặng lấp vào chỗ trống
    const item = this.queue.find((q) => q.msg.length < BULK_MIN) || this.queue[0]
    const bulk = item.msg.length >= BULK_MIN
    const head = bulk ? 5 + BULK_HEAD : 5
    if (!item.body) {
      const msg = this.key && !item.plain ? this.key.seal(UP, item.room, item.msg) : item.msg
      item.body = new Uint8Array(msg.length + 4)
      item.body.set(msg)
      new DataView(item.body.buffer).setUint32(msg.length, crc32(msg))
      if (bulk) item.mid = this.mid = (this.mid + 1) & 0xffff
    }
    const part = item.body.subarray(item.pos, item.pos + CHUNK - head)
    const chunk = new Uint8Array(head + part.length)
    const dv = new DataView(chunk.buffer)
    dv.setUint16(0, this.sid); dv.setUint16(2, item.room)
    const first = item.pos === 0
    if (bulk) { dv.setUint16(5, item.mid); dv.setUint32(7, item.pos); dv.setUint32(11, item.body.length) }
    item.pos += part.length
    const done = item.pos >= item.body.length
    chunk[4] = (first ? F_FIRST : 0) | (done ? F_LAST : 0) | (bulk ? F_BULK : 0)
    chunk.set(part, head)
    if (done) this.queue.splice(this.queue.indexOf(item), 1)
    if (bulk) { this.tx = done ? null : { done: item.pos, total: item.body.length }; this.emitSoon() }
    return chunk
  }
  async pump () {
    if (this.sending) return
    this.sending = true
    try {
      while (this.up && this.queue.length) await this.bus.write(this.nextChunk())
    } catch (e) {
      console.warn('BLE gửi lỗi', e)
      this.bus.close(); this.onDisconnect()
    } finally { this.sending = false }
  }

  onChunk (c) {
    if (c.length < 5) return
    const dv = new DataView(c.buffer, c.byteOffset)
    const dest = dv.getUint16(0); const room = dv.getUint16(2); const flags = c[4]
    const mine = dest === this.sid || (dest === BROADCAST && this.sockets.has(room))
    if (!mine) return
    if (flags & F_BULK) return this.onBulk(c, dv, room, flags)
    if (flags & F_FIRST) this.partial = { room, parts: [], size: 0 }
    const p = this.partial
    if (!p || p.room !== room) return
    p.parts.push(c.subarray(5)); p.size += c.length - 5
    if (!(flags & F_LAST)) return
    this.partial = null
    const buf = new Uint8Array(p.size); let o = 0
    for (const part of p.parts) { buf.set(part, o); o += part.length }
    this.deliver(room, buf)
  }
  onBulk (c, dv, room, flags) {
    const mid = dv.getUint16(5); const at = dv.getUint32(7); const total = dv.getUint32(11); const data = c.subarray(15)
    if (this.done.includes(mid) || at + data.length > total || total > 64 << 20) return
    let b = this.bulk.get(mid)
    if (!b || b.buf.length !== total || b.room !== room) { b = { room, buf: new Uint8Array(total), have: [], asked: 0 }; this.bulk.set(mid, b) }
    b.buf.set(data, at); b.touched = Date.now()
    // gộp đoạn vừa nhận vào danh sách các đoạn đã có
    const have = [...b.have, [at, at + data.length]].sort((x, y) => x[0] - y[0]); b.have = []
    for (const r of have) { const l = b.have[b.have.length - 1]; if (l && r[0] <= l[1]) l[1] = Math.max(l[1], r[1]); else b.have.push(r) }
    const done = b.have.length === 1 && b.have[0][0] === 0 && b.have[0][1] === total
    this.rx = done ? null : { done: b.have.reduce((s, r) => s + r[1] - r[0], 0), total }; this.emitSoon()
    if (done) {
      this.bulk.delete(mid); this.done.push(mid); if (this.done.length > 32) this.done.shift()
      this.deliver(room, b.buf)
    } else if (flags & F_LAST) this.askMissing(mid, b)
  }
  askMissing (mid, b) {
    if (Date.now() - b.asked < 1500) return
    b.asked = Date.now()
    const r = []; let at = 0
    for (const [x, y] of b.have) { if (x > at) r.push([at, x]); at = y }
    if (at < b.buf.length) r.push([at, b.buf.length])
    this.sendCtrl({ t: 'miss', m: mid, r: r.slice(0, 40) })
  }
  stalled () {
    for (const [mid, b] of this.bulk) {
      const quiet = Date.now() - b.touched
      if (quiet > 30000) { this.bulk.delete(mid); this.rx = null; this.emit() } else if (quiet > 1500) this.askMissing(mid, b)
    }
  }
  deliver (room, buf) {
    if (buf.length < 4 || crc32(buf.subarray(0, -4)) !== new DataView(buf.buffer).getUint32(buf.length - 4)) {
      console.warn('BLE: thông điệp hỏng, đồng bộ lại')
      this.sendCtrl({ t: 'slow' }); this.resetSockets(); return
    }
    let msg = buf.subarray(0, -4)
    if (this.key) {
      const m = this.key.open(DOWN, room, msg)
      if (m) msg = m
      else if (room !== 0) return
      else { // đã có khoá thì chỉ lời chào và lời từ chối được phép không mã hoá
        let o = null; try { o = JSON.parse(new TextDecoder().decode(msg)) } catch {}
        if (o?.t !== 'hello' && (o?.t !== 'denied' || this.connected)) return // đã vào phòng thì lời từ chối trần là giả
      }
    }
    if (room === 0) return this.onCtrl(JSON.parse(new TextDecoder().decode(msg)))
    this.sockets.get(room)?._message(msg)
  }
  onCtrl (m) {
    if (m.t === 'reset') return this.resetSockets()
    if (m.t === 'gone') { if (this.bulk.delete(m.m)) { this.rx = null; this.resetSockets() } return }
    if (m.t === 'hello') return this.onHello(m)
    if (m.t === 'in') { if (this.key) this.enter(); return }
    if (m.t === 'denied') { this.password = ''; this.key = null; this.locked = 'wrong'; return this.emit() }
    const waiter = this.rpc.get(m.n)
    if (waiter) { this.rpc.delete(m.n); clearTimeout(waiter.timer); clearInterval(waiter.again); waiter.resolve(m) }
  }
  // Đóng các "WebSocket giả" -> y-websocket tự mở lại và bắt tay đồng bộ từ đầu (tự chữa lành)
  resetSockets () { for (const s of [...this.sockets.values()]) s._closed() }
  call (obj) {
    return new Promise((resolve, reject) => {
      if (!this.connected) return reject(new Error('chưa kết nối'))
      const n = this.rpcN++
      // sóng có thể rớt câu hỏi hoặc câu trả lời; việc chỉ đọc thì hỏi lại được
      const again = ['list', 'find'].includes(obj.t) ? setInterval(() => { if (this.rpc.has(n) && this.connected) this.sendCtrl({ ...obj, n }); else clearInterval(again) }, 4000) : 0
      const timer = setTimeout(() => { clearInterval(again); this.rpc.delete(n); reject(new Error('máy chủ không trả lời')) }, 15000)
      this.rpc.set(n, { resolve, reject, timer, again })
      this.sendCtrl({ ...obj, n })
    })
  }
}

export const link = new BleLink()

// "WebSocket giả" cho y-websocket
class BleSocket {
  constructor (url) {
    this.room = decodeURIComponent(url.split('?')[0].split('/').pop())
    this.hash = roomHash(this.room)
    this.readyState = 0
    this.OPEN = 1 // y-websocket so readyState với ws.OPEN trước khi gửi
    this.onopen = this.onmessage = this.onclose = this.onerror = null
    setTimeout(() => {
      if (this.readyState !== 0) return
      if (!link.connected) return this._closed()
      link.sockets.get(this.hash)?._closed()
      link.sockets.set(this.hash, this)
      link.sendCtrl({ t: 'open', room: this.room })
      this.readyState = 1
      this.onopen && this.onopen({})
    }, 0)
  }
  send (data) {
    if (this.readyState !== 1) return
    const msg = data instanceof Uint8Array ? data : new Uint8Array(data)
    // Hỏi đồng bộ định kỳ trong lúc ảnh đang đi sẽ làm ảnh bị gửi lại từ đầu: bỏ qua lần này
    if (msg[0] === 0 && msg[1] === 0) { if (this.asked && (link.tx || link.rx)) return; this.asked = true }
    link.send(this.hash, msg)
  }
  close () {
    if (this.readyState === 1 && link.connected) link.sendCtrl({ t: 'close', h: this.hash })
    this._closed()
  }
  _message (msg) { this.onmessage && this.onmessage({ data: msg.slice().buffer }) }
  _closed () {
    if (this.readyState === 3) return
    this.readyState = 3
    if (link.sockets.get(this.hash) === this) link.sockets.delete(this.hash)
    setTimeout(() => this.onclose && this.onclose({ code: 1006 }), 0)
  }
}

// ---------- API dùng chung cho giao diện ----------
// status: { role: 'none'|'host'|'client', ble: 'off'|'starting'|'on'|'error', error, room, peers, connected, tx, rx, alive }
const post = async (path, body) => {
  const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(j.error || 'Ứng dụng không trả lời')
  return j
}
const listeners = new Set()
const setStatus = (s) => { net.status = s; listeners.forEach((f) => f(s)) }

export const net = {
  mode: 'ws', // 'ws' | 'ble'
  status: { role: 'none', ble: 'off', alive: true, peers: 0, connected: false },
  onStatus (fn) { listeners.add(fn); return () => listeners.delete(fn) },
  async start () {
    this.mode = location.protocol.startsWith('http') && !params.get('bus') ? 'ws' : 'ble'
    if (this.mode === 'ws') {
      let first
      const ready = new Promise((resolve) => { first = resolve })
      const open = () => {
        const ws = new WebSocket(`ws://${location.host}/api/events`)
        ws.onmessage = (e) => { setStatus({ ...JSON.parse(e.data), alive: true }); first() }
        ws.onclose = () => { setStatus({ ...net.status, alive: false }); first(); setTimeout(open, 1000) }
      }
      open()
      return ready
    }
    link.onChange(() => setStatus({
      role: link.bus ? 'client' : 'none', ble: link.bus ? 'on' : 'off', alive: true, peers: 0,
      connected: link.connected, room: link.hostName || link.bus?.name, tx: link.tx, rx: link.rx, locked: link.locked, lock: !!link.key
    }))
  },
  bleSupported: () => WebBluetoothBus.supported() || !!params.get('bus'),
  host: (password = '') => post('/api/host', { password }),
  async unlock (password) { if (this.mode === 'ws') await post('/api/unlock', { password }); else link.unlock(password) },
  scan: async () => (await post('/api/scan')).devices,
  join: (id) => post('/api/join', { id }),
  leave () { if (this.mode === 'ws') return post('/api/leave'); location.reload() },
  async bleConnect () {
    const bus = params.get('bus') ? new DebugBus(params.get('bus')) : new WebBluetoothBus()
    await bus.pick()
    await link.connect(bus)
  },
  async listDocs () {
    if (this.mode === 'ws') return (await fetch('/api/docs')).json()
    return link.connected ? (await link.call({ t: 'list' })).docs : []
  },
  async deleteDoc (id) {
    if (this.mode === 'ws') return (await fetch('/api/docs/' + id, { method: 'DELETE' })).json()
    return link.call({ t: 'del', id })
  },
  // Tìm trong mọi tài liệu, có dấu hay không dấu đều được -> { docs: [{ id, title, subject, tags, titleParts, hits }], partial }
  async search (q) {
    if (this.mode === 'ws') return (await fetch('/api/search?q=' + encodeURIComponent(q))).json()
    return link.connected ? link.call({ t: 'find', q }) : { docs: [] }
  },
  /// còn dữ liệu chưa gửi hết (chỉ khi mở bằng file HTML; app Rust thì nhận ngay)
  busy () { return this.mode === 'ble' && link.connected && link.queue.length > 0 },
  // Lịch sử phiên bản: app chụp trên máy này, mở bằng file HTML thì không có
  hasHistory () { return this.mode === 'ws' },
  versions: async (id) => (await fetch('/api/docs/' + id + '/history')).json(),
  async version (id, at) { const r = await fetch(`/api/docs/${id}/history/${at}`); if (!r.ok) throw new Error('Không mở được mốc này'); return new Uint8Array(await r.arrayBuffer()) },
  markVersion: (id, keep) => post('/api/docs/' + id + '/history', { keep }),
  // Đổi môn/thẻ: patch = { subject, add: [], remove: [] }
  async setMeta (id, patch) {
    if (this.mode === 'ws') return post('/api/docs/' + id + '/meta', patch)
    const r = await link.call({ t: 'meta', id, patch })
    if (!r.ok) throw new Error(r.error || 'Không đổi được')
    return r
  },
  provider (docId, ydoc) {
    if (this.mode === 'ws') return new WebsocketProvider(`ws://${location.host}/ws`, docId, ydoc, { maxBackoffTime: 3000, resyncInterval: 20000, disableBc: true })
    const p = new WebsocketProvider('ble://studydocs', docId, ydoc, { WebSocketPolyfill: BleSocket, maxBackoffTime: 3000, resyncInterval: 15000, disableBc: true })
    // y-websocket tự ngắt nếu 30 giây không có tin; ảnh lớn có thể lâu hơn thế, và tầng BLE đã tự biết khi mất sóng
    const iv = setInterval(() => { if (link.connected) p.wsLastMessageReceived = Date.now() }, 5000)
    p.on('destroy', () => clearInterval(iv)); ydoc.on('destroy', () => clearInterval(iv))
    return p
  }
}

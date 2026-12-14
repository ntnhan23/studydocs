// Tầng "đường truyền": trang web nói chuyện với máy chủ bằng 1 trong 2 cách
//   - 'ws'  : WebSocket tới app StudyDocs đang chạy ngay trên máy này (127.0.0.1); app lo phần Bluetooth
//   - 'ble' : Web Bluetooth, khi mở thẳng file StudyDocs.html mà không chạy app
// Phía trên (Yjs + y-websocket) không cần biết đang đi đường nào: ở chế độ BLE ta đưa cho
// y-websocket một "WebSocket giả" (BleSocket) mà bên dưới là các mẩu dữ liệu Bluetooth.
import { FEATURES } from './features.js'
import * as Y from 'yjs'
import { WebsocketProvider } from 'y-websocket'
import { deriveKey, unhex, UP, DOWN } from './lock.js'

export const SERVICE_UUID = '5d0c0001-7a3b-4c1e-9f52-5ad0c5000004'
const RX_UUID = '5d0c0002-7a3b-4c1e-9f52-5ad0c5000004'
const TX_UUID = '5d0c0003-7a3b-4c1e-9f52-5ad0c5000004'
const PROTOCOL = 3
const BROADCAST = 0xffff
export const FILES = 0xfffe // phòng dành riêng cho các mẩu tệp đính kèm, không phải tài liệu nào
const F_FIRST = 1; const F_LAST = 2
// Làn "hàng nặng" (ảnh): được cắt xen kẽ với làn thường để người khác vẫn gõ được trong lúc ảnh đang gửi.
// Mỗi mẩu của làn này mang thêm [mã u16][vị trí u32][tổng u32] để bên nhận chỉ xin lại đúng đoạn bị mất.
const F_BULK = 4; const BULK_MIN = 2048; const BULK_HEAD = 10
const F_Z = 8 // trên mọi mẩu của một thông điệp nặng: nội dung đã nén deflate trước khi niêm phong
const MAX_MSG = 64 << 20; const OPEN_MAX = 64; const HOLES_MAX = 4096 // trần cho thông điệp nặng đang dở
const LIGHT_MAX = BULK_MIN + 8 + 4 + 28 // thông điệp làn thường dài nhất, kể cả mã kiểm và lớp mã hoá
const MARK = 16 // cứ chừng này mẩu nặng thì một mẩu ghi có phản hồi để không dồn quá nhiều

const params = new URLSearchParams(location.search)
// Web Bluetooth không công bố MTU. Chỉ bus giả lập biết trước cỡ mẩu.
const CHUNK = params.has('bus') ? Math.max(20, Math.min(495, Math.floor(Number(params.get('chunk'))) || 180)) : 20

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
  for (;;) { const b = msg[pos++]; if (b === undefined || shift > 28) return null; len |= (b & 0x7f) << shift; if (b < 0x80) break; shift += 7 }
  return len >= 0 && pos + len <= msg.length ? msg.subarray(pos, pos + len) : null
}
// Thông điệp con trỏ chỉ chứa đúng một người thì trả về mã người đó (để chỉ gộp con trỏ của cùng một người)
function cursorOwner (msg) {
  let p = 1
  while (p < msg.length && msg[p++] & 0x80);
  if (msg[p++] !== 1) return null
  const from = p
  while (p < msg.length && p - from < 10) {
    if (msg[p++] < 128) return msg.subarray(from, p).join()
  }
  return null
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

// ---------- Nén (khớp với core/src/zip.rs) ----------
async function squeeze (stream, bytes, max = Infinity) {
  const out = []; let n = 0
  const reader = new Blob([bytes]).stream().pipeThrough(stream).getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    n += value.length; out.push(value)
    if (n > max) { reader.cancel().catch(() => {}); throw new Error('zip bomb') }
  }
  const all = new Uint8Array(n); let o = 0
  for (const c of out) { all.set(c, o); o += c.length }
  return all
}
const worth = (z, b) => z.length < b.length - Math.floor(b.length / 20)
/// null = không đáng nén. Dữ liệu dài thì nén thử 64 lát rải đều trước
export async function deflate (b) {
  const zip = () => new CompressionStream('deflate-raw')
  if (b.length > 65536) {
    const step = Math.floor(b.length / 64); const probe = new Uint8Array(64 * 256)
    for (let i = 0; i < 64; i++) probe.set(b.subarray(i * step, i * step + 256), i * 256)
    if (!worth(await squeeze(zip(), probe), probe)) return null
  }
  const z = await squeeze(zip(), b)
  return worth(z, b) ? z : null
}
const messageLimit = (room) => room === FILES ? 16 << 10 : MAX_MSG
export const inflate = (z, max = MAX_MSG) => squeeze(new DecompressionStream('deflate-raw'), z, max)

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
  async write (chunk, ack = true) {
    if (!this.rx) throw new Error('mất kết nối')
    // Mẩu nặng không cần phản hồi: nhanh hơn nhiều, mất thì chủ phòng xin bù
    if (!ack && this.rx.writeValueWithoutResponse && this.rx.properties?.writeWithoutResponse) return this.rx.writeValueWithoutResponse(chunk)
    // Ghi "có phản hồi": chậm hơn nhưng chắc chắn tới nơi, đúng thứ tự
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
  chat = []
  get chatLast () { return this.chat.at(-1)?.id || '' }
  constructor () {
    this.node = Array.from(crypto.getRandomValues(new Uint8Array(8)), b => b.toString(16).padStart(2, '0')).join('')
    this.updates = 0
    this.events = []
    this.sid = 1 + Math.floor(Math.random() * 0xfffd)
    this.bus = null
    this.up = false // có đường sóng
    this.connected = false // chủ phòng đã cho vào
    this.requiresEncryption = false
    this.password = ''; this.salt = ''; this.key = null; this.locked = ''
    this.staged = new Set() // vừa ghi kho, chỉ cấp quyền khi đã chèn vào trang chia sẻ
    this.uploads = new Map() // mã -> trang, chờ chủ xác nhận kể cả khi đã đóng trang
    this.refs = new Map() // trang đã đồng bộ trong phòng này -> mã tệp đang được nhắc tới
    this.sockets = new Map() // roomHash -> BleSocket
    this.queue = []
    this.closing = new Map()
    this.sending = false
    this.partial = null; this.bulk = new Map(); this.done = []; this.mid = 0; this.tx = this.rx = null
    this.sent = []; this.since = 0; this.unzip = Promise.resolve() // đã gửi gần đây (để bù); số mẩu nặng từ mốc cuối; hàng chờ giải nén
    this.rpc = new Map(); this.rpcN = 1
    this.files = null // phần tải tệp, files.js gắn vào
    this.listeners = new Set()
    this.retryTimer = null
  }
  onChange (fn) { this.listeners.add(fn); return () => this.listeners.delete(fn) }
  emit () { this.listeners.forEach((f) => { try { f() } catch (e) { console.error(e) } }) }
  emitSoon () { if (!this.emitTimer) this.emitTimer = setTimeout(() => { this.emitTimer = null; this.emit() }, 150) }

  // Chỉ ghi tên sự kiện cố định, không đưa dữ liệu của thiết bị hoặc phòng vào bản sao.
  record (event) {
    if (this.events.length >= 32) this.events.shift()
    this.events.push('[' + (performance.now() / 1000).toFixed(1) + 's] ' + event)
  }
  startJoining () {
    clearTimeout(this.joinTimer)
    this.joining = true
    this.joinSlow = false
    this.joinTimer = setTimeout(() => { this.joinSlow = true; this.emit() }, 10000)
  }
  async connect (bus) {
    clearTimeout(this.retryTimer)
    if (this.bus) {
      clearInterval(this.pingTimer); clearInterval(this.bulkTimer)
      this.bus.ondisconnect = this.bus.onchunk = null
      this.bus.close()
      this.up = false
      this.lostRoom()
    }
    this.retryTimer = null
    this.full = null
    this.wrongProtocol = false
    this.bus = bus
    if (!this.roomId) this.startJoining()
    this.emit()
    bus.onchunk = (c) => this.onChunk(c)
    bus.ondisconnect = () => { if (this.up) this.onDisconnect() }
    try { await this.open() } catch (e) {
      if (bus !== this.bus) return
      bus.ondisconnect = null
      bus.close()
      clearTimeout(this.retryTimer)
      if (this.roomId) this.pickHost = true
      else this.bus = null
      clearTimeout(this.joinTimer)
      this.joining = false
      this.record('Bluetooth connection failed')
      this.emit()
      console.error(e)
      throw new Error('Máy chủ phòng không nhận thêm kết nối Bluetooth, có thể card đã hết chỗ. Thử lại gần hơn hoặc nhờ ai đó rời phòng.')
    }
  }
  async open () {
    const bus = this.bus
    let timer
    const opening = bus.open()
    try {
      await Promise.race([opening, new Promise((resolve, reject) => {
        timer = setTimeout(() => reject(new DOMException('Bluetooth connection timeout', 'TimeoutError')), 20000)
      })])
    } catch (e) {
      // Một số trình duyệt vẫn hoàn tất GATT sau khi đã báo hết giờ.
      opening.then(() => { if (this.bus !== bus || !this.up) bus.close() }, () => {})
      throw e
    } finally { clearTimeout(timer) }
    if (bus !== this.bus) return bus.close()
    this.via = null
    this.roomMap = []
    this.mapMark = 0
    this.record('Bluetooth connected')
    this.joined = (this.joined || 0) + 1 // lần nối thứ mấy
    this.up = true; this.connected = false; this.key = null; this.locked = ''
    this.queue = []; this.partial = null; this.bulk.clear(); this.done = []; this.sent = []; this.since = 0
    this.greet()
    clearInterval(this.bulkTimer); this.bulkTimer = setInterval(() => this.stalled(), 1000)
    clearInterval(this.pingTimer)
    this.pingTimer = setInterval(() => {
      if (this.connected && this.queue.length === 0) this.sendCtrl({ t: 'ping', map: this.mapMark, pomoRev: this.pomo?.rev ?? null, chat: this.chatEnabled ? this.chatLast : undefined })
      if (!this.connected) { if (this.key) this.prove(); else this.greet() } // lời chào có thể đã rơi; cũng để giữ đường nối
    }, 4000)
    this.emit()
  }
  // ---------- mật khẩu phòng (khớp với phần cùng tên trong hub.rs) ----------
  unlock (password) {
    if (!password.trim() || (this.connected && this.key)) return
    if (this.connected) { this.lostRoom(); this.locked = 'open' }
    this.password = password.trim(); this.requiresEncryption = true
    if (this.joining) this.startJoining()
    this.prove(); this.emit()
  }
  prove () {
    if (!this.up || this.connected || !this.salt) return
    if (!this.password) { this.locked ||= 'need'; return }
    this.key = deriveKey(this.password, unhex(this.salt)); this.locked = ''
    this.sendPlain({ t: 'auth', p: this.key.proof(this.sid) })
  }
  greet () { this.sendPlain({ t: 'hello', protocol: PROTOCOL, mtu: CHUNK + 3 }) }
  stopJoining () {
    clearTimeout(this.joinTimer)
    this.joining = false
    this.pickHost = this.wrongRoom = false
    this.locked = ''
    this.up = false
    clearTimeout(this.retryTimer)
    clearInterval(this.pingTimer); clearInterval(this.bulkTimer)
    this.bus.onchunk = this.bus.ondisconnect = null
    this.bus.close()
    this.lostRoom()
  }
  onHello (m) {
    if (m.protocol !== PROTOCOL) return this.onCtrl({ t: 'denied', reason: 'protocol' })
    const room = typeof m.room === 'string' && /^[0-9a-f]{16}$/i.test(m.room) ? m.room : ''
    if (this.roomId && room !== this.roomId) {
      this.wrongRoom = true
      this.pickHost = true
      this.bus.close()
      return this.onDisconnect()
    }
    this.roomId = room
    this.chatEnabled = FEATURES.chat && m.chat === true
    this.depth = Array.isArray(m.path) && m.path.length < 64 ? m.path.length : 0
    this.mapPath = this.depth ? m.path : []
    this.total = undefined
    this.full = false
    this.wrongRoom = this.pickHost = false
    this.hostName = typeof m.name === 'string' ? m.name.replace(/[\x00-\x1f\x7f-\x9f\u200b-\u200f\u2028-\u202e\u2060-\u206f]/gu, '').slice(0, 32) : ''
    this.requiresEncryption ||= Object.hasOwn(m, 'lock')
    if (this.requiresEncryption) {
      if (typeof m.lock !== 'string' || !/^[0-9a-f]{32}$/.test(m.lock) || (this.salt && this.salt !== m.lock)) {
        if (this.connected && !this.key) this.lostRoom()
        if (!this.connected) this.locked = 'open'
        return this.emit()
      }
      const again = this.connected
      if (again) this.lostRoom()
      if (this.locked === 'open') this.locked = ''
      if (again || m.lock !== this.salt || !this.key) { this.salt = m.lock; this.prove() }
    } else this.enter()
    this.emit()
  }
  enter () {
    if (this.connected || (this.requiresEncryption && !this.key)) return
    this.connected = true
    clearTimeout(this.joinTimer)
    this.joining = this.joinSlow = false
    this.record('Joined room')
    if (this.roomId) this.sendCtrl({ t: 'heirq', joined: true })
    if (this.depth) this.reportMap()
    if (this.chatEnabled) this.sendCtrl({ t: 'chatGet', chat: this.chatLast })
    this.locked = ''
    this.emit()
  }
  reportMap () {
    const os = /Windows|Android|iPhone|iPad|Mac|Linux/.exec(globalThis.navigator?.userAgent)?.[0] || ''
    const rows = [[this.node, '', 0, null, os]]
    this.branchMark = crc32(new TextEncoder().encode(JSON.stringify(rows)))
    this.sendCtrl({ t: 'roomMap', rows })
  }
  noteUpdate (msg) {
    if (msg[0] === 0 && msg[1] === 2) { this.updates++; this.emit() }
  }
  lostRoom () {
    this.roomMap = []
    this.mapMark = 0
    this.closing.clear()
    this.sending = false
    this.connected = false; this.joined++; this.sent = []; this.unzip = Promise.resolve()
    this.queue = []; this.partial = null; this.bulk.clear(); this.tx = this.rx = null
    for (const s of [...this.sockets.values()]) s._closed()
    for (const { reject } of this.rpc.values()) reject(new Error('mất kết nối'))
    this.rpc.clear()
    this.emit()
  }
  onDisconnect () {
    if (!this.up && (this.retryTimer || this.wrongRoom)) return
    this.record('Bluetooth disconnected')
    if (this.roomId && (this.connected || this.hasHeirs)) this.pickHost = true
    this.up = false
    clearInterval(this.pingTimer); clearInterval(this.bulkTimer)
    this.lostRoom()
    if (this.wrongRoom || this.wrongProtocol || this.full) return
    const bus = this.bus
    // tự nối lại (không cần bấm chọn thiết bị lần nữa)
    const retry = async () => {
      this.retryTimer = null
      if (this.up) return
      try { await this.open() } catch (e) {
        if (this.bus !== bus || this.wrongProtocol || this.full) return
        console.warn('Bluetooth', e)
        this.record('Bluetooth connection failed')
        bus.close()
        this.retryTimer = setTimeout(retry, 3000)
      }
    }
    this.retryTimer = setTimeout(retry, 1500)
  }

  sharedFile (hash) {
    if (!this.connected) return false
    if (this.uploads.has(hash)) return true
    for (const refs of this.refs.values()) if (refs.has(hash)) return true
    return false
  }
  trimFiles () {
    const keep = (q) => q.room !== FILES || this.sharedFile(q.file)
    this.sent = this.sent.filter(keep)
    this.queue = this.queue.filter(keep)
  }
  trackFiles (id, doc, closed = false) {
    if (id.startsWith('_')) return
    const refs = new Set()
    for (const node of doc?.getXmlFragment('content').createTreeWalker((x) => x instanceof Y.XmlElement && ['image', 'file'].includes(x.nodeName)) || []) {
      const hash = node.getAttribute('file')
      if (typeof hash === 'string' && /^[0-9a-f]{64}$/.test(hash)) refs.add(hash)
    }
    for (const hash of refs) if (this.staged.delete(hash)) this.uploads.set(hash, id)
    const previous = this.refs.get(id)
    if (!closed) {
      for (const [hash, page] of this.uploads) if (page === id && (!doc || (previous?.has(hash) && !refs.has(hash)))) this.uploads.delete(hash)
    }
    if (refs.size) this.refs.set(id, refs)
    else this.refs.delete(id)
    if (!doc || (previous && [...previous].some((h) => !refs.has(h)))) this.trimFiles()
  }

  // gửi 1 thông điệp tới máy chủ (room 0 = điều khiển)
  send (room, msg, file) {
    if (!this.connected || (this.requiresEncryption && !this.key)) return
    const last = this.queue[this.queue.length - 1]
    if (last && last.room === room && room !== FILES && !last.body && !last.preparing && !last.plain) {
      if (msg[0] === 1 && last.msg[0] === 1 && cursorOwner(msg) && cursorOwner(msg) === cursorOwner(last.msg)) { last.msg = msg; return } // vị trí con trỏ: chỉ cần cái mới nhất
      const a = last.msg.length < BULK_MIN && msg.length < BULK_MIN && parseUpdate(last.msg); const b = a && parseUpdate(msg)
      if (a && b) { last.msg = buildUpdate(Y.mergeUpdates([a, b])); return } // gộp các lần gõ đang chờ
    }
    this.queue.push({ room, msg, file, generation: this.sockets.get(room)?.generation, body: null, pos: 0 })
    this.pump()
  }
  sendCtrl (obj) { this.send(0, new TextEncoder().encode(JSON.stringify(obj))) }
  sendPlain (obj) { if (!this.up) return; this.queue.push({ room: 0, msg: new TextEncoder().encode(JSON.stringify(obj)), plain: true, body: null, pos: 0 }); this.pump() } // lời bắt tay: không mã hoá
  // Mẩu tiếp theo và có cần phản hồi không. null = hàng đợi vừa bị xoá trong lúc chờ nén
  nextChunk () {
    // làn thường luôn đi trước; làn nặng lấp vào chỗ trống; tệp đính kèm sau cùng
    const light = (q) => q.room !== FILES && !q.todo && q.msg.length + (q.generation ? 8 : 0) < BULK_MIN
    const item = this.queue.find(light) || this.queue.find((q) => q.room !== FILES) || this.queue[0]
    const bulk = !light(item)
    const head = bulk ? 5 + BULK_HEAD : 5
    if (!item.body) {
      if (item.generation) {
        const tagged = new Uint8Array(item.msg.length + 8)
        tagged.set(item.generation); tagged.set(item.msg, 8)
        item.msg = tagged; item.generation = null
      }
      if (bulk && !item.plain && !item.prepared) {
        if (!item.preparing) {
          item.preparing = true
          deflate(item.msg).then((z) => { item.small = z })
            .catch((e) => console.warn('BLE: gửi nguyên bản vì không nén được', e))
            .finally(() => { item.prepared = true; this.pump() })
        }
        return null
      }
      const small = item.small
      const plain = small || item.msg
      const msg = this.key && !item.plain ? this.key.seal(UP, item.room, plain) : plain
      item.body = new Uint8Array(msg.length + 4)
      item.body.set(msg)
      new DataView(item.body.buffer).setUint32(msg.length, crc32(msg))
      if (bulk) {
        item.mid = this.mid = (this.mid + 1) & 0xffff; item.zip = !!small; item.todo = [[0, item.body.length]]
        this.sent.push({ ...item, small: null, msg: null, at: Date.now(), budget: 2 * item.body.length })
        const same = (s) => (s.room === FILES) === (item.room === FILES)
        let count = this.sent.filter(same).length
        while (count > 12) {
          const old = this.sent.findIndex(same)
          if (count <= 400 && Date.now() - this.sent[old].at <= 10000) break
          this.sent.splice(old, 1); count--
        }
      }
    }
    const [from, to] = bulk ? item.todo[0] : [item.pos, item.body.length]
    const part = item.body.subarray(from, Math.min(to, from + CHUNK - head))
    const end = from + part.length
    const chunk = new Uint8Array(head + part.length)
    const dv = new DataView(chunk.buffer)
    dv.setUint16(0, this.sid); dv.setUint16(2, item.room)
    if (bulk) {
      dv.setUint16(5, item.mid); dv.setUint32(7, from); dv.setUint32(11, item.body.length)
      if (end < to) item.todo[0] = [end, to]; else item.todo.shift()
    } else item.pos = end
    const done = bulk ? !item.todo.length : end >= to
    chunk[4] = (from === 0 ? F_FIRST : 0) | (done ? F_LAST : 0) | (bulk ? F_BULK : 0) | (item.zip ? F_Z : 0)
    chunk.set(part, head)
    if (done) this.queue.splice(this.queue.indexOf(item), 1)
    if (bulk && item.room !== FILES) { this.tx = done ? null : { done: end, total: item.body.length }; this.emitSoon() }
    const ack = !bulk || done || ++this.since >= MARK
    if (ack) this.since = 0
    return { chunk, ack }
  }
  // Chủ phòng xin lại các đoạn bị mất
  resend (m) {
    if (!Number.isInteger(m.m) || m.m < 0 || m.m > 65535 || !Array.isArray(m.r) || m.r.length > 40) return
    if (this.queue.some((q) => q.mid === m.m && q.todo)) return // vẫn đang gửi
    const s = this.sent.findLast((x) => x.mid === m.m)
    if (!s) return this.sendCtrl({ t: 'gone', m: m.m })
    if (Date.now() - s.retry < 1000) return
    const todo = []
    const ranges = m.r.filter((r) => Array.isArray(r) && Number.isInteger(r[0]) && Number.isInteger(r[1]) && r[0] >= 0 && r[0] < r[1] && r[1] <= s.body.length)
    for (const [a, b] of ranges.sort((x, y) => x[0] - y[0])) {
      const last = todo.at(-1)
      if (last && last[1] >= a) last[1] = Math.max(last[1], b)
      else todo.push([a, b])
    }
    const cost = todo.reduce((n, [a, b]) => n + b - a, 0)
    if (cost > s.budget) return this.sendCtrl({ t: 'gone', m: m.m })
    if (cost) {
      s.retry = Date.now(); s.budget -= cost
      const at = this.queue.findIndex((q) => s.room === FILES && q.room === FILES)
      this.queue.splice(at < 0 ? this.queue.length : at, 0, { ...s, todo }); this.pump()
    }
  }
  async pump () {
    if (this.sending) return
    const turn = this.joined // lượt ghi cũ có thể kết thúc sau khi đã chọn máy giữ phòng mới
    this.sending = true
    try {
      while (this.up && turn === this.joined) {
        // Mẩu cuối đã rời hàng đợi nhưng phải chờ ghi xong mới được đóng phòng.
        for (const [h, room] of this.closing) {
          if (this.queue.some((q) => q.room === h)) continue
          this.closing.delete(h)
          // Đã ghi hết nhưng chủ có thể còn xin bù. Để nextChunk dọn theo hạn như các bản khác.
          this.sendCtrl({ t: 'close', room })
        }
        if (!this.queue.length) break
        const c = this.nextChunk()
        if (!c) break
        let timer
        try {
          await Promise.race([
            this.bus.write(c.chunk, c.ack),
            new Promise((resolve, reject) => { timer = setTimeout(() => reject(new DOMException('Bluetooth write timeout', 'TimeoutError')), 10000) })
          ])
        } finally { clearTimeout(timer) }
      }
    } catch (e) {
      if (turn !== this.joined) return
      console.warn('BLE gửi lỗi', e)
      this.bus.close(); this.onDisconnect()
    } finally { if (turn === this.joined) this.sending = false }
  }

  onChunk (c) {
    if (c.length <= 5) return
    const dv = new DataView(c.buffer, c.byteOffset)
    const dest = dv.getUint16(0); const room = dv.getUint16(2); const flags = c[4]
    const mine = dest === this.sid || (dest === BROADCAST && (this.sockets.has(room) || (room === FILES && this.files?.wanting())))
    if (!mine) return
    if (room === FILES) this.files?.air()
    if (flags & F_BULK) return this.onBulk(c, dv, room, flags)
    if (flags & F_FIRST) this.partial = { room, parts: [], size: 0 }
    const p = this.partial
    if (!p || p.room !== room || c.length === 5) return
    if (p.parts.length >= 256 || p.size + c.length - 5 > LIGHT_MAX) { this.partial = null; return } // mất mẩu cuối rồi dính sang thông điệp khác
    p.parts.push(c.subarray(5)); p.size += c.length - 5
    if (!(flags & F_LAST)) return
    this.partial = null
    const buf = new Uint8Array(p.size); let o = 0
    for (const part of p.parts) { buf.set(part, o); o += part.length }
    this.deliver(room, buf)
  }
  onBulk (c, dv, room, flags) {
    if (c.length <= 15) return
    const mid = dv.getUint16(5); const at = dv.getUint32(7); const total = dv.getUint32(11); const data = c.subarray(15)
    if (this.done.includes(mid) || at + data.length > total || total > messageLimit(room)) return
    const zip = !!(flags & F_Z)
    let b = this.bulk.get(mid)
    if (b && (b.buf.length !== total || b.room !== room || b.zip !== zip)) { this.bulk.delete(mid); b = null } // mã bị dùng lại
    if (!b) {
      let held = total; for (const x of this.bulk.values()) held += x.buf.length
      if (this.bulk.size >= OPEN_MAX || held > MAX_MSG) return // quá nhiều thứ đang dở; lần hỏi đồng bộ sau sẽ lấy lại
      // Chủ chỉ lấy thông điệp tệp mới khi đã phát hết thông điệp trước.
      // Nếu rơi cờ cuối, xin bù ngay khi thấy mã mới. Mẩu gửi bù giữ mã cũ.
      if (room === FILES) {
        for (const [id, prev] of this.bulk) if (prev.room === FILES && !prev.asked) this.askMissing(id, prev)
      }
      b = { room, zip, buf: new Uint8Array(total), have: [], asked: 0 }; this.bulk.set(mid, b)
    }
    b.buf.set(data, at)
    if (!b.have.some(([a, z]) => a <= at && at + data.length <= z)) b.touched = Date.now()
    // gộp đoạn vừa nhận vào danh sách các đoạn đã có
    const have = [...b.have, [at, at + data.length]].sort((x, y) => x[0] - y[0]); b.have = []
    for (const r of have) { const l = b.have[b.have.length - 1]; if (l && r[0] <= l[1]) l[1] = Math.max(l[1], r[1]); else b.have.push(r) }
    const done = b.have.length === 1 && b.have[0][0] === 0 && b.have[0][1] === total
    if (room !== FILES) { this.rx = done ? null : { done: b.have.reduce((s, r) => s + r[1] - r[0], 0), total }; this.emitSoon() }
    if (done) {
      this.bulk.delete(mid); this.done.push(mid); if (this.done.length > 32) this.done.shift()
      this.deliver(room, b.buf, zip)
    } else if (b.have.length > HOLES_MAX) { this.bulk.delete(mid); if (room !== FILES) { this.rx = null; this.resetSockets() } } else if (flags & F_LAST) this.askMissing(mid, b)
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
      if (quiet > 30000) { this.bulk.delete(mid); if (b.room !== FILES) { this.rx = null; this.emit() } } else if (quiet > 1500) this.askMissing(mid, b)
    }
  }
  deliver (room, buf, zip = false) {
    if (buf.length < 4 || crc32(buf.subarray(0, -4)) !== new DataView(buf.buffer).getUint32(buf.length - 4)) {
      if (room === FILES) return // quá giờ thì files.js xin lại đúng mẩu đó
      console.warn('BLE: thông điệp hỏng, đồng bộ lại')
      this.sendCtrl({ t: 'slow' }); this.resetSockets(); return
    }
    const turn = this.joined; const socket = this.sockets.get(room)
    this.unzip = this.unzip.then(async () => {
      if (!this.up || turn !== this.joined || socket !== this.sockets.get(room)) return
      await this.unpack(room, buf, zip, turn, socket)
    }).catch((e) => console.warn('BLE: không đọc được thông điệp', e))
  }
  async unpack (room, buf, zip, turn, socket) {
    let msg = buf.subarray(0, -4)
    if (this.key) {
      const m = this.key.open(DOWN, room, msg)
      if (m) msg = m
      else if (room !== 0 || zip) return
      else { // đã có khoá thì chỉ lời chào và lời từ chối được phép không mã hoá
        let o = null; try { o = JSON.parse(new TextDecoder().decode(msg)) } catch {}
        if (o?.t !== 'hello' && o?.t !== 'retryHello' && (!['denied', 'later'].includes(o?.t) || this.connected)) return // đã vào phòng thì lời từ chối trần là giả
      }
    }
    if (zip) msg = await inflate(msg, messageLimit(room))
    if (this.up && turn === this.joined && socket === this.sockets.get(room)) this.take(room, msg)
  }
  take (room, msg) {
    if (room === FILES) { if (this.connected) this.files?.piece(msg); return }
    if (room !== 0) return this.sockets.get(room)?._message(msg)
    let m = null; try { m = JSON.parse(new TextDecoder().decode(msg)) } catch { return }
    if (m) this.onCtrl(m)
  }
  onCtrl (m) {
    if (m.t === 'reset') return this.resetSockets()
    if (m.t === 'gone') { if (this.bulk.get(m.m)?.room === FILES) this.bulk.delete(m.m); else if (this.bulk.delete(m.m)) { this.rx = null; this.resetSockets() } return }
    if (this.connected && typeof m.t === 'string' && m.t.startsWith('file')) return this.files?.ctrl(m).catch((e) => console.error(e))
    if (m.t === 'hello') return this.onHello(m)
    if (m.t === 'retryHello') return this.greet()
    if (m.t === 'miss') return this.resend(m)
    // Chỉ nhận "in" đã mở bằng khoá phòng và "denied" khi đang chờ kết quả.
    if (m.t === 'in') { if (this.key) this.enter(); return }
    if (m.t === 'denied' && m.reason === 'protocol') {
      if (this.connected) return
      this.wrongProtocol = true
      return this.stopJoining()
    }
    if (m.t === 'denied' && m.reason === 'full') {
      if (this.connected || !Number.isInteger(m.limit) || m.limit < 2 || m.limit > 24) return
      if (this.roomId && this.roomId !== m.room) {
        this.wrongRoom = this.pickHost = true
        this.bus.close()
        return this.onDisconnect()
      }
      this.record('Room full')
      this.full = m.limit
      return this.stopJoining()
    }
    if (m.t === 'denied') { if (this.connected || !this.key || !this.salt) return; this.password = ''; this.key = null; this.locked = 'wrong'; return this.emit() }
    if (m.t === 'later') return // giữ mật khẩu, pingTimer tự thử lại
    if (!this.connected) return
    if (m.t === 'pomo') {
      if (!FEATURES.roomPomodoro) return
      const p = m.timer
      if (p === null) this.pomo = null
      else {
        if (!p || ![p.rev, p.start, p.ms, m.now].every(Number.isSafeInteger) ||
          p.rev < 0 || p.start < 0 || p.start > m.now || p.ms < 1 || p.ms > 10800000 ||
          typeof p.rest !== 'boolean' || typeof p.paused !== 'boolean' || p.rev === this.pomo?.rev) return
        this.pomo = { rev: p.rev, rest: p.rest, paused: p.paused, ms: p.ms, start: Date.now() - Math.min(p.ms, m.now - p.start) }
      }
      return this.emit()
    }
    if (m.t === 'chat') {
      if (!FEATURES.chat) return
      if (m.after !== this.chatLast || !Array.isArray(m.items) || m.items.length > 8) return
      if (!m.items.every(v => typeof v?.id === 'string' && /^[a-f0-9]{16}$/i.test(v.id) &&
        typeof v.name === 'string' && v.name.length <= 80 && typeof v.text === 'string' && v.text.length <= 800 &&
        Number.isSafeInteger(v.at) && v.at >= 0 && v.at < 8640000000000000)) return
      this.chat = [...(m.reset === true ? [] : this.chat), ...m.items].slice(-200)
      if (m.more === true && this.chatLast !== m.after) this.sendCtrl({ t: 'chatGet', chat: this.chatLast })
      return this.emit()
    }
    if (m.t === 'full') {
      this.full = this.pickHost = true
      this.bus.close()
      return this.onDisconnect()
    }
    if ((m.t === 'heirs' || m.t === 'pong') && Number.isInteger(m.total) && m.total > 0 && m.total <= 64 && m.total !== this.total) {
      this.total = m.total
      this.emit()
    }
    if (m.t === 'pong' && this.depth && Number.isInteger(m.map) && m.map !== this.branchMark) this.reportMap()
    if (m.t === 'roomMap') {
      const ids = new Set()
      if (!Array.isArray(m.rows) || m.rows.length > 24 || !Number.isInteger(m.mark) || m.mark < 0 || m.mark > 0xffffffff) return
      for (const [i, row] of m.rows.entries()) {
        if (!Array.isArray(row) || row.length !== 5) return
        const [id, name, parent, ping, os] = row
        if (typeof os !== 'string' || !/^[a-z0-9]{0,12}$/i.test(os)) return
        if (typeof id !== 'string' || !/^[0-9a-f]{16}$/i.test(id) || ids.has(id) || typeof name !== 'string' || name.length > 64 ||
          !Number.isInteger(parent) || parent < 0 || parent >= Math.max(i, 1) ||
          (ping !== null && (!Number.isInteger(ping) || ping < 0 || ping > 600000))) return
        ids.add(id)
      }
      let index = m.rows.findIndex(row => row[0] === this.node)
      if (!this.depth || index < 1) return
      for (let i = this.depth - 1; i >= 0; i--) {
        if (!index) return
        index = m.rows[index][2]
        if (m.rows[index][0] !== this.mapPath[i]) return
      }
      if (index !== 0 || m.mark !== crc32(new TextEncoder().encode(JSON.stringify(m.rows)))) return
      this.roomMap = m.rows
      this.mapMark = m.mark
      this.emit()
      return
    }
    if (m.t === 'heirs') {
      if (m.room === this.roomId && typeof m.id === 'string' && /^[0-9a-f]{16}$/i.test(m.id) && this.via !== m.id) {
        this.via = m.id
        this.emit()
      }
      if (m.room === this.roomId) this.hasHeirs = Array.isArray(m.list) && m.list.length > 0
      return
    }
    if (m.t === 'heirgo') {
      this.pickHost = true
      this.bus.close()
      return this.onDisconnect()
    }
    if (m.t === 'opened' || m.t === 'clash') {
      if (typeof m.room !== 'string' || m.room.length > 128) return
      const s = this.sockets.get(roomHash(m.room))
      if (!s || s.room !== m.room || s.readyState !== 0) return
      if (m.t === 'clash') {
        clearInterval(s.openTimer)
        s.openTimer = setInterval(() => this.sendCtrl({ t: 'open', room: s.room }), 30000)
        return
      }
      if (typeof m.g !== 'string' || !/^[0-9a-f]{16}$/i.test(m.g)) return
      clearInterval(s.openTimer)
      s.generation = unhex(m.g)
      s.readyState = 1
      s.onopen?.({})
      return
    }
    const waiter = this.rpc.get(m.n)
    if (m.t === 'del' && m.ok && waiter?.docId) this.trackFiles(waiter.docId, null)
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
      this.rpc.set(n, { resolve, reject, timer, again, docId: obj.id })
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
      if (link.sockets.has(this.hash)) return this._closed()
      if (link.closing.has(this.hash)) return this._closed()
      link.sockets.set(this.hash, this)
      const ask = () => link.sendCtrl({ t: 'open', room: this.room })
      ask()
      this.openTimer = setInterval(ask, 5000)
    }, 0)
  }
  send (data) {
    if (this.readyState !== 1) return
    const msg = data instanceof Uint8Array ? data : new Uint8Array(data)
    // Hỏi đồng bộ định kỳ trong lúc ảnh đang đi sẽ làm ảnh bị gửi lại từ đầu: bỏ qua lần này
    if (msg[0] === 0 && msg[1] === 0) { if (this.asked && (link.tx || link.rx)) return; this.asked = true }
    link.send(this.hash, msg)
    link.noteUpdate(msg)
  }
  close () {
    if (link.sockets.get(this.hash) === this && link.connected) {
      link.closing.set(this.hash, this.room)
      link.pump()
    }
    this._closed()
  }
  _message (msg) {
    // Chờ chủ phòng xác nhận đúng tài liệu, tránh nhận nhầm bài trùng mã.
    if (this.readyState === 1 && this.generation.every((b, i) => msg[i] === b)) {
      link.noteUpdate(msg.subarray(8))
      this.onmessage?.({ data: msg.slice(8).buffer })
    }
  }
  _closed () {
    clearInterval(this.openTimer)
    if (this.readyState === 3) return
    this.readyState = 3
    if (link.sockets.get(this.hash) === this) {
      link.sockets.delete(this.hash)
      link.trackFiles(this.room, null, true)
      if (link.partial?.room === this.hash) link.partial = null
      for (const [mid, b] of link.bulk) if (b.room === this.hash) { link.bulk.delete(mid); link.rx = null }
      if (!link.closing.has(this.hash)) {
        link.queue = link.queue.filter((q) => q.room !== this.hash)
      }
    }
    setTimeout(() => this.onclose && this.onclose({ code: 1006 }), 0)
  }
}

// ---------- API dùng chung cho giao diện ----------
// status: { role: 'none'|'host'|'client', ble: 'off'|'starting'|'on'|'error', error, room, peers, connected, joining, joinSlow, tx, rx, alive,
//   radio: { mtu, intervalMs, latency, txPhy, rxPhy, boost } | null (latency tính theo nhịp, null nếu không rõ),
//   speed: { up, down, ping, typing: { median, p90 } | null } | null (byte/giây và ms, nhìn từ máy này),
//   measure: { state: 'run'|'error', pct, error } | null, chunk }
const post = async (path, body) => {
  const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(j.error || 'Ứng dụng không trả lời')
  return j
}
const listeners = new Set()
const setStatus = (s) => {
  if (!FEATURES.chat) { delete s.chat; delete s.chatError }
  if (!FEATURES.roomPomodoro) { delete s.pomo; delete s.pomoNow }
  net.status = s; listeners.forEach((f) => f(s))
}

// "studydocs-tep" là kho đính kèm cũ, vẫn cần đọc để chuyển tệp khi mở bài.
export const docDB = id => id === 'tep' ? 'studydocs:doc:tep' : 'studydocs-' + id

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
      chat: link.chatEnabled ? link.chatLast : null,
      role: link.bus ? 'client' : 'none', ble: link.bus ? 'on' : 'off', alive: true, peers: 0,
      joining: link.joining, joinSlow: link.joinSlow,
      pomo: link.pomo,
      node: link.node, roomMap: link.roomMap, activity: { [link.node]: link.updates },
      events: link.events, full: link.full, wrongProtocol: link.wrongProtocol, connections: Number(link.up), via: link.connected && link.via,
      fileError: link.fileError, total: link.total, depth: link.total && link.depth, pickHost: link.pickHost, wrongRoom: link.wrongRoom, connected: link.connected, room: link.hostName || link.bus?.name, tx: link.tx, rx: link.rx, locked: link.locked, lock: !!link.key
    }))
  },
  bleSupported: () => WebBluetoothBus.supported() || !!params.get('bus'),
  host: (password = '', options) => post('/api/host', { password, ...options }),
  async unlock (password) { if (this.mode === 'ws') await post('/api/unlock', { password }); else link.unlock(password) },
  scan: async () => (await post('/api/scan')).devices,
  join: (id, options) => post('/api/join', { id, ...options }),
  // Đo tốc độ tới máy cha; tiến độ và kết quả nằm ở status.measure, status.speed. Mở bằng file HTML thì chưa có.
  canMeasure () { return this.mode === 'ws' },
  takeRoom: (stop = false) => post('/api/take-room', { stop }),
  measure: (stop = false) => post('/api/speed', { stop }),
  pomo: (command) => post('/api/pomo', command),
  async chatList () {
    if (this.mode === 'ble') return link.chat
    const r = await fetch('/api/chat', { cache: 'no-store' })
    if (!r.ok) throw new Error('Không đọc được tin nhắn')
    return r.json()
  },
  async chatSend (id, name, text) {
    if (this.mode === 'ws') return post('/api/chat', { id, name, text })
    if (!link.connected || !link.chatEnabled) throw new Error('Không gửi được tin nhắn')
    link.sendCtrl({ t: 'chatSend', id, name, text })
  },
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
  async search (q, findSubject) {
    const args = findSubject == null ? { q } : { q, findSubject }
    if (this.mode === 'ws') return (await fetch('/api/search?' + new URLSearchParams(args))).json()
    return link.connected ? link.call({ t: 'find', ...args }) : { docs: [], partial: findSubject != null }
  },
  /// còn dữ liệu chưa gửi hết (chỉ khi mở bằng file HTML; app Rust thì nhận ngay)
  busy () { return this.mode === 'ble' && link.connected && (link.sending || link.queue.length > 0 || link.closing.size > 0) },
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
    if (this.mode === 'ws') return lean(new WebsocketProvider(`ws://${location.host}/ws`, docId, ydoc, { maxBackoffTime: 3000, resyncInterval: 20000, disableBc: true }))
    const p = lean(new WebsocketProvider('ble://studydocs', docId, ydoc, { WebSocketPolyfill: BleSocket, maxBackoffTime: 3000, resyncInterval: 15000, disableBc: true }))
    const content = ydoc.getXmlFragment('content')
    const refresh = () => { if (p.wsconnected) link.trackFiles(docId, ydoc) }
    p.on('status', refresh)
    content.observeDeep(refresh)
    p.on('destroy', () => content.unobserveDeep(refresh))
    // y-websocket tự ngắt nếu 30 giây không có tin; ảnh lớn có thể lâu hơn thế, và tầng BLE đã tự biết khi mất sóng
    const iv = setInterval(() => { if (link.connected) p.wsLastMessageReceived = Date.now() }, 5000)
    p.on('destroy', () => clearInterval(iv)); ydoc.on('destroy', () => clearInterval(iv))
    return p
  }
}

// Thư viện soạn thảo chép vị trí con trỏ thêm một lần vào lastSelection. Không máy nào đọc bản chép đó,
// mà nó làm gói con trỏ dài gấp đôi, vượt một mẩu Bluetooth: mỗi phím gõ hay xoá phải chờ thêm hai lượt phản hồi.
function lean (provider) {
  const aw = provider.awareness; const set = aw.setLocalState.bind(aw)
  aw.setLocalState = (state) => {
    if (state && 'lastSelection' in state) { state = { ...state }; delete state.lastSelection }
    set(state)
  }
  return provider
}

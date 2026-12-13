// Tầng mẩu của bản web (net.js) chạy thẳng trong Node: nén, khớp với Rust, mất mẩu, dữ liệu xấu. node test/nen.mjs
// test/nen-rust.hex do Rust tạo (cargo test --ignored write_samples), test/nen-js.hex do file này tạo (node test/nen.mjs --ghi).
import assert from 'node:assert/strict'
import fs from 'node:fs'
globalThis.location = { search: '?bus=debug&chunk=244', protocol: 'file:' }
const { link, net, deflate, inflate } = await import('../src/client/net.js')
const { deriveKey, unhex, hex, UP, DOWN } = await import('../src/client/lock.js')
const ok = (s) => console.log('OK ', s); const tick = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms))
const text = new TextEncoder().encode(Array.from({ length: 400 }, (_, i) => `Câu ${i * i * 7919}: quang hợp là quá trình cây xanh dùng ánh sáng. `).join(''))
const big = new Uint8Array(120000); crypto.getRandomValues(big.subarray(0, 60000)); crypto.getRandomValues(big.subarray(60000)); const noise = big.slice(0, 20000)
const key = deriveKey('bí mật 123', Uint8Array.from({ length: 16 }, (_, i) => i))

const z = await deflate(text); assert.ok(z.length < text.length / 4); assert.deepEqual(await inflate(z), text)
assert.ok(await deflate(noise) === null && await deflate(big) === null)
const bomb = await deflate(new Uint8Array(20 << 20)); await assert.rejects(inflate(bomb, 1 << 20)); ok('nén khứ hồi, bỏ qua thứ không nén được, chặn bom nén')

let out = []; let got = []
const bus = { name: 'giả', open: async () => {}, close () {}, write: async (c, ack) => { out.push({ c, ack }) } }
link.bus = bus; link.sid = 777; await link.open(); link.key = key; link.connected = true
clearInterval(link.pingTimer); clearInterval(link.bulkTimer)
link.sockets.set(258, { _message: (m) => got.push(m), _closed () {} }); await tick(); out = []

for (const l of fs.readFileSync('test/nen-rust.hex', 'utf8').trim().split('\n')) link.onChunk(unhex(l.trim()))
await tick(200); assert.equal(got.length, 2); assert.deepEqual(got[0], text); assert.equal(got[1].length, 3000); ok('đọc được mẩu nén và mã hoá do Rust gửi, đúng thứ tự')

link.send(258, text); link.send(258, noise); await tick(300)
assert.ok(out.filter(({ c }) => c[4] & 8).length * 229 < text.length / 4 && out.every(({ c }) => c.length <= 244))
assert.ok(out.filter((x) => !x.ack).length > out.length * 0.8 && out[out.length - 1].ack); ok('mẩu nặng không chờ phản hồi, trừ các mốc')
if (process.argv.includes('--ghi')) fs.writeFileSync('test/nen-js.hex', out.filter(({ c }) => c[4] & 8).map(({ c }) => hex(c)).join('\n') + '\n')

// chủ phòng xin bù
const lost = out.filter(({ c }) => !(c[4] & 8)); const mid = lost[0].c[5] << 8 | lost[0].c[6]; out = []
link.onCtrl({ t: 'miss', m: mid, r: [[229, 500], [245, 400], [229, 500], [5, 1], [-1, 4], ['a', 9], [0, 1e9]] }); await tick()
const bytes = out.reduce((n, { c }) => n + c.length - 15, 0); assert.equal(bytes, 271)
out = []
link.onCtrl({ t: 'miss', m: mid, r: [[229, 500]] })
assert.equal(out.length, 0)
link.sent.at(-1).retry = 0
link.onCtrl({ t: 'miss', m: mid, r: Array(41).fill([0, 1]) })
assert.equal(out.length, 0)
link.onCtrl({ t: 'miss', m: 60000, r: [[0, 9]] }); await tick()
assert.equal(JSON.parse(new TextDecoder().decode(key.open(UP, 0, out[0].c.slice(5, -4)))).t, 'gone'); ok('gửi bù đúng đoạn, không còn thì nói "gone"')

// dữ liệu xấu
const warn = console.warn; console.warn = () => {}
const mk = (flags, ...rest) => Uint8Array.from([3, 9, 1, 2, flags, ...rest])
for (let n = 0; n < 16; n++) for (let f = 0; f < 32; f++) link.onChunk(mk(f, ...new Array(n).fill(n)))
link.bulk.clear(); link.partial = null
for (let m = 0; m < 300; m++) link.onChunk(mk(4, m >> 8, m & 255, 0, 0, 0, 0, 0, 16, 0, 0, 1)) // 300 thông điệp 1 MB chỉ có mẩu đầu
assert.ok(link.bulk.size <= 64); link.bulk.clear()
link.onChunk(mk(1, 1)); for (let i = 0; i < 100; i++) link.onChunk(mk(0, ...new Array(200).fill(1))); assert.equal(link.partial, null)
link.queue = [{ room: 258, msg: Uint8Array.from([0, 2, 0xff, 0xff]), body: null, pos: 0 }]; link.sending = true; link.send(258, Uint8Array.from([0, 2, 0x80])); link.send(258, Uint8Array.from([1, 0x80])); link.send(258, Uint8Array.from([1, 0x80]))
link.queue = []; link.sending = false; console.warn = warn; ok('mẩu hỏng, mẩu cụt, varint cụt: không treo, không ném lỗi, không chiếm bộ nhớ')

// lời giả không mã hoá
const plain = (o) => { const b = new TextEncoder().encode(JSON.stringify(o)); link.deliver(0, withCrc(b)) }
const withCrc = (b) => { let c = -1; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1 } const o = new Uint8Array(b.length + 4); o.set(b); new DataView(o.buffer).setUint32(b.length, ~c >>> 0); return o }
plain({ t: 'denied' }); await link.unzip; assert.ok(link.key && link.connected)
link.connected = false; plain({ t: 'in' }); await link.unzip; assert.ok(!link.connected); link.key = null; plain({ t: 'in' }); await link.unzip; assert.ok(!link.connected); link.key = key
link.deliver(0, withCrc(key.seal(DOWN, 0, new TextEncoder().encode('{"t":"in"}')))); await link.unzip; assert.ok(link.connected); ok('"denied" và "in" giả bị bỏ qua')
got = []
link.deliver(258, withCrc(key.seal(DOWN, 258, z)), true)
link.deliver(258, withCrc(key.seal(DOWN, 258, noise)))
await link.unzip; assert.deepEqual(got, [text, noise])
link.deliver(258, withCrc(key.seal(DOWN, 258, z)), true)
link.sockets.set(258, { _message: (m) => got.push(m) })
await link.unzip; assert.equal(got.length, 2); ok('đúng thứ tự, không giao nhầm sang kết nối mới')
out = []
const cursor = new Uint8Array(5000); cursor.set([1, 0x85, 39, 1, 9])
link.send(258, cursor); link.send(258, cursor.slice()); link.send(257, new Uint8Array([9]))
assert.equal(out[0].c[4], 3)
await tick(150); assert.equal(out.filter(({ c }) => c[4] & 4 && c[4] & 2).length, 2)
ok('chữ đi trong khi nén, không gộp mất con trỏ')
globalThis.location.search = '?chunk=500'
const { link: web } = await import('../src/client/net.js?web')
out = []; web.bus = bus; await web.open(); await tick()
clearInterval(web.pingTimer); clearInterval(web.bulkTimer)
assert.ok(out.length > 1 && out.every(({ c }) => c.length <= 20))
const hello = Buffer.concat(out.map(({ c }) => c.slice(5))).subarray(0, -4)
assert.deepEqual(JSON.parse(hello), { t: 'hello', protocol: 3, mtu: 23 }); ok('Web Bluetooth báo MTU an toàn cho cả hai chiều')
// Đồng hồ giả: nhận thêm dữ liệu đều đặn hơn 10 phút, rồi chỉ nhận bản lặp.
const realNow = Date.now
let now = realNow()
Date.now = () => now
try {
  const part = (at) => mk(4, 255, 254, 0, 0, 0, at, 0, 0, 0, 100, 1)
  for (let i = 0; i < 33; i++) {
    link.onChunk(part(i)); link.stalled()
    assert.deepEqual(link.bulk.get(65534)?.have, [[0, i + 1]])
    now += 20000
  }
  link.onChunk(part(2)); now += 11000; link.stalled()
  assert.ok(!link.bulk.has(65534))
} finally { Date.now = realNow }
ok('chỉ gia hạn khi nhận thêm byte mới')

// Đóng ngay khi nén, giữ lần ghi cuối chưa hoàn tất.
const Y = await import('yjs')
net.mode = 'ble'
const doc = new Y.Doc()
const provider = net.provider('dong', doc)
await tick()
link.onCtrl({ t: 'opened', room: 'dong', g: '1234567890abcdef' })
const socket = provider.ws
const original = socket.onmessage
const delivered = []
socket.onmessage = ({ data }) => delivered.push([...new Uint8Array(data)])
socket._message(unhex('ffffffffffffffff0102'))
socket._message(unhex('1234567890abcdef0304'))
assert.deepEqual(delivered, [[3, 4]])
socket.onmessage = original
await tick()
out = []
const lastWrite = Promise.withResolvers()
const reached = Promise.withResolvers()
link.bus = { ...bus, async write (c) {
  out.push(c)
  if ((c[4] & 6) === 6) { reached.resolve(); await lastWrite.promise }
} }
doc.getText().insert(0, 'nội dung'.repeat(1000))
provider.disconnect()
const limit = setTimeout(() => reached.reject(new Error('Không nhận được mẩu cuối')), 3000)
try { await reached.promise } finally { clearTimeout(limit) }
assert.ok(out.every(c => c[2] || c[3]))
assert.ok(net.busy())
lastWrite.resolve()
await tick()
assert.equal(JSON.parse(new TextDecoder().decode(key.open(UP, 0, out.at(-1).slice(5, -4)))).t, 'close')
const tail = out.find(c => c[4] & 4)
const lastMid = (tail[5] << 8) | tail[6]
out = []
link.onCtrl({ t: 'miss', m: lastMid, r: [[0, 9]] })
await tick()
assert.deepEqual(out[0].slice(15), tail.slice(15, 24))
assert.equal(out[0].length, 24)
ok('chủ vẫn xin bù được sau lệnh đóng')
provider.destroy(); doc.destroy()
ok('đóng sau khi nén và ghi xong cập nhật cuối')

// Mô phỏng ghi không trả lời và bộ hẹn giờ cũ chạy sau khi đổi máy.
const realTimeout = globalThis.setTimeout
const deadlines = []
let closed = 0
const stuck = { ...bus, write: () => new Promise(() => {}), close () { closed++ } }
globalThis.setTimeout = (fn, ms, ...args) => {
  if (ms === 10000) { deadlines.push(fn); return fn }
  return realTimeout(fn, ms, ...args)
}
try {
  web.bus = stuck; web.connected = true
  web.sendCtrl({ t: 'ping' })
  await web.connect({ ...stuck })
  closed = 0
  // Hẹn báo nối chậm cũng là 10 giây, độc lập với hạn ghi của từng lượt.
  const writes = deadlines.filter(fn => fn !== web.joinTimer)
  assert.equal(writes.length, 2)
  assert.ok(web.joining && !web.joinSlow && deadlines.includes(web.joinTimer))
  writes[0](); await tick()
  assert.ok(web.up && web.sending && closed === 0)
  web.joinTimer(); await tick()
  assert.ok(web.joinSlow && web.up && web.sending && closed === 0)
  let failure
  console.warn = (message, error) => { failure = error }
  writes[1](); await tick()
  assert.equal(failure?.name, 'TimeoutError')
  assert.ok(!web.up && !web.sending && web.retryTimer && closed === 1)
  clearTimeout(web.retryTimer)
} finally { globalThis.setTimeout = realTimeout; console.warn = warn }
ok('ghi treo chỉ ngắt và hẹn nối lại đúng lượt kết nối')
const { link: locked } = await import('../src/client/net.js?lock')
locked.bus = bus; locked.up = true; locked.joined = 1
const room = '1234567890abcdef'
const salt = '1234567890abcdef'.repeat(2)
locked.onHello({ protocol: 3, room, lock: salt })
locked.unlock('abc')
locked.onCtrl({ t: 'denied' })
for (const lock of [null, 'ff', 'z'.repeat(32), undefined]) {
  locked.onHello(lock === undefined ? { protocol: 3, room } : { protocol: 3, room, lock })
  assert.ok(!locked.connected && !locked.key && locked.requiresEncryption)
}
locked.onHello({ protocol: 3, room, lock: salt })
locked.unlock('abc'); locked.enter()
locked.onHello({ protocol: 3, room, lock: salt })
assert.ok(!locked.connected && locked.key && locked.requiresEncryption)
ok('sau khi bị từ chối vẫn cần khoá, xác thực lại được với muối cũ')

const { link: guest, net: client } = await import('../src/client/net.js?capacity')
await client.start()
let closedFull = false
await guest.connect({ ...bus, close () { closedFull = true; this.ondisconnect?.() } })
const refusal = { t: 'denied', reason: 'full', limit: 3 }
guest.onCtrl({ ...refusal, limit: 1000 })
assert.ok(guest.up)
guest.connected = true
guest.onCtrl(refusal)
assert.ok(guest.up && guest.connected)
guest.connected = false
guest.onCtrl(refusal)
assert.equal(client.status.full, 3)
assert.ok(closedFull && !guest.up && !guest.retryTimer)
ok('web từ chối đúng trần, chỉ trước khi vào, không tự nối lại')

for (const hello of [{ t: 'hello' }, { t: 'hello', protocol: 4 }]) {
  await guest.connect({ ...bus })
  guest.onCtrl(hello)
  assert.ok(client.status.wrongProtocol && !guest.connected && !guest.up && !guest.retryTimer)
}
ok('web dừng trước bước mật khẩu khi chủ phòng khác hoặc thiếu phiên bản')

const realError = console.error
let expired, logged
try {
  console.error = e => { logged = e }
  globalThis.setTimeout = (fn, ms, ...args) => {
    if (ms === 20000) { expired = fn; return }
    return realTimeout(fn, ms, ...args)
  }
  const pending = guest.connect({ ...bus, open: () => new Promise(() => {}) })
  expired()
  await assert.rejects(pending, /Máy chủ phòng không nhận thêm kết nối Bluetooth/)
  assert.equal(logged.name, 'TimeoutError')
  assert.equal(client.status.full, null)
  assert.ok(!guest.up && !guest.retryTimer)
  assert.match(client.status.events.at(-1), /Bluetooth connection failed/)
} finally { globalThis.setTimeout = realTimeout; console.error = realError }
ok('web hết giờ nối báo lỗi card, không nhầm với phòng đầy')

const shared = new Y.Doc()
const image = new Y.XmlElement('image')
const hash = 'a'.repeat(64)
image.setAttribute('file', hash)
shared.getXmlFragment('content').insert(0, [image])
assert.ok(!link.sharedFile(hash))
link.trackFiles('x', shared)
assert.ok(link.sharedFile(hash))
image.removeAttribute('file')
link.trackFiles('x', shared)
assert.ok(!link.sharedFile(hash))
shared.destroy()
globalThis.document = { documentElement: { dataset: {} }, head: { appendChild: (x) => x }, createElement: () => ({}) }
globalThis.matchMedia = () => ({ matches: false })
const { putFile } = await import('../src/client/files.js')
await assert.rejects(putFile(new Blob(['anh'])), /Không lưu được|Could not save/)
ok('quyền tệp theo trang và không báo đã lưu khi IndexedDB bị chặn')

const { link: chat, net: chatNet } = await import('../src/client/net.js?chat')
await chatNet.start()
const sentChat = []
chat.sendCtrl = m => sentChat.push(m)
chat.onHello({ protocol: 3, room, chat: true })
const status = chatNet.status
assert.ok(status.connected)
chat.onCtrl({ t: 'chat', after: '', items: [{ name: 'An', text: 'Xin chào', id: '0123456789abcdef', at: 1234 }], more: true })
chat.onCtrl({ t: 'pomo', now: 100, timer: { rev: 1, start: 99, ms: 60000, rest: false, paused: false } })
assert.equal(sentChat.some(m => m.t === 'chatGet'), false)
assert.deepEqual(await chatNet.chatList(), [])
assert.equal(chat.pomo, undefined)
assert.equal(chatNet.status, status)
assert.ok(!('chat' in status) && !('pomo' in status))
ok('web bỏ qua trò chuyện và đồng hồ phòng của 0.3.0, không tải lịch sử hay báo thay đổi')

globalThis.location = { search: '', protocol: 'http:', host: 'localhost' }
let eventsSocket
globalThis.WebSocket = class { constructor () { eventsSocket = this } }
const { net: local } = await import('../src/client/net.js?local')
const ready = local.start()
eventsSocket.onmessage({ data: JSON.stringify({ role: 'client', connected: true, chat: '1234', chatError: true, pomo: { rev: 2 }, pomoNow: 50 }) })
await ready
assert.deepEqual(local.status, { role: 'client', connected: true, alive: true })
ok('client bỏ qua trạng thái trò chuyện và đồng hồ phòng từ app')
process.exit(0)

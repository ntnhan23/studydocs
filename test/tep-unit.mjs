// Kho HTML và kiểm tra quyền khi không có trình duyệt.
import assert from 'node:assert/strict'
import * as Y from 'yjs'
globalThis.location = { search: '', protocol: 'file:' }
globalThis.document = { documentElement: { dataset: {} }, head: { appendChild: x => x }, createElement: () => ({}) }
globalThis.matchMedia = () => ({ matches: false, addEventListener () {} })
globalThis.window = globalThis
globalThis.addEventListener = document.addEventListener = () => {}
const interval = globalThis.setInterval
globalThis.setInterval = (...args) => interval(...args).unref()
const { net, link, docDB } = await import('../src/client/net.js')
const { getFile, putFile, hashOf, stopFile, watchFile } = await import('../src/client/files.js')
const { unhex } = await import('../src/client/lock.js')
net.mode = 'ble'
assert.equal(docDB('x'), 'studydocs-x')
assert.notEqual(docDB('tep'), 'studydocs-tep')
assert.notEqual(docDB('tep'), 'studydocs:attachments')
const salt = '01'.repeat(16)
link.onHello({ lock: salt })
link.onHello({})
link.onHello({ lock: '02'.repeat(16) })
assert.equal(link.connected, false)
assert.equal(link.salt, salt)
link.up = true
link.sendPlain = () => {}
link.unlock('sai')
link.onCtrl({ t: 'denied' })
link.onHello({})
assert.ok(link.requiresEncryption && !link.connected && !link.key)

const blob = new Blob(['abc'])
await assert.rejects(putFile(blob), /Không lưu/)
const { hash } = await putFile(blob, { durable: false })
const old = new Uint8Array([1, 2, 3, 4])
const oldHash = hashOf(old)
let closed = false
globalThis.indexedDB = {
  open (name) {
    assert.equal(name, 'studydocs-tep')
    const db = {
      objectStoreNames: { contains: name => name === 'tep' },
      transaction: () => ({ objectStore: () => ({ get (key) {
        const q = { result: key === oldHash ? new Blob([old]) : null }
        queueMicrotask(() => q.onsuccess())
        return q
      } }) }),
      close () { closed = true }
    }
    const r = { result: db }
    queueMicrotask(() => r.onsuccess())
    return r
  }
}
assert.deepEqual(new Uint8Array(await (await getFile(oldHash, old.length)).arrayBuffer()), old)
assert.ok(closed)
delete globalThis.indexedDB
const sent = []
link.connected = true
link.send = (room, data) => sent.push(data)
link.sendCtrl = m => sent.push(m)
// Chủ phát lần lượt từng thông điệp tệp. Rơi mẩu cuối của thông điệp
// trước và mẩu đầu của thông điệp sau vẫn phải xin bù ngay, đúng đoạn.
const chunk = (mid, at) => {
  const c = new Uint8Array(19); const v = new DataView(c.buffer)
  v.setUint16(0, link.sid); v.setUint16(2, 0xfffe); c[4] = at ? 4 : 5
  v.setUint16(5, mid); v.setUint32(7, at); v.setUint32(11, 16)
  link.onChunk(c)
}
chunk(30, 0); chunk(30, 8)
assert.equal(sent.length, 0)
chunk(31, 4); chunk(31, 8)
assert.deepEqual(sent.splice(0), [{ t: 'miss', m: 30, r: [[4, 8], [12, 16]] }])
link.bulk.clear()
const who = { t: 'filewho', f: [hash] }
const get = { t: 'fileget', f: hash, a: [0] }
await link.files.ctrl(who)
await link.files.ctrl(get)
assert.equal(sent.length, 0)
const doc = new Y.Doc()
const image = new Y.XmlElement('image')
doc.getXmlFragment('content').push([image])
image.setAttribute('file', hash)
const provider = net.provider('r', doc)
await new Promise(resolve => setTimeout(resolve, 10))
assert.equal(sent.at(-1).t, 'open')
assert.ok(!link.sharedFile(hash))
link.onCtrl({ t: 'opened', room: 'r', g: '1234567890abcdef' })
sent.length = 0
await link.files.ctrl(who)
await link.files.ctrl(get)
assert.equal(sent[0].t, 'filehave')
assert.equal(sent[1].length, 43)
image.removeAttribute('file')
sent.length = 0
await link.files.ctrl(who)
assert.equal(sent.length, 0)
image.setAttribute('file', hash)
assert.ok(link.sharedFile(hash))
const fresh = await putFile(new Blob(['vua chen']), { durable: false })
const other = new Y.XmlElement('file')
doc.getXmlFragment('content').push([other])
other.setAttribute('file', fresh.hash)
link.sending = true // đường truyền đang bận khi trang đóng
link.queue.push({ room: 0xfffe, file: fresh.hash })
provider.destroy()
doc.destroy()
assert.ok(!link.sharedFile(hash))
assert.ok(link.sharedFile(fresh.hash))
assert.ok(link.queue.some(q => q.file === fresh.hash))
await link.files.ctrl({ ...get, f: fresh.hash })
assert.equal(sent.at(-1).length, 48)
await link.files.ctrl({ t: 'filehave', f: [fresh.hash] })
assert.ok(!link.sharedFile(fresh.hash))
assert.ok(!link.queue.some(q => q.file === fresh.hash))
link.sending = false

const h = hashOf(new Uint8Array(300000))
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const ac = new AbortController()
const pending = getFile(h, 100, { signal: ac.signal, limit: 204799 })
await sleep(30)
assert.equal(sent.at(-1).t, 'fileget')
const msg = new Uint8Array(40 + 12288)
msg.set(unhex(h))
new DataView(msg.buffer).setUint32(32, 300000)
link.files.piece(msg)
await assert.rejects(pending, { name: 'AbortError' })
assert.equal(sent.filter(m => m.t === 'fileget').length, 1)
for (let i = 0; i < 5; i++) {
  const ac = new AbortController()
  const promise = getFile(h, 100, { now: true, signal: ac.signal })
  await sleep(5)
  ac.abort()
  await assert.rejects(promise, { name: 'AbortError' })
  await stopFile(h)
}
// Mẩu có đủ số byte nhưng sai mã. Không đánh dấu sẵn sàng, nhận bản đúng thì tự hồi phục.
const correct = new Uint8Array([17, 23, 42]); const digest = hashOf(correct)
const damaged = new Uint8Array(40 + correct.length); damaged.set(unhex(digest))
new DataView(damaged.buffer).setUint32(32, correct.length)
const seen = []
const stopWatching = watchFile(digest, correct.length, s => seen.push(s))
const reading = getFile(digest, correct.length)
await sleep(20)
link.files.piece(damaged)
await sleep(180)
assert.ok(seen.some(s => s.bad) && !seen.some(s => s.state === 'ready'))
damaged.set(correct, 40)
link.files.piece(damaged)
await sleep(180)
assert.equal(seen.at(-1).state, 'ready')
assert.deepEqual(new Uint8Array(await (await reading).arrayBuffer()), correct)
stopWatching()
// Ba ảnh chung một đường truyền chậm. Hai ảnh vừa được ưu tiên khi lọt vào màn hình.
const photos = [1, 2, 3].map(i => new Uint8Array(77500 + i).fill(i))
const byHash = new Map(photos.map(b => [hashOf(b), b]))
const queue = []; const requested = new Set()
link.sendCtrl = m => {
  if (m.t !== 'fileget') return
  for (const at of m.a) queue.push([m.f, at])
}
const clock = Date.now
let time = clock()
Date.now = () => time
try {
  const reads = [...byHash].map(([f, b]) => getFile(f, b.length))
  await sleep(10)
  for (const [f, b] of [...byHash].slice(0, 2)) reads.push(getFile(f, b.length, { now: true }))
  await sleep(10)
  while (queue.length) {
    assert.ok(queue.length <= 3, 'tối đa ba mẩu đang chờ trên đường truyền')
    const [f, at] = queue.shift()
    assert.ok(!requested.has(f + at), 'không xin trùng mẩu đang đi')
    requested.add(f + at)
    const bytes = byHash.get(f); const data = bytes.slice(at, at + 12288)
    const piece = new Uint8Array(40 + data.length); const view = new DataView(piece.buffer)
    piece.set(unhex(f)); view.setUint32(32, bytes.length); view.setUint32(36, at); piece.set(data, 40)
    time += 2500
    link.files.air(); link.files.piece(piece)
  }
  assert.equal(requested.size, 21)
  const result = await Promise.all(reads)
  for (const [i, blob] of result.entries()) assert.deepEqual(new Uint8Array(await blob.arrayBuffer()), photos[i % 3])
} finally { Date.now = clock }
const { savePdfRefs, saveText } = await import('../src/client/files.js')
const { webPdfHits } = await import('../src/client/pdfindex.js')
const docs = [{ id: 'ly' }]
const absent = '0'.repeat(64)
await savePdfRefs('ly', [[absent, 'Đã xoá.pdf']])
await saveText(absent, ['Điện trường'])
assert.deepEqual(await webPdfHits(docs, 'dien truong'), [])
await savePdfRefs('ly', [[hash, 'Bài đọc.pdf']])
assert.deepEqual(await webPdfHits(docs, 'dien truong'), [])
await saveText(hash, ['', 'Một điện trường đều'])
const [[, hit]] = await webPdfHits(docs, 'DIEN truong')
assert.equal(hit.page, 2)
assert.deepEqual(hit.parts.filter(([, on]) => on).map(([s]) => s), ['điện', 'trường'])
await savePdfRefs('ly', [])
assert.deepEqual(await webPdfHits(docs, 'dien truong'), [])
console.log('OK kho HTML, ghim khoá, quyền đọc, huỷ tải và tải nhiều ảnh')

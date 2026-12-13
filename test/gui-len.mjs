// Bus giả lập, chạy EXE làm khách và HOST_EXE (mặc định EXE) làm chủ.
// node test/gui-len.mjs --baseline để đo bản cũ mà không áp ngưỡng tốc độ mới.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createHash, randomBytes } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import WebSocket, { WebSocketServer } from 'ws'
import * as Y from 'yjs'
import { WebsocketProvider } from 'y-websocket'
import { rawPdf } from './pdf-mau.mjs'

const exe = resolve(process.env.EXE || 'dist/studydocs.exe')
const host = resolve(process.env.HOST_EXE || exe)
const baseline = process.argv.includes('--baseline')
const now = () => performance.now()
async function until (what, check) {
  const end = now() + 60000
  while (!await check()) {
    assert(now() < end, what)
    await sleep(40)
  }
}

// --bus-drop chỉ làm rơi chiều xuống. Lọc trên đường lên để thử cả với chủ cũ.
async function transfer (a, b, lost) {
  for (const m of [a, b]) {
    m.doc = new Y.Doc()
    m.content = m.doc.getXmlFragment('content')
    m.provider = new WebsocketProvider('ws://' + m.addr + '/ws', 'gui-len', m.doc, { WebSocketPolyfill: WebSocket, disableBc: true })
    await until('Mở trang', () => m.provider.synced)
  }
  const sha = data => createHash('sha256').update(data).digest('hex')
  const pdf = rawPdf([
    '<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    '<</Type/Page/Parent 2 0 R/MediaBox[0 0 128 128]/Resources<</XObject<</Im 5 0 R>>>>/Contents 4 0 R>>',
    ['', '128 0 0 128 0 0 cm /Im Do'],
    ['/Type/XObject/Subtype/Image/Width 128/Height 128/ColorSpace/DeviceRGB/BitsPerComponent 8', randomBytes(49152)]
  ])
  const png = await readFile(new URL('../docs/anh/bang-ve.png', import.meta.url))
  for (const [name, data] of [['ảnh', png], ['tệp', randomBytes(65536)], ['PDF', pdf]]) {
    const before = lost()
    const hash = sha(data)
    const sent = await fetch('http://' + b.addr + '/api/files', { method: 'POST', body: data })
    assert.equal((await sent.json()).hash, hash)
    // Chỉ tệp có mặt trên trang chung mới được gửi cho máy khác.
    const node = new Y.XmlElement(name === 'ảnh' ? 'image' : 'file')
    node.setAttribute('file', hash)
    node.setAttribute('size', data.length)
    if (name === 'PDF') node.setAttribute('mime', 'application/pdf')
    b.content.push([node])
    await until('Đồng bộ trang', () => a.content.toArray().some(n => n.getAttribute('file') === hash))
    const path = 'files/' + hash
    const want = await a.api(path + '/want', { size: data.length, now: true })
    assert.ok(want.ok, want.error)
    await until(name, async () => {
      const res = await fetch('http://' + a.addr + '/api/' + path)
      const bytes = await res.arrayBuffer()
      if (res.status === 404) return false
      assert.equal(res.status, 200)
      assert.equal(sha(Buffer.from(bytes)), hash)
      return true
    })
    assert.ok(lost() > before)
    console.log(name, 'mất', lost() - before, 'mẩu, khớp SHA-256', hash)
  }
}

async function run (rtt, drop = false) {
  const root = await mkdtemp(join(tmpdir(), 'studydocs-gui-'))
  const machines = []
  let proxy
  async function start (program, ...args) {
    const check = createServer().listen(0, '127.0.0.1')
    await once(check, 'listening')
    const port = String(check.address().port)
    await new Promise(resolve => check.close(resolve))
    const addr = '127.0.0.1:' + port
    const child = spawn(program, ['--port', port, '--data', join(root, port), '--no-open', '--bus-delay', '0',
      '--bus-rate', '40000', '--bus-mtu', '527', '--bus-rtt', String(rtt), ...args], { windowsHide: true, stdio: 'ignore' })
    await once(child, 'spawn')
    const m = { child, addr }
    machines.push(m)
    m.api = (path, body) => fetch('http://' + addr + '/api/' + path, {
      method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    }).then(r => r.json())
    await until('Chờ app', async () => {
      assert.equal(child.exitCode, null)
      try { return !!(await m.api('info')).status } catch (e) { if (e.cause?.code !== 'ECONNREFUSED') throw e }
    })
    return m
  }
  try {
    const a = await start(host, '--debug-bus')
    const password = drop ? 'Lớp học' : ''
    const room = await a.api('host', { password })
    assert.ok(room.ok, room.error)
    const bus = 'ws://' + a.addr + '/busdebug'
    let count = 0
    if (drop) {
      proxy = new WebSocketServer({ host: '127.0.0.1', port: 0 })
      await once(proxy, 'listening')
      proxy.on('connection', client => {
        const server = new WebSocket(bus)
        server.on('message', (data, binary) => client.send(data, { binary }))
        client.on('message', (data, binary) => {
          const bulkFile = binary && data.length > 15 && data.readUInt16BE(2) === 0xfffe && (data[4] & 4)
          if (bulkFile && ++count % 20 === 0) return
          server.send(data, { binary })
        })
        client.on('close', () => server.close())
        server.on('close', () => client.close())
      })
    }
    const b = await start(exe, '--bus', proxy ? 'ws://127.0.0.1:' + proxy.address().port : bus)
    const status = async () => (await b.api('info')).status
    const joined = await b.api('join', { id: 'bus' })
    assert.ok(joined.ok, joined.error)
    if (drop) {
      await until('Hỏi mật khẩu', async () => (await status()).locked === 'need')
      await b.api('unlock', { password })
    }
    await until('Vào phòng', async () => (await status()).connected)
    if (drop) {
      assert.ok((await status()).lock)
      await transfer(a, b, () => Math.floor(count / 20))
      return
    }
    const result = await b.api('speed', {})
    assert.ok(result.ok, result.error)
    await until('Đo tốc độ', async () => (await status()).speed)
    const { speed, chunk } = await status()
    console.log('Bus giả lập RTT', rtt, 'ms, mẩu', chunk, 'byte', speed)
    assert.equal(chunk, 495)
    if (!baseline) {
      for (const rate of [speed.up, speed.down]) assert.ok(rate > 34000 && rate < 46000, String(rate))
    }
    await until('Chủ nhận kết quả', async () => (await a.api('info')).status.speed?.up === speed.down)
  } finally {
    proxy?.close()
    for (const { child, doc, provider } of machines.reverse()) {
      provider?.destroy()
      doc?.destroy()
      if (child.exitCode === null && !child.signalCode) {
        const done = once(child, 'exit')
        child.kill('SIGKILL')
        await done
      }
    }
    await rm(root, { recursive: true, force: true, maxRetries: 5 })
  }
}
for (const rtt of [60, 90]) await run(rtt)
if (!baseline) await run(90, true)

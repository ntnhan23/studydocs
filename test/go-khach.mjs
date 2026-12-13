// Hai app thật trên bus giả lập. Đo từ lúc chèn chữ tới khi Yjs bên kia thấy chữ.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import WebSocket from 'ws'
import * as Y from 'yjs'
import { WebsocketProvider } from 'y-websocket'

const exe = resolve(process.env.EXE || 'dist/studydocs.exe')
const now = () => performance.now()
async function until (what, check) {
  const end = now() + 20000
  while (!await check()) {
    assert(now() < end, what)
    await sleep(40)
  }
}

async function measure (from, to, char) {
  const start = from.text.length
  const sent = []; const seen = []
  const observe = () => {
    const time = now()
    while (seen.length < to.text.length - start) seen.push(time)
  }
  to.text.observe(observe)
  const t = now()
  for (let i = 0; i < 40; i++) {
    await sleep(Math.max(0, t + i * 100 - now()))
    sent.push(now())
    from.text.insert(start + i, char)
    const pos = Y.createRelativePositionFromTypeIndex(from.text, from.text.length)
    from.provider.awareness.setLocalStateField('cursor', { anchor: pos, head: pos })
  }
  await until('Thiếu chữ', () => seen.length >= sent.length)
  to.text.unobserve(observe)
  assert.equal(to.text.toString(), from.text.toString())
  const ms = seen.map((time, i) => time - sent[i]).sort((a, b) => a - b)
  return [0.5, 0.9, 1].map(q => Math.round(ms[Math.ceil(q * ms.length) - 1])).join('/')
}

async function run (rtt) {
  const root = await mkdtemp(join(tmpdir(), 'studydocs-go-'))
  const machines = []
  async function start (...args) {
    const check = createServer().listen(0, '127.0.0.1')
    await once(check, 'listening')
    const port = String(check.address().port)
    await new Promise(resolve => check.close(resolve))
    const addr = '127.0.0.1:' + port
    const child = spawn(exe, ['--port', port, '--data', join(root, port), '--no-open', '--bus-delay', '0',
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
    m.doc = new Y.Doc()
    m.text = m.doc.getText('t')
    m.provider = new WebsocketProvider('ws://' + addr + '/ws', 'go-khach', m.doc, { WebSocketPolyfill: WebSocket, disableBc: true })
    await until('Mở bài', () => m.provider.synced)
    return m
  }
  try {
    const a = await start('--host', '--debug-bus')
    const b = await start('--bus', 'ws://' + a.addr + '/busdebug')
    await b.api('join', { id: 'bus' })
    await until('Vào phòng', async () => (await b.api('info')).status.connected)
    b.text.insert(0, 'x')
    await until('Đồng bộ', () => a.text.toString() === 'x')
    await sleep(800)
    const up = await measure(b, a, 'b')
    const down = await measure(a, b, 'a')
    assert.equal(b.text.toString(), 'x' + 'b'.repeat(40) + 'a'.repeat(40))
    console.log(`OK bus RTT ${rtt} ms, trung vị/p90/max (ms), khách→chủ ${up}, chủ→khách ${down}`)
  } finally {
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
for (const rtt of [30, 60, 100]) await run(rtt)

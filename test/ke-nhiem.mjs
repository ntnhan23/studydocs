// node test/ke-nhiem.mjs [cổng đầu]  (EXE trỏ tới bản đã build)
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { performance } from 'node:perf_hooks'
import WebSocket from 'ws'
import * as Y from 'yjs'
import { WebsocketProvider } from 'y-websocket'

const base = Number(process.argv[2] || 4550)
// Bản tích hợp chọn dải riêng. Cả bốn cổng phải hợp lệ và còn trống.
assert(Number.isInteger(base) && base >= 1024 && base + 3 <= 65535)
const exe = resolve(process.env.EXE || 'core/target/release/studydocs' + (process.platform === 'win32' ? '.exe' : ''))
// Không gửi lệnh tới ứng dụng khác nếu cổng đang có người dùng.
for (let port = base; port < base + 4; port++) {
  const check = createServer()
  check.listen(port, '127.0.0.1')
  await once(check, 'listening')
  await new Promise(resolve => check.close(resolve))
}
const root = await mkdtemp(join(tmpdir(), 'studydocs-ke-nhiem-'))
const url = i => '127.0.0.1:' + (base + i)
const bus = i => 'ws://' + url(i) + '/busdebug'
const live = new Map()
const books = new Map()
const states = new Map()
let failure
async function until (what, ok, ms = 40000) {
  const end = performance.now() + ms
  do {
    if (failure) throw failure
    if (await ok()) return
    await sleep(100)
  } while (performance.now() < end)
  throw Error(what + ' ' + JSON.stringify([...states]))
}
async function api (i, path, body) {
  const res = await fetch('http://' + url(i) + '/api/' + path, {
    method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(9000)
  })
  assert(res.ok, path + ' ' + res.status)
  return res.json()
}
async function state (i) {
  const { status } = await api(i, 'info')
  states.set(i, status)
  return status
}
async function start (i, all, dir, mute = false) {
  const args = ['--port', String(base + i), '--data', join(root, dir + '-' + i), '--no-open', '--debug-bus',
    '--peers', all.filter(n => n !== i).map(bus).join(',')]
  if (mute) args.push('--bus-mute')
  const child = spawn(exe, args, { windowsHide: true, stdio: 'inherit', env: { ...process.env, COMPUTERNAME: 'May-' + i, HOSTNAME: 'May-' + i } })
  child.on('error', e => { failure = e })
  child.on('exit', code => { if (live.get(i) === child) failure = Error('Máy ' + i + ' dừng bất ngờ ' + code) })
  live.set(i, child)
  await until('Chờ app ' + i, async () => {
    try { return (await state(i)).role === 'none' } catch (e) { if (e.cause?.code !== 'ECONNREFUSED') throw e }
  }, 12000)
  const doc = new Y.Doc()
  const provider = new WebsocketProvider('ws://' + url(i) + '/ws', 'ke-nhiem', doc, { WebSocketPolyfill: WebSocket, disableBc: true })
  books.set(i, { doc, provider, text: doc.getText('t') })
  await until('Mở bài', () => provider.synced)
}
async function stop (i) {
  const child = live.get(i)
  live.delete(i)
  const book = books.get(i)
  books.delete(i)
  if (child.pid && child.exitCode == null && !child.signalCode) {
    const done = once(child, 'exit')
    child.kill('SIGKILL')
    await done
  }
  book?.provider.destroy()
  book?.doc.destroy()
}
const type = (i, s) => {
  const t = books.get(i).text
  t.insert(t.length, s)
}
const same = (ids, words) => {
  const texts = ids.map(i => books.get(i).text.toString())
  return texts.every(t => t === texts[0] && words.every(w => t.includes(w)))
}
async function scenario (crash, password, mute) {
  const ids = mute ? [0, 1, 2, 3] : [0, 1, 2]
  const rest = ids.slice(1)
  const winner = mute ? 2 : 1
  const dir = crash ? 'mat' : mute ? 'du-phong' : 'roi'
  for (const i of ids) await start(i, ids, dir, mute && i === 1)
  await api(0, 'host', { password })
  await until('Mở phòng', async () => (await state(0)).ble === 'on')
  for (const i of rest) {
    const { devices } = await api(i, 'scan', {})
    assert(devices.some(d => d.id === bus(0)))
    await api(i, 'join', { id: bus(0) })
    if (password) {
      await until('Hỏi mật khẩu', async () => (await state(i)).locked === 'need')
      assert.equal((await state(0)).peers, i - 1)
      await api(i, 'unlock', { password })
    }
    await until('Vào phòng', async () => (await state(i)).connected && (await state(0)).peers === i)
  }
  type(0, '[đầu]')
  await until('Đồng bộ đầu', () => same(ids, ['[đầu]']))
  await sleep(1600) // một nhịp phát danh sách
  let n = 0
  const tick = () => type(1, '<' + n++ + '>')
  tick()
  const timer = setInterval(tick, 150)
  try {
    const begin = performance.now()
    if (crash) await stop(0)
    else await api(0, 'leave', {})
    for (const i of rest) type(i, '[máy' + i + ']')
    await until('Bàn giao', async () => {
      const h = await state(winner)
      if (h.role !== 'host' || h.ble !== 'on' || h.peers !== rest.length - 1) return false
      assert.equal(h.lock, !!password)
      for (const i of rest.filter(i => i !== winner)) {
        const s = await state(i)
        if (!s.connected || s.room !== 'May-' + winner) return false
        assert.equal(s.lock, !!password)
      }
      return rest.every(i => books.get(i).text.toString().includes('[máy' + rest.at(-1) + ']') && books.get(i).text.toString().includes('[máy1]'))
    }, 60000)
    console.log(dir, 'máy', winner, 'giữ phòng, từ lúc rời đến khi chữ mới tới mọi máy', Math.round(performance.now() - begin), 'ms')
  } finally { clearInterval(timer) }
  const words = ['[đầu]', ...rest.map(i => '[máy' + i + ']'), ...Array.from({ length: n }, (_, k) => '<' + k + '>')]
  type(winner, '[sau]')
  words.push('[sau]')
  await until('Thiếu chữ', () => same(rest, words))
  if (crash) {
    await start(0, ids, dir)
    type(0, '[quay lại]')
    await api(0, 'host', { password })
    await until('Chủ cũ nhường', async () => (await state(0)).connected && (await state(winner)).role === 'host')
    await until('Nhập hai bản', () => same(ids, [...words, '[quay lại]']))
  } else {
    assert.equal((await state(0)).role, 'none')
    const leaving = rest.find(i => i !== winner)
    type(leaving, '[cuối]')
    await api(leaving, 'leave', {})
    await until('Chữ cuối', () => books.get(winner).text.toString().includes('[cuối]'))
    assert.equal((await state(leaving)).role, 'none')
  }
  await Promise.all(ids.map(stop))
}
try {
  await scenario(false, '', false)
  await scenario(true, 'nhóm học', false)
  await scenario(false, '', true)
  if (failure) throw failure
} finally {
  await Promise.all([...live.keys()].map(stop))
  await rm(root, { recursive: true, force: true, maxRetries: 5 })
}

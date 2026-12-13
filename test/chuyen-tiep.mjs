// node test/chuyen-tiep.mjs 4700  (EXE trỏ tới bản đã build)
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { performance } from 'node:perf_hooks'
import WebSocket from 'ws'
import * as Y from 'yjs'
import { WebsocketProvider } from 'y-websocket'

const base = Number(process.argv[2] || 4700)
const all = Array.from({ length: 20 }, (_, i) => i)
assert(Number.isInteger(base) && base >= 1024 && base + 60 <= 65536)
const exe = resolve(process.env.EXE || 'core/target/release/studydocs' + (process.platform === 'win32' ? '.exe' : ''))
// Các cổng từ 1024 trở lên mà fetch của Node chặn dù TCP vẫn cho phép lắng nghe.
const blocked = new Set([
  1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566,
  6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080
])
// Không gửi lệnh tới ứng dụng khác nếu cổng đang có người dùng.
const ports = []
for (let port = base; port < base + 60 && ports.length < all.length; port++) {
  if (blocked.has(port)) continue
  const check = createServer()
  check.listen(port, '127.0.0.1')
  try { await once(check, 'listening') } catch (e) {
    if (e.code === 'EADDRINUSE' || e.code === 'EACCES') continue
    throw e
  }
  ports.push(port)
  await new Promise(resolve => check.close(resolve))
}
assert.equal(ports.length, all.length, 'Cần 20 cổng trống')
const root = await mkdtemp(join(tmpdir(), 'studydocs-chuyen-tiep-'))
const url = i => '127.0.0.1:' + (ports[i])
const bus = i => 'ws://' + url(i) + '/busdebug'
// Mỗi WebsocketProvider đăng ký một hàm dọn khi Node thoát.
const limit = process.getMaxListeners()
process.setMaxListeners(limit + all.length)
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
  console.table([...states].map(([i, { role, connected, depth, total, room, direct, error }]) => ({ i, role, connected, depth, total, room, direct, error })))
  throw Error(what)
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
async function start (i) {
  const args = ['--port', String(ports[i]), '--data', join(root, String(i)), '--no-open', '--debug-bus',
    '--peers', all.filter(n => n !== i).map(bus).join(',')]
  args.push('--bus-drop', '50', '--bus-delay', '5', '--bus-rate', '30000', '--bus-mtu', '247')
  const child = spawn(exe, args, { windowsHide: true, stdio: 'ignore', env: { ...process.env, TOKIO_WORKER_THREADS: '2', COMPUTERNAME: 'May-' + i, HOSTNAME: 'May-' + i } })
  child.on('error', e => { failure = e })
  child.on('exit', code => { if (live.get(i) === child) failure = Error('Máy ' + i + ' dừng bất ngờ ' + code) })
  live.set(i, child)
  await until('Chờ app ' + i, async () => {
    try { return (await state(i)).role === 'none' } catch (e) { if (e.cause?.code !== 'ECONNREFUSED') throw e }
  }, 12000)
  const doc = new Y.Doc()
  const provider = new WebsocketProvider('ws://' + url(i) + '/ws', 'chuyen-tiep', doc, { WebSocketPolyfill: WebSocket, disableBc: true })
  books.set(i, { doc, provider, text: doc.getText('t') })
  await until('Mở bài', () => provider.synced)
}
async function stop (i) {
  const child = live.get(i)
  live.delete(i)
  const book = books.get(i)
  books.delete(i)
  states.delete(i)
  book?.provider.destroy()
  book?.doc.destroy()
  if (child.pid && child.exitCode == null && !child.signalCode) {
    const done = once(child, 'exit')
    child.kill('SIGKILL')
    await done
  }
}
const type = (i, s) => {
  const t = books.get(i).text
  t.insert(t.length, s)
}
const same = (ids, words) => {
  const texts = ids.map(i => books.get(i).text.toString())
  return texts.every(t => t === texts[0] && words.every(w => t.includes(w)))
}

// Truy theo mã máy, độc lập với tầng mà máy tự báo.
async function tree () {
  const ids = [...live.keys()]
  const nodes = await Promise.all(ids.map(state))
  const byId = new Map(nodes.map(s => [s.node, s]))
  assert.equal(byId.size, ids.length)
  const hosts = nodes.filter(s => s.role === 'host')
  for (const node of nodes) {
    const path = new Set()
    let s = node
    while (s?.connected) {
      assert(!path.has(s.node), 'Vòng trong cây')
      path.add(s.node)
      s = byId.get(s.parent)
    }
    if (!s || s.role !== 'host' || s.ble !== 'on' || path.size !== node.depth) return false
    if (!node.lock || node.total !== ids.length || node.direct !== nodes.filter(n => n.parent === node.node).length) return false
    assert(node.direct <= 3)
  }
  return hosts.length === 1
}

const words = []
function write (i, token) {
  words.push(token)
  type(i, token)
}
async function converge () {
  await until('Thiếu chữ', () => same([...live.keys()], words), 90000)
}
async function lose (i) {
  const children = [...live.keys()].filter(k => states.get(k).parent === states.get(i).node)
  assert(children.length > 0)
  const erased = '[xoá-' + i + ']'
  type(children[0], erased)
  await until('Chờ trước khi xoá', () => same([...live.keys()], [...words, erased]), 60000)
  const begin = performance.now()
  await stop(i)
  const page = books.get(children[0]).text
  page.delete(page.toString().indexOf(erased), erased.length)
  for (const k of live.keys()) write(k, '[mất-' + i + '-' + k + ']')
  await until('Nối lại sau khi tắt máy ' + i, tree, 120000)
  if (i) assert.equal(states.get(0).role, 'host')
  for (const k of children) write(k, '[nối-' + i + '-' + k + ']')
  await converge()
  for (const { text } of books.values()) assert(!text.toString().includes(erased), 'Chữ đã xoá xuất hiện lại')
  console.log('Tắt máy', i, 'các con', children, 'nối lại và hội tụ sau', Math.round(performance.now() - begin), 'ms')
}

async function checkMap (page, viewer) {
  const expected = [...live.keys()].map(i => states.get(i))
  const me = states.get(viewer).node
  const host = expected.find(s => s.role === 'host').node
  await page.waitForFunction(({ expected, me, host }) => {
    const nodes = [...document.querySelectorAll('#room-map .map-node')]
    const edges = [...document.querySelectorAll('#room-map .map-edge')]
    if (nodes.length !== expected.length || edges.length !== expected.length - 1) return false
    if (nodes.find(n => n.classList.contains('map-self'))?.dataset.node !== me ||
        nodes.find(n => n.querySelector('.map-star'))?.dataset.node !== host) return false
    return expected.every(([id, parent, depth, direct]) => nodes.some(n => n.dataset.node === id &&
      n.querySelector('.map-level').textContent === 'Tầng ' + depth &&
      n.querySelector('.map-count').textContent === 'Số con: ' + direct) &&
      (!parent || edges.some(e => e.dataset.child === id && e.dataset.parent === parent)))
  }, { expected: expected.map(s => [s.node, s.parent, s.depth, s.direct]), me, host }, { timeout: 60000 })
  assert.equal(await page.locator('.map-star').count(), 1)
  assert.equal(await page.locator('.map-self').count(), 1)
  assert.equal(await page.locator('.map-self .map-card').evaluate(el => getComputedStyle(el).fill), 'rgb(255, 216, 77)')
  assert.equal(await page.locator('.map-list li').count(), expected.length)
  // Không máy nào khởi chạy phép đo tốc độ trong kịch bản này.
  assert.equal(await page.locator('.map-ms').count(), 0)
  await page.evaluate(() => document.fonts.ready.then(() => {}))
  assert.ok(await page.locator('.map-node').evaluateAll(nodes => nodes.every(node => {
    const card = node.querySelector('.map-card').getBoundingClientRect()
    return [...node.querySelectorAll('text')].every(label => {
      const rect = label.getBoundingClientRect()
      return rect.left >= card.left && rect.right <= card.right
    })
  })), 'Chữ tràn ra ngoài thẻ máy')
}

let browser
try {
  for (const i of all) await start(i)
  const password = 'phòng học'
  await api(0, 'host', { password })
  await until('Mở phòng', async () => (await state(0)).ble === 'on')
  for (const i of all.slice(1)) {
    let devices
    await until('Tìm phòng', async () => {
      devices = (await api(i, 'scan', {})).devices
      return devices.length > 0
    })
    assert.equal(devices.length, 1)
    await api(i, 'join', { id: devices[0].id, relay: i !== 19 })
    await until('Hỏi mật khẩu', async () => (await state(i)).locked === 'need')
    await api(i, 'unlock', { password })
    await until('Vào phòng ' + i, async () => (await state(i)).connected)
  }
  await until('Cây 20 máy', tree, 90000)
  assert(!states.get(19).relay)
  console.log('Số máy theo tầng', [0, 1, 2, 3].map(d => all.filter(i => states.get(i).depth === d).length))
  const leaf = all.find(i => states.get(i).depth === 3)
  assert(leaf != null)
  const cursor = books.get(leaf).provider.awareness
  const rootCursor = books.get(0).provider.awareness
  await until('Con trỏ qua ba chặng', () => {
    cursor.setLocalStateField('user', { name: 'Minh' })
    return rootCursor.getStates().get(cursor.clientID)?.user?.name === 'Minh'
  })
  const samples = [[], [], [], []]
  const pending = new Map()
  for (const [i, { text }] of books) {
    text.observe(() => {
      const now = performance.now()
      const content = text.toString()
      for (const [token, { start, targets }] of pending) {
        if (targets.has(i) && content.includes(token)) {
          samples[targets.get(i)].push(now - start)
          targets.delete(i)
          if (!targets.size) pending.delete(token)
        }
      }
    })
  }
  for (let round = 0; round < 12; round++) {
    for (const i of all) {
      const token = '[' + round + '/' + i + ']'
      const targets = new Map(i ? [[0, states.get(i).depth]] : all.slice(1).map(k => [k, states.get(k).depth]))
      pending.set(token, { start: performance.now(), targets })
      write(i, token)
    }
    await sleep(200)
  }
  await converge()
  assert.equal(pending.size, 0)
  for (const d of [1, 2, 3]) {
    const times = samples[d].sort((a, b) => a - b)
    assert(times.length > 0)
    const pct = p => Math.round(times[Math.ceil(times.length * p) - 1])
    console.log(d, 'chặng', times.length, 'mẫu, trung vị', pct(0.5), 'p90', pct(0.9), 'lớn nhất', pct(1), 'ms')
  }
  await until('Danh sách trang', async () => (await api(19, 'docs')).some(d => d.id === 'chuyen-tiep' && !d.local))
  const relay = all.find(i => states.get(i).depth === 1 && states.get(i).direct > 0)
  const viewer = all.find(i => states.get(i).parent === states.get(relay).node)
  assert.equal(states.get(viewer).depth, 2)
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core')
  browser = await chromium.launch({ channel: 'chrome', headless: true })
  const page = await browser.newPage({ viewport: { width: 2048, height: 1200 }, colorScheme: 'light' })
  await page.addInitScript(() => localStorage.setItem('studydocs-user', JSON.stringify({ name: 'Nguyễn Minh Anh', color: '#1f7a3d' })))
  page.on('pageerror', e => { failure = e })
  await page.goto('http://' + url(viewer) + '/#/room')
  await checkMap(page, viewer)
  assert.equal(await page.locator('.map-self circle').getAttribute('fill'), '#1f7a3d')
  assert.equal(await page.locator('.map-self .map-initial').textContent(), 'N')
  if (process.env.SHOTS) {
    await mkdir(process.env.SHOTS, { recursive: true })
    for (const theme of ['light', 'dark']) {
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme }, theme)
      await page.locator('#room-map').screenshot({ path: join(process.env.SHOTS, 'so-do-phong-' + theme + '.png'), animations: 'disabled' })
    }
  }
  await lose(relay)
  await checkMap(page, viewer)
  await browser.close()
  browser = null
  await lose(0)
  if (failure) throw failure
} finally {
  await browser?.close()
  await Promise.all([...live.keys()].map(stop))
  process.setMaxListeners(limit)
  await rm(root, { recursive: true, force: true, maxRetries: 5 })
}

// Hai app và một khách mở file HTML, vào phòng khi đồng hồ đang chạy.
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core')
const [host, guest, file] = process.argv.slice(2)
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const errors = []
async function open (url, name, offset) {
  const p = await browser.newPage()
  p.on('pageerror', e => errors.push(e.message))
  await p.addInitScript(delta => {
    window.rings = 0
    const oscillator = AudioContext.prototype.createOscillator
    AudioContext.prototype.createOscillator = function () {
      window.rings++
      return oscillator.call(this)
    }
    const now = Date.now
    window.skew = delta
    Date.now = () => now() + window.skew
  }, offset)
  await p.goto(url)
  await p.fill('#name', name)
  await p.keyboard.press('Enter')
  await p.click('nav a[href="#/room"]')
  await p.waitForSelector('#room')
  return p
}

const state = (p, label) => p.waitForFunction(s => document.querySelector('#pomo-state').textContent === s, label)
async function seconds (p) {
  const [m, s] = (await p.textContent('#pomodoro [role=timer]')).split(':').map(Number)
  return 60 * m + s
}
try {
  const a = await open(host, 'An', 0)
  const b = await open(guest, 'Bình', 3600000)
  const c = await open(file, 'Chi', -7200000)
  await b.uncheck('#pomo-chime')
  await b.fill('#pomo-start input[type=number] >> nth=1', '1')
  await b.click('[data-phase="1"]')
  await state(b, 'Đang nghỉ')
  assert.ok(await seconds(b) <= 60)
  await b.click('.brand')
  await b.evaluate(() => { window.skew += 60000 })
  await b.waitForSelector('#pomo-live[aria-live=polite]:has-text("Hết giờ nghỉ")')
  await b.click('nav a[href="#/room"]')
  assert.equal(await seconds(b), 0)
  assert.equal(await b.isChecked('#pomo-chime'), false)
  await b.check('#pomo-chime')

  // Máy chủ 0.3.0 có thể bật đồng hồ trước khi khách vào hoặc khi đã kết nối.
  const start = async rest => {
    const data = { action: 'start', minutes: 1, rest }
    assert.ok((await a.request.post(host + '/api/pomo', { data })).ok())
  }
  await start(false)
  await b.click('[data-a=scan]')
  await b.click('[data-join]')
  await c.click('[data-a=ble]')
  const pages = [a, b, c]
  for (const p of pages) {
    await p.waitForSelector('#room.ok')
    await p.waitForSelector('#pomodoro', { state: 'hidden' })
    assert.equal(await p.locator('#pomo-live').textContent(), '')
  }
  await start(true)
  await a.waitForTimeout(1200)
  for (const p of pages) await p.evaluate(() => { window.skew += 61000 })
  await a.waitForTimeout(1200)
  for (const p of pages) {
    assert.equal(await p.isVisible('#pomodoro'), false)
    assert.equal(await p.locator('#pomo-live').textContent(), '')
    assert.equal(await p.evaluate(() => window.rings), 0)
  }
  assert.deepEqual(errors, [])
  console.log('OK Pomodoro riêng, đồng hồ phòng từ máy cũ không hiện và không kêu')
} finally { await browser.close() }

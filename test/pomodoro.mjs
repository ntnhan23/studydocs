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
    const now = Date.now
    window.skew = delta
    Date.now = () => now() + window.skew
  }, offset)
  await p.goto(url)
  await p.fill('#name', name)
  await p.keyboard.press('Enter')
  await p.click('nav a[href="#/room"]')
  await p.waitForSelector('#pomodoro')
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

  await a.click('[data-phase="0"]')
  await state(a, 'Đang học')
  assert.ok(Math.abs(await seconds(a) - 1500) <= 1)
  await a.waitForTimeout(2400)
  await b.click('[data-a=scan]')
  await b.click('[data-join]')
  await c.click('[data-a=ble]')
  const clients = [b, c]
  for (const p of clients) {
    await state(p, 'Đang học')
    assert.equal(await p.isVisible('#pomo-controls'), false)
    assert.equal(await p.isVisible('#pomo-start'), false)
    assert.ok(Math.abs(await seconds(p) - await seconds(a)) <= 1)
  }
  const denied = await b.request.post(guest + '/api/pomo', { data: { action: 'stop' } })
  assert.equal(denied.status(), 409)
  await a.click('#pomo-toggle')
  const pages = [a, b, c]
  await Promise.all(pages.map(p => state(p, 'Tạm dừng học')))
  const paused = await seconds(a)
  await a.waitForTimeout(1200)
  for (const p of pages) assert.equal(await seconds(p), paused)
  await a.click('#pomo-toggle')
  await Promise.all(pages.map(p => state(p, 'Đang học')))
  await a.waitForTimeout(1300)
  for (const p of pages) assert.ok(await seconds(p) < paused)
  await a.click('#pomo-stop')
  await Promise.all(pages.map(p => p.waitForSelector('#pomodoro [role=timer]:has-text("00:00")')))
  await a.click('[data-phase="1"]')
  await Promise.all(pages.map(p => state(p, 'Đang nghỉ')))
  for (const p of pages) assert.ok(Math.abs(await seconds(p) - 300) <= 2)
  assert.deepEqual(errors, [])
  console.log('OK Pomodoro riêng và chung, khách vào muộn, lệch giờ, tạm dừng, tiếp tục, dừng')
} finally { await browser.close() }

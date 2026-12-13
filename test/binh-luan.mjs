// Hai app nối qua bus như test/pdf-hai.mjs
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core')
const [A, B] = process.argv.slice(2)
const browser = await chromium.launch({ channel: 'chrome' })
const errors = []
async function open (url, name, width) {
  const page = await browser.newPage({ locale: 'vi', viewport: { width, height: 900 } })
  page.setDefaultTimeout(45000)
  page.on('pageerror', err => errors.push(err.stack))
  await page.goto(url)
  await page.fill('#name', name)
  await page.keyboard.press('Enter')
  await page.click('nav a[href="#/all"]')
  return page
}
try {
  const a = await open(A, 'An', 1520)
  const b = await open(B, 'Bình', 1100)
  const title = 'Trao đổi ' + Date.now()
  await a.click('#new')
  await a.waitForSelector('#status.ok', { state: 'attached' })
  await a.fill('#title', title)
  await a.keyboard.press('Enter')
  await a.keyboard.type('Mot doan chu')
  await b.click(`.doc a:has-text("${title}")`)
  await b.waitForSelector('.prose:has-text("Mot doan chu")')
  await a.waitForSelector('#people [title*="Bình"]', { state: 'attached' })
  await a.keyboard.press('Home')
  await a.keyboard.press('Shift+End')
  await a.keyboard.press('Control+Alt+m')
  await a.fill('#comments textarea', 'Xem lại @Bình!')
  await a.click('#comments form .primary')
  await b.waitForSelector('[data-cmd=comment].unread')
  await b.waitForSelector('#mentions.unread')
  assert.equal(await b.innerText('.note-mark'), 'Mot doan chu')
  await b.click('[data-cmd=comment]')
  assert.equal(await b.locator('.aside').evaluate(el => getComputedStyle(el).position), 'fixed')
  await b.click('#mine')
  await b.waitForSelector('#threads p:has-text("Xem lại @Bình!")')
  assert.equal(await b.locator('[data-cmd=comment].unread').count(), 0)
  assert.equal(await b.locator('#mentions.unread').count(), 0)
  await b.click('#threads .reply')
  await b.fill('#comments textarea', 'Đã kiểm tra @An')
  await b.click('#comments form .primary')
  await a.waitForSelector('#threads article p:has-text("Đã kiểm tra @An")')
  await a.waitForSelector('[data-cmd=comment].unread')
  await a.click('#threads .resolve')
  await b.waitForSelector('.note-mark', { state: 'detached' })
  await b.reload()
  await b.waitForSelector('.prose:has-text("Mot doan chu")')
  await b.click('[data-cmd=comment]')
  await b.click('#finished')
  await b.waitForSelector('#threads p:has-text("Đã kiểm tra @An")')
  console.log('OK Bình luận, nhắc tên, trả lời, đánh dấu xong và tải lại')

  const text = 'Tin từ máy cũ ' + Date.now()
  const requests = []
  for (const p of [a, b]) p.on('request', r => { if (r.url().endsWith('/api/chat')) requests.push(r.url()) })
  for (const p of [a, b]) {
    await p.click('nav a[href="#/room"]')
    await p.waitForSelector('#room')
  }
  assert.ok((await a.request.post(new URL('/api/chat', A).href, { data: { name: 'An', text } })).ok())
  const until = Date.now() + 30000
  while (!(await (await b.request.get(new URL('/api/chat', B).href)).json()).some(m => m.text === text)) {
    assert.ok(Date.now() < until, 'Máy khách chưa nhận tin từ chủ phòng')
    await b.waitForTimeout(200)
  }
  assert.deepEqual(requests, [])
  for (const p of [a, b]) {
    assert.equal(await p.locator('[href="#/room/chat"], #chat, #chat-log').count(), 0)
    assert.ok(!(await p.innerText('body')).includes(text))
    assert.ok(!(await p.innerText('body')).includes('Trò chuyện'))
    await p.keyboard.press('Control+k')
    await p.waitForSelector('.finder')
    assert.doesNotMatch(await p.innerText('.finder'), /Trò chuyện|Pomodoro cả phòng/i)
    await p.keyboard.press('Escape')
  }
  assert.deepEqual(errors, [])
  console.log('OK Ẩn trò chuyện khi máy cũ gửi tin')
} finally { await browser.close() }

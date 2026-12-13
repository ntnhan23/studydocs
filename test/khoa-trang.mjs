// Hai app đã nối qua bus giả lập. A giữ phòng, B là khách.
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core')
const [A, B] = process.argv.slice(2)
const browser = await chromium.launch({ channel: 'chrome' })
const errors = []
async function open (url, name) {
  const p = await browser.newPage({ locale: 'vi' })
  p.on('pageerror', e => errors.push(e.stack))
  await p.goto(url)
  await p.fill('#name', name)
  await p.keyboard.press('Enter')
  await p.click('nav a[href="#/all"]')
  return p
}
async function type (p, text) {
  await p.click('.prose')
  await p.keyboard.press('Control+End')
  await p.keyboard.type(text)
}
const contains = (p, s) => p.waitForFunction(s => window.editor?.getText().includes(s), s)
try {
  const a = await open(A, 'An')
  const b = await open(B, 'Bình')
  const title = 'Trang khoá ' + Date.now()
  await a.click('#new')
  await a.waitForSelector('#status.ok', { state: 'attached' })
  await a.fill('#title', title)
  await a.keyboard.press('Enter')
  await a.keyboard.type('abc')
  await b.click(`.doc a:has-text("${title}")`)
  await contains(b, 'abc')
  assert.equal(await b.isVisible('#page-lock'), false)
  await a.click('#page-lock:has-text("Khoá: chỉ xem")')
  await b.waitForSelector('#lock-note:has-text("Chủ phòng đang khoá trang này")')
  assert.equal(await b.getAttribute('.prose', 'contenteditable'), 'false')
  assert.equal(await b.isEditable('#title'), false)
  assert.equal(await b.isVisible('#toolbar'), false)
  await type(b, 'xyz')
  await b.evaluate(() => window.editor.commands.insertContent('xyz'))
  assert.equal(await b.evaluate(() => window.editor.getText()), 'abc')
  await type(a, 'def')
  await contains(b, 'abcdef')
  await b.reload()
  await b.waitForSelector('#lock-note')
  await contains(b, 'abcdef')
  assert.equal(await b.getAttribute('.prose', 'contenteditable'), 'false')
  await a.click('#page-lock:has-text("Mở khoá")')
  await b.waitForSelector('#toolbar')
  await type(b, 'ghi')
  await contains(a, 'abcdefghi')
  assert.equal(await a.evaluate(() => window.editor.getText()), 'abcdefghi')

  // Người tạo là khách, vẫn có nút sau khi mở lại.
  await b.click('nav a[href="#/all"]')
  await b.click('#new')
  await b.waitForSelector('#status.ok', { state: 'attached' })
  await b.fill('#title', title + ' B')
  await b.waitForSelector('#page-lock')
  await b.reload()
  await b.click('#page-lock')
  await a.click('nav a[href="#/all"]')
  await a.click(`.doc a:has-text("${title} B")`)
  await a.waitForSelector('#lock-note:has-text("Người tạo")')
  await a.click('#page-lock:has-text("Mở khoá")')
  await b.waitForSelector('#page-lock:has-text("Khoá: chỉ xem")')
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}

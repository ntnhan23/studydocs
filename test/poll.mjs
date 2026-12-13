// Hai máy đã nối qua bus giả lập, dùng cùng cặp URL với pdf-hai.mjs.
import { createRequire } from 'node:module'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core')
const [A, B] = process.argv.slice(2)
const browser = await chromium.launch({ channel: 'chrome' }); const errors = []
async function open (url, name) {
  const p = await browser.newPage({ locale: 'vi', acceptDownloads: true })
  p.on('pageerror', e => errors.push(e.stack))
  await p.goto(url); await p.fill('#name', name); await p.keyboard.press('Enter')
  await p.click('nav a[href="#/all"]')
  return p
}
async function fillPoll (p, question, anonymous) {
  const form = p.locator('.poll-form[open]')
  await form.locator('[name=question]').fill(question)
  await form.locator('[name=choice]').nth(0).fill('Sáng')
  await form.locator('[name=choice]').nth(1).fill('Chiều')
  if (anonymous) {
    await form.locator('[name=anonymous]').check()
    for (let i = 2; i < 6; i++) {
      await form.locator('.link').click()
      await form.locator('[name=choice]').nth(i).fill('Ca ' + (i + 1))
    }
    assert.ok(await form.locator('.link').isHidden())
  }
  await form.locator('.primary').click()
}
try {
  const a = await open(A, 'An'); const b = await open(B, 'Bình')
  const title = 'Lịch học ' + Date.now()
  await a.click('#new'); await a.waitForSelector('#status.ok', { state: 'attached' }); await a.fill('#title', title); await a.keyboard.press('Enter')
  await a.keyboard.type('/binh chon')
  await a.waitForSelector('.suggest [aria-selected=true]:has-text("Bình chọn")')
  await a.keyboard.press('Enter'); await fillPoll(a, 'Học lúc nào?', false)
  await a.waitForSelector('.poll-choice')
  await b.click(`.doc a:has-text("${title}")`); await b.waitForSelector('.poll-choice')
  assert.equal(await b.locator('.poll-footer button').count(), 0)
  const vote = (p, i) => p.locator('.poll-choice').nth(i).click()
  const check = async (counts, names) => {
    for (const p of [a, b]) {
      await p.waitForFunction(expected => Array.from(document.querySelectorAll('.poll-choice b'), el => el.textContent).join('/') === expected, counts)
      assert.deepEqual(await p.locator('.poll-choice small').allTextContents(), names)
    }
  }
  await Promise.all([vote(a, 0), vote(b, 1)])
  await check('1 phiếu/1 phiếu', ['An', 'Bình'])
  await vote(b, 0); await check('2 phiếu/0 phiếu', ['An, Bình', ''])
  await a.reload(); await a.waitForSelector('.poll-choice[aria-pressed=true]')
  await a.click('.poll-footer button'); await b.waitForSelector('.poll-choice:disabled')
  await check('2 phiếu/0 phiếu', ['An, Bình', ''])
  await b.emulateMedia({ media: 'print' })
  assert.match(await b.innerText('.poll'), /Học lúc nào\?[^]*2 phiếu[^]*An, Bình/)
  await b.emulateMedia({ media: 'screen' })
  await a.click('[data-menu=file]')
  const [file] = await Promise.all([a.waitForEvent('download'), a.click('.dd-item:has-text("Markdown")')])
  const md = await readFile(await file.path(), 'utf8')
  assert.match(md, /Học lúc nào\?[^]*Sáng — 2 phiếu — An — Bình[^]*Chiều — 0 phiếu/)
  await a.focus('.prose'); await a.keyboard.press('Control+End')
  await a.click('[data-cmd=insert]'); await a.click('#dropdown button:has-text("Bình chọn")')
  await fillPoll(a, 'Chọn ca', true)
  const anon = b.locator('.poll').filter({ hasText: 'Chọn ca' })
  await anon.locator('.poll-choice').nth(5).click()
  await a.waitForSelector('.poll:has-text("Chọn ca") .poll-choice:has-text("1 phiếu")')
  assert.equal(await anon.locator('small').allTextContents().then(names => names.join('')), '')
  assert.deepEqual(errors, [])
  console.log('OK bình chọn hai máy, đổi ý, mở lại, đóng, in, Markdown và ẩn danh')
} finally { await browser.close() }

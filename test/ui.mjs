// Test giao diện bằng Chrome ẩn. node test/ui.mjs <urlA> <urlB> [thư mục ảnh chụp]
// Cần PLAYWRIGHT_CORE = đường dẫn tới gói playwright-core.
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
import fs from 'node:fs'
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core')
const [A, B, shots] = process.argv.slice(2)
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const errors = []
const open = async (url, name) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } })
  const p = await ctx.newPage()
  p.on('pageerror', (e) => errors.push(name + ': ' + e.message))
  p.on('console', (m) => { if (m.type() === 'error') errors.push(name + ': ' + m.text()) })
  await p.goto(url); await p.waitForSelector('#name')
  return p
}
const shot = async (p, n) => { if (shots) { fs.mkdirSync(shots, { recursive: true }); await p.screenshot({ path: `${shots}/${n}.png` }) } }
const ok = (t) => console.log('OK  ', t)
const until = async (p, fn, arg, what) => { await p.waitForFunction(fn, arg, { timeout: 120000 }).catch(() => { throw new Error('Hết giờ chờ: ' + what) }); ok(what) }

const a = await open(A, 'A'); await shot(a, '1-trang-dau')
await a.click('#new'); assert.equal(await a.evaluate(() => location.hash), ''); ok('chưa có tên thì chưa cho tạo tài liệu')
await a.fill('#name', 'Nguyễn An'); await a.click('#new'); await a.waitForSelector('.prose')
await until(a, () => document.querySelector('#status').classList.contains('ok'), null, 'A mở tài liệu và đồng bộ')
await a.fill('#title', 'Ôn tập chương 3'); await a.keyboard.press('Enter')
await a.keyboard.type('Đường Bluetooth chậm'); await a.keyboard.press('Enter')
const hash = await a.evaluate(() => location.hash)

const b = await open(B, 'B'); await b.fill('#name', 'Trần Bình')
if (await b.$('[data-a=ble]')) { await b.click('[data-a=ble]'); await b.waitForSelector('[data-a=leave]'); ok('B vào phòng bằng file HTML mở thẳng') }
await b.evaluate((h) => { location.hash = h }, hash); await b.waitForSelector('.prose')
await until(b, () => document.querySelector('.prose').textContent.includes('Đường Bluetooth chậm') && document.querySelector('#title').value === 'Ôn tập chương 3', null, 'B thấy chữ và tên tài liệu của A')
await b.click('.prose'); await b.keyboard.press('Control+End'); await b.keyboard.type('Bình gõ ở đây')
await until(a, () => document.querySelector('.prose').textContent.includes('Bình gõ ở đây'), null, 'A thấy chữ của B')
await until(a, () => document.querySelectorAll('#people .avatar').length === 2 && document.querySelector('.collaboration-carets__label')?.textContent === 'Trần Bình', null, 'A thấy con trỏ và tên của B')

// bật/tắt con trỏ: từng người, rồi tất cả
const seen = () => a.evaluate(() => getComputedStyle(document.querySelector('.collaboration-carets__caret')).display !== 'none')
assert.equal(await seen(), true)
await a.click('#carets'); await a.click('.switch:has-text("Trần Bình")'); assert.equal(await seen(), false); await shot(a, '1b-con-tro')
await b.keyboard.type('!'); await until(a, () => document.querySelector('.prose').textContent.includes('ở đây!'), null, 'ẩn con trỏ của B vẫn thấy chữ của B'); assert.equal(await seen(), false)
await a.click('.switch:has-text("Trần Bình")'); assert.equal(await seen(), true)
await a.click('.switch:has-text("Hiện con trỏ")'); assert.equal(await seen(), false); assert.equal(await a.isDisabled('[data-k="0"]'), true)
assert.equal(await a.evaluate(() => JSON.parse(localStorage['studydocs-carets']).on), false)
await a.click('.switch:has-text("Hiện con trỏ")'); assert.equal(await seen(), true); await a.keyboard.press('Escape'); ok('bật/tắt con trỏ từng người và tất cả')

// ảnh to (nhiễu màu, khó nén) -> phải nhỏ hơn ngân sách rồi sang được B
const paste = (p, kind) => p.evaluate(async (kind) => {
  const dt = new DataTransfer()
  const c = document.createElement('canvas'); c.width = 2400; c.height = 1600
  const x = c.getContext('2d'); const d = x.createImageData(2400, 1600)
  for (let i = 0; i < d.data.length; i += 4) { const n = Math.random() * 60; d.data[i] = (i / 4 % 2400) / 12 + n; d.data[i + 1] = 120 + n; d.data[i + 2] = i / d.data.length * 190 + n; d.data[i + 3] = 255 }
  x.putImageData(d, 0, 0)
  dt.items.add(new File([await new Promise((r) => c.toBlob(r, 'image/png'))], 'a.png', { type: 'image/png' }))
  if (kind === 'excel') dt.setData('text/html', '<table><tr><td>ô Excel</td></tr></table><img src="http://example.com/x.png">')
  document.querySelector('.prose').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
}, kind)
await a.click('.prose'); await a.keyboard.press('Control+End'); await a.keyboard.press('Enter'); await paste(a, 'image')
await a.waitForSelector('.prose img[src]', { timeout: 30000 })
const size = await a.evaluate(() => document.querySelector('.prose img[src]').src.length)
console.log('     ảnh sau nén:', Math.round(size / 1024), 'KB'); assert.ok(size < 250 * 1024)
await until(b, (n) => document.querySelector('.prose img[src]')?.src.length === n, size, 'ảnh sang B nguyên vẹn')
await b.keyboard.press('Control+End'); await b.keyboard.press('Enter'); await paste(b, 'excel')
await until(a, () => document.querySelector('.prose table')?.textContent.includes('ô Excel') && document.querySelectorAll('.prose img[src]').length === 1, null, 'dán từ Excel ra bảng, không ra ảnh, bỏ ảnh ngoài mạng')

// thanh công cụ
await a.waitForTimeout(200); await a.keyboard.press('Control+Home'); await a.waitForTimeout(200); await a.selectOption('#block', 'h1')
await until(b, () => document.querySelector('.prose h1') && !document.querySelector('#outline').hidden, null, 'tiêu đề và mục lục sang B')
await a.click('[data-cmd=more]'); await shot(a, '2-menu')
await a.click('text=Đổi phông chữ'); await a.click('.dd-item:has-text("Georgia")'); ok('menu phông chữ lồng nhau mở được')
await a.keyboard.press('Control+k'); await a.waitForSelector('dialog[open]'); await shot(a, '3-hop-thoai'); await a.keyboard.press('Escape')
await shot(a, '4-soan-thao'); await shot(b, '5-may-b')

// về danh sách rồi mở lại
await a.click('.doc-head a'); await a.waitForSelector('.doc a:has-text("Ôn tập chương 3")'); await shot(a, '6-danh-sach')
await b.click('.doc-head a'); await b.waitForSelector('.docs')
await a.click('.doc a:has-text("Ôn tập chương 3")')
await until(a, () => document.querySelector('.prose img[src]') && document.querySelector('.prose').textContent.includes('Bình gõ ở đây'), null, 'mở lại vẫn đủ chữ và ảnh')
await a.setViewportSize({ width: 390, height: 780 }); await shot(a, '7-hep')
assert.equal(await a.evaluate(() => document.documentElement.scrollWidth > innerWidth), false); ok('màn hình hẹp không tràn ngang')
// sáng/tối và ngôn ngữ, nhớ qua lần tải lại
await a.setViewportSize({ width: 1280, height: 860 }); const bg = () => a.evaluate(() => getComputedStyle(document.querySelector('.page')).backgroundColor)
const light = await bg(); await a.click('#theme'); assert.notEqual(await bg(), light); for (const f of [() => a.click('.prose h1'), () => a.keyboard.press('Home'), () => a.keyboard.press('Shift+End')]) { await f(); await a.waitForTimeout(400) }
await a.click('[data-cmd=color]'); await a.click('.sw[data-c="#000000"]')
const lum = (c) => { const [r, g, b] = c.match(/\d+/g).map(Number); return (r * 3 + g * 6 + b) / 10 }
assert.ok(lum(await a.evaluate(() => getComputedStyle(document.querySelector('.prose h1 span')).color)) > 150); ok('chữ tô đen vẫn đọc được trên nền tối')
await shot(a, '8-toi')
await a.click('.doc-head a'); await a.click('#lang'); await a.waitForSelector('text=New document'); await shot(a, '9-en-toi')
await a.reload(); await a.waitForSelector('text=New document'); assert.equal(await a.evaluate(() => document.documentElement.dataset.theme + document.documentElement.lang), 'darken'); ok('nhớ ngôn ngữ và nền tối sau khi tải lại')
await a.click('.doc a'); await a.waitForSelector('.prose'); await a.click('[data-cmd=more]'); await shot(a, '10-en-menu')
assert.equal(await a.evaluate(() => /[À-ỹđĐ]/.test([...document.querySelectorAll('.toolbar, .dropdown, .doc-head .icon-btn, .status, .count')].map((e) => e.textContent + e.title + [...e.querySelectorAll('[title]')].map((x) => x.title)).join(''))), false); ok('bản tiếng Anh không sót tiếng Việt')
console.log(errors.length ? 'LỖI CONSOLE:\n' + [...new Set(errors)].join('\n') : 'Không có lỗi console')
await browser.close(); process.exit(errors.length ? 1 : 0)

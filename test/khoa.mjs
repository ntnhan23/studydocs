// Mật khẩu phòng qua giao diện thật: A = chủ phòng, B = app khách, C = file HTML mở thẳng. Bus giả lập, không phải Bluetooth thật.
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core')
const [A, B, C, shots] = process.argv.slice(2)
const br = await chromium.launch({ channel: 'chrome' }); const errors = []
const ok = (s) => console.log('OK ', s)
const open = async (url, name) => {
  const p = await (await br.newContext({ viewport: { width: 1180, height: 760 } })).newPage(); p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(url); await p.fill('#name', name); await p.keyboard.press('Enter'); await p.click('nav a[href="#/room"]'); return p
}
const text = (p, re, what) => p.waitForFunction((r) => new RegExp(r).test(document.querySelector('#room').textContent), re, { timeout: 30000 }).then(() => ok(what), async () => { throw new Error(what + ' | ' + await p.textContent('#room')) })
const unlock = async (p, pw) => { await p.fill('#unlock input', pw); await p.keyboard.press('Enter') }
const a = await open(A, 'An'); const b = await open(B, 'Bình'); const c = await open(C, 'Chi')
await a.click('[data-a=host]'); await a.waitForSelector('dialog input[name=password]'); if (shots) await a.screenshot({ path: shots + '/khoa-1.png' })
await a.fill('dialog input[name=password]', 'lớp 12 chuyên Lý'); await a.keyboard.press('Enter'); await text(a, 'chờ máy khác', 'chủ tạo phòng có mật khẩu'); assert.ok(await a.isVisible('#room-lock'))
await a.evaluate(() => { location.hash = '#/' }); await a.click('#new'); await a.waitForSelector('.prose'); await a.fill('#title', 'Trang riêng'); await a.keyboard.press('Enter'); await a.keyboard.type('bí mật nhóm')
await b.click('[data-a=scan]'); await b.click('[data-join]'); await c.click('[data-a=ble]')
for (const p of [b, c]) { await text(p, 'có khoá', 'khách được hỏi mật khẩu'); await unlock(p, 'đoán bừa'); await text(p, 'Sai mật khẩu', 'sai mật khẩu thì không vào được') }
if (shots) await b.screenshot({ path: shots + '/khoa-2.png' })
await b.evaluate(() => { location.hash = '#/all' }); await b.waitForTimeout(1500); assert.ok(!(await b.textContent('#list')).includes('Trang riêng')); await b.click('nav a[href="#/room"]'); ok('chưa vào thì không thấy tài liệu')
for (const p of [b, c]) { await p.waitForTimeout(1100); await unlock(p, 'lớp 12 chuyên Lý'.normalize('NFD')); await text(p, 'Đã vào phòng', 'đúng mật khẩu thì vào'); assert.ok(await p.isVisible('#room-lock')) }
for (const p of [b, c]) { await p.evaluate(() => { location.hash = '#/all' }); await p.click('.doc a:has-text("Trang riêng")'); await p.waitForFunction(() => document.querySelector('.prose')?.textContent.includes('bí mật nhóm'), null, { timeout: 30000 }) } ok('đọc được trang qua đường mã hoá')
await c.click('.prose'); await c.keyboard.press('Control+End'); await c.keyboard.type(' và Chi'); await b.waitForFunction(() => document.querySelector('.prose').textContent.includes('và Chi'), null, { timeout: 30000 }); ok('C gõ, B thấy')
await b.evaluate(() => { location.hash = '#/room' })
await b.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => { window.copiedLog = text } } }))
await b.click('[data-a=copy-log]')
await b.waitForFunction(() => !!window.copiedLog)
const report = await b.evaluate(() => window.copiedLog)
assert.match(report, /StudyDocs \d+.*\nrole=client id=[0-9a-f]+ via=host [0-9a-f]+\nBLE=1/)
assert.doesNotMatch(report.normalize('NFC'), /Trang riêng|bí mật nhóm|lớp 12 chuyên Lý|đoán bừa|[0-9a-f]{32,}/i)
ok('nhật ký có đường nối, không có tài liệu, mật khẩu, muối hoặc khoá')
assert.deepEqual(errors, []); await br.close()

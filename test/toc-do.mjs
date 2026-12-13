// Nút "Đo tốc độ" qua giao diện thật: A = chủ phòng, B và C = khách, sóng giả lập có băng thông (KHÔNG phải Bluetooth thật).
// node test/toc-do.mjs http://A http://B http://C BYTE_MỖI_GIÂY [thư mục ảnh]
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core')
const [A, B, C, rate, shots] = process.argv.slice(2)
const status = async (url) => (await (await fetch(new URL('/api/info', url))).json()).status
for (const url of [A, B, C]) {
  const s = await status(url)
  assert.equal(s.role, url === A ? 'host' : 'none', `${url} đang ở vai ${s.role}. Kiểm tra cổng bị chiếm trước khi khởi động ba máy thử.`)
}
const br = await chromium.launch({ channel: 'chrome' }); const errors = []
const ok = (s) => console.log('OK ', s)
const open = async (url, name) => { const p = await (await br.newContext({ viewport: { width: 1180, height: 820 }, locale: 'vi' })).newPage(); p.setDefaultTimeout(20000); p.on('pageerror', (e) => errors.push(e.message)); await p.goto(url); await p.fill('#name', name); await p.keyboard.press('Enter'); await p.click('nav a[href="#/room"]'); return p }
const a = await open(A, 'An'); const b = await open(B, 'Bình'); const c = await open(C, 'Chi')
assert.ok(!await a.isVisible('#speed') && !await b.isVisible('#speed')); ok('chưa vào phòng thì không có nút đo')
for (const p of [b, c]) { await p.click('[data-a=scan]'); await p.click('[data-join]'); await p.waitForSelector('[data-a=measure]') }
// mở cùng một trang để thử gõ trong lúc đo
await b.evaluate(() => { location.hash = '#/d/trang-do' }); await b.waitForSelector('.prose'); await a.evaluate(() => { location.hash = '#/d/trang-do' }); await a.waitForSelector('.prose')
await b.click('.prose'); await b.keyboard.type('mot '); await a.waitForFunction(() => document.querySelector('.prose').textContent.includes('mot')); await b.evaluate(() => { location.hash = '#/room' })
// huỷ
await b.click('[data-a=measure]'); await b.waitForSelector('#speed progress'); await b.waitForFunction(() => document.querySelector('#speed progress').value >= 10); if (shots) await b.screenshot({ path: shots + '/toc-do-1.png' })
await b.click('[data-a=measure-stop]'); await b.waitForSelector('[data-a=measure]'); assert.equal((await status(B)).speed, null); ok('huỷ được')
// bấm lại ngay: chủ phòng bắt nghỉ
await b.waitForTimeout(500); await b.click('[data-a=measure]'); await b.waitForFunction(() => /Vừa đo xong/.test(document.querySelector('#speed').textContent)); ok('đo liên tục thì phải nghỉ'); await b.waitForTimeout(8500)
// đo trọn, hai máy khác tranh nhau, vẫn gõ được
await b.click('[data-a=measure]'); await b.waitForSelector('#speed progress'); await b.waitForFunction(() => document.querySelector('#speed progress').value >= 8)
await c.click('[data-a=measure]'); await c.waitForFunction(() => /Máy khác đang đo/.test(document.querySelector('#speed').textContent)); ok('máy thứ hai phải chờ')
assert.equal((await status(B)).tx, null)
const t0 = Date.now(); await b.evaluate(() => { location.hash = '#/d/trang-do' }); await b.waitForSelector('.prose'); await b.click('.prose'); await b.keyboard.press('Control+End'); const t1 = Date.now(); await b.keyboard.type('hai'); await a.waitForFunction(() => document.querySelector('.prose').textContent.includes('hai'))
assert.equal((await status(B)).measure?.state, 'run', 'phải còn đang đo lúc chữ tới nơi'); ok(`đang đo mà gõ, chữ tới sau ${Date.now() - t1} ms`)
await b.evaluate(() => { location.hash = '#/room' }); await b.waitForSelector('#speed dl', { timeout: 60000 })
const s = await status(B); console.log('   số đo', JSON.stringify(s.speed), 'mẩu', s.chunk, 'băng thông giả lập', rate)
const { median, p90 } = s.speed.typing
assert.ok(median > 0 && p90 >= median)
const rtt = Number(process.env.BUS_RTT)
if (rtt) assert.ok(median >= rtt - 2 && median <= rtt + 50, `trung vị ${median} ms, bus ${rtt} ms`)
const ms = x => x.toLocaleString('vi', { maximumFractionDigits: x < 10 ? 1 : 0 })
assert.equal(await b.textContent('#typing-delay'), `Độ trễ khi gõ (khứ hồi) — trung vị ${ms(median)} ms, p90 ${ms(p90)} ms`)
assert.match(await b.textContent('#radio-info'), /Nhịp sóng không rõ.*PHY không rõ.*MTU \d+.*tăng tốc không rõ/)
if (rtt) assert.equal(s.radio.mtu, 527)
ok('thẻ hiện độ trễ khi gõ và thông số sóng')
for (const k of ['up', 'down']) assert.ok(s.speed[k] > rate * 0.6 && s.speed[k] < rate * 1.15, k); ok('số đo khớp băng thông')
const text = await b.textContent('#speed'); assert.match(text, /KB\/giây.*Độ trễ.*Cỡ mẩu.*ảnh 150 KB mất khoảng [\d,]+ giây/s); if (shots) await b.screenshot({ path: shots + '/toc-do-2.png' })
const h = await status(A); assert.equal(h.speed.up, s.speed.down); await a.evaluate(() => { location.hash = '#/room' }); await a.waitForSelector('#speed dl'); assert.ok(!await a.isVisible('[data-a=measure]')); ok('chủ phòng thấy số đo gần nhất')
await b.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => { window.copiedLog = text } } }))
await b.click('[data-a=copy-log]')
await b.waitForFunction(() => !!window.copiedLog)
const report = await b.evaluate(() => window.copiedLog)
assert.ok(report.includes(`up ${s.speed.up} B/s, down ${s.speed.down} B/s, ping ${s.speed.ping} ms`))
assert.ok(report.includes(`typing median ${median} ms, p90 ${p90} ms`) && report.includes(`"mtu":${s.radio.mtu}`))
ok('nhật ký có số đo gần nhất')
assert.deepEqual(errors, []); await br.close()

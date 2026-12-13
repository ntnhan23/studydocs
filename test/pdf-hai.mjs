// node test/pdf-hai.mjs URL_A URL_B — A làm chủ, B đã vào phòng qua bus giả lập.
import { createRequire } from 'node:module'
import { createHash, randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { rawPdf } from './pdf-mau.mjs'
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core')
const [A, B] = process.argv.slice(2)
// Ảnh RGB khó nén để có thời gian gõ giữa lúc truyền.
const buffer = rawPdf([
  '<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Count 1/Kids[3 0 R]>>',
  '<</Type/Page/Parent 2 0 R/MediaBox[0 0 360 400]/Contents 4 0 R/Resources<</XObject<</I 5 0 R>>/Font<</F 6 0 R>>>>>>',
  ['', 'BT /F 24 Tf 20 360 Td (Quang hoc) Tj ET q 320 0 0 320 20 20 cm /I Do Q'],
  ['/Type/XObject/Subtype/Image/Width 320/Height 320/ColorSpace/DeviceRGB/BitsPerComponent 8', randomBytes(320 * 320 * 3)],
  '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>'
])
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const hash = sha(buffer); const card = `.file-block[data-file="${hash}"]`
const br = await chromium.launch({ channel: 'chrome' }); const errors = []
async function open (url, name) {
  const p = await br.newPage({ acceptDownloads: true, locale: 'vi' })
  p.setDefaultTimeout(60000); p.on('pageerror', (e) => errors.push(e.stack))
  await p.goto(url); await p.fill('#name', name); await p.keyboard.press('Enter')
  await p.click('nav a[href="#/all"]')
  return p
}
try {
  const a = await open(A, 'An'); const b = await open(B, 'Bình')
  const title = 'Quang học ' + hash.slice(0, 8)
  await a.click('#new'); await a.waitForSelector('#status.ok', { state: 'attached' }); await a.fill('#title', title); await a.keyboard.press('Enter')
  // Cho Playwright bật bắt hộp chọn tệp trước khi Enter mở nó ngay trong keydown.
  const [chooser] = await Promise.all([a.waitForEvent('filechooser'), (async () => {
    await a.keyboard.type('/tep pdf')
    await a.waitForSelector('.suggest .dd-item[aria-selected=true]:has-text("Tệp PDF")')
    await a.keyboard.press('Enter')
  })()])
  await chooser.setFiles({ name: 'Quang hoc.pdf', mimeType: 'application/pdf', buffer })
  await a.waitForSelector(card + '[data-state=ready]')
  await b.click(`.doc a:has-text("${title}")`); await b.waitForSelector(card + '[data-state=none]')
  assert.match(await b.innerText(card), /Quang hoc\.pdf/)
  console.log('OK B thấy thẻ PDF trước khi tải')
  const pdfHits = async (p, timeout) => {
    const res = await p.request.get(new URL('/api/search?q=quang', p.url()).href, { timeout })
    assert.ok(res.ok(), 'HTTP ' + res.status())
    const { docs } = await res.json()
    return docs.flatMap(d => d.hits || []).filter(h => h.page)
  }
  // waitForFunction có thể coi ngay Promise là đúng dù sau đó trả về false.
  // Chờ kết quả thật của từng lần tìm vì thẻ sẵn sàng trước khi trích chữ xong.
  const waitForHit = async (p, interval) => {
    const end = Date.now() + 60000
    while (Date.now() < end) {
      const hits = await pdfHits(p, Math.max(1, end - Date.now()))
      if (hits.some(h => h.file === hash && h.page === 1 && h.under === 'Quang hoc.pdf')) return
      await delay(interval)
    }
    assert.fail('Chưa tìm thấy trang 1 của ' + hash + ' tại ' + p.url())
  }
  await waitForHit(a, 300)
  assert.ok(!(await pdfHits(b, 60000)).some(h => h.file === hash || h.under === 'Quang hoc.pdf'), 'B chưa tải thì không nhận đoạn PDF từ A')

  await a.focus('.prose'); await a.keyboard.press('Control+End')
  await b.click(card + ' [data-act=get]')
  await b.waitForFunction((sel) => document.querySelector(sel + '[data-state=run] progress')?.value > 0, card)
  const text = 'Chu sang khi dang tai'
  await a.keyboard.type(text)
  // Đọc ngay trên máy B khi chữ hiện, dùng cùng kết nối trình duyệt với app.
  await b.waitForFunction((s) => {
    const copy = document.querySelector('.prose').cloneNode(true)
    for (const label of copy.querySelectorAll('.collaboration-carets__label')) label.remove()
    return copy.textContent.includes(s)
  }, text)
  const files = await b.evaluate(async () => {
    const r = await fetch('/api/info', { cache: 'no-store' })
    if (!r.ok) throw new Error('B không đọc được trạng thái tải PDF, HTTP ' + r.status)
    return (await r.json()).status.files
  })
  assert.ok(files.some((f) => f.hash === hash && f.have > 0 && f.have < f.size), 'Chữ phải tới B trước khi tải xong')
  console.log('OK Chữ từ A sang B khi PDF vẫn đang tải')

  await b.waitForSelector(card + '[data-state=ready]')
  await waitForHit(b, 500)
  await b.keyboard.press('Control+k')
  await b.fill('.finder input', 'quang')
  const hit = b.locator('#found .f-pdf [data-file="' + hash + '"]')
  assert.match(await hit.innerText(), /Quang hoc\.pdf, trang 1/)
  await hit.click()
  await b.waitForSelector('.pdf-sheet[data-page="1"] canvas')
  await b.waitForSelector('.pdf-sheet[data-page="1"] .textLayer span:has-text("Quang hoc")')
  console.log('OK B mở được trang đầu')
  const [download] = await Promise.all([b.waitForEvent('download'), b.click('.pdf-save')])
  assert.equal(sha(await readFile(await download.path())), hash)
  assert.deepEqual(errors, [])
  console.log('OK PDF lưu từ B có cùng SHA-256 với bản gốc')
} finally { await br.close() }

// Độ trễ gõ chữ qua bus giả lập. node test/do-tre.mjs URL_A URL_B (hai máy đã vào phòng)
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
const [A, B] = process.argv.slice(2)
assert.ok(A && B, 'Cách chạy: node test/do-tre.mjs URL_A URL_B')
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core')
const br = await chromium.launch({ channel: 'chrome' })
const ok = (s) => console.log('OK ', s)
const open = async (url, name) => {
  const p = await (await br.newContext({ viewport: { width: 1240, height: 820 } })).newPage()
  p.setDefaultTimeout(60000)
  await p.goto(url); await p.fill('#name', name); await p.keyboard.press('Enter'); await p.click('nav a[href="#/all"]')
  return p
}

// Mỗi máy chỉ theo dõi một lần. Ghi giờ ngay khi chữ hiện ra, không tính thời gian chờ đọc kết quả.
const watch = (p) => p.evaluate(() => {
  const prose = document.querySelector('.prose')
  window.arrivals = {}
  const observer = new MutationObserver(() => {
    const now = Date.now()
    for (const mark of prose.textContent.match(/#[abc]\d{2}#/g) || []) {
      if (arrivals[mark]) continue
      const img = prose.querySelector('img[data-file]')
      arrivals[mark] = { time: now, image: !!img?.src.startsWith('blob:'), busy: !!img?.classList.contains('img-small') }
    }
  })
  observer.observe(prose, { childList: true, characterData: true, subtree: true })
})
const measure = async (from, to, prefix, what) => {
  // Ảnh vừa dán có thể đang được chọn. Luôn gõ ở cuối đoạn chữ đầu tiên.
  await from.evaluate(() => {
    editor.commands.setTextSelection(1 + editor.state.doc.firstChild.content.size)
    editor.view.focus()
  })
  const times = []; let last; let during = 0
  for (let i = 1; i <= 30; i++) {
    const mark = '#' + prefix + String(i).padStart(2, '0') + '#'
    const start = await from.evaluate(() => Date.now())
    await from.keyboard.insertText(mark)
    const msg = 'Hết giờ chờ 60 giây: ' + what + ' ' + mark
    const hit = await to.waitForFunction((m) => window.arrivals[m], mark, { timeout: 60000 }).catch(() => { throw new Error(msg) })
    last = await hit.jsonValue(); await hit.dispose()
    if (last.busy) during++
    const ms = last.time - start
    assert.ok(ms <= 60000, msg); times.push(ms)
  }
  times.sort((x, y) => x - y)
  const n = times.length
  console.log(`${what} (${n} mốc): trung vị ${(times[n / 2 - 1] + times[n / 2]) / 2} ms, phân vị 90 ${times[Math.ceil(n * 0.9) - 1]} ms, lớn nhất ${times[n - 1]} ms`)
  return { last, during, max: times[n - 1] }
}

// Mỗi máy tạo URL blob riêng. Chờ ảnh thật hiện rồi kiểm tra tệp trong kho theo mã trên ảnh.
const picture = async (p) => {
  await p.waitForFunction(() => {
    const img = document.querySelector('.prose img[data-file]:not(.img-small)')
    return img?.src.startsWith('blob:') && img.complete && img.naturalWidth > 0
  }, null, { timeout: 120000 })
  const file = await p.locator('.prose img[data-file]').getAttribute('data-file')
  assert.match(file, /^[0-9a-f]{64}$/)
  const r = await p.request.get(new URL('/api/files/' + file, p.url()).href)
  assert.equal(r.status(), 200)
  const bytes = await r.body()
  assert.equal(createHash('sha256').update(bytes).digest('hex'), file)
  return { file, size: bytes.length }
}

// Nhiễu màu khó nén, khoảng 400 KB trước khi trình soạn thảo nén lại.
const paste = (p) => p.evaluate(async () => {
  const c = document.createElement('canvas'); c.width = 400; c.height = 300
  const x = c.getContext('2d'); const d = x.createImageData(c.width, c.height)
  for (let i = 0; i < d.data.length; i += 4) {
    for (let j = 0; j < 3; j++) d.data[i + j] = Math.floor(Math.random() * 256)
    d.data[i + 3] = 255
  }
  x.putImageData(d, 0, 0)
  const png = await new Promise((r) => c.toBlob(r, 'image/png'))
  const dt = new DataTransfer(); dt.items.add(new File([png], 'nhieu.png', { type: 'image/png' }))
  document.querySelector('.prose').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
  return png.size
})

try {
  const a = await open(A, 'An'); const b = await open(B, 'Bình')
  await a.click('#new'); await a.waitForSelector('.prose'); await a.waitForSelector('#status.ok', { state: 'attached' })
  const title = 'Đo độ trễ ' + Date.now()
  await a.fill('#title', title); await a.keyboard.press('Enter')
  await b.click(`.doc a:has-text("${title}")`); await b.waitForSelector('.prose'); await b.waitForSelector('#status.ok', { state: 'attached' })
  await watch(b); ok('hai máy cùng mở trang mới')
  await measure(a, b, 'a', 'A → B khi rảnh')

  await a.keyboard.press('Enter')
  const bytes = await paste(a)
  const pic = await picture(a)
  console.log('   PNG gốc:', Math.round(bytes / 1024), 'KB, sau nén:', Math.round(pic.size / 1024), 'KB')
  await b.waitForSelector('.prose img[data-file]')
  const { last, during, max } = await measure(a, b, 'b', 'A → B khi gửi ảnh')
  console.log('   Khi B nhận mốc cuối:', last.image ? 'đã nhận xong ảnh' : last.busy ? 'vẫn đang truyền ảnh' : 'chưa thấy ảnh, không có tín hiệu truyền')

  assert.deepEqual(await picture(b), pic)
  for (const p of [a, b]) await p.waitForFunction(() => document.querySelector('#transfer').hidden)
  await watch(a); await measure(b, a, 'c', 'B → A khi rảnh')
  const text = (p) => p.evaluate(() => editor.getText())
  assert.equal(await text(a), await text(b), 'Chữ cuối cùng ở hai máy khác nhau')
  ok('chữ cuối cùng ở hai máy giống nhau')
  assert.ok(during > 0, 'Không có mốc chữ nào đến khi còn tải ảnh')
  assert.ok(max < 1500, `Chữ chậm nhất khi gửi ảnh: ${max} ms, cần dưới 1500`)
} finally {
  await br.close()
}

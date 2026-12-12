// Độ trễ gõ chữ qua bus giả lập. node test/do-tre.mjs URL_A URL_B (hai máy đã vào phòng)
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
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
      arrivals[mark] = { time: now, image: !!prose.querySelector('img[src]'), busy: !document.querySelector('#transfer').hidden }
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
  const times = []; let last
  for (let i = 1; i <= 30; i++) {
    const mark = '#' + prefix + String(i).padStart(2, '0') + '#'
    const start = await from.evaluate(() => Date.now())
    await from.keyboard.insertText(mark)
    const msg = 'Hết giờ chờ 60 giây: ' + what + ' ' + mark
    const hit = await to.waitForFunction((m) => window.arrivals[m], mark, { timeout: 60000 }).catch(() => { throw new Error(msg) })
    last = await hit.jsonValue(); await hit.dispose()
    const ms = last.time - start
    assert.ok(ms <= 60000, msg); times.push(ms)
  }
  times.sort((x, y) => x - y)
  const n = times.length
  console.log(`${what} (${n} mốc): trung vị ${(times[n / 2 - 1] + times[n / 2]) / 2} ms, phân vị 90 ${times[Math.ceil(n * 0.9) - 1]} ms, lớn nhất ${times[n - 1]} ms`)
  return last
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
  await a.click('#new'); await a.waitForSelector('.prose'); await a.waitForSelector('#status.ok')
  const title = 'Đo độ trễ ' + Date.now()
  await a.fill('#title', title); await a.keyboard.press('Enter')
  await b.click(`.doc a:has-text("${title}")`); await b.waitForSelector('.prose'); await b.waitForSelector('#status.ok')
  await watch(b); ok('hai máy cùng mở trang mới')
  await measure(a, b, 'a', 'A → B khi rảnh')

  await a.keyboard.press('Enter')
  const bytes = await paste(a)
  await a.waitForSelector('.prose img[src]')
  const size = await a.evaluate(() => document.querySelector('.prose img[src]').src.length)
  console.log('   PNG gốc:', Math.round(bytes / 1024), 'KB, sau nén (kể cả mã hoá base64):', Math.round(size / 1024), 'KB')
  // Máy nhanh có thể nhận xong ảnh trước khi kịp thấy thanh tiến độ.
  await b.waitForFunction(() => !document.querySelector('#transfer').hidden || !!document.querySelector('.prose img[src]'))
  const last = await measure(a, b, 'b', 'A → B khi gửi ảnh')
  console.log('   Khi B nhận mốc cuối:', last.image ? 'đã nhận xong ảnh' : last.busy ? 'vẫn đang truyền ảnh' : 'chưa thấy ảnh, không có tín hiệu truyền')

  await b.waitForFunction((n) => document.querySelector('.prose img[src]')?.src.length === n, size, { timeout: 120000 })
  for (const p of [a, b]) await p.waitForFunction(() => document.querySelector('#transfer').hidden)
  await watch(a); await measure(b, a, 'c', 'B → A khi rảnh')
  const text = (p) => p.evaluate(() => editor.getText())
  assert.equal(await text(a), await text(b), 'Chữ cuối cùng ở hai máy khác nhau')
  ok('chữ cuối cùng ở hai máy giống nhau')
} finally {
  await br.close()
}

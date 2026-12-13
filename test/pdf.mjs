// Tệp đính kèm và trình xem PDF trên một máy. node test/pdf.mjs http://127.0.0.1:<cổng> [thư mục ảnh]
// PDF thử được sinh tại chỗ: một bản tiếng Việt in từ Chrome, vài bản viết tay (không nhúng phông, có mã JS và liên kết, khoá, hỏng).
import { rawPdf } from './pdf-mau.mjs'
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core')
const [url, shots] = process.argv.slice(2); const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pdf-')); const ok = (s) => console.log('OK ', s)
const br = await chromium.launch({ channel: 'chrome' })

// ---------- Sinh PDF ----------
const save = (name, data) => { const f = path.join(tmp, name); fs.writeFileSync(f, data); return f }
const bin = (s) => Buffer.from(s, 'base64').toString('latin1')
const font = (n) => `<</Type/Font/Subtype/Type1/BaseFont/${n}>>`
// không nhúng phông nào, kèm ảnh JPEG 2000 và CCITT như bản quét, mã JS tự chạy và liên kết ra mạng
const plain = rawPdf([
  '<</Type/Catalog/Pages 2 0 R/OpenAction<</S/JavaScript/JS(app.alert\\("hong"\\);this.submitForm\\("http://example.invalid/x"\\);)>>>>', '<</Type/Pages/Count 1/Kids[3 0 R]>>',
  '<</Type/Page/Parent 2 0 R/MediaBox[0 0 420 300]/Contents 4 0 R/Annots[11 0 R]/Resources<</Font<</A 5 0 R/B 6 0 R/C 7 0 R/D 8 0 R>>/XObject<</J 9 0 R/G 10 0 R>>>>>>',
  ['', 'BT /A 24 Tf 30 250 Td (Helvetica khong nhung) Tj /B 20 Tf 0 -40 Td (Times khong nhung phong) Tj /C 24 Tf 0 -40 Td (abgd) Tj /D 24 Tf 100 0 Td (4!8) Tj ET q 80 0 0 80 30 60 cm /J Do Q q 80 0 0 80 140 60 cm /G Do Q'],
  font('Helvetica'), font('Times-Roman'), font('Symbol'), font('ZapfDingbats'),
  ['/Type/XObject/Subtype/Image/Width 64/Height 64/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/JPXDecode', bin('AAAADGpQICANCocKAAAAFGZ0eXBqcDIgAAAAAGpwMiAAAAAtanAyaAAAABZpaGRyAAAAQAAAAEAAAwcHAAAAAAAPY29scgEAAAAAABAAAADyanAyY/9P/1EALwAAAAAAQAAAAEAAAAAAAAAAAAAAAEAAAABAAAAAAAAAAAAAAwcBAQcBAQcBAf9SAAwAAAABAAUEBAAB/1wAE0BASEhQSEhQSEhQSEhQSEhQ/2QAJQABQ3JlYXRlZCBieSBPcGVuSlBFRyB2ZXJzaW9uIDIuNS40/5AACgAAAAAAawAB/5PfeCAJVu+7z7AUCITefh/feCAGpvxxx9IMDQIFgKPpBgs9hMPmCgAiGghdj4Ch8wUAA3/dUZ/B8AgANqGZroCg+AUAPaY0WxDA+AUAX6fHiKCAoHCgnawpQQCAgID/2Q==')],
  ['/Type/XObject/Subtype/Image/Width 64/Height 64/ColorSpace/DeviceGray/BitsPerComponent 1/Filter/CCITTFaxDecode/DecodeParms<</K -1/BlackIs1 true/Columns 64/Rows 64>>', bin('JqB4b//8hmUyBevCDwg9PCD09PT0/09P9P9P//T/////9r//a/a/a2v2tra2sMLawwsMLIZlMf/4AIAI')],
  '<</Type/Annot/Subtype/Link/Rect[0 0 420 300]/Border[0 0 0]/A<</S/URI/URI(http://example.invalid/)>>>>'
])
const locked = rawPdf(['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Count 1/Kids[3 0 R]>>', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>', `<</Filter/Standard/V 1/R 2/P -4/O<${'ab'.repeat(32)}>/U<${'cd'.repeat(32)}>>>`], `/Encrypt 4 0 R/ID[<${'01'.repeat(16)}><${'01'.repeat(16)}>]`)
const scan = rawPdf(['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Count 1/Kids[3 0 R]>>', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]/Contents 4 0 R>>', ['', '0.8 g 20 20 160 160 re f']])
const maker = await br.newPage(); const N = 40
await maker.setContent(`<style>@page{size:A4;margin:2cm}@page ngang{size:A4 landscape}section{break-after:page}section.ngang{page:ngang}body{font:13pt/1.6 "Times New Roman",serif}</style>${Array.from({ length: N }, (_, i) => `<section class="${i === 4 ? 'ngang' : ''}"><h1>Chương ${i + 1}. Ánh sáng và quang hợp</h1><p>Quá trình quang hợp chuyển năng lượng ánh sáng thành năng lượng hoá học. Trang này có từ khoá riêng: mã${i + 1}số.</p><p>${'Điện trường và từ trường biến thiên vuông góc với nhau trong không gian. '.repeat(14)}</p><p><a href="https://example.invalid/">liên kết ra mạng</a></p></section>`).join('')}`)
const book = save('Vật lý 12, tập một.pdf', await maker.pdf({ preferCSSPageSize: true })); await maker.close()
const files = { book, plain: save('khong nhung phong.pdf', plain), locked: save('khoa.pdf', locked), scan: save('ban quet.pdf', scan), broken: save('hong.pdf', '%PDF-1.4\nkhông phải pdf'), fake: save('gia.pdf', 'chỉ là chữ'), big: save('bai tap.zip', crypto.randomBytes(1500000)), zero: save('trong.txt', '') }
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')

// ---------- Mở app ----------
const ctx = await br.newContext({ viewport: { width: 1240, height: 820 }, deviceScaleFactor: 2, acceptDownloads: true, permissions: ['clipboard-read', 'clipboard-write'] })
let probeUrl = ''; const errors = []; const p = await ctx.newPage(); p.setDefaultTimeout(30000)
const indexedFiles = []
p.on('request', r => {
  const hash = /\/api\/files\/([0-9a-f]{64})\/text$/.exec(r.url())?.[1]
  if (hash && r.method() === 'POST') indexedFiles.push(hash)
})
ctx.on('request', (r) => { if (!/^(data|blob):/.test(r.url()) && !r.url().startsWith(url) && r.url() !== probeUrl) errors.push('MẠNG ' + r.url()) }); ctx.on('page', (x) => errors.push('CỬA SỔ MỚI ' + x.url()))
p.on('pageerror', (e) => errors.push(e.stack)); p.on('console', (m) => { if (m.type() === 'error') errors.push('CONSOLE ' + m.text()) }); p.on('dialog', (d) => { errors.push('HỘP THOẠI ' + d.message()); d.dismiss() })
const shot = (n) => shots && p.screenshot({ path: `${shots}/pdf-${n}.png` }); const until = async (fn, arg, what) => { await p.waitForFunction(fn, arg).catch(() => { throw new Error('Hết giờ chờ: ' + what) }); ok(what) }
await p.goto(url); await p.fill('#name', 'An'); await p.keyboard.press('Enter'); await p.click('nav a[href="#/all"]'); await p.click('#new'); await p.waitForSelector('.prose'); await p.waitForSelector('#status.ok', { state: 'attached' }); await p.fill('#title', 'Trang có tệp'); await p.keyboard.press('Enter')
const slash = async (file) => { const [c] = await Promise.all([p.waitForEvent('filechooser'), (async () => { await p.keyboard.type('/tep pdf'); await p.waitForSelector('.suggest .dd-item'); await p.keyboard.press('Enter') })()]); await c.setFiles(file) }
const says = async (re, what) => { await p.waitForSelector('dialog[open]'); const s = await p.innerText('dialog[open]'); assert.match(s, re); await p.keyboard.press('Escape'); await p.waitForSelector('dialog', { state: 'detached' }); ok(what) }
const nodes = () => p.evaluate(() => { const out = []; editor.state.doc.descendants((n) => { if (n.type.name === 'file') out.push(n.attrs) }); return out })

// ---------- Đính kèm ----------
await p.keyboard.type('Đọc chương 3'); await p.keyboard.press('Enter'); await slash(book); await p.waitForSelector('.file-block[data-state=ready]')
await p.waitForSelector('.file-block img'); const [a] = await nodes(); assert.equal(a.file, sha(book)); assert.equal(a.size, fs.statSync(book).size); assert.equal(a.pages, N); assert.equal(a.mime, 'application/pdf'); assert.ok(a.thumb.startsWith('data:image/webp') && a.thumb.length <= 4096, 'thumb ' + a.thumb.length)
assert.match(await p.innerText('.file-block'), /Vật lý 12, tập một\.pdf\s+PDF\s+40 trang\s+[\d,]+ KB/); ok(`gõ / đính kèm PDF, ảnh trang đầu ${a.thumb.length} byte`)
for (const [f, re, what] of [[files.locked, /mật khẩu/, 'PDF khoá'], [files.broken, /hỏng/, 'PDF hỏng'], [files.fake, /hỏng/, 'đuôi .pdf nhưng không phải PDF'], [files.zero, /trống/, 'tệp rỗng']]) { await slash(f); await says(re, what + ' thì báo rõ') }
assert.equal((await nodes()).length, 1)
await slash(files.big); await p.waitForSelector('dialog[open]'); assert.match(await p.innerText('dialog[open]'), /1,4 MB[^]*(chưa biết|khoảng)/); await shot('hoi-lai'); await p.click('dialog[open] .primary'); await p.waitForSelector('.file-block.plain-file[data-state=ready]'); ok('tệp lớn hỏi lại, nói dung lượng')
assert.equal(await p.locator('.plain-file [data-act=open]').count(), 0); const [dl] = await Promise.all([p.waitForEvent('download'), p.click('.plain-file [data-act=save]')]); assert.equal(dl.suggestedFilename(), 'bai tap.zip'); assert.equal(sha(await dl.path()), sha(files.big)); ok('tệp thường chỉ lưu ra máy, đủ từng byte')
// kéo thả và dán
const give = (type, f, sel) => p.evaluate(async ([type, b64, name, sel]) => { const dt = new DataTransfer(); dt.items.add(new window.File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], name, { type: 'application/pdf' })); const el = document.querySelector(sel); const r = el.getBoundingClientRect(); el.dispatchEvent(type === 'paste' ? new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }) : new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true, clientX: r.left + 20, clientY: r.top + 5 })) }, [type, fs.readFileSync(f, 'base64'), path.basename(f), sel])
await give('drop', files.plain, '.prose p'); await until(() => document.querySelectorAll('.file-block').length === 3, null, 'thả PDF vào trang'); await p.evaluate(() => editor.commands.focus('end')); await give('paste', files.scan, '.prose'); await until(() => document.querySelectorAll('.file-block').length === 4, null, 'dán PDF vào trang')
await p.waitForTimeout(700); await give('drop', files.scan, '.tags'); await until(() => document.querySelectorAll('.file-block').length === 5, null, 'thả ngoài vùng chữ cũng được'); await p.keyboard.press('Control+z'); await until(() => document.querySelectorAll('.file-block').length === 4, null, 'hoàn tác')
await p.evaluate(() => document.querySelector('.file-block').scrollIntoView({ block: 'center' })); await p.mouse.move(5, 5); await shot('the-sang')

// ---------- Xem ----------
await p.click('.file-block:has-text("Vật lý") [data-act=open]'); await p.waitForSelector('.pdf-sheet canvas'); await p.waitForSelector('.textLayer span'); ok('mở PDF')
await p.keyboard.press('Control+Shift+k'); assert.equal(await p.locator('dialog[open]').count(), 0); ok('không mở hộp liên kết sau PDF'); await p.waitForTimeout(500); await shot('xem-sang')
assert.equal(await p.innerText('.pdf-of'), '/ ' + N); const canv = () => p.evaluate(() => [...document.querySelectorAll('.pdf-sheet')].filter((x) => x.querySelector('canvas')).map((x) => +x.dataset.page))
const sharp = await p.evaluate(() => { const c = document.querySelector('.pdf-sheet canvas'); return c.width / c.getBoundingClientRect().width }); assert.ok(Math.abs(sharp - 2) < 0.02, 'HiDPI ' + sharp); ok('vẽ nét theo màn hình HiDPI')
await p.fill('.pdf-page input', '30'); await p.keyboard.press('Enter'); await until(() => document.querySelector('[data-page="30"] canvas'), null, 'gõ số trang để tới trang 30'); await p.waitForTimeout(600)
const kept = await canv(); assert.ok(kept.length <= 7 && kept.every((x) => Math.abs(x - 30) <= 4), 'canvas còn giữ ' + kept); ok('chỉ giữ canvas quanh chỗ xem: ' + kept)
for (let i = 0; i < 30; i++) { await p.mouse.move(600, 500); await p.mouse.wheel(0, 900) } await until(() => document.querySelector('[data-page="40"] canvas') && document.querySelector('.pdf-page input').value === '40', null, 'cuộn liên tục tới trang cuối')
await p.keyboard.press('Home'); await until(() => document.querySelector('.pdf-page input').value === '1' && document.querySelector('[data-page="1"] canvas'), null, 'phím Home về đầu')
// phóng: chỗ đang đọc đứng yên
await p.fill('.pdf-page input', '12'); await p.keyboard.press('Enter'); const z0 = await p.innerText('.pdf-zoom'); await p.click('.pdf-in'); await p.click('.pdf-in'); assert.notEqual(await p.innerText('.pdf-zoom'), z0); await p.waitForTimeout(500); assert.equal(await p.inputValue('.pdf-page input'), '12')
await p.keyboard.press('Control+0'); await p.waitForTimeout(400); const gap = await p.evaluate(() => document.querySelector('.pdf-scroll').clientWidth - document.querySelector('[data-page="12"]').offsetWidth); assert.ok(gap >= 30 && gap <= 42, 'vừa bề ngang, hở ' + gap); ok('phóng to, vừa bề ngang, không trôi trang')
await p.click('.pdf-zoom'); await p.click('.dropdown [data-z="75"]'); assert.equal(await p.innerText('.pdf-zoom'), '75%'); ok('chọn mức phóng')
// tìm không dấu, tô đúng chỗ
await p.keyboard.press('Control+f'); await p.keyboard.type('MA27SO'); await until(() => document.querySelector('.pdf-find [role=status]').textContent === '1 trên 1', null, 'tìm không dấu'); await until(() => { const [r] = CSS.highlights.get('pdf-now') || []; return r && r.toString() === 'mã27số' && document.querySelector('[data-page="27"]').contains(r.startContainer) }, null, 'tô sáng đúng chữ ở trang 27'); await p.waitForTimeout(400)
const seen = await p.evaluate(() => { const [r] = CSS.highlights.get('pdf-now'); const q = r.getBoundingClientRect(); return q.top > 60 && q.bottom < innerHeight && q.width > 10 }); assert.ok(seen)
await p.fill('.pdf-find input', 'quang hợp'); await until((n) => document.querySelector('.pdf-find [role=status]').textContent.endsWith('trên ' + n), N * 2, 'đếm đủ chỗ khớp'); const s0 = await p.innerText('.pdf-find [role=status]'); await p.keyboard.press('Enter'); assert.notEqual(await p.innerText('.pdf-find [role=status]'), s0); await p.waitForTimeout(500); await shot('tim'); await p.keyboard.press('Escape'); assert.equal(await p.locator('.pdf-full').count(), 1)
// bôi đen và chép
await p.keyboard.press('Home'); await p.waitForSelector('[data-page="1"] .textLayer span'); await p.waitForTimeout(300); const h = await p.evaluate(() => { const s = [...document.querySelectorAll('[data-page="1"] .textLayer span')].filter((x) => x.textContent.trim()); const a = s[0].getBoundingClientRect(); const b = s.filter((x) => Math.abs(x.getBoundingClientRect().top - a.top) < 4).at(-1).getBoundingClientRect(); return [a.left + 1, b.right - 1, a.top + a.height / 2] })
await p.mouse.move(h[0], h[2]); await p.mouse.down(); await p.mouse.move(h[1], h[2], { steps: 8 }); await p.mouse.up(); await shot('chep'); await p.keyboard.press('Control+c'); assert.equal((await p.evaluate(() => navigator.clipboard.readText())).trim(), 'Chương 1. Ánh sáng và quang hợp'); ok('bôi đen, chép được chữ tiếng Việt')
await p.evaluate(() => { document.documentElement.dataset.theme = 'dark' }); await p.waitForTimeout(200); await shot('xem-toi'); await p.keyboard.press('Escape'); await p.waitForSelector('.pdf-full', { state: 'detached' }); assert.equal(await p.evaluate(() => document.querySelector('#app').inert || document.activeElement.dataset.act), 'open'); ok('Escape đóng, trả lại chỗ bấm'); await shot('the-toi')
await p.evaluate(() => { document.documentElement.dataset.theme = 'light' })
// PDF không nhúng phông, có ảnh JPEG 2000 và CCITT, có mã JS và liên kết phủ cả trang
await p.click('.file-block:has-text("Vật lý") [data-act=open]'); await p.click('.pdf-full .go-back')
await p.waitForSelector('.pdf-full', { state: 'detached' }); assert.ok(await p.isVisible('.file-block'))
await p.click('.file-block:has-text("khong nhung") [data-act=open]'); await p.waitForSelector('.pdf-sheet canvas'); await p.waitForTimeout(700); await shot('khong-nhung')
const ink = await p.evaluate(() => { const c = document.querySelector('.pdf-sheet canvas'); const g = c.getContext('2d'); const k = c.width / 420; const read = (x, y, w, h) => [...g.getImageData(x * k, (300 - y - h) * k, w * k, h * k).data]; const dark = (d) => d.filter((v, i) => i % 4 === 0 && v < 120).length; const at = (x, y) => read(x, y, 1, 1).slice(0, 3); return { helv: dark(read(30, 245, 250, 25)), times: dark(read(30, 205, 250, 25)), symbol: dark(read(30, 165, 80, 25)), ding: dark(read(130, 165, 80, 25)), jpx: [at(35, 135), at(104, 135)], g4: [at(180, 100), at(143, 63)] } })
assert.ok(Math.min(ink.helv, ink.times, ink.symbol, ink.ding) > 100, JSON.stringify(ink)); ok('phông không nhúng vẫn đọc được'); assert.ok(ink.jpx[1][0] - ink.jpx[0][0] > 150, JSON.stringify(ink)); assert.ok(ink.g4[0][0] < 60 && ink.g4[1][0] > 200, JSON.stringify(ink)); ok('ảnh JPEG 2000 và CCITT của bản quét hiện đúng')
await p.mouse.click(620, 400); await p.waitForTimeout(400); assert.equal(await p.locator('.pdf-full a').count(), 0); await p.click('.pdf-done'); await p.waitForSelector('.pdf-full', { state: 'detached' }); ok('không chạy JS, không mở liên kết trong PDF')

// ---------- CSP chặn mạng ngay cả trong worker ----------
assert.deepEqual(errors, [])
const port = new URL(url).port === '4549' ? 4548 : 4549
let requests = 0
const probe = http.createServer((req, res) => {
  requests++; res.writeHead(200, { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'text/javascript' }); res.end('/* ok */')
})
await new Promise((resolve, reject) => probe.once('error', reject).listen(port, '127.0.0.1', resolve))
try {
  const dest = 'http://127.0.0.1:' + port + '/probe.js'
  probeUrl = dest
  assert.equal((await ctx.request.get(dest)).status(), 200); assert.equal(requests, 1)
  const csp = await p.evaluate(async (dest) => {
    const run = (code) => new Promise((resolve, reject) => {
      const src = URL.createObjectURL(new Blob([`(async()=>{try{${code};postMessage('lot')}catch(e){postMessage('chan')}})()`], { type: 'text/javascript' }))
      const w = new Worker(src)
      w.onmessage = (e) => { resolve(e.data); w.terminate(); URL.revokeObjectURL(src) }
      w.onerror = reject
    })
    return [await run(`await fetch('${dest}')`), await run(`importScripts('${dest}')`), await run("eval('1')"), await run('new Function("return 1")()')]
  }, dest)
  assert.equal(requests, 1); assert.deepEqual(csp, Array(4).fill('chan'))
  errors.splice(0, errors.length, ...errors.filter((e) => !/Content Security Policy/.test(e))); ok('worker không gọi mạng, không eval được')
} finally { probeUrl = ''; probe.close() }

// ---------- Ctrl+K mở đúng trang ----------
await p.keyboard.press('Control+k'); await p.waitForSelector('.finder'); await p.keyboard.type('ma27so quang')
const group = p.getByRole('group', { name: 'Trong tệp PDF' })
const result = group.locator('[data-page="27"]')
assert.match(await result.innerText(), /Vật lý 12, tập một\.pdf, trang 27/)
assert.ok((await result.locator('mark').allTextContents()).includes('mã27số'))
await p.waitForTimeout(250); await shot('ctrl-k'); await result.click()
await until(() => { const [r] = CSS.highlights.get('pdf-now') || []; return r && [...CSS.highlights.get('pdf-hit'), r].some(x => x.toString() === 'mã27số') && document.querySelector('.pdf-page input').value === '27' }, null, 'bấm kết quả Ctrl+K thì mở PDF đúng trang, đúng chỗ'); await p.keyboard.press('Escape'); await p.waitForTimeout(300); if (await p.locator('.pdf-full').count()) await p.keyboard.press('Escape'); await p.waitForSelector('.pdf-full', { state: 'detached' })

// ---------- Chép dán, xuất, in ----------
const before = await nodes(); await p.evaluate(() => editor.commands.focus('end')); await p.waitForTimeout(150); await p.keyboard.press('Control+a'); await p.keyboard.press('Control+c'); await p.evaluate(() => editor.commands.focus('end')); await p.waitForTimeout(150); await p.keyboard.press('Control+v'); await until((n) => document.querySelectorAll('.file-block[data-state=ready]').length === n, before.length * 2, 'chép dán giữ nguyên tệp'); assert.deepEqual((await nodes()).slice(before.length), before); await p.keyboard.press('Control+z')
const out = async (label) => { await p.click('[data-menu=file]'); const [d] = await Promise.all([p.waitForEvent('download'), p.click(`.dd-item:has-text("${label}")`)]); return fs.readFileSync(await d.path(), 'utf8') }
for (const label of ['Markdown', 'HTML', '.txt']) { const s = await out(label); assert.match(s, /Vật lý 12, tập một\.pdf \(PDF, 40 trang, [\d,]+ KB\)/); assert.ok(!/data:|data-(thumb|file)|JVBER/.test(s), label) } ok('xuất ra chỉ có tên, số trang, dung lượng')
await p.emulateMedia({ media: 'print' }); assert.deepEqual(await p.evaluate(() => [getComputedStyle(document.querySelector('.file-acts')).display, getComputedStyle(document.querySelector('.file-block')).display]), ['none', 'flex']); await shot('in'); await p.emulateMedia({ media: null }); ok('bản in bỏ nút')

// ---------- Đổi thẻ ngay trong lúc mở, đóng tìm khi chưa đọc tới trang đích ----------
const replaceCard = (hash, attrs) => p.evaluate(([hash, attrs]) => {
  let at
  editor.state.doc.descendants((n, pos) => { if (n.type.name === 'file' && n.attrs.file === hash) at = pos })
  editor.view.dispatch(editor.state.tr.setNodeMarkup(at, null, attrs))
}, [hash, attrs])
// ---------- Thẻ từ máy khác, tệp chưa có trong kho ----------
{
  const far = async (f, name, pages) => { const hash = sha(f); await p.evaluate(([hash, size, name, pages]) => { editor.chain().focus('end').insertContent([{ type: 'file', attrs: { file: hash, size, name, pages, mime: 'application/pdf', thumb: 'javascript:alert(1)' } }, { type: 'paragraph' }]).run() }, [hash, fs.statSync(f).size, name, pages]); return `.file-block[data-file="${hash}"]` }
  const book2 = save('to.pdf', Buffer.concat([fs.readFileSync(book), Buffer.alloc(300000, 32)])); const c = await far(book2, 'Sách to \u202Efdp.exe', 40); await p.waitForSelector(c + '[data-state=none]'); assert.equal(await p.locator(c + ' img').count(), 0); assert.ok((await p.innerText(c)).includes('Sách to fdp.exe.pdf')); await p.waitForTimeout(800); assert.match(await p.innerText(c), /Chưa có trên máy này\. Chưa đo được tốc độ/); ok('tệp lớn không tự tải, chưa đo tốc độ thì nói chưa biết'); await p.locator(c).scrollIntoViewIfNeeded(); await shot('chua-tai')
  await p.click(c + ' [data-act=get]'); await p.waitForSelector(c + '[data-state=wait]')
  await p.click(c + ' [data-act=stop]'); await p.waitForSelector(c + '[data-state=none]'); ok('dừng khi đang chờ tệp')
  const usb = async (f) => { const [ch] = await Promise.all([p.waitForEvent('filechooser'), p.click(c + ' [data-act=usb]')]); await ch.setFiles(f) }
  const textPath = '/api/files/' + sha(book2) + '/text'
  const indexed = p.waitForResponse(r => r.url().endsWith(textPath))
  await usb(book); await says(/Không phải cùng một tệp/, 'USB: tệp khác cỡ thì báo'); const twin = save('gan-giong.pdf', (() => { const b = fs.readFileSync(book2); b[b.length - 5] = 33; return b })()); await usb(twin); await says(/Không phải cùng một tệp/, 'USB: cùng cỡ mà khác nội dung thì báo'); assert.equal((await p.request.get(new URL('/api/files/' + sha(twin), url).href)).status(), 404); await usb(book2); await p.waitForSelector(c + '[data-state=ready]'); ok('USB: đúng tệp thì dùng luôn')
  const small = save('nho.pdf', Buffer.concat([scan, Buffer.from(' ')])); const c2 = await far(small, 'nhỏ.pdf', 1); await p.waitForSelector(c2 + '[data-state=wait]')
  const store = async (f) => assert.equal((await (await p.request.post(new URL('/api/files', url).href, { data: fs.readFileSync(f) })).json()).hash, sha(f))
  await store(small); await p.waitForSelector(c2 + '[data-state=ready]'); ok('tệp dưới 200 KB tự tải')
  const late = save('late.pdf', Buffer.concat([scan, Buffer.alloc(260000, 32)]))
  const lateCard = await far(late, 'late.pdf', 1)
  await p.click(lateCard + ' [data-act=get]'); await p.waitForSelector(lateCard + '[data-state=wait]')
  const missing = { ...a, file: 'e'.repeat(64), size: 400000, name: 'missing.pdf' }
  await replaceCard(sha(late), missing)
  const missingCard = `.file-block[data-file="${missing.file}"]`
  await p.waitForSelector(missingCard + '[data-state=none]')
  await store(late); await far(late, 'late.pdf', 1)
  await p.waitForSelector(lateCard + '[data-state=ready]')
  assert.equal(await p.locator(missingCard).getAttribute('data-state'), 'none')
  assert.equal(await p.locator(missingCard + ' [data-act=open]').count(), 0)
  ok('tải xong tệp cũ không làm thẻ mới báo sẵn sàng')
  const res = await indexed; assert.ok(res.ok())
  const { pages } = res.request().postDataJSON(); assert.equal(pages.length, N); assert.match(pages[2], /Chương 3\. Ánh sáng và quang hợp[^]*mã3số/); ok('tự lưu chữ từng trang ngay sau khi nhận từ USB, chưa mở trình xem')
  await p.click(c + ' [data-act=open]'); await p.waitForSelector('.pdf-full')
  await replaceCard(sha(book2), missing)
  await p.click('.pdf-done'); await p.waitForSelector('.pdf-full', { state: 'detached' })
}

await p.evaluate(() => {
  // Đóng ô tìm ngay khi khung trang xuất hiện, trước khi worker trả chữ.
  const obs = new MutationObserver(() => {
    const close = document.querySelector('.pdf-find:not([hidden]) .pdf-unfind')
    if (close) { obs.disconnect(); close.click() }
  })
  obs.observe(document.body, { subtree: true, childList: true })
})
await p.evaluate((hash) => document.querySelector(`[data-file="${hash}"]`).dispatchEvent(new CustomEvent('open-file', { detail: { page: 27, find: 'ma27so' } })), a.file)
await p.waitForSelector('.pdf-sheet canvas')
await p.waitForSelector('.pdf-find', { state: 'hidden' })
const other = (await nodes()).find((n) => n.name === 'bai tap.zip')
await replaceCard(a.file, other)
const [saved] = await Promise.all([p.waitForEvent('download'), p.click('.pdf-save')])
assert.equal(saved.suggestedFilename(), a.name); assert.equal(sha(await saved.path()), a.file)
await p.waitForTimeout(1200)
assert.equal(await p.textContent('.pdf-find [role=status]'), '')
assert.equal(await p.evaluate(() => CSS.highlights.get('pdf-now')?.size || 0), 0)
await p.click('.pdf-done'); await p.waitForSelector('.pdf-full', { state: 'detached' })
ok('đổi thẻ không đổi bản đang lưu, đóng tìm không tự tô lại')

// ---------- Dán chậm và MIME sai ----------
await p.evaluate(() => {
  editor.commands.setTextSelection(editor.state.doc.content.size - 1)
  const dt = new DataTransfer()
  dt.items.add(new File(['abc'], 'notes.bin', { type: 'application/pdf' }))
  document.querySelector('.prose').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
  let from
  editor.state.doc.descendants((n, pos) => { if (n.isText && n.text.includes('Đọc chương')) from = pos })
  editor.commands.setTextSelection({ from, to: from + 3 })
})
await p.waitForSelector('.plain-file:has-text("notes.bin") [data-act=save]')
assert.match(await p.innerText('.prose'), /Đọc chương 3/)
const binFile = (await nodes()).at(-1); assert.equal(binFile.name, 'notes.bin'); assert.notEqual(binFile.mime, 'application/pdf')
const huge = Buffer.from(a.thumb.split(',')[1], 'base64')
huge.writeUInt16LE(8192, huge.indexOf('VP8 ') + 14)
await replaceCard(binFile.file, { ...binFile, mime: 'application/pdf', thumb: 'data:image/webp;base64,' + huge.toString('base64') })
const binCard = `.file-block[data-file="${binFile.file}"]`
assert.equal(await p.locator(binCard + ' img').count(), 0)
await p.click(binCard + ' [data-act=open]'); await says(/hỏng/, 'không mở dữ liệu giả PDF của máy khác')
assert.equal(await p.locator('.pdf-full').count(), 0)
ok('giữ chỗ dán, bỏ MIME sai và ảnh quá lớn')

// Đếm worker để phát hiện cả tài liệu đã mở sẵn nhưng còn xếp hàng chờ trích chữ.
await p.evaluate(() => {
  const Native = window.Worker
  window.pdfWorkers = { live: 0, peak: 0, total: 0, restore: () => { window.Worker = Native } }
  window.Worker = class extends Native {
    constructor (...args) {
      super(...args)
      const s = window.pdfWorkers
      s.total++; s.peak = Math.max(s.peak, ++s.live)
    }
    terminate () { window.pdfWorkers.live--; super.terminate() }
  }
  editor.commands.focus('end')
})
const baseline = (await nodes()).length
await p.waitForTimeout(150)
await slash([files.plain, files.scan, files.plain])
await until((n) => document.querySelectorAll('.file-block').length === n + 3 && window.pdfWorkers.live === 0, baseline, 'đọc tuần tự khi chọn nhiều tệp')
assert.deepEqual(await p.evaluate(() => { const s = window.pdfWorkers; s.restore(); return [s.total, s.peak] }), [3, 1])
for (const f of [book, files.plain, files.scan]) assert.equal(indexedFiles.filter(h => h === sha(f)).length, 1, 'mỗi nội dung chỉ lập chỉ mục một lần, kể cả bản quét')

assert.deepEqual([...new Set(errors)], []); await br.close(); fs.rmSync(tmp, { recursive: true, force: true }); console.log('XONG')

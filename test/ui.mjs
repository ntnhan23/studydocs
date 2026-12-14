// Test giao diện bằng Chrome ẩn. node test/ui.mjs <urlA> <urlB> [thư mục ảnh chụp]
// Cần PLAYWRIGHT_CORE = đường dẫn tới gói playwright-core.
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createHash } from 'node:crypto'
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
await a.click('#new'); await a.waitForSelector('dialog[open]'); await a.keyboard.press('Escape'); assert.equal(await a.evaluate(() => location.hash), ''); ok('chưa có tên thì chưa cho tạo tài liệu')
await a.fill('#name', 'Nguyễn An'); await a.keyboard.press('Enter'); await a.waitForSelector('h1:has-text("Chào An")')
// môn học
await a.click('#add-subject'); await a.fill('dialog input', 'Vật lý'); await a.keyboard.press('Enter'); await a.waitForSelector('.cover h1:has-text("Vật lý")')
assert.ok(await a.isDisabled('#export-subject'))
assert.ok(await a.isVisible('#no-export'))
await a.click('#recolor'); await a.click('.sw[data-c=hong]'); await a.waitForSelector('.cover.c-hong'); ok('thêm môn, đổi màu')
await a.click('#new'); await a.waitForSelector('.prose')
await until(a, () => document.querySelector('#status').classList.contains('ok'), null, 'A mở tài liệu và đồng bộ')
await a.fill('#title', 'Ôn tập chương 3'); await a.keyboard.press('Enter')
await a.keyboard.type('Đường Bluetooth chậm'); await a.keyboard.press('Enter')
const hash = await a.evaluate(() => location.hash)

const b = await open(B, 'B'); await b.fill('#name', 'Trần Bình'); await b.keyboard.press('Enter'); await b.click('nav a[href="#/room"]'); await b.waitForSelector('#room-actions button'); await shot(b, '1a-phong-hoc')
if (await b.$('[data-a=ble]')) { await b.click('[data-a=ble]'); await b.waitForSelector('[data-a=leave]'); ok('B vào phòng bằng file HTML mở thẳng') }
await until(b, () => document.querySelector('#people-list').textContent.includes('Nguyễn An') && document.querySelector('#people-list').textContent.includes('Ôn tập chương 3'), null, 'B thấy A đang trong phòng và đang mở bài nào')
await shot(b, '1c-phong-hoc'); await b.click('.brand'); await until(b, () => document.querySelector('.book.c-hong b')?.textContent === 'Vật lý', null, 'kệ sách và màu môn sang B')
await b.evaluate((h) => { location.hash = h }, hash); await b.waitForSelector('.prose')
await until(b, () => document.querySelector('.prose').textContent.includes('Đường Bluetooth chậm') && document.querySelector('#title').value === 'Ôn tập chương 3', null, 'B thấy chữ và tên tài liệu của A')
await b.click('.prose'); await b.keyboard.press('Control+End'); await b.keyboard.type('Bình gõ ở đây')
// textContent còn chứa nhãn tên ngay giữa câu, kể cả khi CSS ẩn con trỏ.
await until(a, () => editor.getText().includes('Bình gõ ở đây'), null, 'A thấy chữ của B')
await until(a, () => document.querySelectorAll('#people .avatar').length === 2 && document.querySelector('.collaboration-carets__label')?.textContent === 'Trần Bình', null, 'A thấy con trỏ và tên của B')
// Gói con trỏ đi kèm từng phím phải vừa một mẩu Bluetooth, nếu không gõ và xoá ở máy khách đều chậm gấp đôi.
const caret = await b.evaluate(() => { const s = editor.extensionManager.extensions.find((e) => e.name === 'collaborationCaret').options.provider.awareness.getLocalState(); return { bytes: new TextEncoder().encode(JSON.stringify(s)).length, keys: Object.keys(s).sort().join() } })
if (caret.keys !== 'cursor,user' || caret.bytes > 400) throw new Error('Gói con trỏ quá dài: ' + JSON.stringify(caret))

// Hai lựa chọn độc lập, chỉ tác động tới phần hiển thị.
const togglePage = async id => {
  await a.click('#settings')
  await a.click(`dialog[open] label:has(#${id}-switch)`)
  await a.keyboard.press('Escape')
}
await a.waitForSelector('#status.ok', { state: 'attached' })
assert.ok(!await a.isVisible('#status') && !await a.isVisible('#people'), 'mặc định ẩn trạng thái và hình đại diện')
await togglePage('status')
assert.ok(await a.isVisible('#status') && !await a.isVisible('#people'))
await togglePage('avatars')
assert.ok(await a.isVisible('#people'))
await togglePage('status'); await togglePage('avatars')
assert.ok(!await a.isVisible('#status') && !await a.isVisible('#people'))
await a.addInitScript(() => {
  window.WebSocket = class extends WebSocket {
    constructor (...args) {
      super(...args)
      if (this.url.endsWith('/api/events')) {
        this.addEventListener('message', e => { window.roomStatus = JSON.parse(e.data) })
        window.testStatus = change => this.onmessage({ data: JSON.stringify({ ...window.roomStatus, ...change }) })
      }
    }
  }
})
await a.reload()
await a.waitForSelector('#status.ok', { state: 'attached' })
await until(a, () => document.querySelectorAll('#people .avatar').length === 2, null, 'vẫn nhận danh sách khi ẩn')
assert.ok(!await a.isVisible('#status') && !await a.isVisible('#people'))
const warnings = await a.evaluate(() => {
  const visible = change => {
    window.testStatus(change)
    const el = document.querySelector('#status.bad')
    return el?.getClientRects().length ? el.textContent : ''
  }
  const messages = [visible({ saveError: true }), visible({ role: 'client', connected: false })]
  window.testStatus({})
  return messages
})
assert.match(warnings[0], /Không lưu được/)
assert.match(warnings[1], /Mất Bluetooth/)
await a.waitForSelector('#status', { state: 'hidden' })
ok('tắt trạng thái vẫn báo lỗi lưu và mất kết nối')
// Mở lại trang khi tác giả đầu tiên đã đổi mã client và cả hai avatar đang ẩn.
const toggleAuthors = async checked => {
  await a.click('[data-menu=file]')
  const control = a.getByRole('switch', { name: 'Tô màu theo người viết' })
  assert.equal(await control.isChecked(), checked)
  await control.click()
}
await toggleAuthors(false)
await a.waitForSelector('.authors:visible')
assert.deepEqual(await a.locator('.authors div').allTextContents(), ['Nguyễn An', 'Trần Bình'])
assert.equal(await b.locator('.written, .authors:visible').count(), 0)
for (const [page, name, words] of [[a, 'Nguyễn An', 'Đường Bluetooth chậm'], [b, 'Trần Bình', 'Bình gõ ở đây']]) {
  const runs = a.locator(`.prose .written[title="${name}"]`)
  await runs.first().hover()
  assert.equal((await runs.allTextContents()).join(''), words)
  assert.equal(await runs.first().evaluate(el => el.style.getPropertyValue('--author').trim()), await page.evaluate(() => JSON.parse(localStorage.getItem('studydocs-user')).color))
}
const checkContrast = () => a.locator('.written').evaluateAll(runs => {
  const ctx = document.createElement('canvas').getContext('2d')
  const luminance = color => {
    ctx.fillStyle = color
    ctx.fillRect(0, 0, 1, 1)
    const [r, g, b] = Array.from(ctx.getImageData(0, 0, 1, 1).data, n => n / 255)
      .map(x => x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  return runs.length > 0 && runs.every(el => {
    const style = getComputedStyle(el)
    const fg = luminance(style.color); const bg = luminance(style.backgroundColor)
    return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05) >= 4.5
  })
})
assert.ok(await checkContrast())
for (const theme of ['dark', 'light']) {
  await a.click('#settings'); await a.click('label:has(#theme)'); await a.keyboard.press('Escape')
  await a.waitForFunction(value => document.documentElement.dataset.theme === value, theme)
  assert.ok(await checkContrast())
}
await b.keyboard.type('!')
await until(a, () => editor.getText().endsWith('ở đây!'), null, 'vẫn đồng bộ khi ẩn cả hai')
await a.waitForFunction(() => [...document.querySelectorAll('.written[title="Trần Bình"]')].some(el => el.textContent.includes('!')))
await toggleAuthors(true)
assert.equal(await a.locator('.written, .authors:visible').count(), 0)
ok('màu theo người viết sau khi tải lại, tương phản sáng tối và công tắc riêng từng máy')
await b.keyboard.press('Backspace')
await until(a, () => editor.getText().endsWith('ở đây'), null, 'vẫn nhận thao tác xoá')
await togglePage('status')
assert.ok(await a.isVisible('#status') && !await a.isVisible('#people'))
await togglePage('avatars')
await a.waitForSelector('#people .avatar')
await a.waitForSelector('.collaboration-carets__label', { state: 'attached' })
// bật/tắt con trỏ: từng người, rồi tất cả
// Chữ và vị trí con trỏ đến riêng. Chờ đúng phần tử của Bình kể cả khi CSS đang ẩn nó.
const seen = async (suffix = '') => {
  const display = await a.waitForFunction(suffix => {
    const caret = document.querySelector('.collaboration-carets__caret[data-user="Trần Bình"]')
    if (!caret || (suffix && !caret.previousSibling?.textContent.endsWith(suffix))) return false
    return getComputedStyle(caret).display
  }, suffix, { timeout: 30000 })
  return (await display.jsonValue()) !== 'none'
}
assert.equal(await seen(), false); assert.equal(await a.evaluate(() => localStorage['studydocs-carets']), undefined); ok('mặc định ẩn con trỏ của người khác')
await a.click('#carets'); await a.click('.switch:has([data-k=all])'); assert.equal(await seen(), true)
await a.click('.switch:has-text("Trần Bình")'); assert.equal(await seen(), false); await shot(a, '1b-con-tro')
await b.keyboard.type('!')
await until(a, () => editor.getText().endsWith('ở đây!'), null, 'ẩn con trỏ của B vẫn thấy chữ của B')
assert.equal(await seen('!'), false)
await a.click('.switch:has-text("Trần Bình")'); assert.equal(await seen(), true)
await a.click('.switch:has([data-k=all])'); assert.equal(await seen(), false); assert.equal(await a.isDisabled('[data-k="0"]'), true)
assert.equal(await a.evaluate(() => JSON.parse(localStorage['studydocs-carets']).on), false)
await a.click('.switch:has([data-k=all])'); assert.equal(await seen(), true); await a.keyboard.press('Escape'); ok('bật/tắt con trỏ từng người và tất cả')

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
const photo = async (p) => {
  await p.waitForFunction(() => {
    const i = document.querySelector('.prose [data-node=image] img[src^="blob:"]')
    return i?.complete && i.naturalWidth > 1
  }, null, { timeout: 120000 })
  const { file, size, src } = await p.evaluate(() => {
    let attrs
    editor.state.doc.descendants((n) => { if (n.type.name === 'image') attrs = n.attrs })
    return attrs
  })
  assert.equal(src, null)
  const bytes = p.url().startsWith('file:') ? Buffer.from(await p.evaluate((hash) => new Promise((resolve, reject) => {
    const db = indexedDB.open('studydocs:attachments')
    db.onerror = () => reject(db.error)
    db.onsuccess = () => {
      const read = db.result.transaction('tep').objectStore('tep').get(hash)
      read.onerror = () => reject(read.error)
      read.onsuccess = () => { db.result.close(); read.result.arrayBuffer().then((b) => resolve([...new Uint8Array(b)]), reject) }
    }
  }), file)) : Buffer.from(await (await fetch(new URL('/api/files/' + file, p.url()))).arrayBuffer())
  assert.equal(bytes.length, size)
  assert.equal(createHash('sha256').update(bytes).digest('hex'), file)
  return { file, size }
}
const { file, size } = await photo(a)
console.log('     ảnh sau nén:', Math.round(size / 1024), 'KB'); assert.ok(size < 250 * 1024)
assert.deepEqual(await photo(b), { file, size }); ok('ảnh sang B nguyên vẹn')
await b.keyboard.press('Control+End'); await b.keyboard.press('Enter'); await paste(b, 'excel')
await until(a, () => document.querySelector('.prose table')?.textContent.includes('ô Excel') && document.querySelectorAll('.prose img[src]').length === 1, null, 'dán từ Excel ra bảng, không ra ảnh, bỏ ảnh ngoài mạng')

// thanh công cụ
await a.waitForTimeout(200); await a.keyboard.press('Control+Home'); await a.waitForTimeout(200); await a.selectOption('#block', 'h1')
await until(b, () => document.querySelector('.prose h1') && !document.querySelector('#outline').hidden, null, 'tiêu đề và mục lục sang B')
await a.click('[data-cmd=more]'); await shot(a, '2-menu')
await a.keyboard.press('Escape'); await a.waitForTimeout(400); await a.keyboard.press('Home'); await a.waitForTimeout(200); await a.keyboard.press('Shift+End'); await a.waitForTimeout(400); await a.click('[data-cmd=font]'); await shot(a, '2b-phong-chu'); await a.click('.dd-item:has-text("Lora")')
await until(a, () => document.querySelector('#font-name').textContent === 'Lora' && document.fonts.check('16px Lora', 'ế'), null, 'đổi phông đóng gói sẵn')
// công thức: gõ $...$ và $$...$$, sửa bằng hộp thoại
await a.click('.prose h1'); await a.keyboard.press('End'); await a.keyboard.press('Enter'); await a.keyboard.type('Giá $5 và $6 nhé. Lực $F=ma$ đúng'); await a.keyboard.press('Enter')
await a.keyboard.type('$$E=mc^2$$'); await a.keyboard.type('Dưới công thức')
await until(b, () => document.querySelector('[data-type=inline-math] .katex') && document.querySelector('[data-type=block-math] .katex-display'), null, 'công thức sang B')
assert.equal(await b.$$eval('[data-type$=math]', (x) => x.map((e) => e.dataset.latex ?? '').join('|')).then(() => b.evaluate(() => { const r = []; editor.state.doc.descendants((n) => { if (n.attrs.latex) r.push(n.attrs.latex) }); return r.join('|') })), 'F=ma|E=mc^2')
assert.ok(await b.evaluate(() => editor.getText().includes('Giá $5 và $6 nhé'))); ok('dấu $ chỉ tiền không bị hiểu nhầm')
await a.click('[data-type=block-math]'); await a.fill('.math-dialog textarea', 'E=\\frac{1}{2}mv^2'); await shot(a, '3a-cong-thuc'); await a.keyboard.press('Enter')
await until(b, () => { let x; editor.state.doc.descendants((n) => { if (n.type.name === 'blockMath') x = n.attrs.latex }); return x === 'E=\\frac{1}{2}mv^2' }, null, 'bấm công thức để sửa, B thấy bản mới')
// thẻ
await a.click('#tags .tag >> nth=-1'); await a.fill('dialog input[name=tags]', 'cơ học, #thi'); await a.keyboard.press('Enter')
await until(b, () => document.querySelector('#tags').textContent.includes('#cơ học') && document.querySelector('#tags').textContent.includes('#thi') && document.querySelector('.tags .subject').textContent === 'Vật lý', null, 'môn và thẻ sang B')
await a.click('.prose h1'); await a.keyboard.press('Control+Shift+k'); await a.waitForSelector('dialog[open]'); await shot(a, '3-hop-thoai'); await a.keyboard.press('Escape')
await shot(a, '4-soan-thao'); await shot(b, '5-may-b')

// Đổi kích thước ngay trên cùng trang để kiểm tra cả lúc nút trở lại thanh.
const checkToolbar = async (width, open) => {
  await a.waitForFunction(open => {
    const tb = document.querySelector('#toolbar')
    const side = document.querySelector('#side')
    if ((!!side.offsetWidth && getComputedStyle(side).visibility === 'visible') !== open) return false
    const more = tb.querySelector('[data-cmd=more]')
    const mid = el => el.offsetTop + el.offsetHeight / 2
    return more.offsetWidth && tb.querySelector('#block').offsetWidth && tb.scrollWidth <= tb.clientWidth &&
      [...tb.children].every(el => !el.offsetWidth || Math.abs(mid(el) - mid(more)) <= 1)
  }, open, { timeout: 4000 })
  for (const cmd of ['undo', 'redo', 'bold', 'italic', 'underline', 'bullet', 'ordered', 'insert', 'more']) assert.ok(await a.isVisible('[data-cmd=' + cmd + ']'), cmd + ' ' + width)
  if (!open) assert.equal(await a.getAttribute('#fold', 'title'), 'Mở thanh bên')
}
await a.evaluate(() => document.fonts.ready.then(() => true))
for (const theme of ['light', 'dark']) {
  await a.evaluate(theme => { document.documentElement.dataset.theme = theme }, theme)
  for (const width of [1440, 1280, 1100, 950, 800, 600, 390]) {
    await a.setViewportSize({ width, height: 860 })
    await checkToolbar(width, width > 900)
    // Màn rộng: nút đóng nằm trên thanh bên, nút mở lại nằm ở đầu trang. Màn hẹp: nút ở đầu trang mở ngăn kéo.
    await a.click(width > 900 ? '#side-fold' : '#fold')
    await checkToolbar(width, width <= 900)
    if (width > 900) await a.click('#fold')
    else await a.keyboard.press('Escape')
    await checkToolbar(width, width > 900)
  }
  assert.ok(!await a.isVisible('[data-cmd=color]'))
  await a.click('[data-cmd=more]'); await a.click('.dd-item:has-text("Màu chữ")')
  await a.waitForSelector('.swatches'); await a.keyboard.press('Escape')
}
await a.evaluate(() => { document.documentElement.dataset.theme = 'light' })
await a.setViewportSize({ width: 1280, height: 860 })
await a.waitForSelector('[data-cmd=color]')
ok('thanh định dạng một dòng, mở/thu thanh bên ở 7 bề ngang, sáng và tối')

// về danh sách rồi mở lại
assert.equal(await a.textContent('#doc-back'), 'Vật lý')
await a.click('#doc-back'); await a.waitForSelector('.cover h1:has-text("Vật lý")')
await a.click('.doc a:has-text("Ôn tập chương 3")'); await a.waitForSelector('#crumb a:has-text("Vật lý")')
assert.equal(await a.locator('#crumb a').evaluate(el => el.hash), '#/m/' + encodeURIComponent('Vật lý'))
await a.click('#crumb a'); await a.waitForSelector('.cover'); await a.waitForSelector('.doc a:has-text("Ôn tập chương 3")'); await a.click('.doc [data-pin]'); await shot(a, '6a-mon')
await a.fill('#subject-query', 'khongcotrangnay')
await a.waitForSelector('#list [role=status]:has-text("Không thấy")')
assert.equal(await a.locator('#list .doc').count(), 0)
for (const q of ['on tap chuong', 'binh go o day']) {
  await a.fill('#subject-query', q)
  await a.waitForSelector('#list .doc a:has-text("Ôn tập chương 3")')
}
await a.fill('#subject-query', ''); ok('lọc trong môn theo tên và nội dung không dấu')
await a.click('.brand'); await a.waitForSelector('#pins a:has-text("Ôn tập chương 3")'); ok('ghim hiện ở thư viện'); await shot(a, '6-thu-vien')
await a.click('#pins a:has-text("Ôn tập chương 3")'); await a.waitForSelector('#doc-back:has-text("Tổng quan")')
await a.keyboard.press('Alt+ArrowLeft'); await a.waitForSelector('#pins a')
await a.click('nav a[href="#/all"]'); await a.waitForSelector('#banner h1:has-text("Thư viện")')
await a.click('.doc a:has-text("Ôn tập chương 3")'); await a.waitForSelector('#doc-back:has-text("Thư viện")')
await a.click('#doc-back'); await a.waitForSelector('#banner h1:has-text("Thư viện")')
await a.click('.brand'); await a.waitForSelector('#pins a')
for (const action of ['mouse', 'mac']) {
  await a.click('#pins a:has-text("Ôn tập chương 3")'); await a.waitForSelector('#doc-back')
  if (action === 'mouse') await a.dispatchEvent('#view', 'mouseup', { button: 3 })
  else await a.keyboard.press('Meta+BracketLeft')
  await a.waitForSelector('#pins a')
}
ok('quay lại môn, Tổng quan và Thư viện bằng nút, Alt+←, Cmd+[ và nút chuột')
await b.click('.brand'); await b.waitForSelector('.docs'); await until(b, () => document.querySelector('#pins a'), null, 'ghim sang B')
// tra cứu: không dấu, bấm phím, nhảy tới đúng đoạn
await b.keyboard.press('Control+k'); await b.waitForSelector('.finder'); await b.keyboard.type('binh go o day')
await until(b, () => document.querySelector('#found .f-hit mark'), null, 'Ctrl+K gõ không dấu vẫn ra'); await shot(b, '6b-tra-cuu')
await b.keyboard.press('ArrowDown'); await b.keyboard.press('Enter'); await b.waitForSelector('.flash', { timeout: 30000 }); assert.ok(await b.evaluate(() => editor.state.selection.$from.parent.textContent.includes('Bình gõ ở đây'))); ok('mở đúng đoạn tìm thấy'); await shot(b, '6c-nhay-toi')
await b.click('#doc-back'); await b.waitForSelector('#found .f-hit[aria-selected=true]')
assert.equal(await b.inputValue('.finder input'), 'binh go o day')
await b.keyboard.press('Escape'); await b.waitForSelector('.docs')
await a.click('.doc a:has-text("Ôn tập chương 3")')
await until(a, () => document.querySelector('.prose img[src]') && document.querySelector('.prose').textContent.includes('Bình gõ ở đây'), null, 'mở lại vẫn đủ chữ và ảnh')
await b.evaluate((h) => { location.hash = h }, hash)
await until(b, () => window.editor?.getText().includes('Bình gõ ở đây'), null, 'B mở lại để kiểm tra thay thế')
await a.keyboard.press('Control+k'); await a.waitForSelector('.finder footer:has-text("Ctrl+F để tìm trong trang này")'); await a.keyboard.press('Escape')
await a.waitForSelector('.finder', { state: 'detached' })
const beforeFind = await a.evaluate(() => editor.getJSON())
await a.keyboard.press('Control+f')
const query = a.locator('.page-find input').first()
await query.fill('o')
const total = Number((await a.innerText('.page-find output')).split('/')[1])
assert.ok(total > 1)
await a.keyboard.press('Shift+Enter'); assert.equal(await a.innerText('.page-find output'), total + '/' + total)
await a.keyboard.press('Enter'); assert.equal(await a.innerText('.page-find output'), '1/' + total)
await query.fill('binh go o day')
assert.equal(await a.innerText('.page-find output'), '1/1')
assert.deepEqual(await a.evaluate(() => editor.getJSON()), beforeFind)
assert.ok(await a.isVisible('.prose .page-hit.current'))
await a.click('.page-find [aria-expanded=false]')
await a.fill('.page-find input[aria-label="Thay bằng"]', 'VanBanMoi')
await a.click('.page-find .btn:text-is("Thay thế")')
await until(b, () => editor.getText().includes('VanBanMoi'), null, 'thay một kết quả sang B')
await a.keyboard.press('Escape'); assert.equal(await a.locator('.prose .page-hit').count(), 0)
await a.keyboard.press('Control+z')
await until(b, () => editor.getText().includes('Bình gõ ở đây'), null, 'hoàn tác thay một kết quả sang B')
await a.keyboard.press('Control+f'); await query.fill('o')
await a.click('.page-find .btn:text-is("Thay tất cả")')
await until(b, (n) => editor.state.doc.textContent.split('VanBanMoi').length === n + 1, total, 'thay tất cả sang B')
await a.keyboard.press('Escape'); await a.keyboard.press('Control+z')
await until(b, () => !editor.getText().includes('VanBanMoi'), null, 'hoàn tác thay tất cả trong một bước')
assert.deepEqual(await a.evaluate(() => editor.getJSON()), beforeFind)
await b.click('.brand'); await b.waitForSelector('.docs')
await a.setViewportSize({ width: 390, height: 780 }); await shot(a, '7-hep')
assert.equal(await a.evaluate(() => document.documentElement.scrollWidth > innerWidth), false); ok('màn hình hẹp không tràn ngang')
// khối ghi nhớ, thẻ hỏi đáp, [[trang]], code
const page1 = await a.evaluate(() => location.hash)
await a.setViewportSize({ width: 1280, height: 860 }); await a.goto(A + '#/'); await a.click('#new'); await a.waitForSelector('.prose'); await until(a, () => document.querySelector('#status').classList.contains('ok'), null, 'trang thứ hai')
const say = async (s) => { await a.keyboard.type(s); await a.waitForTimeout(350) }; const enter = async () => { await a.keyboard.press('Enter'); await a.waitForTimeout(150) }
await a.waitForTimeout(400); await a.fill('#title', 'Đạo hàm'); await enter(); await say('/dinh nghia'); await enter(); await say('Giới hạn của tỉ số'); await enter(); await enter()
await say('/hoi dap'); await enter(); await say('Đạo hàm của sin x?'); await a.keyboard.press('Tab'); await say('cos x'); await enter(); await enter()
await say('Xem [[on tap chuong'); await enter(); await say('và [[Tích phân]]'); await enter(); await say('/code'); await enter(); await say('int x = 42;'); await a.selectOption('.code select', 'cpp')
await b.evaluate((h) => { location.hash = h }, await a.evaluate(() => location.hash)); await b.waitForSelector('.prose')
await until(b, () => document.querySelector('[data-kind=def]')?.textContent.includes('tỉ số') && document.querySelector('[data-type=card-a]')?.textContent === 'cos x' && document.querySelectorAll('.page-link').length === 2 && document.querySelector('.code .hljs-number')?.textContent === '42', null, 'khối ghi nhớ, thẻ, liên kết trang, code tô màu sang B')
await shot(b, '5b-khoi-moi')
await b.click('.page-link >> nth=0'); await until(b, () => document.querySelector('#title')?.value === 'Ôn tập chương 3' && document.querySelector('#backlinks').textContent.includes('Đạo hàm'), null, 'bấm liên kết sang trang kia, có mục được nhắc tới')
await b.click('nav a[href="#/on-tap"]'); await until(b, () => document.querySelector('#review .review-face')?.textContent.includes('sin x') && document.querySelector('#due').textContent === '1', null, 'B ôn được thẻ A vừa viết')
await b.keyboard.press('Space'); await b.waitForSelector('.review-answer:has-text("cos x")'); await b.keyboard.press('1'); await b.waitForSelector('[data-r=flip]'); await b.keyboard.press('Space'); await b.waitForSelector('.review-answer'); await b.keyboard.press('2')
await until(b, () => document.querySelector('.review-end') && document.querySelector('#due').textContent === '', null, 'chưa nhớ thì hỏi lại, nhớ rồi thì hết lượt'); await until(a, () => document.querySelector('#due').textContent === '1', null, 'tiến độ ôn riêng từng người')
assert.deepEqual(await a.locator('dialog[open]').allTextContents(), [])
await a.click('.prose'); await a.keyboard.press('Control+End'); await paste(a, 'image'); await a.waitForSelector('.prose img[src]'); await a.waitForTimeout(800); await paste(a, 'image')
await a.waitForFunction(() => document.querySelectorAll('.prose img[src]').length === 2, null, { timeout: 20000 }); ok('dán hai ảnh liền nhau không đè nhau')
// In cả môn từ danh sách đã lọc, dùng lại hai trang có đủ các khối vừa soạn.
await a.evaluate(() => {
  const doc = editor.extensionManager.extensions.find((e) => e.name === 'collaboration').options.document
  doc.getMap('board:demo').set('rect', { type: 'rectangle', x: 0, y: 0, width: 160, height: 90, seed: 12, version: 1, versionNonce: 3, index: 'a0' })
  editor.commands.insertContentAt(editor.state.doc.content.size, { type: 'board', attrs: { bid: 'demo' } })
})
// Bảng sau hai ảnh lớn chỉ được dựng khi cuộn tới gần. Bảng trống cũng có biểu tượng SVG.
const drawing = '.board-pic > svg[role="img"] path'
const board = a.locator('.board-block[data-board="demo"]')
await board.scrollIntoViewIfNeeded()
await board.locator(drawing).first().waitFor()
await a.click('#tags .tag >> nth=-1')
await a.fill('dialog input[name=subject]', 'Vật lý'); await a.keyboard.press('Enter')
await a.waitForSelector('#tags .subject:has-text("Vật lý")'); await a.click('#crumb a')
await a.waitForSelector('#list .doc:has-text("Đạo hàm")')
const titles = ['Ôn tập chương 3', 'Đạo hàm']
assert.deepEqual(await a.locator('#list .doc a b').allTextContents(), titles)
await a.click('#filter [data-tag="thi"]')
await a.waitForFunction(() => document.querySelectorAll('#list .doc').length === 1)
await a.evaluate(() => { window.savedPrint = window.print; window.printCalls = 0; window.print = () => { window.printCalls++ }; document.documentElement.dataset.theme = 'dark' })
await a.click('#export-subject')
assert.equal(await a.inputValue('dialog[open] select[name=paper]'), 'A4')
await a.click('dialog[open] .primary')
await a.waitForFunction(() => window.printCalls === 1)
await a.emulateMedia({ media: 'print' })
const book = a.locator('#subject-print')
assert.equal(await book.locator('header h1').textContent(), 'Vật lý')
assert.match(await book.locator('header').textContent(), /2 trang.*Ngày xuất/)
assert.deepEqual(await book.locator('section a').allTextContents(), titles)
assert.deepEqual(await book.locator('article > h2').allTextContents(), titles.map((s, i) => (i + 1) + '. ' + s))
assert.ok(await book.locator('article').evaluateAll((els) => els.every((el) => getComputedStyle(el).breakBefore === 'page')))
assert.equal(await book.evaluate((el) => getComputedStyle(el).backgroundColor), 'rgb(255, 255, 255)')
assert.equal(await a.isVisible('#app'), false)
for (const sel of ['.katex', 'table', '[data-kind=def]', '[data-type=card-q]', '[data-type=card-a]', 'pre code', drawing]) assert.ok(await book.locator(sel).count(), sel)
assert.ok(await book.locator('img').evaluateAll((imgs) => imgs.length >= 3 && imgs.every((img) => img.naturalWidth)))
const pdf = await a.pdf({ preferCSSPageSize: true })
assert.ok((pdf.toString('latin1').match(/\/Type\s*\/Page\b/g) || []).length >= 4)
await a.emulateMedia({ media: 'screen' })
await a.evaluate(() => { window.dispatchEvent(new Event('afterprint')); window.print = window.savedPrint; document.documentElement.dataset.theme = 'light' })
assert.equal(await book.count(), 0); ok('xuất cả môn một lần, đủ bìa, mục lục, trang ghim và các khối')
// xoá: bấm nhanh thì chưa, phải giữ
await a.evaluate(() => { location.hash = '#/all' }); await b.click('nav a[href="#/all"]'); await a.waitForSelector('.doc:has-text("Tích phân")'); await a.click('.doc:has-text("Tích phân") [data-del]'); await a.waitForTimeout(400); await a.click('[data-hold]'); await a.waitForTimeout(400); assert.equal(await a.locator('dialog[open]').count(), 1)
await b.waitForSelector('#list .doc:has-text("Tích phân")')
await a.locator('[data-hold]').hover(); await a.mouse.down(); await a.waitForTimeout(1000); await a.mouse.up()
const deleted = () => !document.querySelector('#list').textContent.includes('Tích phân')
await until(b, deleted, null, 'giữ nút mới xoá, trang biến mất ở B')
// B có thể cập nhật khi A còn đang thu nhỏ dòng vừa xoá. Chỉ chờ hiệu ứng, vẫn bắt lỗi sót lớp phủ.
await a.waitForFunction(deleted, null, { timeout: 5000 })
await a.waitForFunction(() => [...document.querySelectorAll('.leaving')].every((el) => !el.getAnimations().length), null, { timeout: 2000 })
assert.equal(await a.locator('.leaving, .img-wait').count(), 0)
// tắt hiệu ứng: không còn gì chuyển động, chỉ mờ dần
await b.click('#settings'); await b.click('label:has(#motion-switch)'); await b.keyboard.press('Escape'); await b.waitForTimeout(300); await b.click('.brand')
assert.deepEqual(await b.evaluate(() => document.getAnimations().filter((x) => x.effect.getKeyframes().some((k) => (k.transform || 'none') !== 'none' || k.translate)).length), 0); ok('tắt hiệu ứng chuyển động')
await b.click('.brand'); await b.waitForSelector('.docs'); await a.evaluate((h) => { location.hash = h }, page1); await a.waitForSelector('.prose img[src]')
// sáng/tối và ngôn ngữ, nhớ qua lần tải lại
await a.setViewportSize({ width: 1280, height: 860 }); const bg = () => a.evaluate(() => getComputedStyle(document.querySelector('.paper')).backgroundColor)
const light = await bg(); const setting = async (p, sel) => { await p.click('#settings'); await p.click(`label:has(${sel})`); await p.keyboard.press('Escape') }; await setting(a, '#theme'); await a.waitForFunction(() => document.documentElement.dataset.theme === 'dark'); assert.notEqual(await bg(), light); for (const f of [() => a.click('.prose h1'), () => a.keyboard.press('Home'), () => a.keyboard.press('Shift+End')]) { await f(); await a.waitForTimeout(400) }
await a.click('[data-cmd=color]'); await a.click('.sw[data-c="#000000"]')
const lum = (c) => { const [r, g, b] = c.match(/\d+/g).map(Number); return (r * 3 + g * 6 + b) / 10 }
assert.ok(lum(await a.evaluate(() => getComputedStyle(document.querySelector('.prose h1 span')).color)) > 150); ok('chữ tô đen vẫn đọc được trên nền tối')
await shot(a, '8-toi')
await a.click('.brand'); await shot(a, '9a-toi'); await a.click('#settings'); await a.selectOption('#lang', 'en'); await a.waitForSelector('dialog h2:has-text("Settings")'); await shot(a, '9c-cai-dat'); await a.keyboard.press('Escape'); await a.waitForSelector('text=New page'); await shot(a, '9-en-toi')
// ẩn viên trạng thái: chỉ trong Phòng học, nhớ qua lần tải lại
assert.equal(await a.isVisible('#pill'), false); assert.equal(await a.isVisible('#room-dot'), true); await setting(a, '#pill-switch'); assert.equal(await a.isVisible('#pill'), true); assert.equal(await a.isVisible('#room-dot'), false); await setting(a, '#pill-switch'); assert.equal(await a.isVisible('#pill'), false); await a.reload(); await a.waitForSelector('#shelf .book'); assert.equal(await a.isVisible('#pill'), false); ok('viên Bluetooth ẩn sẵn, bật tắt trong Cài đặt, vẫn nhớ')
await a.click('nav a[href="#/room"]'); await a.waitForSelector('#people-list'); await shot(a, '9b-phong-toi')
await a.click('.brand'); await a.waitForSelector('.docs')
await a.reload(); await a.waitForSelector('text=New page'); assert.equal(await a.evaluate(() => document.documentElement.dataset.theme + document.documentElement.lang), 'darken'); ok('nhớ ngôn ngữ và nền tối sau khi tải lại')
await a.click('.doc a[href^="#/d/"]'); await a.waitForSelector('.prose'); await a.click('[data-cmd=more]'); await shot(a, '10-en-menu')
assert.equal(await a.evaluate(() => /[À-ỹđĐ]/.test([...document.querySelectorAll('#side > :not(.me-btn, #side-subjects), .toolbar, .dropdown, .doc-head .icon-btn, .status, .count')].map((e) => e.textContent + e.title + [...e.querySelectorAll('[title]')].map((x) => x.title)).join(''))), false); ok('bản tiếng Anh không sót tiếng Việt')
// Mẫu trang trên hai giao diện, tạo trong môn và từ Tổng quan.
await b.click('.book:has-text("Vật lý")'); await b.click('#templates')
assert.deepEqual(await b.locator('#dropdown button').allTextContents(), ['Trang trắng', 'Ghi chép Cornell', 'Đề cương ôn tập', 'Biên bản họp nhóm', 'Giải bài tập'])
await b.click('#dropdown button:has-text("Cornell")')
await b.waitForSelector('.prose td p[data-hint]'); await b.waitForSelector('.tags .subject:has-text("Vật lý")')
assert.deepEqual(await b.locator('.prose th').allTextContents(), ['Gợi ý', 'Ghi chép'])
const cue = b.locator('.prose td p').first()
const hintText = () => cue.evaluate((el) => getComputedStyle(el, '::before').content)
assert.match(await hintText(), /Từ khoá/)
await b.fill('#title', 'Cornell'); await b.keyboard.press('Enter'); await b.keyboard.type('ABC')
assert.equal(await cue.textContent(), 'ABC'); assert.doesNotMatch(await hintText(), /Từ khoá/)
await b.click('.prose > h2:has-text("Tóm tắt")'); await b.keyboard.press('ArrowDown')
await b.keyboard.press('Control+End'); await b.keyboard.type('ABC XYZ'); await b.keyboard.press('Control+ArrowLeft')
await b.keyboard.type('/mau'); await b.click('.suggest button:has-text("Giải bài tập")')
assert.match(await b.textContent('.prose'), /Tóm tắtABC\s*Đề bàiTóm tắtLời giảiĐáp sốXYZ/)
await b.keyboard.press('Control+End'); await b.keyboard.press('Enter'); await b.keyboard.type('/mau')
await b.click('.suggest button:has-text("Đề cương ôn tập")')
await b.waitForSelector('.prose [data-kind=def]'); await b.waitForSelector('.prose [data-type=flashcard] [data-type=card-a]')
ok('mẫu Cornell trong môn, tự ẩn gợi ý, chèn bài tập giữa dòng và đề cương có thẻ')
await a.keyboard.press('Escape'); await a.click('.brand'); await a.click('#templates')
await a.click('#dropdown button:has-text("Group meeting minutes")'); await a.waitForSelector('.prose li[data-checked=false]')
assert.match(await a.textContent('.prose'), /Meeting date: .*AttendeesDiscussionChecklist/)
await a.click('.prose li[data-checked] input'); await a.waitForSelector('.prose li[data-checked=true]')
ok('biên bản tiếng Anh có danh sách việc đánh dấu được')
console.log(errors.length ? 'LỖI CONSOLE:\n' + [...new Set(errors)].join('\n') : 'Không có lỗi console')
await browser.close(); process.exit(errors.length ? 1 : 0)

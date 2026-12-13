// Ảnh và tệp đính kèm: hai máy giả lập, có mất mẩu. Tự chạy app. node test/tep.mjs [cổng đầu] [thư mục ảnh chụp]
// Bus giả lập, không phải Bluetooth thật. Cần EXE và PLAYWRIGHT_CORE.
import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { freeBase } from './cong.mjs'
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core')
const P = await freeBase(Number(process.argv[2] || 4510), 2); const shots = process.argv[3]; const EXE = process.env.EXE || 'dist/studydocs.exe'
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'sd-tep-')); const kids = new Set(); const errors = []
const A = `http://127.0.0.1:${P}/`; const B = `http://127.0.0.1:${P + 1}/`; const BUS = `ws://127.0.0.1:${P}/busdebug`
const ok = (s) => console.log('OK ', s); const nap = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const run = (...a) => { const k = spawn(EXE, [...a, '--no-open'], { stdio: 'ignore' }); kids.add(k); return k }
const up = async (url) => { for (let i = 0; i < 60; i++) { try { if ((await fetch(url + 'api/info')).ok) return } catch {} await nap(100) } throw new Error('app không chạy ' + url) }
const stop = async (k) => { const gone = new Promise((resolve) => k.once('exit', resolve)); k.kill(); await gone; kids.delete(k) }
const host = async () => { const k = run('--port', P, '--data', T + '/a', '--host', '--debug-bus', '--bus-delay', '18', '--bus-drop', '40'); await up(A); return k }
const guest = async () => { const k = run('--port', P + 1, '--data', T + '/b', '--bus', BUS, '--bus-delay', '18'); await up(B); return k }
const post = (u, b) => fetch(u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) })
const join = async () => { const r = await (await post(B + 'api/join', { id: 'bus' })).json(); assert.ok(r.ok, r.error) }
const inStore = (who, h) => fs.existsSync(`${T}/${who}/.app/tep/${h}`); const sha = (b) => createHash('sha256').update(b).digest('hex')

let browser
try {
  const pa = await host(); let pb = await guest(); await join()
  browser = await chromium.launch({ channel: 'chrome' })
  const open = async (url, name) => {
    const p = await (await browser.newContext({ viewport: { width: 1200, height: 900 }, acceptDownloads: true })).newPage(); p.setDefaultTimeout(60000)
    p.on('pageerror', (e) => errors.push(name + ': ' + e.stack)); p.on('console', (m) => { if (m.type() === 'error' && !/ERR_CONNECTION|WebSocket/.test(m.text())) errors.push(name + ': ' + m.text()) })
    await p.goto(url); await p.fill('#name', name); await p.keyboard.press('Enter'); await p.waitForSelector('h1:has-text("Chào")'); return p
  }
  const until = async (p, fn, arg, what, timeout = 60000) => { await p.waitForFunction(fn, arg, { timeout }).catch(async () => { throw new Error('Hết giờ chờ: ' + what + '\n' + await p.evaluate(() => document.querySelector('.prose')?.innerHTML.slice(0, 1500))) }); ok(what) }
  const shot = async (p, n) => { if (shots) { fs.mkdirSync(shots, { recursive: true }); await p.screenshot({ path: `${shots}/tep-${n}.png` }) } }
  const synced = (p) => p.waitForFunction(() => document.querySelector('#status')?.classList.contains('ok'))
  // ảnh nhiễu màu, nén kiểu gì cũng còn khoảng 100 KB
  const paste = (p, seed = 1, n = 1) => p.evaluate(async ([seed, n]) => {
    const dt = new DataTransfer()
    for (let k = 0; k < n; k++) {
      const c = document.createElement('canvas'); c.width = 1800; c.height = 1200; const x = c.getContext('2d'); const d = x.createImageData(1800, 1200); let r = seed * 7919 + k
      for (let i = 0; i < d.data.length; i += 4) { r = (r * 1103515245 + 12345) & 0x7fffffff; const v = (r >> 8) % 70; d.data[i] = (i / 4 % 1800) / 9 + v; d.data[i + 1] = 110 + v; d.data[i + 2] = i / d.data.length * 180 + v; d.data[i + 3] = 255 }
      x.putImageData(d, 0, 0); dt.items.add(new File([await new Promise((resolve) => c.toBlob(resolve, 'image/png'))], k + '.png', { type: 'image/png' }))
    }
    document.querySelector('.prose').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
  }, [seed, n])
  const pics = (p) => p.evaluate(() => { const out = []; editor.state.doc.descendants((n) => { if (n.type.name === 'image') out.push(n.attrs) }); return out })
  const real = (n) => [...document.querySelectorAll('.prose [data-node=image] img')].filter((i) => i.src.startsWith('blob:') && !i.classList.contains('img-small') && i.complete && i.naturalWidth > 200).length === n

  // ----- A chèn ảnh, B mở trang -----
  const a = await open(A, 'An'); await a.click('#new'); await a.waitForSelector('.prose'); await synced(a); await a.fill('#title', 'Trang ảnh'); await a.keyboard.press('Enter'); await a.keyboard.type('Chữ phải tới trước ảnh'); await a.keyboard.press('Enter')
  await paste(a); await until(a, real, 1, 'A chèn ảnh, hiện ngay ảnh thật')
  const [pic] = await pics(a); assert.ok(pic.src === null && pic.size > 40000 && pic.size < 140000 && pic.thumb.length < 3001 && pic.w >= 700 && Math.abs(pic.w / pic.h - 1.5) < 0.01, JSON.stringify({ ...pic, thumb: pic.thumb.length })); assert.ok(inStore('a', pic.file)); ok(`tài liệu chỉ giữ mã và ảnh nhỏ ${pic.thumb.length} ký tự, ảnh thật ${Math.round(pic.size / 1024)} KB nằm trong kho`)
  await a.keyboard.press('Control+End'); await a.keyboard.press('Enter'); await a.keyboard.type('Dòng cuối')
  const hash = await a.evaluate(() => location.hash); const b = await open(B, 'Bình'); const t0 = Date.now(); await b.evaluate((h) => { location.hash = h }, hash); await b.waitForSelector('.prose')
  await until(b, () => document.querySelector('.prose').textContent.includes('Dòng cuối') && document.querySelector('.prose img.img-small')?.src.startsWith('data:image/'), null, 'B thấy chữ và ảnh nhỏ trước'); const tText = Date.now() - t0
  const box = () => b.evaluate(() => { const r = document.querySelector('.prose [data-node=image] img').getBoundingClientRect(); return [r.width, r.height].map(Math.round) }); const before = await box()
  await until(b, () => document.querySelector('.img-wait .img-bar i')?.style.transform.match(/0\.[1-9]/), null, 'thanh tiến độ chạy trên ảnh'); await shot(b, '1-dang-tai')
  // gõ trong lúc ảnh đang đi
  const lag = []; await a.click('.prose p'); await a.keyboard.press('Control+End')
  // Mất mẩu con trỏ có thể để nhãn tên An nằm giữa g và số dù chữ đã hiện đủ.
  // Chỉ bỏ nhãn trên bản sao, vẫn kiểm tra cả dòng đã vẽ ở B sau từng lần gõ.
  const typed = (s) => [...document.querySelectorAll('.prose p')].some((p) => {
    const copy = p.cloneNode(true)
    for (const label of copy.querySelectorAll('.collaboration-carets__label')) label.remove()
    return copy.textContent.includes(s)
  })
  let line = 'Dòng cuối'
  for (let i = 0; i < 5; i++) {
    const mark = ` g${i}`; line += mark
    const t = Date.now(); await a.keyboard.type(mark); await b.waitForFunction(typed, line); lag.push(Date.now() - t)
  }
  const still = await b.evaluate(() => !!document.querySelector('.prose img.img-small')); assert.ok(still, 'ảnh tới nhanh quá, chưa thử được việc gõ'); console.log(`     chữ tới sau ${tText} ms; gõ trong lúc tải: ${lag.join(', ')} ms`); assert.ok(lag.sort((x, y) => x - y)[2] < 1500); ok( // lấy giá trị giữa: bus cố tình làm rơi 1/40 mẩu, chữ bị rơi thì chờ nhịp đồng bộ 15 giây
    'gõ vẫn nhanh khi ảnh đang tải')
  await until(b, real, 1, 'ảnh thật thay ảnh nhỏ'); const tPic = Date.now() - t0
  assert.deepEqual(await box(), before); ok('khung ảnh không nhảy'); assert.equal(sha(fs.readFileSync(`${T}/b/.app/tep/${pic.file}`)), pic.file); assert.deepEqual((await pics(b))[0], pic); console.log(`     ảnh xong sau ${tPic} ms, tốc độ đo được ${(await (await fetch(B + 'api/info')).json()).status.fileRate} byte/giây`); ok('ảnh ở B đúng mã')
  await b.waitForTimeout(1200); assert.equal(await b.locator('.img-wait').count(), 0)

  // ----- B chèn hai ảnh liền, A nhận; hoàn tác; chép dán -----
  await b.click('.prose p'); await b.keyboard.press('Control+End'); await b.keyboard.press('Enter'); await paste(b, 5, 2); await until(b, real, 3, 'B dán hai ảnh liền nhau')
  await until(a, real, 3, 'A nhận đủ hai ảnh của B'); for (const x of await pics(a)) assert.ok(inStore('a', x.file) && inStore('b', x.file))
  await b.evaluate(() => editor.commands.undo()); await b.evaluate(() => editor.commands.undo()); await until(a, () => document.querySelectorAll('.prose [data-node=image]').length < 3, null, 'hoàn tác việc chèn ảnh'); await b.evaluate(() => { editor.commands.redo(); editor.commands.redo() }); await until(a, real, 3, 'làm lại thì ảnh trở về')
  await b.evaluate(() => { editor.commands.setNodeSelection((() => { let p; editor.state.doc.descendants((n, pos) => { if (p == null && n.type.name === 'image') p = pos }); return p })()); editor.view.focus() })
  await b.keyboard.press('Control+c'); await b.evaluate(() => editor.commands.focus('end')); await b.keyboard.press('Control+v'); await until(b, real, 4, 'chép ảnh rồi dán trong app'); assert.equal((await pics(b)).filter((x) => x.file === pic.file).length, 2)

  // ----- Đứt giữa chừng -----
  const big = Buffer.alloc(220_000); for (let i = 0, r = 9; i < big.length; i++) { r = (r * 1103515245 + 12345) & 0x7fffffff; big[i] = r >> 11 }
  const up1 = await (await fetch(A + 'api/files', { method: 'POST', body: big })).json(); assert.deepEqual(up1, { ok: true, hash: sha(big), size: big.length })
  await a.evaluate(({ hash, size }) => editor.commands.insertContentAt(editor.state.doc.content.size, { type: 'file', attrs: { file: hash, name: 'mau.bin', size } }), up1)
  await synced(a)
  const want = () => post(`${B}api/files/${up1.hash}/want`, { size: big.length, now: true }); const have = async () => (await (await fetch(B + 'api/info')).json()).status.files.find((f) => f.hash === up1.hash)
  await want(); let h0; for (let i = 0; i < 400 && !((h0 = await have())?.have > 60_000); i++) await nap(100)
  assert.equal(h0.state, 'run'); assert.ok(h0.rate > 0 && h0.have < big.length)
  await fetch(`${B}api/files/${up1.hash}/want`, { method: 'DELETE' }); await nap(3500); const h1 = (await have()).have; await nap(2000); assert.deepEqual([(await have()).have, (await have()).state], [h1, 'stop']); ok('dừng tải')
  await stop(pb); pb = await guest(); await join(); await want(); await nap(300); const h2 = await have(); assert.ok(h2.have >= h1, `${h2.have} < ${h1}`); ok(`tắt app giữa chừng, mở lại vẫn còn ${Math.round(h1 / 1024)} KB đã tải`)
  for (let i = 0; i < 900 && !inStore('b', up1.hash); i++) await nap(100); assert.equal(sha(fs.readFileSync(`${T}/b/.app/tep/${up1.hash}`)), up1.hash); ok('tải tiếp tới hết, đúng mã')
  for (const bad of ['..%2f..%2fa', 'A'.repeat(64), 'abc']) assert.ok((await fetch(A + 'api/files/' + bad)).status >= 400); assert.equal((await fetch(A + 'api/files/' + '0'.repeat(64))).status, 404); assert.equal((await post(`${A}api/files/${'0'.repeat(64)}/want`, { size: 65 << 20 })).status, 409); assert.equal((await fetch(A + 'api/files', { method: 'POST', body: '' })).status, 409); ok('mã sai, cỡ sai bị từ chối')

  // ----- Trang cũ: ảnh nằm trong tài liệu -----
  await b.waitForFunction(() => document.querySelector('#status')?.classList.contains('ok')); await a.evaluate(() => { location.hash = '#/all' }); await a.click('#new'); await a.waitForSelector('.prose'); await synced(a); await a.fill('#title', 'Trang cũ')
  const old = await a.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = 400; c.height = 300; const x = c.getContext('2d'); const d = x.createImageData(400, 300); for (let i = 0; i < d.data.length; i++) d.data[i] = i % 4 === 3 ? 255 : Math.random() * 255; x.putImageData(d, 0, 0)
    const url = c.toDataURL('image/png'); const ydoc = editor.extensionManager.extensions.find((e) => e.name === 'collaboration').options.document; window.seen = 0
    editor.commands.insertContent([{ type: 'paragraph', content: [{ type: 'text', text: 'trước ảnh cũ' }] }, { type: 'image', attrs: { src: url, alt: 'cũ' } }, { type: 'paragraph', content: [{ type: 'text', text: 'sau ảnh cũ' }] }]); return { url, id: location.hash.slice(4), size: url.length, v: ydoc.clientID }
  })
  await b.evaluate((id) => { location.hash = '#/d/' + id }, old.id) // hai máy cùng mở, cùng chuyển
  const raw = Buffer.from(old.url.split(',')[1], 'base64')
  for (const p of [a, b]) await until(p, (h) => { const l = []; editor.state.doc.descendants((n) => { if (n.type.name === 'image') l.push(n.attrs) }); return l.length === 1 && l[0].file === h && !l[0].src && l[0].alt === 'cũ' && l[0].w === 400 }, sha(raw), 'ảnh cũ tự chuyển ra kho, không mất, không nhân đôi', 90000)
  await until(b, real, 1, 'B vẫn xem được ảnh đó'); assert.ok(inStore('a', sha(raw)) && inStore('b', sha(raw)))
  await a.evaluate(() => editor.commands.undo()); assert.equal((await pics(a)).length, 0); await a.evaluate(() => editor.commands.redo()); await a.waitForTimeout(1500); assert.deepEqual((await pics(a)).map((x) => [x.file, x.src]), [[sha(raw), null]]); ok('việc chuyển không nằm trong lịch sử hoàn tác')
  // Hai app lưu theo nhịp riêng. A đã lưu không có nghĩa là B đã kịp ghi lần đầu.
  const sizes = () => ['a', 'b'].map((w) => fs.statSync(`${T}/${w}/${old.id}.ydoc`, { throwIfNoEntry: false })?.size)
  const compact = (n) => n > 0 && n < 12000
  for (let i = 0; i < 50 && !sizes().every(compact); i++) await nap(200)
  const [sa, sb] = sizes(); console.log(`     trước ${old.size} ký tự, file .ydoc còn ${sa} và ${sb} byte`); assert.ok(compact(sa) && compact(sb)); ok('file tài liệu nhỏ lại')

  // ----- Lịch sử: mốc kiểu cũ vẫn xem và khôi phục được, không báo khác nhau oan -----
  await a.click('[data-menu=file]'); await a.click('.dd-item:has-text("Lịch sử")'); await a.click('#mark-now'); await a.click('[data-at]:has-text("bạn đánh dấu")'); await a.waitForSelector('#old img[src^="blob:"]'); assert.equal(await a.locator('#old .changed').count(), 0); ok('lịch sử hiện ảnh trong kho'); await a.click('.history [data-close]'); await a.waitForTimeout(300)

  // ----- Xuất có ảnh thật -----
  await until(b, real, 1, 'B hiện lại ảnh sau khi A làm lại')
  assert.deepEqual((await pics(b)).map((x) => [x.file, x.src]), [[sha(raw), null]])
  const save = async (p, name) => { await p.click('[data-menu=file]'); const [d] = await Promise.all([p.waitForEvent('download'), p.click(`.dd-item:has-text("${name}")`)]); return fs.readFileSync(await d.path(), 'utf8') }
  const html = await save(b, 'HTML'); const md = await save(b, 'Markdown'); const b64 = raw.toString('base64'); assert.ok(html.includes(b64) && !html.includes('data-file')); assert.ok(md.includes(`](data:image/png;base64,${b64})`)); ok('HTML và Markdown nhúng ảnh thật')
  // ảnh không máy nào có: nói rõ, cho chọn ảnh nhỏ
  const lone = sha(Buffer.from('khong ai co')); await a.evaluate(([f, thumb]) => editor.commands.insertContentAt(editor.state.doc.content.size, { type: 'image', attrs: { file: f, size: 5000, thumb, w: 300, h: 200 } }), [lone, pic.thumb])
  await until(a, () => [...document.querySelectorAll('.img-wait button')].some((x) => !x.hidden), null, 'ảnh không ai có: hiện nút Tải lại'); await shot(a, '2-khong-co')
  await a.click('[data-menu=file]'); await a.click('.dd-item:has-text("HTML")'); await a.waitForSelector('dialog:has-text("1 ảnh chưa tải xong")'); await shot(a, '3-hoi-xuat'); const [d] = await Promise.all([a.waitForEvent('download'), a.click('dialog .btn.primary')]); const part = fs.readFileSync(await d.path(), 'utf8'); assert.ok(part.includes(b64) && part.includes(pic.thumb) && part.includes('chưa tải xong ảnh thật')); ok('xuất với ảnh nhỏ thì ghi rõ')

  // ----- Nút lỗi không giữ bàn phím, không chặn các cập nhật khác -----
  await a.evaluate(() => { location.hash = '#/all' }); await a.click('#new'); await a.waitForSelector('.prose'); await synced(a)
  await b.evaluate((h) => { location.hash = h }, await a.evaluate(() => location.hash))
  await b.waitForSelector('.prose'); await synced(b)
  const broken = sha(Buffer.from('bản đúng'))
  fs.writeFileSync(`${T}/b/.app/tep/${broken}`, 'bản hỏng')
  const slow = Buffer.concat([fs.readFileSync(`${T}/a/.app/tep/${pic.file}`), big])
  const upload = await (await fetch(A + 'api/files', { method: 'POST', body: slow })).json()
  for (const [tag, attrs, label] of [
    ['inline', { src: 'data:image/png;base64,!!!' }, 'Ảnh bị lỗi'],
    ['decode', { src: 'data:image/png;base64,YWJj' }, 'Ảnh bị lỗi'],
    ['hash', { file: broken, size: 12 }, 'Ảnh bị lỗi'],
    ['absent', { file: sha(Buffer.from('missing')), size: 100 }, 'Ảnh chưa tải được'],
    ['resume', { file: upload.hash, size: upload.size }, 'Ảnh chưa tải được']
  ]) {
    await a.evaluate(([tag, attrs]) => {
      const img = { type: 'image', attrs: { ...attrs, alt: tag, w: 360, h: 240 } }
      const p = { type: 'paragraph' }
      editor.commands.insertContentAt(editor.state.doc.content.size, [p, img, p, img, p, img, p])
    }, [tag, attrs])
    const frames = b.locator(`.prose [data-node=image]:has(img[alt="${tag}"]) .img-wait:not(.done)`)
    await frames.nth(2).getByText(label, { exact: true }).waitFor()
    assert.equal(await frames.nth(2).getByRole('status').textContent(), label)
    if (tag === 'resume') {
      await b.waitForFunction(async h => (await (await fetch('/api/info')).json()).status.files.some(f => f.hash === h && f.have > 0 && f.have < f.size), upload.hash)
      assert.ok((await post(B + 'api/leave', {})).ok)
    }
    for (const side of ['before', 'after']) {
      await b.evaluate(([tag, side]) => {
        let at
        editor.state.doc.descendants((n, pos) => { if (at == null && n.attrs.alt === tag) at = pos })
        editor.commands.setTextSelection(side === 'before' ? at - 1 : at + 2)
        editor.view.focus()
      }, [tag, side])
      await b.keyboard.type(side + tag)
    }
    const oldFrame = await frames.first().elementHandle()
    await frames.first().getByRole('button', { name: 'Thử tải lại' }).click()
    assert.ok(await oldFrame.evaluate(el => !el.isConnected))
    await frames.first().getByText(label, { exact: true }).waitFor()
    const [chooser] = await Promise.all([b.waitForEvent('filechooser'), frames.first().getByRole('button', { name: 'Thay ảnh' }).click()])
    await chooser.setFiles({ name: 'thay.png', mimeType: 'image/png', buffer: raw })
    await b.waitForFunction(tag => document.querySelector(`.prose img[alt="${tag}"]`)?.src.startsWith('blob:'), tag)
    await frames.first().getByRole('button', { name: 'Xoá' }).click()
    if (tag === 'resume') {
      await join()
      await b.waitForSelector(`.prose img[data-file="${upload.hash}"][src^="blob:"]:not(.img-small)`)
    } else {
      await frames.last().getByText(label, { exact: true }).click()
      await b.keyboard.press(tag === 'inline' ? 'Backspace' : 'Delete')
    }
    await until(a, tag => {
      const text = editor.getText(); let count = 0
      editor.state.doc.descendants(n => { if (n.attrs.alt === tag) count++ })
      return text.includes('before' + tag) && text.includes('after' + tag) && count === (tag === 'resume' ? 2 : 1)
    }, tag, tag + ' sửa hai phía, thay và xoá đúng ảnh, máy kia nhận đủ')
  }

  // ----- File HTML mở thẳng làm khách: nhận ảnh, rồi gửi ảnh của mình -----
  const c = await open(pathToFileURL('dist/StudyDocs.html') + '?bus=' + BUS, 'Chi'); await c.click('nav a[href="#/room"]'); await c.click('[data-a=ble]'); await c.waitForSelector('[data-a=leave]')
  await c.evaluate((h) => { location.hash = h }, hash); await until(c, real, 4, 'file HTML mở thẳng tải đủ ảnh')
  await c.click('.prose p'); await c.keyboard.press('Control+End'); await c.keyboard.press('Enter'); await paste(c, 11); await until(c, real, 5, 'C chèn ảnh'); const mine = (await pics(c)).at(-1)
  await c.evaluate(() => { location.hash = '#/all' }); await c.waitForSelector('.prose', { state: 'detached' })
  await b.evaluate((h) => { location.hash = h }, hash); await until(b, real, 5, 'B nhận ảnh của C qua chủ phòng'); assert.equal(sha(fs.readFileSync(`${T}/a/.app/tep/${mine.file}`)), mine.file); await shot(b, '4-du-anh')
  await c.reload(); await c.evaluate((h) => { location.hash = h }, hash); await until(c, real, 5, 'mở lại file HTML, chưa vào phòng, ảnh vẫn còn trong trình duyệt')

  // ----- Tìm chữ trong PDF -----
  const fake = sha(Buffer.from('pdf')); assert.ok((await (await post(`${A}api/files/${fake}/text`, { pages: ['mở đầu', 'giao thoa ánh sáng'] })).json()).ok)
  assert.deepEqual([...new Set(errors)], []); await stop(pa); ok('không có lỗi console')
} catch (e) { console.log('HỎNG', e); console.log(errors.join('\n')); process.exitCode = 1 } finally {
  await browser?.close(); for (const k of kids) k.kill(); await nap(500); if (!process.env.KEEP) fs.rmSync(T, { recursive: true, force: true }); else console.log(T)
}

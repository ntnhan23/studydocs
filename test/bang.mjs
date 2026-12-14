// Bảng vẽ: hai máy cùng vẽ, khối trong trang, chép dán, lịch sử, xuất. Bus giả lập, không phải Bluetooth thật.
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { styles, laserPixels } from './bang-ve.mjs'
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core')
const [A, B, shots] = process.argv.slice(2); const br = await chromium.launch({ channel: 'chrome' }); const errors = []
const ok = (s) => console.log('OK ', s)
const open = async (url, name) => { const p = await (await br.newContext({ viewport: { width: 1240, height: 820 }, acceptDownloads: true, permissions: ['clipboard-read', 'clipboard-write'] })).newPage(); p.setDefaultTimeout(30000); p.on('pageerror', (e) => errors.push(e.stack)); p.on('request', (r) => { if (!/^(data|blob|ws):/.test(r.url()) && !r.url().startsWith(url)) errors.push('MẠNG ' + r.url()) }); await p.addInitScript(() => { localStorage['studydocs-carets'] ??= '{"on":true,"off":[]}' }); await p.goto(url); await p.fill('#name', name); await p.keyboard.press('Enter'); await p.click('nav a[href="#/all"]'); return p }
const until = async (p, fn, arg, what) => { await p.waitForFunction(fn, arg, { timeout: 60000 }).catch(() => { throw new Error('Hết giờ chờ: ' + what) }); ok(what) }
const line = async (p, pts) => { await p.mouse.move(...pts[0]); await p.mouse.down(); for (const q of pts.slice(1)) await p.mouse.move(...q, { steps: 5 }); await p.mouse.up(); await p.waitForTimeout(150) }
const live = (p) => p.evaluate(() => board.getSceneElements().map((e) => `${e.type} ${Math.round(e.x)} ${Math.round(e.y)} ${e.text || e.points?.length || ''}`).sort())
const same = async (a, b, n, what) => { await until(b, (n) => window.board?.getSceneElements().length === n, n, what); await a.waitForTimeout(600); assert.deepEqual(await live(a), await live(b)) }
const shot = (p, n) => shots && p.screenshot({ path: `${shots}/bang-${n}.png` })
const a = await open(A, 'An'); const b = await open(B, 'Bình')
const checkTool = async (type, pen = null) => {
  await a.waitForFunction((type) => board.getAppState().activeTool.type === type, type)
  const state = await a.evaluate(() => {
    const s = board.getAppState()
    const buttons = [...document.querySelectorAll('.pens button')]
    const luminance = (rgb) => rgb.match(/\d+/g).slice(0, 3).reduce((sum, n, i) => {
      const x = n / 255
      return sum + [0.2126, 0.7152, 0.0722][i] * (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)
    }, 0)
    return {
      tools: [...document.querySelectorAll('input[name=editor-current-shape]:checked')].map(x => x.dataset.testid),
      buttons: buttons.map(x => [x.dataset.pen, x.getAttribute('aria-pressed')]),
      lit: buttons.filter(x => getComputedStyle(x).backgroundColor === 'rgb(255, 216, 77)').map(x => x.dataset.pen),
      contrast: buttons.map(x => {
        const css = getComputedStyle(x)
        const fg = luminance(css.color); const bg = luminance(css.backgroundColor)
        return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05)
      }),
      style: [s.currentItemStrokeColor, s.currentItemStrokeWidth, s.currentItemOpacity]
    }
  })
  assert.deepEqual(state.tools, ['toolbar-' + type])
  if (type === 'eraser') pen = 'eraser'
  assert.deepEqual(state.buttons, [...Object.keys(styles), 'eraser', 'laser'].map(k => [k, String(k === pen)]))
  assert.deepEqual(state.lit, pen ? [pen] : [])
  assert.ok(state.contrast.every(x => x >= 4.5))
  if (styles[pen]) assert.deepEqual(state.style, styles[pen])
}
const pick = async (key) => { await a.click(`[data-pen="${key}"]`); await checkTool('freedraw', key) }
const tool = async (type, pen) => { await a.click(`label:has(input[data-testid="toolbar-${type}"])`); await checkTool(type, pen) }
const stroke = (p, id) => p.evaluate(id => {
  const e = board.getSceneElements().find(e => e.id === id)
  return [e.type, e.strokeColor, e.strokeWidth, e.opacity, ...[e.x, e.y, ...e.points.flat()].map(x => Math.round(x * 10))]
}, id)
async function quickPens () {
  for (const theme of ['light', 'dark']) {
    await a.evaluate(theme => { document.documentElement.dataset.theme = theme }, theme)
    await a.waitForFunction(theme => board.getAppState().theme === theme, theme)
    for (const type of ['selection', 'hand', 'rectangle', 'arrow', 'text', 'eraser']) {
      await pick('felt'); await tool(type); await tool('freedraw', 'felt')
    }
    await pick('highlighter'); await tool('hand'); await tool('freedraw', 'highlighter')
    await tool('arrow'); await tool('freedraw', 'ballpoint')
    await pick('highlighter')
    await pick('highlighter')
    const width = a.locator('.pen-popup [name=width]')
    await width.fill('7.5')
    await a.waitForFunction(() => board.getAppState().currentItemStrokeWidth === 7.5)
    await width.fill('20'); await checkTool('freedraw', 'highlighter')
    await tool('arrow'); await tool('freedraw', 'ballpoint')
    for (const [key, type] of [['1', 'selection'], ['r', 'rectangle'], ['5', 'arrow'], ['t', 'text'], ['0', 'eraser'], ['7', 'freedraw'], ['h', 'hand'], ['p', 'freedraw']]) {
      await a.keyboard.press(key); await checkTool(type, type === 'freedraw' ? 'ballpoint' : null)
    }
    await pick('ballpoint')
    await a.click('.pen-popup [data-color="#2176da"]')
    await a.waitForFunction(() => document.querySelector('[data-pen=ballpoint][aria-pressed=true]') && board.getAppState().currentItemStrokeColor !== '#2a2470')
    await a.click('.pen-popup [data-color="#2a2470"]'); await a.keyboard.press('Escape')
    await checkTool('freedraw', 'ballpoint'); await tool('selection'); await tool('freedraw', 'ballpoint')
    await pick('felt'); await pick('felt'); await width.fill('1'); await width.fill('6'); await checkTool('freedraw', 'felt')
    const opacity = a.locator('.pen-popup [name=opacity]')
    await pick('ballpoint'); await pick('ballpoint'); await opacity.press('ArrowLeft')
    await a.waitForFunction(() => board.getAppState().currentItemOpacity === 99)
    await opacity.press('ArrowRight'); await checkTool('freedraw', 'ballpoint')
    await a.keyboard.press('Escape')
    let y = theme === 'light' ? 295 : 400
    for (const key of Object.keys(styles)) {
      if (key !== 'ballpoint') await pick(key)
      await pick(key)
      const panel = await a.locator('.pen-popup').evaluate(el => [
        el.querySelector('[aria-pressed=true]').dataset.color,
        el.querySelector('[name=width]').valueAsNumber,
        el.querySelector('[name=opacity]').valueAsNumber
      ])
      assert.deepEqual(panel, styles[key])
      await a.keyboard.press('Escape')
      const n = await a.evaluate(() => board.getSceneElements().length)
      await a.mouse.move(480, y); await a.mouse.down(); await a.mouse.move(600, y + 20, { steps: 6 })
      const id = await a.evaluate(() => board.getAppState().newElement?.id)
      assert.ok(id)
      const liveStroke = await stroke(a, id)
      assert.deepEqual(liveStroke.slice(0, 4), ['freedraw', ...styles[key]])
      assert.ok(liveStroke.length > 8)
      await a.mouse.move(720, y, { steps: 6 }); await a.mouse.up()
      await checkTool('freedraw', key)
      const done = await stroke(a, id)
      assert.deepEqual(done.slice(0, liveStroke.length), liveStroke)
      assert.deepEqual(done.slice(-2), [2400, 0])
      assert.equal(await a.evaluate(() => board.getSceneElements().length), n + 1)
      await b.waitForFunction(id => board.getSceneElements().some(e => e.id === id), id)
      assert.deepEqual(await stroke(b, id), done)
      y += 50
    }
    ok('năm kiểu bút, thanh công cụ, phím tắt, thuộc tính và nét đồng bộ trên nền ' + theme)
  }
  await a.evaluate(() => { document.documentElement.dataset.theme = 'light' })
}
// ----- Bảng trắng nguyên trang -----
await a.click('#new-board'); await a.waitForSelector('.excalidraw canvas'); await a.fill('#title', 'Sơ đồ chung'); await a.keyboard.press('Enter')
await b.click('.doc a:has-text("Sơ đồ chung")'); await b.waitForSelector('.excalidraw canvas'); ok('B mở bảng trắng của A'); await a.waitForTimeout(1200)
await checkTool('freedraw', 'ballpoint')
await line(a, [[560, 380], [620, 330], [680, 400], [760, 340]]); await same(a, b, 1, 'nét của A hiện ở B')
await Promise.all([line(a, [[560, 500], [700, 520]]), line(b, [[800, 500], [900, 560]])]); await same(a, b, 3, 'hai người vẽ cùng lúc, không mất nét nào'); await same(b, a, 3, 'A cũng đủ ba nét')
await b.click('[data-testid="toolbar-text"]', { force: true }); await b.mouse.click(600, 620); await b.keyboard.type('Ánh sáng'); await b.keyboard.press('Escape'); await same(b, a, 4, 'chữ tiếng Việt của B sang A')
await a.mouse.move(900, 350); await a.mouse.move(930, 380); await until(b, () => [...board.getAppState().collaborators.values()].some((c) => c.username === 'An'), null, 'B thấy con trỏ của A trên bảng'); await shot(b, 'chung')
// A xoá một nét bằng tẩy trong lúc B dời nét khác
await a.click('[data-testid="toolbar-eraser"]', { force: true }); await line(a, [[630, 490], [640, 530]]); await same(a, b, 3, 'tẩy ở A, mất ở B')
await a.keyboard.press('Control+z'); await same(a, b, 4, 'A hoàn tác, nét trở lại ở B')
const quiet = await a.evaluate(async () => { let n = 0; const off = editor.extensionManager.extensions.find((e) => e.name === 'collaboration').options.document; const f = () => n++; off.on('update', f); await new Promise((r) => setTimeout(r, 3000)); off.off('update', f); return n }); assert.equal(quiet, 0); ok('không ai vẽ thì không gửi gì')
// tìm thấy chữ trên bảng
await a.waitForTimeout(2500); await a.keyboard.press('Control+k'); await a.waitForSelector('.finder'); await a.keyboard.type('anh sang'); await until(a, () => document.querySelector('#found mark'), null, 'Ctrl+K tìm thấy chữ trên bảng'); await a.keyboard.press('Escape')
await a.click('[data-menu=file]'); const [png] = await Promise.all([a.waitForEvent('download'), a.click('.dd-item:has-text("PNG")')]); assert.ok(fs.statSync(await png.path()).size > 3000); ok('tải bảng thành PNG')
await quickPens()
// ----- Khối bảng vẽ giữa trang -----
await a.click('.board-view #doc-back'); await a.waitForSelector('#banner h1:has-text("Thư viện")')
await b.keyboard.press('Alt+ArrowLeft'); await b.waitForSelector('#banner h1:has-text("Thư viện")')
ok('quay lại từ bảng trắng'); await a.click('#new'); await a.waitForSelector('.prose'); await until(a, () => document.querySelector('#status').classList.contains('ok'), null, 'trang chữ'); await a.waitForTimeout(400); await a.fill('#title', 'Trang có bảng'); await a.keyboard.press('Enter')
await a.keyboard.type('Trước bảng'); await a.keyboard.press('Enter'); await a.keyboard.type('/bang ve'); await a.waitForTimeout(300); await a.keyboard.press('Enter'); await a.waitForSelector('.board-full .excalidraw canvas'); await a.waitForTimeout(500)
await line(a, [[500, 400], [700, 300], [800, 450]]); await shot(a, 'phong-to')
await b.click('.doc a:has-text("Trang có bảng")'); await until(b, () => document.querySelector('.board-block svg[role=img] path'), null, 'B thấy hình trong trang mà không cần mở bảng')
await b.click('.board-block .btn', { force: true }); await b.waitForSelector('.board-full .excalidraw canvas')
await b.waitForFunction(() => window.board?.getSceneElements().length === 1)
await a.click('.board-full .pen-laser'); await a.waitForSelector('.laser-active')
await line(a, [[470, 540], [860, 540]])
await laserPixels(b, 900)
await a.click('.board-full .pen-ballpoint'); await laserPixels(b, 0, 0)
assert.equal((await live(a)).length, 1)
await checkTool('freedraw', 'ballpoint'); await quickPens()
await b.click('.board-full header .btn'); await b.waitForSelector('.board-full', { state: 'detached' })
await a.click('.board-full header .btn'); await a.waitForSelector('.board-full', { state: 'detached' }); await until(a, () => document.querySelector('.board-block svg[role=img] path'), null, 'đóng bảng, hình nằm trong trang')
assert.equal(await a.evaluate(() => editor.getText().includes('Trước bảng') && document.activeElement.closest('.prose') != null), true); await shot(a, 'trong-trang')
await b.click('.board-block .btn', { force: true }); await b.waitForSelector('.board-full .excalidraw canvas'); await b.waitForTimeout(500); await b.click('.board-full [data-testid="toolbar-rectangle"]', { force: true }); await line(b, [[850, 520], [1000, 600]]); const size = () => a.evaluate(() => document.querySelectorAll('.board-block svg[role=img] path').length); const n0 = await size(); await b.click('.board-full header .btn'); await a.waitForFunction((n) => document.querySelectorAll('.board-block svg[role=img] path').length > n, n0); ok('B vẽ thêm trong khối, trang của A tự cập nhật')
// chép cả trang rồi dán: bảng dán ra là bản riêng
await a.evaluate(() => editor.commands.focus('end')); await a.keyboard.press('Control+a'); await a.keyboard.press('Control+c'); await a.evaluate(() => editor.commands.focus('end')); await a.keyboard.press('Control+v')
await until(a, () => { const b = [...document.querySelectorAll('.board-block')]; return b.length === 2 && b[0].dataset.board !== b[1].dataset.board && b.every((x) => x.querySelector('svg[role=img] path')) }, null, 'dán bảng ra một bản riêng, đủ hình')
// xuất có kèm hình
await a.click('[data-menu=file]'); const [md] = await Promise.all([a.waitForEvent('download'), a.click('.dd-item:has-text("Markdown")')]); assert.ok(fs.readFileSync(await md.path(), 'utf8').match(/data:image\/svg\+xml;base64,/g).length === 2)
await a.click('[data-menu=file]'); const [html] = await Promise.all([a.waitForEvent('download'), a.click('.dd-item:has-text("HTML")')]); assert.ok(fs.readFileSync(await html.path(), 'utf8').match(/<svg/g).length === 2); ok('file Markdown và HTML kèm hình của bảng')
// lịch sử: đánh dấu, vẽ thêm, khôi phục
await a.click('[data-menu=file]'); await a.click('.dd-item:has-text("Lịch sử")'); await a.click('#mark-now'); await a.waitForSelector('[data-at]'); await a.click('.history [data-close]'); await a.waitForTimeout(300)
const count = () => a.evaluate(() => document.querySelectorAll('.board-block:first-of-type svg[role=img] path, .board-block svg[role=img] path').length); const before = await count()
await a.hover('.board-block >> nth=0'); await a.click('.board-block .btn >> nth=0'); await a.waitForSelector('.board-full .excalidraw canvas'); await a.waitForTimeout(500); await line(a, [[450, 650], [600, 700]]); await a.click('.board-full header .btn'); await a.waitForFunction((n) => document.querySelectorAll('.board-block svg[role=img] path').length > n, before)
await a.click('[data-menu=file]'); await a.click('.dd-item:has-text("Lịch sử")'); await a.click('[data-at]:has-text("bạn đánh dấu")'); await a.waitForSelector('#old .changed svg'); await shot(a, 'lich-su'); await a.hover('#restore'); await a.mouse.down(); await a.waitForTimeout(1000); await a.mouse.up()
await a.waitForFunction((n) => document.querySelectorAll('.prose .board-block svg[role=img] path').length === n, before); ok('khôi phục trang thì bảng cũng về như cũ')
assert.deepEqual([...new Set(errors)], []); await br.close()

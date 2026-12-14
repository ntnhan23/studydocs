// node test/bang-ve.mjs <URL máy chủ> <URL máy khách> [thư mục ảnh]
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

export const styles = {
  ballpoint: ['#2a2470', 2, 100], fountain: ['#000000', 3.5, 100], pencil: ['#45494f', 1.5, 70],
  felt: ['#c8102e', 6, 100], highlighter: ['#ffd84d', 20, 38]
}

// Đếm phần đỏ của chấm và vệt, bỏ qua nhãn tên và nền bảng.
export const laserPixels = (page, min, max = Infinity) => page.waitForFunction(([min, max]) => {
  const canvas = document.querySelector('.board-laser')
  const { width, height } = canvas
  const data = canvas.getContext('2d').getImageData(0, 0, width, height).data
  let n = 0
  for (let i = 0; i < data.length; i += 4) {
    if (data[i] > 210 && data[i + 1] < 130 && data[i + 2] < 150 && data[i + 3] > 100) n++
  }
  return n >= min && n <= max
}, [min, max], { polling: 80, timeout: 5000 })

export async function checkTray (a, b, shots) {
  const button = k => a.locator('[data-pen=' + k + ']')
  const panel = a.locator('.panelColumn')
  const tab = a.locator('.board-tab')
  const popup = a.locator('.pen-popup')
  const width = panel.locator('input[type=range][name=width]')
  const opacity = panel.locator('input[type=range][data-testid=opacity]')
  const sliders = async () => {
    await width.waitFor()
    await opacity.waitFor()
    assert.equal(await a.locator('label:has([data-testid^="strokeWidth-"]):visible, [data-testid^="strokeWidth-"]:visible').count(), 0)
    assert.equal(await panel.locator('output').textContent(), await width.inputValue() + ' px')
  }
  const noPanel = async () => {
    await panel.waitFor({ state: 'hidden' })
    await tab.waitFor({ state: 'hidden' })
    assert.equal(await a.locator('.erase-panel:visible, .selected-shape-actions:visible, .App-mobile-menu:visible').count(), 0)
  }
  const dragWidth = async fraction => {
    await width.scrollIntoViewIfNeeded()
    const r = await width.boundingBox()
    await a.mouse.move(r.x + r.width / 4, r.y + r.height / 2)
    await a.mouse.down()
    await a.mouse.move(r.x + r.width * fraction, r.y + r.height / 2, { steps: 6 })
    await a.mouse.up()
    const value = Number(await width.inputValue())
    assert.ok(value > 4)
    assert.equal(await panel.locator('output').textContent(), value + ' px')
    return value
  }
  const tool = type => a.click('label:has([data-testid=toolbar-' + type + '])')
  const pressed = async key => {
    await a.waitForFunction(k => {
      const lit = [...document.querySelectorAll('.pen[aria-pressed=true]')]
      return k ? lit.length === 1 && lit[0].dataset.pen === k : !lit.length
    }, key)
    if (key) await noPanel()
  }
  const check = async (key, expected = styles[key]) => {
    await pressed(key)
    assert.deepEqual(await a.evaluate(() => {
      const s = board.getAppState()
      return [s.activeTool.type, s.currentItemStrokeColor, s.currentItemStrokeWidth, s.currentItemOpacity]
    }), ['freedraw', ...expected])
  }
  const line = async (page, x, y, u, v) => {
    await page.mouse.move(x, y); await page.mouse.down()
    await page.mouse.move(u, v, { steps: 10 }); await page.mouse.up()
  }
  const elements = page => page.evaluate(() => board.getSceneElements().map(e =>
    [e.id, e.type, e.strokeColor, e.strokeWidth, e.opacity, ...[e.x, e.y, e.width, e.height].map(n => Math.round(n * 10))]).sort())
  const same = async n => {
    for (const p of [a, b]) await p.waitForFunction(n => board.getSceneElements().length === n, n)
    assert.deepEqual(await elements(b), await elements(a))
  }
  const size = async expected => {
    await a.mouse.move(600, 460)
    await a.waitForFunction(expected => document.querySelector('.pen-ring').getBoundingClientRect().width === expected, expected)
  }
  await check('ballpoint')
  await button('laser').click(); await pressed('laser')
  await button('laser').click()
  assert.equal(await popup.locator('[data-color]').count(), 6)
  assert.equal(await popup.locator('input').count(), 0)
  await popup.locator('[data-color]').last().click()
  assert.equal(await popup.locator('[data-color]').last().getAttribute('aria-pressed'), 'true')
  await popup.locator('[data-color]').first().click()
  await button('laser').click()
  await a.mouse.move(490, 450); await laserPixels(a, 10, 500)
  await line(a, 490, 450, 820, 490)
  await laserPixels(a, 900)
  await a.keyboard.press('Escape'); await laserPixels(a, 0, 0)
  await a.keyboard.press('Control+z'); await same(0)
  await button('ballpoint').click(); await check('ballpoint')
  assert.deepEqual(await a.locator('.pens button').evaluateAll(list => list.map(el => el.dataset.pen)), [...Object.keys(styles), 'eraser', 'laser'])
  await panel.waitFor({ state: 'hidden' })
  for (const theme of ['light', 'dark']) {
    await a.evaluate(theme => { document.documentElement.dataset.theme = theme }, theme)
    await tool('rectangle'); await pressed(null)
    for (const width of [1280, 1000, 960, 800]) {
      await a.setViewportSize({ width, height: 820 })
      await panel.waitFor({ state: width >= 1000 ? 'visible' : 'hidden' })
      const tray = await a.locator('.pens').boundingBox()
      const tools = await a.locator('.App-toolbar').first().boundingBox()
      assert.ok(tray.x + tray.width <= width && (tools.x + tools.width <= tray.x || tools.y + tools.height <= tray.y))
      if (shots) await a.screenshot({ path: `${shots}/khay-${theme}-${width}.png` })
    }
    await a.setViewportSize({ width: 1280, height: 820 })
    await panel.waitFor()
    await button('ballpoint').click(); await panel.waitFor({ state: 'hidden' })
  }
  // Năm nét cạnh nhau, nét cuối đi qua bút bi. Kiểm cả thứ tự lớp sau khi mở lại.
  const inspect = page => page.evaluate(() => board.getSceneElements().map(e => [
    e.customData?.pen, e.type, e.strokeColor, e.strokeWidth, e.opacity, e.simulatePressure,
    e.simulatePressure ? !e.pressures.length : e.pressures.length === e.points.length && e.pressures.every(p => p === 0)
  ]))
  const expected = ['highlighter', 'ballpoint', 'fountain', 'pencil', 'felt'].map(k =>
    [k, 'freedraw', ...styles[k], k === 'fountain', true])
  for (const [i, k] of Object.keys(styles).entries()) {
    if (i) await button(k).click()
    await check(k)
    const y = 305 + i * 65
    await a.mouse.move(440, y); await a.mouse.down()
    await a.mouse.move(520, y - 25, { steps: 15 })
    await a.mouse.move(670, y + 20, { steps: 5 })
    await a.mouse.move(820, y, { steps: 18 })
    if (k === 'highlighter') await a.mouse.move(785, 275, { steps: 16 })
    await a.mouse.up()
    await same(i + 1)
  }
  for (const p of [a, b]) assert.deepEqual(await inspect(p), expected)
  for (const theme of ['light', 'dark']) {
    await a.evaluate(theme => { document.documentElement.dataset.theme = theme }, theme)
    await a.waitForFunction(theme => board.getAppState().theme === theme, theme)
    if (shots) await a.screenshot({ path: `${shots}/nam-net-${theme}.png` })
  }
  await b.reload(); await b.waitForSelector('.pens'); await same(5)
  assert.deepEqual(await inspect(b), expected)
  await b.mouse.move(510, 420); await b.mouse.move(610, 420, { steps: 24 })
  await a.waitForFunction(() => board.getAppState().collaborators.size > 0)
  await button('laser').click(); await pressed('laser')
  await panel.waitFor({ state: 'hidden' })
  await a.mouse.move(460, 440); await laserPixels(b, 10, 500)
  await line(a, 460, 440, 870, 440)
  await a.mouse.move(460, 510); await a.mouse.down()
  await a.mouse.move(870, 510, { steps: 24 })
  await a.waitForTimeout(1750) // giữ yên vẫn còn nguyên cả hai nét
  await laserPixels(b, 1800)
  if (shots) for (const theme of ['light', 'dark']) {
    await a.evaluate(theme => { document.documentElement.dataset.theme = theme }, theme)
    await a.waitForFunction(theme => board.getAppState().theme === theme, theme)
    await a.screenshot({ path: `${shots}/laser-${theme}.png` })
  }
  await a.mouse.up()
  await a.waitForTimeout(900)
  await laserPixels(b, 1800)
  await laserPixels(b, 10, 500) // vệt đã mờ hết, chấm vẫn theo con trỏ
  await a.keyboard.press('Escape'); await laserPixels(b, 0, 0)
  await same(5)
  await button('ballpoint').click(); await check('ballpoint')
  for (let n = 4; n >= 0; n--) {
    await a.keyboard.press('Control+z'); await same(n)
  }
  await button('ballpoint').click()
  await popup.locator('[name=width]').fill('3.5')
  await check('ballpoint', [styles.ballpoint[0], 3.5, 100])
  await popup.locator('[name=width]').fill('2')
  await a.keyboard.press('Escape')
  for (const k in styles) {
    if (k !== 'ballpoint') await button(k).click()
    await check(k)
  }
  await button('highlighter').press('Enter')
  await popup.waitFor()
  await popup.locator('input[name=width]').fill('11')
  await popup.locator('input[name=opacity]').fill('43')
  await noPanel()
  await popup.locator('[data-color="#2176da"]').click()
  assert.equal((await popup.locator('.pen-sample').boundingBox()).width, 11)
  await a.keyboard.press('Escape'); await popup.waitFor({ state: 'hidden' })
  const chosen = ['#2176da', 11, 43]
  await check('highlighter', chosen)
  await tool('rectangle'); await panel.waitFor()
  await tab.click(); await panel.waitFor({ state: 'hidden' })
  await a.reload(); await a.waitForSelector('.pens')
  await tool('rectangle'); await panel.waitFor({ state: 'hidden' })
  await tab.click(); await panel.waitFor()
  await button('felt').click(); await check('felt')
  await button('highlighter').click(); await check('highlighter', chosen)
  await size(11)
  const zoom = async value => {
    await a.evaluate(value => board.updateScene({ appState: { zoom: { value } } }), value)
    await a.waitForFunction(value => board.getAppState().zoom.value === value, value)
  }
  await zoom(2); await size(22); await zoom(1)
  await button('highlighter').click(); await popup.waitFor()
  // Điểm đặt bút nằm trong vùng thanh độ đậm nhạt khi bảng thuộc tính mở.
  assert.ok(await a.evaluate(() => document.elementFromPoint(420, 430)?.matches('canvas')))
  await line(a, 420, 430, 780, 430)
  await popup.waitFor({ state: 'hidden' })
  await check('highlighter', chosen); await same(1)
  await noPanel()
  await tool('selection')
  await a.mouse.click(600, 430)
  await sliders()
  assert.equal(await width.inputValue(), '11')
  assert.equal(await opacity.inputValue(), '43')
  assert.equal(await panel.locator('.color-picker__top-picks:visible').count(), 1)
  assert.equal(await panel.evaluate(el => [...el.children].filter(c => c.getClientRects().length).length), 4)
  await tool('text'); await opacity.waitFor()
  assert.deepEqual((await elements(b))[0].slice(1, 5), ['freedraw', ...chosen])
  for (const type of ['ellipse', 'diamond', 'line', 'arrow', 'rectangle']) {
    await tool(type); await sliders()
  }
  const drawn = await dragWidth(0.4)
  await line(a, 520, 390, 680, 470); await same(2)
  const rect = (await elements(b)).find(e => e[1] === 'rectangle')
  assert.equal(rect[3], drawn)
  await tool('selection')
  await a.mouse.click(600, 390)
  await a.waitForFunction(id => board.getAppState().selectedElementIds[id], rect[0])
  await sliders()
  assert.equal(Number(await width.inputValue()), drawn)
  const edited = await dragWidth(0.75)
  assert.notEqual(edited, drawn)
  await b.waitForFunction(([id, w]) => board.getSceneElements().some(e => e.id === id && e.strokeWidth === w), [rect[0], edited])
  await same(2)
  await button('eraser').click(); await pressed('eraser')
  await button('eraser').click()
  await popup.locator('[value=part]').check()
  await popup.locator('[name=width]').fill('40')
  await noPanel()
  await a.keyboard.press('Escape'); await size(40)
  await line(a, 600, 350, 600, 520); await same(3)
  const parts = (await elements(b)).filter(e => e[1] === 'freedraw').sort((l, r) => l[5] - r[5])
  assert.equal(parts.length, 2)
  assert.equal(parts[1][5] - parts[0][5] - parts[0][7], 400)
  for (const p of parts) assert.deepEqual(p.slice(2, 5), chosen)
  await a.keyboard.press('Control+z'); await same(2)
  await button('eraser').click(); await popup.locator('[value=whole]').check()
  await a.keyboard.press('Escape')
  await line(a, 640, 365, 640, 401); await same(1)
  assert.equal((await elements(b))[0][1], 'freedraw')
  await button('felt').click(); await b.click('[data-pen=highlighter]')
  // A đang mở bảng thuộc tính của bút lông ở bên trái: vẽ ngoài vùng bảng đó
  await Promise.all([line(a, 700, 560, 960, 560), line(b, 500, 610, 740, 610)])
  await same(3)
  for (const key of ['felt', 'highlighter']) assert.ok((await elements(b)).some(e => styles[key].every((v, i) => e[i + 2] === v)))

  await a.click('#page-lock')
  await b.waitForSelector('.board-locked .pen-laser')
  assert.equal(await b.locator('.pens button:visible').count(), 1)
  await b.click('.pen-laser')
  await b.waitForSelector('.laser-active')
  await b.waitForFunction(() => board.getAppState().viewModeEnabled)
  await line(b, 480, 480, 850, 480)
  await laserPixels(b, 900); await laserPixels(a, 900); await same(3)
  await b.keyboard.press('Escape'); await laserPixels(a, 0, 0)
  await a.click('#page-lock')
}

async function checkArrows (a, b) {
  const tool = type => a.click('label:has([data-testid=toolbar-' + type + '])')
  const drag = async (x, y, u, v) => {
    await a.mouse.move(x, y); await a.mouse.down()
    await a.mouse.move(u, v, { steps: 10 }); await a.mouse.up()
  }
  // Xoá những gì bước khay bút để lại; vẽ hình ở bên phải để bảng thuộc tính bên trái không che.
  await tool('selection'); await a.mouse.click(700, 700); await a.keyboard.press('Control+a'); await a.keyboard.press('Delete')
  await b.waitForFunction(() => board.getSceneElements().length === 0)
  const before = 0
  for (const x of [520, 880]) {
    await tool('rectangle')
    await drag(x, 230, x + 140, 330)
  }
  await b.waitForFunction(n => board.getSceneElements().filter(e => e.type === 'rectangle').length === n + 2, before)
  await tool('selection')
  await a.mouse.move(660, 280)
  await a.waitForSelector('.board-dots circle.hot')
  await a.mouse.down(); await a.mouse.move(887, 280, { steps: 8 })
  assert.equal(await a.locator('.board-dots circle.hot').count(), 2)
  await a.keyboard.press('Escape'); await a.mouse.up()
  assert.equal(await a.evaluate(() => board.getSceneElements().some(e => e.type === 'arrow')), false)
  await drag(660, 280, 887, 280)

  // So cả liên kết hai chiều lẫn vị trí đầu cuối trong hệ toạ độ của bảng.
  const linked = async (page, oldX = null) => {
    const result = await page.waitForFunction(oldX => {
      const els = board.getSceneElements()
      const arrow = els.find(e => e.type === 'arrow')
      const [left, right] = els.filter(e => e.type === 'rectangle' && e.y < 360).sort((a, b) => a.x - b.x)
      if (!arrow || !right || arrow.startBinding?.elementId !== left.id || arrow.endBinding?.elementId !== right.id ||
          ![left, right].every(el => el.boundElements?.some(ref => ref.id === arrow.id && ref.type === 'arrow'))) return
      const x = arrow.x + arrow.points.at(-1)[0]; const y = arrow.y + arrow.points.at(-1)[1]
      if (oldX !== null && x < oldX + 60) return
      if (Math.abs(x - right.x) > 4 || Math.abs(y - right.y - right.height / 2) > 4) return
      return [arrow.id, left.id, right.id, Math.round(x), Math.round(y)]
    }, oldX)
    return result.jsonValue()
  }
  // Cùng mũi tên, cùng hai hình; toạ độ đầu cuối được làm tròn nên cho lệch 2px.
  const same = (x, y) => { assert.deepEqual(x.slice(0, 3), y.slice(0, 3)); assert.ok(Math.abs(x[3] - y[3]) <= 2 && Math.abs(x[4] - y[4]) <= 2, JSON.stringify([x, y])) }
  const first = await linked(a)
  same(await linked(b), first)
  await a.keyboard.press('Control+z')
  for (const page of [a, b]) await page.waitForFunction(id =>
    !board.getSceneElements().some(e => e.id === id || e.boundElements?.some(ref => ref.id === id)), first[0])
  await a.keyboard.press('Control+Shift+z')
  for (const page of [a, b]) same(await linked(page), first)
  await drag(915, 230, 1005, 230)
  same(await linked(b, first[3]), await linked(a, first[3]))
  await a.click('[data-pen=ballpoint]')
  await a.mouse.move(660, 280)
  assert.equal(await a.locator('.board-dots circle').count(), 0)
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core')
  const [A, B, shots] = process.argv.slice(2)
  const br = await chromium.launch({ channel: 'chrome' })
  const errors = []
  const open = async (url, name) => {
    const p = await br.newPage({ viewport: { width: 1280, height: 820 } })
    p.on('pageerror', e => errors.push(e.stack))
    // Con trỏ của người khác mặc định ẩn; bài thử này cần thấy nên bật sẵn.
    await p.addInitScript(() => { localStorage['studydocs-carets'] ??= '{"on":true,"off":[]}' }); 
    await p.goto(url); await p.fill('#name', name); await p.keyboard.press('Enter'); await p.click('nav a[href="#/all"]')
    return p
  }
  try {
    const a = await open(A, 'An'); const b = await open(B, 'Bình')
    const title = 'Khay bút ' + Date.now()
    await a.click('#new-board'); await a.waitForSelector('.pens'); await a.fill('#title', title); await a.keyboard.press('Enter')
    await b.locator('.doc a').filter({ hasText: title }).click(); await b.waitForSelector('.pens')
    await checkTray(a, b, shots)
    await checkArrows(a, b)
    assert.deepEqual(errors, [])
    console.log('OK khay bút, bảng thuộc tính, con trỏ, tẩy và đồng bộ')
  } finally { await br.close() }
}

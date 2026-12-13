// node test/bang-ve.mjs <URL máy chủ> <URL máy khách> [thư mục ảnh]
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

export const styles = {
  ballpoint: ['#2a2470', 2, 100], fountain: ['#000000', 3.5, 100], pencil: ['#45494f', 1.5, 70],
  felt: ['#c8102e', 6, 100], highlighter: ['#ffd84d', 20, 38]
}

export async function checkTray (a, b, shots) {
  const button = k => a.locator('[data-pen=' + k + ']')
  const panel = a.locator('.panelColumn')
  const tab = a.locator('.board-tab')
  const popup = a.locator('.pen-popup')
  const width = panel.locator('input[type=range][name=width]')
  const opacity = panel.locator('input[type=range][data-testid=opacity]')
  const sliders = async (eraser = false) => {
    await width.waitFor()
    if (!eraser) await opacity.waitFor()
    assert.equal(await a.locator('label:has([data-testid^="strokeWidth-"]):visible, [data-testid^="strokeWidth-"]:visible').count(), 0)
    assert.equal(await panel.locator('output').textContent(), await width.inputValue() + ' px')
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
  await a.mouse.move(490, 450); await a.mouse.down()
  await a.mouse.move(620, 490, { steps: 24 })
  await b.waitForFunction(() => [...board.getAppState().collaborators.values()].some(c => c.pointer?.tool === 'laser' && c.button === 'down'))
  await a.mouse.up()
  await b.waitForFunction(() => [...board.getAppState().collaborators.values()].some(c => c.pointer?.tool === 'laser' && c.button === 'up'))
  await same(5)
  await button('ballpoint').click(); await check('ballpoint')
  for (let n = 4; n >= 0; n--) {
    await a.keyboard.press('Control+z'); await same(n)
  }
  await tab.click(); await sliders()
  await width.fill('3.5')
  await check('ballpoint', [styles.ballpoint[0], 3.5, 100])
  await width.fill('2')
  for (const k in styles) {
    if (k !== 'ballpoint') await button(k).click()
    await check(k)
  }
  await sliders()
  const highlightWidth = await dragWidth(0.65)
  await check('highlighter', [styles.highlighter[0], highlightWidth, 38])
  await button('highlighter').press('Enter')
  await popup.waitFor()
  assert.equal(Number(await popup.locator('[name=width]').inputValue()), highlightWidth)
  await popup.locator('input[name=width]').fill('11')
  await popup.locator('input[name=opacity]').fill('43')
  assert.equal(await width.inputValue(), '11')
  assert.equal(await opacity.inputValue(), '43')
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
  await opacity.waitFor()
  assert.equal(await opacity.inputValue(), '43')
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
  await sliders(true)
  await tab.click(); await panel.waitFor({ state: 'hidden' })
  await tab.click(); await sliders(true)
  const diameter = await dragWidth(0.6)
  await size(diameter)
  await button('eraser').click()
  assert.equal(Number(await popup.locator('[name=width]').inputValue()), diameter)
  await popup.locator('[value=part]').check()
  await popup.locator('[name=width]').fill('40')
  assert.equal(await width.inputValue(), '40')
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
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core')
  const [A, B, shots] = process.argv.slice(2)
  const br = await chromium.launch({ channel: 'chrome' })
  const errors = []
  const open = async (url, name) => {
    const p = await br.newPage({ viewport: { width: 1280, height: 820 } })
    p.on('pageerror', e => errors.push(e.stack))
    await p.goto(url); await p.fill('#name', name); await p.keyboard.press('Enter'); await p.click('nav a[href="#/all"]')
    return p
  }
  try {
    const a = await open(A, 'An'); const b = await open(B, 'Bình')
    const title = 'Khay bút ' + Date.now()
    await a.click('#new-board'); await a.waitForSelector('.pens'); await a.fill('#title', title); await a.keyboard.press('Enter')
    await b.locator('.doc a').filter({ hasText: title }).click(); await b.waitForSelector('.pens')
    await checkTray(a, b, shots)
    assert.deepEqual(errors, [])
    console.log('OK khay bút, bảng thuộc tính, con trỏ, tẩy và đồng bộ')
  } finally { await br.close() }
}

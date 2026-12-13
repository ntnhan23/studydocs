// Tô màu hình khi nét dày: cả ba kiểu tô phải thấy rõ màu trên bảng, và máy kia nhận đúng màu, kiểu tô.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core')
const [A, B] = process.argv.slice(2)
const br = await chromium.launch({ channel: 'chrome' })
const open = async (url, name) => {
  const p = await br.newPage({ viewport: { width: 1280, height: 820 } })
  await p.goto(url); await p.fill('#name', name); await p.keyboard.press('Enter'); await p.click('nav a[href="#/all"]')
  return p
}
try {
  const a = await open(A, 'An'); const b = await open(B, 'Bình')
  const title = 'Tô màu ' + Date.now()
  await a.click('#new-board'); await a.waitForSelector('.pens'); await a.fill('#title', title); await a.keyboard.press('Enter')
  await b.locator('.doc a').filter({ hasText: title }).click(); await b.waitForSelector('.pens')
  const tool = t => a.click('label:has([data-testid=toolbar-' + t + '])')
  // Lấy độ dày lớn như khi vừa dùng bút dày, rồi chọn màu tô hồng trên bảng thuộc tính.
  await tool('rectangle')
  await a.evaluate(() => board.updateScene({ appState: { currentItemStrokeWidth: 8.1, currentItemRoughness: 2 } }))
  await a.locator('.panelColumn [title*="#ffc9c9" i], .panelColumn [aria-label*="#ffc9c9" i]').first().click()
  const shapes = []
  let x = 300
  for (const fill of ['hachure', 'cross-hatch', 'solid']) {
    await a.evaluate(f => board.updateScene({ appState: { currentItemFillStyle: f } }), fill)
    for (const type of ['rectangle', 'ellipse', 'diamond']) {
      await tool(type)
      await a.mouse.move(x, 250); await a.mouse.down(); await a.mouse.move(x + 90, 330, { steps: 5 }); await a.mouse.up()
      shapes.push([type, fill, x]); x += 0
      x += 100
    }
  }
  await a.keyboard.press('Escape'); await a.waitForTimeout(400)
  const els = await a.evaluate(() => board.getSceneElements().map(e => [e.id, e.type, e.backgroundColor, e.fillStyle]))
  assert.equal(els.length, 9)
  for (const [k, [type, fill]] of shapes.entries()) assert.deepEqual(els[k].slice(1), [type, '#ffc9c9', fill])
  // Đếm điểm hồng ở giữa từng hình trên ảnh chụp bảng.
  const counts = await a.evaluate(xs => {
    const c = [...document.querySelectorAll('.board-host canvas')].find(c => c.classList.contains('static')) || document.querySelector('.board-host canvas')
    const g = c.getContext('2d'); const r = c.getBoundingClientRect(); const k = c.width / r.width
    return xs.map(x => {
      const d = g.getImageData((x + 25 - r.x) * k, (270 - r.y) * k, 40 * k, 40 * k).data; let n = 0
      for (let i = 0; i < d.length; i += 4) if (d[i] > 230 && d[i + 1] > 170 && d[i + 1] < 220 && d[i + 2] > 170 && d[i + 2] < 220) n++
      return n / (d.length / 4)
    })
  }, shapes.map(s => s[2]))
  for (const [k, n] of counts.entries()) assert.ok(n > 0.08, `${shapes[k][0]} ${shapes[k][1]} chỉ có ${(n * 100).toFixed(1)}% màu tô`)
  await b.waitForFunction(ids => ids.every(([id, , bg, fill]) => board.getSceneElements().some(e => e.id === id && e.backgroundColor === bg && e.fillStyle === fill)), els)
  console.log('OK tô màu ba kiểu khi nét dày, máy kia nhận đúng')
} finally { await br.close() }

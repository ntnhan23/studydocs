// node test/hep.mjs <url app chạy riêng, chưa tạo phòng> [thư mục ảnh]
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { rawPdf } from './pdf-mau.mjs'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core')
const [, , url, shots = process.env.SHOTS] = process.argv
const errors = []
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const pdf = rawPdf([
  '<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Count 1/Kids[3 0 R]>>',
  '<</Type/Page/Parent 2 0 R/MediaBox[0 0 420 300]/Contents 4 0 R>>',
  ['', '0.2 0.4 0.6 rg 50 50 320 200 re f']
])

async function run (width, theme, lang) {
  const p = await browser.newPage({ viewport: { width, height: 800 }, colorScheme: theme })
  const id = [width, theme, lang].join('-')
  p.on('pageerror', e => errors.push(id + ' ' + e.message))
  await p.addInitScript(lang => {
    localStorage['studydocs-lang'] = lang
    localStorage['studydocs-motion'] = 'off'
  }, lang)
  await p.goto(url)
  const check = async name => {
    await p.evaluate(() => document.fonts.ready)
    const issues = await p.evaluate(() => {
      const problems = []
      if (document.documentElement.scrollWidth > innerWidth) problems.push('document ' + document.documentElement.scrollWidth)
      // Trang và khung soạn thảo cuộn độc lập với document.
      for (const el of document.querySelectorAll('#view, #side, .canvas, .doc-head, .toolbar, .cover, dialog[open], .dropdown, .pdf-full header, .pdf-find')) {
        const r = el.getBoundingClientRect()
        if (!r.width || getComputedStyle(el).visibility === 'hidden') continue
        if (r.left < -1 || r.right > innerWidth + 1 || el.scrollWidth > el.clientWidth + 1) {
          problems.push((el.id || el.className) + ' ' + el.scrollWidth + '/' + el.clientWidth)
        }
      }
      return problems
    })
    const label = id + '-' + name
    if (issues.length) errors.push(label + ' ' + issues.join(', '))
    if (shots) await p.screenshot({ path: join(shots, label + '.png'), animations: 'disabled' })
  }
  const mobile = width <= 900
  const screen = async (name, selector, doc = false) => {
    await p.waitForSelector(selector)
    await check(name + (mobile ? '-thu' : '-mo'))
    if (mobile) {
      await p.click(doc ? '#fold' : '#open-side')
      await p.waitForSelector('.side-open #side')
      await check(name + '-mo')
      await p.click('#shade')
    } else if (doc) {
      await p.click('#side-fold')
      await p.waitForSelector('#app.folded')
      await check(name + '-thu')
      await p.click('#fold')
      await p.waitForSelector('#app:not(.folded)')
    }
  }
  const dialog = async (button, name) => {
    await p.click(button)
    await p.waitForSelector('dialog[open]')
    await check(name)
    await p.keyboard.press('Escape')
    await p.waitForSelector('dialog[open]', { state: 'hidden' })
  }
  const go = hash => p.evaluate(h => { location.hash = h }, hash)
  await p.waitForSelector('#name')
  await check('chao')
  await dialog('#new', 'dat-ten')
  await p.fill('#name', 'Nguyễn Minh Anh')
  await p.keyboard.press('Enter')
  await p.waitForSelector('#name', { state: 'hidden' })
  await p.click('#add-subject')
  await p.fill('dialog input', 'Vật lý và ứng dụng ' + id)
  await check('them-mon')
  await p.keyboard.press('Enter')
  await screen('mon', '.cover')
  await p.click('#recolor')
  await p.waitForSelector('.sw')
  await check('doi-mau')
  await p.keyboard.press('Escape')
  await p.click('#new')
  await p.waitForSelector('.prose')
  await p.waitForSelector('#status.ok', { state: 'attached' })
  await p.fill('#title', 'Điện trường và từ trường')
  await p.keyboard.press('Enter')
  await p.keyboard.type('Bài tập chương 3')
  await screen('soan', '.toolbar', true)
  await dialog('#tags .tag:last-child', 'mon-the')
  await p.click('[data-menu=file]')
  await p.waitForSelector('.dropdown')
  await check('tuy-chon')
  await p.keyboard.press('Escape')
  await p.locator('.paper').evaluate((el, bytes) => {
    const dataTransfer = new DataTransfer()
    dataTransfer.items.add(new File([new Uint8Array(bytes)], 'Điện trường và từ trường.pdf', { type: 'application/pdf' }))
    el.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }))
  }, [...pdf])
  await p.click('.file-block [data-act=open]')
  await p.waitForSelector('.pdf-sheet canvas')
  await check('pdf')
  await p.keyboard.press('Control+f')
  await p.waitForSelector('.pdf-find input')
  await check('pdf-tim')
  await p.click('.pdf-done')
  await go('#/room')
  await screen('phong', '[data-a=host]')
  await dialog('[data-a=host]', 'tao-phong')
  await go('#/on-tap')
  await screen('on-tap', '#review')
  await go('#/all')
  await screen('thu-vien', '#list .doc')
  await go('#/')
  await screen('tong-quan', '#hello')
  if (mobile) await p.click('#open-side')
  await dialog('#settings', 'cai-dat')
  await p.click('#new-board')
  await screen('bang', '.excalidraw canvas', true)
  await p.close()
  console.log('Đã rà', id)
}

try {
  for (const width of [950, 800, 900]) {
    for (const theme of ['light', 'dark']) {
      for (const lang of ['vi', 'en']) await run(width, theme, lang)
    }
  }
  assert.deepEqual(errors, [])
} finally { await browser.close() }

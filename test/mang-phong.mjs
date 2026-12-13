// Hai app --data riêng, --debug-bus và --bus như test/all.sh, chưa tạo phòng.
// node test/mang-phong.mjs http://127.0.0.1:... http://127.0.0.1:...
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE)
const [A, B] = process.argv.slice(2)
const br = await chromium.launch({ channel: 'chrome' })
const open = async (url, name) => {
  const p = await br.newPage({ locale: 'vi', reducedMotion: 'reduce' })
  p.setDefaultTimeout(45000)
  await p.goto(url)
  await p.fill('#name', name)
  await p.keyboard.press('Enter')
  await p.waitForSelector('#new')
  return p
}
const room = (p) => p.click('nav a[href="#/room"]')
const join = async (p) => {
  await room(p)
  await p.click('[data-a=scan]')
  await p.click('[data-join]')
  await p.waitForSelector('[data-a=take]:enabled')
}
const list = async (p) => {
  await p.click('nav a[href="#/all"]')
  await p.waitForFunction(() => document.querySelectorAll('#list .doc').length === 3)
  return p.locator('#list .doc a').evaluateAll((as) => as.map((a) => a.hash).sort())
}
const page = (p, title) => p.locator('#list .doc a').filter({ hasText: title }).click()
try {
  const maker = await br.newPage()
  await maker.setContent('<h1>StudyDocs PDF 123</h1>')
  const pdf = (await maker.pdf()).toString('base64')
  await maker.close()
  const a = await open(A, 'An')
  for (const title of ['Bài chữ', 'Bài ảnh', 'Bài PDF']) {
    await a.click('.brand')
    await a.click('#new')
    await a.waitForSelector('.prose')
    await a.waitForFunction(() => document.querySelector('#status')?.classList.contains('ok'))
    await a.fill('#title', title)
    await a.keyboard.press('Enter')
    await a.keyboard.type('ghi chu cua An')
    await a.keyboard.press('Enter')
    if (title === 'Bài chữ') continue
    await a.evaluate(async (pdf) => {
      const dt = new DataTransfer()
      if (pdf) dt.items.add(new File([Uint8Array.from(atob(pdf), (s) => s.charCodeAt(0))], 'so.pdf', { type: 'application/pdf' }))
      else {
        const c = document.createElement('canvas')
        c.width = 720
        c.height = 480
        c.getContext('2d').fillRect(20, 20, 400, 300)
        dt.items.add(new File([await new Promise((resolve) => c.toBlob(resolve))], 'anh.png', { type: 'image/png' }))
      }
      document.querySelector('.prose').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
    }, title === 'Bài PDF' ? pdf : '')
    await a.waitForSelector(title === 'Bài PDF' ? '.file-block[data-state=ready]' : '.prose img[src^="blob:"]')
  }
  const ids = await list(a)
  assert.equal(new Set(ids).size, 3)
  await room(a)
  await a.click('[data-a=host]')
  await a.click('dialog[open] button.primary')
  await a.waitForSelector('[data-a=leave]')
  const b = await open(B, 'Bình')
  await join(b)
  await b.click('[data-a=take]')
  await b.waitForSelector('#take progress')
  await b.waitForFunction(() => document.querySelector('#take p').textContent.includes('Đã lưu cả phòng (3/3 trang, 2/2 tệp)'))
  await b.click('[data-a=leave]')
  await b.waitForSelector('[data-a=scan]')
  assert.deepEqual(await list(b), ids)
  await b.waitForFunction(() => document.querySelectorAll('#list .origin').length === 3)
  const label = await b.innerText('#filter [data-origin]')
  assert.match(label, /^Từ phòng .+/)
  await b.click('#filter [data-origin]')
  assert.deepEqual(await b.locator('#list .origin').allInnerTexts(), Array(3).fill(label))
  await page(b, 'Bài ảnh')
  await b.waitForFunction(() => [...document.querySelectorAll('.prose img')].some((i) => i.src.startsWith('blob:') && i.naturalWidth > 200))
  await list(b)
  await page(b, 'Bài PDF')
  await b.click('.file-block [data-act=open]')
  await b.waitForSelector('.pdf-sheet canvas')
  await b.waitForSelector('.textLayer span:has-text("StudyDocs")')
  await b.keyboard.press('Escape')
  await list(b)
  await page(b, 'Bài chữ')
  await b.click('.prose p:has-text("ghi chu cua An")')
  await b.keyboard.press('End')
  await b.keyboard.type(' sua khi roi')
  await b.waitForSelector('.prose p:has-text("sua khi roi")')
  await list(b)
  await list(a)
  await page(a, 'Bài chữ')
  await a.waitForSelector('.prose p:has-text("ghi chu cua An")')
  await join(b)
  await a.waitForSelector('.prose p:has-text("sua khi roi")')
  assert.deepEqual(await list(a), ids)
  assert.deepEqual(await list(b), ids)
  console.log('Đã giữ đủ trang, nhãn, ảnh và PDF, gộp được sửa đổi ngoài phòng.')
} finally {
  await br.close()
}

// node test/dua-vao-phong.mjs URL_CHỦ URL_KHÁCH (máy khách cấu hình --bus)
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { rawPdf } from './pdf-mau.mjs'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core')
const [A, B] = process.argv.slice(2)
const browser = await chromium.launch({ channel: 'chrome' })
const errors = []
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const subject = 'Vật lý ' + randomUUID().slice(0, 8)
const titles = ['Quang học', 'Cơ học'].map(x => x + ' ' + subject)
const photo = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
const pdf = rawPdf(['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Count 1/Kids[3 0 R]>>',
  '<</Type/Page/Parent 2 0 R/MediaBox[0 0 360 400]/Contents 4 0 R/Resources<<>>>>',
  ['', '20 20 100 100 re f']])
async function open (url, name) {
  const p = await browser.newPage({ locale: 'vi' })
  p.setDefaultTimeout(45000); p.on('pageerror', e => errors.push(e.stack))
  await p.goto(url); await p.fill('#name', name); await p.keyboard.press('Enter')
  await p.click('nav a[href="#/all"]')
  return p
}
const docs = async url => (await (await fetch(new URL('/api/docs', url))).json()).filter(d => d.subject === subject)
const original = async id => {
  const r = await fetch(new URL('/api/docs/' + id + '/local', B))
  assert.ok(r.ok)
  return sha(Buffer.from(await r.arrayBuffer()))
}
async function until (check) {
  for (let i = 0; i < 150; i++) {
    if (await check()) return
    await new Promise(resolve => setTimeout(resolve, 300))
  }
  assert.fail(check.toString())
}
try {
  await fetch(new URL('/api/leave', B), { method: 'POST' })
  const a = await open(A, 'An'); const b = await open(B, 'Bình')
  const [chooser] = await Promise.all([b.waitForEvent('filechooser'), b.click('#import')])
  await chooser.setFiles(titles.map((name, i) => ({
    name: name + '.md', mimeType: 'text/markdown',
    buffer: Buffer.from('---\nsubject: "' + subject + '"\ntags: [thi]\n---\nNội dung ' + i + ' **đậm** $x^2$')
  })))
  await b.click('.doc a:has-text("' + titles[0] + '")')
  await b.waitForSelector('#status.ok', { state: 'attached' })
  await b.evaluate(([png, pdf]) => {
    const dataTransfer = new DataTransfer()
    for (const [base64, name, type] of [[png, 'hinh.png', 'image/png'], [pdf, 'bai.pdf', 'application/pdf']]) {
      dataTransfer.items.add(new File([Uint8Array.from(atob(base64), c => c.charCodeAt(0))], name, { type }))
    }
    document.querySelector('.paper').dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }))
  }, [photo.toString('base64'), pdf.toString('base64')])
  await b.waitForFunction(() => editor.getJSON().content.some(n => n.type === 'image' && n.attrs.file))
  await b.waitForSelector('.file-block[data-state=ready]')
  const image = await b.evaluate(() => editor.getJSON().content.find(n => n.type === 'image').attrs.file)
  await b.click('nav a[href="#/room"]')
  // Chờ đóng cả hai trang mà bộ nhập Markdown vừa tạo ở nền.
  await until(async () => (await docs(B)).filter(d => d.online === 0).length === 2)
  await b.click('[data-a=scan]'); await b.click('[data-join]')
  const group = b.locator('#room-pages fieldset').filter({ hasText: subject })
  await group.locator('legend input').check()
  assert.equal(await group.locator('[data-page]:checked').count(), 2)
  const ids = (await docs(B)).map(d => d.id)
  assert.equal(ids.length, 2)
  const before = await Promise.all(ids.map(original))
  await b.click('#send-pages')
  await a.waitForSelector('.room-change:has-text("Bình vừa đưa 2 trang vào phòng")')
  const copies = await docs(A)
  assert.equal(copies.length, 2)
  for (const d of copies) {
    assert.ok(!ids.includes(d.id)); assert.deepEqual(d.tags, ['thi'])
    assert.ok(titles.includes(d.title))
  }
  // Kiểm kho trên chủ trước khi mở bài, tránh để trình soạn thảo tải tệp thay cho chủ.
  for (const hash of [image, sha(pdf)]) await until(async () => {
    const r = await fetch(new URL('/api/files/' + hash, A))
    return r.ok && sha(Buffer.from(await r.arrayBuffer())) === hash
  })
  assert.deepEqual(await Promise.all(ids.map(original)), before)
  for (const [i, title] of titles.entries()) {
    await a.click('.doc a:has-text("' + title + '")')
    await a.waitForFunction(i => editor.getText().includes('Nội dung ' + i), i)
    await a.waitForSelector('.prose strong')
    if (!i) await a.waitForSelector('.file-block[data-file="' + sha(pdf) + '"]')
    await a.click('nav a[href="#/all"]')
  }
  await b.evaluate(title => {
    const dataTransfer = new DataTransfer()
    dataTransfer.items.add(new File(['# ' + title + '\n\nBài thả vào'], 'them.md', { type: 'text/markdown' }))
    document.querySelector('#view').dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }))
  }, titles[0])
  await b.waitForSelector('.room-change:has-text("Đã đưa 1/1 trang vào phòng.")')
  await a.click('.doc a:has-text("' + titles[0] + ' (2)")')
  await a.waitForFunction(() => editor.getText().includes('Bài thả vào'))
  const second = (await docs(B)).find(d => d.local && d.title === titles[1])
  await b.evaluate(id => { location.hash = '#/d/' + id }, second.id)
  await b.waitForSelector('#status.ok', { state: 'attached' })
  await b.click('[data-menu=file]')
  await b.click('.dd-item:has-text("Đưa vào phòng")')
  await until(async () => (await docs(A)).some(d => d.title === titles[1] + ' (2)'))
  assert.ok(!(await docs(A)).some(d => ids.includes(d.id)))
  await b.click('nav a[href="#/all"]')
  await b.waitForSelector('.room-change:has-text("Đã đưa 1/1 trang vào phòng.")')
  const [files] = await Promise.all([b.waitForEvent('filechooser'), b.click('#import')])
  await files.setFiles([{ name: subject + ' A.png', mimeType: 'image/png', buffer: photo }, { name: subject + ' B.pdf', mimeType: 'application/pdf', buffer: pdf }])
  await a.click('nav a[href="#/all"]')
  await a.click('.doc a:has-text("' + subject + ' A")')
  await a.waitForFunction(hash => editor.getJSON().content.some(n => n.type === 'image' && n.attrs.file === hash), sha(photo))
  await a.click('nav a[href="#/all"]')
  await a.click('.doc a:has-text("' + subject + ' B")')
  await a.waitForSelector('.file-block[data-file="' + sha(pdf) + '"]')
  assert.deepEqual(errors, [])
  console.log('OK hai bản sao, ảnh và PDF đúng mã, bản gốc nguyên vẹn, thả Markdown trùng tên')
} finally { await browser.close() }

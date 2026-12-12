// Xuất Markdown rồi nhập lại phải ra đúng trang cũ; và nhập một file kiểu Obsidian.
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
import fs from 'node:fs'
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core')
const [A, shots] = process.argv.slice(2); const br = await chromium.launch({ channel: 'chrome' }); const errors = []
const p = await (await br.newContext({ viewport: { width: 1240, height: 900 }, acceptDownloads: true })).newPage(); p.on('pageerror', (e) => errors.push(e.stack))
const ok = (s) => console.log('OK ', s); const synced = () => p.waitForFunction(() => document.querySelector('#status')?.classList.contains('ok'))
const imp = async (name, text) => { const [c] = await Promise.all([p.waitForEvent('filechooser'), p.click('#import')]); await c.setFiles({ name, mimeType: 'text/markdown', buffer: Buffer.from(text) }) }
await p.goto(A); await p.fill('#name', 'An'); await p.keyboard.press('Enter'); await p.click('#new'); await p.waitForSelector('.prose'); await synced(); await p.fill('#title', 'Đạo hàm * căn bản')
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
await p.evaluate((png) => editor.commands.setContent(`<h2>Phần 1</h2><p>Chữ <strong>đậm</strong> <strong><em>nghiêng</em></strong>, <u>gạch</u>, <s>bỏ</s>, <mark>vàng</mark>, x<sup>2</sup>, <code>a*b|c</code>, dấu * _ [ $5 và $6 # ~ \\ &lt;b&gt;</p><p># không phải tiêu đề</p><p>1. không phải danh sách</p><p>- cũng không</p>
<p>Dòng một<br>dòng hai <a href="https://example.com/a(b)">liên kết</a> <span data-type="inline-math" data-latex="\\frac{a}{b}|x|"></span></p><div data-type="block-math" data-latex="\\int_0^1 x\\,dx"></div>
<ul><li><p>một</p><ul><li><p>con</p></li></ul></li><li><p>hai</p></li></ul><ol start="3"><li><p>ba</p></li><li><p>bốn</p><p>đoạn phụ</p></li></ol>
<ul data-type="taskList"><li data-type="taskItem" data-checked="true"><p>xong</p></li><li data-type="taskItem" data-checked="false"><p>chưa</p></li></ul>
<blockquote><p>trích</p></blockquote><div data-type="callout" data-kind="thm"><p>Định lý <strong>Rolle</strong></p><ul><li><p>ý</p></li></ul></div>
<div data-type="flashcard" data-cid="c1"><div data-type="card-q"><p>Hỏi gì?</p></div><div data-type="card-a"><p>Đáp <span data-type="inline-math" data-latex="x"></span></p></div></div>
<pre><code class="language-cpp">int a = 1;\n\n// \`\`\` ba dấu\nreturn a;</code></pre><table><tr><th><p>A|B</p></th><th><p>C</p></th></tr><tr><td><p>1</p></td><td><p>hai<br>dòng</p></td></tr></table><hr><img src="${png}" alt="hình"><p>cuối</p>`), PNG)
const snap = () => p.evaluate(() => { const strip = (n) => { if (n.attrs) { delete n.attrs.cid; delete n.attrs.width; delete n.attrs.height; for (const k in n.attrs) if (n.attrs[k] == null) delete n.attrs[k] } n.content?.forEach(strip); n.marks?.forEach((m) => { if (m.type === 'link') m.attrs = { href: m.attrs.href } ; if (m.type === 'highlight') delete m.attrs }); n.marks?.sort((a, b) => a.type < b.type ? -1 : 1); return n }; const d = strip(editor.getJSON()); while (d.content.at(-1).type === 'paragraph' && !d.content.at(-1).content) d.content.pop(); return d })
const before = await snap(); await p.click('[data-menu=file]'); const [d] = await Promise.all([p.waitForEvent('download'), p.click('.dd-item:has-text("Markdown")')]); const md = fs.readFileSync(await d.path(), 'utf8'); if (shots) fs.writeFileSync(shots + '/xuat.md', md)
await p.click('nav a[href="#/all"]'); await imp('ten file.md', md); await p.waitForSelector('.prose'); await synced(); await p.waitForFunction(() => editor.getText().includes('cuối'))
assert.equal(await p.inputValue('#title'), 'Đạo hàm * căn bản'); assert.deepEqual(await snap(), before); ok('xuất Markdown rồi nhập lại: y nguyên')
await p.click('nav a[href="#/all"]')
await imp('Ghi chú Lý.md', `---\ntags: [cơ học, thi]\nsubject: "Vật lý"\n---\nXem [[đạo hàm * căn bản|bài này]] và [[chưa có]].\n\n> [!tip] Nhớ\n> dòng 1\n> dòng 2\n\n- [ ] a\n- b\n\n![[x.png]] ![sơ đồ](so-do.png) ![web](https://example.com/x.png)\n\n<script>alert(1)</script><img src=x onerror=alert(1)>\n\n==tô== giá $5 và $6, $$E=mc^2$$`)
await p.waitForSelector('dialog:has-text("Đã nhập 1 trang")'); await p.waitForTimeout(400); await p.keyboard.press('Escape'); await p.click('.doc a:has-text("Ghi chú Lý")'); await p.waitForSelector('.prose .page-link'); await synced()
const r = await p.evaluate(() => ({ text: editor.getText(), tags: document.querySelector('#tags')?.textContent || document.querySelector('.tags').textContent, kind: document.querySelector('[data-kind]')?.dataset.kind, imgs: document.querySelectorAll('.prose img:not(.ProseMirror-separator)').length, math: document.querySelectorAll('.prose .katex').length, mark: document.querySelector('.prose mark')?.textContent, tasks: document.querySelectorAll('.prose li[data-checked]').length }))
assert.ok(/Vật lý/.test(await p.textContent('.tags')) && r.tags.includes('#cơ học') && r.tags.includes('#thi')); assert.deepEqual([r.kind, r.imgs, r.math, r.mark, r.tasks], ['note', 0, 1, 'tô', 2]); assert.ok(r.text.includes('Nhớ') && r.text.includes('$5 và $6') && r.text.includes('chưa có') && r.text.includes('(sơ đồ)') && !r.text.includes('alert')); ok('file kiểu Obsidian: môn, thẻ, liên kết trang, khối, ảnh ngoài chỉ còn tên')
// bản in luôn là nền trắng chữ đen, kể cả khi đang để nền tối
if (shots) { await p.evaluate(() => { document.documentElement.dataset.theme = 'dark'; location.hash = '#/all' }); await p.click('.doc a:has-text("căn bản") >> nth=0'); await p.waitForTimeout(1200); await p.pdf({ path: shots + '/in.pdf', format: 'A4' }); await p.emulateMedia({ media: 'print' }); await p.setViewportSize({ width: 800, height: 1500 }); await p.screenshot({ path: shots + '/in.png', fullPage: true }) }
assert.deepEqual(errors, []); await br.close()

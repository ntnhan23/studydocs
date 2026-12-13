// node test/pdf-unit.mjs — giới hạn đọc chữ, lỗi USB và vòng đời worker, không cần Chrome.
import assert from 'node:assert/strict'
import { deflateRawSync } from 'node:zlib'

const textContent = deflateRawSync(JSON.stringify({ js: '', worker: '', fonts: {} })).toString('base64')
globalThis.document = {
  documentElement: { dataset: {} }, head: { appendChild: (x) => x, append () {} },
  createElement: () => ({ remove () {} }), querySelector: () => ({ textContent }), addEventListener () {}
}
globalThis.window = globalThis
globalThis.addEventListener = () => {}
globalThis.matchMedia = () => ({ addEventListener () {} })
let created = 0; let ended = 0; let fail = false
globalThis.Worker = class {
  constructor () { created++ }
  terminate () { ended++ }
}
globalThis.StudyPdf = {
  PDFWorker: class { destroy () {} },
  getDocument () {
    if (fail) throw new Error('init')
    return { promise: new Promise(() => {}), destroy: async () => {} }
  }
}
const { readPdf, pagesText } = await import('../src/client/pdfview.js')
await assert.rejects(readPdf({ async arrayBuffer () { throw new Error('usb') } }), /USB/)
assert.equal(created, 0)
fail = true
await assert.rejects(readPdf(new Blob()), /hỏng/)
assert.equal(ended, 1)
fail = false
for (let n = 2; n <= 5; n++) {
  const ac = new AbortController()
  const pending = readPdf(new Blob(), ac.signal)
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(created, n)
  ac.abort()
  assert.equal(ended, n)
  await assert.rejects(pending, { name: 'AbortError' })
}
let reads = 0; let cancelled = 0
const page = {
  streamTextContent () {
    return new ReadableStream({
      pull (c) { reads++; c.enqueue({ items: [{ str: 'a'.repeat(100000) }], styles: {} }) },
      cancel () { cancelled++ }
    }, { highWaterMark: 0 })
  }
}
const texts = await pagesText({ numPages: 80, getPage: async () => page })
assert.equal(texts.length, 1)
assert.equal(texts[0].length, 65536)
assert.ok(texts.join('').length <= 2000000)
assert.equal(texts.partial, true)
assert.equal(reads, 1)
assert.equal(cancelled, reads)
const seen = []
const long = {
  numPages: 80,
  getPage: async n => ({
    streamTextContent: () => new ReadableStream({
      start (c) { c.enqueue({ items: [{ str: n === 80 ? 'trang cuối' : 'x'.repeat(50000) }], styles: {} }); c.close() }
    })
  })
}
const index = await pagesText(long)
assert.equal(index.length, 40)
assert.equal(index.join('').length, 2000000)
assert.equal(index.partial, true)
const thin = await pagesText({ ...long, numPages: 600, getPage: () => long.getPage(80) })
assert.equal(thin.length, 500)
assert.equal(thin.partial, true)
const full = await pagesText(long, (n, items, extra) => { if (extra) seen.push(n) })
assert.equal(full.length, 80)
assert.equal(full[79], 'trang cuối')
assert.equal(seen[0], 41)
assert.equal(seen.at(-1), 80)
assert.equal(full.partial, undefined)
assert.equal(full.more, undefined)
console.log('OK PDF — USB, khởi tạo, huỷ worker, giới hạn chữ')

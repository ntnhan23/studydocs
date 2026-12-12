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
assert.equal(texts.length, 80)
assert.equal(texts[0].length, 65536)
assert.equal(texts.join('').length, 2000000)
assert.equal(texts.at(-1), '')
assert.equal(reads, 31)
assert.equal(cancelled, reads)
console.log('OK PDF — USB, khởi tạo, huỷ worker, giới hạn chữ')

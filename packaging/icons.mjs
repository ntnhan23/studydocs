// Dựng icon từ packaging/logo/*.svg: icon.ico (Windows), icon.icns (macOS), icon.png (Linux, README), icon-64.rgba (cửa sổ).
// Chạy lại khi đổi logo: PLAYWRIGHT_CORE=<đường dẫn playwright-core> node packaging/icons.mjs [ảnh xem trước.png]
import { createRequire } from 'node:module'
import fs from 'node:fs'
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core')
const at = (f) => new URL(f, import.meta.url)
const svg = (n) => fs.readFileSync(at(`logo/${n}.svg`), 'utf8')
const br = await chromium.launch({ channel: 'chrome' }); const p = await br.newPage({ deviceScaleFactor: 2 })
const draw = async (n, size) => {
  const r = await p.evaluate(async ([src, size]) => {
    const i = new Image(); i.width = i.height = size; i.src = 'data:image/svg+xml,' + encodeURIComponent(src.replace('<svg', `<svg width="${size}" height="${size}"`)); await i.decode()
    const c = document.createElement('canvas'); c.width = c.height = size; const x = c.getContext('2d'); x.drawImage(i, 0, 0, size, size)
    return { png: c.toDataURL().split(',')[1], rgba: [...x.getImageData(0, 0, size, size).data] }
  }, [svg(n), size])
  return { size, png: Buffer.from(r.png, 'base64'), rgba: Buffer.from(r.rgba) }
}
const icon = (size) => draw(size < 32 ? 'vo-nho' : 'vo', size) // cỡ nhỏ chỉ giữ khối vở và gáy

const ico = await Promise.all([16, 24, 32, 48, 64, 256].map(icon))
const head = Buffer.alloc(6 + 16 * ico.length); head.writeUInt16LE(1, 2); head.writeUInt16LE(ico.length, 4)
let off = head.length
ico.forEach((i, n) => { const o = 6 + 16 * n; head[o] = head[o + 1] = i.size % 256; head.writeUInt16LE(1, o + 4); head.writeUInt16LE(32, o + 6); head.writeUInt32LE(i.png.length, o + 8); head.writeUInt32LE(off, o + 12); off += i.png.length })
fs.writeFileSync(at('icon.ico'), Buffer.concat([head, ...ico.map((i) => i.png)]))

const icns = await Promise.all([['icp4', 16], ['icp5', 32], ['ic07', 128], ['ic08', 256], ['ic09', 512], ['ic10', 1024]].map(async ([t, s]) => {
  const { png } = await icon(s); const h = Buffer.alloc(8); h.write(t); h.writeUInt32BE(png.length + 8, 4); return Buffer.concat([h, png])
}))
const body = Buffer.concat(icns); const h = Buffer.alloc(8); h.write('icns'); h.writeUInt32BE(body.length + 8, 4)
fs.writeFileSync(at('icon.icns'), Buffer.concat([h, body]))
fs.writeFileSync(at('icon.png'), (await icon(256)).png)
fs.writeFileSync(at('icon-64.rgba'), (await icon(64)).rgba)

if (process.argv[2]) {
  const font = fs.readFileSync(at('../node_modules/@fontsource/patrick-hand/files/patrick-hand-vietnamese-400-normal.woff2'), 'base64'); const latin = fs.readFileSync(at('../node_modules/@fontsource/patrick-hand/files/patrick-hand-latin-400-normal.woff2'), 'base64')
  const img = (n, s) => `<img width="${s}" height="${s}" src="data:image/svg+xml,${encodeURIComponent(svg(n))}">`
  const card = (n, small, name) => `<div><h2>${name}</h2>${img(n, 190)}<p>${img(n, 64)}${img(n, 32)}${img(small, 16)}</p><p class="dark">${img(n, 64)}${img(n, 32)}${img(small, 16)}</p></div>`
  await p.setViewportSize({ width: 1080, height: 520 })
  await p.setContent(`<style>@font-face{font-family:P;src:url(data:font/woff2;base64,${latin})}@font-face{font-family:P;src:url(data:font/woff2;base64,${font});unicode-range:U+0102-0103,U+0110-0111,U+0128-0129,U+0168-0169,U+01A0-01A1,U+01AF-01B0,U+1EA0-1EF9}
    body{margin:0;padding:24px;display:grid;grid-template-columns:1fr 1fr 1fr;gap:24px;background:#fcfbf7;background-image:linear-gradient(#dfe8f6 1px,transparent 1px),linear-gradient(90deg,#dfe8f6 1px,transparent 1px);background-size:24px 24px;text-align:center;font-family:P;color:#2a2470}
    div{background:#fff;border:2px solid #2a2470;border-radius:14px 9px 16px 8px;padding:14px}h2{font-size:27px;font-weight:400;margin:0 0 12px}p{display:flex;align-items:center;justify-content:center;gap:22px;margin:14px 0 0;padding:10px;border-radius:8px}.dark{background:#1b1a2e}</style>
    ${card('vo', 'vo-nho', '1. Cuốn vở (đang dùng)')}${card('chu-s', 'chu-s', '2. Chữ S trên ô ly')}${card('hai-vo', 'hai-vo', '3. Hai cuốn vở nối nhau')}`)
  await p.evaluate(() => document.fonts.ready); await p.screenshot({ path: process.argv[2] })
}
await br.close()

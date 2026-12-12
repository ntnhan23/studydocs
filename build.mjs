// Gói toàn bộ giao diện thành MỘT file dist/StudyDocs.html (JS, CSS, phông chữ nằm bên trong).
// App Rust nhúng file này; cũng có thể mở thẳng bằng Chrome/Edge để vào phòng qua Web Bluetooth.
import { build } from 'esbuild'
import fs from 'node:fs'

const fontDir = 'node_modules/@fontsource/be-vietnam-pro/files/'
const VI = 'U+0102-0103,U+0110-0111,U+0128-0129,U+0168-0169,U+01A0-01A1,U+01AF-01B0,U+0300-0301,U+0303-0304,U+0308-0309,U+0323,U+0329,U+1EA0-1EF9,U+20AB'
let css = ''
for (const [w, st] of [[400, 'normal'], [400, 'italic'], [500, 'normal'], [600, 'normal'], [700, 'normal']]) {
  for (const sub of ['latin', 'vietnamese']) {
    const b64 = fs.readFileSync(`${fontDir}be-vietnam-pro-${sub}-${w}-${st}.woff2`, 'base64')
    css += `@font-face{font-family:"Be Vietnam Pro";font-weight:${w};font-style:${st};src:url(data:font/woff2;base64,${b64}) format("woff2");${sub === 'vietnamese' ? `unicode-range:${VI};` : ''}}\n`
  }
}
// Phông viết tay của giao diện (Patrick Hand) và các phông cho nội dung (fonts.json): đủ dấu tiếng Việt, nằm luôn trong file
for (const f of JSON.parse(fs.readFileSync('src/client/fonts.json', 'utf8'))) {
  const variable = f.pkg.includes('-variable/'); const slug = f.pkg.split('/')[1]
  for (const w of variable ? ['wght'] : f.bold ? [400, 700] : [400]) {
    for (const sub of ['latin', 'vietnamese']) {
      const b64 = fs.readFileSync(`node_modules/${f.pkg}/files/${slug}-${sub}-${w}-normal.woff2`, 'base64')
      css += `@font-face{font-family:"${f.name}";font-weight:${variable ? '400 800' : w};src:url(data:font/woff2;base64,${b64}) format("woff2");${sub === 'vietnamese' ? `unicode-range:${VI};` : ''}}\n`
    }
  }
}
// KaTeX: chỉ giữ phông woff2, nhúng thẳng vào
css += fs.readFileSync('node_modules/katex/dist/katex.min.css', 'utf8').replace(/src:url\(fonts\/([\w-]+)\.woff2\)[^;}]*/g, (_, n) =>
  `src:url(data:font/woff2;base64,${fs.readFileSync(`node_modules/katex/dist/fonts/${n}.woff2`, 'base64')}) format("woff2")`)
css += fs.readFileSync('src/client/style.css', 'utf8')

const r = await build({ entryPoints: ['src/client/app.js'], bundle: true, minify: true, format: 'iife', target: 'es2020', write: false, legalComments: 'none', charset: 'utf8', loader: { '.svg': 'text' } })
const js = r.outputFiles[0].text.replace(/<\/script/gi, '<\\/script')
// dùng hàm thay thế để ký tự $ trong mã không bị hiểu là mẫu
const html = fs.readFileSync('src/client/index.html', 'utf8').replace('/*ICON*/', () => encodeURIComponent(fs.readFileSync('packaging/logo/vo-nho.svg', 'utf8').trim())).replace('/*CSS*/', () => css).replace('/*JS*/', () => js)
fs.mkdirSync('dist', { recursive: true })
fs.writeFileSync('dist/StudyDocs.html', html)
console.log(`dist/StudyDocs.html ${(html.length / 1024).toFixed(0)} KB`)

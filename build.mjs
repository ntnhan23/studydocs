// Gói toàn bộ giao diện thành MỘT file dist/StudyDocs.html (JS, CSS, phông chữ nằm bên trong).
// App Rust nhúng file này; cũng có thể mở thẳng bằng Chrome/Edge để vào phòng qua Web Bluetooth.
import { build } from 'esbuild'
import fs from 'node:fs'
import zlib from 'node:zlib'
import { spawnSync } from 'node:child_process'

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

// Bảng vẽ: Excalidraw đóng thành một gói nén riêng nằm trong trang, chỉ giải nén khi có bảng cần hiện.
// Bỏ: phông tải từ mạng (board.js cho mượn phông của app), bộ cắt phông, Mermaid, các ngôn ngữ khác; bù chữ Việt còn thiếu.
const merge = (a, b) => { for (const k in b) if (typeof b[k] === 'object') merge(a[k] ||= {}, b[k]); else a[k] = b[k]; return a }
let fontLists = 0; let langs = 0; let strokes = 0; let samples = 0; let outlines = 0; let fills = 0
const slim = {
  name: 'slim',
  setup (b) {
    b.onResolve({ filter: /mermaid-to-excalidraw|subset-(shared|worker)|chunk-EIO257PC/ }, () => ({ path: 'trong', namespace: 'stub' }))
    b.onResolve({ filter: /^\.\/locales\// }, (a) => /\/(en|vi-VN)-/.test(a.path) ? undefined : { path: 'trong', namespace: 'stub' })
    b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export default {}; export const Commands = {}, subsetToBase64 = null, subsetToBinary = null, toBase64 = null, WorkerUrl = undefined' }))
    b.onLoad({ filter: /locales[\\/]vi-VN-.*\.js$/ }, async (a) => { const m = (await import('file:///' + a.path.replace(/\\/g, '/'))).default; const all = merge(structuredClone(m), JSON.parse(fs.readFileSync('src/client/board/vi.json', 'utf8'))); return { contents: Object.entries(all).map(([k, v]) => `export const ${k} = ${JSON.stringify(v)}`).join('\n') } })
    b.onLoad({ filter: /excalidraw[\\/]dist[\\/]prod[\\/].*\.js$/ }, (a) => ({
      contents: fs.readFileSync(a.path, 'utf8')
        .replace(/=\[\{uri:[^\]]*\]/g, () => { fontLists++; return '=[]' })
        .replace(/"vi-VN":\d+/, '"vi-VN":100') // đã bù đủ chữ ở vi.json nên cho chọn
        // Nối đúng nơi tạo nét, lấy lực và dựng đường bao của perfect-freehand.
        .replace('pressures:s?[]:[t.pressure]});this.scene.insertElement(c)', () => {
          strokes++
          return 'pressures:s?[]:[t.pressure]});studyInsertStroke(this.scene,c,this.props.onChange)'
        })
        .replace(/\.\.\.([\w$]+)\.pressures,r\.pressure\]/g, (_, el) => {
          samples++
          return '...' + el + '.pressures,' + el + '.customData?.pen ? 0 : r.pressure]'
        })
        .replace('last:!!e.lastCommittedPoint};return Om(vm(t,n))', () => {
          outlines++
          return 'last:!!e.lastCommittedPoint};return Om(studyOutline(vm,e,t,n))'
        })
        // Thanh kéo cho nét dày tới 24px, nhưng Excalidraw tính khoảng gạch tô theo độ dày nét (thiết kế cho nét ≤ 4px).
        // Nét dày thì gạch tô thưa tới mức gần như không thấy, nên giới hạn phần tô ở mức 4px.
        .replace('fillWeight:e.strokeWidth/2,hachureGap:e.strokeWidth*4', () => {
          fills++
          return 'fillWeight:Math.min(e.strokeWidth,4)/2,hachureGap:Math.min(e.strokeWidth,4)*4'
        })
        .replace(/#1e1e1e/g, '#2a2470') // mực tím thay cho mực đen
        .replace(/document\.documentElement\.dir=[^;]*?document\.documentElement\.lang=[\w$]+\.code,/g, () => { langs++; return '' }) // ngôn ngữ của trang do app giữ
        .replace(/https:\/\/esm\.sh\//g, 'about:blank#')
        // Dùng đúng hàm tạo và gắn mũi tên của bản Excalidraw đóng gói.
        .replace('export{Gt as Button,L as CaptureUpdateAction', (prefix, offset, source) => {
          if (!source.includes('Zo(e,i,"start",n)') || !source.includes('ni({type:r,x:i,y:a,strokeColor:')) throw new Error('Excalidraw đổi cách gắn mũi tên')
          return prefix + ',ni as newArrowElement,Zo as bindLinearElement'
        })
    }))
  }
}
const bp = await build({ entryPoints: ['src/client/board/pack.js'], bundle: true, minify: true, format: 'iife', target: 'es2021', write: false, outdir: 'x', legalComments: 'none', charset: 'utf8', conditions: ['production'], define: { 'process.env.NODE_ENV': '"production"', 'import.meta.url': '""' }, loader: { '.woff2': 'empty' }, inject: ['src/client/board/nibs.js'], plugins: [slim] })
if (fontLists < 5 || langs !== 1 || strokes !== 1 || samples !== 2 || outlines !== 1 || fills !== 1) throw new Error('Excalidraw đổi cách viết mã, xem lại build.mjs')
const part = (ext) => bp.outputFiles.find((f) => f.path.endsWith(ext)).text
const pack = zlib.deflateRawSync(JSON.stringify({ js: part('.js'), css: part('.css').replace(/@font-face\s*\{[^}]*\}/g, '') }), { level: 9 }).toString('base64')

// Đọc PDF: pdf.js cũng là một gói nén riêng. Bản legacy để chạy được trên WebView cũ (máy không có mạng ít khi cập nhật).
// Trang không cho tải mã hay WebAssembly lúc chạy, nên bộ giải ảnh JBIG2 và JPEG 2000 (PDF quét hay dùng) gói sẵn bản JavaScript.
let lazy = 0
const pdfWorker = {
  name: 'pdf',
  setup (b) {
    b.onLoad({ filter: /pdf\.worker\.mjs$/ }, (a) => ({
      contents: 'import jbig2JS from "../../wasm/jbig2_nowasm_fallback.js"\nimport openjpegJS from "../../wasm/openjpeg_nowasm_fallback.js"\n' + fs.readFileSync(a.path, 'utf8')
        .replace(/await import\([^()]*_noWasmFilename\}`\)/g, () => { lazy++; return '{ default: this._noWasmFilename.startsWith("jbig2") ? jbig2JS : openjpegJS }' })
    }))
  }
}
const bundle = async (entry, plugins = []) => (await build({ entryPoints: [entry], bundle: true, minify: true, format: 'iife', target: 'es2021', write: false, legalComments: 'none', charset: 'utf8', define: { 'import.meta.url': '""' }, logOverride: { 'empty-import-meta': 'silent' }, plugins })).outputFiles[0].text
const b64 = (f) => fs.readFileSync('node_modules/pdfjs-dist/standard_fonts/' + f, 'base64')
const pdf = zlib.deflateRawSync(JSON.stringify({
  js: await bundle('src/client/pdf/pack.js'), worker: await bundle('node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs', [pdfWorker]),
  fonts: { 'FoxitSymbol.pfb': b64('FoxitSymbol.pfb'), 'FoxitDingbats.pfb': b64('FoxitDingbats.pfb') } // các phông khác mượn phông của máy
}), { level: 9 }).toString('base64')
if (lazy !== 1) throw new Error('pdf.js đổi cách viết mã, xem lại build.mjs')

const version = fs.readFileSync('core/Cargo.toml', 'utf8').match(/^version\s*=\s*"([^"]+)"/m)[1]
const commit = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8', windowsHide: true }).stdout?.trim()
const release = version + (/^[0-9a-f]+$/.test(commit) ? ' (' + commit + ')' : '')
const r = await build({ define: { STUDYDOCS_VERSION: JSON.stringify(release) }, entryPoints: ['src/client/app.js'], bundle: true, minify: true, format: 'iife', target: 'es2020', write: false, legalComments: 'none', charset: 'utf8', loader: { '.svg': 'text' } })
const js = r.outputFiles[0].text.replace(/<\/script/gi, '<\\/script')
// dùng hàm thay thế để ký tự $ trong mã không bị hiểu là mẫu
const html = fs.readFileSync('src/client/index.html', 'utf8').replace('/*ICON*/', () => encodeURIComponent(fs.readFileSync('packaging/logo/vo-nho.svg', 'utf8').trim())).replace('/*CSS*/', () => css).replace('/*BOARD*/', () => pack).replace('/*PDF*/', () => pdf).replace('/*JS*/', () => js)
fs.mkdirSync('dist', { recursive: true })
fs.writeFileSync('dist/StudyDocs.html', html)
console.log(`dist/StudyDocs.html ${(html.length / 1024).toFixed(0)} KB (bảng vẽ ${(pack.length / 1024).toFixed(0)} KB, PDF ${(pdf.length / 1024).toFixed(0)} KB)`)

// Mọi câu tiếng Việt hiện cho người dùng phải có bản tiếng Anh. node test/i18n.mjs
import fs from 'node:fs'
const read = (f) => fs.readFileSync(f, 'utf8')
const dict = read('src/client/prefs.js'); const VI = /[À-ỹđĐ]/
const keys = new Set([...dict.matchAll(/'((?:[^'\\]|\\.)*)'\s*:/g)].map((m) => m[1]))
const missing = new Set()
const need = (s) => { if (VI.test(s) && !keys.has(s) && !keys.has(s.split(': ')[0])) missing.add(s) }
const app = fs.readdirSync('src/client').filter((f) => f.endsWith('.js') && !/^(prefs|net)\.js$/.test(f)).map((f) => read('src/client/' + f)).concat(read('src/client/board/pens.js')).join('\n').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '')
for (const m of app.matchAll(/\bt\('((?:[^'\\]|\\.)*)'/g)) need(m[1])
for (const m of app.matchAll(/\bt\([\w.]+ \|\| '((?:[^'\\]|\\.)*)'/g)) need(m[1])
for (const m of read('src/client/net.js').matchAll(/new Error\([^']*'([^']*)'/g)) need(m[1])
// câu trong mã giao diện chưa đi qua t()
const bare = app.replace(/\bt\((?:[\w.]+ \|\| )?'(?:[^'\\]|\\.)*'/g, '').split('\n').filter((l) => VI.test(l.replaceAll('Tiếng Việt', '')))
// câu lỗi của app Rust
for (const f of ['core/src/ble.rs', 'core/src/hub.rs', 'core/src/speed.rs', 'core/src/main.rs']) {
  const rs = read(f).split('#[cfg(test)]')[0].split('\n').filter((l) => !/println|log|expect|^\s*\/\/|USAGE|unwrap_or_else\(\|\|.*format|bus giả/.test(l) && /Err|ok_or|return|map_err|const OFF|unwrap_or|"\.(to_string|into)/.test(l)).join('\n')
  for (const m of rs.matchAll(/"((?:[^"\\]|\\.)*)"/g)) need(m[1].replace(/\\"/g, '"').split(': {')[0])
}
console.log(missing.size || bare.length ? { missing: [...missing], bare } : 'Đủ bản tiếng Anh')
process.exit(missing.size || bare.length ? 1 : 0)

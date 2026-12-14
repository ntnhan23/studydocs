// Đổi trang ra Markdown và ngược lại. Phần Markdown không có sẵn thì dùng cú pháp quen của Obsidian:
// công thức $...$ và $$...$$, khối ghi nhớ "> [!def]", liên kết trang [[Tên trang]].
// Thẻ hỏi đáp là "> [!card]", câu hỏi và đáp án cách nhau một dòng kẻ.
import { Marked } from 'marked'
import { DOMParser as PMParser } from '@tiptap/pm/model'
import { pageSchema } from './schema.js'
import { CALLOUTS } from './blocks.js'
import { extraOf } from './extras.js'
import { lib } from './lib.js'
import { t } from './prefs.js'
import { esc, randomId } from './util.js'
import { smallNote } from './images.js'
import { fileLine } from './pdf.js'
import { pollLines } from './poll.js'

// ---------- Trang -> Markdown ----------
const clean = (s) => s.replace(/[\\`*_[\]<$~]/g, '\\$&')
const lineStart = (s) => s.replace(/^(\s*)([#>+-]|\d+[.)])(?=\s|$)/, (m, a, b) => a + (/\d/.test(b) ? b.slice(0, -1) + '\\' + b.slice(-1) : '\\' + b)).replace(/^([-=])(?=\1\1)/, '\\$1')
const WRAP = { strike: ['~~', '~~'], italic: ['*', '*'], bold: ['**', '**'], underline: ['<u>', '</u>'], highlight: ['<mark>', '</mark>'], subscript: ['<sub>', '</sub>'], superscript: ['<sup>', '</sup>'] }
const codeSpan = (s) => { const f = '`'.repeat(1 + Math.max(0, ...(s.match(/`+/g) || []).map((x) => x.length))); const p = /^`|`$/.test(s) ? ' ' : ''; return f + p + s + p + f }

function inline (node, cell) {
  let out = ''; let prevBold = false
  node.forEach((n) => {
    const joinBold = prevBold; prevBold = false
    const kind = n.type.name
    if (kind === 'hardBreak') { out += cell ? '<br>' : '\\\n'; return }
    if (kind === 'inlineMath') { out += '$' + n.attrs.latex + '$'; return }
    if (kind === 'pageLink') { out += '[[' + (lib.docs.find((d) => d.id === n.attrs.page)?.title || n.attrs.label).replace(/[[\]]/g, '') + ']]'; return }
    if (!n.isText) return
    const marks = n.marks.map((m) => m.type.name); const link = n.marks.find((m) => m.type.name === 'link')
    // dấu * ~ phải dính sát chữ: đưa khoảng trắng hai đầu ra ngoài
    const [, a, body, b] = /^(\s*)([^]*?)(\s*)$/.exec(n.text)
    if (!body) { out += n.text; return }
    let s = marks.includes('code') ? codeSpan(body) : clean(body)
    for (const [m, [x, y]] of Object.entries(WRAP)) if (marks.includes(m)) s = x + s + y
    if (link) s = `[${s}](<${link.attrs.href.replace(/[<>\n]/g, encodeURIComponent)}>)`
    // chỉ nối dấu in đậm ở ranh giới hai đoạn, giữ nguyên nội dung mã
    const bold = !cell && !link && marks.includes('bold') && s.startsWith('**') && s.endsWith('**')
    if (joinBold && bold && !a) { out = out.slice(0, -2); s = s.slice(2) }
    prevBold = bold && !b
    out += a + s + b
  })
  if (cell) return out.replace(/\|/g, '\\|').replace(/\n/g, ' ')
  return out
}
const indent = (s, first, rest) => s.split('\n').map((l, i) => i ? (l ? rest + l : rest.trimEnd()) : first + l).join('\n')
const blocks = (node) => { const out = []; node.forEach((n) => { const s = block(n); if (s) out.push(s) }); return out.join('\n\n') }
function list (node, bullet) {
  const out = []; let i = node.attrs.start || 1
  node.forEach((li) => { const b = bullet(li, i++); out.push(indent(blocks(li) || '', b, ' '.repeat(/^- \[/.test(b) ? 2 : b.length))) })
  return out.join('\n')
}
function table (node) {
  const rows = []
  node.forEach((r) => {
    const cells = []
    r.forEach((c) => {
      const parts = []
      c.descendants((n) => {
        if (n.isTextblock) { parts.push(inline(n, true)); return false }
        if (n.type.name === 'callout') {
          const lines = pollLines(sourceDoc, n.attrs.kind)
          if (lines) { parts.push(...lines.map((s) => clean(s).replace(/\|/g, '\\|'))); return false }
        }
        if (n.type.name === 'blockMath') parts.push('$' + n.attrs.latex + '$')
        if (n.type.name === 'image') parts.push(image(n))
        if (n.type.name === 'file') parts.push(clean(fileLine(n.attrs)).replace(/\|/g, '\\|'))
      })
      cells.push(parts.join('<br>'))
      for (let i = 1; i < (c.attrs.colspan || 1); i++) cells.push('')
    })
    rows.push(cells)
  })
  const w = Math.max(...rows.map((r) => r.length)); const line = (r) => '| ' + Array.from({ length: w }, (_, i) => r[i] || ' ').join(' | ') + ' |'
  return [line(rows[0]), '|' + ' --- |'.repeat(w), ...rows.slice(1).map(line)].join('\n')
}
const image = (n) => { const p = photos.get(n.attrs.file); return `![${clean(n.attrs.alt || '')}${p?.small ? ` (${smallNote()})` : ''}](${p ? p.url : n.attrs.src || n.attrs.thumb})` }
function block (n) {
  switch (n.type.name) {
    case 'paragraph': return lineStart(inline(n))
    case 'heading': return '#'.repeat(n.attrs.level) + ' ' + inline(n).replace(/\\?\n/g, ' ')
    case 'blockquote': return indent(blocks(n), '> ', '> ')
    case 'callout': {
      const lines = pollLines(sourceDoc, n.attrs.kind)
      if (lines) return lines.map((s, i) => i ? '> - ' + clean(s) : '> **' + clean(s) + '**').join('\n')
      return indent(`[!${n.attrs.kind}]\n${blocks(n)}`, '> ', '> ')
    }
    case 'flashcard': return indent(`[!card]\n${blocks(n.child(0))}\n\n---\n\n${blocks(n.child(1))}`, '> ', '> ')
    case 'bulletList': return list(n, () => '- ')
    case 'orderedList': return list(n, (_, i) => i + '. ')
    case 'taskList': return list(n, (li) => li.attrs.checked ? '- [x] ' : '- [ ] ')
    case 'codeBlock': { const f = '`'.repeat(Math.max(3, 1 + Math.max(0, ...(n.textContent.match(/`+/g) || []).map((x) => x.length)))); return f + (n.attrs.language || '') + '\n' + n.textContent + '\n' + f }
    case 'blockMath': return '$$\n' + n.attrs.latex + '\n$$'
    case 'horizontalRule': return '---'
    case 'image': return image(n)
    case 'table': return table(n)
    case 'board': return boards[n.attrs.bid] ? `![${t('Bảng vẽ')}](data:image/svg+xml;base64,${b64(boards[n.attrs.bid])})` : ''
    case 'file': return '> ' + clean(fileLine(n.attrs)) // chỉ ghi tên, không kèm ruột tệp
    default: return n.isTextblock ? inline(n) : blocks(n)
  }
}
const b64 = (s) => { let b = ''; for (const c of new TextEncoder().encode(s)) b += String.fromCharCode(c); return btoa(b) }
let boards = {} // mã bảng vẽ -> SVG, chỉ dùng trong lúc xuất
let photos = new Map() // mã tệp -> ảnh thật (xem gatherImages)
let sourceDoc
export function toMarkdown (doc, { title = '', subject = '', tags = [], ydoc } = {}, pics = {}, images = new Map()) {
  boards = pics; photos = images; sourceDoc = ydoc
  try {
    const head = subject || tags.length ? `---\n${subject ? 'subject: ' + JSON.stringify(subject) + '\n' : ''}${tags.length ? 'tags: ' + JSON.stringify(tags) + '\n' : ''}---\n\n` : ''
    return head + (title ? '# ' + clean(title) + '\n\n' : '') + blocks(doc) + '\n'
  } finally { photos = new Map(); boards = {}; sourceDoc = null }
}

// ---------- Markdown -> trang ----------
const KINDS = { def: 'def', definition: 'def', thm: 'thm', theorem: 'thm', ex: 'ex', example: 'ex' }
const el = (tag, attrs) => `<${tag} ${Object.entries(attrs).map(([k, v]) => `${k}="${esc(v)}"`).join(' ')}>`
const md = (find) => new Marked({
  gfm: true,
  extensions: [
    { name: 'mathBlock', level: 'block', start: (s) => s.match(/^ {0,3}\$\$/m)?.index, tokenizer (s) { const m = /^ {0,3}\$\$([^$]+)\$\$ *(?:\n|$)/.exec(s); if (m) return { type: 'mathBlock', raw: m[0], latex: m[1].trim() } }, renderer: (x) => el('div', { 'data-type': 'block-math', 'data-latex': x.latex }) + '</div>' },
    { name: 'mathInline', level: 'inline', start: (s) => s.indexOf('$'), tokenizer (s) { const m = /^\$\$?([^\s$](?:[^$\n]*?[^\s$\\])?)\$\$?(?!\d)/.exec(s); if (m) return { type: 'mathInline', raw: m[0], latex: m[1] } }, renderer: (x) => el('span', { 'data-type': 'inline-math', 'data-latex': x.latex }) + '</span>' },
    { name: 'wiki', level: 'inline', start: (s) => s.indexOf('[['), tokenizer (s) { const m = /^\[\[([^[\]\n]+)\]\]/.exec(s); if (m) return { type: 'wiki', raw: m[0], to: m[1] } }, renderer: (x) => { const [name, label] = x.to.split('|'); const id = find(name.split('#')[0].trim()); return id ? el('a', { 'data-page': id }) + esc(name.trim()) + '</a>' : esc(label || name) } },
    { name: 'mark', level: 'inline', start: (s) => s.indexOf('=='), tokenizer (s) { const m = /^==([^=\n]+)==/.exec(s); if (m) return { type: 'mark', raw: m[0], text: m[1], tokens: this.lexer.inlineTokens(m[1]) } }, renderer (x) { return '<mark>' + this.parser.parseInline(x.tokens) + '</mark>' } }
  ]
})

/// Phần đầu của file: tên trang, môn, thẻ và phần chữ còn lại
export function readHead (text, fileName) {
  text = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n'); let subject = ''; let tags = []
  const f = /^---\n([^]*?)\n---[ \t]*(?:\n|$)/.exec(text)
  if (f && /^(?:title|subject|tags):(?:[ \t]|$)/m.test(f[1]) && f[1].split('\n').every((line) => !line.trim() || /^\s*(?:[\w.-]+:(?:\s|$)|-(?:\s|$)|#)/.test(line))) {
    text = text.slice(f[0].length)
    const unq = (s) => s.trim().replace(/^(["'])(.*)\1$/, '$2').replace(/\\(["\\])/g, '$1')
    subject = unq(/^subject:(.*)$/m.exec(f[1])?.[1] || '')
    const raw = /^tags:(.*(?:\n[ \t]*-.*)*)/m.exec(f[1])?.[1] || ''
    let parsed
    if (raw.trim().startsWith('[')) {
      try { parsed = JSON.parse(raw) } catch {} // danh sách YAML có thể không phải JSON
    }
    tags = Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string' && x) : raw.replace(/^\s*\[|\]\s*$/g, '').split(/,|\n\s*-/).map(unq).filter(Boolean)
  }
  const h = /^\s*# +(.+?)(?: +#+)?[ \t]*(?:\n|$)/.exec(text)
  const title = h ? h[1].replace(/\\([^\w\s])/g, '$1').trim() : fileName.replace(/\.[^.]+$/, '')
  return { title: title.slice(0, 200), subject, tags, body: h ? text.slice(h[0].length) : text }
}
/// find(tên trang) -> mã trang. Trả về { doc, lost }: lost = số ảnh nằm ngoài file nên không lấy được
export function fromMarkdown (body, find) {
  const html = new DOMParser().parseFromString(md(find).parse(body, { async: false }), 'text/html'); const box = html.body; let lost = 0
  box.querySelectorAll('script, style, iframe, object').forEach((x) => x.remove())
  box.querySelectorAll('pre > code').forEach((x) => { x.textContent = x.textContent.replace(/\n$/, '') })
  box.querySelectorAll('img').forEach((x) => { // không tải ảnh từ mạng: ảnh ngoài chỉ để lại tên
    const src = x.getAttribute('src') || ''
    if (/^data:image\/(png|jpe?g|webp|gif);base64,/i.test(src)) return
    lost++; const name = x.alt || src.split('/').pop() || 'image'
    if (/^https?:/i.test(src)) { const a = html.createElement('a'); a.href = src; a.textContent = name; x.replaceWith(a) } else x.replaceWith(`(${name})`)
  })
  box.querySelectorAll('li > input[type=checkbox], li > p > input[type=checkbox]').forEach((x) => {
    const li = x.closest('li'); li.dataset.type = 'taskItem'; li.dataset.checked = x.hasAttribute('checked'); li.parentElement.dataset.type = 'taskList'; x.remove()
  })
  // danh sách lẫn lộn: mục không có ô vẫn phải là một việc
  box.querySelectorAll('ul[data-type=taskList] > li:not([data-type])').forEach((li) => { li.dataset.type = 'taskItem'; li.dataset.checked = 'false' })
  for (const q of [...box.querySelectorAll('blockquote')].reverse()) {
    const p = q.firstElementChild; const m = /^\s*\[!([\p{L}\w-]+)\][+-]?[ \t]*/u.exec(p?.textContent || ''); if (!m || p.firstChild?.nodeType !== 3) continue
    p.firstChild.data = p.firstChild.data.replace(/^\s*\[![^\]]*\][+-]?[ \t]*\n?/, ''); p.normalize()
    if (p.firstElementChild?.tagName === 'BR' && !p.firstChild.data?.trim()) p.firstElementChild.remove()
    if (!p.textContent.trim() && !p.querySelector('[data-latex], img')) p.remove()
    const d = html.createElement('div'); const kind = m[1].toLowerCase()
    const hr = q.querySelector(':scope > hr')
    if (kind === 'card' && hr) {
      d.dataset.type = 'flashcard'; d.dataset.cid = randomId()
      const a = html.createElement('div'); a.dataset.type = 'card-q'; const b = html.createElement('div'); b.dataset.type = 'card-a'
      while (q.firstChild !== hr) a.append(q.firstChild)
      hr.remove(); b.append(...q.childNodes); d.append(a, b)
    } else { d.dataset.type = 'callout'; d.dataset.kind = CALLOUTS[KINDS[kind]] ? KINDS[kind] : extraOf(kind) ? kind : 'note'; d.append(...q.childNodes) }
    q.replaceWith(d)
  }
  // ảnh là khối riêng: đưa ra khỏi đoạn văn để không để lại đoạn trống
  box.querySelectorAll('p').forEach((p) => { if (p.childNodes.length === 1 && p.firstChild.tagName === 'IMG') p.replaceWith(p.firstChild) })
  return { doc: PMParser.fromSchema(pageSchema()).parse(box), lost }
}

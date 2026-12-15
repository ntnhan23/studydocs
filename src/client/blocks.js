// Các khối riêng của StudyDocs: khối ghi nhớ, liên kết trang, thẻ hỏi đáp, khối code tô màu,
// cùng bảng gợi ý khi gõ "/" và "[[".
import { Node, Extension, mergeAttributes, getText } from '@tiptap/core'
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state'
import { Fragment, Slice } from '@tiptap/pm/model'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { templates } from './templates.js'
import { Suggestion } from '@tiptap/suggestion'
import { CodeBlockLowlight } from '@tiptap/extension-code-block-lowlight'
import { createLowlight } from 'lowlight'
import cpp from 'highlight.js/lib/languages/cpp'
import plaintext from 'highlight.js/lib/languages/plaintext'
import c from 'highlight.js/lib/languages/c'
import python from 'highlight.js/lib/languages/python'
import java from 'highlight.js/lib/languages/java'
import javascript from 'highlight.js/lib/languages/javascript'
import csharp from 'highlight.js/lib/languages/csharp'
import sql from 'highlight.js/lib/languages/sql'
import xml from 'highlight.js/lib/languages/xml'
import css from 'highlight.js/lib/languages/css'
import bash from 'highlight.js/lib/languages/bash'
import delphi from 'highlight.js/lib/languages/delphi'
import rust from 'highlight.js/lib/languages/rust'
import yaml from 'highlight.js/lib/languages/yaml'
import json from 'highlight.js/lib/languages/json'
import typescript from 'highlight.js/lib/languages/typescript'
import golang from 'highlight.js/lib/languages/go'
import php from 'highlight.js/lib/languages/php'
import kotlin from 'highlight.js/lib/languages/kotlin'
import swift from 'highlight.js/lib/languages/swift'
import ruby from 'highlight.js/lib/languages/ruby'
import dart from 'highlight.js/lib/languages/dart'
import lua from 'highlight.js/lib/languages/lua'
import r from 'highlight.js/lib/languages/r'
import dockerfile from 'highlight.js/lib/languages/dockerfile'
import makefile from 'highlight.js/lib/languages/makefile'
import nginx from 'highlight.js/lib/languages/nginx'
import ini from 'highlight.js/lib/languages/ini'
import powershell from 'highlight.js/lib/languages/powershell'
import markdown from 'highlight.js/lib/languages/markdown'
import diff from 'highlight.js/lib/languages/diff'
import { prefs, t } from './prefs.js'
import { lib } from './lib.js'
import { esc, randomId, copyText } from './util.js'
import { mathToHTML, mathText } from './math.js'
import { smallNote } from './images.js'
import { pickFiles, fileLine } from './pdf.js'
import { pollView, createPoll } from './poll.js'
import { extraOf, extraLabel, extraView, ExtraBlocks } from './extras.js'

// ---------- Khối ghi nhớ ----------
export const CALLOUTS = { def: () => t('Định nghĩa'), thm: () => t('Định lý'), ex: () => t('Ví dụ'), note: () => t('Lưu ý') }
const kindOf = (k) => CALLOUTS[k] || extraOf(k) ? k : 'note'
const labelOf = (k) => extraOf(k) ? extraLabel(k) : CALLOUTS[kindOf(k)]()
const Callout = Node.create({
  name: 'callout', group: 'block', content: 'block+', defining: true,
  addProseMirrorPlugins () {
    return [new Plugin({ props: { nodeViews: { callout: (node, view, getPos) => pollView(this.editor, node) || extraView(this.editor, node, getPos) } } })]
  },
  addAttributes () { return { kind: { default: 'note', parseHTML: (el) => kindOf(el.dataset.kind), renderHTML: (a) => ({ 'data-kind': kindOf(a.kind) }) } } },
  parseHTML () { return [{ tag: 'div[data-type=callout]' }] },
  renderHTML ({ node, HTMLAttributes }) { return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'callout' }, labelOf(node.attrs.kind) ? { 'data-label': labelOf(node.attrs.kind) } : {}), 0] },
  addCommands () {
    return {
      // đang ở trong khối: đổi loại; bấm lại đúng loại thì bỏ khối
      setCallout: (kind) => ({ commands, editor }) => editor.isActive('callout', { kind }) ? commands.lift('callout') : editor.isActive('callout') ? commands.updateAttributes('callout', { kind }) : commands.wrapIn('callout', { kind })
    }
  }
})

// ---------- Liên kết tới trang khác ----------
const titleOf = (n) => lib.docs.find((d) => d.id === n.attrs.page)?.title || n.attrs.label || t('Chưa đặt tên')
const PAGE_ID = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/
const href = (n) => PAGE_ID.test(n.attrs.page) ? '#/d/' + n.attrs.page : '#/'
const PageLink = Node.create({
  name: 'pageLink', group: 'inline', inline: true, atom: true,
  addAttributes () {
    return {
      page: { default: '', parseHTML: (el) => el.dataset.page, renderHTML: (a) => ({ 'data-page': a.page }) },
      label: { default: '', parseHTML: (el) => el.textContent, renderHTML: () => ({}) }
    }
  },
  parseHTML () { return [{ tag: 'a[data-page]', priority: 100 }] },
  renderHTML ({ node, HTMLAttributes }) { return ['a', mergeAttributes(HTMLAttributes, { class: 'page-link', href: href(node) }), titleOf(node)] },
  renderText ({ node }) { return titleOf(node) },
  addNodeView () {
    return ({ node }) => {
      const dom = document.createElement('a'); dom.className = 'page-link'; dom.dataset.page = node.attrs.page; dom.href = href(node); dom.contentEditable = 'false'
      const draw = () => { const s = titleOf(node); if (dom.textContent !== s) dom.textContent = s; dom.classList.toggle('gone', lib.docs.length > 0 && !lib.docs.some((d) => d.id === node.attrs.page)) }
      dom.onclick = (e) => { e.preventDefault(); if (PAGE_ID.test(node.attrs.page)) location.hash = href(node) }
      draw(); const off = lib.onChange(draw)
      return { dom, destroy: off, ignoreMutation: () => true }
    }
  }
})

// ---------- Thẻ hỏi đáp (flashcard) ----------
const INSIDE = '(paragraph | blockMath | image | bulletList | orderedList | codeBlock)+'
const side = (name, type, label) => Node.create({
  name, content: INSIDE, defining: true, isolating: true, selectable: false,
  parseHTML () { return [{ tag: `div[data-type=${type}]` }] },
  renderHTML () { return ['div', { 'data-type': type, 'data-label': label() }, 0] }
})
const CardQ = side('cardQ', 'card-q', () => t('Hỏi'))
const CardA = side('cardA', 'card-a', () => t('Đáp'))
const eachCard = (doc, f) => doc.descendants((n, pos) => { if (n.type.name === 'flashcard') f(n, pos); return n.type.name !== 'flashcard' && !n.isTextblock })
const Flashcard = Node.create({
  name: 'flashcard', group: 'block', content: 'cardQ cardA', defining: true, isolating: true,
  addAttributes () { return { cid: { default: '', parseHTML: (el) => el.dataset.cid || randomId(), renderHTML: (a) => ({ 'data-cid': a.cid }) } } },
  parseHTML () { return [{ tag: 'div[data-type=flashcard]' }] },
  renderHTML ({ HTMLAttributes }) { return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'flashcard' }), 0] },
  addCommands () {
    return {
      // chữ đang bôi đen trở thành câu hỏi
      insertFlashcard: () => ({ state, chain }) => {
        const { from, to, empty, $from } = state.selection; const text = empty ? '' : state.doc.textBetween(from, to, ' ').trim()
        const p = (s) => ({ type: 'paragraph', ...(s ? { content: [{ type: 'text', text: s }] } : {}) })
        const card = { type: 'flashcard', attrs: { cid: randomId() }, content: [{ type: 'cardQ', content: [p(text)] }, { type: 'cardA', content: [p()] }] }
        const inCard = [...Array($from.depth + 1).keys()].some((d) => $from.node(d).type.name === 'flashcard')
        if (inCard) return false
        // đặt con trỏ vào ô đang trống: câu hỏi, hoặc đáp án nếu đã có câu hỏi
        return chain().insertContent(card).command(({ tr }) => {
          let at = null; eachCard(tr.doc, (n, pos) => { if (n.attrs.cid === card.attrs.cid) at = pos })
          if (at != null) tr.setSelection(TextSelection.near(tr.doc.resolve(text ? at + 1 + tr.doc.nodeAt(at).child(0).nodeSize + 1 : at + 2)))
          return true
        }).run()
      }
    }
  },
  addKeyboardShortcuts () {
    const where = () => { const { $from } = this.editor.state.selection; for (let d = $from.depth; d > 0; d--) if (/^card[QA]$/.test($from.node(d).type.name)) return { $from, d, q: $from.node(d).type.name === 'cardQ' } }
    const toAnswer = (w) => this.editor.commands.setTextSelection(w.$from.after(w.d) + 2)
    return {
      Tab: () => { const w = where(); return w && w.q && !this.editor.isActive('listItem') && !this.editor.isActive('codeBlock') ? toAnswer(w) : false },
      // Enter ở dòng trống cuối: từ Hỏi sang Đáp, từ Đáp ra ngoài thẻ
      Enter: () => {
        const w = where(); if (!w) return false
        const { $from, d, q } = w; const box = $from.node(d)
        if ($from.depth !== d + 1 || $from.parent.type.name !== 'paragraph' || $from.parent.content.size || $from.index(d) !== box.childCount - 1 || (box.childCount === 1 && !q)) return false
        return this.editor.commands.command(({ tr, dispatch }) => {
          if (!dispatch) return true
          if (box.childCount > 1) tr.delete($from.before(), $from.after())
          const end = tr.mapping.map($from.after(d))
          if (q) tr.setSelection(TextSelection.near(tr.doc.resolve(end + 1)))
          else { tr.insert(end + 1, this.editor.schema.nodes.paragraph.create()); tr.setSelection(TextSelection.create(tr.doc, end + 2)) }
          return true
        })
      },
      // Xoá lùi ở đầu một thẻ trống: bỏ luôn thẻ
      Backspace: () => {
        const w = where(); if (!w) return false
        const card = w.$from.node(w.d - 1); const { empty } = this.editor.state.selection
        if (!empty || card.textContent || w.$from.parentOffset || card.child(0).childCount + card.child(1).childCount > 2 || !card.child(0).firstChild.isTextblock || !card.child(1).firstChild.isTextblock || card.child(0).firstChild.content.size + card.child(1).firstChild.content.size) return false
        return this.editor.commands.command(({ tr }) => { tr.replaceWith(w.$from.before(w.d - 1), w.$from.after(w.d - 1), this.editor.schema.nodes.paragraph.create()); tr.setSelection(TextSelection.near(tr.doc.resolve(w.$from.before(w.d - 1) + 1))); return true })
      }
    }
  },
  addProseMirrorPlugins () {
    // Chép một thẻ rồi dán thêm: bản dán cần mã riêng để tiến độ ôn không dính nhau
    return [new Plugin({
      props: {
        transformPasted: (slice, view) => {
          const used = new Set(); eachCard(view.state.doc, (n) => used.add(n.attrs.cid))
          const fix = (f) => { const out = []; f.forEach((n) => { let a = n.attrs; if (n.type.name === 'flashcard') { if (used.has(a.cid)) a = { ...a, cid: randomId() }; used.add(a.cid) } out.push(n.isText ? n : n.type.create(a, fix(n.content), n.marks)) }); return Fragment.from(out) }
          return new Slice(fix(slice.content), slice.openStart, slice.openEnd)
        }
      }
    })]
  }
})

// ---------- Khối code tô màu ----------
const all = createLowlight({ plaintext, cpp, c, python, java, javascript, csharp, sql, xml, css, bash, pascal: delphi, rust, yaml, json, typescript, go: golang, php, kotlin, swift, ruby, dart, lua, r, dockerfile, makefile, nginx, ini, powershell, markdown, diff })
// "Tự nhận ra" chỉ đoán trong nhóm hay gặp: càng nhiều ngôn ngữ càng dễ đoán nhầm (Diff, Markdown, INI gần như khớp mọi thứ)
const GUESS = ['cpp', 'c', 'python', 'java', 'javascript', 'typescript', 'csharp', 'pascal', 'rust', 'go', 'php', 'sql', 'xml', 'css', 'bash', 'yaml', 'json']
const lowlight = { highlight: all.highlight, highlightAuto: (text) => all.highlightAuto(text, { subset: GUESS }), listLanguages: all.listLanguages, registered: all.registered, register: all.register, registerAlias: all.registerAlias }
const TAB = 4 // số dấu cách của một nấc thụt trong khối code

// Tô màu từng khối một. Plugin có sẵn của thư viện tô lại MỌI khối code của trang sau mỗi phím gõ
// trong một khối bất kỳ, nên trang càng nhiều khối code thì gõ càng khựng. Ở đây chỉ tô lại khối
// vừa bị đụng tới, và nhớ kết quả theo (ngôn ngữ, nội dung) để lần nạp lại cả trang cũng nhanh.
const painted = new Map()
function tokens (language, text) {
  const key = (language || '') + '\n' + text
  let out = painted.get(key)
  if (out) return out
  out = []
  let at = 0
  const walk = (nodes, classes) => {
    for (const n of nodes) {
      const cls = n.properties?.className ? [...classes, ...n.properties.className] : classes
      if (n.children) walk(n.children, cls)
      else { const to = at + n.value.length; if (cls.length) out.push([at, to, cls.join(' ')]); at = to }
    }
  }
  try {
    const known = language && all.registered(language)
    const tree = known ? all.highlight(language, text) : lowlight.highlightAuto(text)
    walk(tree.children || [], [])
  } catch { out = [] }
  if (painted.size > 400) painted.clear()
  painted.set(key, out)
  return out
}
const paintBlock = (node, pos, into) => { for (const [from, to, cls] of tokens(node.attrs.language, node.textContent)) into.push(Decoration.inline(pos + 1 + from, pos + 1 + to, { class: cls })) }
const paintAll = (doc, name) => { const out = []; doc.descendants((node, pos) => { if (node.type.name === name) { paintBlock(node, pos, out); return false } return !node.isTextblock }); return DecorationSet.create(doc, out) }
function codeColors (name) {
  return new Plugin({
    key: new PluginKey('codeColors'),
    state: {
      init: (_, { doc }) => paintAll(doc, name),
      apply (tr, set) {
        if (!tr.docChanged) return set
        // Bước đổi thuộc tính (chọn ngôn ngữ) không để lại vùng thay đổi: lúc đó tô lại cả trang, đã có bộ nhớ đỡ
        if (tr.steps.some((step, i) => { let any = false; tr.mapping.maps[i].forEach(() => { any = true }); return !any })) return paintAll(tr.doc, name)
        const size = tr.doc.content.size; const blocks = new Map()
        tr.mapping.maps.forEach((map, i) => map.forEach((_a, _b, from, to) => {
          const rest = tr.mapping.slice(i + 1)
          const a = Math.max(0, rest.map(from, -1) - 1); const b = Math.min(size, rest.map(to, 1) + 1)
          tr.doc.nodesBetween(a, b, (node, pos) => { if (node.isTextblock) { blocks.set(pos, node); return false } })
        }))
        set = set.map(tr.mapping, tr.doc)
        if (!blocks.size) return set
        const drop = []; const add = []
        for (const [pos, node] of blocks) {
          drop.push(...set.find(pos, pos + node.nodeSize))
          if (node.type.name === name) paintBlock(node, pos, add)
        }
        return set.remove(drop).add(tr.doc, add)
      }
    },
    props: { decorations (state) { return this.getState(state) } }
  })
}
const LANGS = [['', () => t('Tự nhận ra')], ['cpp', 'C++'], ['c', 'C'], ['python', 'Python'], ['java', 'Java'], ['javascript', 'JavaScript'], ['csharp', 'C#'], ['pascal', 'Pascal'], ['rust', 'Rust'], ['sql', 'SQL'], ['xml', 'HTML'], ['css', 'CSS'], ['bash', 'Bash'], ['yaml', 'YAML'], ['json', 'JSON'], ['typescript', 'TypeScript'], ['go', 'Go'], ['php', 'PHP'], ['kotlin', 'Kotlin'], ['swift', 'Swift'], ['ruby', 'Ruby'], ['dart', 'Dart'], ['lua', 'Lua'], ['r', 'R'], ['dockerfile', 'Dockerfile'], ['makefile', 'Makefile'], ['nginx', 'Nginx'], ['ini', 'TOML / INI'], ['powershell', 'PowerShell'], ['markdown', 'Markdown'], ['diff', 'Diff'], ['plaintext', () => t('Chữ thường, không tô màu')]]
const Code = CodeBlockLowlight.extend({
  addKeyboardShortcuts () {
    const base = this.parent?.() || {}
    return {
      ...base,
      // Xuống dòng giữ mức thụt của dòng trên; sau { ( [ : thì thụt thêm một nấc
      Enter: (p) => {
        if (base.Enter?.(p)) return true
        const { $from } = this.editor.state.selection
        if ($from.parent.type !== this.type) return false
        const before = $from.parent.textContent.slice(0, $from.parentOffset)
        const line = before.slice(before.lastIndexOf('\n') + 1)
        const pad = line.match(/^[ \t]*/)[0] + (/[{([:]\s*$/.test(line) ? ' '.repeat(TAB) : '')
        return this.editor.commands.command(({ tr }) => { tr.insertText('\n' + pad).scrollIntoView(); return true })
      }
    }
  },
  addProseMirrorPlugins () {
    return [...(this.parent?.() || []).filter((p) => !String(p.key).startsWith('lowlight$')), codeColors(this.name)]
  },
  addNodeView () {
    return ({ node, getPos, editor }) => {
      const dom = document.createElement('div'); dom.className = 'code'
      const pick = document.createElement('select'); pick.contentEditable = 'false'; pick.setAttribute('aria-label', t('Ngôn ngữ lập trình'))
      pick.innerHTML = LANGS.map(([v, n]) => `<option value="${v}">${esc(typeof n === 'string' ? n : n())}</option>`).join('')
      const copy = document.createElement('button'); copy.type = 'button'; copy.className = 'code-copy'; copy.contentEditable = 'false'; copy.textContent = t('Sao chép')
      let back = 0
      copy.onmousedown = (e) => e.preventDefault()
      copy.onclick = async () => { const ok = await copyText(node.textContent); copy.textContent = ok ? t('Đã chép') : t('Không chép được'); clearTimeout(back); back = setTimeout(() => { copy.textContent = t('Sao chép') }, 1500) }
      const pre = document.createElement('pre'); const code = document.createElement('code'); pre.append(code); dom.append(copy, pick, pre)
      const sync = (n) => { pick.value = n.attrs.language || ''; if (pick.selectedIndex < 0) pick.value = '' }
      pick.onchange = () => { const pos = getPos(); if (pos != null) editor.view.dispatch(editor.state.tr.setNodeAttribute(pos, 'language', pick.value || null)); editor.commands.focus() }
      sync(node)
      return { dom, contentDOM: code, update: (n) => { if (n.type !== node.type) return false; node = n; sync(n); return true }, stopEvent: (e) => e.target === pick || e.target === copy, ignoreMutation: (m) => m.type !== 'selection' && !code.contains(m.target), destroy: () => clearTimeout(back) }
    }
  }
}).configure({ lowlight, enableTabIndentation: true, tabSize: TAB })

export const studyBlocks = () => [Callout, PageLink, CardQ, CardA, Flashcard, Code, ExtraBlocks]

// ---------- Xuất ra ngoài ----------
const labelled = (label) => ({ node }) => { const l = label(node); return (l ? l + ': ' : '') + getText(node, TEXT) }
const TEXT = { blockSeparator: '\n\n', textSerializers: { ...mathText, callout: labelled((n) => labelOf(n.attrs.kind)), cardQ: labelled(() => t('Hỏi')), cardA: labelled(() => t('Đáp')), file: ({ node }) => fileLine(node.attrs) } }
export const toText = (editor) => editor.getText(TEXT)
/// HTML đọc được ở nơi khác: nhãn khối thành chữ thật, liên kết trang chỉ còn tên trang
export function toHTML (editor, boards = {}, photos = new Map()) {
  const doc = new DOMParser().parseFromString(mathToHTML(editor.getHTML()), 'text/html')
  doc.querySelectorAll('[data-label]').forEach((el) => { const b = doc.createElement('b'); b.textContent = el.dataset.label; el.prepend(b) })
  doc.querySelectorAll('a.page-link').forEach((a) => a.replaceWith(a.textContent))
  doc.querySelectorAll('[data-type=board]').forEach((b) => { const svg = boards[b.dataset.bid]; b.innerHTML = svg || ''; if (!svg) b.remove() })
  doc.querySelectorAll('img[data-file]').forEach((img) => {
    const p = photos.get(img.dataset.file); if (!p) return
    const w = img.getAttribute('width') || img.dataset.w; for (const k of Object.keys(img.dataset)) delete img.dataset[k]
    img.src = p.url; if (w) img.setAttribute('width', w); img.removeAttribute('height')
    if (p.small) { const s = doc.createElement('small'); s.textContent = `(${smallNote()})`; img.after(s) }
  })
  doc.querySelectorAll('[data-type=file]').forEach((f) => { const p = doc.createElement('p'); p.textContent = f.textContent; f.replaceWith(p) })
  return doc.body.innerHTML
}

// ---------- Bảng gợi ý ----------
const plain = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').replace(/\u0111/gi, 'd').toLowerCase()
/// items(chữ đã gõ) -> [{ name, note, run(editor, range) }]
function suggest (editor, key, char, items, extra = {}) {
  return Suggestion({
    editor, char, allowSpaces: true, pluginKey: new PluginKey(key),
    allow: ({ state, range }) => !state.doc.resolve(range.from).parent.type.spec.code,
    items: ({ query }) => items(query),
    command: ({ editor, range, props }) => props.run(editor, range),
    render: () => {
      let box = null; let now = null; let at = 0
      const draw = () => {
        if (!now.items.length) { box?.remove(); box = null; return }
        if (!box) { box = document.createElement('div'); box.className = 'dropdown suggest'; box.setAttribute('role', 'listbox'); box.onmousedown = (e) => e.preventDefault(); document.body.append(box) }
        box.innerHTML = now.items.map((x, i) => `<button class="dd-item" role="option" tabindex="-1" data-i="${i}" aria-selected="${i === at}"><span>${esc(x.name)}</span>${x.note ? `<small>${esc(x.note)}</small>` : ''}</button>`).join('')
        box.querySelectorAll('[data-i]').forEach((b) => { b.onclick = () => now.command(now.items[+b.dataset.i]) })
        box.children[at].scrollIntoView({ block: 'nearest' })
        const r = now.clientRect?.(); if (!r) return
        const below = innerHeight - r.bottom - 14; const up = below < 220 && r.top > below
        box.style.maxHeight = Math.min(320, (up ? r.top : below + 14) - 14) + 'px'
        box.style.left = Math.max(8, Math.min(r.left, innerWidth - box.offsetWidth - 8)) + 'px'
        box.style.top = (up ? r.top - box.offsetHeight - 6 : r.bottom + 6) + 'px'
      }
      return {
        onStart: (p) => { now = p; at = 0; draw() },
        onUpdate: (p) => { if (p.query !== now.query) at = 0; now = p; at = Math.min(at, Math.max(0, p.items.length - 1)); draw(); extra.onQuery?.(p) },
        onKeyDown: ({ event: e }) => {
          if (!box) return false
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { at = (at + (e.key === 'ArrowDown' ? 1 : -1) + now.items.length) % now.items.length; draw(); return true }
          if (e.key === 'Enter' || e.key === 'Tab') { now.command(now.items[at]); return true }
          return false // Esc do thư viện lo
        },
        onExit: () => { box?.remove(); box = null }
      }
    }
  })
}

/// Các thứ chèn được. `actions` là nút lệnh sẵn có của thanh công cụ (ảnh, công thức).
export function insertables (actions) {
  // Dòng đầu của một gạch đầu dòng chỉ nhận chữ. Khối mới (block) thay cho gạch còn trống;
  // gạch đã có chữ thì chỉ ra khỏi danh sách khi lệnh không chạy được ở trong.
  const itemOf = (state) => { const { $from } = state.selection; for (let d = $from.depth; d > 0; d--) if (/^(listItem|taskItem)$/.test($from.node(d).type.name)) return $from.node(d); return null }
  const leaveList = (editor, onlyEmpty) => { for (let i = 0; i < 8; i++) { const item = itemOf(editor.state); if (!item || (onlyEmpty && item.content.size > 2) || !editor.commands.liftListItem(item.type.name)) return } }
  const c = (f, block) => (editor, range) => {
    if (range) editor.chain().focus().deleteRange(range).run()
    if (block) leaveList(editor, true)
    if (f(editor.chain().focus()).run() || !itemOf(editor.state)) return
    leaveList(editor, false); f(editor.chain().focus()).run()
  }
  const after = (f) => (editor, range) => { c((ch) => ch)(editor, range); f() }
  return [
    { name: t('Khối Định nghĩa'), key: 'dinh nghia definition', run: c((x) => x.setCallout('def'), true), main: true },
    { name: t('Khối Định lý'), key: 'dinh ly theorem', run: c((x) => x.setCallout('thm'), true), main: true },
    { name: t('Khối Ví dụ'), key: 'vi du example', run: c((x) => x.setCallout('ex'), true), main: true },
    { name: t('Khối Lưu ý'), key: 'luu y note', run: c((x) => x.setCallout('note'), true), main: true },
    { name: t('Thẻ hỏi đáp'), note: t('để ôn tập'), key: 'flashcard the hoi dap on tap', run: c((x) => x.insertFlashcard(), true), main: true },
    { name: t('Bình chọn'), key: 'binh chon poll vote', run: (editor, range) => { c((ch) => ch, true)(editor, range); createPoll(editor) }, main: true },
    { name: t('Liên kết tới trang'), note: '[[', key: 'lien ket trang link page', run: c((x) => x.insertContent('[[')), main: true },
    { name: t('Bảng vẽ'), note: t('vẽ tay, sơ đồ'), key: 'bang ve draw sketch whiteboard so do hinh', run: c((x) => x.insertBoard(), true), main: true },
    { name: t('Tệp PDF'), note: t('hoặc tệp khác'), key: 'tep pdf file dinh kem attach usb tai lieu sach', run: (editor, range) => { c((ch) => ch, true)(editor, range); pickFiles(editor) }, main: true },
    { name: t('Khối code'), key: 'code ma nguon', run: c((x) => x.toggleCodeBlock(), true), main: true },
    { name: t('Khối thu gọn'), note: t('giấu lời giải'), key: 'thu gon an hien toggle fold collapse loi giai', run: c((x) => x.insertExtra('fold'), true), main: true },
    { name: t('Câu trắc nghiệm'), note: 'A, B, C, D', key: 'trac nghiem quiz cau hoi abcd', run: c((x) => x.insertExtra('quiz'), true), main: true },
    { name: t('Hai cột'), key: 'hai cot 2 cot columns so sanh', run: c((x) => x.insertExtra('cols'), true), main: true },
    { name: t('Mục lục'), key: 'muc luc toc table of contents', run: c((x) => x.insertExtra('toc'), true) },
    { name: t('Ngắt trang'), note: t('khi in'), key: 'ngat trang page break in pdf', run: c((x) => x.insertExtra('break'), true) },
    { name: t('Công thức'), note: '$…$', key: 'cong thuc latex toan math formula', run: after(() => actions.math()) },
    { name: t('Ảnh'), key: 'anh hinh image picture', run: after(() => actions.image()) },
    { name: t('Bảng'), key: 'bang table', run: c((x) => x.insertTable({ rows: 3, cols: 3, withHeaderRow: true }), true) },
    { name: t('Tiêu đề 1'), key: 'tieu de 1 h1 heading', run: c((x) => x.setHeading({ level: 1 }), true) },
    { name: t('Tiêu đề 2'), key: 'tieu de 2 h2 heading', run: c((x) => x.setHeading({ level: 2 }), true) },
    { name: t('Tiêu đề 3'), key: 'tieu de 3 h3 heading', run: c((x) => x.setHeading({ level: 3 }), true) },
    { name: t('Danh sách chấm'), key: 'danh sach cham bullet list', run: c((x) => x.toggleBulletList()) },
    { name: t('Danh sách số'), key: 'danh sach so number list', run: c((x) => x.toggleOrderedList()) },
    { name: t('Việc cần làm'), key: 'viec can lam todo checklist', run: c((x) => x.toggleTaskList()) },
    { name: t('Trích dẫn'), key: 'trich dan quote', run: c((x) => x.toggleBlockquote(), true) },
    { name: t('Đường kẻ ngang'), key: 'duong ke ngang line', run: c((x) => x.setHorizontalRule(), true) },
    { name: t('Ngày giờ'), key: 'ngay gio date time', run: c((x) => x.insertContent(new Date().toLocaleString(prefs.locale))) },
    ...templates().map(({ name, build }) => ({ name, key: 'mau template', note: t('Mẫu trang'), run: c((x) => x.insertContent(build()), true) }))
  ]
}

/// Gõ "/" và "[[". createPage(tên) tạo trang mới và trả về mã trang.
export const QuickInsert = Extension.create({
  name: 'quickInsert',
  addOptions () { return { docId: '', actions: () => ({}), createPage: () => '' } },
  addProseMirrorPlugins () {
    const { docId, actions, createPage } = this.options
    const link = (page, label) => (editor, range) => editor.chain().focus().insertContentAt(range, [{ type: 'pageLink', attrs: { page, label } }, { type: 'text', text: ' ' }]).run()
    const pages = (query) => {
      const name = query.replace(/\]+$/, '').trim(); const q = plain(name)
      const found = lib.docs.filter((d) => d.id !== docId && plain(d.title || '').includes(q)).slice(0, 8)
        .sort((a, b) => plain(b.title || '').startsWith(q) - plain(a.title || '').startsWith(q))
        .map((d) => ({ name: d.title || t('Chưa đặt tên'), note: d.subject, run: link(d.id, d.title || '') }))
      const exact = lib.docs.some((d) => plain(d.title || '') === q)
      return name && !exact && name.length <= 80 ? [...found, { name: t('Tạo trang "{name}"', { name }), run: (e, r) => link(createPage(name), name)(e, r) }] : found
    }
    return [
      suggest(this.editor, 'slash', '/', (query) => { // khớp đầu từ trong tên đứng trước, rồi tới từ khoá
        const q = plain(query.trim()); const score = (x) => (' ' + plain(x.name)).includes(' ' + q) ? 0 : (' ' + x.key).includes(' ' + q) ? 1 : plain(x.name).includes(q) ? 2 : 3
        return insertables(actions()).map((x) => [score(x), x]).filter(([n]) => n < 3).sort((a, b) => a[0] - b[0]).map(([, x]) => x)
      }),
      suggest(this.editor, 'pages', '[[', pages, {
        // gõ trọn [[Tên trang]]: chọn luôn
        onQuery: (p) => { if (!p.query.endsWith(']]') || !p.items.length) return; const name = plain(p.query.slice(0, -2).trim()); const hit = p.items.find((x) => plain(x.name) === name) || p.items.at(-1); if (name) setTimeout(() => p.command(hit)) }
      })
    ]
  }
})

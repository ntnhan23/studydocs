// Bảng vẽ: nối Excalidraw (board/pack.js) với tài liệu chung.
// Mỗi bảng là một Y.Map tên "board:<mã>": khoá là mã hình, giá trị là các thuộc tính khác mặc định; nét bút tự do
// để riêng ở khoá "<mã hình>~" dưới dạng byte nén. Nhờ vậy dời một nét không phải gửi lại cả nét, và hai người sửa
// hai hình khác nhau không bao giờ đè nhau.
import { laserLayer } from './board/laser.js'
import { arrowDots } from './board/dots.js'
import { penTray, isPen } from './board/pens.js'
import * as Y from 'yjs'
import { Node } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Fragment, Slice } from '@tiptap/pm/model'
import { prefs, t } from './prefs.js'
import { isViewer } from './page-lock.js'
import { $, hex, randomId, popover, closePopover } from './util.js'
import { caretSwitches } from './carets.js'
import { icon } from './icons.js'
import { play, finished } from './motion.js'

// ---------- Nạp gói vẽ (nằm nén trong trang, chỉ giải nén khi cần) ----------
let pack = null
export const loadPack = () => (pack ||= (async () => {
  const raw = Uint8Array.from(atob($('#board-pack').textContent.trim()), (c) => c.charCodeAt(0))
  const { js, css } = JSON.parse(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text())
  // phông chữ viết tay của Excalidraw không có dấu tiếng Việt: mượn phông của app dưới tên cũ
  const borrow = { 'Patrick Hand': ['Excalifont', 'Virgil'], Nunito: ['Nunito'], 'JetBrains Mono': ['Comic Shanns', 'Cascadia'] }; let faces = ''
  for (const sheet of document.styleSheets) for (const r of sheet.cssRules) {
    if (!(r instanceof CSSFontFaceRule)) continue
    const name = r.style.getPropertyValue('font-family').replace(/["']/g, '')
    for (const x of borrow[name] || []) if (x !== name) faces += r.cssText.replace(/font-family:[^;]+/, `font-family:"${x}"`)
  }
  const st = document.createElement('style'); st.textContent = faces + css; document.head.prepend(st) // đứng trước style.css để app sửa màu được
  window.EXCALIDRAW_ASSET_PATH = location.href
  const s = document.createElement('script'); s.textContent = js; document.head.append(s); s.remove()
  await Promise.all(['Excalifont', 'Nunito', 'Comic Shanns'].map((f) => document.fonts.load(`20px "${f}"`, 'A\u1eaf')))
  return window.StudyBoard
})())

// ---------- Hình <-> Y.Map ----------
const DEF = {
  angle: 0, strokeColor: '#2a2470', backgroundColor: 'transparent', fillStyle: 'solid', strokeWidth: 2, strokeStyle: 'solid', roughness: 1, opacity: 100, groupIds: [], frameId: null, roundness: null,
  isDeleted: false, boundElements: null, updated: 1, link: null, locked: false, lastCommittedPoint: null, startBinding: null, endBinding: null, startArrowhead: null, endArrowhead: null, elbowed: false,
  fontSize: 20, fontFamily: 5, textAlign: 'left', verticalAlign: 'top', containerId: null, autoResize: true, lineHeight: 1.25, simulatePressure: true, pressures: []
}
const r2 = (n) => Math.round(n * 100) / 100
/// Nét bút: hiệu giữa các điểm liên tiếp, đơn vị 0,1; mỗi toạ độ thường chỉ tốn một byte
function packPoints (points, pressures) {
  const out = []; let px = 0; let py = 0
  const put = (n) => { n = n < 0 ? -2 * n - 1 : 2 * n; while (n > 127) { out.push(n & 127 | 128); n = Math.floor(n / 128) } out.push(n) }
  put(points.length)
  for (const [x, y] of points) { const X = Math.round(x * 10); const Y = Math.round(y * 10); put(X - px); put(Y - py); px = X; py = Y }
  for (const p of pressures) out.push(Math.round(Math.max(0, Math.min(1, p)) * 255))
  return Uint8Array.from(out)
}
function unpackPoints (b) {
  let i = 0; const get = () => { let n = 0; let k = 1; let c; do { c = b[i++] ?? 0; n += (c & 127) * k; k *= 128 } while (c & 128); return n % 2 ? -(n + 1) / 2 : n / 2 }
  const n = Math.min(get(), b.length); const points = []; let x = 0; let y = 0
  for (let j = 0; j < n; j++) { x += get(); y += get(); points.push([x / 10, y / 10]) }
  return { points, pressures: [...b.subarray(i, i + n)].map((p) => p / 255) }
}
const same = (a, b) => a === b || (a && b && typeof a === 'object' && JSON.stringify(a) === JSON.stringify(b))
export const boardMap = (ydoc, id) => ydoc.getMap('board:' + id)
function store (map, el) {
  const o = {}
  for (const k in el) {
    if (k === 'id' || el[k] === undefined || (k in DEF && same(el[k], DEF[k])) || k === 'updated' || k === 'customData') continue
    if (el.type === 'freedraw' && (k === 'points' || k === 'pressures')) continue
    o[k] = typeof el[k] === 'number' && ['x', 'y', 'width', 'height', 'fontSize'].includes(k) ? r2(el[k]) : el[k]
  }
  if (el.type === 'freedraw') {
    if (isPen(el.customData?.pen)) o.customData = { pen: el.customData.pen }
    const b = packPoints(el.points, el.simulatePressure ? [] : el.pressures); const had = map.get(el.id + '~')
    if (!(had instanceof Uint8Array) || had.length !== b.length || had.some((x, i) => x !== b[i])) map.set(el.id + '~', b)
  }
  map.set(el.id, JSON.parse(JSON.stringify(o)))
}
const cache = new WeakMap() // giá trị trong Y.Map -> hình đã dựng
function load (map, id) {
  const o = map.get(id); if (!o || typeof o !== 'object' || typeof o.type !== 'string' || ['image', 'iframe', 'embeddable'].includes(o.type)) return null
  const ink = map.get(id + '~'); const had = cache.get(o); if (had && had.ink === ink) return had.el
  const el = { ...DEF, ...o, id }
  if (o.customData) el.customData = o.type === 'freedraw' && isPen(o.customData.pen) ? { pen: o.customData.pen } : undefined
  if (o.type === 'freedraw') { if (!(ink instanceof Uint8Array)) return null; Object.assign(el, unpackPoints(ink)) }
  cache.set(o, { ink, el }); return el
}
export function boardElements (ydoc, id) {
  const map = boardMap(ydoc, id); const out = []
  for (const k of map.keys()) if (!k.endsWith('~')) { const el = load(map, k); if (el) out.push(el) }
  return out.sort((a, b) => (a.index || '') < (b.index || '') ? -1 : (a.index || '') > (b.index || '') ? 1 : a.id < b.id ? -1 : 1)
}
/// Chép cả bảng sang tài liệu khác hoặc mã khác (dán, khôi phục); bảng đích được thay hoàn toàn
export function copyBoard (from, fromId, to, toId) {
  const a = boardMap(from, fromId); const b = boardMap(to, toId)
  to.transact(() => { for (const k of [...b.keys()]) if (!a.has(k)) b.delete(k); a.forEach((v, k) => { if (!same(b.get(k), v)) b.set(k, v) }) })
}
const usable = (els) => els.filter((e) => e.type !== 'text' || e.text)

// ---------- Ảnh tĩnh ----------
export async function boardSVG (elements, dark = false) {
  if (!usable(elements).length) return ''
  const svg = await (await loadPack()).svg(elements, dark)
  svg.querySelectorAll('style, defs style').forEach((s) => s.remove())
  svg.querySelectorAll('[font-family]').forEach((x) => { if (/Excalifont|Virgil/.test(x.getAttribute('font-family'))) x.setAttribute('font-family', "'Patrick Hand', cursive") })
  svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', t('Bảng vẽ')); return svg.outerHTML
}
export const boardPNG = async (elements) => (await loadPack()).png(elements)

// ---------- Bảng sống ----------
const ORIGIN = 'bang-ve'
const theme = () => document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'

/// Mở bảng `id` trong phần tử `host`. Trả về hàm đóng.
export function openBoard (host, { ydoc, provider, id }) {
  const meta = ydoc.getMap('meta')
  const map = boardMap(ydoc, id); let board = null; let closed = false; let down = false; let dirty = false; let timer = 0; let marking = false
  const seen = new Map() // phiên bản đã ghi hoặc đã nhận của từng hình
  const deferred = new Set() // hình người khác xoá khi mình đang sửa
  const ver = (e) => e.version + ':' + e.versionNonce
  host.classList.add('board-host'); host.innerHTML = `<p class="board-wait">${t('Đang mở bảng...')}</p>`

  // ----- mình vẽ -> tài liệu: ghi khi đã nhấc bút -----
  const busy = () => { const s = board.api.getAppState(); return [s.newElement?.id, s.multiElement?.id, s.editingTextElement?.id, ...(down && (s.selectedElementsAreBeingDragged || s.isResizing || s.isRotating) ? Object.keys(s.selectedElementIds) : [])].filter(Boolean) }
  const save = (closing = false) => {
    timer = 0; if (!board || closed || (!dirty && !deferred.size && !frame)) return
    if (down || isViewer(meta)) return // pointerup sẽ gọi lại
    if (frame || deferred.size) { cancelAnimationFrame(frame); pull(closing) }
    dirty = false; const skip = busy(); const out = []; const gone = []
    for (const e of board.api.getSceneElementsIncludingDeleted()) {
      if (deferred.has(e.id) || (skip.includes(e.id) && !(closing && e.type === 'freedraw'))) { dirty = true; continue }
      if (seen.get(e.id) === ver(e)) continue
      if (e.isDeleted || (e.type === 'text' && !e.text)) gone.push(e)
      else out.push(e)
    }
    if (out.length || gone.length) ydoc.transact(() => {
      for (const e of out) { store(map, e); seen.set(e.id, ver(e)) }
      for (const e of gone) { map.delete(e.id); map.delete(e.id + '~'); seen.set(e.id, ver(e)) }
    }, ORIGIN)
  }
  const soon = (ms = 80) => { if (!timer) timer = setTimeout(save, ms) }
  const onDown = () => { down = true }; const onUp = () => { down = false; soon(30) }
  host.addEventListener('pointerdown', onDown, true); window.addEventListener('pointerup', onUp, true); window.addEventListener('pointercancel', onUp, true)

  // ----- tài liệu -> bảng của mình -----
  let frame = 0
  const pull = (closing = false) => {
    frame = 0; if (!board || closed) return
    deferred.clear()
    const local = new Map(board.api.getSceneElementsIncludingDeleted().map((e) => [e.id, e])); const skip = busy(); const list = []; const have = new Set()
    for (const el of boardElements(ydoc, id)) {
      have.add(el.id); const mine = local.get(el.id)
      if (mine && (skip.includes(el.id) || ver(mine) === ver(el))) { list.push(mine); continue }
      if (mine && seen.get(el.id) !== ver(mine) && mine.version > el.version) { list.push(mine); continue } // mình vừa sửa, chưa kịp ghi
      seen.set(el.id, ver(el)); list.push(window.StudyBoard.repair([el])[0] || null)
    }
    for (const [k, e] of local) {
      if (have.has(k)) continue
      if (!seen.has(k) || e.isDeleted) { list.push(e); continue } // hình mới chưa ghi
      if (!closing && skip.includes(k)) { deferred.add(k); list.push(e); continue }
      const d = { ...e, isDeleted: true, version: e.version + 1 }; seen.set(k, ver(d)); list.push(d)
    }
    board.set(list.filter(Boolean))
  }
  const onMap = (e) => { if (e.transaction.origin !== ORIGIN && !frame) frame = requestAnimationFrame(() => pull()) }
  map.observe(onMap)
  const lockChanged = () => {
    if (!board) return
    const reading = isViewer(meta)
    board.viewOnly(reading); document.body.classList.toggle('board-locked', reading)
    if (reading) {
      // Bỏ nét đang vẽ dở để không gửi bù khi mở khoá.
      dirty = false; deferred.clear(); seen.clear()
      const list = boardElements(ydoc, id)
      list.forEach(e => seen.set(e.id, ver(e)))
      board.set(window.StudyBoard.repair(list))
    }
  }
  const onMeta = e => { if (e.keysChanged.has('pageLock')) lockChanged() }
  meta.observe(onMeta)

  // ----- con trỏ của nhau -----
  const aw = provider?.awareness; let told = 0; let late = 0; let mine = null
  const tell = () => { late = 0; told = Date.now(); if (!closed) aw?.setLocalStateField('board', mine) }
  const laser = laserLayer(host, packet => {
    clearTimeout(late); late = 0
    mine = packet ? { b: id, laser: packet } : null
    tell()
  })
  const onPointer = ({ pointer, button }) => {
    if (laser.active || pointer.tool === 'laser' || !aw || aw.getStates().size < 2) return
    mine = { b: id, x: Math.round(pointer.x), y: Math.round(pointer.y), ...(button === 'down' ? { d: 1 } : {}) }
    if (!late) late = setTimeout(tell, Math.max(0, 220 - (Date.now() - told))) // tối đa 4-5 lần mỗi giây, nhường sóng cho nét vẽ
  }
  let shown = ''
  const drawPeople = () => {
    if (!board || closed) return
    const m = new Map(); const lasers = new Set(); const { on, off } = prefs.carets
    // Vệt laser là để cả phòng nhìn theo nên luôn hiện; công tắc con trỏ chỉ ẩn mũi tên chuột của người khác.
    if (aw) for (const [cid, s] of aw.getStates()) {
      if (cid === aw.clientID || !s.board || s.board.b !== id) continue
      if (!s.board.laser && (!on || off.includes(s.user?.name || ''))) continue
      const c = hex(s.user?.color)
      if (s.board.laser) {
        const name = typeof s.user?.name === 'string' && s.user.name ? s.user.name.slice(0, 48) : t('Không tên')
        if (laser.receive(cid, s.board.laser, name, c)) lasers.add(cid)
        continue
      }
      m.set(String(cid), { username: s.user?.name || t('Không tên'), button: s.board.d ? 'down' : 'up', color: { background: c, stroke: c }, pointer: { x: +s.board.x || 0, y: +s.board.y || 0, tool: 'pointer' } })
    }
    laser.retain(lasers)
    const key = JSON.stringify([...m]); if (key !== shown) { shown = key; board.people(m) }
  }
  aw?.on('change', drawPeople); const peopleTimer = setInterval(drawPeople, 1000)

  // ----- giấy ô ly chạy theo bảng, sáng tối theo app -----
  const onScroll = (x, y, zoom) => { const z = (typeof zoom === 'object' ? zoom.value : zoom) || 1; let g = 24 * z; while (g < 12) g *= 2; while (g > 60) g /= 2; host.style.setProperty('--g', g + 'px'); host.style.backgroundPosition = `${x * z}px ${y * z}px` }
  const themes = new MutationObserver(() => board?.theme(theme())); themes.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })

  const tray = penTray(host, laser)
  let dots
  ;(async () => {
    const lib = await loadPack(); if (closed) return
    const first = boardElements(ydoc, id); first.forEach((e) => seen.set(e.id, ver(e)))
    host.innerHTML = ''
    const b = await lib.mount(host, {
      elements: first, viewOnly: isViewer(meta), theme: theme(), lang: prefs.lang === 'en' ? 'en' : 'vi-VN', hello: t('Vẽ thoải mái, nhấc bút là cả nhóm thấy.'),
      look: { ...tray.initial, currentItemFontFamily: 5, currentItemRoughness: 1, currentItemFillStyle: 'hachure', activeTool: { type: 'freedraw', customType: null, locked: true, lastActiveTool: null } },
      pen: tray.pen,
      onChange: (_, s) => {
        dirty = true
        tray.update(s)
        dots?.update()
        if (!down) soon()
      }, onPointer, onScroll
    })
    if (closed) return b.stop()
    board = b; window.board = b.api; board.viewOnly(isViewer(meta)); document.body.classList.toggle('board-locked', isViewer(meta)); pull()
    const s = b.api.getAppState(); tray.mount(b); drawPeople(); onScroll(s.scrollX, s.scrollY, s.zoom)
    dots = arrowDots(host, b, () => isViewer(meta))
  })().catch((e) => { console.error(e); if (!closed) host.innerHTML = `<p class="board-wait bad">${t('Không mở được bảng vẽ.')}</p>` })

  return () => {
    if (closed) return
    if (board) { document.activeElement?.blur?.(); down = false; dirty = true; clearTimeout(timer); save(true) }
    closed = true; clearTimeout(timer); clearTimeout(late); clearInterval(peopleTimer); cancelAnimationFrame(frame); themes.disconnect(); tray.stop(); dots?.stop()
    meta.unobserve(onMeta); document.body.classList.remove('board-locked'); map.unobserve(onMap); aw?.off('change', drawPeople); if (aw?.getLocalState()) aw.setLocalStateField('board', null)
    window.removeEventListener('pointerup', onUp, true); window.removeEventListener('pointercancel', onUp, true); host.removeEventListener('pointerdown', onDown, true)
    const b = board; board = null; if (b) setTimeout(() => b.stop())
  }
}

/// Vẽ ảnh tĩnh của bảng vào `box` và tự vẽ lại khi bảng đổi; chỉ nạp gói vẽ khi bảng sắp hiện trên màn hình
export function watchBoard (box, ydoc, id) {
  const map = boardMap(ydoc, id); let timer = 0; let seen = false; let off = false; let turn = 0
  const paint = async () => {
    const mine = ++turn; const els = boardElements(ydoc, id); let html = ''
    if (usable(els).length) { try { html = await boardSVG(els, theme() === 'dark') } catch (e) { console.error(e); html = '' } }
    if (off || mine !== turn) return
    const now = html || `<p class="board-empty">${icon('pen', 22)} ${t('Bảng vẽ còn trống. Bấm để vẽ.')}</p>`; if (box.shown !== now) { box.shown = now; box.innerHTML = now }
  }
  const soon = () => { if (seen && !timer) timer = setTimeout(() => { timer = 0; paint() }, 250) }
  const io = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) { seen = true; io.disconnect(); paint() } }, { rootMargin: '400px' }); io.observe(box)
  const themes = new MutationObserver(soon); themes.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
  map.observe(soon)
  return { paint: () => { seen = true; return paint() }, stop: () => { off = true; clearTimeout(timer); io.disconnect(); themes.disconnect(); map.unobserve(soon) } }
}

// ---------- Khối "Bảng vẽ" giữa trang ----------
const ydocOf = (editor) => editor.extensionManager.extensions.find((e) => e.name === 'collaboration')?.options.document
const providerOf = (editor) => editor.extensionManager.extensions.find((e) => e.name === 'collaborationCaret')?.options.provider
const copied = new Map() // bảng vừa chép: để dán sang trang khác
export const Board = Node.create({
  name: 'board', group: 'block', atom: true, draggable: true, selectable: true,
  addAttributes () { return { bid: { default: '', parseHTML: (el) => /^[\w-]{1,64}$/.test(el.dataset.bid || '') ? el.dataset.bid : randomId(), renderHTML: (a) => ({ 'data-bid': a.bid }) } } },
  parseHTML () { return [{ tag: 'div[data-type=board]' }] },
  renderHTML ({ HTMLAttributes }) { return ['div', { ...HTMLAttributes, 'data-type': 'board' }, t('Bảng vẽ')] },
  renderText () { return '[' + t('Bảng vẽ') + ']' },
  addCommands () {
    return { insertBoard: () => ({ chain }) => { const bid = randomId(); return chain().insertContent([{ type: 'board', attrs: { bid } }, { type: 'paragraph' }]).run() && (setTimeout(() => $(`[data-board="${bid}"]`)?.dispatchEvent(new CustomEvent('open-board')), 60), true) } }
  },
  addNodeView () {
    return ({ node, editor }) => {
      const ydoc = ydocOf(editor); const dom = document.createElement('div'); dom.className = 'board-block'; dom.dataset.board = node.attrs.bid; dom.contentEditable = 'false'
      dom.innerHTML = `<div class="board-pic"></div><button type="button" class="btn">${icon('pen', 18)} ${t('Mở bảng')}</button>`
      const w = watchBoard(dom.firstChild, ydoc, node.attrs.bid)
      const open = () => bigBoard({ ydoc, provider: providerOf(editor), id: node.attrs.bid, from: dom })
      dom.addEventListener('open-board', open); dom.ondblclick = open; $('button', dom).onclick = open; $('.board-pic', dom).onclick = () => { if (!dom.matches('.ProseMirror-selectednode:focus-within')) open() }
      return { dom, destroy: w.stop, ignoreMutation: () => true, stopEvent: (e) => !!e.target.closest?.('button') }
    }
  },
  addProseMirrorPlugins () { return [boardClipboard(this.editor)] }
})
const eachBoard = (f, fn) => f.descendants((n) => { if (n.type.name === 'board') fn(n); return true })
function boardClipboard (editor) {
  const ydoc = () => ydocOf(editor)
  return new Plugin({
    key: new PluginKey('board'),
    props: {
      transformCopied: (slice) => { copied.clear(); eachBoard(slice.content, (n) => { const d = new Y.Doc(); copyBoard(ydoc(), n.attrs.bid, d, 'x'); copied.set(n.attrs.bid, d) }); return slice },
      // bảng dán vào là một bản riêng, sửa bản này không đụng bản kia (trừ khi vừa cắt ra và dán lại)
      transformPasted: (slice, view) => {
        const used = new Set(); eachBoard(view.state.doc, (n) => used.add(n.attrs.bid))
        const fix = (f) => { const out = []; f.forEach((n) => {
          if (n.type.name !== 'board') { out.push(n.isText ? n : n.copy(fix(n.content))); return }
          let bid = n.attrs.bid; const src = copied.get(bid)
          if (used.has(bid) || !boardMap(ydoc(), bid).size) { bid = randomId(); if (src) copyBoard(src, 'x', ydoc(), bid) }
          used.add(bid); out.push(n.type.create({ bid }))
        }); return Fragment.from(out) }
        return new Slice(fix(slice.content), slice.openStart, slice.openEnd)
      }
    }
  })
}

/// Bảng phóng to phủ cửa sổ
export function bigBoard ({ ydoc, provider, id, from }) {
  if ($('.board-full')) return
  const box = document.createElement('div'); box.className = 'board-full'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-label', t('Bảng vẽ'))
  box.innerHTML = `<header><h2>${t('Bảng vẽ')}</h2><span class="board-acts"><button type="button" class="icon-btn" data-carets aria-label="${t('Con trỏ của người khác')}" title="${t('Con trỏ của người khác')}">${icon('cursor', 20)}</button><button type="button" class="btn primary">${t('Xong')}</button></span></header><div></div>`
  document.body.append(box); $('#app').inert = true
  const r = from?.getBoundingClientRect(); const start = r ? [{ clipPath: `inset(${Math.max(0, r.top)}px ${Math.max(0, innerWidth - r.right)}px ${Math.max(0, innerHeight - r.bottom)}px ${Math.max(0, r.left)}px round 14px)`, opacity: 0.4 }, { clipPath: 'inset(0 0 0 0)', opacity: 1 }] : [{ opacity: 0 }, { opacity: 1 }]
  play(box, start, { duration: 240 })
  const stop = openBoard(box.lastChild, { ydoc, provider, id })
  // Ẩn/hiện con trỏ của người khác ngay trong bảng, cùng công tắc với trang và Cài đặt
  const carets = $('[data-carets]', box); const aw = provider?.awareness
  const here = () => aw ? [...new Map([...aw.getStates()].filter(([cid, s]) => s.user && cid !== aw.clientID).map(([, s]) => [s.user.name || '', { name: s.user.name || '', color: s.user.color }])).values()] : []
  const drawCarets = () => {
    carets.classList.toggle('off', !prefs.carets.on)
    const list = $('#caret-menu'); if (list && box.isConnected) caretSwitches(list, here(), t('Chưa có ai khác mở tài liệu này.'), drawCarets)
  }
  carets.onclick = () => popover(carets, '<div id="caret-menu" class="caret-menu switches"></div>', drawCarets)
  aw?.on('change', drawCarets); drawCarets()
  const close = async () => {
    aw?.off('change', drawCarets); closePopover()
    stop(); $('#app').inert = false; window.removeEventListener('hashchange', close); box.classList.add('closing')
    await finished(play(box, [...start].reverse(), { duration: 180 })); box.remove(); from?.scrollIntoView?.({ block: 'nearest' }); $('.prose')?.focus({ preventScroll: true })
  }
  $('.btn.primary', box).onclick = close; window.addEventListener('hashchange', close)
}

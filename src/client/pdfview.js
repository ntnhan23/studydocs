// Đọc PDF ngay trong app: nạp pdf.js (nằm nén trong trang), vẽ ảnh nhỏ, lấy chữ, và trình xem phủ cửa sổ.
// PDF là dữ liệu không tin được: chạy trong một worker riêng cho mỗi lần mở (đóng là tắt hẳn), không chạy JavaScript,
// không có lớp liên kết hay biểu mẫu; worker cũng chịu CSP của trang nên không gọi được mạng.
import { t } from './prefs.js'
import { $, esc, popover } from './util.js'
import { icon } from './icons.js'
import { play, finished } from './motion.js'

let pack = null
const loadPack = () => (pack ||= (async () => {
  const bytes = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
  const { js, worker, fonts } = JSON.parse(await new Response(new Blob([bytes($('#pdf-pack').textContent.trim())]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text())
  const s = document.createElement('script'); s.textContent = js; document.head.append(s); s.remove()
  return {
    ...window.StudyPdf, worker: URL.createObjectURL(new Blob([worker], { type: 'text/javascript' })),
    Factory: class { async fetch ({ filename }) { if (!fonts[filename]) throw new Error('pdf: ' + filename); return bytes(fonts[filename]) } }
  }
})().catch((e) => { pack = null; throw e }))

const MAX_PAGES = 5000
/// Mở một PDF. Trả về { pdf, pages, stop }; lỗi có câu đọc được, e.locked = cần mật khẩu
export async function readPdf (blob, signal) {
  const lib = await loadPack(); signal?.throwIfAborted()
  let data
  try { data = new Uint8Array(await blob.arrayBuffer()) } catch { throw new Error(t('Không đọc được tệp. Nếu tệp nằm trên USB, kiểm tra USB còn cắm.')) }
  signal?.throwIfAborted()
  let port, worker, task, rejectLoad, loaded = false, stopped = false
  const stop = async () => {
    if (stopped) return
    stopped = true; signal?.removeEventListener('abort', abort)
    // Lúc đang mở thì dừng ngay. Khi đã mở, cho pdf.js dọn phông và lớp chữ, không chờ vô hạn.
    let timer
    try {
      const cleanup = task?.destroy().catch((e) => console.warn('PDF', e))
      if (loaded) await Promise.race([cleanup, new Promise((resolve) => { timer = setTimeout(resolve, 1000) })])
    } finally { clearTimeout(timer); port?.terminate(); worker?.destroy() }
  }
  const abort = () => { rejectLoad(signal.reason); stop() }
  try {
    port = new Worker(lib.worker)
    const failed = new Promise((resolve, reject) => { rejectLoad = reject; port.onerror = (e) => reject(new Error(e.message || 'worker')) })
    signal?.addEventListener('abort', abort, { once: true })
    worker = new lib.PDFWorker({ port, verbosity: 0 })
    task = lib.getDocument({ data, worker, verbosity: 0, useWorkerFetch: false, useWasm: false, useSystemFonts: true, BinaryDataFactory: lib.Factory, maxImageSize: 120e6 })
    const pdf = await Promise.race([task.promise, failed])
    if (!(pdf.numPages >= 1 && pdf.numPages <= MAX_PAGES)) throw new Error('numPages ' + pdf.numPages)
    await Promise.race([pdf.getPage(1), failed])
    loaded = true
    return { pdf, pages: pdf.numPages, stop }
  } catch (e) {
    stop(); if (signal?.aborted) throw e
    console.warn('PDF', e)
    throw Object.assign(new Error(e?.name === 'PasswordException' ? t('PDF này khoá bằng mật khẩu nên không mở được. Bỏ mật khẩu rồi đính kèm lại.') : t('Tệp PDF này hỏng hoặc không đúng dạng nên không đọc được.')), { locked: e?.name === 'PasswordException' })
  }
}

/// Ảnh trang đầu, dạng data URL không quá 4 KB (nó nằm ngay trong bài nên phải nhẹ); không vẽ được thì trả về ''
export async function thumbOf (pdf) {
  try {
    const page = await pdf.getPage(1); const one = page.getViewport({ scale: 1 }); const big = document.createElement('canvas')
    const viewport = page.getViewport({ scale: 480 / Math.max(one.width, one.height) }); big.width = Math.ceil(viewport.width); big.height = Math.ceil(viewport.height)
    await page.render({ canvas: big, viewport }).promise
    const c = document.createElement('canvas')
    for (const [side, q] of [[168, 0.6], [168, 0.4], [140, 0.35], [110, 0.3], [80, 0.25], [48, 0.2]]) {
      const k = side / Math.max(big.width, big.height); c.width = Math.max(1, Math.round(big.width * k)); c.height = Math.max(1, Math.round(big.height * k))
      const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(big, 0, 0, c.width, c.height)
      const out = c.toDataURL('image/webp', q); if (!out.startsWith('data:image/webp')) return ''
      if (out.length <= 4096) return out
    }
  } catch (e) { console.warn('PDF', e) }
  return ''
}

// ---------- Chữ ----------
// Đọc từng đợt để cả lớp chữ và chỉ mục đều có giới hạn, kể cả khi PDF nén rất nhỏ.
const PAGE_TEXT = 65536; const DOC_TEXT = 2000000
async function contentOf (page, limit, alive) {
  const reader = page.streamTextContent().getReader()
  const content = { items: [], styles: Object.create(null), lang: null, used: 0 }
  while (alive() && content.used < limit && content.items.length < 10000) {
    const { done, value } = await reader.read()
    if (done) return content
    content.lang ??= value.lang
    Object.assign(content.styles, value.styles)
    for (const it of value.items) {
      if (content.used >= limit || content.items.length >= 10000) break
      const str = it.str.length <= limit - content.used ? it.str : it.str.slice(0, limit - content.used).split('').join('')
      const hasEOL = it.hasEOL && content.used + str.length < limit
      content.items.push({ ...it, str, hasEOL })
      content.used += str.length + Number(!!hasEOL)
    }
  }
  content.partial = true
  reader.cancel(new Error('PDF text limit')).catch((e) => { if (alive()) console.warn('PDF', e) })
  return content
}
const textOf = (items) => items.map((x) => x.str + (x.hasEOL ? '\n' : '')).join('').replace(/\0/g, '').normalize('NFC').trim()
/// Chữ của mọi trang, lần lượt từ trang đầu. each(số trang, items) được gọi ngay khi đọc xong từng trang
export async function pagesText (pdf, each, alive = () => true, start = 1) {
  const out = []; let left = DOC_TEXT; let bytes = 0
  const encoder = new TextEncoder()
  for (let n = start; n <= pdf.numPages && alive(); n++) {
    let items = []
    try {
      const content = await contentOf(await pdf.getPage(n), PAGE_TEXT, alive)
      items = content.items
      if (content.partial) out.partial = true
    } catch (e) { if (!alive()) break; out.partial = true; console.warn('PDF', e) }
    if (!alive()) break
    const text = textOf(items)
    left -= text.length
    // Chỉ mục nền giữ phần đầu, không ảnh hưởng đến tìm tiếp trong trình xem.
    if (!each) {
      out.push((left < 0 ? text.slice(0, left) : text).replace(/[\uD800-\uDBFF]$/, ''))
      if (left <= 0 || n >= 500 || out.partial) { out.partial ||= left < 0 || n < pdf.numPages; break }
      if (n % 5 === 0) await new Promise((resolve) => setTimeout(resolve))
      continue
    }
    if (start === 1 && !out.more) {
      bytes += encoder.encode(JSON.stringify(text)).length + 1
      if (bytes > (32 << 20) - 1024) out.more = n
      else out.push(text)
    }
    each?.(n, items, left < 0)
    if (n % 20 === 0) await new Promise((resolve) => setTimeout(resolve))
  }
  return out
}
// Bỏ dấu, viết thường, gộp khoảng trắng. Chỉ ghi vị trí đầu và cuối của các kết quả cần tô.
const bare = new Map()
const foldChar = (c) => { let x = bare.get(c); if (x == null) bare.set(c, x = /\s/.test(c) ? ' ' : c.normalize('NFD').replace(/\p{M}/gu, '').replace(/\u0111/gi, 'd').toLowerCase()); return x }
function fold (items, offsets) {
  let s = ''
  const put = (c, i, j) => {
    for (const x of foldChar(c)) if (x !== ' ' || (s && !s.endsWith(' '))) {
      if (offsets) for (let k = s.length; k < s.length + x.length; k++) if (offsets.has(k)) offsets.set(k, [i, j])
      s += x
    }
  }
  items.forEach((it, i) => { for (let j = 0; j < it.str.length; j++) put(it.str[j], i, j); if (it.hasEOL) put(' ', i, it.str.length) })
  return s
}

// ---------- Trình xem ----------
const PT = 96 / 72; const MIN = 0.25; const MAX = 5; const GAP = 18
const MAX_AREA = 16e6 // một canvas không quá chừng này điểm ảnh
let shut = null
export const closePdf = () => shut?.()

/// Mở trình xem phủ cửa sổ. page = trang cần tới, find = chữ cần tìm sẵn
export async function openPdf ({ blob, name, page = 1, find = '', from = null, onSave }) {
  closePdf()
  const ac = new AbortController(); const on = (el, ev, f, o) => el.addEventListener(ev, f, { signal: ac.signal, ...o }); let gone = false; let doc = null; let lib = null
  const btn = (cls, ic, label) => `<button type="button" class="icon-btn ${cls}" title="${label}" aria-label="${label}">${icon(ic, 20)}</button>`
  const box = document.createElement('div'); box.className = 'pdf-full'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-label', name)
  const result = !!find && !!history.state?.search
  const label = result ? t('Kết quả tìm') : $('#title')?.value || t('Bài ghi')
  const back = esc(t('Quay lại {name}', { name: label }))
  box.innerHTML = `<header><button class="btn go-back" title="${back}" aria-label="${back}">${icon('back')}<span>${esc(label)}</span></button><h2 title="${esc(name)}">${esc(name)}</h2>
      <div class="pdf-tools" hidden><label class="pdf-page"><span>${t('Trang')}</span><input inputmode="numeric" autocomplete="off" aria-label="${t('Số trang')}"><span class="pdf-of"></span></label><i class="sep"></i>
        ${btn('pdf-out', 'minus', t('Thu nhỏ (Ctrl -)'))}<button type="button" class="pdf-zoom" title="${t('Mức phóng')}" aria-label="${t('Mức phóng')}"></button>${btn('pdf-in', 'plus', t('Phóng to (Ctrl +)'))}${btn('pdf-fit', 'fit', t('Vừa bề ngang (Ctrl 0)'))}<i class="sep"></i>${btn('pdf-look', 'search', t('Tìm trong tệp (Ctrl+F)'))}</div>
      <div class="pdf-ends">${onSave ? btn('pdf-save', 'download', t('Lưu ra máy')) : ''}<button type="button" class="btn primary pdf-done">${t('Xong')}</button></div></header>
    <form class="pdf-find" role="search" hidden>${icon('search', 18)}<input type="text" autocomplete="off" spellcheck="false" aria-label="${t('Tìm trong tệp (Ctrl+F)')}" placeholder="${t('Tìm trong tệp, gõ không dấu cũng được')}"><span role="status"></span>${btn('pdf-prev', 'up', t('Kết quả trước'))}${btn('pdf-next', 'down', t('Kết quả sau'))}${btn('pdf-unfind', 'close', t('Đóng tìm kiếm'))}</form>
    <div class="pdf-scroll" tabindex="0"><p class="board-wait">${t('Đang mở tệp...')}</p></div>`
  const scroll = $('.pdf-scroll', box); const list = document.createElement('div'); list.className = 'pdf-pages'
  document.body.append(box); $('#app').inert = true; play(box, [{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }], { duration: 200 }); scroll.focus({ preventScroll: true })
  // PDF mở từ bài có một bước riêng để nút Back của trình duyệt chỉ đóng tệp.
  if (!result) history.pushState({ ...history.state, pdf: true }, '')
  const close = async () => {
    if (gone) return; gone = true; if (shut === close) shut = null
    if (!result && history.state?.pdf) history.back()
    ac.abort(); sized.disconnect(); cancelAnimationFrame(frame); clearTimeout(typing); task?.cancel(); for (const i of [...live.keys()]) drop(i)
    globalThis.CSS?.highlights?.delete('pdf-hit'); CSS.highlights?.delete('pdf-now'); doc?.stop()
    $('#app').inert = false; box.classList.add('closing'); from?.focus?.({ preventScroll: true })
    await finished(play(box, [{ opacity: 1 }, { opacity: 0, transform: 'translateY(14px)' }], { duration: 140 })); box.remove()
  }
  shut = close

  // ----- trang: khung giữ chỗ cho mọi trang, chỉ vài trang quanh chỗ đang xem có canvas và lớp chữ -----
  const sheets = []; const live = new Map() // số thứ tự -> { canvas, scale, layer, divs }
  // fit: đang giữ vừa bề ngang, không quá mức này; 0 = người xem tự chọn mức
  let scale = 1; let fit = 1.5 * PT; let frame = 0; let task = null; let painting = -1; let shown = 0
  const resize = (i, w, h) => { const el = sheets[i]; el.w = w; el.h = h; el.style.setProperty('--w', w); el.style.setProperty('--h', h) }
  const at = (y) => { let a = 0; let b = sheets.length - 1; while (a < b) { const m = (a + b + 1) >> 1; if (sheets[m].offsetTop <= y) a = m; else b = m - 1 } return a }
  /// Làm f() (đổi cỡ) mà chỗ đang đọc ở độ cao y của khung nhìn vẫn đứng yên
  const hold = (f, y = 0) => {
    const i = at(scroll.scrollTop + y); const el = sheets[i]; const part = (scroll.scrollTop + y - el.offsetTop) / el.offsetHeight; const mid = (scroll.scrollLeft + scroll.clientWidth / 2) / scroll.scrollWidth
    f(); scroll.scrollTop = el.offsetTop + part * el.offsetHeight - y; scroll.scrollLeft = mid * scroll.scrollWidth - scroll.clientWidth / 2
  }
  const fitted = () => { const w = Math.max(...[...new Set([at(scroll.scrollTop), 0])].map((i) => sheets[i].w)); return Math.min(fit, (scroll.clientWidth - 2 * GAP) / w) }
  const setScale = (s, y) => {
    s = Math.max(MIN * PT, Math.min(MAX * PT, s)); if (Math.abs(s - scale) < 1e-4) return; task?.cancel()
    hold(() => { scale = s; list.style.setProperty('--total-scale-factor', s) }, y); $('.pdf-zoom', box).textContent = Math.round(s / PT * 100) + '%'; look()
  }
  const zoom = (k, y = scroll.clientHeight / 2) => { fit = 0; setScale(scale * k, y) }
  const fitWidth = () => { fit = Infinity; setScale(fitted(), 0) }
  const goto = (n) => { n = Math.max(1, Math.min(sheets.length, n)); scroll.scrollTop = sheets[n - 1].offsetTop - GAP; look() }
  const drop = (i) => { const p = live.get(i); live.delete(i); if (p.canvas) { p.canvas.width = p.canvas.height = 0 } p.text?.cancel(); sheets[i].replaceChildren(); if (!gone) doc.pdf.getPage(i + 1).then((x) => x.cleanup(), () => {}) }
  const look = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; if (!gone) arrange() }) }
  function arrange () {
    const top = scroll.scrollTop; const a = at(top); const b = at(top + scroll.clientHeight); const now = at(top + scroll.clientHeight / 3)
    if (shown !== now + 1) { shown = now + 1; const inp = $('.pdf-page input', box); if (document.activeElement !== inp) inp.value = shown }
    for (const i of [...live.keys()]) if (i < a - 2 || i > b + 2) { if (painting === i) task?.cancel(); drop(i) }
    if (painting >= 0) return
    const order = []; for (let i = a; i <= b; i++) order.push(i); order.push(b + 1, a - 1)
    const next = order.find((i) => i >= 0 && i < sheets.length && live.get(i)?.scale !== scale); if (next != null) paint(next)
  }
  async function paint (i) {
    painting = i; const s = scale; const p = live.get(i) || {}; live.set(i, p)
    try {
      const pg = await doc.pdf.getPage(i + 1); const one = pg.getViewport({ scale: 1 }); if (gone) return
      if (sheets[i].w !== one.width || sheets[i].h !== one.height) hold(() => resize(i, one.width, one.height))
      const dpr = Math.min(3, devicePixelRatio || 1); const k = Math.min(dpr, Math.sqrt(MAX_AREA / (one.width * one.height)) / s, 16000 / (Math.max(one.width, one.height) * s))
      const viewport = pg.getViewport({ scale: s * k }); const canvas = document.createElement('canvas'); canvas.width = Math.max(1, Math.round(viewport.width)); canvas.height = Math.max(1, Math.round(viewport.height))
      task = pg.render({ canvas, viewport }); await task.promise
      if (live.get(i) !== p || gone) { canvas.width = 0; return }
      if (p.canvas) { p.canvas.replaceWith(canvas); p.canvas.width = p.canvas.height = 0 } else sheets[i].prepend(canvas)
      p.canvas = canvas; p.scale = s
      if (!p.layer) write(i, p, pg)
    } catch (e) {
      if (e?.name === 'RenderingCancelledException' || gone || live.get(i) !== p) return
      console.warn('PDF', e); p.scale = s; if (!p.canvas) sheets[i].innerHTML = `<p class="bad">${t('Không vẽ được trang này.')}</p>`
    } finally { painting = -1; task = null; if (!gone) look() }
  }
  async function write (i, p, pg) { // lớp chữ trong suốt nằm trên ảnh: để bôi đen, chép, tô sáng
    const layer = p.layer = document.createElement('div'); layer.className = 'textLayer'
    try {
      const content = await contentOf(pg, PAGE_TEXT, () => live.get(i) === p && !gone); p.items = content.items; if (live.get(i) !== p || gone) return
      p.text = new lib.TextLayer({ textContentSource: content, container: layer, viewport: pg.getViewport({ scale: 1 }) })
      await p.text.render(); if (live.get(i) !== p || gone) return
      const end = document.createElement('div'); end.className = 'endOfContent'; layer.append(end); sheets[i].append(layer); p.divs = p.text.textDivs; mark()
    } catch (e) { if (e?.name !== 'AbortException' && !gone) console.warn('PDF', e) }
  }

  // ----- tìm -----
  const folded = []; let hits = []; let cur = -1; let typing = 0; let reading = true; let wanted = null; let query = ''
  const finder = $('.pdf-find', box); const input = $('input', finder); const status = $('[role=status]', finder)
  let overflowQuery = 0; let overflow = 0; let partial = false; let scan = 0; let scanning = false; let target = 0
  const search = (n, s) => {
    if (!query || !s || (target && n !== target)) return
    const terms = target ? [...new Set(query.split(' '))].slice(0, 8) : [query]
    for (const term of terms) {
      for (let k = s.indexOf(term); k >= 0 && hits.length < 5000; k = s.indexOf(term, k + term.length)) hits.push({ page: n, k, length: term.length })
    }
    if (target) hits.sort((a, b) => a.k - b.k)
  }
  const tell = () => {
    const busy = reading || scanning
    const warning = t('Chỉ tìm được trong một phần văn bản.')
    const count = t('{n} trên {all}', { n: cur + 1, all: hits.length })
    status.textContent = !query ? '' : hits.length ? count + (busy ? '+' : '') + (partial ? ' ' + warning : '')
      : busy ? t('Đang tìm...') : partial ? warning : folded.some(Boolean) || overflow ? t('Không thấy') : t('Tệp này không có chữ để tìm, có lẽ là bản quét.')
  }
  const append = (n, s) => {
    const had = hits.length
    search(n, s)
    if (!had && hits.length) go(0); else tell()
  }
  // Chỉ giữ hai triệu ký tự đã bỏ dấu. Phần sau được đọc từng trang theo truy vấn, không lưu trang trống giả.
  const more = async () => {
    if (!overflow || !query || (target && target < overflow)) return
    const id = ++scan; scanning = true; tell()
    const texts = await pagesText(doc.pdf, (n, items) => append(n, fold(items)), () => !gone && id === scan, overflow)
    if (gone || id !== scan) return
    partial ||= !!texts.partial; scanning = false; tell()
  }
  const ask = (q, requested = 0) => {
    scan++; scanning = false; target = requested
    const start = target || at(scroll.scrollTop + 10) + 1; query = fold([{ str: q }]).trim(); hits = []; cur = -1; wanted = null
    if (query) folded.forEach((s, n) => search(n, s))
    if (hits.length) go(Math.max(0, hits.findIndex((h) => h.page >= start))); else mark()
    if (!reading) more()
    tell()
  }
  const go = (k) => { if (!hits.length) return; cur = (k + hits.length) % hits.length; wanted = hits[cur]; const p = live.get(wanted.page - 1); if (!p?.divs) goto(wanted.page); mark(); tell() }
  function mark () { // tô bằng CSS Custom Highlight: không phải chẻ các mẩu chữ
    if (!globalThis.Highlight || !CSS.highlights) return
    const all = []; const one = []
    for (const [i, p] of live) {
      if (!p.divs || !query) continue
      const mine = hits.filter((h) => h.page === i + 1); if (!mine.length) continue
      if (p.target !== target || p.query !== query || p.count !== mine.length) {
        p.target = target; p.query = query; p.count = mine.length; p.where = new Map()
        for (const h of mine) { p.where.set(h.k, null); p.where.set(h.k + h.length - 1, null) }
        fold(p.items, p.where)
      }
      for (const h of mine) {
        const a = p.where.get(h.k); const b = p.where.get(h.k + h.length - 1); const A = p.divs[a?.[0]]?.firstChild; const B = p.divs[b?.[0]]?.firstChild; if (!A || !B) continue
        const r = new Range(); r.setStart(A, Math.min(a[1], A.length)); r.setEnd(B, Math.min(b[1] + 1, B.length)); (h === hits[cur] ? one : all).push(r)
        if (h === wanted) { wanted = null; const q = r.getBoundingClientRect(); const s = scroll.getBoundingClientRect(); if (q.top < s.top + 40 || q.bottom > s.bottom - 40) scroll.scrollTop += q.top - s.top - s.height / 3; if (q.left < s.left || q.right > s.right) scroll.scrollLeft += q.left - s.left - s.width / 3 }
      }
    }
    CSS.highlights.set('pdf-hit', new Highlight(...all)); CSS.highlights.set('pdf-now', Object.assign(new Highlight(...one), { priority: 1 }))
  }
  const showFind = (yes) => { finder.hidden = !yes; if (yes) { input.focus(); input.select() } else { find = ''; clearTimeout(typing); input.value = ''; ask(''); scroll.focus({ preventScroll: true }) } }

  // ----- nút, phím, chuột -----
  on($('.pdf-done', box), 'click', close); if (onSave) on($('.pdf-save', box), 'click', onSave)
  on($('.go-back', box), 'click', () => history.back())
  on(window, 'popstate', close)
  on(window, 'hashchange', close); on(window, 'studydocs-jump', close)
  const num = $('.pdf-page input', box); const turn = () => { const n = parseInt(num.value, 10); if (n) goto(n); num.value = Math.max(1, Math.min(sheets.length, n || shown)) }
  on(num, 'focus', () => num.select()); on(num, 'change', turn); on(num, 'keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); turn(); scroll.focus({ preventScroll: true }) } })
  on($('.pdf-in', box), 'click', () => zoom(1.2)); on($('.pdf-out', box), 'click', () => zoom(1 / 1.2)); on($('.pdf-fit', box), 'click', fitWidth); on($('.pdf-look', box), 'click', () => showFind(finder.hidden))
  on($('.pdf-zoom', box), 'click', (e) => popover(e.currentTarget, [[t('Vừa bề ngang'), 0], ...[50, 75, 100, 125, 150, 200, 300].map((x) => [x + '%', x])].map(([s, v]) => `<button class="dd-item" data-z="${v}">${s}</button>`).join(''), (el) => { el.onclick = (x) => { const z = x.target.closest('[data-z]'); if (!z) return; el.remove(); if (+z.dataset.z) zoom(+z.dataset.z / 100 * PT / scale); else fitWidth() } }))
  on(finder, 'submit', (e) => { e.preventDefault(); go(cur + 1) }); on(input, 'input', () => { find = ''; clearTimeout(typing); typing = setTimeout(() => ask(input.value), 180) })
  on(input, 'keydown', (e) => { if (e.key === 'Enter' && e.shiftKey) { e.preventDefault(); go(cur - 1) } })
  on($('.pdf-prev', box), 'click', () => go(cur - 1)); on($('.pdf-next', box), 'click', () => go(cur + 1)); on($('.pdf-unfind', box), 'click', () => showFind(false))
  on(scroll, 'scroll', look, { passive: true })
  on(scroll, 'wheel', (e) => { if (!e.ctrlKey && !e.metaKey) return; e.preventDefault(); zoom(Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) / 300), e.clientY - scroll.getBoundingClientRect().top) }, { passive: false })
  on(list, 'pointerdown', (e) => e.target.closest('.textLayer')?.classList.add('selecting')); on(window, 'pointerup', () => list.querySelectorAll('.selecting').forEach((x) => x.classList.remove('selecting')))
  on(scroll, 'copy', (e) => { const s = getSelection().toString(); if (s) { e.preventDefault(); e.clipboardData.setData('text/plain', s.replace(/\0/g, '').normalize('NFC')) } })
  on(window, 'keydown', (e) => {
    if ($('dialog[open]')) return // đang ở hộp thoại khác (Ctrl+K)
    const mod = e.ctrlKey || e.metaKey; const k = e.key.toLowerCase(); const typed = e.target.matches?.('input'); let did = true
    if (k === 'escape') { if ($('#dropdown')) return; if (!finder.hidden) showFind(false); else close() } else if (!sheets.length) did = false
    else if (mod && k === 'f') showFind(true)
    else if (mod && (k === '+' || k === '=')) zoom(1.2)
    else if (mod && (k === '-' || k === '_')) zoom(1 / 1.2)
    else if (mod && k === '0') fitWidth()
    else if (mod && k === 'p') did = true // không in nhầm trang đang nằm phía dưới
    else if (k === 'f3') go(cur + (e.shiftKey ? -1 : 1))
    else if (typed || mod) did = false
    else if (k === 'home') goto(1)
    else if (k === 'end') scroll.scrollTop = scroll.scrollHeight
    else if (k === 'arrowright') goto(at(scroll.scrollTop + GAP + 2) + 2)
    else if (k === 'arrowleft') goto(at(scroll.scrollTop + GAP + 2))
    else if (['arrowdown', 'arrowup', 'pagedown', 'pageup', ' '].includes(k) && !e.target.closest('button, .pdf-scroll')) scroll.focus({ preventScroll: true }), did = false
    else did = false
    if (did) { e.preventDefault(); e.stopPropagation() }
  }, { capture: true })
  const sized = new ResizeObserver(() => { if (fit && sheets.length) setScale(fitted(), 0); look() })

  try {
    doc = await readPdf(blob, ac.signal); lib = await loadPack(); if (gone) return doc.stop()
    const one = (await doc.pdf.getPage(1)).getViewport({ scale: 1 }) // mọi trang tạm lấy cỡ trang đầu, vẽ tới đâu sửa tới đó
    if (gone) return
    for (let i = 0; i < doc.pages; i++) { const el = document.createElement('div'); el.className = 'pdf-sheet'; el.dataset.page = i + 1; sheets.push(el); resize(i, one.width, one.height) }
    list.append(...sheets); scroll.replaceChildren(list); list.style.setProperty('--total-scale-factor', scale = 0.01); $('.pdf-tools', box).hidden = false
    $('.pdf-of', box).textContent = '/ ' + doc.pages; setScale(fitted(), 0); sized.observe(scroll)
    if (page > 1) goto(page)
    if (find) { showFind(true); input.value = find; scroll.focus({ preventScroll: true }) }
    look()
    if (find) { find = ''; ask(input.value, page) }
    const texts = await pagesText(doc.pdf, (n, items, extra) => {
      if (gone) return
      if (extra) {
        if (!overflow) { overflow = n; overflowQuery = scan }
        if (query && overflowQuery === scan) append(n, fold(items))
        return
      }
      folded[n] = fold(items)
      if (query) append(n, folded[n])
    }, () => !gone)
    reading = false; if (gone) return
    partial = !!texts.partial
    if (overflow && overflowQuery !== scan) more()
    tell()
  } catch (e) { if (!gone) { console.warn('PDF', e); scroll.innerHTML = `<p class="board-wait bad">${esc(e.message)}</p>` } }
}

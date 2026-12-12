// Chuyển động của giao diện. Mọi hiệu ứng chạy bằng play() để một chỗ lo việc tắt:
// khi người dùng tắt trong Cài đặt hoặc hệ điều hành yêu cầu giảm chuyển động thì chỉ còn mờ dần.
// Phần CSS tương ứng nằm ở cuối style.css, theo thuộc tính data-motion trên thẻ html.
import { prefs, t } from './prefs.js'

export const EASE = 'cubic-bezier(.2,.8,.2,1)'
export const BOUNCE = 'cubic-bezier(.3,1.6,.5,1)'
const reduced = matchMedia('(prefers-reduced-motion: reduce)')
export const calm = () => !prefs.motion || reduced.matches
const mark = () => { document.documentElement.dataset.motion = calm() ? 'off' : 'on' }
reduced.addEventListener('change', mark); mark()
export function setMotion (on) { prefs.setMotion(on); mark() }

export function play (el, frames, opt = {}) {
  if (!el || document.hidden) return null
  if (calm()) {
    frames = frames.map((f) => ({ opacity: f.opacity ?? 1 })); if (frames.every((f) => f.opacity === 1)) return null
    opt = { duration: 120, pseudoElement: opt.pseudoElement }
  }
  return el.animate(frames, { duration: 220, easing: EASE, fill: 'backwards', ...opt })
}
const after = (anim, fn) => { if (anim) anim.finished.then(fn, fn); else fn() }
export const finished = (anim) => anim ? anim.finished.catch(() => {}) : Promise.resolve()

export const slideIn = (el, opt) => play(el, [{ transform: 'translateY(10px)', opacity: 0 }, { transform: 'none', opacity: 1 }], opt)
export const pop = (el, opt) => play(el, [{ transform: 'scale(.6)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 260, easing: BOUNCE, ...opt })
export const shake = (el) => play(el, [0, -5, 5, -3, 3, 0].map((x) => ({ transform: `translateX(${x}px)` })), { duration: 300, easing: 'linear' })
/// Viền dạ quang nháy một lần: việc vừa làm đã xong
export const flash = (el) => play(el, [{ outline: '3px solid var(--marker)', outlineOffset: '2px' }, { outline: '3px solid transparent', outlineOffset: '5px' }], { duration: 600 })
export const TICK = '<svg class="tick" viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><path pathLength="1" d="M3.500 10.800c1.700 1.300 2.900 2.800 4 4.700C9.600 10.500 12.500 7 17 4"/></svg>'
export const SPIN = '<svg class="spin" viewBox="0 0 20 20" width="15" height="15" aria-hidden="true"><path d="M10 2.500c4.600-.2 7.700 3.300 7.500 7.500-.2 4.400-3.400 7.600-7.700 7.400-4-.2-7-3.200-7.200-7"/></svg>'

/// Một tấm đứng yên tại `r` trên mọi thứ, chạy xong thì tự biến mất
function ghost (node, r, frames, opt) {
  if (calm() || document.hidden) return
  node.removeAttribute('id'); node.setAttribute('aria-hidden', 'true'); node.inert = true
  Object.assign(node.style, { position: 'fixed', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px', margin: 0, zIndex: 40, pointerEvents: 'none' })
  document.body.append(node); after(play(node, frames, opt), () => node.remove())
}
const move = (from, to) => `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width}, ${from.height / to.height})`

/// Mở vở: bìa phóng từ chỗ cuốn vở tới đầu trang, tờ bìa lật sang trái. from = { r, node }
export function openBook (from, cover) {
  const r = cover.getBoundingClientRect()
  play(cover, [{ transformOrigin: '0 0', transform: move(from.r, r), opacity: 0.5 }, { transformOrigin: '0 0', transform: 'none', opacity: 1 }], { duration: 320 })
  for (const c of cover.children) play(c, [{ opacity: 0 }, { opacity: 1 }], { duration: 180, delay: 150 })
  ghost(from.node, from.r, [{ transformOrigin: '0 50%', transform: 'perspective(900px) rotateY(0)', opacity: 1 }, { transformOrigin: '0 50%', transform: `translate(${r.left - from.r.left}px, ${r.top - from.r.top}px) perspective(900px) rotateY(-100deg)`, opacity: 0.6 }], { duration: 320 })
}
/// Mở trang: một tờ giấy phóng từ dòng vừa bấm tới tờ giấy soạn thảo
export function openSheet (from, paper) {
  const p = paper.getBoundingClientRect(); const r = { left: p.left, top: p.top, width: p.width, height: Math.min(p.height, innerHeight - p.top) }
  const g = document.createElement('div'); g.className = 'sheet-ghost'
  ghost(g, r, [{ transformOrigin: '0 0', transform: move(from.r, r), opacity: 1 }, { offset: 0.7, opacity: 1 }, { transformOrigin: '0 0', transform: 'none', opacity: 0 }], { duration: 300 })
  play(paper, [{ opacity: 0 }, { opacity: 1 }], { duration: 160, delay: 130 })
}

/// Thay ruột của `el` bằng `html`: mục cũ trượt tới chỗ mới, mục mới bật vào, mục bị bỏ thu nhỏ rồi biến mất, số đổi thì lăn
const ITEMS = ':scope > li, :scope > ul > li, :scope > .tag, :scope > .avatar'
const keyOf = (n) => n.dataset.key || n.querySelector('a')?.getAttribute('href') || (n.matches('.avatar') ? n.title : n.matches('.tag') ? n.textContent : '')
export function repaint (el, html, { intro = false } = {}) {
  const first = !el.painted; el.painted = true
  const before = el.querySelectorAll(ITEMS); const quiet = calm() || document.hidden || before.length > 60 || (first && !intro)
  const old = new Map(); const nums = [...el.querySelectorAll('[data-n]')].map((n) => n.textContent)
  if (!quiet && !first) before.forEach((n) => { const k = keyOf(n); if (k) old.set(k, { n, r: n.getBoundingClientRect() }) })
  el.innerHTML = html
  if (quiet) return
  let fresh = 0
  for (const n of el.querySelectorAll(ITEMS)) {
    const k = keyOf(n); const had = old.get(k)
    if (had) {
      old.delete(k); const r = n.getBoundingClientRect(); const x = had.r.left - r.left; const y = had.r.top - r.top
      if (Math.abs(x) + Math.abs(y) > 1) play(n, [{ transform: `translate(${x}px, ${y}px)` }, { transform: 'none' }], { duration: 260 })
    } else if (k) (n.matches('.avatar, .tag') ? pop : slideIn)(n, { delay: Math.min(fresh++, 8) * 40 })
  }
  if (old.size <= 4) for (const { n, r } of old.values()) if (r.width && !el.closest('#pins')) {
    const box = el.cloneNode(false); box.className += ' leaving'; box.append(n)
    ghost(box, r, [{ transform: 'none', opacity: 1 }, { transform: 'scale(.86)', opacity: 0 }], { duration: 200 })
  }
  el.querySelectorAll('[data-n]').forEach((n, i) => { if (nums[i] != null) roll(n, n.textContent, nums[i]) })
}
export const num = (n) => `<span class="roll" data-n>${n}</span>`
/// Đổi số kiểu đồng hồ: số cũ trôi lên, số mới trôi vào
export function roll (el, value, was = el.textContent) {
  value = String(value); if (el.textContent !== value) el.textContent = value
  if (was === value || !was || !value || calm()) return
  el.dataset.was = was
  play(el, [{ transform: 'translateY(75%)' }, { transform: 'none' }], { duration: 260 })
  play(el, [{ opacity: 1, transform: 'translateY(-75%)' }, { opacity: 0, transform: 'translateY(-75%)' }], { duration: 200, pseudoElement: '::after' })
}

/// Nút phải giữ mới chạy. Nét mực tô dần quanh viền cho biết còn bao lâu.
export function holdButton (b, done, ms = 700) {
  b.insertAdjacentHTML('beforeend', '<svg class="hold" aria-hidden="true"><rect x="1" y="1" width="100%" height="100%" rx="10" pathLength="1"/></svg>')
  let run = null
  const start = () => {
    if (run) return
    run = b.querySelector('.hold rect').animate([{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: ms, fill: 'forwards' })
    run.onfinish = () => { run = null; done() }
  }
  const stop = () => { run?.cancel(); run = null }
  b.addEventListener('pointerdown', (e) => { if (e.button === 0) start() })
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel', 'blur', 'keyup']) b.addEventListener(ev, stop)
  b.addEventListener('keydown', (e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); start() } })
  // trình đọc màn hình bấm hộ thì không có chuột hay phím đi kèm
  b.addEventListener('click', (e) => { e.preventDefault(); if (e.detail === 0 && !run) done(); else shake(b) })
}

/// Đổi cả trang một lượt (sáng/tối): mờ chéo một tấm ảnh chụp, nhẹ hơn chuyển màu từng phần tử
export function crossfade (fn) {
  if (document.startViewTransition && !document.hidden) document.startViewTransition(fn).finished.catch(() => {}); else fn()
}
/// Thu gọn / mở thanh bên. change() đổi bố cục ngay, phần nhìn trượt theo sau
export function slideSide (side, view, change) {
  const was = side.getBoundingClientRect(); const copy = was.width ? side.cloneNode(true) : null
  change()
  const now = side.getBoundingClientRect(); const dx = was.width - now.width; if (!dx) return
  play(view, [{ transform: `translateX(${dx}px)` }, { transform: 'none' }], { duration: 240 })
  if (now.width) play(side, [{ transform: 'translateX(-100%)' }, { transform: 'none' }], { duration: 240 })
  else { copy.classList.add('side-ghost'); ghost(copy, was, [{ transform: 'none' }, { transform: 'translateX(-100%)' }], { duration: 240 }) }
}

/// Con trỏ của người khác trượt tới chỗ mới thay vì nhảy. Gọi sau mỗi lần trang đổi; không có ai thì không tốn gì.
export function glideCarets (page) {
  let last = new Map(); let frame = 0
  const look = () => {
    frame = 0; const els = page.querySelectorAll('.collaboration-carets__caret'); const next = new Map()
    if (els.length && !calm()) {
      const o = page.getBoundingClientRect()
      els.forEach((el) => {
        const r = el.getBoundingClientRect(); if (!r.height) return
        let k = el.dataset.user; while (next.has(k)) k += '+'
        const at = [r.left - o.left, r.top - o.top]; next.set(k, at); const had = last.get(k); if (!had) return
        const x = had[0] - at[0]; const y = had[1] - at[1]; if (Math.abs(x) + Math.abs(y) < 1) return
        const f = [{ transform: `translate(${x}px, ${y}px)` }, { transform: 'none' }]; const o80 = { duration: 80, easing: 'linear' }
        play(el.firstElementChild, f, o80); play(el, f, { ...o80, pseudoElement: '::before' })
      })
    }
    last = next
  }
  return () => { frame ||= requestAnimationFrame(look) }
}

/// Ảnh đang tải về: phủ mờ, thanh gạch chéo chạy theo lượng đã nhận, xong thì có dấu tick. Lớp phủ nằm trong khung ảnh `box`.
/// Trả về hàm nhận trạng thái từ watchFile, hoặc null để gỡ. again() = người dùng bấm tải lại
export function imageProgress (box, again) {
  let el = null; let quiet = 0
  const end = () => { clearInterval(quiet); const b = el; el = null; return b }
  const ask = () => { if (el) { el.querySelector('button').hidden = false; el.querySelector('span').textContent = t('Chưa máy nào gửi ảnh này.') } }
  return (p) => {
    if (!p) return end()?.remove()
    if (p.state === 'ready') {
      const b = end(); if (!b) return
      b.classList.add('done'); b.innerHTML = TICK.replace('width="16" height="16"', 'width="52" height="52"')
      return after(play(b, [{ opacity: 1 }, { offset: 0.6, opacity: 1 }, { opacity: 0 }], { duration: 900, fill: 'forwards' }), () => b.remove())
    }
    if (!el) {
      el = document.createElement('div'); el.className = 'img-wait'; el.contentEditable = 'false'
      el.innerHTML = `<span></span><button class="btn" type="button" hidden>${t('Tải lại')}</button><div class="img-bar"><i></i></div>`
      el.querySelector('button').onclick = () => { el.querySelector('button').hidden = true; el.querySelector('span').textContent = t('Đang tìm ảnh...'); clearTimeout(quiet); quiet = setTimeout(ask, 8000); again() }
      box.append(el)
    }
    clearTimeout(quiet); const note = el.querySelector('span'); const b = el.querySelector('button')
    el.querySelector('i').style.transform = `scaleX(${Math.min(1, p.have / Math.max(1, p.size))})`
    if (p.state === 'run') { b.hidden = true; note.textContent = p.eta >= 2 ? t('Còn khoảng {n} giây', { n: Math.ceil(p.eta) }) : '' } else if (p.state === 'stop') { b.hidden = false; note.textContent = t('Đã dừng tải.') } else quiet = setTimeout(ask, 5000)
  }
}

// Đồ dùng chung: tìm phần tử, người dùng, hộp thoại, bảng thả xuống, thời gian
import { prefs, t } from './prefs.js'
import { holdButton } from './motion.js'

export const $ = (s, el = document) => el.querySelector(s)
export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
export const hex = (c) => /^#[0-9a-f]{6}$/i.test(c) ? c : '#4b5072' // màu từ máy khác gửi tới: chỉ nhận đúng dạng
export const randomId = () => Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4)
export const initial = (n) => ([...(n || '?').trim()][0] || '?').toUpperCase()

// ---------- Người dùng (tên + màu con trỏ, nhớ trên máy này) ----------
const COLORS = ['#c2413b', '#b35c00', '#1f7a3d', '#1c62b9', '#4a2c8f', '#b0287a', '#0d7c88', '#6d4c41']
export const user = (() => {
  let u
  try { u = JSON.parse(localStorage.getItem('studydocs-user')) } catch {}
  if (!u?.color) u = { name: '', color: COLORS[Math.floor(Math.random() * COLORS.length)] }
  if (!u.id) {
    u.id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('')
    try { localStorage.setItem('studydocs-user', JSON.stringify(u)) } catch {}
  }
  return u
})()
const renamed = new Set()
export const onRename = (fn) => { renamed.add(fn); return () => renamed.delete(fn) }
export function saveUser (name) {
  user.name = name.trim().slice(0, 40)
  try { localStorage.setItem('studydocs-user', JSON.stringify(user)) } catch {}
  renamed.forEach((f) => f())
}

// ---------- Hộp thoại ----------
/// Bỏ hộp thoại khỏi trang sau khi hiệu ứng đóng (style.css) chạy xong
export const dropDialog = (d) => setTimeout(() => d.remove(), 160)
// fields: [{ name, label, value, list }]; trả về giá trị các ô, hoặc null nếu bấm Huỷ / Esc
export function dialog ({ title, text = '', fields = [], ok = t('Xong'), cancel = t('Huỷ'), danger = false }) {
  return new Promise((resolve) => {
    const d = document.createElement('dialog')
    d.innerHTML = `<form method="dialog"><h2>${esc(title)}</h2>${text ? `<p>${esc(text)}</p>` : ''}
      ${fields.map((f) => f.options
        ? `<label>${esc(f.label)}<select name="${f.name}">${f.options.map((v) => `<option${v === f.value ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select></label>`
        : `<label>${esc(f.label)}<input name="${f.name}" value="${esc(f.value || '')}" autocomplete="off" spellcheck="false"${f.list ? ` list="dl-${f.name}"` : ''}></label>${f.list ? `<datalist id="dl-${f.name}">${f.list.map((x) => `<option value="${esc(x)}">`).join('')}</datalist>` : ''}`).join('')}
      <div class="dialog-actions">${cancel ? `<button type="button" class="btn" data-cancel>${esc(cancel)}</button>` : ''}<button class="btn ${danger ? 'danger' : 'primary'}" value="ok"${danger ? ' type="button" data-hold' : ''}>${esc(ok)}</button></div></form>`
    document.body.append(d)
    let result = null
    d.querySelector('form').onsubmit = () => { result = Object.fromEntries(new FormData(d.querySelector('form'))) }
    d.querySelector('[data-cancel]')?.addEventListener('click', () => d.close())
    const hold = d.querySelector('[data-hold]'); if (hold) holdButton(hold, () => { result = {}; d.close() })
    d.onclose = () => { dropDialog(d); resolve(result) }
    d.showModal()
    d.querySelector('input')?.select()
  })
}
export const notice = (title, text) => dialog({ title, text, cancel: '' })
/// Chép chữ vào bộ nhớ tạm; trả về false nếu máy không cho
export async function copyText (text) {
  try { await navigator.clipboard.writeText(text); return true } catch {
    const box = document.createElement('textarea'); box.value = text; box.style.cssText = 'position:fixed;opacity:0'
    document.body.append(box); box.select()
    try { return document.execCommand('copy') } catch { return false } finally { box.remove() }
  }
}

export function printDocument () {
  if (window.ipc) window.ipc.postMessage('print'); else window.print()
}
export async function askName () {
  const r = await dialog({ title: t('Tên của bạn'), text: t('Mọi người thấy tên này cạnh con trỏ của bạn.'), fields: [{ name: 'name', label: t('Họ và tên'), value: user.name }], ok: t('Lưu tên') })
  if (!r || !r.name.trim()) return false
  saveUser(r.name)
  return true
}

// ---------- Bảng thả xuống ----------
let pop = null; let popAnchor = null; let popFrom = null
export function closePopover () { pop?.remove(); pop = popAnchor = null }
export function popover (anchor, html, bind) {
  const again = pop && popAnchor === anchor // bấm lại đúng nút đang mở: chỉ đóng
  closePopover(); if (again) return
  popFrom = document.activeElement
  pop = document.createElement('div'); pop.className = 'dropdown'; pop.id = 'dropdown'; pop.innerHTML = html; popAnchor = anchor
  document.body.append(pop)
  const r = anchor.getBoundingClientRect()
  pop.style.left = Math.max(8, Math.min(r.left, innerWidth - pop.offsetWidth - 8)) + 'px'
  pop.style.top = r.bottom + 6 + 'px'; pop.style.maxHeight = Math.max(160, innerHeight - r.bottom - 20) + 'px'
  pop.onmousedown = (e) => e.preventDefault() // giữ vùng chọn trong bài
  bind?.(pop)
  if (popFrom === anchor) pop.querySelector('button, input')?.focus() // mở bằng bàn phím: vào luôn mục đầu
}
export function menu (anchor, items) {
  popover(anchor, items.map(([s, , checked], i) => typeof checked === 'boolean'
    ? `<label class="switch"><span>${esc(s)}</span><input type="checkbox" role="switch" data-i="${i}" ${checked ? 'checked' : ''}></label>`
    : `<button class="dd-item" data-i="${i}">${esc(s)}</button>`).join(''),
    (el) => el.querySelectorAll('[data-i]').forEach((b) => { b.onclick = () => { closePopover(); items[+b.dataset.i][1]() } }))
}
document.addEventListener('mousedown', (e) => { if (pop && !pop.contains(e.target) && !popAnchor.contains(e.target)) closePopover() })
window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && pop) { closePopover(); popFrom?.focus() } })

// ---------- Thời gian ----------
export function ago (ms) {
  const s = (Date.now() - ms) / 1000
  if (s < 60) return t('vừa xong')
  if (s > 7 * 86400) return new Date(ms).toLocaleDateString(prefs.locale, { day: 'numeric', month: 'numeric', year: 'numeric' })
  const f = new Intl.RelativeTimeFormat(prefs.locale, { numeric: 'always' })
  return s < 3600 ? f.format(-Math.floor(s / 60), 'minute') : s < 86400 ? f.format(-Math.floor(s / 3600), 'hour') : f.format(-Math.floor(s / 86400), 'day')
}

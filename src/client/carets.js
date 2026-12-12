// Công tắc ẩn/hiện con trỏ của người khác: một công tắc chung và một công tắc cho từng người.
// Chỉ đổi trên máy này; prefs.js nhớ lựa chọn và ẩn bằng CSS.
import { prefs, t } from './prefs.js'
import { esc, hex } from './util.js'

/// Vẽ vào `box`; người = [{ name, color, note }]; `after` chạy sau mỗi lần gạt
export function caretSwitches (box, people, empty, after) {
  const { on, off } = prefs.carets
  const row = (key, label, checked, p, disabled) => `<label class="switch${disabled ? ' dim' : ''}">${p ? `<i class="dot" style="background:${hex(p.color)}"></i>` : ''}<span>${esc(label)}${p?.note ? `<small>${esc(p.note)}</small>` : ''}</span><input type="checkbox" role="switch" data-k="${key}" aria-label="${esc(p ? t('Hiện con trỏ của {name}', { name: label }) : label)}"${checked ? ' checked' : ''}${disabled ? ' disabled' : ''}></label>`
  const key = box.contains(document.activeElement) ? document.activeElement.dataset.k : null
  const html = row('all', t('Hiện con trỏ của mọi người'), on) + '<hr>' + (people.length ? people.map((p, i) => row(i, p.name || t('Không tên'), !off.includes(p.name), p, !on)).join('') : `<p>${esc(empty)}</p>`)
  if (box.shown !== html) { box.shown = html; box.innerHTML = html; if (key != null) box.querySelector(`[data-k="${key}"]`)?.focus() }
  box.onchange = (e) => {
    const k = e.target.dataset.k
    if (k === 'all') prefs.showCarets(e.target.checked); else prefs.showCaret(people[+k].name, e.target.checked)
    box.shown = null; caretSwitches(box, people, empty, after); after?.()
  }
}

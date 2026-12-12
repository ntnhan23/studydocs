// Ôn tập: gom thẻ hỏi đáp từ mọi trang, lật thẻ, giãn dần ngày ôn lại.
// Tiến độ là của riêng từng người nên chỉ lưu trên máy này, không gửi cho ai.
import * as Y from 'yjs'
import { getSchema } from '@tiptap/core'
import { DOMSerializer, Node as PMNode } from '@tiptap/pm/model'
import { yXmlFragmentToProsemirrorJSON } from '@tiptap/y-tiptap'
import { net } from './net.js'
import { t } from './prefs.js'
import { lib } from './lib.js'
import { esc } from './util.js'
import { contentExtensions } from './schema.js'
import { drawMath } from './math.js'

const KEY = 'studydocs-on-tap'
const DAYS = [0, 1, 3, 7, 14, 30, 60] // nhớ được n lần liền thì nghỉ DAYS[n] ngày
const progress = (() => { try { return JSON.parse(localStorage.getItem(KEY)) || {} } catch { return {} } })() // "trang/thẻ" -> [số lần nhớ liền, ngày ôn lại]
const listeners = new Set()
export const onReview = (fn) => { listeners.add(fn); return () => listeners.delete(fn) }
const midnight = (days = 0) => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + days); return d.getTime() }

/// Mọi thẻ của nhóm, hoặc của một môn: [{ key, page, cid, doc }]
export const allCards = (subject = null) => lib.docs.filter((d) => subject === null || (d.subject || '') === subject).flatMap((d) => (d.cards || []).map((cid) => ({ key: d.id + '/' + cid, page: d.id, cid, doc: d })))
const isDue = (c) => !progress[c.key] || progress[c.key][1] < midnight(1)
export const dueCards = (subject = null) => allCards(subject).filter(isDue)
function grade (card, ok) {
  const n = ok ? Math.min(DAYS.length - 1, (progress[card.key]?.[0] || 0) + 1) : 0
  progress[card.key] = [n, midnight(DAYS[n])]
  try { localStorage.setItem(KEY, JSON.stringify(progress)) } catch {}
  listeners.forEach((f) => f())
  return DAYS[n]
}

// ---------- Đọc nội dung thẻ: mở trang chứa thẻ một lát rồi đóng ----------
let schema = null
const cache = new Map() // mã trang -> { at, cards: Map(cid -> { q, a }) }
function readCards (ydoc) {
  schema ||= getSchema(contentExtensions())
  const out = new Map(); const ser = DOMSerializer.fromSchema(schema)
  const html = (node) => { const box = document.createElement('div'); box.append(ser.serializeFragment(node.content)); drawMath(box); return box.innerHTML }
  const walk = (n) => {
    if (n.type === 'flashcard') {
      try { const card = PMNode.fromJSON(schema, n); out.set(card.attrs.cid, { q: html(card.child(0)), a: html(card.child(1)) }) } catch (e) { console.warn(e) }
    } else (n.content || []).forEach(walk)
  }
  walk(yXmlFragmentToProsemirrorJSON(ydoc.getXmlFragment('content')))
  return out
}
function load (card) {
  const had = cache.get(card.page)
  if (had && had.at === card.doc.updatedAt && had.cards.has(card.cid)) return Promise.resolve(had.cards.get(card.cid))
  return new Promise((resolve) => {
    const ydoc = new Y.Doc(); const p = net.provider(card.page, ydoc); let timer
    const end = (v) => { clearTimeout(timer); clearInterval(iv); p.destroy(); ydoc.destroy(); resolve(v) }
    const look = () => { if (!p.synced) return; const cards = readCards(ydoc); if (cards.has(card.cid)) { cache.set(card.page, { at: card.doc.updatedAt, cards }); end(cards.get(card.cid)) } }
    // máy khách có thể phải chờ chủ phòng gửi trang về
    const iv = setInterval(look, 250); timer = setTimeout(() => end(null), 15000)
  })
}

/// Vẽ bộ lật thẻ vào `el`. Trả { key(e), stop() }
export function mountReview (el, { subject = null, small = false } = {}) {
  let queue = dueCards(subject); let total = queue.length; let done = 0; let open = false; let face = null; let alive = true; let turn = 0
  const bar = () => `<div class="review-bar"><progress max="${total}" value="${done}" aria-label="${t('Đã ôn')}"></progress><span>${done}/${total}</span></div>`
  const draw = () => {
    if (!alive) return
    const card = queue[0]
    if (!card) {
      const all = allCards(subject)
      el.innerHTML = done ? `<p class="review-end">${t('Xong! Hôm nay bạn đã ôn {n} thẻ.', { n: done })}</p>${bar()}`
        : all.length ? `<p class="review-end">${t('Hôm nay không còn thẻ nào cần ôn.')}</p><p class="hint">${nextText(all)}</p>`
          : `<p class="review-end">${t('Chưa có thẻ hỏi đáp nào.')}</p><p class="hint">${t('Trong một trang, gõ / rồi chọn "Thẻ hỏi đáp". Bôi đen chữ trước thì chữ đó thành câu hỏi.')}</p>`
      return
    }
    const from = `<a class="review-from" href="#/d/${esc(card.page)}"><i class="chip ${lib.chalk(card.doc.subject)}"></i><span>${esc(card.doc.title || t('Chưa đặt tên'))}</span></a>`
    const had = el.contains(document.activeElement)
    el.innerHTML = face
      ? `${from}<div class="review-face prose">${face.q}</div>${open ? `<div class="review-face review-answer prose">${face.a}</div>` : ''}${bar()}
        <div class="review-actions">${open ? `<button class="btn" data-r="no">${t('Chưa nhớ')}</button><button class="btn yellow" data-r="yes">${t('Nhớ rồi')}</button>` : `<button class="btn yellow" data-r="flip">${t('Lật thẻ')}</button>`}</div>`
      : `${from}<p class="hint">${t('Đang mở thẻ...')}</p>${bar()}`
    if (had) el.querySelector('[data-r=flip], [data-r=yes]')?.focus()
  }
  const next = async () => {
    const mine = ++turn; face = null; open = false; draw()
    const card = queue[0]; if (!card) return
    const f = await load(card)
    if (!alive || mine !== turn) return
    if (!f) { queue.shift(); total--; return next() } // thẻ vừa bị xoá, hoặc chưa tải được: bỏ qua lần này
    face = f; draw()
  }
  const act = (r) => {
    if (!face) return
    if (r === 'flip' && !open) { open = true; draw() } else if (open && (r === 'yes' || r === 'no')) {
      const card = queue.shift(); grade(card, r === 'yes')
      if (r === 'yes') done++; else queue.push(card) // chưa nhớ: lát nữa hỏi lại
      next()
    }
  }
  el.classList.add('review'); el.classList.toggle('small', small)
  const click = (e) => { const b = e.target.closest('[data-r]'); if (b) act(b.dataset.r) }
  el.addEventListener('click', click)
  const off = lib.onChange(() => {
    if (queue.length) return
    const more = dueCards(subject); if (more.length) { queue = more; total = done + more.length; next() } else draw()
  })
  next()
  return {
    key: (e) => {
      if (e.target.closest('input, button, select, a, dialog')) return
      const r = !open && (e.key === ' ' || e.key === 'Enter') ? 'flip' : open && e.key === '1' ? 'no' : open && (e.key === '2' || e.key === ' ') ? 'yes' : null
      if (r) { e.preventDefault(); act(r) }
    },
    stop: () => { alive = false; off(); el.removeEventListener('click', click) }
  }
}
function nextText (all) {
  const at = Math.min(...all.map((c) => progress[c.key]?.[1] || Infinity)); const days = Math.round((at - midnight()) / 86400000)
  return days === 1 ? t('Đợt ôn tiếp theo: ngày mai.') : t('Đợt ôn tiếp theo: {n} ngày nữa.', { n: days })
}

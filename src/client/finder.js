// Bảng tra cứu: Ctrl+K ở bất kỳ đâu. Tìm tên, môn, thẻ và nội dung của mọi tài liệu, gõ không dấu cũng ra.
import { net } from './net.js'
import { t } from './prefs.js'
import { icon } from './icons.js'
import { lib } from './lib.js'
import { esc, dropDialog } from './util.js'
import { play } from './motion.js'
import { webPdfHits } from './pdfindex.js'

const marked = (parts) => parts.map(([s, on]) => on ? `<mark>${esc(s)}</mark>` : esc(s)).join('')

// onPick(id, số thứ tự khối chữ hoặc null, { page, file, find } nếu chỗ khớp nằm trong một tệp PDF)
export function openFinder (onPick, restore) {
  if (document.querySelector('dialog[open]')) return
  const d = document.createElement('dialog'); d.className = 'finder'; d.setAttribute('aria-label', t('Tra cứu'))
  d.innerHTML = `<label class="finder-box">${icon('search', 22)}<input type="text" role="combobox" aria-expanded="true" aria-controls="found" aria-label="${t('Tra cứu')}" placeholder="${t('Tìm công thức, định nghĩa, bài ghi…')}" autocomplete="off" spellcheck="false"></label>
    <div id="found" role="listbox" aria-label="${t('Kết quả')}"></div>
    <footer><span><kbd>↑</kbd><kbd>↓</kbd> ${t('chọn')}</span><span><kbd>Enter</kbd> ${t('mở')}</span><span><kbd>Esc</kbd> ${t('đóng')}</span></footer>`
  if (document.querySelector('.doc-view:not(.board-view) #page') && !document.querySelector('.pdf-full')) {
    const hint = document.createElement('span')
    hint.textContent = t('Ctrl+F để tìm trong trang này')
    d.querySelector('footer').append(hint)
  }
  document.body.append(d)
  const input = d.querySelector('input'); const box = d.querySelector('#found')
  let turn = 0; let timer; let at = 0
  const rows = () => [...box.querySelectorAll('[role=option]')]
  const mark = (i) => {
    const r = rows(); if (!r.length) return input.removeAttribute('aria-activedescendant')
    at = (i + r.length) % r.length
    r.forEach((x, k) => { x.id = 'found-' + k; x.setAttribute('aria-selected', k === at) })
    input.setAttribute('aria-activedescendant', 'found-' + at); r[at].scrollIntoView({ block: 'nearest' })
    const m = box.querySelector('.f-mark'); m.style.transform = `translateY(${r[at].offsetTop}px)`; m.style.height = r[at].offsetHeight + 'px'
  }
  const row = (d, block, html, h = {}) => `<button type="button" role="option" tabindex="-1" data-id="${esc(d.id)}"${h.page ? ` data-page="${Number(h.page)}" data-file="${esc(h.file || '')}"` : ''}${block == null ? '' : ` data-block="${Number(block)}"`} class="${block == null && !h.page ? 'f-doc' : 'f-hit'}">${html}</button>`
  const tag = (x) => [x.dataset.id, x.dataset.block, x.dataset.file, x.dataset.page].join('/')
  const run = async () => {
    const q = input.value.trim(); const mine = ++turn; let docs; let note = ''; let pdf = []
    try {
      if (q) {
        const r = await net.search(q).catch(e => {
          if (net.mode !== 'ble') throw e
          return { docs: [], partial: true }
        })
        if (net.mode === 'ble') {
          const current = /^#\/d\/(.+)$/.exec(location.hash)?.[1]
          const list = [...lib.docs]
          if (current && !list.some(d => d.id === current)) list.push({ id: current })
          pdf = await webPdfHits(list, q, () => mine === turn && d.open).catch(e => { console.warn('IndexedDB', e); return [] })
        } else {
          pdf = r.docs.flatMap(d => (d.hits || []).filter(h => h.page).map(h => [d, h]))
        }
        docs = r.docs.filter(d => d.titleParts || !d.hits?.length || d.hits.some(h => !h.page))
        if (r.partial) note = t('Chủ phòng chưa trả lời, mới tìm trên máy này.')
        else if (!docs.length && !pdf.length) note = t('Không thấy "{q}" trong tài liệu nào. Thử ít từ hơn.', { q })
      } else {
        docs = (await net.listDocs()).sort((a, b) => !!b.pin - !!a.pin).slice(0, 8)
        if (!docs.length) note = t('Chưa có tài liệu nào để tra cứu.')
      }
    } catch { docs = []; note = t('Chưa tìm được. Thử lại sau.') }
    if (mine !== turn || !d.open) return
    const had = new Set(rows().map(tag)); const mk = box.querySelector('.f-mark') || Object.assign(document.createElement('i'), { className: 'f-mark' })
    box.dataset.query = q
    box.innerHTML = docs.map((d) => row(d, null, `<i class="chip ${lib.chalk(d.subject)}"></i><span>${d.titleParts ? marked(d.titleParts) : esc(d.title || t('Chưa đặt tên'))}</span><small>${esc([d.subject, ...(d.tags || []).map((x) => '#' + x)].filter(Boolean).join(' '))}</small>`) +
      (d.hits || []).filter(h => !h.page).map(h => row(d, h.block, `${h.under ? `<b>${esc(h.under)}</b>` : ''}<span>${marked(h.parts)}</span>`)).join('')).join('') +
      (pdf.length ? `<div class="f-pdf" role="group" aria-labelledby="pdf-label"><strong id="pdf-label">${t('Trong tệp PDF')}</strong>` +
        pdf.map(([d, h]) => row(d, h.block, `<b>${esc(h.name || h.under || 'PDF')}, ${t('trang {n}', { n: Number(h.page) })}</b><span>${marked(h.parts)}</span>`, h)).join('') + '</div>' : '') +
      (note ? `<p>${esc(note)}</p>` : '')
    box.prepend(mk); mk.hidden = !docs.length && !pdf.length
    mark(Math.max(0, rows().findIndex(x => tag(x) === restore?.row)))
    restore = null
    rows().filter((x) => !had.has(tag(x))).slice(0, 10).forEach((x, i) => play(x, [{ transform: 'translateY(6px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 160, delay: i * 18 }))
  }
  input.oninput = () => { turn++; clearTimeout(timer); timer = setTimeout(run, 150) }
  input.onkeydown = (e) => {
    if (e.isComposing) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); mark(at + (e.key === 'ArrowDown' ? 1 : -1)) }
    if (e.key === 'Enter') { e.preventDefault(); rows()[at]?.click() }
  }
  box.onclick = (e) => {
    const b = e.target.closest('[data-id]'); if (!b) return
    d.close(); onPick(b.dataset.id, b.dataset.block == null ? null : Number(b.dataset.block), b.dataset.page ? { page: Number(b.dataset.page), file: b.dataset.file, find: box.dataset.query } : null, { query: box.dataset.query, row: tag(b) })
  }
  d.onclick = (e) => { if (e.target === d) d.close() }
  d.onclose = () => { clearTimeout(timer); dropDialog(d) }
  input.value = restore?.query || ''
  d.showModal(); run()
}

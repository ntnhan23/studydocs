// Lịch sử phiên bản của một trang: xem các mốc app đã chụp trên máy này và khôi phục.
import * as Y from 'yjs'
import { net } from './net.js'
import { prefs, t } from './prefs.js'
import { $, esc, ago, dropDialog, notice } from './util.js'
import { contentOf, htmlOf } from './schema.js'
import { repaint, slideIn, holdButton } from './motion.js'

export async function openHistory ({ docId, editor }) {
  if ($('dialog[open]')) return
  const d = document.createElement('dialog'); d.className = 'history'; d.setAttribute('aria-label', t('Lịch sử phiên bản'))
  d.innerHTML = `<aside><h2>${t('Lịch sử phiên bản')}</h2><button class="btn" id="mark-now">${t('Đánh dấu bản này')}</button><ul id="versions"></ul></aside>
    <section><div class="prose" id="old"><p>${t('Chọn một mốc ở bên trái để xem.')}</p></div>
    <footer><span class="hint" id="old-note"></span><button class="btn" data-close>${t('Đóng')}</button><button class="btn primary" id="restore" disabled>${t('Giữ để khôi phục')}</button></footer></section>`
  document.body.append(d)
  const $d = (s) => $(s, d); let picked = null; let turn = 0
  const day = new Intl.DateTimeFormat(prefs.locale, { weekday: 'long', day: 'numeric', month: 'numeric' }); const hour = new Intl.DateTimeFormat(prefs.locale, { hour: '2-digit', minute: '2-digit' })
  const list = async () => {
    const all = await net.versions(docId); let last = ''
    repaint($d('#versions'), all.map((v) => {
      const name = day.format(v.at); const head = name === last ? '' : `<h3>${esc(name)}</h3>`; last = name
      return `<li data-key="${v.at}">${head}<button data-at="${v.at}" aria-pressed="${picked?.at === v.at}"><b>${hour.format(v.at)}</b><small>${v.keep ? t('bạn đánh dấu') : ago(v.at)}</small></button></li>`
    }).join('') || `<li class="none">${t('Chưa có mốc nào. App tự chụp khi bạn sửa trang, cách nhau ít nhất 10 phút.')}</li>`)
  }
  const show = async (at) => {
    const mine = ++turn; const bytes = await net.version(docId, at); if (mine !== turn || !d.open) return
    const ydoc = new Y.Doc(); let doc
    try { Y.applyUpdate(ydoc, bytes); doc = contentOf(ydoc) } finally { ydoc.destroy() }
    picked = { at, json: doc.toJSON() }
    // khối nào không còn y nguyên ở bản hiện tại thì có vạch vàng
    const now = new Set(); editor.state.doc.forEach((n) => now.add(JSON.stringify(n.toJSON())))
    const box = $d('#old'); box.innerHTML = ''; let diff = 0
    doc.forEach((n) => { const b = document.createElement('div'); b.innerHTML = htmlOf(n); if (!now.has(JSON.stringify(n.toJSON()))) { b.className = 'changed'; diff++ } box.append(b) })
    box.scrollTop = 0; slideIn(box)
    $d('#old-note').textContent = diff ? t('Vạch vàng: chỗ khác với bản hiện tại ({n}).', { n: diff }) : t('Mọi đoạn ở đây vẫn còn trong bản hiện tại.')
    $d('#restore').disabled = false
    d.querySelectorAll('[data-at]').forEach((b) => b.setAttribute('aria-pressed', +b.dataset.at === at))
  }
  const fail = (e) => { d.close(); notice(t('Chưa làm được'), t(e.message)) }
  d.onclick = (e) => {
    const b = e.target.closest('button'); if (e.target === d || b?.dataset.close != null) return d.close()
    if (b?.dataset.at) show(+b.dataset.at).catch(fail)
    if (b?.id === 'mark-now') net.markVersion(docId, true).then(list).catch(fail)
  }
  holdButton($d('#restore'), async () => {
    if (!picked || editor.isDestroyed) return
    try {
      await net.markVersion(docId, false) // bản đang có cũng thành một mốc, lỡ tay thì quay lại được
      d.close(); editor.chain().setContent(picked.json).focus().run()
    } catch (e) { fail(e) }
  })
  d.onclose = () => dropDialog(d)
  d.showModal(); list().catch(fail)
}

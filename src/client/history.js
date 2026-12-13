// Lịch sử phiên bản của một trang: xem các mốc app đã chụp trên máy này và khôi phục.
import * as Y from 'yjs'
import { net } from './net.js'
import { prefs, t } from './prefs.js'
import { $, esc, ago, dropDialog, notice } from './util.js'
import { contentOf, htmlOf } from './schema.js'
import { boardMap, boardElements, boardSVG, copyBoard } from './board.js'
import { drawImages, sameKey } from './images.js'
import { repaint, slideIn, holdButton } from './motion.js'
import { isViewer } from './page-lock.js'

// Mọi bảng vẽ của một bản: mã -> nội dung, để so sánh
const boardText = (ydoc, id) => JSON.stringify([...boardMap(ydoc, id)].map(([k, v]) => [k, v instanceof Uint8Array ? [...v] : v]).sort((a, b) => a[0] < b[0] ? -1 : 1))

export async function openHistory ({ docId, editor, ydoc: live }) {
  if ($('dialog[open]')) return
  const d = document.createElement('dialog'); d.className = 'history'; d.setAttribute('aria-label', t('Lịch sử phiên bản'))
  d.innerHTML = `<aside><h2>${t('Lịch sử phiên bản')}</h2><button class="btn" id="mark-now">${t('Đánh dấu bản này')}</button><ul id="versions"></ul></aside>
    <section><div class="prose" id="old"><p>${t('Chọn một mốc ở bên trái để xem.')}</p></div>
    <footer><span class="hint" id="old-note"></span><button class="btn" data-close>${t('Đóng')}</button><button class="btn primary" id="restore" disabled>${t('Giữ để khôi phục')}</button></footer></section>`
  document.body.append(d)
  const $d = (s) => $(s, d); let picked = null; let turn = 0; let restoring = false; const isBoard = live.getMap('meta').get('kind') === 'board'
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
    const ydoc = new Y.Doc(); Y.applyUpdate(ydoc, bytes); const doc = contentOf(ydoc); const ids = isBoard ? ['main'] : []
    doc.descendants((n) => { if (n.type.name === 'board') ids.push(n.attrs.bid) })
    picked?.ydoc.destroy(); picked = { at, json: doc.toJSON(), ydoc, ids }
    // khối nào không còn y nguyên ở bản hiện tại thì có vạch vàng
    const now = new Set(); editor.state.doc.forEach((n) => now.add(sameKey(n)))
    const box = $d('#old'); box.innerHTML = ''; let diff = 0
    const drawn = async (el, id) => { el.innerHTML = await boardSVG(boardElements(ydoc, id), prefs.theme === 'dark').catch(() => '') || `<p>${t('Bảng vẽ còn trống.')}</p>` }
    if (isBoard) { const b = document.createElement('div'); b.className = 'board-pic' + (boardText(ydoc, 'main') !== boardText(live, 'main') ? ' changed' : ''); if (b.matches('.changed')) diff++; box.append(b); drawn(b, 'main') } else doc.forEach((n) => { const b = document.createElement('div'); b.innerHTML = htmlOf(n); if (!now.has(sameKey(n)) || (n.type.name === 'board' && boardText(ydoc, n.attrs.bid) !== boardText(live, n.attrs.bid))) { b.className = 'changed'; diff++ } box.append(b); b.querySelectorAll('[data-type=board]').forEach((x) => { x.className = 'board-pic'; drawn(x, x.dataset.bid) }) })
    drawImages(box); box.scrollTop = 0; slideIn(box)
    $d('#old-note').textContent = diff ? t('Vạch vàng: chỗ khác với bản hiện tại ({n}).', { n: diff }) : t('Mọi đoạn ở đây vẫn còn trong bản hiện tại.')
    updateRestore()
    d.querySelectorAll('[data-at]').forEach((b) => b.setAttribute('aria-pressed', +b.dataset.at === at))
  }
  const fail = (e) => { d.close(); notice(t('Chưa làm được'), t(e.message)) }
  d.onclick = (e) => {
    const b = e.target.closest('button'); if (e.target === d || b?.dataset.close != null) return d.close()
    if (restoring) return
    if (b?.dataset.at) show(+b.dataset.at).catch(fail)
    if (b?.id === 'mark-now') net.markVersion(docId, true).then(list).catch(fail)
  }
  const meta = live.getMap('meta')
  const updateRestore = () => { $d('#restore').disabled = !picked || restoring || isViewer(meta) }
  meta.observe(updateRestore)
  holdButton($d('#restore'), async () => {
    if (!picked || restoring || editor.isDestroyed || !editor.isEditable) return
    const snapshot = picked
    restoring = true; turn++; $d('aside').inert = true; $d('#restore').disabled = true
    try {
      await net.markVersion(docId, false) // bản đang có cũng thành một mốc, lỡ tay thì quay lại được
      if (editor.isDestroyed || !editor.isEditable) return d.close()
      for (const id of snapshot.ids) copyBoard(snapshot.ydoc, id, live, id)
      if (!isBoard && !editor.isDestroyed) editor.chain().setContent(snapshot.json).focus().run()
      d.close()
    } catch (e) { fail(e) } finally {
      snapshot.ydoc.destroy(); picked = null
    }
  })
  d.onclose = () => { meta.unobserve(updateRestore); if (!restoring) picked?.ydoc.destroy(); dropDialog(d) }
  d.showModal(); list().catch(fail)
}

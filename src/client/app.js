import { FEATURES } from './features.js'
// Khung app: thanh bên trái, các trang (Tổng quan, Thư viện, một môn, Phòng học), cài đặt và điều hướng.
// Trang soạn thảo nằm ở editor.js.
import { icon } from './icons.js'
import { net, docDB } from './net.js'
import { mountPomodoro } from './pomodoro.js'
import { prefs, t } from './prefs.js'
import { $, esc, hex, randomId, user, saveUser, onRename, dialog, notice, askName, menu, popover, closePopover, ago, initial, dropDialog } from './util.js'
import { templates } from './templates.js'
import { lib, newPageId, CHALKS, setMeta, askLabels, askSubject } from './lib.js'
import { caretSwitches } from './carets.js'
import { openFinder } from './finder.js'
import { startPdfIndex } from './pdfindex.js'
import { closePdf } from './pdfview.js'
import { play, slideIn, pop, flash, shake, repaint, roll, num, openBook, openSheet, crossfade, slideSide, setMotion, holdButton } from './motion.js'
import logo from '../../packaging/logo/vo.svg'
import { mountReview, dueCards, allCards, onReview } from './review.js'
import { inRoom, markdownContent, sendPage, pickRoomFiles, roomDrop, roomPicker } from './share.js'
import { renderEditor, createPage, renamePage, ALL_FONTS } from './editor.js'
import { readHead, fromMarkdown } from './markdown.js'
import { roomChat } from './chat.js'
import { drawMentions } from './comments.js'
import { adoptDoc } from './images.js'
import { roomMap } from './room-map.js'
import { printSubject } from './print-subject.js'

const view = () => $('#view')
const mKey = /Mac/.test(navigator.platform) ? '⌘ K' : 'Ctrl K'
const subjectLink = (s) => '#/m/' + encodeURIComponent(s)
const avatar = (p, title = p.name) => `<span class="avatar" style="background:${hex(p.color)}" title="${esc(title || t('Không tên'))}">${esc(initial(p.name))}</span>`

// ---------- Câu mô tả tình trạng phòng ----------
const pct = (p) => Math.min(99, Math.round(p.done / Math.max(1, p.total) * 100))
// cls: 'ok' đang nối, 'bad' hỏng, '' chưa vào phòng. short = chữ trên viên trạng thái
export function roomState (s) {
  if (!s.alive) return { cls: 'bad', short: t('App đã tắt'), text: t('App StudyDocs đã tắt. Mở lại app để ghi tiếp.') }
  if (s.role === 'host') {
    if (s.ble === 'starting') return { cls: '', short: t('đang bật'), text: t('Đang bật Bluetooth...') }
    if (s.ble === 'error') return { cls: 'bad', short: t('không phát được'), text: t(s.error || t('Không phát được Bluetooth.')) }
    const count = t('{x}/{y} người', { x: s.people, y: s.limit })
    return { cls: 'ok', short: count, text: s.peers ? t('{x}/{y} người, tầng 0', { x: s.people, y: s.limit }) : t('Phòng đã mở, chờ máy khác vào') + ' (' + count + ')' }
  }
  if (s.role === 'client') {
    if (s.wrongProtocol) return { cls: 'bad', short: t('Khác phiên bản'), text: t('Phòng này dùng bản StudyDocs khác. Mọi người cần cùng một bản (tải ở trang Releases).') }
    if (Number.isInteger(s.full)) return { cls: 'bad', short: t('Phòng đã đầy'), text: t('Phòng đã đầy ({y}/{y} người). Nhờ ai đó rời phòng hoặc mở phòng khác.', { y: s.full }) }
    const n = s.total ? s.total - 1 : lib.people().length
    if (s.connected) return { cls: 'ok', short: n ? t('{n} bạn trong phòng', { n }) : t('đã vào phòng'), text: s.depth ? t('{n} người, nối qua {name}, tầng {depth}', { n: s.total, name: s.room || t('chủ phòng'), depth: s.depth }) : t('Đã vào phòng của {name}', { name: s.room || t('chủ phòng') }) }
    if (s.full) return { cls: 'bad', short: t('Phòng đầy'), text: t('Phòng đầy') }
    if (s.pickHost) return { cls: 'bad', short: t('Chọn máy giữ phòng'), text: s.wrongRoom ? t('Máy đã chọn không giữ phòng cũ. Hãy chọn lại.') : t('Vào Phòng học và bấm “Chọn máy giữ phòng” để nối lại qua Bluetooth.') }
    if (s.locked === 'need') return { cls: '', short: t('cần mật khẩu'), text: t('Phòng của {name} có khoá. Nhập mật khẩu để vào.', { name: s.room || t('chủ phòng') }) }
    if (s.locked === 'wrong') return { cls: 'bad', short: t('sai mật khẩu'), text: t('Sai mật khẩu. Hỏi lại chủ phòng rồi nhập lần nữa.') }
    if (s.locked === 'open') return { cls: 'bad', short: t('phòng mất khoá'), text: t('Phòng này vừa nãy có mật khẩu, giờ thì không. Hỏi chủ phòng xem có đúng là họ mở lại không, rồi rời phòng và vào lại.') }
    if (s.joining && !s.error) {
      if (s.joinSlow) return { cls: 'bad', short: t('Chưa nối được'), text: t('Chưa nối được. Hãy lại gần chủ phòng và kiểm tra Bluetooth. App vẫn đang thử nối.') }
      return { cls: '', short: t('Đang nối…'), text: t('Đang nối tới {name}…', { name: s.room || t('chủ phòng') }) }
    }
    return { cls: 'bad', short: t('mất kết nối'), text: t(s.error || t('Mất Bluetooth với chủ phòng. Vẫn ghi được, app đang tự nối lại.')) }
  }
  return { cls: '', short: t('chưa vào phòng'), text: t('Chưa vào phòng nào') }
}
export function transferText (s) {
  const p = s.tx || s.rx
  return p ? { text: s.tx ? t('Đang gửi ảnh {n}%', { n: pct(p) }) : t('Đang nhận ảnh {n}%', { n: pct(p) }), value: pct(p) } : null
}

// ---------- Tra cứu và mở tài liệu ----------
let jump = null // { id, block } hoặc { id, page, file, find }: mở xong thì cuộn tới khối chữ này, hoặc mở PDF ở trang này
export const takeJump = (id) => { const j = jump?.id === id ? jump : null; if (j) jump = null; return j }
async function openDoc (id, block = null, inFile = null, search = null) {
  if (!user.name && !await askName()) return
  jump = inFile ? { id, ...inFile } : block == null ? null : { id, block }
  const hash = '#/d/' + id
  if (search) {
    const next = { id: randomId(), hash, previous: visit.id, origin: visit.hash, search }
    if (history.state?.pdf) history.replaceState(next, '', hash)
    else history.pushState(next, '', hash)
    closePdf()
    const same = visit.hash === hash
    visit = next
    if (!same) return route(true)
    drawBack()
  }
  if (location.hash === hash) window.dispatchEvent(new Event('studydocs-jump')); else location.hash = hash
}
const find = () => openFinder(openDoc)

// Mỗi lần mở trang có một mã riêng, kể cả khi tra cứu ngay trong trang đang đọc.
let visit = history.state?.hash === location.hash ? history.state : { id: randomId(), hash: location.hash }
delete visit.pdf
history.replaceState(visit, '')
window.addEventListener('popstate', e => {
  if (!e.state?.id || e.state.id === visit.id) return
  const last = visit
  visit = e.state
  if (last.hash === visit.hash) drawBack()
  if (last.previous === visit.id && last.search) openFinder(openDoc, last.search)
})
function originName (hash) {
  if (hash === '' || hash === '#/') return t('Tổng quan')
  if (hash === '#/all') return t('Thư viện')
  if (hash === '#/on-tap') return t('Ôn tập')
  if (hash?.startsWith('#/room')) return t('Phòng học')
  if (hash?.startsWith('#/d/')) return lib.docs.find(d => d.id === hash.slice(4))?.title || t('Bài ghi')
  if (hash?.startsWith('#/m/')) {
    try { return decodeURIComponent(hash.slice(4)) || t('Chưa xếp môn') } catch { return t('Thư viện') }
  }
}
export function drawBack () {
  const btn = $('#doc-back'); if (!btn) return
  const crumb = $('#crumb a')
  const name = visit.search ? t('Kết quả tìm') : originName(visit.origin) || crumb?.textContent || t('Thư viện')
  $('span', btn).textContent = name
  btn.title = t('Quay lại {name}', { name })
  btn.setAttribute('aria-label', btn.title)
  btn.onclick = () => {
    if (visit.previous) history.back()
    else location.hash = crumb?.hash || '#/all'
  }
}
function goBack (e) {
  if ($('dialog[open]')) return
  const btn = $('.pdf-full:not(.closing) .go-back') || (!$('#app').inert && $('#doc-back'))
  if (!btn) return
  e.preventDefault(); e.stopPropagation()
  if (!e.repeat) btn.click()
}
window.addEventListener('keydown', e => {
  if (e.ctrlKey || e.shiftKey) return
  if ((e.altKey && !e.metaKey && e.key === 'ArrowLeft') || (e.metaKey && !e.altKey && e.key === '[')) goBack(e)
}, true)
window.addEventListener('mouseup', e => { if (e.button === 3) goBack(e) }, true)
let fresh = null // trang vừa tạo ở máy này
export const takeFresh = (id) => { const f = fresh?.id === id ? fresh : null; if (f) fresh = null; return f }
async function newDoc (subject = '', kind = '', template = null) {
  if (!user.name && !await askName()) return
  fresh = { id: newPageId(), subject, kind, template }
  location.hash = '#/d/' + fresh.id
}
window.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') { e.preventDefault(); e.stopPropagation(); find() }
}, true) // bắt trước bảng vẽ, vì bảng vẽ cũng dùng Ctrl+K
// Bấm vào một trang ở bất kỳ danh sách nào khi chưa có tên: hỏi tên trước
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[href^="#/d/"]')
  if (a && !user.name) { e.preventDefault(); openDoc(a.hash.slice(4)) }
})

// =====================================================================
// THANH BÊN
// =====================================================================
const narrow = matchMedia('(max-width: 900px)')
const inDoc = () => location.hash.startsWith('#/d/')
export function toggleSide () {
  if (narrow.matches) $('#app').classList.toggle('side-open')
  else slideSide($('#side'), view(), () => { prefs.foldSide(!prefs.folded); foldSide() })
}
// Thu gọn được ở mọi màn hình: nút nằm ngay trên thanh bên; lúc đã thu thì có nút mở lại ở góc trái (trang soạn thảo có nút riêng)
function foldSide () {
  $('#app').classList.toggle('folded', prefs.folded)
  const btn = $('#fold'); if (!btn) return
  const closed = narrow.matches || prefs.folded
  btn.title = closed ? t('Mở thanh bên') : t('Đóng thanh bên')
  btn.setAttribute('aria-label', btn.title)
  btn.classList.toggle('expand', closed)
  btn.innerHTML = closed ? icon('expand', 22) + '<span>' + t('Thanh bên') + '</span>' : icon('side')
}
narrow.addEventListener('change', foldSide)

function drawSide () {
  const h = location.hash; const here = h.startsWith('#/room') ? 'room' : h === '#/all' ? 'all' : h === '#/on-tap' ? 'review' : h.startsWith('#/m/') || inDoc() ? '' : 'home'
  const nav = (k, href, ic, label, extra = '') => `<a class="nav" href="${href}"${here === k ? ' aria-current="page"' : ''}>${icon(ic)}<span>${label}</span>${extra}</a>`
  $('#side').innerHTML = `
    <div class="side-top"><a class="brand" href="#/" aria-label="${t('StudyDocs, về Tổng quan')}">${logo}<b>StudyDocs</b></a><button class="icon-btn" id="side-fold" aria-label="${t('Đóng thanh bên')}" title="${t('Đóng thanh bên')}">${icon('side')}</button></div>
    <button class="find" id="find" aria-keyshortcuts="Control+K">${icon('search', 18)}<span>${t('Tìm trong vở')}</span><kbd>${mKey}</kbd></button>
    <nav aria-label="${t('Điều hướng')}">${nav('home', '#/', 'home', t('Tổng quan'))}${nav('all', '#/all', 'library', t('Thư viện'))}${nav('review', '#/on-tap', 'review', t('Ôn tập'), '<b class="due" id="due"></b>')}${nav('room', '#/room', 'people', t('Phòng học'), '<i id="room-dot" role="img" hidden></i>')}</nav>
    ${FEATURES.chat ? `<a class="nav" href="#/room/chat">${icon('chat')}<span>${t('Trò chuyện')}</span></a>` : ''}
    <button class="nav" id="mentions" hidden>@<span>${t('Nhắc tới bạn')}</span></button>
    <div class="side-head"><h2>${t('Môn học')}</h2><button class="icon-btn" id="side-add" aria-label="${t('Thêm môn')}" title="${t('Thêm môn')}">${icon('plus', 18)}</button></div>
    <nav id="side-subjects" aria-label="${t('Môn học')}"></nav>
    <button class="me-btn" id="settings" aria-label="${t('Cài đặt')}" title="${t('Cài đặt')}"></button>`
  $('#find').onclick = find
  $('#side-fold').onclick = toggleSide
  drawMentions()
  $('#side-add').onclick = addSubject
  $('#settings').onclick = openSettings
  foldSide(); drawSubjects(); drawMe(); drawPill(); drawDue()
}
function drawSubjects () {
  const html = lib.names().map((s) => `<a class="nav" href="${esc(subjectLink(s))}"${location.hash === subjectLink(s) ? ' aria-current="page"' : ''}><i class="chip ${lib.chalk(s)}"></i><span>${esc(s)}</span></a>`).join('') || `<p>${t('Chưa có môn nào.')}</p>`
  const el = $('#side-subjects'); if (el && el.shown !== html) { el.shown = html; el.innerHTML = html }
}
function drawDue () { const el = $('#due'); if (el) { const n = dueCards().length; roll(el, n || ''); el.title = n ? t('{n} thẻ cần ôn hôm nay', { n }) : '' } }
function drawMe () { if ($('#settings')) $('#settings').innerHTML = avatar(user) + `<span>${esc(user.name || t('Chưa có tên'))}</span>${icon('settings', 20)}` }
function drawPill () {
  const st = roomState(net.status); const pill = $('#pill'); const d = $('#room-dot')
  if (pill) { if (st.cls === 'bad' && !pill.classList.contains('bad')) shake(pill); pill.hidden = !prefs.pill; pill.className = 'pill ' + st.cls; pill.title = st.text; pill.innerHTML = `<i></i><span>Bluetooth: ${esc(st.short)}</span>` }
  const s = $('#set-room'); if (s) { s.className = 'pill ' + st.cls; s.innerHTML = `<i></i><span>Bluetooth: ${esc(st.short)}</span>` }
  if (d) { d.hidden = prefs.pill; d.className = 'room-dot ' + st.cls; d.title = st.text; d.setAttribute('aria-label', st.text) }
}
async function renameSubject (subject) {
  const r = await dialog({ title: t('Đổi tên môn'), fields: [{ name: 'subject', label: t('Tên môn'), value: subject }], ok: t('Lưu') })
  if (!r || !r.subject.trim()) return
  try {
    const name = await lib.rename(subject, r.subject)
    if (name !== subject) location.hash = subjectLink(name)
  } catch (e) { lib.load(); notice(t('Chưa lưu được'), t(e.message)) }
}
async function addSubject () { const s = await askSubject(); if (s) location.hash = subjectLink(s) }

// ---------- Cài đặt ----------
const roomOptions = () => ({ relay: prefs.relay, children: prefs.children })
function openSettings () {
  if ($('dialog[open]')) return
  const d = document.createElement('dialog'); d.className = 'settings'
  const row = (id, label, on) => `<label class="switch"><span>${label}</span><input type="checkbox" role="switch" id="${id}"${on ? ' checked' : ''}></label>`
  d.innerHTML = `<form method="dialog"><h2>${t('Cài đặt')}</h2>
    <label>${t('Tên của bạn')}<input id="my-name" value="${esc(user.name)}" maxlength="40" autocomplete="off" spellcheck="false" placeholder="${t('Ghi tên bạn vào đây')}"></label>
    <label>${t('Ngôn ngữ')}<select id="lang"><option value="vi" lang="vi">Tiếng Việt</option><option value="en" lang="en">English</option></select></label>
    <label>${t('Phông chữ mặc định')}<select id="page-font">${ALL_FONTS.map((f) => `<option${f.name === (prefs.font || 'Be Vietnam Pro') ? ' selected' : ''}>${esc(f.name)}</option>`).join('')}</select></label>
    <p class="hint">${t('Chữ đã đặt phông riêng thì giữ nguyên. Chỉ đổi trên máy này.')}</p>
    <div class="switches">${row('theme', t('Chế độ tối'), prefs.theme === 'dark')}${row('motion-switch', t('Hiệu ứng chuyển động'), prefs.motion)}${row('pill-switch', t('Hiện trạng thái Bluetooth ở Tổng quan'), prefs.pill)}</div>
    ${net.mode === 'ws' ? `<div class="switches">${row('relay-switch', t('Cho máy khác nối qua máy này'), prefs.relay)}</div>
    <label>${t('Số máy nối trực tiếp tối đa')}<input type="number" min="1" max="23" id="relay-count" value="${prefs.children}" required></label>
    <p class="hint">${t('Áp dụng khi tạo hoặc vào phòng lần sau.')}</p>` : ''}
    <p><span id="set-room" role="status"></span></p>
    <div class="switches">${row('status-switch', t('Hiện trạng thái lưu và ghi chung'), prefs.status)}${row('avatars-switch', t('Hiện hình đại diện người đang ở trong trang'), prefs.avatars)}</div>
    <h3>${t('Con trỏ của người khác')}</h3><div class="switches" id="my-carets"></div>
    <div class="dialog-actions"><button class="btn primary">${t('Xong')}</button></div></form>`
  document.body.append(d); drawPill()
  const $d = (s) => $(s, d) // lúc đổi ngôn ngữ, hộp cũ có thể còn trong trang
  if ($d('#relay-switch')) {
    const count = $d('#relay-count')
    $d('#relay-switch').onchange = () => prefs.setRelay($d('#relay-switch').checked, prefs.children)
    count.onchange = () => { if (count.checkValidity()) prefs.setRelay(prefs.relay, count.valueAsNumber) }
  }
  $d('#lang').value = prefs.lang
  $d('#page-font').onchange = (e) => prefs.setFont(e.target.value)
  $d('#my-name').oninput = (e) => saveUser(e.target.value)
  $d('#lang').onchange = (e) => { prefs.setLang(e.target.value); d.close(); d.remove(); route(); openSettings(); $('#lang').focus() }
  for (const key of ['status', 'avatars']) $d('#' + key + '-switch').onchange = (e) => prefs.showOnPage(key, e.target.checked)
  $d('#theme').onchange = () => crossfade(() => prefs.toggleTheme())
  $d('#motion-switch').onchange = (e) => setMotion(e.target.checked)
  $d('#pill-switch').onchange = (e) => { prefs.showPill(e.target.checked); drawPill() }
  const draw = () => caretSwitches($d('#my-carets'), lib.people(), t('Khi có bạn vào phòng, tên từng người hiện ở đây.'))
  const off = lib.onChange(draw); draw()
  d.onclick = (e) => { if (e.target === d) d.close() }
  d.onclose = () => { off(); dropDialog(d) }
  d.showModal()
}

// =====================================================================
// DANH SÁCH TRANG (dùng chung)
// =====================================================================
// Ai đang mở trang nào: { id: [tên] }
const readers = () => lib.people().reduce((m, p) => { if (p.doc) (m[p.doc] ||= []).push(p.name || t('Không tên')); return m }, {})
const byName = (d) => d.by ? (d.by === user.name ? t('Bạn') : d.by) : ''
const originLabel = (o) => esc(t('Từ phòng {name}', { name: o.name || t('chủ phòng') }))
function docRow (d, live) {
  const id = esc(d.id); const title = esc(d.title || t('Chưa đặt tên')); const who = live[d.id]
  const b = (k, ic, label, on) => `<button class="icon-btn${on ? ' on' : ''}" data-${k}="${id}" aria-label="${label}: ${title}" title="${label}"${on != null ? ` aria-pressed="${on}"` : ''}>${icon(ic, 18)}</button>`
  const sub = [d.subject ? esc(d.subject) : t('Chưa xếp môn'), ...(d.tags || []).map((x) => '#' + esc(x)), who ? `<em>${esc(t('{name} đang mở', { name: who.join(', ') }))}</em>` : d.local ? t('Chỉ có trên máy này') : ''].filter(Boolean)
  if (d.origin) sub.unshift(`<em class="origin">${originLabel(d.origin)}</em>`)
  // Khách đang ở trong phòng thì trang riêng có nút gửi bản sao vào phòng ngay trên hàng
  const mine = d.local && !d.sending && net.status.role === 'client' && inRoom()
  return `<li class="doc"><i class="sheet ${lib.chalk(d.subject)}">${icon(d.kind === 'board' ? 'board' : 'doc', 18)}</i><a href="#/d/${id}"><b>${title}</b><small>${sub.map((x) => `<span>${x}</span>`).join('')}</small></a><time>${ago(d.updatedAt)}</time>
    <span class="doc-tools">${mine ? b('send', 'send', t('Đưa vào phòng')) : ''}${b('pin', 'pin', d.pin ? t('Bỏ ghim') : t('Ghim'), !!d.pin)}${b('rename', 'pen', t('Đổi tên trang'))}${b('label', 'label', t('Môn học và thẻ'))}${b('del', 'trash', t('Xoá'))}</span></li>`
}
async function docClick (e) {
  const b = e.target.closest('[data-send], [data-pin], [data-rename], [data-label], [data-del]'); if (!b) return
  const d = lib.docs.find((x) => x.id === (b.dataset.send || b.dataset.pin || b.dataset.rename || b.dataset.label || b.dataset.del)); if (!d) return
  if (b.dataset.send) return sendPage(d.id, null)
  if (b.dataset.rename) {
    const r = await dialog({ title: t('Đổi tên trang'), fields: [{ name: 'title', label: t('Tên trang'), value: d.title || '' }], ok: t('Lưu') })
    const title = r?.title.trim().replace(/\s+/g, ' ').slice(0, 200)
    if (!title || title === d.title) return
    return renamePage(d.id, title).catch((err) => notice(t('Chưa lưu được'), err.message))
  }
  if (b.dataset.pin) {
    await setMeta(d.id, { pin: !d.pin })
    const now = view().querySelector(`[data-pin="${CSS.escape(d.id)}"]`)
    play(now?.querySelector('svg'), [{ transform: 'translateY(-7px) rotate(-18deg) scale(1.3)' }, { transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.3,1.6,.5,1)' }); if (!d.pin) flash(now?.closest('.doc'))
    return
  }
  if (b.dataset.label) return askLabels(d)
  if (!await dialog({ title: t('Xoá "{title}"?', { title: d.title || t('Chưa đặt tên') }), text: t('Trang biến mất khỏi danh sách. File cũ vẫn nằm trong thư mục dữ liệu, đuôi .deleted.'), ok: t('Giữ để xoá'), danger: true })) return
  const r = await net.deleteDoc(d.id).catch((err) => ({ ok: false, error: err.message }))
  if (!r.ok) return notice(t('Chưa xoá được'), t(r.error || t('Thử lại sau.')))
  indexedDB.deleteDatabase(docDB(d.id)) // để bản lưu trong trình duyệt không "sống lại"
  lib.load()
}
let greeted = false // các cuốn vở chỉ hiện lần lượt ở lần đầu mở app
/// Vẽ lại phần nào đổi khi danh sách, người trong phòng hay kết nối đổi. `parts()` trả { '#id': html }
function livePage (parts) {
  let alive = true; const shown = {}
  const paint = () => {
    if (!alive) return
    for (const [sel, html] of Object.entries(parts())) {
      if (shown[sel] === html) continue
      const el = $(sel); const f = el.contains(document.activeElement) && document.activeElement
      const key = f && (f.id ? '#' + f.id : f.getAttribute('href') ? `[href="${CSS.escape(f.getAttribute('href'))}"]` : Object.keys(f.dataset).map((k) => `[data-${k}="${CSS.escape(f.dataset[k])}"]`)[0])
      const typed = f?.tagName === 'INPUT' ? f.value : null
      shown[sel] = html; repaint(el, html, { intro: sel === '#shelf' && !greeted })
      if (sel === '#shelf' && el.querySelector('.book:not(.add)')) greeted = true
      const again = key && el.querySelector(key); if (again) { again.focus(); if (typed != null) again.value = typed }
    }
  }
  const offs = [lib.onChange(paint), net.onStatus(paint), onRename(paint)]
  const iv = setInterval(paint, 30000) // "2 phút trước" phải tự nhích
  const el = view(); el.addEventListener('click', docClick)
  paint(); lib.load()
  return { paint, stop: () => { alive = false; offs.forEach((f) => f()); clearInterval(iv); el.removeEventListener('click', docClick) } }
}
const offline = () => net.mode === 'ble' && !net.status.connected // mở bằng file HTML mà chưa vào phòng
// Hình vẽ tay cho chỗ trống: tờ giấy và cây bút
const SKETCH = '<svg viewBox="0 0 120 84" width="120" height="84" aria-hidden="true"><path class="p" d="M22 8c18-2 34-1 50 .5 1 22 1 44-.5 67-17 1.500-33 1-50-.3C20 52 20.500 30 22 8z"/><path d="M31 24c10-1 21-1 31 0M31 37c10 .8 20 .5 31-.2M31 50c6-.6 12-.6 18 0"/><path class="m" d="m104 18 8 7-30 36-12 5 3-13z"/><path d="m98 25 8 7"/></svg>'
const empty = (text) => `<div class="empty">${SKETCH}<p>${text}</p></div>`
const emptyDocs = () => `<li>${empty(offline() ? t('Mở "Phòng học" để nối với chủ phòng, trang ghi chép sẽ hiện ở đây.') : t('Chưa có trang nào. Bấm "Trang mới" để bắt đầu ghi.'))}</li>`
function newButton () {
  const disabled = offline() ? ' disabled' : ''
  return `<button class="btn" id="new-board"${disabled}>${icon('board', 18)} ${t('Bảng trắng')}</button>
    <span class="new-page"><button class="btn primary" id="new" title="${t('Trang trắng')}"${disabled}>${icon('plus', 18)} ${t('Trang mới')}</button>
    <button class="btn primary" id="templates" title="${t('Mẫu trang')}" aria-label="${t('Mẫu trang')}"${disabled}>${icon('down', 18)}</button></span>`
}
function chooseTemplate (button, subject = '') {
  menu(button, [[t('Trang trắng'), () => newDoc(subject)], ...templates().map(({ name, build }) => [name, () => newDoc(subject, '', build)])])
}

// =====================================================================
// TỔNG QUAN
// =====================================================================
function renderHome () {
  document.title = 'StudyDocs'
  view().className = 'page-home'
  view().innerHTML = `<div class="wrap">
    <header class="hello"><div id="hello"></div><div class="hello-side"><a id="pill" class="pill" href="#/room"></a><div class="hello-row"><div class="people" id="here"></div><span id="new-box"></span></div></div></header>
    <section><div class="head"><h2>${t('Vở của nhóm')}</h2><button class="link" id="add-subject">${icon('plus', 18)} ${t('Thêm môn')}</button></div><ul class="shelf" id="shelf"></ul></section>
    <section class="split">
      <div><div class="head"><h2>${t('Viết tiếp')}</h2><a class="link" href="#/all">${t('Xem tất cả')}</a></div><div class="card"><ul class="docs" id="recent"></ul></div></div>
      <div><div class="head"><h2>${t('Ôn tập hôm nay')}</h2><a class="link" href="#/on-tap">${t('Mở rộng')}</a></div><div id="review"></div>
        <div class="head pins-head"><h2>${t('Đã ghim')}</h2></div><div class="card" id="pins"></div></div>
    </section></div>`
  const page = livePage(() => {
    const docs = lib.docs; const live = readers(); const subjects = lib.names(); const loose = docs.filter((d) => !d.subject)
    const book = (name, list, href, chalk) => {
      const last = list[0]; const opened = list.find((d) => live[d.id])
      const line = opened ? t('{name} đang mở', { name: live[opened.id].join(', ') }) : last ? t('{n} trang, {name} sửa {when}', { n: list.length, name: byName(last) || t('ai đó'), when: ago(last.updatedAt) }) : t('Chưa có trang nào')
      return `<li><a class="book ${chalk}" href="${esc(href)}"><span class="plate"><small>${t('Môn')}</small><b>${esc(name)}</b></span><span class="slip">${esc(line)}</span></a></li>`
    }
    const pins = docs.filter((d) => d.pin)
    return {
      '#hello': user.name
        ? `<h1>${esc(t('Chào {name}, hôm nay ôn gì nào?', { name: user.name.split(/\s+/).pop() }))}</h1><p>${t('{n} trang ghi chép trong {m} cuốn vở của nhóm.', { n: num(docs.length), m: num(subjects.length) })}</p>`
        : `<h1>${t('Chào bạn, bạn tên gì?')}</h1><form id="name-form"><input id="name" maxlength="40" autocomplete="off" spellcheck="false" aria-label="${t('Họ và tên')}" placeholder="${t('Ghi tên bạn vào đây')}"><button class="btn">${t('Lưu tên')}</button></form>`,
      '#here': lib.people().slice(0, 6).map((p) => avatar(p)).join(''),
      '#new-box': newButton(),
      '#shelf': subjects.map((s) => book(s, docs.filter((d) => d.subject === s), subjectLink(s), lib.chalk(s))).join('') +
        (loose.length && subjects.length ? book(t('Chưa xếp môn'), loose, '#/m/', 'c-none') : '') +
        (subjects.length ? '' : `<li><button class="book add" data-add-subject>${icon('plus', 24)}<span>${t('Thêm cuốn vở đầu tiên, ví dụ Toán hay Lịch sử')}</span></button></li>`),
      '#recent': docs.slice(0, 6).map((d) => docRow(d, live)).join('') || emptyDocs(),
      '#pins': pins.length
        ? `<ul>${pins.slice(0, 6).map((d) => `<li><a href="#/d/${esc(d.id)}"><i class="chip ${lib.chalk(d.subject)}"></i><span>${esc(d.title || t('Chưa đặt tên'))}</span></a></li>`).join('')}</ul>`
        : `<p>${t('Trang nào hay mở lại thì bấm hình cái ghim, nó sẽ được dán ở đây.')}</p>`
    }
  })
  drawPill()
  const review = mountReview($('#review'), { small: true })
  view().onclick = (e) => {
    if (e.target.closest('#new')) newDoc()
    if (e.target.closest('#templates')) chooseTemplate($('#templates'))
    if (e.target.closest('#new-board')) newDoc('', 'board')
    if (e.target.closest('#add-subject, [data-add-subject]')) addSubject()
  }
  view().onsubmit = (e) => { e.preventDefault(); const v = $('#name').value; if (v.trim()) { saveUser(v); view().focus() } else $('#name').focus() }
  $('#name')?.focus()
  return () => { review.stop(); page.stop() }
}

// =====================================================================
// MỘT MÔN (hoặc "chưa xếp môn"), và THƯ VIỆN (mọi trang)
// =====================================================================
async function importPages (files, subject) {
  const pages = await Promise.all([...files].map(async (f) => ({ id: newPageId(), ...readHead(await f.text(), f.name) })))
  const key = (s) => s.normalize('NFC').toLowerCase()
  const find = (name) => [...pages, ...lib.docs].find((d) => key(d.title || '') === key(name))?.id
  let lost = 0; const bad = []
  for (const p of pages) {
    try {
      const r = await markdownContent(p, find); lost += r.lost
      createPage(p.title, subject || p.subject, r.fill, p.id)
    } catch (e) { console.error(e); bad.push(p.title) }
  }
  setTimeout(() => lib.load(), 800)
  const text = [bad.length && t('Không đọc được: {names}.', { names: bad.join(', ') }), lost && t('Có {n} ảnh nằm ngoài file .md nên chỉ còn lại tên ảnh. Dán lại ảnh vào trang nếu cần.', { n: lost })].filter(Boolean).join(' ')
  if (text) await notice(t('Đã nhập {n} trang', { n: pages.length - bad.length }), text)
  else if (pages.length === 1) location.hash = '#/d/' + pages[0].id
}
function renderList (subject) { // null = tất cả
  let tag = null
  let room = null
  const all = subject === null; const name = all ? t('Thư viện') : subject || t('Chưa xếp môn')
  document.title = name + ' | StudyDocs'
  view().className = 'page-list'
  const field = all ? '' : `<label class="subject-find">${icon('search', 20)}<input id="subject-query" type="text" maxlength="200" autocomplete="off" spellcheck="false" placeholder="${t('Tìm trong môn này')}" aria-label="${t('Tìm trong môn này')}"></label>`
  view().innerHTML = `<div class="wrap"><header id="banner"></header>${field}<div class="filter" id="filter"></div><div class="card"><ul class="docs" id="list"></ul></div></div>`
  const input = $('#subject-query')
  let ids = null; let note = ''; let timer; let turn = 0; let mine = []
  const page = livePage(() => {
    mine = all ? lib.docs : lib.docs.filter((d) => (d.subject || '') === subject).sort((a, b) => !!b.pin - !!a.pin)
    const tags = [...new Set(mine.flatMap((d) => d.tags || []))].sort((a, b) => a.localeCompare(b, 'vi'))
    if (!tags.includes(tag)) tag = null
    const origins = new Map(mine.filter((d) => d.origin).map((d) => [d.origin.room, d.origin]))
    if (!origins.has(room)) room = null
    const live = readers(); const shown = mine.filter((d) => (!room || d.origin?.room === room) && (!tag || d.tags?.includes(tag)) && (!ids || ids.has(d.id)))
    const message = note || (ids && !shown.length ? t('Không thấy') : '')
    const rows = shown.map((d) => docRow(d, live)).join('')
    const count = `<p>${t('{n} trang', { n: num(mine.length) })}</p>${!all && !mine.length ? `<p id="no-export">${t('Chưa có trang nào để xuất.')}</p>` : ''}`
    const pdf = all ? '' : `<button class="btn" id="export-subject"${mine.length ? '' : ' disabled aria-describedby="no-export"'}>${t('Xuất cả môn ra PDF')}</button>`
    const tools = `<div class="cover-tools">${pdf}${subject ? `<button class="btn" id="rename-subject">${t('Đổi tên môn')}</button><button class="btn" id="recolor">${t('Đổi màu vở')}</button>${mine.length ? '' : `<button class="btn" id="drop-subject">${t('Giữ để bỏ môn này')}</button>`}` : ''}<button class="btn" id="import"${offline() ? ' disabled' : ''}>${inRoom() ? t('Đưa tệp vào phòng') : t('Nhập file .md')}</button>${newButton()}</div>`
    return {
      '#banner': all ? `<div class="plain"><div><h1>${esc(name)}</h1>${count}</div>${tools}</div>` : `<div class="cover ${lib.chalk(subject)}"><div class="plate"><h1>${esc(name)}</h1>${count}</div>${tools}</div>`,
      '#filter': [...origins.values()].map((o) => `<button class="tag" data-origin="${esc(o.room)}" aria-pressed="${o.room === room}">${originLabel(o)}</button>`).join('') +
        tags.map((x) => `<button class="tag" data-tag="${esc(x)}" aria-pressed="${x === tag}">#${esc(x)}</button>`).join(''),
      '#list': message ? `<li role="status">${esc(message)}</li>${rows}` : rows || emptyDocs()
    }
  })
  const arm = () => { const b = $('#drop-subject'); if (b && !b.armed) { b.armed = true; holdButton(b, () => { lib.drop(subject); location.hash = '#/' }) } }
  const filter = () => {
    const q = input.value.trim(); const mine = ++turn
    clearTimeout(timer)
    ids = q ? new Set() : null; note = q ? t('Đang tìm...') : ''
    page.paint()
    if (!q) return
    timer = setTimeout(async () => {
      try {
        const result = await net.search(q, subject)
        if (mine !== turn) return
        // Chủ phòng cũ trả cả kết quả chỉ khớp môn hoặc thẻ.
        ids = new Set(result.docs.filter((d) => !d.hits || d.titleParts || d.hits.length).map((d) => d.id))
        note = result.partial ? t('Chủ phòng chưa trả lời, mới tìm trên máy này.') : ''
      } catch {
        if (mine !== turn) return
        note = t('Chưa tìm được. Thử lại sau.')
      }
      page.paint()
    }, 150)
  }
  if (input) input.oninput = filter
  let lastDocs = lib.docs
  const offArm = lib.onChange(() => {
    arm()
    if (input?.value.trim() && lastDocs !== lib.docs) filter()
    lastDocs = lib.docs
  }); arm()
  view().onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return
    if (b.id === 'new') newDoc(subject || '')
    if (b.id === 'templates') chooseTemplate(b, subject || '')
    if (b.id === 'new-board') newDoc(subject || '', 'board')
    if (b.id === 'export-subject' && mine.length) printSubject(name, mine)
    if (b.id === 'import') {
      if (inRoom()) return pickRoomFiles(subject || '')
      const i = document.createElement('input'); i.type = 'file'; i.multiple = true; i.accept = '.md,.markdown,.txt'
      i.onchange = () => i.files.length && importPages(i.files, subject || ''); i.click()
    }
    if (b.id === 'rename-subject') return renameSubject(subject)
    if (b.id === 'recolor') {
      popover(b, `<div class="swatches chalks">${CHALKS.map((c, i) => `<button class="sw c-${c}" data-c="${c}" aria-label="${t('Màu {n}', { n: i + 1 })}" aria-pressed="${'c-' + c === lib.chalk(subject)}"></button>`).join('')}</div>`,
        (el) => el.querySelectorAll('[data-c]').forEach((x) => { x.onclick = () => { closePopover(); lib.setChalk(subject, x.dataset.c); flash($('.cover')) } }))
    }
    if (b.dataset.tag != null) { tag = b.dataset.tag === tag ? null : b.dataset.tag; page.paint() }
    if (b.dataset.origin) { room = b.dataset.origin === room ? null : b.dataset.origin; page.paint() }
  }
  const offDrop = roomDrop(view(), subject || '')
  return () => { turn++; clearTimeout(timer); offDrop(); offArm(); page.stop() }
}

// =====================================================================
// ÔN TẬP
// =====================================================================
function renderReview () {
  document.title = t('Ôn tập') + ' | StudyDocs'
  view().className = 'page-review'
  view().innerHTML = `<div class="wrap narrow"><h1>${t('Ôn tập')}</h1><div class="filter" id="filter"></div><div class="big" id="review"></div>
    <p class="hint">${t('Phím cách để lật, 1 là chưa nhớ, 2 là nhớ rồi. Thẻ nhớ được sẽ giãn dần: 1, 3, 7, 14, 30 rồi 60 ngày. Tiến độ chỉ lưu trên máy bạn.')}</p></div>`
  let subject = null; let review = mountReview($('#review'))
  const draw = () => {
    const names = [...new Set(allCards().map((c) => c.doc.subject || ''))].sort((a, b) => a.localeCompare(b, 'vi'))
    const html = names.length < 2 ? '' : [null, ...names].map((s) => `<button class="tag" data-s="${s === null ? '*' : esc(s)}" aria-pressed="${s === subject}">${esc(s === null ? t('Tất cả') : s || t('Chưa xếp môn'))} (${dueCards(s).length})</button>`).join('')
    const el = $('#filter'); if (el.shown !== html) { el.shown = html; el.innerHTML = html }
  }
  view().onclick = (e) => { const b = e.target.closest('[data-s]'); if (!b) return; subject = b.dataset.s === '*' ? null : b.dataset.s; review.stop(); review = mountReview($('#review'), { subject }); draw() }
  const key = (e) => review.key(e); window.addEventListener('keydown', key)
  const offs = [lib.onChange(draw), onReview(draw)]; draw(); lib.load()
  return () => { review.stop(); offs.forEach((f) => f()); window.removeEventListener('keydown', key) }
}

// =====================================================================
// PHÒNG HỌC
// =====================================================================
// Không chép tên, lỗi thô hay toàn bộ trạng thái. Mã máy ngẫu nhiên chỉ dùng trong lần chạy này.
async function copyLog () {
  const s = net.status
  const { os, events } = net.mode === 'ws' ? await (await fetch('/api/diagnostics')).json()
    : { os: /Windows|Android|iPhone|Mac|Linux/.exec(navigator.userAgent)?.[0] || '?', events: s.events || [] }
  const id = (x) => typeof x === 'string' && /^[0-9a-f]{16}$/i.test(x) ? x : '-'
  const v = s.speed
  const lines = [
    'StudyDocs ' + STUDYDOCS_VERSION + ' / ' + os,
    'role=' + s.role + ' id=' + id(s.machine) + ' via=' + (s.connected ? 'host ' + id(s.via) : '-'),
    'BLE=' + (s.connections ?? 0) + (s.role === 'host' ? ' people=' + s.people + '/' + s.limit : ''),
    'speed=' + (v ? `up ${v.up} B/s, down ${v.down} B/s, ping ${v.ping} ms` : '-'),
    ...(s.radio ? ['radio=' + JSON.stringify(s.radio)] : []),
    ...(v?.typing ? [`typing median ${v.typing.median} ms, p90 ${v.typing.p90} ms`] : []),
    ...events
  ]
  if (s.ble === 'error') lines.push('Bluetooth error')
  if (s.full) lines.push(Number.isInteger(s.full) ? 'full ' + s.full + '/' + s.full : 'full')
  if (s.saveError || s.fileError || s.backupError) lines.push('save error')
  if (s.measure?.state === 'error') lines.push('speed test failed')
  if (s.locked === 'wrong') lines.push('authentication failed')
  if (s.role === 'client' && !s.connected && !s.full) lines.push(s.joining ? 'joining' : 'disconnected')
  const text = lines.join('\n')
  try { await navigator.clipboard.writeText(text) } catch {
    const box = document.createElement('textarea')
    box.value = text
    document.body.append(box)
    try {
      box.select()
      if (!document.execCommand('copy')) throw new Error(t('Không sao chép được nhật ký'))
    } finally { box.remove() }
  }
}

function renderRoom () {
  document.title = t('Phòng học') + ' | StudyDocs'
  view().className = 'page-room'
  view().innerHTML = `<div class="wrap narrow"><h1>${t('Phòng học')}</h1>
    <div class="two">
      <section class="card pad"><h2>${t('Kết nối')}</h2><p id="room" role="status"></p><p id="connections" hidden></p><p class="locked" id="room-lock" hidden>${icon('lock', 18)}<span>${t('Có mật khẩu, dữ liệu trên sóng được mã hoá.')}</span></p><div class="row" id="room-actions"></div><div id="scan" class="scan" hidden></div>
      <div id="take" hidden>
        <div class="row"><button class="btn" data-a="take">${t('Lưu cả phòng về máy này')}</button>
        <progress hidden aria-label="${t('Lưu cả phòng về máy này')}"></progress>
        <button class="btn" data-a="take-stop" hidden>${t('Huỷ')}</button></div>
        <p role="status"></p>
      </div>
      <p><button class="btn" data-a="copy-log">${t('Sao chép nhật ký')}</button> <span id="copied" role="status"></span></p>
        <p class="hint">${t('Một máy tạo phòng, các máy ngồi gần bấm vào phòng. Người trong phòng đọc và sửa được mọi tài liệu của chủ phòng. Phòng không đặt mật khẩu thì ai ở gần có app cũng vào được.')}</p></section>
      <section class="card pad"><h2>${t('Trong phòng')}</h2><ul id="people-list" class="folk"></ul></section>
    </div><section class="card pad" id="room-map" aria-labelledby="map-title">
      <div class="map-heading"><h2 id="map-title">${t('Sơ đồ phòng')}</h2>
        <span aria-hidden="true"><svg width="20" height="20" viewBox="-18 -18 36 36"><path d="M0 -15 L5 -5 16 -4 8 4 10 15 0 9 -10 14 -8 3 -15 -5 -5 -6 Z"/></svg>${t('Chủ phòng')}</span>
        <span aria-hidden="true"><i></i>${t('Bạn')}</span>
      </div>
      <div class="map-scroll" role="region" aria-labelledby="map-title" tabindex="0"></div>
    </section><section id="room-pages" class="card pad" hidden></section><section class="card pad" id="pomodoro"></section>${FEATURES.chat ? '<section class="card pad" id="chat"></section>' : ''}<section class="card pad speed" id="speed" hidden></section></div>`
  const drawMap = roomMap($('.map-scroll'))
  const mapPanel = $('#room-map'); const columns = $('.page-room .two')
  mountPomodoro($('#pomodoro'))
  const run = async (btn, busy, fn) => {
    const old = btn.innerHTML
    btn.disabled = true; btn.textContent = busy
    try { await fn() } catch (e) { if (e.name !== 'NotFoundError') await notice(t('Chưa làm được'), t(e.message)) } finally { btn.disabled = false; btn.innerHTML = old }
  }
  const drawPicker = roomPicker($('#room-pages'))
  const scanBox = $('#scan')
  const WAVES = `<div class="waves" aria-hidden="true"><i></i><i></i><i></i>${icon('people', 26)}</div>`
  const doScan = (btn) => run(btn, t('Đang tìm...'), async () => {
    scanBox.hidden = false; scanBox.innerHTML = WAVES
    const list = await net.scan().catch((e) => { scanBox.hidden = true; throw e })
    scanBox.innerHTML = list.length
      ? `<p>${t('Chọn phòng:')}</p>` + list.map((d) => `<button class="btn" data-join="${esc(d.id)}">${esc(d.name || t('Máy không tên'))}${d.wrongProtocol ? ` (${t('Khác phiên bản')})` : ''}</button>`).join('')
      : `<p>${t('Không thấy phòng nào ở gần. Nhờ chủ phòng bấm "Tạo phòng", lại gần nhau hơn rồi bấm "Vào phòng" lần nữa. Cả nhóm phải dùng cùng một bản app.')}</p>`
    scanBox.querySelectorAll('[data-join]').forEach((b, i) => { pop(b, { delay: i * 60 })
      b.onclick = () => run(b, t('Đang vào...'), async () => { await net.join(b.dataset.join, roomOptions()); scanBox.hidden = true }) })
  })
  // Đo tốc độ: khách bấm đo, chủ phòng chỉ xem số đo gần nhất. Vẽ lại khi đổi trạng thái, còn tiến độ thì chỉ đổi con số.
  const speedBox = $('#speed'); let speedKey = ''
  const drawSpeed = (s) => {
    const guest = s.role === 'client' && s.connected; const m = s.measure; const v = s.speed
    speedBox.hidden = !(net.canMeasure() && (guest || (s.role === 'host' && v)))
    if (speedBox.hidden) { speedKey = ''; return }
    const key = [guest, m?.state, m?.error, JSON.stringify(v), s.chunk].join()
    if (key !== speedKey) {
      const n = (x) => x.toLocaleString(prefs.locale, { maximumFractionDigits: x < 10 ? 1 : 0 }); const kb = (x) => t('{n} KB/giây', { n: n(x / 1000) }); const secs = (x) => n(Math.max(0.1, 150000 / Math.max(1, x)))
      const row = (a, b) => `<div><dt>${a}</dt><dd>${b}</dd></div>`
      speedBox.innerHTML = `<h2>${t('Tốc độ Bluetooth')}</h2>` + (m?.state === 'run'
        ? `<div class="row"><progress max="100"></progress><span id="speed-pct"></span><button class="btn" data-a="measure-stop">${t('Huỷ')}</button></div>`
        : (m?.error ? `<p class="bad" role="alert">${esc(t(m.error))}</p>` : '') +
          (v ? `<dl>${row(t('Gửi đi'), kb(v.up))}${row(t('Nhận về'), kb(v.down))}${row(t('Độ trễ'), t('{n} ms', { n: n(v.ping) }))}${guest ? row(t('Cỡ mẩu'), t('{n} byte', { n: s.chunk })) : ''}</dl>
            ${guest ? `<p id="typing-delay">${v.typing ? t('Độ trễ khi gõ (khứ hồi) — trung vị {a} ms, p90 {b} ms', { a: n(v.typing.median), b: n(v.typing.p90) }) : t('Độ trễ khi gõ — chưa đủ phản hồi')}</p>` : ''}
            <p>${t('Với tốc độ này, một ảnh 150 KB mất khoảng {a} giây để gửi đi và {b} giây để nhận về.', { a: secs(v.up), b: secs(v.down) })}</p>` : '') +
          (guest ? `<div class="row"><button class="btn" data-a="measure">${v ? t('Đo lại') : t('Đo tốc độ')}</button></div>` : '')) +
        (guest ? '<p class="hint" id="radio-info"></p>' : '') +
        `<p class="hint">${guest ? t('App gửi thử 200 KB tới máy nối trực tiếp rồi nhận ngược lại, mất từ vài giây đến nửa phút. Trong lúc đo vẫn ghi bình thường.') : t('Do một máy trong phòng đo gần đây nhất.')}</p>`
      speedKey = key
    }
    if (guest) {
      const r = s.radio || {}; const unknown = t('không rõ')
      const phy = r.txPhy === r.rxPhy ? r.txPhy ?? unknown : t('gửi {a}, nhận {b}', { a: r.txPhy ?? unknown, b: r.rxPhy ?? unknown })
      $('#radio-info').textContent = t('Nhịp sóng {interval}, độ trễ cho phép {latency}, PHY {phy}, MTU {mtu}, tăng tốc {boost}', {
        interval: r.intervalMs == null ? unknown : t('{n} ms', { n: r.intervalMs.toLocaleString(prefs.locale) }),
        latency: r.latency == null ? unknown : t('{n} nhịp', { n: r.latency }),
        phy, mtu: r.mtu ?? unknown, boost: r.boost == null ? unknown : r.boost ? t('đã cấp') : t('chưa cấp')
      })
    }
    if (m?.state === 'run') { $('progress', speedBox).value = m.pct; $('#speed-pct').textContent = m.pct + '%' }
  }
  const drawTake = (s) => {
    const b = s.take
    $('#take').hidden = !b || !s.connected || s.role !== 'client' || net.mode !== 'ws'
    if ($('#take').hidden) return
    const active = b.state === 'run'
    const bar = $('#take progress')
    bar.hidden = $('#take [data-a=take-stop]').hidden = !active
    $('#take [data-a=take]').hidden = active
    $('#take [data-a=take]').disabled = !b.listed || !b.marked
    bar.max = Math.max(1, b.total + b.count)
    bar.value = b.pages + b.files
    const count = t('{p}/{n} trang, {f}/{m} tệp', { p: b.pages, n: b.total, f: b.files, m: b.count })
    const note = $('#take p')
    note.textContent = !b.marked ? t('Chủ phòng cần bản mới') : ({
      run: count,
      done: t('Đã lưu cả phòng') + ' (' + count + ')',
      disk: t('Không đủ chỗ hoặc không ghi được vào đĩa. Đã dừng lưu.'),
      conflict: t('Trang đã mất hoặc trùng mã với trang khác. Đã dừng lưu.'),
      error: t('Không tải được trang hoặc tệp. Hãy thử lại.')
    })[b.state] || ''
    note.hidden = !note.textContent
  }
  let lastKey = ''; let lastCls = ''
  const draw = () => {
    const s = net.status; const st = roomState(s); const people = lib.people()
    $('#connections').hidden = s.role !== 'host'
    if (s.role === 'host') $('#connections').textContent = s.connections === 1 && prefs.lang === 'en' ? t('Đang giữ một kết nối Bluetooth') : t('Đang giữ {n} kết nối Bluetooth', { n: s.connections })
    $('#room').textContent = s.limitedHost ? st.text + ' ' + t('Máy này chỉ chia sẻ các trang đã đồng bộ trong phòng. Để chia sẻ thêm, hãy đóng rồi tự tạo phòng.') : st.text; $('#room').className = 'room-state ' + st.cls
    if (s.role === 'host' && s.ble === 'starting') { scanBox.hidden = false; if (!scanBox.querySelector('.waves')) scanBox.innerHTML = WAVES } else if (s.role === 'host') scanBox.hidden = true
    if (st.cls === 'bad' && lastCls && lastCls !== 'bad') shake($('#room')); lastCls = st.cls || 'none'
    const person = (p, name, note) => `<li data-key="${esc(p === user ? '' : p.name || '?')}">${avatar(p)}<span><b>${esc(name)}</b><small>${esc(note)}</small></span></li>`
    const html = person(user, t('{name} (bạn)', { name: user.name || t('Chưa có tên') }), t('đang ở đây')) +
      people.map((p) => person(p, p.name || t('Không tên'), p.doc ? t('đang mở "{title}"', { title: lib.docs.find((d) => d.id === p.doc)?.title || t('Chưa đặt tên') }) : t('đang xem danh sách'))).join('') +
      (people.length ? '' : `<li>${empty(t('Chưa có ai khác. Tạo phòng hoặc vào phòng để ghi cùng nhau.'))}</li>`)
    const box = $('#people-list'); if (box.shown !== html) { box.shown = html; repaint(box, html) }
    drawPicker()
    drawMap(s, lib.roomUsers())
    // Khi phòng đông, danh sách người có thể dài hơn cả màn hình chiếu.
    if (mapPanel.querySelector('.map-node')) {
      if (columns.nextElementSibling === mapPanel) columns.before(mapPanel)
    } else if (columns.previousElementSibling === mapPanel) columns.after(mapPanel)
    drawSpeed(s)
    drawTake(s)
    $('#room-lock').hidden = !s.lock || (s.role === 'client' && !s.connected)
    const key = [s.role, net.mode, s.connected, s.pickHost, s.locked === 'need' || s.locked === 'wrong'].join()
    if (key === lastKey) return
    lastKey = key
    if (s.role === 'none') {
      $('#room-actions').innerHTML = net.mode === 'ble'
        ? (net.bleSupported() ? `<button class="btn primary" data-a="ble">${t('Vào phòng')}</button>` : `<p class="bad">${t('Trình duyệt này không dùng được Bluetooth. Mở file bằng Chrome hoặc Edge.')}</p>`)
        : `<button class="btn primary" data-a="host">${t('Tạo phòng')}</button><button class="btn" data-a="scan">${t('Vào phòng')}</button>`
    } else {
      if (s.ble !== 'starting') scanBox.hidden = true
      $('#room-actions').innerHTML = (s.pickHost ? `<button class="btn primary" data-a="ble">${t('Chọn máy giữ phòng')}</button>` : '') + (s.locked === 'need' || s.locked === 'wrong' ? `<form id="unlock"><label>${t('Mật khẩu phòng')}<input name="password" autocomplete="off" spellcheck="false"></label><button class="btn primary">${t('Mở khoá')}</button></form>` : '') + `<button class="btn" data-a="leave">${s.role === 'host' ? t('Đóng phòng') : t('Rời phòng')}</button>`
      $('#unlock input')?.focus()
    }
  }
  view().onclick = async (e) => {
    const b = e.target.closest('[data-a]'); if (!b) return
    const a = b.dataset.a
    if (a === 'copy-log') return run(b, t('Đang sao chép...'), async () => {
      const note = $('#copied')
      note.textContent = ''
      await copyLog()
      note.textContent = t('Đã sao chép nhật ký')
    })
    if (a !== 'leave' && !user.name && !await askName()) return
    if (a === 'host') {
      const { limit, minPeople, maxPeople } = net.status
      const options = Array.from({ length: maxPeople - minPeople + 1 }, (_, i) => i + minPeople)
      const r = await dialog({ title: t('Tạo phòng'), text: t('Đặt mật khẩu thì chỉ bạn nào biết mới vào được, và dữ liệu trên sóng được mã hoá. Nên dài từ 8 ký tự. Bỏ trống thì ai ở gần cũng vào được.'), fields: [{ name: 'password', label: t('Mật khẩu phòng (không bắt buộc)') }, { name: 'limit', label: t('Số người tối đa (kể cả bạn)'), value: limit, options }], ok: t('Tạo phòng') })
      if (r) run(b, t('Đang mở...'), () => net.host(r.password, { ...roomOptions(), limit: Number(r.limit) }))
    }
    if (a === 'scan') doScan(b)
    if (a === 'ble') run(b, t('Đang vào...'), () => net.bleConnect())
    if (a === 'measure') run(b, t('Đang đo...'), () => net.measure())
    if (a === 'take' || a === 'take-stop') run(b, b.textContent, () => net.takeRoom(a === 'take-stop'))
    if (a === 'measure-stop') run(b, t('Huỷ'), () => net.measure(true))
    if (a === 'leave') run(b, t('Đang đóng...'), () => net.leave())
  }
  view().onsubmit = (e) => {
    if (e.target.id !== 'unlock') return
    e.preventDefault()
    const i = e.target.elements.password
    if (i.value.trim()) net.unlock(i.value).catch((x) => notice(t('Chưa làm được'), t(x.message)))
    else i.focus()
  }
  const offs = [net.onStatus(draw), lib.onChange(draw), onRename(draw), roomDrop(view())]
  if (FEATURES.chat) offs.push(roomChat())
  draw(); lib.load()
  return () => offs.forEach((f) => f())
}

// ---------- Điều hướng bằng hash (không tải lại trang nên không rớt Bluetooth) ----------
let cleanup = null
let from = null // thứ vừa bấm để mở: { hash, r, node }
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[href^="#/m/"], a[href^="#/d/"]'); if (!a) return
  const box = a.matches('.book') ? a : a.closest('.doc, li') || a
  from = { hash: a.getAttribute('href'), r: box.getBoundingClientRect(), node: a.matches('.book') ? a.cloneNode(true) : null }
}, true)
/// Màn mới hiện ra: bìa vở hoặc tờ giấy phóng từ chỗ vừa bấm, còn lại trượt nhẹ lên. Vệt dạ quang trượt sang mục mới.
function arrive (navAt) {
  const f = from?.hash === location.hash ? from : null; from = null
  const cover = $('.cover', view()); const paper = $('.paper', view())
  if (f?.node && cover) { openBook(f, cover); slideIn($('.wrap > .card', view()), { delay: 80 }) } else if (f && paper) openSheet(f, paper)
  else slideIn(paper || $('.wrap', view()))
  const nav = $('#side .nav[aria-current]'); if (!nav) return
  const y = navAt == null ? 0 : navAt - nav.getBoundingClientRect().top
  play(nav, [{ translate: `0 ${y}px`, scale: '.2 1' }, { translate: '0 0', scale: '1 1' }], { duration: 280, pseudoElement: '::before' })
}
let routeId = 0
async function route (e) {
  if (visit.hash !== location.hash) {
    visit = { id: randomId(), hash: location.hash, previous: visit.id, origin: visit.hash }
    history.replaceState(visit, '')
  }
  const current = ++routeId
  const h = location.hash; const doc = h.match(/^#\/d\/([a-zA-Z0-9][a-zA-Z0-9_-]{0,63})$/)
  let cached = false
  if (doc && net.mode === 'ble' && net.status.role !== 'client') {
    // Mở lại file HTML khi chưa vào phòng: chỉ mở trang đã có bản sao, tránh tạo tài liệu trắng.
    try { cached = (await indexedDB.databases()).some((db) => db.name === docDB(doc[1])) } catch (err) { console.warn('IndexedDB', err) }
    if (current !== routeId || location.hash !== h) return
  }
  const navAt = $('#side .nav[aria-current]')?.getBoundingClientRect().top
  cleanup?.(); cleanup = null; closePopover()
  $('#app').classList.remove('side-open'); $('#open-side').title = t('Mở thanh bên'); $('#open-side').setAttribute('aria-label', t('Mở thanh bên'))
  drawSide(); view().onclick = view().onsubmit = null; view().scrollTop = 0
  if (doc && (net.mode === 'ws' || net.status.role === 'client' || cached)) { cleanup = renderEditor(doc[1], view(), sendPage); foldSide() }
  else if (h.startsWith('#/m/')) { let s = ''; try { s = decodeURIComponent(h.slice(4)) } catch {} cleanup = renderList(s) }
  else if (h === '#/all') cleanup = renderList(null)
  else if (h === '#/on-tap') cleanup = renderReview()
  else if (h === '#/room' || (FEATURES.chat && h === '#/room/chat')) cleanup = renderRoom()
  else cleanup = renderHome()
  if (e) arrive(navAt)
}
$('#app').innerHTML = `<aside id="side"></aside><div id="shade"></div><main id="view" tabindex="-1"></main><button class="icon-btn" id="open-side">${icon('expand', 22)}</button>`
$('#open-side').onclick = toggleSide
$('#shade').onclick = () => $('#app').classList.remove('side-open')
window.addEventListener('keydown', (e) => { if (e.key === 'Escape') $('#app').classList.remove('side-open') })
// Thông báo không lấy tiêu điểm khi đang gõ.
let fileError = false
let warnedBackup = false
let lastMove
let picking = false
let protocolRefusal = false
let banner
net.onStatus(s => {
  if (s.backupError && !warnedBackup) notice(t('Không lưu được tệp xuống ổ cứng'), t('Chưa sao lưu được ảnh cũ. Hãy kiểm tra chỗ trống và quyền ghi rồi đồng bộ lại.'))
  else if (!s.backupError && s.fileError && !fileError) notice(t('Chưa lưu được'), t('Không lưu được tệp xuống ổ cứng'))
  fileError = !!s.fileError
  warnedBackup = !!s.backupError
  const m = s.moved
  const changed = m && lastMove !== undefined && lastMove !== m.n
  lastMove = m?.n || 0
  const prompt = s.pickHost && !picking
  picking = !!s.pickHost
  const refused = s.protocolRefusal && !protocolRefusal
  protocolRefusal = !!s.protocolRefusal
  if (!changed && !prompt && !refused) return
  banner?.remove()
  const el = document.createElement('div')
  banner = el
  el.className = 'room-change'
  el.setAttribute('role', 'status')
  el.textContent = refused ? t('Phòng này dùng bản StudyDocs khác. Mọi người cần cùng một bản (tải ở trang Releases).') : prompt ? roomState(s).text : m.how === 'back'
    ? t('Máy {to} đang giữ phòng. Bạn đã nối lại.', m)
    : m.how === 'me' ? t('Bạn đang giữ phòng thay {from}. Chỉ các trang của phòng được chia sẻ.', m)
      : t('Máy {from} đã rời, máy {to} giữ phòng tiếp.', m)
  document.body.append(el)
  setTimeout(() => el.remove(), 6000)
})
net.onStatus(drawPill); lib.onChange(() => { drawPill(); drawSubjects(); drawDue(); drawMentions() }); onReview(drawDue); onRename(drawMe); onRename(drawMentions)
net.start().then(() => { lib.start(); startPdfIndex(); route(); window.addEventListener('hashchange', route) })

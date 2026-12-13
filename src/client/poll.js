// v0.2.0 xoá nút lạ khi đồng bộ. Giữ câu hỏi và lựa chọn trong callout
// mà bản đó đọc được. Chỉ dùng thuộc tính kind sẵn có để trỏ tới phiếu.
import { digest } from 'lib0/hash/sha256'
import { t } from './prefs.js'
import { $, user, dropDialog, notice, randomId } from './util.js'

const docOf = (editor) => editor.extensionManager.extensions.find((e) => e.name === 'collaboration')?.options.document
const isPoll = (key) => typeof key === 'string' && /^poll:[a-z0-9]{4,16}$/.test(key)
// Không gửi mã hồ sơ lên phòng. Mỗi bình chọn có một mã người bỏ phiếu riêng.
const voter = (key, id = user.id) => Array.from(digest(new TextEncoder().encode(key + ':' + id)), (b) => b.toString(16).padStart(2, '0')).join('')
const owner = (key) => voter('owner:' + key)
const validText = (s, max) => typeof s === 'string' && s.length <= max && s.trim() && !/[\r\n]/.test(s)
const count = (n) => n === 1 ? t('1 phiếu') : t('{n} phiếu', { n })

export function createPoll (editor) {
  const d = document.createElement('dialog')
  d.className = 'poll-form'
  d.innerHTML = `<form method="dialog"><h2>${t('Bình chọn')}</h2>
    <label>${t('Câu hỏi')}<input name="question" maxlength="240" required></label>
    <div class="options"></div>
    <button type="button" class="link">${t('Thêm lựa chọn')}</button>
    <label class="check"><input type="checkbox" name="anonymous">${t('Ẩn danh')}</label>
    <div class="dialog-actions"><button type="button" class="btn">${t('Huỷ')}</button><button class="btn primary">${t('Chèn')}</button></div></form>`
  const add = $('.link', d); const options = $('.options', d)
  function append () {
    const n = options.childElementCount + 1
    const label = document.createElement('label'); label.textContent = t('Lựa chọn {n}', { n })
    const input = document.createElement('input'); input.name = 'choice'; input.maxLength = 100; input.required = n <= 2
    label.append(input); options.append(label); add.hidden = n === 6
    return input
  }
  append(); append()
  add.onclick = () => append().focus()
  $('.dialog-actions button', d).onclick = () => d.close()
  $('form', d).onsubmit = (e) => {
    if (editor.isDestroyed) return
    const form = new FormData(e.target)
    for (const input of d.querySelectorAll('input[required]')) {
      if (!input.value.trim()) {
        e.preventDefault(); input.value = ''; input.reportValidity(); return
      }
    }
    const question = form.get('question').trim()
    const choices = form.getAll('choice').map((s) => s.trim()).filter(Boolean)
    const key = 'poll:' + randomId(); const doc = docOf(editor)
    const content = [question, ...choices].map((text) => ({ type: 'paragraph', content: [{ type: 'text', text }] }))
    const ok = editor.chain().focus().insertContent([{ type: 'callout', attrs: { kind: key }, content }, { type: 'paragraph' }]).run()
    if (!ok) return notice(t('Bình chọn'), t('Không chèn được bình chọn'))
    startPoll(doc, key, question, choices, form.has('anonymous'))
  }
  d.onclose = () => dropDialog(d)
  document.body.append(d); d.showModal()
}

// Mỗi mã chỉ chiếm một khoá Y.Map, kể cả khi hai máy ghi đồng thời.
// Chốt các phiếu người tạo đã nhận để một cập nhật đến muộn không đổi kết quả.
export function startPoll (doc, key, question, choices, anonymous) {
  doc.getMap(key).set('info', { question, choices, owner: owner(key), anonymous })
}

export function castVote (doc, key, index, who = user) {
  const map = doc.getMap(key); const info = map.get('info')
  if (map.has('closed') || !Number.isInteger(index) || !info?.choices?.[index]) return
  const vote = info.anonymous ? { index } : { index, name: who.name }
  doc.transact(() => map.set(voter(key, who.id), vote), 'vote')
}

export function closePoll (doc, key) {
  const map = doc.getMap(key)
  if (!map.has('closed') && map.get('info')?.owner === owner(key)) {
    const r = results(map)
    if (r) map.set('closed', Object.fromEntries(r.ballots))
  }
}

function results (map) {
  const info = map.get('info')
  if (!info || !validText(info.question, 240) || !Array.isArray(info.choices) ||
      info.choices.length < 2 || info.choices.length > 6 || !info.choices.every((s) => validText(s, 100)) ||
      typeof info.anonymous !== 'boolean' || typeof info.owner !== 'string' || !/^[0-9a-f]{64}$/.test(info.owner)) return
  const rows = info.choices.map((label) => ({ label, names: [], votes: 0 }))
  const closed = map.has('closed'); const snapshot = map.get('closed')
  if (closed && (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot))) return
  const ballots = new Map()
  for (const [id, vote] of closed ? Object.entries(snapshot) : map) {
    if (typeof id !== 'string' || !/^[0-9a-f]{64}$/.test(id) || !Number.isInteger(vote?.index)) continue
    const row = rows[vote.index]
    if (!row) continue
    row.votes++
    const name = validText(vote.name, 40) ? vote.name : ''
    if (!info.anonymous) row.names.push(name || t('Không tên'))
    ballots.set(id, info.anonymous ? { index: vote.index } : { index: vote.index, name })
  }
  for (const row of rows) row.names.sort()
  return { ...info, rows, total: ballots.size, closed, ballots }
}

export function pollLines (doc, key) {
  if (!doc || !isPoll(key)) return
  const r = results(doc.getMap(key))
  if (r) return [r.question, ...r.rows.map((row) => [row.label, count(row.votes), ...row.names].join(' — '))]
}

export function pollView (editor, node) {
  const key = node.attrs.kind
  if (!isPoll(key)) return
  const doc = docOf(editor); if (!doc) return
  const map = doc.getMap(key); const me = voter(key); const creator = owner(key)
  const dom = document.createElement('div'); dom.contentEditable = 'false'; dom.className = 'poll c-chanh'
  dom.dataset.type = 'callout'; dom.dataset.label = t('Bình chọn')
  const draw = () => {
    const r = results(map)
    if (!r) { dom.textContent = node.textContent; return }
    if (!$('.poll-rows', dom)) {
      dom.innerHTML = '<strong></strong><div class="poll-rows"></div><div class="poll-footer"><span aria-live="polite"></span></div>'
    }
    $('strong', dom).textContent = r.question
    const rows = $('.poll-rows', dom)
    while (rows.childElementCount > r.rows.length) rows.lastChild.remove()
    r.rows.forEach((row, i) => {
      let b = rows.children[i]
      if (!b) {
        b = document.createElement('button'); b.type = 'button'; b.className = 'poll-choice'
        b.innerHTML = '<span></span><b></b><i></i><small></small>'
        b.onclick = () => castVote(doc, key, i)
        rows.append(b)
      }
      b.disabled = r.closed; b.setAttribute('aria-pressed', String(r.ballots.get(me)?.index === i))
      $('span', b).textContent = row.label; $('b', b).textContent = count(row.votes)
      $('i', b).style.width = (100 * row.votes / (r.total || 1)) + '%'
      $('small', b).textContent = row.names.join(', ')
    })
    $('.poll-footer span', dom).textContent = [count(r.total), r.anonymous && t('Ẩn danh'), r.closed && t('Đã đóng bình chọn')].filter(Boolean).join(' — ')
    if (r.closed || creator !== r.owner) $('.poll-footer button', dom)?.remove()
    else if (!$('.poll-footer button', dom)) {
      const close = document.createElement('button'); close.className = 'link'; close.textContent = t('Đóng bình chọn')
      close.onclick = () => closePoll(doc, key)
      $('.poll-footer', dom).append(close)
    }
  }
  map.observe(draw); draw()
  return { dom, stopEvent: (e) => !!e.target.closest('button'), ignoreMutation: () => true, destroy: () => map.unobserve(draw) }
}

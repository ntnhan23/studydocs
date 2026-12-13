import { net } from './net.js'
import { $, user, esc, askName, notice } from './util.js'
import { t, prefs } from './prefs.js'

export function roomChat () {
  const box = $('#chat')
  box.innerHTML = `<h2>${t('Trò chuyện')}</h2>
    <div id="chat-log" role="log" tabindex="0"></div>
    <form><input maxlength="400" required autocomplete="off" aria-label="${t('Tin nhắn')}" placeholder="${t('Tin nhắn')}">
    <button class="btn primary">${t('Gửi')}</button></form>
    <small role="status"></small>`
  const input = $('input', box); const log = $('#chat-log')
  const form = $('form', box); const status = $('small', box)
  let last = null; let failed = false
  const waiting = new Map()
  function forget (id) {
    clearTimeout(waiting.get(id))
    waiting.delete(id)
  }
  const clear = () => { for (const id of waiting.keys()) forget(id) }
  const draw = async s => {
    const joined = s.alive && (s.role === 'host' || s.connected)
    const active = joined && typeof s.chat === 'string'
    form.hidden = log.hidden = !active
    status.textContent = !joined ? t('Vào phòng để trò chuyện.') : !active ? t('Máy chủ hoặc máy chuyển tiếp chưa hỗ trợ trò chuyện.') : s.chatError ? t('Lỗi lưu hoặc đọc lịch sử trò chuyện.') : failed ? t('Không đọc được tin nhắn') : ''
    if (!active) { clear(); log.replaceChildren(); last = null; input.value = ''; return }
    if (last === s.chat) return
    const atEnd = !last || log.scrollHeight - log.scrollTop - log.clientHeight < 32
    last = s.chat
    try {
      const messages = await net.chatList()
      if (!box.isConnected || last !== s.chat) return
      failed = false
      for (const m of messages) if (waiting.has(m.id)) forget(m.id)
      log.innerHTML = messages.map(m => {
        const time = new Date(m.at).toLocaleTimeString(prefs.lang, { hour: '2-digit', minute: '2-digit' })
        return `<p><b>${esc(m.name)}</b> <time>${time}</time><br>${esc(m.text)}</p>`
      }).join('')
      if (atEnd) log.scrollTop = log.scrollHeight
      if (!s.chatError) status.textContent = ''
    } catch (e) {
      console.error(e); failed = true; last = null; status.textContent = t('Không đọc được tin nhắn')
    }
  }
  // Gửi lại cùng mã nếu chưa nhận được bản do chủ phòng phát xuống.
  async function send (id, name, text, tries) {
    try {
      if (!tries) throw new Error(t('Chưa nhận được xác nhận từ chủ phòng.'))
      waiting.set(id, setTimeout(() => send(id, name, text, tries - 1), 6000))
      await net.chatSend(id, name, text)
    } catch (e) {
      forget(id)
      if (!box.isConnected) return
      if (!input.value) input.value = text
      await notice(t('Không gửi được tin nhắn'), t(e.message))
    }
  }
  form.onsubmit = async e => {
    e.preventDefault()
    const text = input.value.trim()
    if (!text || (!user.name && !await askName())) return
    const id = Array.from(crypto.getRandomValues(new Uint8Array(8)), b => b.toString(16).padStart(2, '0')).join('')
    input.value = ''; input.focus()
    send(id, user.name, text, 3)
  }
  draw(net.status)
  const focus = () => { box.scrollIntoView({ block: 'nearest' }); if (!form.hidden) input.focus() }
  if (location.hash === '#/room/chat') {
    $('a[href="#/room/chat"]').onclick = focus
    requestAnimationFrame(focus)
  }
  const off = net.onStatus(draw)
  return () => { clear(); off() }
}

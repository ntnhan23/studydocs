import { FEATURES } from './features.js'
import { net } from './net.js'
import { prefs, t } from './prefs.js'
import { notice } from './util.js'

// Đồng hồ sống qua các lần chuyển trang. Chỉ đặt lịch vẽ lại ở ranh giới giây.
let timer = null
let role = 'none'
const available = () => FEATURES.pomodoro && (role === 'none' || FEATURES.roomPomodoro)
let tick, hide, audio
const minutes = [25, 5]
const live = document.createElement('div')
live.id = 'pomo-live'
live.setAttribute('aria-live', 'polite')
live.setAttribute('role', 'status')
document.body.append(live)

function audioError () {
  prefs.setChime(false)
  const box = document.querySelector('#pomo-chime')
  if (box) box.checked = false
  notice(t('Không phát được âm báo.'))
}

// Trình duyệt cần một thao tác của người dùng trước khi cho phát tiếng.
function enableAudio () {
  if (!available() || !prefs.chime || audio?.state === 'running' || (!timer && role === 'none' && !document.querySelector('#pomodoro'))) return
  try {
    audio ??= new AudioContext()
    audio.resume().catch(audioError)
  } catch { audioError() }
}
document.addEventListener('click', enableAudio)
document.addEventListener('keydown', enableAudio)

function ring () {
  if (!prefs.chime || !audio) return
  try {
    const tone = audio.createOscillator()
    const gain = audio.createGain()
    const now = audio.currentTime
    tone.frequency.value = 660
    gain.gain.setValueAtTime(0, now)
    gain.gain.linearRampToValueAtTime(0.07, now + 0.02)
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.3)
    tone.connect(gain).connect(audio.destination)
    tone.start(now)
    tone.stop(now + 0.31)
  } catch { audioError() }
}

const left = () => !timer ? 0 : timer.paused ? timer.ms : Math.max(0, timer.start + timer.ms - Date.now())
const endText = () => timer.rest ? t('Hết giờ nghỉ') : t('Hết giờ học')
const pad = n => String(n).padStart(2, '0')

function draw () {
  const root = document.querySelector('#pomodoro')
  if (!root) return
  root.hidden = !available()
  if (root.hidden) return
  const get = selector => root.querySelector(selector)
  const seconds = Math.ceil(left() / 1000)
  const guest = role === 'client'
  get('[role=timer]').textContent = pad(Math.floor(seconds / 60)) + ':' + pad(seconds % 60)
  get('#pomo-state').textContent = !timer ? (guest ? t('Chỉ chủ phòng được chỉnh đồng hồ.') : '')
    : !seconds ? endText()
      : timer.paused ? (timer.rest ? t('Tạm dừng nghỉ') : t('Tạm dừng học'))
        : timer.rest ? t('Đang nghỉ') : t('Đang học')
  get('h2').textContent = role === 'none' ? t('Pomodoro riêng') : t('Pomodoro cả phòng')
  get('#pomo-start').hidden = guest || seconds > 0
  get('#pomo-controls').hidden = guest || !seconds
  get('#pomo-toggle').textContent = timer?.paused ? t('Tiếp tục') : t('Tạm dừng')
}

function refresh () {
  clearTimeout(tick)
  const ms = left()
  draw()
  if (ms && !timer.paused) {
    tick = setTimeout(() => {
      if (!left()) {
        live.className = 'room-change'
        live.textContent = endText()
        ring()
        hide = setTimeout(clearMessage, 6000)
      }
      refresh()
    }, (ms - 1) % 1000 + 1)
  }
}

function clearMessage () {
  clearTimeout(hide)
  live.textContent = live.className = ''
}

function change (next) {
  timer = next
  clearMessage()
  refresh()
}

net.onStatus(s => {
  if (role === s.role && (role === 'none' || timer?.rev === s.pomo?.rev)) return
  role = s.role
  const p = available() && s.pomo
  change(p ? { ...p, start: p.start + (s.pomoNow == null ? 0 : Date.now() - s.pomoNow) } : null)
})

export function mountPomodoro (root) {
  const field = (i, label, start) => `<div><label>${label}<input type="number" min="1" max="180" required value="${minutes[i]}"></label>
    <button class="btn primary" data-phase="${i}">${start}</button></div>`
  root.innerHTML = `<div class="row"><h2></h2><span role="timer"></span><strong id="pomo-state"></strong>
    <label><input type="checkbox" id="pomo-chime" ${prefs.chime ? 'checked' : ''}>${t('Âm báo')}</label></div>
    <div class="row" id="pomo-start">${field(0, t('Học (phút)'), t('Bắt đầu học'))}${field(1, t('Nghỉ (phút)'), t('Bắt đầu nghỉ'))}</div>
    <div class="row" id="pomo-controls"><button class="btn primary" id="pomo-toggle"></button><button class="btn" id="pomo-stop">${t('Dừng')}</button></div>`
  root.querySelector('#pomo-chime').onchange = e => {
    prefs.setChime(e.target.checked)
    enableAudio()
  }
  root.onclick = async e => {
    const btn = e.target.closest('button')
    if (!available() || !btn || role === 'client') return
    const phase = btn.dataset.phase
    const action = phase != null ? 'start' : btn.id === 'pomo-stop' ? 'stop' : timer?.paused ? 'resume' : 'pause'
    if (phase != null) {
      const input = btn.parentElement.querySelector('input')
      if (!input.reportValidity()) return
      minutes[phase] = input.valueAsNumber
    }
    const rest = phase === '1'
    if (role === 'host') {
      try { await net.pomo({ action, rest, minutes: minutes[phase] }) } catch (err) { notice(t('Không thể chỉnh đồng hồ.'), t(err.message)) }
    } else if (action === 'stop') change(null)
    else if (action === 'start') change({ start: Date.now(), ms: minutes[phase] * 60000, rest, paused: false })
    else if (left()) change({ ...timer, paused: action === 'pause', ms: left(), start: Date.now() })
  }
  draw()
}

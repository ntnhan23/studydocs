// Lớp tạm, độc lập với hình và lịch sử của Excalidraw. Mỗi nét có mã riêng
// (phần dư là màu), các nét cùng phiên dùng chung thời điểm nhấc bút.
const colors = ['#ff182e', '#ff7400', '#00c958', '#1675ff', '#963cff', '#ff2497']
const hold = 1200; const fade = 500; const batch = 16
const coord = n => Number.isInteger(n) && Math.abs(n) <= 1e7
const count = n => Number.isSafeInteger(n) && n >= 0
const session = id => ({ id, points: [], end: 0, n: 0 })
function append (s, p) {
  // Thưa dần phần cũ của phiên rất dài, giữ đầu và cuối mỗi nét.
  if (s.points.length >= 4096) {
    const a = s.points
    s.points = a.filter((p, i) => i % 2 || p.k !== a[i - 1]?.k || p.k !== a[i + 1]?.k)
    if (s.points.length >= 4096) s.points.splice(0, 1024)
  }
  s.points.push(p)
}

function trail (ctx, points, now, alpha, z) {
  const paths = new Map()
  let prev; let tip
  for (const p of points) {
    let path = paths.get(p.k % colors.length)
    if (!path) {
      path = new Path2D()
      paths.set(p.k % colors.length, path)
    }
    if (p.at > now) {
      if (prev?.k === p.k) {
        const f = (now - prev.at) / (p.at - prev.at)
        tip = { x: prev.x + (p.x - prev.x) * f, y: prev.y + (p.y - prev.y) * f }
        path.lineTo(tip.x, tip.y)
      } else tip = prev || p
      break
    }
    if (prev?.k !== p.k) path.moveTo(p.x, p.y)
    path.lineTo(p.x, p.y)
    prev = p
  }
  ctx.lineCap = ctx.lineJoin = 'round'
  for (const [k, path] of paths) {
    const color = colors[k]
    for (const [width, opacity] of [[16, 0.07], [10, 0.16], [6, 0.4], [4, 1], [1.5, 0.88]]) {
      ctx.globalAlpha = alpha * opacity
      ctx.lineWidth = width / z
      ctx.strokeStyle = width < 2 ? '#fff' : color
      ctx.stroke(path)
    }
  }
  ctx.globalAlpha = 1
  return tip
}

function dot (ctx, x, y, color, person) {
  const glow = ctx.createRadialGradient(x, y, 0, x, y, 18)
  for (const [r, c] of [[0, '#fff'], [0.12, '#fff'], [0.25, color], [0.38, color + '99'], [1, color + '00']]) glow.addColorStop(r, c)
  ctx.fillStyle = glow
  ctx.fillRect(x - 18, y - 18, 36, 36)
  if (!person.name) return
  ctx.font = '600 13px system-ui'
  const w = Math.min(160, ctx.measureText(person.name).width) + 24
  ctx.fillStyle = '#191929'
  ctx.beginPath(); ctx.roundRect(x + 10, y + 10, w, 24, 6); ctx.fill()
  ctx.fillStyle = person.color; ctx.fillRect(x + 15, y + 15, 4, 14)
  ctx.fillStyle = '#fff'; ctx.fillText(person.name, x + 23, y + 27, 160)
}

export function laserLayer (host, send) {
  const canvas = document.createElement('canvas')
  canvas.className = 'board-laser'
  const ctx = canvas.getContext('2d')
  const abort = new AbortController()
  const peers = new Map()
  const me = { s: session(0) }
  let api; let drag; let stroke = 0; let cursor; let view
  let wake = 0; let frame = 0; let timer = 0; let heartbeat = 0; let last = 0; let serial = 0
  const request = () => { if (!frame) frame = requestAnimationFrame(paint) }
  const point = ({ clientX, clientY }) => {
    const s = api.getAppState()
    return { x: (clientX - s.offsetLeft) / s.zoom.value - s.scrollX, y: (clientY - s.offsetTop) / s.zoom.value - s.scrollY }
  }
  const paint = () => {
    frame = 0; clearTimeout(wake)
    let delay = Infinity
    const now = performance.now()
    const { width, height, zoom, scrollX, scrollY } = api.getAppState()
    const z = zoom.value; const scale = Math.min(2, devicePixelRatio)
    const w = Math.round(width * scale); const h = Math.round(height * scale)
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h }
    ctx.setTransform(scale, 0, 0, scale, 0, 0)
    ctx.clearRect(0, 0, width, height)
    ctx.translate(scrollX * z, scrollY * z)
    for (const person of [...peers.values(), me]) {
      let pos = person.pos
      for (const s of [person.old, person.s]) {
        if (!s?.points.length) continue
        const age = now - s.end
        if (age >= hold + fade) {
          s.points = []
          if (person === me && s === me.s) schedule()
          continue
        }
        const alpha = 1 - Math.max(0, (age - hold) / fade) ** 2
        ctx.save(); ctx.scale(z, z)
        const tip = trail(ctx, s.points, now, alpha, z)
        ctx.restore()
        if (tip && pos && s === person.s) pos = tip
        if (tip || age >= hold) request()
        else delay = Math.min(delay, hold - age)
      }
      if (pos) {
        if (person.from && now < person.until) {
          const f = (person.until - now) / 90
          pos = { x: pos.x + (person.from.x - pos.x) * f, y: pos.y + (person.from.y - pos.y) * f }
          request()
        }
        dot(ctx, pos.x * z, pos.y * z, person === me ? layer.color : person.beam, person)
      }
    }
    if (delay < Infinity) wake = setTimeout(request, delay)
  }

  // Gửi chồng một phần: lô sau bù được điểm bị rơi. Số thứ tự chống vẽ
  // lặp khi awareness gửi lại cùng trạng thái. Dùng tuổi nét để lệch đồng hồ không ảnh hưởng.
  const flush = () => {
    timer = 0; last = performance.now()
    const { s, pos } = me
    const p = s.points.slice(-batch).flatMap(v => [v.k, Math.round(v.x), Math.round(v.y)])
    send({ q: ++serial, i: s.id, n: s.n, p, c: colors.indexOf(layer.color),
      xy: pos && [Math.round(pos.x), Math.round(pos.y)], age: drag ? -1 : Math.min(hold + fade, Math.round(last - s.end)) })
    if (drag || p.length) heartbeat = setTimeout(flush, 400)
  }
  const schedule = () => {
    clearTimeout(heartbeat)
    if (!timer) timer = setTimeout(flush, Math.max(0, last + 100 - performance.now()))
    request()
  }
  const reset = () => {
    if (drag && drag.target.hasPointerCapture(drag.id)) drag.target.releasePointerCapture(drag.id)
    drag = cursor = me.pos = me.old = null
    me.s = session(me.s.id + 1)
    clearTimeout(heartbeat); clearTimeout(timer); timer = 0
    send(null); request()
  }
  const move = e => {
    if (!layer.active || !e.target.matches('canvas') || !e.isPrimary || (drag && drag.id !== e.pointerId)) return
    e.stopPropagation()
    cursor = e
    me.pos = point(e)
    if (drag) {
      const s = me.s; const prev = s.points.at(-1)
      if (!prev || prev.k !== stroke || prev.x !== me.pos.x || prev.y !== me.pos.y) {
        append(s, { ...me.pos, k: stroke }); s.n++
      }
    }
    schedule()
  }
  const start = e => {
    if (!layer.active || !e.target.matches('canvas')) return
    // Chặn trước khi Excalidraw khởi tạo vệt gốc.
    e.stopPropagation(); e.preventDefault()
    if (drag || !e.isPrimary || e.button !== 0) return
    host.querySelector('.excalidraw').focus({ preventScroll: true })
    e.target.setPointerCapture(e.pointerId)
    drag = { target: e.target, id: e.pointerId }
    if (performance.now() - me.s.end >= hold) {
      me.old = me.s; me.s = session(me.s.id + 1)
    }
    me.s.end = Infinity
    stroke += colors.length - stroke % colors.length + colors.indexOf(layer.color)
    move(e)
  }
  const leave = () => {
    if (!drag && cursor) { cursor = me.pos = null; schedule() }
  }
  const finish = e => {
    if (!drag || drag.id !== e.pointerId) return
    if (e.type === 'pointerup') move(e)
    drag = null; me.s.end = performance.now()
    if (e.pointerType === 'touch' || e.type !== 'pointerup') leave()
    schedule()
  }
  const layer = {
    active: false, colors, color: colors[0],
    mount (board) {
      api = board; host.append(canvas)
      const listen = (node, name, fn) => node.addEventListener(name, fn, { capture: true, signal: abort.signal })
      listen(host, 'pointerdown', start)
      listen(host, 'pointermove', move)
      listen(host, 'pointerout', e => { if (e.target.matches('canvas')) leave() })
      for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) listen(host, name, finish)
      listen(window, 'blur', () => {
        if (drag) finish({ pointerId: drag.id, type: 'pointercancel' })
        leave()
      })
      listen(window, 'keydown', e => {
        if (layer.active && e.key === 'Escape') {
          e.preventDefault(); e.stopPropagation()
          api.setActiveTool({ type: api.getAppState().viewModeEnabled ? 'hand' : 'selection' })
        }
      })
    },
    update (s) {
      const active = s.activeTool.type === 'laser'
      if (layer.active !== active) {
        layer.active = active; host.classList.toggle('laser-active', active)
        reset()
      }
      const next = [s.scrollX, s.scrollY, s.zoom.value, s.width, s.height, s.offsetLeft, s.offsetTop].join('/')
      if (view === next) return
      view = next
      if (cursor) { me.pos = point(cursor); schedule() }
      else if (peers.size || me.s.points.length) request()
    },
    receive (cid, packet, name, color) {
      const { q, i, n, p, c, xy, age } = packet
      if (![q, i, n, c].every(count) || c >= colors.length || !Number.isInteger(age) || age < -1 || age > hold + fade ||
          (xy != null && (!Array.isArray(xy) || xy.length !== 2 || !xy.every(coord))) ||
          !Array.isArray(p) || p.length > batch * 3 || p.length % 3 || n < p.length / 3 ||
          !p.every((v, j) => j % 3 ? coord(v) : count(v))) return false
      let person = peers.get(cid)
      if (person?.q === q) return true
      if (!person) { person = { s: session(i) }; peers.set(cid, person) }
      if (person.s.id !== i) { person.old = person.s; person.s = session(i) }
      const now = performance.now(); const s = person.s
      const added = Math.min(n - s.n, p.length / 3)
      for (let j = added; j > 0; j--) {
        const k = p.length - j * 3
        append(s, { k: p[k], x: p[k + 1], y: p[k + 2], at: now + 90 * (1 - (j - 1) / added) })
      }
      s.n = n
      // Mất liên lạc lúc giữ bút thì vệt vẫn tự biến mất.
      s.end = age < 0 ? now : Math.min(added || person.down ? Infinity : s.end, now - age)
      person.down = age < 0
      person.from = added ? null : person.pos
      Object.assign(person, { q, name, color, beam: colors[c], until: now + 90, pos: xy && { x: xy[0], y: xy[1] } })
      request()
      return true
    },
    retain (ids) {
      for (const cid of peers.keys()) if (!ids.has(cid)) { peers.delete(cid); request() }
    },
    stop () {
      abort.abort(); clearTimeout(heartbeat); clearTimeout(timer); clearTimeout(wake); cancelAnimationFrame(frame)
      canvas.remove(); host.classList.remove('laser-active')
    }
  }
  return layer
}

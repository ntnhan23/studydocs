// Lớp tạm trên canvas, mọi khoảng bắt điểm đều tính bằng px màn hình.
const sides = [[0, -1], [1, 0], [0, 1], [-1, 0]]
const radius = 12

function shape (el, p, z) {
  const w = el.width / 2; const h = el.height / 2
  const x = el.x + w; const y = el.y + h
  const c = Math.cos(el.angle); const s = Math.sin(el.angle)
  const dots = sides.map(([u, v], side) => ({
    el, side, x: x + u * w * c - v * h * s, y: y + u * w * s + v * h * c
  }))
  // Đưa con trỏ về hệ trục của hình, kể cả khi bên trong không tô màu.
  if (!p) return { el, dots, inside: false }
  const dx = p.x - x; const dy = p.y - y
  const u = Math.abs(dx * c + dy * s) / (w + 3 / z)
  const v = Math.abs(dy * c - dx * s) / (h + 3 / z)
  const inside = el.type === 'ellipse' ? u * u + v * v <= 1 : el.type === 'diamond' ? u + v <= 1 : Math.max(u, v) <= 1
  return { el, dots, inside }
}

export function arrowDots (host, board, locked) {
  const { api } = board
  const layer = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  layer.classList.add('board-dots')
  layer.setAttribute('aria-hidden', 'true')
  host.append(layer)
  const abort = new AbortController()
  const listen = (target, name, fn) => target.addEventListener(name, fn, { capture: true, signal: abort.signal })
  let pointer = null; let drag = null; let last = ''
  const paint = (html, hot) => {
    host.classList.toggle('board-connect', !!hot)
    if (html !== last) { layer.innerHTML = html; last = html }
  }
  const update = () => {
    const s = api.getAppState()
    if (!['selection', 'arrow', 'line'].includes(s.activeTool.type) || locked() || s.viewModeEnabled ||
        s.newElement || s.multiElement || s.editingTextElement || s.editingLinearElement || s.selectedElementsAreBeingDragged || s.isResizing || s.isRotating) {
      drag = null
      return paint('')
    }
    const z = s.zoom.value
    const p = pointer && { x: (pointer.clientX - s.offsetLeft) / z - s.scrollX, y: (pointer.clientY - s.offsetTop) / z - s.scrollY }
    const screenX = x => (x + s.scrollX) * z
    const screenY = y => (y + s.scrollY) * z
    const distance = d => Math.hypot(d.x - p.x, d.y - p.y) * z
    let from; let over; let near; let best = radius
    const shapes = []
    for (const el of api.getSceneElements()) {
      if (!p && !s.selectedElementIds[el.id]) continue
      if (!['rectangle', 'ellipse', 'diamond', 'text'].includes(el.type) || el.containerId || el.locked ||
          !(el.width > 0 && el.height > 0) || ![el.x, el.y, el.width, el.height, el.angle].every(Number.isFinite)) continue
      if (!drag && !s.selectedElementIds[el.id]) {
        const extent = (el.width + el.height) / 2 + radius / z
        if (Math.abs(p.x - el.x - el.width / 2) > extent || Math.abs(p.y - el.y - el.height / 2) > extent) continue
      }
      const item = shape(el, p, z)
      shapes.push(item)
      if (drag?.source === el.id) { from = item.dots[drag.side]; continue }
      if (item.inside) over = item
      if (p) for (const d of item.dots) {
        const gap = distance(d)
        if (gap <= best) { near = d; best = gap }
      }
    }
    if (drag && !from) drag = null
    if (drag && !near && over) near = over.dots.reduce((a, b) => distance(a) < distance(b) ? a : b)
    const to = near || p
    let html = ''
    if (from) {
      const angle = Math.atan2(to.y - from.y, to.x - from.x) * 180 / Math.PI
      html = `<path d="M${screenX(from.x)} ${screenY(from.y)} L${screenX(to.x)} ${screenY(to.y)}"/>
        <path transform="translate(${screenX(to.x)} ${screenY(to.y)}) rotate(${angle})" d="M-10 -5 L0 0 -10 5"/>`
    }
    for (const { el, dots } of shapes) {
      if (!drag && !s.selectedElementIds[el.id] && el !== (near?.el || over?.el)) continue
      for (const d of dots) {
        const hot = d === near || d === from
        html += `<circle class="${hot ? 'hot' : ''}" cx="${screenX(d.x)}" cy="${screenY(d.y)}" r="${hot ? 6 : 4}"/>`
      }
    }
    paint(html, near || drag)
    return { from, to }
  }
  const clear = () => { pointer = drag = null; update() }
  listen(host, 'pointermove', e => {
    if (drag && drag.id !== e.pointerId) return
    if (drag) e.stopPropagation()
    pointer = e.target.matches('canvas') && (drag || !e.buttons) ? e : null
    update()
  })
  listen(host, 'pointerleave', () => { if (!drag) clear() })
  listen(host, 'pointerdown', e => {
    if (drag || !e.isPrimary || e.button !== 0 || !e.target.matches('canvas')) return
    pointer = e
    const dot = update()?.to
    if (!dot?.el) return
    // Ưu tiên tay nắm của đường đang chọn để vẫn kéo lại được đầu mũi tên.
    const s = api.getAppState()
    if (s.selectedLinearElement?.hoverPointIndex >= 0 ||
        (e.pointerType !== 'mouse' && dot.el.boundElements?.some(ref => ref.id === s.selectedLinearElement?.elementId))) return
    e.preventDefault(); e.stopPropagation()
    host.querySelector('.excalidraw').focus({ preventScroll: true })
    e.target.setPointerCapture(e.pointerId)
    drag = { id: e.pointerId, source: dot.el.id, side: dot.side, x: e.clientX, y: e.clientY }
    update()
  })
  listen(host, 'pointerup', e => {
    if (drag?.id !== e.pointerId) return
    e.stopPropagation()
    const moved = Math.hypot(e.clientX - drag.x, e.clientY - drag.y) >= 4
    pointer = e
    const pair = update()
    const source = drag.source
    drag = null
    if (moved && pair?.from && Math.hypot(pair.to.x - pair.from.x, pair.to.y - pair.from.y) > 0.01) board.connect(pair.from, pair.to)
    // Bấm vào chấm mà không kéo thì chọn hình, như bấm vào cạnh hình.
    else if (!moved) api.updateScene({ appState: { selectedElementIds: { [source]: true }, selectedGroupIds: {} } })
    clear()
  })
  for (const name of ['pointercancel', 'lostpointercapture']) listen(host, name, e => { if (drag?.id === e.pointerId) clear() })
  listen(window, 'blur', clear)
  listen(window, 'keydown', e => {
    if (drag && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); clear() }
  })
  update()
  return { update, stop () { abort.abort(); layer.remove(); host.classList.remove('board-connect') } }
}

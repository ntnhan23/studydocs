// Giao của đoạn nét P + tD với vệt quét đầu tẩy AB: hai đĩa và hình chữ nhật nối chúng.
// Tính theo đoạn, kể cả khi cả hai con trỏ đi nhanh và không có mẫu nào ở chỗ cắt.
function crossings (spans, [x, y], [u, v], a, b, r) {
  if (Math.max(x, u) < Math.min(a.x, b.x) - r || Math.min(x, u) > Math.max(a.x, b.x) + r ||
      Math.max(y, v) < Math.min(a.y, b.y) - r || Math.min(y, v) > Math.max(a.y, b.y) + r) return
  const dx = u - x; const dy = v - y; const dd = dx * dx + dy * dy
  const add = (lo, hi) => { if (lo < hi && hi > 0 && lo < 1) spans.push([Math.max(0, lo), Math.min(1, hi)]) }
  for (const p of [a, b]) {
    const px = p.x - x; const py = p.y - y
    if (!dd) {
      if (px * px + py * py <= r * r) add(0, 1)
      continue
    }
    const h = dd * r * r - (px * dy - py * dx) ** 2
    if (h > 0) {
      const mid = (px * dx + py * dy) / dd; const half = Math.sqrt(h) / dd
      add(mid - half, mid + half)
    }
  }
  const ax = b.x - a.x; const ay = b.y - a.y; const len = Math.hypot(ax, ay)
  if (!len) return
  let lo = 0; let hi = 1
  const clip = (p, d, min, max) => {
    if (d === 0) return min <= p && p <= max
    const t = (min - p) / d; const s = (max - p) / d
    lo = Math.max(lo, Math.min(t, s)); hi = Math.min(hi, Math.max(t, s))
    return lo < hi
  }
  if (clip((x - a.x) * ax + (y - a.y) * ay, dx * ax + dy * ay, 0, len * len) &&
      clip((x - a.x) * ay - (y - a.y) * ax, dx * ay - dy * ax, -r * len, r * len)) add(lo, hi)
}

function bounds (points) {
  let left = Infinity; let right = -Infinity; let top = Infinity; let bottom = -Infinity
  for (const [x, y] of points) {
    left = Math.min(left, x); right = Math.max(right, x)
    top = Math.min(top, y); bottom = Math.max(bottom, y)
  }
  return { left, right, top, bottom }
}

// Đưa nét đã xoay về toạ độ giấy trước khi chia, vì mỗi mảnh có tâm xoay khác nhau.
function split (el, path, radius) {
  if (!el.points.length) return null
  const box = bounds(el.points)
  const cx = (box.left + box.right) / 2; const cy = (box.top + box.bottom) / 2
  const cos = Math.cos(el.angle); const sin = Math.sin(el.angle)
  const halfWidth = Math.abs(cos) * (box.right - cx) + Math.abs(sin) * (box.bottom - cy)
  const halfHeight = Math.abs(sin) * (box.right - cx) + Math.abs(cos) * (box.bottom - cy)
  box.left = el.x + cx - halfWidth; box.right = el.x + cx + halfWidth
  box.top = el.y + cy - halfHeight; box.bottom = el.y + cy + halfHeight
  if (![box.left, box.right, box.top, box.bottom].every(Number.isFinite)) return null
  const edges = []
  for (let i = path.length > 1 ? 1 : 0; i < path.length; i++) {
    const a = path[i - 1] || path[i]; const b = path[i]
    if (Math.max(a.x, b.x) >= box.left - radius && Math.min(a.x, b.x) <= box.right + radius &&
        Math.max(a.y, b.y) >= box.top - radius && Math.min(a.y, b.y) <= box.bottom + radius) edges.push([a, b])
  }
  if (!edges.length) return null
  const points = el.points.map(([x, y]) => [el.x + cx + (x - cx) * cos - (y - cy) * sin, el.y + cy + (y - cy) * cos + (x - cx) * sin])
  const pieces = []; let part = []; let touched = false
  const finish = () => {
    if (part.length > 1) {
      const [x, y] = part[0]; const { left, right, top, bottom } = bounds(part)
      if (right - left >= 0.1 || bottom - top >= 0.1) {
        const local = part.map(([u, v]) => [u - x, v - y])
        pieces.push({
          ...el, id: crypto.randomUUID(), index: null, version: 1, versionNonce: Math.floor(Math.random() * 2 ** 31),
          angle: 0, x, y, width: right - left, height: bottom - top, lastCommittedPoint: local.at(-1),
          points: local, pressures: el.simulatePressure ? [] : part.map(p => p[2])
        })
      }
    }
    part = []
  }
  for (let i = 0; i < Math.max(1, points.length - 1); i++) {
    const p = points[i]; const q = points[i + 1] || p; const spans = []
    for (const [a, b] of edges) crossings(spans, p, q, a, b, radius)
    const at = t => [
      p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1]),
      (1 - t) * (el.pressures[i] ?? 0.5) + t * (el.pressures[i + 1] ?? 0.5)
    ]
    let start = 0
    for (const [from, to] of spans.sort((a, b) => a[0] - b[0])) {
      touched = true
      if (from > start) {
        if (!part.length) part.push(at(start))
        part.push(at(from))
      }
      finish()
      start = Math.max(start, to)
    }
    if (start < 1) {
      if (!part.length) part.push(at(start))
      part.push(at(1))
    }
  }
  if (!touched) return null
  finish()
  return pieces
}

export function cutStrokes (elements, path, diameter, deleted) {
  const result = []; let changed = false
  for (const el of elements) {
    const pieces = el.type === 'freedraw' && !el.isDeleted && !el.locked && split(el, path, diameter / 2)
    if (!pieces) result.push(el)
    else {
      changed = true
      result.push(deleted(el))
      for (const piece of pieces) result.push(piece)
    }
  }
  return changed ? result : null
}

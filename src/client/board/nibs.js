// Các điểm nối với Excalidraw trong build.mjs. Mỗi bảng có callback onChange riêng.
export const trays = new WeakMap()

// Chỉ chạy khi tạo nét tại chỗ, trước khi Excalidraw ghi lịch sử.
export function studyInsertStroke (scene, el, onChange) {
  const pen = trays.get(onChange)?.()
  if (pen) {
    el.customData = { pen }
    el.simulatePressure = pen === 'fountain'
    el.pressures = el.simulatePressure ? [] : [0]
    // Dạ quang nằm dưới nét và chữ nhưng trên ảnh (ảnh dán, trang PDF), để tô lên ảnh vẫn thấy
    if (pen === 'highlighter') { const all = scene.getElementsIncludingDeleted(); let i = 0; all.forEach((e, k) => { if (e.type === 'image' && !e.isDeleted) i = k + 1 }); return scene.insertElementAtIndex(el, i) }
  }
  scene.insertElement(el)
}

// Giữ nguyên đường bao mặc định cho nét cũ. Dùng cùng đường bao cho canvas, SVG và PNG.
export function studyOutline (stroke, el, points, options) {
  const pen = el.customData?.pen
  if (!['ballpoint', 'fountain', 'pencil', 'felt', 'highlighter'].includes(pen)) return stroke(points, options)
  const size = el.strokeWidth
  options.size = size
  options.last = true
  if (pen === 'fountain') {
    options.size = size * 0.9
    options.thinning = 0.55
    if (points.length > 2) {
      options.start = { taper: size * 3 }
      options.end = { taper: size * 5 }
    }
  } else {
    options.thinning = 0
    if (pen === 'highlighter') options.start = options.end = { cap: false }
  }
  const outline = stroke(points, options)
  if (pen === 'pencil') {
    // Làm nhám nhẹ hai mép, không thêm điểm hay đổi đường tâm. Cùng seed cho mọi máy.
    let seed = el.seed
    const jitter = () => ((seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296 - 0.5) * 0.6
    for (const p of outline) { p[0] += jitter(); p[1] += jitter() }
  }
  return outline
}

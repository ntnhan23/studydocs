import { prefs, t } from '../prefs.js'
import { icon } from '../icons.js'
import { cutStrokes } from './cut.js'

const defaults = {
  ballpoint: ['#2a2470', 2, 100], fountain: ['#000000', 3.5, 100], pencil: ['#45494f', 1.5, 70],
  felt: ['#c8102e', 6, 100], highlighter: ['#ffd84d', 20, 38]
}
export const isPen = key => typeof key === 'string' && Object.hasOwn(defaults, key)
const colors = [...Object.values(defaults).map(p => p[0]), '#08764b', '#ff80b4', '#2176da', '#ff872b']
const validColor = c => typeof c === 'string' && /^#[\da-f]{6}$/i.test(c)
const paths = {
  ballpoint: 'M4 20l2-6L17 3l4 4L10 18zM6 14l4 4M14 6l4 4M3 21l1-1',
  fountain: 'M3 21l3-12 9-3 3 3-3 9zM3 21l7-7M14 5l4-4 5 5-4 4zM13 12a1.5 1.5 0 1 1-3 0 1.5 1.5 0 1 1 3 0',
  pencil: 'M3 21l1-7L16 2l6 6-12 12zM4 14l4 2 2 4M8 16l8-8M13 5l6 6M3 18l3 3',
  felt: 'M6 13L16 3q1-1 2 0l4 4q1 1 0 2L12 19zM7 14l-4 4a2.1 2.1 0 0 0 3 3l4-4M10 9l6 6',
  highlighter: 'M4 14L15 3l7 7-11 11zM5 15l-3 3v3h5l2-2M8 10l7 7',
  eraser: 'M9 21 2 14 14 2 22 10 11 21H9M7 9l8 8M10 21h12',
  laser: 'M2 18l9-9 4 4-9 9zM8 12l4 4M16 8l3-3M13 5V2M19 11h3M20 8l2-1M16 4l1-2'
}
const number = (v, max, fallback) => Number.isFinite(v) && v >= (max === 100 ? 0 : 1) && v <= max ? v : fallback
const style = p => ({ currentItemStrokeColor: p.color, currentItemStrokeWidth: p.width, currentItemOpacity: p.opacity })

export function penTray (host, laser) {
  const labels = { ballpoint: t('Bút bi'), fountain: t('Bút máy'), pencil: t('Bút chì'), felt: t('Bút lông'), highlighter: t('Bút dạ quang'), eraser: t('Tẩy'), laser: t('Con trỏ laser') }
  const pens = {}
  for (const [key, [color, width, opacity]] of Object.entries(defaults)) {
    const p = prefs.board[key] || (key === 'ballpoint' && prefs.board.ink) || {}
    pens[key] = { color: validColor(p.color) ? p.color : color, width: number(p.width, 24, width), opacity: number(p.opacity, 100, opacity) }
  }
  const eraser = { partial: prefs.board.eraser?.partial === true, width: number(prefs.board.eraser?.width, 80, 24) }
  const abort = new AbortController()
  const listen = (node, name, fn, capture = false) => node.addEventListener(name, fn, { capture, signal: abort.signal })
  const ui = document.createElement('div')
  ui.className = 'board-tools'
  ui.innerHTML = `<div class="pens" role="group" aria-label="${t('Khay bút')}">${Object.entries(labels).map(([k, name]) =>
    `<button type="button" class="pen pen-${k}" data-pen="${k}" title="${name}" aria-label="${name}" aria-haspopup="dialog" aria-expanded="false" aria-pressed="false"><svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[k]}"/></svg></button>`).join('')}</div>
    <div class="pen-popup" role="dialog" hidden></div>
    <button type="button" class="board-tab" hidden>${icon('side', 17)}</button><i class="pen-ring" hidden></i>`
  const [box, popup, tab, ring] = ui.children
  const buttons = Object.fromEntries([...box.children].map(b => [b.dataset.pen, b]))
  for (const k in pens) buttons[k].style.setProperty('--swatch', pens[k].color)
  buttons.laser.style.setProperty('--swatch', laser.color)
  let board; let active; let lastTool; let preferred = 'ballpoint'; let zoom = 1; let opened
  const state = () => board.api.getAppState()
  const close = (focus = false) => {
    if (!opened) return
    const button = buttons[opened]
    opened = null; popup.hidden = true; popup.replaceChildren()
    button.setAttribute('aria-expanded', 'false')
    if (focus) button.focus()
  }
  const preview = (node, pen, scale) => {
    // Tẩy gốc bắt hình cách con trỏ 8 px màn hình (Excalidraw 0.18).
    const size = pen === eraser && !eraser.partial ? 16 : pen.width * scale
    node.style.setProperty('--size', Math.max(3, size) + 'px')
    node.style.backgroundColor = pen.color || 'transparent'
    node.style.opacity = pen.opacity != null ? Math.max(0.25, pen.opacity / 100) : 1
  }
  const slider = (p, name, label, max, unit) => `<label>${label}<output>${p[name]} ${unit}</output>
    <input type="range" min="${name === 'opacity' ? 0 : 1}" max="${max}" step="${max === 24 ? 0.1 : 1}" value="${p[name]}" name="${name}" aria-label="${label}" data-unit="${unit}"></label>`
  const widthSlider = p => p === eraser ? slider(p, 'width', t('Cỡ đầu tẩy'), 80, 'px') : slider(p, 'width', t('Độ đậm nét'), 24, 'px')
  const setSlider = (input, value, mixed = false) => {
    if (input.valueAsNumber !== value) input.value = value
    const text = mixed ? '—' : input.value + ' ' + input.dataset.unit
    if (input.previousElementSibling.value !== text) input.previousElementSibling.value = text
  }
  const savePen = key => {
    prefs.board[key] = pens[key] || eraser
    prefs.saveBoard()
  }
  const show = key => {
    const p = key === 'laser' ? laser : pens[key] || eraser
    const names = p === laser ? [t('Đỏ'), t('Cam'), t('Xanh lá'), t('Xanh dương'), t('Tím'), t('Hồng')] : []
    const swatches = p === laser ? laser.colors : p.color && !colors.includes(p.color) ? [...colors, p.color] : colors
    opened = key; popup.hidden = false
    if (pens[key]) preferred = key
    buttons[key].setAttribute('aria-expanded', 'true')
    popup.setAttribute('aria-label', labels[key])
    const tip = t('Chỉ tẩy nét vẽ tay. Bỏ qua hình khối, mũi tên và chữ.')
    popup.innerHTML = `<strong>${labels[key]}</strong><button type="button" class="pen-close" aria-label="${t('Đóng')}">${icon('close', 17)}</button>` +
      (p === eraser
        ? `<label><input type="radio" name="erase" value="whole" ${!p.partial ? 'checked' : ''}> ${t('Xoá cả nét/hình')}</label>
           <label title="${tip}"><input type="radio" name="erase" value="part" title="${tip}" ${p.partial ? 'checked' : ''}> ${t('Xoá một đoạn')}</label>`
        : `<div class="pen-colors" role="group" aria-label="${t('Màu mực')}">${swatches.map((c, i) => `<button type="button" style="background:${c}" data-color="${c}" aria-label="${t('Màu mực')} ${names[i] || c}" aria-pressed="${p.color === c}"></button>`).join('')}</div>`) +
      (p === laser ? '' : `<div class="pen-sliders" ${p === eraser && !p.partial ? 'hidden' : ''}><div>${widthSlider(p) + (p === eraser ? '' : slider(p, 'opacity', t('Độ đậm nhạt'), 100, '%'))}</div><i class="pen-sample"></i></div>`)
    const sample = popup.querySelector('.pen-sample')
    if (sample) preview(sample, p, 1)
    const apply = () => {
      if (p === laser) return buttons.laser.style.setProperty('--swatch', p.color)
      savePen(key)
      preview(sample, p, 1); preview(ring, p, zoom)
      if (p === eraser) syncEraser()
      else {
        buttons[key].style.setProperty('--swatch', p.color)
        board.api.updateScene({ appState: style(p) })
      }
    }
    popup.onclick = e => {
      if (e.target.closest('.pen-close')) return close(true)
      if (!e.target.dataset.color) return
      p.color = e.target.dataset.color
      for (const b of popup.querySelectorAll('[data-color]')) b.setAttribute('aria-pressed', String(b === e.target))
      apply()
    }
    popup.oninput = ({ target: input }) => {
      if (input.type === 'radio') {
        p.partial = input.value === 'part'
        popup.querySelector('.pen-sliders').hidden = !p.partial
      } else {
        p[input.name] = input.valueAsNumber
        setSlider(input, p[input.name])
      }
      apply()
    }
    popup.querySelector('[aria-pressed=true], input:checked').focus()
  }
  box.onclick = e => {
    const key = e.target.closest('[data-pen]')?.dataset.pen
    if (!key) return
    if (key === active) return opened ? close(true) : show(key)
    close()
    if (pens[key]) preferred = key
    board.api.setActiveTool({ type: pens[key] ? 'freedraw' : key, locked: true })
    if (pens[key]) board.api.updateScene({ appState: style(pens[key]) })
    if (e.detail) host.querySelector('.excalidraw').focus({ preventScroll: true })
  }

  // Excalidraw không dựng bảng thuộc tính cho tẩy. Kéo cỡ tẩy cũng bật xoá một đoạn.
  const erasePanel = document.createElement('div')
  erasePanel.className = 'erase-panel'
  erasePanel.hidden = true
  erasePanel.innerHTML = widthSlider(eraser) + `<label><input type="checkbox"> ${t('Xoá một đoạn')}</label>`
  ui.append(erasePanel)
  const [eraseWidth, partial] = erasePanel.querySelectorAll('input')
  const syncEraser = () => {
    setSlider(eraseWidth, eraser.width)
    partial.checked = eraser.partial
  }
  syncEraser()
  erasePanel.oninput = e => {
    eraser.partial = e.target === eraseWidth || partial.checked
    eraser.width = eraseWidth.valueAsNumber
    syncEraser(); savePen('eraser'); preview(ring, eraser, zoom)
  }

  const widthControl = document.createElement('div')
  widthControl.className = 'stroke-slider'
  widthControl.innerHTML = widthSlider(pens.ballpoint)
  const width = widthControl.querySelector('input')
  const selectedStrokes = s => Object.keys(s.selectedElementIds).length
    ? board.api.getSceneElements().filter(el => s.selectedElementIds[el.id] && !el.locked &&
      ['freedraw', 'rectangle', 'diamond', 'ellipse', 'line', 'arrow', 'iframe', 'embeddable'].includes(el.type))
    : []
  const changePen = (name, value) => {
    if (!pens[active]) return
    const p = pens[active]
    p[name] = value
    savePen(active); preview(ring, p, zoom)
    if (opened === active) {
      setSlider(popup.querySelector('[name=' + name + ']'), value)
      preview(popup.querySelector('.pen-sample'), p, 1)
    }
  }
  width.oninput = () => {
    const selected = selectedStrokes(state())
    setSlider(width, width.valueAsNumber)
    if (!selected.length) changePen('width', width.valueAsNumber)
    board.strokeWidth(width.valueAsNumber, new Set(selected.map(el => el.id)))
  }
  const opacitySelector = '.excalidraw .panelColumn input[data-testid=opacity]'
  const syncWidth = s => {
    const field = host.querySelector('[data-testid="strokeWidth-thin"]')?.closest('fieldset')
    if (!field) return
    if (widthControl.parentNode !== field) field.append(widthControl)
    const selected = selectedStrokes(s)
    const value = selected[0]?.strokeWidth ?? s.currentItemStrokeWidth
    setSlider(width, value, selected.some(el => el.strokeWidth !== value))
    // Thanh gốc bước 10%, làm tròn cả những giá trị lẻ của khay bút.
    const opacity = host.querySelector(opacitySelector)
    if (opacity && opacity.step !== '1') {
      opacity.step = '1'
      // Khi chọn hình, thanh gốc hiển thị độ đậm của hình thay vì của bút.
      opacity.value = s.activeTool.type === 'freedraw' && !Object.keys(s.selectedElementIds).length
        ? s.currentItemOpacity : opacity.defaultValue
    }
  }
  // React dựng lại nhóm khi đổi công cụ, mở menu hẹp hoặc đổi vùng chọn.
  const observer = new MutationObserver(records => {
    if (records.some(r => Array.from(r.addedNodes).some(n => n.nodeType === 1 && n !== widthControl))) syncWidth(state())
  })
  const narrow = matchMedia('(max-width: 999px)')
  let panelState = ''; let mobileTool
  const panel = s => {
    const tool = s.activeTool.type
    const available = tool !== 'laser' && !s.viewModeEnabled && !!(s.editingTextElement || !['selection', 'hand', 'custom'].includes(tool) || Object.keys(s.selectedElementIds).length)
    const saved = prefs.board.panel
    const expanded = active && tool === 'freedraw' ? prefs.board.penPanel === true : typeof saved === 'boolean' ? saved : !narrow.matches
    const key = [tool, available, expanded, s.height, s.width, s.openMenu].join('/')
    if (panelState === key) return
    panelState = key
    erasePanel.hidden = tool !== 'eraser' || !available
    erasePanel.classList.toggle('panelColumn', !erasePanel.hidden)
    const mobile = tool !== 'eraser' && !!host.querySelector('.App-bottom-bar')
    const open = mobile ? s.openMenu === 'shape' : expanded
    // Giao diện hẹp chỉ dựng bảng khi menu thuộc tính được mở.
    if (mobile && mobileTool !== tool && available && open !== expanded && (!s.openMenu || open)) {
      board.api.updateScene({ appState: { openMenu: expanded ? 'shape' : null } })
    }
    mobileTool = mobile ? tool : null
    tab.hidden = !available
    host.style.setProperty('--panel-height', Math.max(80, s.height - 185) + 'px')
    host.classList.toggle('properties-folded', !open)
    tab.setAttribute('aria-expanded', String(open))
    tab.title = open ? t('Thu gọn bảng thuộc tính') : t('Mở bảng thuộc tính')
    tab.setAttribute('aria-label', tab.title)
  }
  tab.onclick = e => {
    const expanded = tab.getAttribute('aria-expanded') !== 'true'
    const s = state()
    prefs.board[active && s.activeTool.type === 'freedraw' ? 'penPanel' : 'panel'] = expanded
    prefs.saveBoard()
    if (s.activeTool.type !== 'eraser' && host.querySelector('.App-bottom-bar')) board.api.updateScene({ appState: { openMenu: expanded ? 'shape' : null } })
    else panel(s)
    if (e.detail) host.querySelector('.excalidraw').focus({ preventScroll: true })
  }
  const matching = s => {
    const match = k => {
      const p = pens[k]
      return p.color === s.currentItemStrokeColor && p.width === s.currentItemStrokeWidth && p.opacity === s.currentItemOpacity
    }
    return match(preferred) ? preferred : Object.keys(pens).find(match)
  }
  let drawingNow = false
  const update = s => {
    if (!board) return
    const tool = s.activeTool.type
    laser.update(s)
    if (s.viewModeEnabled && opened && opened !== 'laser') close()
    const drawing = !!s.newElement && !s.editingTextElement
    if (drawing !== drawingNow) {
      drawingNow = drawing; host.classList.toggle('board-drawing', drawing)
    }
    if (drawing && tool === lastTool && zoom === s.zoom.value) return
    // Đổi màu bằng bảng thuộc tính vẫn giữ ngòi đang dùng.
    if (tool === 'freedraw' && active === preferred && !opened && !Object.keys(s.selectedElementIds).length &&
        validColor(s.currentItemStrokeColor) && pens[active].color !== s.currentItemStrokeColor) {
      changePen('color', s.currentItemStrokeColor)
      buttons[active].style.setProperty('--swatch', s.currentItemStrokeColor)
    }
    const key = tool === 'freedraw' ? matching(s) : ['eraser', 'laser'].includes(tool) ? tool : null
    if (active !== key || zoom !== s.zoom.value || (tool === 'freedraw' && !key)) {
      zoom = s.zoom.value
      if (key && key !== 'laser') preview(ring, pens[key] || eraser, zoom)
      else if (tool === 'freedraw') preview(ring, { color: s.currentItemStrokeColor, width: s.currentItemStrokeWidth, opacity: s.currentItemOpacity }, zoom)
      else ring.hidden = true
      host.classList.toggle('pen-cursor', tool === 'eraser' || tool === 'freedraw')
      if (active !== key) {
        close(); active = key
        if (pens[key]) preferred = key
        for (const k in buttons) buttons[k].setAttribute('aria-pressed', String(k === key))
      }
    }
    if (!s.newElement) { panel(s); syncWidth(s) }
    if (lastTool !== tool) {
      lastTool = tool
      if (!['freedraw', 'selection', 'hand', 'eraser', 'laser'].includes(tool) && matching(s) === 'highlighter') board.api.updateScene({ appState: style(pens.ballpoint) })
    }
  }

  let drag
  const point = e => {
    const s = state()
    return { x: (e.clientX - s.offsetLeft) / s.zoom.value - s.scrollX, y: (e.clientY - s.offsetTop) / s.zoom.value - s.scrollY }
  }
  const move = e => {
    if (drag?.id === e.pointerId) {
      e.stopPropagation()
      drag.path.push(point(e))
    }
    if (!host.classList.contains('pen-cursor')) return
    const s = state()
    const sizing = e.buttons === 1 && e.target.matches('input[type=range][name=width]')
    if (!sizing && (e.pointerType === 'touch' || !e.target.matches('canvas') || e.clientX < s.offsetLeft || e.clientY < s.offsetTop ||
        e.clientX > s.offsetLeft + s.width || e.clientY > s.offsetTop + s.height)) {
      if (!ring.hidden) ring.hidden = true
      return
    }
    ring.style.transform = `translate3d(${e.clientX - s.offsetLeft}px,${e.clientY - s.offsetTop - (sizing ? 36 : 0)}px,0) translate(-50%,-50%)`
    if (ring.hidden) ring.hidden = false
  }
  const start = e => {
    if (active !== 'eraser' || !eraser.partial || e.button !== 0 || !e.target.matches('canvas')) return
    e.stopPropagation(); e.preventDefault()
    if (drag || !e.isPrimary || (e.pointerType === 'touch' && state().penMode)) return
    host.querySelector('.excalidraw').focus({ preventScroll: true })
    e.target.setPointerCapture(e.pointerId)
    drag = { id: e.pointerId, path: [point(e)] }
  }
  const end = e => {
    if (e.target.matches('input[type=range]')) ring.hidden = true
    if (drag?.id !== e.pointerId) return
    e.stopPropagation()
    const { path } = drag; drag = null
    if (e.type !== 'pointerup') return
    path.push(point(e))
    const list = cutStrokes(board.api.getSceneElementsIncludingDeleted(), path, eraser.width, board.deleted)
    if (list) board.edit(list)
  }
  return {
    pen: () => isPen(active) ? active : null,
    initial: style(pens.ballpoint),
    mount (b) {
      board = b; host.append(ui); laser.mount(b.api); update(state())
      observer.observe(host.querySelector('.excalidraw'), { childList: true, subtree: true })
      listen(host, 'input', e => {
        if (e.target.matches(opacitySelector)) changePen('opacity', e.target.valueAsNumber)
      }, true)
      listen(narrow, 'change', () => panel(state()))
      listen(document, 'pointerdown', e => { if (!popup.contains(e.target) && !box.contains(e.target)) close() }, true)
      listen(document, 'keydown', e => {
        if (!opened) return
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true) }
        else if (e.key === 'Tab') {
          const items = [...popup.querySelectorAll('button, input')].filter(x => x.getClientRects().length)
          const first = items[0]; const last = items.at(-1)
          if (e.target === (e.shiftKey ? first : last)) { e.preventDefault(); (e.shiftKey ? last : first).focus() }
        }
      }, true)
      listen(host, 'pointerdown', start, true)
      listen(host, 'pointermove', move, true)
      listen(host, 'pointerleave', () => { ring.hidden = true })
      listen(host, 'pointerout', e => { if (e.target.matches('canvas')) ring.hidden = true }, true)
      for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) listen(host, name, end, true)
    },
    update,
    stop () { laser.stop(); observer.disconnect(); abort.abort(); ui.remove(); board = null; host.classList.remove('properties-folded', 'pen-cursor', 'board-drawing'); host.style.removeProperty('--panel-height') }
  }
}

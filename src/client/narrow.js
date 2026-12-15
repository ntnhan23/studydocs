// Gõ tiếng Việt trên Mac (bộ gõ Telex của Apple trong WebKit): mỗi phím, bộ gõ hỏi lại đoạn chữ quanh con trỏ
// và WebKit tính vị trí bằng cách đếm chữ từ đầu ô soạn. Cả trang là một ô soạn nên càng xuống cuối trang càng
// chậm (đo trên Mac: 47 ms còn 12 ms mỗi phím khi chỉ khối đang gõ là ô soạn).
// Cách làm: lúc đang gõ chữ, chỉ khối ngoài cùng chứa con trỏ là ô soạn (contenteditable), cả trang thì không.
// Bấm chuột, phím mũi tên, Enter, phím tắt, chọn nhiều chữ... thì trả lại cả trang trước khi trình duyệt xử lý,
// nên chọn qua nhiều đoạn, kéo thả, Cmd+A vẫn như cũ. Nhìn ngoài không khác gì.
import { TextSelection } from '@tiptap/pm/state'

/// Chỉ cần ở WebKit trên Mac (app Mac, Safari). Thử ở máy khác: localStorage 'studydocs-narrow' = '1' (bật) hoặc '0' (tắt)
export function wantNarrow () {
  const forced = localStorage.getItem('studydocs-narrow')
  if (forced) return forced === '1'
  const ua = navigator.userAgent
  return /Mac/.test(navigator.platform) && /AppleWebKit/.test(ua) && !/Chrome|Chromium|CriOS|Edg|Firefox/.test(ua)
}

const TYPING = (e) => !e.metaKey && !e.ctrlKey && (e.key?.length === 1 || e.key === 'Process' || e.key === 'Dead' || e.key === 'Unidentified' || e.keyCode === 229)

export function narrowTyping (editor) {
  const view = editor.view; const root = view.dom
  let on = null // khối đang là ô soạn riêng
  let switching = false
  const proto = Object.getPrototypeOf(view)
  view.hasFocus = () => { const a = view.root.activeElement; return a === root || (!!on && a === on) }
  view.focus = () => { if (on) wide(false); proto.focus.call(view) }

  // Khối ngoài cùng chứa con trỏ (chỉ khi con trỏ là một điểm trong một đoạn chữ)
  const block = () => {
    const sel = view.state.selection
    if (!(sel instanceof TextSelection) || !sel.empty || sel.$from.depth < 1 || !sel.$from.parent.isTextblock) return null
    const dom = view.nodeDOM(sel.$from.before(1))
    return dom && dom.nodeType === 1 && dom.parentNode === root ? dom : null
  }
  // Đổi ô soạn mà không làm mất con trỏ, không để trình soạn tưởng là rời trang
  const swap = (fn) => {
    const s = view.root.getSelection ? view.root.getSelection() : getSelection()
    const keep = s && s.rangeCount ? [s.anchorNode, s.anchorOffset, s.focusNode, s.focusOffset] : null
    switching = true
    view.domObserver.stop()
    try { fn() } finally {
      if (keep && keep[0]?.isConnected && keep[2]?.isConnected) { try { s.setBaseAndExtent(...keep) } catch {} }
      view.domObserver.start(); switching = false
    }
  }
  const narrow = () => {
    if (!view.editable || view.composing || view.input?.mouseDown) return
    const n = block(); if (!n) return wide(true)
    if (n === on) return
    swap(() => {
      if (on) on.removeAttribute('contenteditable')
      on = n
      root.classList.add('narrow'); root.setAttribute('contenteditable', 'false'); n.setAttribute('contenteditable', 'true')
      n.focus({ preventScroll: true })
    })
  }
  function wide (focus) {
    if (!on) return
    const was = on; on = null
    swap(() => {
      was.removeAttribute('contenteditable')
      root.setAttribute('contenteditable', String(view.editable)); root.classList.remove('narrow')
      if (focus) root.focus({ preventScroll: true })
    })
    if (focus) { try { view.domSel.sync() } catch {} } // khối cũ có thể đã bị thay: đặt lại con trỏ theo trình soạn
  }

  // Phím gõ chữ: thu về khối đang gõ. Phím khác (mũi tên, Enter, Tab, phím tắt...): trả cả trang trước khi xử lý.
  const keydown = (e) => {
    if (TYPING(e)) return narrow()
    if ((e.key === 'Backspace' || e.key === 'Delete') && !e.metaKey && !e.ctrlKey) {
      const sel = view.state.selection; const $p = sel.$from
      const inside = sel.empty && $p.parent.isTextblock && (e.key === 'Backspace' ? $p.parentOffset > 0 : $p.parentOffset < $p.parent.content.size)
      if (inside && !e.altKey) return narrow()
    }
    wide(true)
  }
  const pointer = () => wide(true)
  // Rời trình soạn hẳn (bấm ra thanh công cụ, ô khác): trả cả trang rồi báo cho trình soạn là đã rời
  const focusout = (e) => {
    if (switching || !on) return
    const to = e.relatedTarget
    if (to && root.contains(to)) return
    setTimeout(() => {
      if (!on || !document.hasFocus()) return
      const a = view.root.activeElement
      if (a && root.contains(a)) return
      wide(false); root.dispatchEvent(new FocusEvent('blur', { relatedTarget: to }))
    })
  }
  // Lúc tự đổi ô soạn, trang bị blur/focus giả: chặn trước khi trình soạn nhận
  const swallow = (e) => { if (switching) e.stopImmediatePropagation() }
  // Sau mỗi thay đổi: con trỏ đã sang khối khác, chọn nhiều chữ, khối bị thay, trang bị khoá -> trả cả trang
  const check = () => {
    if (!on) return
    if (view.editable && on.isConnected && block() === on) return
    const a = view.root.activeElement // khối đang gõ bị thay thì tiêu điểm rơi về body: lấy lại cho trang
    wide(view.editable && (a === on || !a || a === document.body))
  }
  view.updateState = (state) => { proto.updateState.call(view, state); check() }

  root.addEventListener('keydown', keydown, true)
  root.addEventListener('mousedown', pointer, true)
  root.addEventListener('touchstart', pointer, { capture: true, passive: true })
  root.addEventListener('focusout', focusout)
  root.addEventListener('blur', swallow, true); root.addEventListener('focus', swallow, true)
  return () => {
    wide(false)
    root.removeEventListener('keydown', keydown, true)
    root.removeEventListener('mousedown', pointer, true)
    root.removeEventListener('touchstart', pointer, { capture: true })
    root.removeEventListener('focusout', focusout)
    root.removeEventListener('blur', swallow, true); root.removeEventListener('focus', swallow, true)
    delete view.hasFocus; delete view.focus; delete view.updateState
  }
}

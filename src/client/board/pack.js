// Gói riêng cho bảng vẽ (Excalidraw + React), chỉ nạp khi có bảng cần hiện. Đóng gói bởi build.mjs, nạp bởi board.js.
// Gói này không biết gì về Yjs hay Bluetooth: nhận và trả danh sách hình.
import { trays } from './nibs.js'
import React, { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { Excalidraw, MainMenu, WelcomeScreen, CaptureUpdateAction, newElementWith, exportToSvg, exportToBlob, restoreElements } from '@excalidraw/excalidraw'

import '@excalidraw/excalidraw/index.css'

const h = React.createElement
const repair = (list) => restoreElements(list, null)

function Board ({ opts, bind }) {
  const [theme, setTheme] = useState(opts.theme); bind.theme = setTheme
  const [viewOnly, setViewOnly] = useState(opts.viewOnly); bind.viewOnly = setViewOnly
  return h(Excalidraw, {
    viewModeEnabled: viewOnly,
    excalidrawAPI: (api) => { bind.ready(api) },
    initialData: { elements: repair(opts.elements), appState: { ...opts.look, viewBackgroundColor: 'transparent' }, scrollToContent: true },
    onChange: opts.onChange, onPointerUpdate: opts.onPointer, onScrollChange: opts.onScroll,
    onPaste: (data, e) => !(e?.clipboardData?.files?.length || data.files), // ảnh trên bảng: chưa hỗ trợ
    validateEmbeddable: () => false, aiEnabled: false, langCode: opts.lang, theme, isCollaborating: false, handleKeyboardGlobally: false, autoFocus: true,
    UIOptions: { tools: { image: false }, canvasActions: { changeViewBackgroundColor: false, loadScene: false, saveToActiveFile: false, export: false, saveAsImage: false, toggleTheme: false } }
  },
  h(MainMenu, null, h(MainMenu.DefaultItems.ClearCanvas)),
  h(WelcomeScreen, null, h(WelcomeScreen.Center, null, h(WelcomeScreen.Center.Heading, null, opts.hello))))
}

globalThis.StudyBoard = {
  repair,
  /// Dựng bảng vào `el`. Trả về Promise { api, set(elements), people(map), theme(t), stop() }
  mount (el, opts) {
    return new Promise((resolve) => {
      const root = createRoot(el); let done = false
      const bind = {
        ready: (api) => {
          if (done || !api) return; done = true
          resolve({
            api,
            deleted: (el) => newElementWith(el, { isDeleted: true }),
            strokeWidth: (strokeWidth, selected) => api.updateScene({
              appState: { currentItemStrokeWidth: strokeWidth },
              elements: selected.size ? api.getSceneElementsIncludingDeleted().map(el =>
                selected.has(el.id) ? newElementWith(el, { strokeWidth }) : el) : undefined,
              captureUpdate: selected.size ? CaptureUpdateAction.IMMEDIATELY : CaptureUpdateAction.EVENTUALLY
            }),
            edit: (elements) => api.updateScene({ elements, captureUpdate: CaptureUpdateAction.IMMEDIATELY }),
            set: (elements) => api.updateScene({ elements, captureUpdate: CaptureUpdateAction.NEVER }),
            people: (map) => api.updateScene({ collaborators: map }),
            theme: (t) => flushSync(() => bind.theme(t)),
            viewOnly: (v) => flushSync(() => bind.viewOnly(v)),
            stop: () => root.unmount()
          })
        }
      }
      trays.set(opts.onChange, opts.pen)
      root.render(h(Board, { opts, bind }))
    })
  },
  svg: (elements, dark) => exportToSvg({ elements: repair(elements), files: null, skipInliningFonts: true, exportPadding: 12, appState: { exportBackground: false, exportWithDarkMode: dark } }),
  png: (elements) => exportToBlob({ elements: repair(elements), files: null, exportPadding: 24, mimeType: 'image/png', getDimensions: (w, hh) => ({ width: w * 2, height: hh * 2, scale: 2 }), appState: { exportBackground: true, viewBackgroundColor: '#ffffff' } })
}

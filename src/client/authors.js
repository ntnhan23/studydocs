import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import * as Y from 'yjs'
import { hex, user } from './util.js'

// Yjs giữ mã client trên từng Item kể cả khi mở lại. Tên và màu trong
// awareness thì mất khi rời phòng, nên lưu riêng, ngoài cây nội dung.
export function authorColors (ydoc, legend) {
  const content = ydoc.getXmlFragment('content')
  const authors = ydoc.getMap('authors')
  const key = new PluginKey('authors')
  let enabled = false
  let view = null
  let pending = false
  let shown = []

  function record (txn) {
    if (!txn.local || !user.name || !txn.changedParentTypes.has(content)) return
    const id = ydoc.clientID
    if (txn.afterState.get(id) === txn.beforeState.get(id)) return
    const previous = authors.get(String(id))
    if (previous?.name === user.name && previous.color === user.color) return
    // Không ghi tên chỉ vì mở trang trống hay đổi định dạng.
    const structs = ydoc.store.clients.get(id)
    const first = txn.beforeState.get(id) || 0
    for (let i = structs.length - 1; i >= 0 && structs[i].id.clock >= first; i--) {
      if (structs[i].content instanceof Y.ContentString && !structs[i].deleted) {
        authors.set(String(id), { name: user.name, color: user.color })
        break
      }
    }
  }

  // Chờ y-tiptap áp dụng xong thay đổi ở cả hai phía rồi mới tính vị trí.
  function refresh () {
    if (pending) return
    pending = true
    queueMicrotask(() => {
      pending = false
      if (!view || view.isDestroyed) return
      const people = new Map()
      const marks = []
      if (enabled) collect(content, view.state.doc, 0, authors, people, marks)
      const ids = [...people.keys()]
      if (ids.length !== shown.length || ids.some((id, i) => id !== shown[i])) {
        shown = ids
        legend.replaceChildren(...[...people.values()].map(({ title, style }) => {
          const row = document.createElement('div')
          row.style.cssText = style
          row.textContent = title
          return row
        }))
        legend.hidden = !ids.length
      }
      view.dispatch(view.state.tr.setMeta(key, DecorationSet.create(view.state.doc, marks)))
    })
  }

  function changed () { if (enabled) refresh() }
  const plugin = new Plugin({
    key,
    state: {
      init: () => DecorationSet.empty,
      apply: (tr, old) => tr.getMeta(key) || old.map(tr.mapping, tr.doc)
    },
    props: { decorations: state => key.getState(state) },
    view (v) {
      view = v
      ydoc.on('afterTransaction', record)
      authors.observe(changed)
      return {
        update (v, prev) { if (prev.doc !== v.state.doc) changed() },
        destroy () {
          view = null
          ydoc.off('afterTransaction', record)
          authors.unobserve(changed)
        }
      }
    }
  })
  return {
    extension: Extension.create({ name: 'authorColors', addProseMirrorPlugins: () => [plugin] }),
    get enabled () { return enabled },
    toggle () { enabled = !enabled; refresh() }
  }
}

// Một XmlText có thể chứa nhiều kiểu chữ. Yjs và ProseMirror cùng đếm
// theo UTF-16. Dùng nodeSize của ProseMirror để bước qua ảnh, bảng, toán…
function collect (fragment, node, start, authors, people, marks) {
  let offset = 0
  let index = 0
  for (const child of fragment.toArray()) {
    if (child instanceof Y.XmlText) {
      for (let item = child._start; item; item = item.right) {
        if (item.deleted || !item.countable) continue
        const from = start + offset
        offset += item.length
        if (offset > node.content.size) return
        const author = authors.get(String(item.id.client))
        if (typeof author?.name !== 'string' || !author.name || author.name.length > 40 || typeof author.color !== 'string') continue
        const color = hex(author.color)
        const id = color + author.name
        if (!people.has(id)) people.set(id, { class: 'written', title: author.name, style: `--author:${color}` })
        marks.push(Decoration.inline(from, start + offset, people.get(id)))
      }
    } else {
      while (node.maybeChild(index)?.isText) index++
      const block = node.maybeChild(index++)
      if (!block || block.type.name !== child?.nodeName) return
      if (!block.isLeaf) collect(child, block, start + offset + 1, authors, people, marks)
      offset += block.nodeSize
    }
  }
}

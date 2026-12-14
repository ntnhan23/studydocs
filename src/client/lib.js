// Phần chung của cả nhóm:
//   - danh sách tài liệu, tải lại đều đặn một chỗ cho mọi trang dùng chung
//   - danh sách môn và màu từng môn, nằm trong tài liệu ẩn _mon nên tự đồng bộ như bài ghi
//   - ai đang ở trong phòng, đang mở tài liệu nào (awareness, không lưu lại)
import * as Y from 'yjs'
import { net, roomHash } from './net.js'
import { t } from './prefs.js'
import { user, onRename, dialog, notice, randomId } from './util.js'

// Tên màu phấn; mã màu sáng/tối nằm ở style.css (.c-tim, .c-bac-ha...)
export const CHALKS = ['tim', 'bac-ha', 'dao', 'hong', 'troi', 'chanh']

const doc = new Y.Doc()
const subjects = doc.getMap('subjects') // tên môn -> màu
const listeners = new Set()
const changed = () => listeners.forEach((f) => f())
let provider = null; let here = null; let last = 0; let shown = ''

let sent = null
const tell = () => provider?.awareness.setLocalState({ user: { name: user.name, color: user.color }, node: net.status.node, doc: here, ...(sent && { sent }) })
function start () {
  if (provider) return
  provider = net.provider('_mon', doc)
  tell(); onRename(tell)
  provider.awareness.on('change', changed)
}
subjects.observe(changed)
const mentions = doc.getMap('mentions')
mentions.observe(changed)

export const lib = {
  announce (count) {
    const event = { count, id: randomId() }
    sent = event
    tell()
    setTimeout(() => { if (sent === event) { sent = null; tell() } }, 10000)
  },
  announcements () {
    return provider ? provider.awareness.getStates() : []
  },
  mentions,
  docs: [],
  async load () {
    last = Date.now()
    try { const docs = await net.listDocs(); const s = JSON.stringify(docs); if (s !== shown) { shown = s; this.docs = docs; changed() } } catch {}
  },
  start () {
    if (net.mode === 'ws') start()
    else net.onStatus((s) => { if (s.connected) start() })
    this.load()
    // đang soạn thảo thì hỏi thưa hơn, nhường sóng cho chữ
    setInterval(() => { if (!document.hidden && Date.now() - last >= (here ? 15000 : net.mode === 'ws' ? 2900 : 5900)) this.load() }, 1000)
  },
  onChange (fn) { listeners.add(fn); return () => listeners.delete(fn) },
  /// Mình đang mở tài liệu nào (null = không mở)
  here (id) { here = id; tell() },
  // Nhiều cửa sổ có thể cùng một máy, nhiều máy có thể trùng tên.
  roomUsers () {
    const users = new Map()
    for (const s of provider?.awareness.getStates().values() || []) {
      if (typeof s.node === 'string' && typeof s.user?.name === 'string') users.set(s.node, s.user)
    }
    users.set(net.status.node, user)
    return users
  },
  /// Những người khác đang nối: [{ name, color, doc }], mỗi tên một dòng
  people () {
    if (!provider) return []
    const by = new Map()
    for (const [id, s] of provider.awareness.getStates()) {
      if (id === doc.clientID || !s.user) continue
      const name = String(s.user.name || ''); const had = by.get(name)
      if (!had || (!had.doc && s.doc)) by.set(name, { name, color: s.user.color, doc: typeof s.doc === 'string' ? s.doc : null })
    }
    return [...by.values()].sort((a, b) => a.name.localeCompare(b.name, 'vi'))
  },
  names () {
    return [...new Set([...subjects.keys(), ...this.docs.map((d) => d.subject).filter(Boolean)])].sort((a, b) => a.localeCompare(b, 'vi'))
  },
  /// Tên lớp CSS của màu môn
  chalk (name) {
    if (!name) return 'c-none'
    const c = subjects.get(name)
    return 'c-' + (CHALKS.includes(c) ? c : CHALKS[[...name].reduce((h, x) => (h * 31 + x.codePointAt(0)) >>> 0, 7) % CHALKS.length])
  },
  setChalk (name, c) { subjects.set(name, c) },
  /// Thêm môn nếu chưa có, lấy màu đang ít môn dùng nhất
  add (name) {
    name = name.trim().replace(/\s+/g, ' ').normalize('NFC').slice(0, 60)
    if (!name || subjects.has(name)) return name
    const used = [...subjects.values()]
    subjects.set(name, CHALKS.map((c, i) => [used.filter((x) => x === c).length, i, c]).sort((a, b) => a[0] - b[0] || a[1] - b[1])[0][2])
    return name
  },
  drop (name) { subjects.delete(name) },
  /// Đổi tên môn: giữ màu vở, chuyển mọi trang của môn sang tên mới. Trùng tên môn đã có thì gộp vào môn đó.
  async rename (old, name) {
    name = name.trim().replace(/\s+/g, ' ').normalize('NFC').slice(0, 60)
    if (!name || name === old) return old
    if (!subjects.has(name)) subjects.set(name, this.chalk(old).slice(2))
    for (const d of this.docs.filter((d) => (d.subject || '') === old)) await net.setMeta(d.id, { subject: name })
    subjects.delete(old)
    await this.load()
    return name
  }
}

export const setMeta = (id, patch) => net.setMeta(id, patch).then(() => lib.load(), (e) => notice(t('Chưa lưu được'), t(e.message)))
export async function askSubject () {
  const r = await dialog({ title: t('Thêm môn'), fields: [{ name: 'subject', label: t('Tên môn') }], ok: t('Thêm môn') })
  return r && r.subject.trim() ? lib.add(r.subject) : null
}
/// Hộp chọn môn và thẻ cho một tài liệu: d = { id, subject, tags }
export async function askLabels (d) {
  const old = d.tags || []
  const r = await dialog({
    title: t('Môn học và thẻ'),
    fields: [{ name: 'subject', label: t('Môn'), value: d.subject, list: lib.names() }, { name: 'tags', label: t('Thẻ, cách nhau bằng dấu phẩy'), value: old.join(', ') }],
    ok: t('Lưu')
  })
  if (!r) return
  const tags = r.tags.split(',').map((x) => x.trim().replace(/^#+/, '').trim()).filter(Boolean)
  await setMeta(d.id, { subject: lib.add(r.subject) || '', add: tags.filter((x) => !old.includes(x)), remove: old.filter((x) => !tags.includes(x)) })
}

/// Mã trang mới, tránh trùng số phòng 16 bit với trang đã có (trùng thì hai trang mở cùng lúc sẽ lẫn chữ vào nhau)
export function newPageId (reserved = []) {
  const used = new Set(['_mon', ...lib.docs.map((d) => d.id), ...reserved].map(roomHash)); let id
  do id = randomId(); while (used.has(roomHash(id)) && used.size < 30000)
  return id
}

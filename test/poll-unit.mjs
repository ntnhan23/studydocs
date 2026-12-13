import assert from 'node:assert/strict'
import * as Y from 'yjs'
import { Schema } from '@tiptap/pm/model'
import { initProseMirrorDoc, prosemirrorJSONToYDoc, updateYFragment } from '@tiptap/y-tiptap'

globalThis.window = { addEventListener () {} }
globalThis.document = { documentElement: { dataset: {} }, head: { appendChild: x => x }, createElement: () => ({}), addEventListener () {} }
globalThis.matchMedia = () => ({ matches: false, addEventListener () {} })
const { startPoll, castVote, closePoll, pollLines } = await import('../src/client/poll.js')
const { user } = await import('../src/client/util.js')
user.name = 'An'
const other = { id: 'second', name: 'Bình' }
const key = 'poll:abcd'
const sync = (a, b) => Y.applyUpdate(b, Y.encodeStateAsUpdate(a))
const question = 'Học lúc nào?'; const choices = ['Sáng', 'Chiều']
// Phần lược đồ v0.2.0 cần cho trang này. Đọc và ghi lại khi sửa đoạn bên cạnh.
const schema = new Schema({ nodes: {
  doc: { content: 'block+' }, text: { group: 'inline' }, paragraph: { group: 'block', content: 'inline*' },
  callout: { group: 'block', content: 'block+', defining: true, attrs: { kind: { default: 'note' } } }
} })
const content = [question, ...choices].map(text => ({ type: 'paragraph', content: [{ type: 'text', text }] }))
const a = prosemirrorJSONToYDoc(schema, { type: 'doc', content: [{ type: 'callout', attrs: { kind: key }, content }] }, 'content')
startPoll(a, key, question, choices, false)
const b = new Y.Doc(); sync(a, b)
castVote(a, key, 0); castVote(b, key, 1, other)
sync(a, b); sync(b, a)
assert.deepEqual(pollLines(a, key), [question, 'Sáng — 1 phiếu — An', 'Chiều — 1 phiếu — Bình'])
assert.deepEqual(pollLines(a, key), pollLines(b, key))
castVote(b, key, 0, { ...other, name: 'Tú' }); sync(b, a)
assert.deepEqual(pollLines(a, key), [question, 'Sáng — 2 phiếu — An — Tú', 'Chiều — 0 phiếu'])
closePoll(a, key); castVote(b, key, 1, other); sync(b, a); sync(a, b)
assert.deepEqual(pollLines(a, key), pollLines(b, key))
assert.match(pollLines(b, key)[1], /2 phiếu/)
const old = new Y.Doc(); sync(a, old)
const fragment = old.getXmlFragment('content')
const { doc, meta } = initProseMirrorDoc(fragment, schema)
assert.equal(doc.firstChild.attrs.kind, key)
old.transact(() => updateYFragment(old, fragment, schema.node('doc', null, [doc.firstChild, schema.node('paragraph', null, schema.text('Ghi chú'))]), meta))
sync(old, a)
assert.equal(a.getXmlFragment('content').get(0).getAttribute('kind'), key)
assert.deepEqual(pollLines(old, key), pollLines(a, key))
const anon = 'poll:efgh'
startPoll(a, anon, question, choices, true); castVote(a, anon, 1, other)
assert.ok(!JSON.stringify(a.getMap(anon).toJSON()).includes(other.name))
assert.equal(pollLines(a, anon)[2], 'Chiều — 1 phiếu')
console.log('OK bình chọn, đổi ý, đóng, ẩn danh và lược đồ cũ')

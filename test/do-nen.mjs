import * as Y from 'yjs'
import { readFileSync } from 'node:fs'
globalThis.location = { search: '', protocol: 'file:' }
const { deflate } = await import('../src/client/net.js')
const page = new Y.Doc()
page.clientID = 12345
page.getText('t').insert(0, readFileSync('HUONG-DAN.md', 'utf8'))
const board = new Y.Doc()
board.clientID = 12345
const shapes = board.getMap('board:demo')
board.transact(() => {
  for (let i = 0; i < 150; i++) {
    // Nét tự do của board.js, 60 điểm, delta zigzag theo đơn vị 0,1.
    const ink = [120]; let y = 0
    for (let j = 0; j < 60; j++) {
      const next = Math.round(300 * (Math.sin((j + i) / 7) - Math.sin(i / 7)))
      const dy = next - y
      ink.push(j ? 80 : 0, dy < 0 ? -2 * dy - 1 : 2 * dy)
      y = next
    }
    shapes.set(i + '~', Uint8Array.from(ink))
    shapes.set(String(i), { type: 'freedraw', x: i % 5 * 250, y: 80 * Math.floor(i / 5), width: 236, height: 60, seed: i + 1, version: 1 })
  }
})
for (const [name, body] of [['Chữ', Y.encodeStateAsUpdate(page)], ['Bảng', Y.encodeStateAsUpdate(board)], ['PNG', readFileSync('packaging/icon.png')]]) {
  const z = await deflate(body)
  const size = z?.length || body.length
  console.log(name, body.length, size, Math.ceil((body.length + 4) / 165), Math.ceil((size + 4) / 480))
}

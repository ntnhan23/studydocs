import { once } from 'node:events'
import { createServer } from 'node:net'
import assert from 'node:assert/strict'

// Chỉ dò trong nhóm 10 cổng của bài thử, trước khi khởi động bất kỳ máy nào.
export async function freeBase (first, count) {
  assert(Number.isInteger(first) && first >= 1024 && first + count - 1 <= 65535)
  let base = first
  for (let port = first; port < first + 10 && port <= 65535; port++) {
    const check = createServer()
    check.listen(port, '127.0.0.1')
    try {
      await once(check, 'listening')
    } catch (e) {
      if (e.code !== 'EADDRINUSE') throw e
      console.warn('Cổng đang bận, bỏ qua', port)
      base = port + 1
      continue
    }
    await new Promise(resolve => check.close(resolve))
    if (port + 1 - base === count) return base
  }
  throw Error(`Không tìm được ${count} cổng trống liên tiếp từ ${first}`)
}

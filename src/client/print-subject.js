import * as Y from 'yjs'
import { net } from './net.js'
import { prefs, t } from './prefs.js'
import { dialog, esc, notice, printDocument } from './util.js'
import { contentOf, htmlOf } from './schema.js'
import { boardElements, boardSVG } from './board.js'
import { gatherImages, settleImages } from './images.js'

const titleOf = (doc) => doc.title || t('Chưa đặt tên')

// Máy khách có thể đồng bộ với bản cục bộ rỗng trước khi nhận trang từ chủ phòng.
async function readPage (doc, body, signal) {
  const ydoc = new Y.Doc()
  const provider = net.provider(doc.id, ydoc)
  try {
    const meta = ydoc.getMap('meta')
    const content = ydoc.getXmlFragment('content')
    const start = Date.now()
    while (!provider.synced || !(meta.size || content.length || ydoc.getMap('board:main').size)) {
      signal.throwIfAborted()
      if (Date.now() - start > 60000) throw new Error(t('Không tải được trang “{title}”. Hãy kiểm tra kết nối rồi thử lại.', { title: titleOf(doc) }))
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    const node = contentOf(ydoc)
    body.innerHTML = doc.kind === 'board' ? '<div data-type="board" data-bid="main"></div>' : htmlOf(node, true)
    for (const box of body.querySelectorAll('[data-type=board]')) {
      signal.throwIfAborted()
      box.className = 'board-pic'
      try {
        box.innerHTML = await boardSVG(boardElements(ydoc, box.dataset.bid)) || esc(t('Bảng vẽ còn trống.'))
      } catch (cause) {
        throw new Error(t('Không mở được bảng vẽ.'), { cause })
      }
    }
    return node
  } finally {
    provider.destroy()
    ydoc.destroy()
  }
}

export async function printSubject (name, docs) {
  const options = await dialog({
    title: t('Xuất cả môn ra PDF'),
    text: t('Chọn lưu thành PDF trong hộp thoại in để lưu cả môn vào một tệp.'),
    fields: [{ name: 'paper', label: t('Khổ giấy'), options: ['A4', 'Letter'] }],
    ok: t('In hoặc lưu thành PDF')
  })
  if (!options) return
  const ac = new AbortController()
  const progress = document.createElement('dialog')
  progress.innerHTML = `<form method="dialog"><h2 role="status"></h2><button class="btn">${t('Huỷ')}</button></form>`
  progress.onclose = () => ac.abort()
  const cancel = () => progress.close()
  window.addEventListener('hashchange', cancel)
  document.body.append(progress)
  progress.showModal()
  const book = document.createElement('div')
  book.id = 'subject-print'
  book.style.page = options.paper === 'Letter' ? 'subject-letter' : 'subject-a4'
  const date = new Date().toLocaleDateString(prefs.lang === 'en' ? 'en-US' : 'vi-VN')
  book.innerHTML = `<header><h1>${esc(name)}</h1><p>${t('{n} trang', { n: docs.length })}</p><p>${t('Ngày xuất: {date}', { date })}</p></header>
    <section><h2>${t('Mục lục môn học')}</h2><ol>${docs.map((d, i) => `<li><a href="#note-${i}">${esc(titleOf(d))}</a></li>`).join('')}</ol></section>`
  const cleanup = () => {
    book.remove()
    window.removeEventListener('afterprint', cleanup)
    window.removeEventListener('hashchange', cleanup)
  }
  try {
    for (const [i, doc] of docs.entries()) {
      progress.querySelector('h2').textContent = t('Đang chuẩn bị trang {i}/{n}', { i: i + 1, n: docs.length })
      const article = document.createElement('article')
      article.id = 'note-' + i
      article.innerHTML = `<h2>${i + 1}. ${esc(titleOf(doc))}</h2><div class="prose"></div>`
      book.append(article)
      const node = await readPage(doc, article.lastElementChild, ac.signal)
      if (!progress.open) return
      const photos = await gatherImages(node)
      if (!photos || !progress.open) return
      await settleImages(article, photos)
      if ([...article.querySelectorAll('img')].some((img) => !img.naturalWidth)) {
        throw new Error(t('Không đọc được ảnh trong trang “{title}”.', { title: titleOf(doc) }))
      }
    }
    if (!progress.open) return
    progress.onclose = null
    progress.close()
    document.body.append(book)
    window.addEventListener('afterprint', cleanup)
    window.addEventListener('hashchange', cleanup)
    // Đo với chiều rộng vùng in sau khi phông KaTeX đã nạp để công thức dài không bị cắt.
    await new Promise((resolve) => requestAnimationFrame(resolve))
    await document.fonts.ready
    for (const formula of book.querySelectorAll('.katex-display .katex-html')) {
      const width = formula.closest('.katex-display').clientWidth
      if (width && formula.scrollWidth > width) formula.style.fontSize = (width / formula.scrollWidth * 98) + '%'
    }
    if (book.isConnected) printDocument()
  } catch (e) {
    cleanup()
    if (!ac.signal.aborted) notice(t('Chưa xuất được môn học'), t(e.message))
  } finally {
    window.removeEventListener('hashchange', cancel)
    progress.remove()
  }
}

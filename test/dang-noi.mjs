import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core')
const browser = await chromium.launch({ channel: 'chrome' })
try {
  const p = await browser.newPage()
  await p.addInitScript(() => {
    localStorage.setItem('studydocs-pill', 'on')
    // Giữ cả lỗi chỉ loé lên một nhịp và lỗi trước khi tải lại trang.
    new MutationObserver(records => {
      if (!sessionStorage.watchJoin) return
      const bad = document.querySelector('.bad, [role="alert"]')
      if (bad) sessionStorage.joinError = bad.outerHTML
      for (const r of records) {
        if ((r.attributeName === 'class' && /\bbad\b/.test(r.oldValue)) ||
            (r.attributeName === 'role' && r.oldValue === 'alert')) sessionStorage.joinError ||= r.oldValue
      }
    }).observe(document, { subtree: true, childList: true, attributeFilter: ['class', 'role'], attributeOldValue: true })
  })
  await p.goto('http://127.0.0.1:4587/')
  await p.fill('#name', 'Khách')
  await p.keyboard.press('Enter')
  await p.click('nav a[href="#/room"]')
  await p.click('[data-a=scan]')
  await p.evaluate(() => { sessionStorage.watchJoin = '1' })
  await p.click('[data-join]')
  const connecting = 'Đang nối tới bus giả lập…'
  const wait = (selector, hasText) => p.locator(selector).filter({ hasText }).waitFor({ timeout: 9000 })
  await wait('#room', connecting)
  await p.reload()
  await wait('#room', connecting)
  await p.evaluate(() => { location.hash = '#/' })
  await wait('#pill', 'Đang nối…')
  await p.evaluate(() => { location.hash = '#/d/thu-noi' })
  await p.locator('#status').filter({ hasText: connecting }).waitFor({ state: 'attached', timeout: 9000 })
  await p.evaluate(() => { location.hash = '#/room' })
  await p.waitForSelector('#room.ok', { timeout: 10000 })
  assert.equal(await p.evaluate(() => {
    delete sessionStorage.watchJoin
    return sessionStorage.joinError
  }), undefined)
  assert.ok((await fetch('http://127.0.0.1:4586/api/leave', { method: 'POST' })).ok)
  await wait('#room.bad', 'Mất Bluetooth với chủ phòng')
  await p.evaluate(() => { location.hash = '#/' })
  await wait('#pill.bad', 'mất kết nối')
  console.log('OK đang nối, tải lại, vào phòng và mất kết nối')
} finally { await browser.close() }

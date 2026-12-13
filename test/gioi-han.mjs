import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core')
const browser = await chromium.launch({ channel: 'chrome' })
const url = i => 'http://127.0.0.1:' + (4580 + i)
const open = async (i, protocol) => {
  const p = await browser.newPage()
  // Giả lập bản khác ngay trước khi khách web tính CRC và chia mẩu.
  if (protocol !== undefined) await p.addInitScript(version => {
    const stringify = JSON.stringify
    JSON.stringify = (value, ...args) => {
      if (value?.t === 'hello' && value.mtu) value = { ...value, protocol: version ?? undefined }
      return stringify(value, ...args)
    }
  }, protocol)
  await p.goto(i === 'web' ? pathToFileURL('dist/StudyDocs.html').href + '?bus=ws://127.0.0.1:4580/busdebug' : url(i))
  await p.fill('#name', 'May ' + i)
  await p.keyboard.press('Enter')
  await p.click('nav a[href="#/room"]')
  if (i === 'web') await p.click('[data-a=ble]')
  else if (i) { await p.click('[data-a=scan]'); await p.click('[data-join]') }
  return p
}
const room = (p, text) => p.locator('#room').filter({ hasText: text }).waitFor()
try {
  const h = await open(0)
  await room(h, '1/3 người')
  for (const version of [4, null]) {
    const old = await open('web', version)
    await room(old, 'Phòng này dùng bản StudyDocs khác. Mọi người cần cùng một bản (tải ở trang Releases).')
    await old.click('#settings'); await old.selectOption('#lang', 'en')
    await room(old, 'This room uses a different version of StudyDocs. Everyone needs the same version (download it from the Releases page).')
    const { status } = await (await fetch(url(0) + '/api/info')).json()
    assert.equal(status.connections, 0)
    assert.equal(status.people, 1)
    await old.close()
  }
  const same = await open('web')
  await room(h, '2/3 người')
  await same.close()
  await room(h, '1/3 người')
  console.log('OK khác hoặc thiếu phiên bản bị từ chối song ngữ, cùng phiên bản vào được')
  const a = await open(1); const b = await open(2)
  await room(h, '3/3 người')
  assert.equal(await h.textContent('#connections'), 'Đang giữ 2 kết nối Bluetooth')
  const c = await open(3); const web = await open('web')
  for (const p of [c, web]) await room(p, 'Phòng đã đầy (3/3 người). Nhờ ai đó rời phòng hoặc mở phòng khác.')
  await web.click('#settings'); await web.selectOption('#lang', 'en')
  await room(web, 'This room is full (3/3). Ask someone to leave or open another room.')
  for (const p of [a, b]) {
    await p.evaluate(() => { location.hash = '#/d/thu-tran' })
    await p.waitForSelector('#status.ok', { state: 'attached' })
  }
  for (const [from, to, word] of [[a, b, 'alpha'], [b, a, 'beta']]) {
    await from.click('.prose'); await from.keyboard.type(word)
    await to.locator('.prose').filter({ hasText: word }).waitFor()
  }
  await b.evaluate(() => { location.hash = '#/room' })
  await b.click('[data-a=leave]'); await room(h, '2/3 người')
  await h.waitForTimeout(4500)
  assert.equal(await h.textContent('#connections'), 'Đang giữ 1 kết nối Bluetooth')
  assert.match(await c.textContent('#room'), /đã đầy/)
  assert.match(await web.textContent('#room'), /room is full/)
  const d = await open(5)
  await d.locator('dialog').filter({ hasText: 'Máy chủ phòng không nhận thêm kết nối Bluetooth, có thể card đã hết chỗ. Thử lại gần hơn hoặc nhờ ai đó rời phòng.' }).waitFor()
  await d.keyboard.press('Escape')
  await d.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => { window.copiedLog = text } } }))
  await d.click('[data-a=copy-log]')
  await d.waitForFunction(() => !!window.copiedLog)
  const report = await d.evaluate(() => window.copiedLog)
  assert.match(report, /Bluetooth không nhận kết nối/)
  assert.doesNotMatch(report, /503|busdebug|127\.0\.0\.1|full /)
  const info = await (await fetch(url(4) + '/api/info')).json()
  assert.equal(info.status.people, 1)
  assert.equal(info.status.connections, 0)
  await h.click('[data-a=leave]'); await h.click('[data-a=host]')
  assert.equal(await h.inputValue('dialog select[name=limit]'), '3')
  assert.equal(await h.locator('dialog select[name=limit] option').count(), 23)
  await h.selectOption('dialog select[name=limit]', '2')
  await h.fill('dialog input[name=password]', 'secret-password')
  await h.keyboard.press('Enter'); await room(h, '1/2 người')
  console.log('OK trần tổng, không tự vào lại, hai khách vẫn gõ chung, lỗi card và chọn trần')
} finally { await browser.close() }

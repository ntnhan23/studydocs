import { esc, hex, initial } from './util.js'
import { prefs, t } from './prefs.js'
import { calm, play } from './motion.js'

const systems = new Map(Object.entries({ windows: 'Windows', linux: 'Linux', macos: 'macOS', mac: 'macOS', android: 'Android', iphone: 'iOS', ipad: 'iPadOS', ios: 'iOS' }))

// Chọn màu chữ có độ tương phản cao hơn trên màu đại diện.
function lettering (color) {
  const [r, g, b] = color.slice(1).match(/../g).map(pair => {
    const v = parseInt(pair, 16) / 255
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? '#000' : '#fff'
}

function diagram (nodes, me) {
  // Cha đứng trước con trong dữ liệu. Duyệt từng tầng theo thứ tự cha để nét không cắt nhau.
  for (const node of nodes.slice(1)) {
    const siblings = nodes[node.parent].children
    node.slot = siblings.length
    siblings.push(node)
  }
  const levels = [[nodes[0]]]
  for (const level of levels) {
    const next = level.flatMap(node => node.children)
    if (next.length) levels.push(next)
  }
  const width = Math.max(...levels.map(level => level.length)) * 158 + 8
  const height = levels.length * 126 - 34
  const edges = []; const cards = []; const descriptions = []
  levels.forEach((level, depth) => level.forEach((node, i) => {
    const { id, name, color, ping, os } = node
    const x = Math.round(width * (i + 0.5) / level.length)
    node.x = x
    const y = 20 + depth * 126
    const label = id === me ? t('{name} (bạn)', { name }) : name
    const layer = t('Tầng {n}', { n: depth })
    const count = t('Số con: {n}', { n: node.children.length })
    let description = [label, t('Chủ phòng'), layer].join(', ')
    if (depth) {
      const parent = nodes[node.parent]
      description = t('{name} nối qua {parent}, tầng {depth}', { name: label, parent: parent.name, depth })
      // Tách các đầu nét dưới thẻ cha để nhìn rõ từng nhánh khi chiếu.
      const start = parent.x + Math.round(108 * ((node.slot + 0.5) / parent.children.length - 0.5))
      edges.push(`<path class="map-edge" data-child="${id}" data-parent="${parent.id}" d="M${start} ${y - 66} C${start} ${y - 43} ${x} ${y - 48} ${x} ${y - 24} V${y}"/>`)
      if (ping != null) {
        const ms = t('{n} ms', { n: (ping / 10).toLocaleString(prefs.locale, { maximumFractionDigits: 1 }) })
        description += ', ' + ms
        edges.push(`<text class="map-ms" x="${x}" y="${y - 12}" text-anchor="middle">${esc(ms)}</text>`)
      }
    }
    description += ', ' + count
    if (os) description += ', ' + os
    descriptions.push(`<li>${esc(description)}</li>`)
    cards.push(`<g class="map-node${id === me ? ' map-self' : ''}" data-node="${id}" transform="translate(${x} ${y})">
      <title>${esc(description)}</title>
      <rect x="-68" y="3" width="142" height="60" rx="10" fill="var(--ink)"/>
      <rect class="map-card" x="-71" width="142" height="60" rx="10"/>
      <circle cx="-48" cy="20" r="14" fill="${color}" stroke="currentColor" stroke-width="2"/>
      <text class="map-initial" x="-48" y="27" text-anchor="middle" fill="${lettering(color)}">${esc(initial(name))}</text>
      <text class="map-name" x="-26" y="27">${esc(name)}</text>
      <text class="map-level" x="-61" y="51">${esc(layer)}</text>
      <text class="map-count" text-anchor="end" x="61" y="51">${esc(count)}</text>
      ${depth ? '' : '<path class="map-star" transform="translate(54 0) rotate(9)" d="M0 -15 L5 -5 16 -4 8 4 10 15 0 9 -10 14 -8 3 -15 -5 -5 -6 Z"/>'}
    </g>`)
  }))
  return `<svg aria-hidden="true" viewBox="0 0 ${width} ${height}" style="min-width:${width * 0.88}px;max-width:${width * 1.15}px">${edges.join('')}${cards.join('')}</svg>
    <ul class="map-list">${descriptions.join('')}</ul>`
}

export function roomMap (box) {
  let last = ''; let activity = {}
  return (s, users) => {
    const joined = s.role === 'host' || s.connected
    const rows = joined ? s.roomMap || [] : []
    if (rows.length < 2 || !rows.some(row => row[0] === s.node)) {
      const hint = !joined ? t('Tạo phòng hoặc vào phòng để xem sơ đồ kết nối.')
        : s.connected || s.total > 1 ? t('Đang chờ thông tin đường nối từ các máy trong phòng.') : t('Mời một bạn vào phòng để xem đường nối giữa các máy.')
      if (box.textContent !== hint) box.textContent = hint
      last = ''; activity = {}
      return
    }
    const nodes = rows.map(([id, machine, parent, ping, system]) => {
      const person = users.get(id)
      const color = hex(typeof person?.color === 'string' ? person.color : '')
      const os = systems.get(system?.toLowerCase())
      return { id, parent, ping, os, name: person?.name?.slice(0, 40) || machine || t('Máy không tên'), color, children: [] }
    })
    const key = JSON.stringify([s.node, nodes])
    if (key !== last) {
      box.innerHTML = diagram(nodes, s.node)
      const width = box.querySelector('svg').viewBox.baseVal.width
      box.closest('.wrap').style.setProperty('--map-width', Math.max(960, width + 108) + 'px')
      // Giữ tên đầy đủ trong title và danh sách đọc, cắt theo bề rộng chữ thật.
      const labels = [...box.querySelectorAll('.map-name')].map(el => [el, el.textContent])
      const fit = () => {
        for (const [el, name] of labels) {
          el.textContent = name
          if (el.getComputedTextLength() <= 86) continue
          const chars = [...name]
          let lo = 0; let hi = chars.length
          while (lo + 1 < hi) {
            const mid = (lo + hi) >> 1
            el.textContent = chars.slice(0, mid).join('') + '…'
            if (el.getComputedTextLength() <= 86) lo = mid
            else hi = mid
          }
          el.textContent = chars.slice(0, lo).join('') + '…'
        }
      }
      fit()
      if (document.fonts.status === 'loading') document.fonts.ready.then(() => { if (last === key) fit() })
      if (!last) {
        const own = box.querySelector('.map-self').getBoundingClientRect()
        box.scrollLeft += own.left + own.width / 2 - box.getBoundingClientRect().left - box.clientWidth / 2
      }
      last = key
    }
    if (!calm()) {
      for (const edge of box.querySelectorAll('.map-edge')) {
        const id = edge.dataset.child
        if (activity[id] != null && s.activity?.[id] > activity[id]) {
          play(edge, [{ opacity: 1 }, { opacity: 0.25 }, { opacity: 1 }], { duration: 280 })
        }
      }
    }
    activity = s.activity || {}
  }
}

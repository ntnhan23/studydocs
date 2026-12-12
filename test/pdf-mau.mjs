/// PDF viết tay: mỗi phần tử là thân một đối tượng (chuỗi, hoặc [từ điển, dữ liệu]); đối tượng 1 là Catalog
export function rawPdf (objs, trailer = '') {
  const parts = [Buffer.from('%PDF-1.7\n')]; const at = []; let n = parts[0].length; const add = (b) => { b = Buffer.isBuffer(b) ? b : Buffer.from(b, 'latin1'); parts.push(b); n += b.length }
  objs.forEach((o, i) => { at.push(n); add(`${i + 1} 0 obj\n`); if (Array.isArray(o)) { const d = Buffer.from(o[1], 'latin1'); add(`<<${o[0]}/Length ${d.length}>>\nstream\n`); add(d); add('\nendstream') } else add(o); add('\nendobj\n') })
  const x = n; add(`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((a) => String(a).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<</Size ${objs.length + 1}/Root 1 0 R${trailer}>>\nstartxref\n${x}\n%%EOF`); return Buffer.concat(parts)
}

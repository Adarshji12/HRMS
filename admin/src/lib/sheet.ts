/* Spreadsheet export without a library: CSV, and a real .xlsx (Office Open
 * XML in an uncompressed zip). Numbers go out as numbers so Excel can sum
 * them; everything else as text. */

export type Cell = string | number | null | undefined

function save(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** CSV with a BOM, so Excel reads ₹ and other non-ASCII text correctly. */
export function downloadCsv(filename: string, header: string[], rows: Cell[][]) {
  const esc = (v: Cell) => {
    const s = v == null ? '' : String(v)
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  const text = [header, ...rows].map((r) => r.map(esc).join(',')).join('\r\n')
  save(new Blob(['﻿' + text], { type: 'text/csv;charset=utf-8' }), filename)
}

// --- xlsx ------------------------------------------------------------------

const CRC = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

function crc32(data: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < data.length; i++) c = CRC[(c ^ data[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/** A zip with every entry stored (no compression) — all xlsx needs. */
function zip(files: { name: string; data: string }[]): Blob {
  const enc = new TextEncoder()
  const parts: Uint8Array[] = []
  const central: Uint8Array[] = []
  let offset = 0
  for (const f of files) {
    const name = enc.encode(f.name)
    const data = enc.encode(f.data)
    const crc = crc32(data)
    const local = new DataView(new ArrayBuffer(30))
    local.setUint32(0, 0x04034b50, true)
    local.setUint16(4, 20, true)
    local.setUint16(6, 0x0800, true) // UTF-8 names
    local.setUint32(14, crc, true)
    local.setUint32(18, data.length, true)
    local.setUint32(22, data.length, true)
    local.setUint16(26, name.length, true)
    parts.push(new Uint8Array(local.buffer), name, data)
    const dir = new DataView(new ArrayBuffer(46))
    dir.setUint32(0, 0x02014b50, true)
    dir.setUint16(4, 20, true)
    dir.setUint16(6, 20, true)
    dir.setUint16(8, 0x0800, true)
    dir.setUint32(16, crc, true)
    dir.setUint32(20, data.length, true)
    dir.setUint32(24, data.length, true)
    dir.setUint16(28, name.length, true)
    dir.setUint32(42, offset, true)
    central.push(new Uint8Array(dir.buffer), name)
    offset += 30 + name.length + data.length
  }
  const size = central.reduce((n, p) => n + p.length, 0)
  const end = new DataView(new ArrayBuffer(22))
  end.setUint32(0, 0x06054b50, true)
  end.setUint16(8, files.length, true)
  end.setUint16(10, files.length, true)
  end.setUint32(12, size, true)
  end.setUint32(16, offset, true)
  const blobParts = [...parts, ...central, new Uint8Array(end.buffer)].map((p) => p.buffer as ArrayBuffer)
  return new Blob(blobParts, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
}

const xml = (s: string) => s.replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]!))
  // Control characters are not allowed in XML.
  // eslint-disable-next-line no-control-regex
  .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '')

function col(i: number): string {
  let s = ''
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s
  return s
}

/** One sheet: a bold, frozen header row, then the rows. `money` marks the
 *  columns shown with two decimals and thousands separators. */
export function downloadXlsx(filename: string, sheet: string, header: string[], rows: Cell[][], money: number[] = [],
  opts: { minWidth?: number; asText?: boolean; filter?: boolean } = {}) {
  /* asText: every column is formatted as Text, so what is typed in later stays as typed
     (a date stays 18-12-2026, a serial 0012 keeps its zeros). Used for import templates. */
  const textStyle = opts.asText ? 3 : 0
  const widths = opts.minWidth === undefined
    ? header.map((h, c) => Math.min(48, Math.max(h.length, ...rows.map((r) => String(r[c] ?? '').length)) + 2))
    : header.map((h, c) => Math.min(48, Math.max(opts.minWidth ?? 0, h.length + 4, ...rows.map((r) => String(r[c] ?? '').length + 2))))
  const cell = (v: Cell, r: number, c: number, style = textStyle) => {
    const ref = `${col(c)}${r}`
    if (typeof v === 'number' && Number.isFinite(v)) return `<c r="${ref}" s="${money.includes(c) ? 2 : style}"><v>${v}</v></c>`
    if (v == null || v === '') return ''
    return `<c r="${ref}" t="inlineStr" s="${style}"><is><t xml:space="preserve">${xml(String(v))}</t></is></c>`
  }
  const sheetXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
    + '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'
    + `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"${textStyle ? ` style="${textStyle}"` : ''}/>`).join('')}</cols>`
    + '<sheetData>'
    + `<row r="1">${header.map((h, c) => cell(h, 1, c, 1)).join('')}</row>`
    + rows.map((r, i) => `<row r="${i + 2}">${r.map((v, c) => cell(v, i + 2, c)).join('')}</row>`).join('')
    + '</sheetData>'
    + (rows.length && opts.filter !== false ? `<autoFilter ref="A1:${col(header.length - 1)}${rows.length + 1}"/>` : '')
    + '</worksheet>'
  const files = [
    { name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>' },
    { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
    { name: 'xl/workbook.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${xml(sheet.slice(0, 31))}" sheetId="1" r:id="rId1"/></sheets>${rows.length && opts.filter !== false ? `<definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">'${xml(sheet.slice(0, 31))}'!$A$1:$${col(header.length - 1)}$${rows.length + 1}</definedName></definedNames>` : ''}</workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>' },
    { name: 'xl/styles.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.00"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE8EEF5"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>' },
    { name: 'xl/worksheets/sheet1.xml', data: sheetXml },
  ]
  save(zip(files), filename)
}

// --- reading an .xlsx ----------------------------------------------------------

/** The XML files of a zip, by name. Stored and deflated entries: what Excel writes. */
async function unzip(buf: ArrayBuffer): Promise<Map<string, string>> {
  const v = new DataView(buf)
  let end = -1
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 65557); i--) {
    if (v.getUint32(i, true) === 0x06054b50) { end = i; break }
  }
  if (end < 0) throw new Error('That is not an Excel (.xlsx) file.')
  const count = v.getUint16(end + 10, true)
  let at = v.getUint32(end + 16, true)
  const dec = new TextDecoder()
  const out = new Map<string, string>()
  for (let n = 0; n < count; n++) {
    if (v.getUint32(at, true) !== 0x02014b50) break
    const method = v.getUint16(at + 10, true)
    const size = v.getUint32(at + 20, true)
    const nameLen = v.getUint16(at + 28, true)
    const extraLen = v.getUint16(at + 30, true)
    const commentLen = v.getUint16(at + 32, true)
    const local = v.getUint32(at + 42, true)
    const name = dec.decode(new Uint8Array(buf, at + 46, nameLen))
    at += 46 + nameLen + extraLen + commentLen
    if (!name.endsWith('.xml') && !name.endsWith('.rels')) continue
    const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true)
    const raw = new Uint8Array(buf, start, size)
    if (method === 0) out.set(name, dec.decode(raw))
    else if (method === 8) {
      const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
      out.set(name, await new Response(stream).text())
    }
  }
  return out
}

const XML_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const BUILTIN_DATES = new Set([14, 15, 16, 17, 22, 45, 46, 47])

/** The first sheet of an .xlsx as rows of text, the way a CSV would give them. Dates come out as YYYY-MM-DD. */
export async function readXlsx(file: File): Promise<string[][]> {
  const files = await unzip(await file.arrayBuffer())
  const parse = (name: string) => {
    const text = files.get(name)
    return text ? new DOMParser().parseFromString(text, 'application/xml') : null
  }
  const all = (doc: Document | Element | null | undefined, tag: string) => (doc ? [...doc.getElementsByTagNameNS(XML_NS, tag)] : [])
  const shared = all(parse('xl/sharedStrings.xml'), 'si').map((si) => all(si, 't').map((t) => t.textContent ?? '').join(''))
  // Which cell styles are dates, so a typed date is not read as a day count.
  const styles = parse('xl/styles.xml')
  const custom = new Map(all(styles, 'numFmt').map((f) => [Number(f.getAttribute('numFmtId')), f.getAttribute('formatCode') ?? '']))
  const isDateFmt = (id: number) => BUILTIN_DATES.has(id)
    || (custom.has(id) && /[dmy]/i.test((custom.get(id) ?? '').replace(/"[^"]*"|\[[^\]]*\]/g, '')))
  const dateStyle = all(all(styles, 'cellXfs')[0], 'xf').map((xf) => isDateFmt(Number(xf.getAttribute('numFmtId') ?? 0)))
  // The first sheet in the workbook's order.
  const rid = all(parse('xl/workbook.xml'), 'sheet')[0]?.getAttributeNS(REL_NS, 'id')
  const rels = parse('xl/_rels/workbook.xml.rels')
  const target = rels ? [...rels.getElementsByTagName('Relationship')].find((r) => r.getAttribute('Id') === rid)?.getAttribute('Target') : null
  const path = target ? (target.startsWith('/') ? target.slice(1) : `xl/${target}`) : 'xl/worksheets/sheet1.xml'
  const sheet = parse(path)
  if (!sheet) throw new Error('That Excel file has no sheet to read.')
  const colOf = (ref: string) => { let n = 0; for (const ch of ref.replace(/\d+$/, '')) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1 }
  const rows: string[][] = []
  for (const row of all(sheet, 'row')) {
    const r = Number(row.getAttribute('r') ?? rows.length + 1) - 1
    const line: string[] = []
    for (const c of all(row, 'c')) {
      const type = c.getAttribute('t')
      const v = all(c, 'v')[0]?.textContent ?? ''
      let text = v
      if (type === 's') text = shared[Number(v)] ?? ''
      else if (type === 'inlineStr') text = all(c, 't').map((t) => t.textContent ?? '').join('')
      else if (type !== 'str' && type !== 'b' && v !== '' && dateStyle[Number(c.getAttribute('s') ?? 0)]) {
        text = new Date(Date.UTC(1899, 11, 30) + Math.round(Number(v) * 86400000)).toISOString().slice(0, 10)
      }
      line[colOf(c.getAttribute('r') ?? '')] = text
    }
    rows[r] = Array.from(line, (x) => x ?? '')
  }
  return Array.from(rows, (x) => x ?? [])
}


/** An import template as Excel: sized, text-formatted columns, a bold header. A CSV-style ="0012" cell is written as 0012. */
export function downloadTemplate(filename: string, header: string[], rows: Cell[][]) {
  const clean = rows.map((r) => r.map((c) => (typeof c === 'string' ? c.replace(/^="(.*)"$/, '$1') : c)))
  downloadXlsx(filename.replace(/\.csv$/i, '') + (/\.xlsx$/i.test(filename) ? '' : '.xlsx'), 'Template', header, clean, [],
    { minWidth: 16, asText: true, filter: false })
}

/** An import file as rows of cells: an .xlsx through readXlsx, anything else as CSV split by `split`. Blank rows are dropped. */
export async function readTable(file: File, split: (line: string) => string[]): Promise<string[][]> {
  if (/\.xlsx$/i.test(file.name)) return (await readXlsx(file)).filter((r) => r.some((c) => (c ?? '').trim()))
  return (await file.text()).replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim()).map(split)
}

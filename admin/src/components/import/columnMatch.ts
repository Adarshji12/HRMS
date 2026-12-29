/* Match columns: the logic behind every import's "which column of the file is which field" step.
 *
 * A company's own spreadsheet rarely looks like our template: City may be the fifth column and
 * called "Town", the mobile may be "Contact No". The import reads the file, finds its header row,
 * suggests a match from the headers (the field's label, its key, its aliases, and common other
 * names for the same thing), and remembers what the person matched for the next file with the
 * same headers. The UI is ./MatchColumns.tsx; Employees does the same on the server. */

import { readXlsx } from '../../lib/sheet'

export interface MatchField {
  key: string
  label: string
  /** Section on the Match columns step; fields without one share a single section. */
  group?: string
  /** The import cannot go on without a column for it. */
  required?: boolean
  help?: string
  /** Other headers that mean this field, e.g. ['lead source'] for Source. */
  aliases?: string[]
}

export interface FileColumn {
  index: number
  header: string
  letter: string
  samples: string[]
}

/** field key → the file's column, counted from 0. */
export type Mapping = Record<string, number>

/** One data row of the file, read the way it was matched: its sheet line and its values by field key. */
export interface ImportRecord {
  row: number
  values: Record<string, string>
}

export interface ReadFile {
  table: string[][]
  headerAt: number
  columns: FileColumn[]
  /** Data rows under the header with anything in them. */
  rows: number
}

export const norm = (h: unknown) => String(h ?? '').toLowerCase().replace(/\(.*?\)/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim()

export function letter(i: number): string {
  let s = ''
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s
  return s
}

/* Words that mean the same thing in the sheets people bring. A header and a field match when they
   are in the same group, e.g. "Contact No" in a file and a field labelled Mobile. */
const SAME: string[][] = [
  ['name', 'full name', 'customer name', 'party name', 'client name', 'lead name', 'person name', 'naam'],
  ['mobile', 'mobile no', 'mobile number', 'mob', 'mob no', 'phone', 'phone no', 'phone number', 'contact no',
    'contact number', 'cell', 'cell no', 'telephone', 'tel'],
  ['whatsapp', 'whatsapp no', 'whatsapp number', 'wa', 'wa no'],
  ['email', 'e mail', 'email id', 'e mail id', 'mail', 'mail id', 'email address'],
  ['company', 'company name', 'firm', 'firm name', 'organisation', 'organization', 'business', 'business name'],
  ['city', 'town', 'shahar', 'nagar', 'city name'],
  ['state', 'province', 'pradesh', 'rajya', 'state name'],
  ['pincode', 'pin', 'pin code', 'zip', 'zip code', 'postal code', 'postcode'],
  ['address', 'full address', 'addr', 'address line', 'address 1'],
  ['gstin', 'gst', 'gst no', 'gst number', 'gstin no', 'gstin number'],
  ['pan', 'pan no', 'pan number', 'pan card'],
  ['notes', 'note', 'remarks', 'remark', 'comments', 'comment'],
  ['source', 'lead source'],
  ['owner', 'lead owner', 'assigned to', 'salesperson', 'sales person', 'sales executive'],
  ['industry', 'industry type', 'industry vertical', 'vertical'],
  ['status', 'current status'],
  ['qty', 'quantity', 'nos', 'no of units'],
  ['rate', 'price', 'unit price', 'unit rate'],
  ['mrp', 'max retail price'],
  ['unit', 'uom', 'units', 'unit of measure'],
  ['hsn', 'hsn code', 'hsn sac', 'hsn sac code', 'sac'],
  ['serial number', 'serial no', 'serial', 'sl no', 's no', 'srl no'],
  ['part number', 'part no', 'part code'],
  ['barcode', 'bar code', 'ean'],
  ['code', 'id', 'item code', 'sku', 'reference', 'reference sku', 'ref', 'ref no', 'product code'],
  ['item name', 'item', 'product name', 'product', 'material', 'material name', 'spare name'],
  ['sale price', 'selling price', 'sales price', 'sale rate', 'selling rate'],
  ['cost', 'cost price', 'purchase price', 'purchase rate', 'buying price'],
  ['description', 'desc', 'details', 'item description'],
  ['date', 'dated'],
  ['contact person', 'contact name', 'person'],
]
const GROUP_OF = new Map<string, number>()
SAME.forEach((g, i) => g.forEach((w) => GROUP_OF.set(norm(w), i)))

const candidates = (f: MatchField) =>
  [f.label, f.key, f.key.replace(/_/g, ' '), ...(f.aliases ?? [])].map(norm).filter(Boolean)

/** How well a header names a field: 3 exact, 2 the same group of words, 0 not at all. */
function score(header: string, f: MatchField): number {
  const h = norm(header)
  if (!h) return 0
  const own = candidates(f)
  if (own.includes(h)) return 3
  const g = GROUP_OF.get(h)
  if (g !== undefined && own.some((c) => GROUP_OF.get(c) === g)) return 2
  return 0
}

/** The header row: of the first ten, the one most of whose cells name a field; else the first with two cells filled. */
export function headerRow(table: string[][], fields: MatchField[]): number {
  let best = -1
  let hits = 0
  table.slice(0, 10).forEach((row, i) => {
    const n = row.filter((h) => fields.some((f) => score(h, f) > 0)).length
    if (n > hits) { best = i; hits = n }
  })
  if (best >= 0) return best
  const filled = table.slice(0, 10).findIndex((row) => row.filter((c) => (c ?? '').trim()).length >= 2)
  return filled >= 0 ? filled : 0
}

/** Excel's ="0012" (how a template keeps leading zeros) as 0012. */
const unwrap = (v: string) => (v ?? '').trim().replace(/^="(.*)"$/, '$1')

/** One CSV line as cells, honouring quoted cells with commas and doubled quotes. */
export function splitCsv(line: string): string[] {
  const cells: string[] = []
  let cur = ''
  let quoted = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '"') {
      if (quoted && line[i + 1] === '"') { cur += '"'; i++ } else quoted = !quoted
    } else if (ch === ',' && !quoted) { cells.push(cur); cur = '' } else cur += ch
  }
  cells.push(cur)
  return cells
}

/** A spreadsheet as rows of cells: .xlsx through readXlsx, else CSV. */
export async function readSheet(file: File, split: (line: string) => string[] = splitCsv): Promise<string[][]> {
  if (!/\.(csv|xlsx)$/i.test(file.name)) throw new Error('Choose an Excel (.xlsx) or .csv file.')
  const table = /\.xlsx$/i.test(file.name)
    ? await readXlsx(file)
    : (await file.text()).replace(/^\uFEFF/, '').split(/\r?\n/).map(split)
  return table.map((r) => r.map(unwrap))
}

/** The file's columns, a few values from each, and how many rows it has. */
export function readColumns(table: string[][], fields: MatchField[]): ReadFile {
  if (!table.some((r) => r.some((c) => c))) throw new Error('The file is empty.')
  const headerAt = headerRow(table, fields)
  const header = table[headerAt] ?? []
  const body = table.slice(headerAt + 1).filter((r) => r.some((c) => c))
  if (!body.length) throw new Error('That file has a header but no rows.')
  const width = Math.max(header.length, ...body.slice(0, 200).map((r) => r.length))
  const columns: FileColumn[] = []
  for (let i = 0; i < width; i++) {
    const title = (header[i] ?? '').trim()
    const samples: string[] = []
    for (const r of body) {
      const v = (r[i] ?? '').trim()
      if (v) samples.push(v.slice(0, 80))
      if (samples.length === 3) break
    }
    if (title || samples.length) columns.push({ index: i, header: title || `Column ${letter(i)}`, letter: letter(i), samples })
  }
  return { table, headerAt, columns, rows: body.length }
}

/** The match suggested from the headers: the best-named column for each field, each column used once. */
export function suggest(fields: MatchField[], columns: FileColumn[]): Mapping {
  const pairs: Array<{ key: string; index: number; s: number }> = []
  for (const f of fields) for (const c of columns) {
    const s = score(c.header, f)
    if (s) pairs.push({ key: f.key, index: c.index, s })
  }
  pairs.sort((a, b) => b.s - a.s)
  const out: Mapping = {}
  const used = new Set<number>()
  for (const p of pairs) {
    if (out[p.key] !== undefined || used.has(p.index)) continue
    out[p.key] = p.index
    used.add(p.index)
  }
  return out
}

/* What the person matched before, by import and header: the next file with the same headers opens matched. */
const memoryKey = (id: string) => `import-columns:${id}`
function recall(id: string): Record<string, string> {
  try {
    const v = JSON.parse(localStorage.getItem(memoryKey(id)) ?? '{}')
    return v && typeof v === 'object' ? v : {}
  } catch {
    return {}
  }
}
export function remember(id: string, columns: FileColumn[], mapping: Mapping) {
  const memory = recall(id)
  for (const [key, index] of Object.entries(mapping)) {
    const col = columns.find((c) => c.index === index)
    if (col && !/^Column [A-Z]+$/.test(col.header)) memory[norm(col.header)] = key
  }
  try { localStorage.setItem(memoryKey(id), JSON.stringify(memory)) } catch { /* private mode: just not remembered */ }
}

/** Where the Match columns step starts: what was matched before for these headers, then the suggestion. */
export function startingMatch(id: string, fields: MatchField[], columns: FileColumn[], suggested?: Mapping): Mapping {
  const known = new Set(fields.map((f) => f.key))
  const memory = recall(id)
  const out: Mapping = {}
  for (const col of columns) {
    const key = memory[norm(col.header)]
    if (key && known.has(key) && out[key] === undefined) out[key] = col.index
  }
  const used = new Set(Object.values(out))
  for (const [key, index] of Object.entries(suggested ?? suggest(fields, columns))) {
    if (out[key] === undefined && !used.has(index) && known.has(key)) { out[key] = index; used.add(index) }
  }
  return out
}

/** Required fields with no column. `covered` names a field that stands in for another (Full name for First name). */
export function missingRequired(fields: MatchField[], mapping: Mapping, covered: Record<string, string> = {}): string[] {
  return fields
    .filter((f) => f.required && mapping[f.key] === undefined && !(covered[f.key] && mapping[covered[f.key]] !== undefined))
    .map((f) => f.label)
}

/** The file's data rows, by field key, as matched. Blank rows are left out. */
export function recordsOf(file: ReadFile, mapping: Mapping): ImportRecord[] {
  const out: ImportRecord[] = []
  file.table.slice(file.headerAt + 1).forEach((cells, i) => {
    const values: Record<string, string> = {}
    for (const [key, index] of Object.entries(mapping)) values[key] = (cells[index] ?? '').trim()
    if (Object.values(values).some((v) => v)) out.push({ row: file.headerAt + i + 2, values })
  })
  return out
}

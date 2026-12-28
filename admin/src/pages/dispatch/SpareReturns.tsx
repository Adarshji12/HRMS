/* Dispatch Management → Return Detail: the "Faulty Spare Return details" sheet as a list,
 * laid out like Dispatch Detail — search and "Return" on top, the sheet's columns below.
 * "Return" (or Edit on a row) opens the entry form in a popup.
 *
 * Its own register (/erp/spare-returns). Every field is optional, as on the sheet. The two
 * ageing columns are worked out by the server: days since booking, and days since handover. */

import { useState } from 'react'
import '../../styles/crm.css'
import { useQuery } from '../../lib/useQuery'
import { EmptyState, ErrorNote, Loading } from '../../components/ui'
import { IconBriefcase, IconCheck, IconEdit, IconPlus, IconReturn, IconSearch, IconTrash } from '../../components/Icons'
import { ColumnSettings, useColumns } from '../../components/ViewSettings'
import { RowMenu } from '../../components/RowMenu'
import ImportExport, { type IoColumn } from '../../components/ImportExport'
import { erp, type SpareDispatch, type SpareReturn } from '../erp/api'
import { crm } from '../crm/api'
import { DateText, Dialog, Field, useRun } from '../erp/parts'
import { cells, heads, type Col } from '../erp/listColumns'
import { Pager, usePaged } from '../../components/Pager'
import { useGridKeys } from '../masters/SpareDispatches'
import { itemsOf, PickBox } from './PickBox'
import { DEMO, FormFieldsButton, useFormColumns, useFormFields, useFormIo } from './formFields'
import type { FieldDef } from '../../components/ViewSettings'

const MODE: Record<string, string> = { courier: 'Courier', by_hand: 'By Hand' }
/** Whether the faulty spare is waiting to be picked up or has been. */
const COLLECT: Record<string, string> = { ready: 'Ready to collect', collected: 'Collected' }
const collectPill = (v: string | null) => v
  ? <span className={`spr-status is-${v}`}>{COLLECT[v] ?? v}</span>
  : '—'

const text = (v: string | null) => v || '—'
const days = (n: number | null) => (n === null ? '—' : `${n} ${n === 1 ? 'day' : 'days'}`)

const ALL_COLUMNS: Array<Col<SpareReturn>> = [
  { key: 'dc_number', label: 'D.C Number', td: (r) => text(r.dc_number) },
  { key: 'pickup_challan', label: 'Pick Up Challan', td: (r) => text(r.pickup_challan) },
  { key: 'collect_status', label: 'Status', td: (r) => collectPill(r.collect_status) },
  { key: 'rma_no', label: 'RMA No', td: (r) => text(r.rma_no) },
  { key: 'incident_id', label: 'Incident ID', td: (r) => text(r.incident_id) },
  { key: 'company_name', label: 'Company Name', td: (r) => text(r.company_name) },
  { key: 'location', label: 'Location', td: (r) => text(r.location) },
  { key: 'spare_name', label: 'Spare Name', td: (r) => text(r.spare_name) },
  { key: 'part_number', label: 'Part Number', className: 'itl-mono', td: (r) => text(r.part_number) },
  { key: 'spare_description', label: 'Spare Description', title: (r) => r.spare_description || undefined, td: (r) => text(r.spare_description) },
  { key: 'serial_number', label: 'Serial Number', className: 'itl-mono', td: (r) => text(r.serial_number) },
  { key: 'qty', label: 'Qty', thClass: 'crm-num', className: 'crm-num', td: (r) => (r.qty === null ? '—' : String(Number(r.qty))) },
  { key: 'send_mode', label: 'Courier / By Hand', td: (r) => (r.send_mode ? MODE[r.send_mode] : '—') },
  { key: 'docket_no', label: 'Docket Number', td: (r) => text(r.docket_no) },
  { key: 'booking_date', label: 'Booking Date', td: (r) => <DateText iso={r.booking_date} /> },
  { key: 'return_ageing', label: 'Ageing of Returned', thClass: 'crm-num', className: 'crm-num', td: (r) => days(r.return_ageing_days) },
  { key: 'received_by', label: 'Faulty Spare Received Person', td: (r) => text(r.received_by) },
  { key: 'logistics_remarks', label: 'Logistics Remarks', title: (r) => r.logistics_remarks || undefined, td: (r) => text(r.logistics_remarks) },
  { key: 'handover_date', label: 'Handover Date', td: (r) => <DateText iso={r.handover_date} /> },
  { key: 'trc_ageing', label: 'TRC Ageing (Not Yet Returned)', thClass: 'crm-num', className: 'crm-num', td: (r) => days(r.trc_ageing_days) },
]

/* Only the columns needed day to day show at first, so the list fits without scrolling sideways; the rest are a tick away under Columns. */
const SHOWN = new Set(['dc_number', 'pickup_challan', 'collect_status', 'company_name', 'spare_name', 'serial_number', 'qty', 'booking_date'])
const COLUMNS: Array<Col<SpareReturn>> = ALL_COLUMNS.map((c) => (SHOWN.has(c.key) ? c : { ...c, initial: false }))

const SEARCHED: Array<keyof SpareReturn> = [
  'dc_number', 'spare_name', 'spare_code', 'serial_number', 'part_number', 'company_name', 'docket_no', 'pickup_challan', 'rma_no', 'incident_id', 'location', 'received_by',
]

/* ------------------------------------------------------------- the form --- */

type FieldSpec = {
  key: keyof SpareReturn; label: string; section: 'reference' | 'spare' | 'return' | 'notes'
  type?: 'date' | 'number' | 'textarea' | 'select' | 'customer'; options?: Record<string, string>; placeholder?: string
}

const FIELDS: FieldSpec[] = [
  // The D.C Number is the dispatch's; the pick-up challan is the return's own, a separate number.
  { key: 'dc_number', label: 'D.C Number', section: 'reference', placeholder: 'e.g. SDC/26-27/0008' },
  { key: 'pickup_challan', label: 'Pick Up Challan', section: 'reference', placeholder: 'e.g. PC-0042' },
  { key: 'rma_no', label: 'RMA No', section: 'reference', placeholder: 'e.g. RMA-1024' },
  { key: 'incident_id', label: 'Incident ID', section: 'reference', placeholder: 'e.g. INC-5531' },
  { key: 'company_name', label: 'Company Name', section: 'reference', type: 'customer' },
  { key: 'location', label: 'Location', section: 'reference', placeholder: 'City or site' },
  { key: 'spare_code', label: 'Spare Code', section: 'spare', placeholder: 'e.g. SP-001' },
  { key: 'spare_name', label: 'Spare Name', section: 'spare', placeholder: 'e.g. Power supply' },
  { key: 'part_number', label: 'Part Number', section: 'spare', placeholder: 'Manufacturer part no.' },
  { key: 'serial_number', label: 'Serial Number', section: 'spare', placeholder: 'Unit serial' },
  { key: 'qty', label: 'Qty', section: 'spare', type: 'number', placeholder: '0' },
  { key: 'send_mode', label: 'Courier / By Hand', section: 'return', type: 'select', options: MODE },
  { key: 'docket_no', label: 'Docket Number', section: 'return', placeholder: 'Courier docket' },
  { key: 'booking_date', label: 'Booking Date', section: 'return', type: 'date' },
  { key: 'collect_status', label: 'Status', section: 'return', type: 'select', options: COLLECT },
  { key: 'received_by', label: 'Faulty Spare Received Person', section: 'return', placeholder: 'Who received it' },
  { key: 'handover_date', label: 'Handover Date', section: 'return', type: 'date' },
  { key: 'spare_description', label: 'Spare Description', section: 'notes', type: 'textarea', placeholder: 'What the spare is, its condition…' },
  { key: 'logistics_remarks', label: 'Logistics Remarks', section: 'notes', type: 'textarea', placeholder: 'e.g. Physically OK' },
]


/* Import / Export: the same fields as the popup, in the same order. */
const IO: Array<IoColumn<SpareReturn>> = FIELDS.filter((f) => f.key !== 'spare_code').map((f) => ({
  key: String(f.key), label: f.label,
  get: (r: SpareReturn) => {
    const v = r[f.key]
    if (v === null || v === undefined) return ''
    if (f.key === 'qty') return Number(v)
    if (f.key === 'send_mode') return MODE[String(v)] ?? ''
    if (f.key === 'collect_status') return COLLECT[String(v)] ?? ''
    return String(v)
  },
  sample: f.type === 'date' ? '2026-12-18' : f.key === 'qty' ? '1' : f.key === 'send_mode' ? 'Courier' : f.key === 'collect_status' ? 'Ready to collect' : DEMO[String(f.key)] ?? '',
}))

/** A date as Excel or a person writes it — 2026-12-18, 18-12-2026 or 18/12/2026 — as YYYY-MM-DD. */
function isoDate(raw: string): string | null {
  const v = raw.trim()
  if (!v) return null
  let m = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/)
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`
  m = v.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/)
  if (m) return `${m[3].length === 2 ? `20${m[3]}` : m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`
  throw new Error(`Date “${v}” is not a date — use DD-MM-YYYY.`)
}

function buildRow(rec: Record<string, string>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const f of FIELDS) {
    const v = (rec[String(f.key)] ?? '').trim()
    if (f.type === 'date') out[f.key] = isoDate(v)
    else if (f.key === 'qty') {
      if (v && !(Number(v) >= 0)) throw new Error(`Qty “${v}” must be a number, 0 or more.`)
      out[f.key] = v || null
    } else if (f.key === 'send_mode') {
      const k = v.toLowerCase().replace(/[\s-]+/g, '_')
      if (v && !(k in MODE)) throw new Error('Courier / By Hand must be Courier or By Hand.')
      out[f.key] = v ? k : null
    } else if (f.key === 'collect_status') {
      const k = v.toLowerCase().replace(/\s+/g, ' ')
      const hit = Object.entries(COLLECT).find(([key, label]) => k === key || k === label.toLowerCase())
      if (v && !hit) throw new Error('Status must be Ready to collect or Collected.')
      out[f.key] = hit ? hit[0] : null
    } else out[f.key] = v || null
  }
  return out
}

export default function SpareReturns() {
  const COLS = useFormColumns('dispatch-return-form', RETURN_FORM, COLUMNS)
  const ioCols = useFormIo('dispatch-return-form', RETURN_FORM, IO)
  const columns = useColumns('dispatch-returns', COLS)
  const list = useQuery('dispatch-returns-list', () => erp.spareReturns())
  const [q, setQ] = useState('')
  const [editing, setEditing] = useState<SpareReturn | 'new' | null>(null)
  const removing = useRun(() => list.reload())

  const needle = q.trim().toLowerCase()
  const rows = (list.data ?? []).filter((r) => !needle || SEARCHED.some((k) => String(r[k] ?? '').toLowerCase().includes(needle)))
  const { pageRows, pager } = usePaged(rows, q)

  function remove(r: SpareReturn) {
    if (!window.confirm(`Delete this entry${r.spare_name ? ` for “${r.spare_name}”` : ''}? This cannot be undone.`)) return
    void removing.run(() => erp.deleteSpareReturn(r.id), 'That entry could not be deleted')
  }

  return (
    <div className="crm">
      <div className="crm-bar itl-bar">
        <div className="crm-search" style={{ maxWidth: 360 }}>
          <IconSearch size={15} />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)}
                 placeholder="Search spare, serial, part, company, docket" />
        </div>
        {list.data && <span className="itl-count">{rows.length} of {list.data.length} entries</span>}
        <div className="crm-push" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <ImportExport excel name="returns" columns={ioCols} rows={rows} build={buildRow}
            save={(body) => erp.saveSpareReturn(body)} onDone={() => list.reload()} />
          <ColumnSettings defs={COLS} order={columns.pref.order} hidden={columns.pref.hidden}
            onSave={columns.save} onReset={columns.reset} />
          <button className="btn btn-primary" onClick={() => setEditing('new')}><IconPlus size={15} /> Return</button>
        </div>
      </div>
      {list.error && <ErrorNote>{list.error}</ErrorNote>}
      {removing.error && <div style={{ marginBottom: 10 }}><ErrorNote>{removing.error}</ErrorNote></div>}
      <section className="card itl-card">
        {list.error ? null : !list.data ? <Loading /> : list.data.length === 0 ? (
          <EmptyState icon={<IconReturn size={22} />} title="No return entries yet" body="Use Return to add a faulty spare coming back." />
        ) : rows.length === 0 ? (
          <EmptyState icon={<IconSearch size={22} />} title="Nothing matches" body="Change the search." />
        ) : (
          <><div className="table-wrap"><table className="itl">
            <thead><tr>
              {heads<SpareReturn>(columns.visible)}
              <th className="itl-c-act">Actions</th>
            </tr></thead>
            <tbody>
              {pageRows.map((r) => (
                <tr key={r.id} className="itl-click" title="Click to edit" onClick={() => { if (!window.getSelection()?.toString()) setEditing(r) }}>
                  {cells<SpareReturn>(columns.visible, r)}
                  <td className="itl-c-act" onClick={(e) => e.stopPropagation()}>
                    <div className="crm-row-actions itl-actions">
                      <RowMenu label="Entry actions" vertical items={[
                        { label: 'Edit', icon: <IconEdit size={14} />, onClick: () => setEditing(r) },
                        { label: 'Delete', icon: <IconTrash size={14} />, onClick: () => remove(r), danger: true, disabled: removing.busy },
                      ]} />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>
          <Pager pager={pager} noun="return" /></>
        )}
      </section>
      {editing && (
        <ReturnForm entry={editing === 'new' ? null : editing} group={editing === 'new' ? [] : (list.data ?? []).filter((x) => sameReturn(x, editing))} onClose={() => setEditing(null)}
                    onSaved={() => { setEditing(null); list.reload() }} />
      )}
    </div>
  )
}

/* ------------------------------------------------------- the return, as lines --- */

/** Edit return opens every line saved together: the same D.C Number and Pick Up Challan. */
const sameReturn = (a: SpareReturn, b: SpareReturn) => a.id === b.id || (Boolean((a.dc_number ?? '').trim() || (a.pickup_challan ?? '').trim())
  && (a.dc_number ?? '').trim().toLowerCase() === (b.dc_number ?? '').trim().toLowerCase()
  && (a.pickup_challan ?? '').trim().toLowerCase() === (b.pickup_challan ?? '').trim().toLowerCase())

type ReturnLine = {
  key: number; id?: string; spare_code: string; serial_number: string; spare_name: string; rma_no: string; incident_id: string
  part_number: string; qty: string; spare_description: string
}
let lineSeq = 0
const blankLine = (): ReturnLine => ({
  key: ++lineSeq, spare_code: '', serial_number: '', spare_name: '', rma_no: '', incident_id: '', part_number: '', qty: '1', spare_description: '',
})
const lineUsed = (l: ReturnLine) =>
  Boolean(l.serial_number.trim() || l.spare_name.trim() || l.rma_no.trim() || l.incident_id.trim() || l.part_number.trim() || l.spare_description.trim())
const s = (v: unknown) => (v === null || v === undefined ? '' : String(v))
const norm = (v: unknown) => s(v).trim().toLowerCase()
const today = () => new Date().toISOString().slice(0, 10)

/** A dispatch line as a return line, serial number included: the spare that went out on the challan is the one coming back. */
const fromDispatch = (d: SpareDispatch, key: number): ReturnLine => ({
  key, spare_code: s(d.spare_code), serial_number: s(d.serial_number), spare_name: s(d.spare_name), rma_no: s(d.rma_no), incident_id: s(d.incident_id),
  part_number: s(d.part_number), qty: d.qty === null ? '1' : String(Number(d.qty)), spare_description: s(d.spare_description),
})

/** New return / Edit return, laid out like New dispatch: the challan's details on top, one line a spare, then the receipt.
 *  Picking the D.C Number (the dispatch's) brings in that challan's spares as lines; an RMA No or
 *  Incident ID on a line fills that line from its dispatch. Each line is saved as its own return entry. */
const RETURN_FORM: FieldDef[] = [
  { key: 'dc_number', label: 'D.C Number', section: 'head' },
  { key: 'pickup_challan', label: 'Pick Up Challan', section: 'head' },
  { key: 'company_name', label: 'Company Name', section: 'head', fixed: true },
  { key: 'location', label: 'Location', section: 'head' },
  { key: 'send_mode', label: 'Courier / By Hand', section: 'head' },
  { key: 'docket_no', label: 'Docket Number', section: 'head' },
  { key: 'booking_date', label: 'Booking Date', section: 'head' },
  { key: 'collect_status', label: 'Status', section: 'head' },
  { key: 'received_by', label: 'Faulty Spare Received Person', section: 'head' },
  { key: 'handover_date', label: 'Handover Date', section: 'head' },
  { key: 'logistics_remarks', label: 'Logistics Remarks', section: 'head' },
  { key: 'serial_number', label: 'Serial Number', section: 'lines' },
  { key: 'spare_name', label: 'Spare Name', section: 'lines' },
  { key: 'rma_no', label: 'RMA No', section: 'lines' },
  { key: 'incident_id', label: 'Incident ID', section: 'lines' },
  { key: 'part_number', label: 'Part Number', section: 'lines' },
  { key: 'qty', label: 'Qty', section: 'lines' },
  { key: 'spare_description', label: 'Description', section: 'lines' },
]

function ReturnForm({ entry, group = [], onClose, onSaved }: { entry: SpareReturn | null; group?: SpareReturn[]; onClose: () => void; onSaved: () => void }) {
  // A new return's Pick Up Challan is numbered by the server from Dispatch Settings; shown here before saving.
  const nextPc = useQuery('spare-pc-next', () => (entry ? Promise.resolve(null) : erp.nextPickupChallan()))
  const fields = useFormFields('dispatch-return-form', RETURN_FORM)
  const [head, setHead] = useState(() => ({
    dc_number: s(entry?.dc_number), pickup_challan: s(entry?.pickup_challan), company_name: s(entry?.company_name), location: s(entry?.location),
    send_mode: s(entry?.send_mode), docket_no: s(entry?.docket_no), booking_date: entry ? s(entry.booking_date) : today(),
    collect_status: (entry && s(entry.collect_status)) || 'ready',
    received_by: s(entry?.received_by), handover_date: s(entry?.handover_date), logistics_remarks: s(entry?.logistics_remarks),
  }))
  const [lines, setLines] = useState<ReturnLine[]>(() => entry
    ? [entry, ...group.filter((g) => g.id !== entry.id)].map((entry) => ({
        key: ++lineSeq, id: entry.id, spare_code: s(entry.spare_code), serial_number: s(entry.serial_number), spare_name: s(entry.spare_name),
        rma_no: s(entry.rma_no), incident_id: s(entry.incident_id), part_number: s(entry.part_number),
        qty: entry.qty === null ? '' : String(Number(entry.qty)), spare_description: s(entry.spare_description),
      }))
    : Array.from({ length: 3 }, blankLine))
  const [bad, setBad] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const { busy, error, run } = useRun()
  const setH = (k: keyof typeof head, v: string) => { setHead((h) => ({ ...h, [k]: v })); setBad(null) }
  const set = (key: number, patch: Partial<ReturnLine>) => { setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l))); setBad(null) }
  const add = () => setLines((ls) => [...ls, blankLine()])
  const remove = (key: number) => setLines((ls) => (ls.length === 1 ? [blankLine()] : ls.filter((l) => l.key !== key)))
  const grid = useGridKeys(lines.length, add)

  const dispatches = useQuery('spare-dispatch-list:dispatch', () => erp.spareDispatches('dispatch'))
  const customers = useQuery('dispatch-customers', () => crm.customers({}))
  const companies = [...new Set((customers.data ?? []).map((c) => (c.company || c.name || '').trim()).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b))

  /* The header boxes still empty take the dispatch's company, location, courier and docket. */
  const fillHead = (d: SpareDispatch) => setHead((h) => ({
    ...h,
    dc_number: h.dc_number || s(d.dc_number), company_name: h.company_name || s(d.company_name),
    location: h.location || s(d.location), send_mode: h.send_mode || s(d.send_mode), docket_no: h.docket_no || s(d.docket_no),
  }))

  /* D.C Number: every spare dispatched on that D.C comes in as a line, in place of the empty lines. */
  function lookUpDc(typed = head.dc_number) {
    const needle = norm(typed)
    if (!needle || entry) return
    const hits = (dispatches.data ?? []).filter((d) => norm(d.dc_number) === needle)
    if (hits.length === 0) { setNote(null); return }
    fillHead(hits[0])
    setLines((ls) => {
      const kept = ls.filter(lineUsed)
      const id = (l: ReturnLine) => `${norm(l.rma_no)}|${norm(l.incident_id)}|${norm(l.serial_number)}|${norm(l.spare_name)}`
      const have = new Set(kept.map(id))
      const added = hits.map((d) => fromDispatch(d, ++lineSeq)).filter((l) => !have.has(id(l)))
      return [...kept, ...added].length ? [...kept, ...added] : [blankLine()]
    })
    setNote(`Filled ${hits.length} ${hits.length === 1 ? 'spare' : 'spares'} from Dispatch Detail.`)
  }

  /* RMA No / Incident ID on a line: that line's empty boxes (and the header's) from its dispatch. */
  function lookUpLine(l: ReturnLine, k: 'rma_no' | 'incident_id' | 'serial_number', typed = l[k]) {
    const needle = norm(typed)
    if (!needle) return
    const d = (dispatches.data ?? []).find((x) => norm(x[k]) === needle)
    if (!d) { setNote(null); return }
    const from = fromDispatch(d, l.key)
    setLines((ls) => ls.map((x) => {
      if (x.key !== l.key) return x
      const next = { ...x }
      for (const f of ['spare_code', 'serial_number', 'spare_name', 'rma_no', 'incident_id', 'part_number', 'spare_description'] as const) if (!next[f].trim()) next[f] = from[f]
      return next
    }))
    fillHead(d)
    setNote(`Filled from Dispatch Detail${d.dc_number ? ` (${d.dc_number})` : ''}.`)
  }

  const used = lines.filter(lineUsed)
  const totalQty = used.reduce((n, l) => n + (Number(l.qty) || 0), 0)

  /* What the boxes offer, and what they accept: a D.C Number, RMA No or Incident ID has to be one that was dispatched. */
  const sent = dispatches.data ?? []
  const where = (d: SpareDispatch) => [d.company_name, d.spare_name].filter(Boolean).join(' · ')
  const dcs = itemsOf(sent as unknown as Record<string, unknown>[], 'dc_number', (r) => where(r as unknown as SpareDispatch))
  const rmas = itemsOf(sent as unknown as Record<string, unknown>[], 'rma_no', (r) => where(r as unknown as SpareDispatch))
  const serials = itemsOf(sent as unknown as Record<string, unknown>[], 'serial_number', (r) => where(r as unknown as SpareDispatch))
  const parts = itemsOf(sent as unknown as Record<string, unknown>[], 'part_number', (r) => where(r as unknown as SpareDispatch))
  const spareNames = itemsOf(sent as unknown as Record<string, unknown>[], 'spare_name', (r) => {
    const d = r as unknown as SpareDispatch
    return [d.part_number, d.company_name].filter(Boolean).join(' · ')
  })
  const incidents = itemsOf(sent as unknown as Record<string, unknown>[], 'incident_id', (r) => where(r as unknown as SpareDispatch))
  const known = (k: 'dc_number' | 'rma_no' | 'incident_id', v: string) => !v.trim() || !dispatches.data || sent.some((d) => norm(d[k]) === norm(v))
  // An old return keeps whatever it was saved with; a new one is checked.
  const dcBad = !entry && !known('dc_number', head.dc_number)
  const lineBad = (l: ReturnLine, k: 'rma_no' | 'incident_id') => !entry && !known(k, l[k])
  const problem = dcBad ? `D.C Number “${head.dc_number.trim()}” is not in Dispatch Detail. Pick one from the list.`
    : (() => {
        const n = lines.findIndex((l) => lineUsed(l) && (lineBad(l, 'rma_no') || lineBad(l, 'incident_id')))
        if (n < 0) return null
        const l = lines[n]
        return lineBad(l, 'rma_no') ? `Line ${n + 1}: RMA No “${l.rma_no.trim()}” was not dispatched. Pick one from the list.`
          : `Line ${n + 1}: Incident ID “${l.incident_id.trim()}” was not dispatched. Pick one from the list.`
      })()

  function save() {
    if (used.length === 0) { setBad('Add at least one spare.'); return }
    if (problem) { setBad(problem); return }
    const miss = fields.missing(entry ? head : { ...head, pickup_challan: 'auto' }, lines.map((l) => (used.includes(l) ? l : null)))
    if (miss) { setBad(miss); return }
    for (const [n, l] of lines.entries()) {
      if (!lineUsed(l)) continue
      if (l.qty.trim() && !(Number(l.qty) >= 0)) { setBad(`Line ${n + 1}: Qty must be a number, 0 or more.`); return }
    }
    const t = (v: string) => v.trim() || null
    const shared = {
      dc_number: t(head.dc_number), pickup_challan: t(head.pickup_challan), company_name: t(head.company_name), location: t(head.location),
      send_mode: t(head.send_mode), docket_no: t(head.docket_no), booking_date: t(head.booking_date), collect_status: t(head.collect_status),
      received_by: t(head.received_by), handover_date: t(head.handover_date), logistics_remarks: t(head.logistics_remarks),
    }
    const bodies = used.map((l) => ({
      ...shared, spare_code: t(l.spare_code), serial_number: t(l.serial_number), spare_name: t(l.spare_name), rma_no: t(l.rma_no),
      incident_id: t(l.incident_id), part_number: t(l.part_number), qty: t(l.qty), spare_description: t(l.spare_description),
    }))
    void run(async () => {
      let done = 0
      try {
        // The first new line is given the Pick Up Challan number; the other lines of this return share it.
        let challan = shared.pickup_challan
        for (const [i, body] of bodies.entries()) {
          const savedRow = await erp.saveSpareReturn({ ...body, pickup_challan: challan }, used[i].id)
          if (!challan) challan = savedRow.pickup_challan ?? null
          done += 1
        }
      } catch (e) {
        if (done > 0) throw new Error(`${done} of ${bodies.length} lines were saved; line ${done + 1} could not be: ${(e as Error).message}`)
        throw e
      }
      // Edit: a saved line taken out of the table is deleted.
      const kept = new Set(used.map((l) => l.id).filter(Boolean))
      const gone = [...new Set([...(entry ? [entry.id] : []), ...group.map((g) => g.id)])].filter((id) => !kept.has(id))
      try {
        for (const id of gone) await erp.deleteSpareReturn(id)
      } catch (e) {
        throw new Error(`Saved, but a removed line could not be deleted: ${(e as Error).message}`)
      }
      onSaved()
    }, 'This return could not be saved')
  }

  const lineInput = (l: ReturnLine, n: number, k: keyof Omit<ReturnLine, 'key'>, ph: string, extra: Record<string, unknown> = {}) => (
    <input value={l[k]} placeholder={ph} aria-label={`${ph}, line ${n + 1}`} autoComplete="off"
           onChange={(e) => set(l.key, { [k]: e.target.value })} {...extra} />
  )

  return (
    <Dialog wide title={entry ? 'Edit return' : 'New return'} subtitle="Faulty spare return details" onClose={onClose}
            headAction={<FormFieldsButton defs={RETURN_FORM} fields={fields} title="Return form fields" />}
            footer={<>
              {(bad || error || problem) ? <span className="error">{bad || error || problem}</span> : note && <span className="muted-sm">{note}</span>}
              <span className="crm-push" />
              <button className="btn" onClick={onClose}>Cancel</button>
              <button className="btn btn-primary" disabled={busy} onClick={save}>
                <IconCheck size={14} /> {busy ? 'Saving…' : entry ? 'Save changes' : 'Save return'}
              </button>
            </>}>
      <div className="spl">
        <div className="spl-grid spl-grid-4">
          {fields.on('dc_number') && <Field label="D.C Number" required={fields.req('dc_number')}>
            <PickBox value={head.dc_number} items={dcs} label="D.C Number" autoFocus={!entry}
                     placeholder="Select or type the D.C Number" empty={dispatches.data ? 'No dispatch with that D.C Number' : 'Loading…'}
                     onChange={(v) => setH('dc_number', v)} onPick={(v) => lookUpDc(v)} onLeave={() => lookUpDc()}
                     invalid={dcBad} invalidText="Not a D.C Number in Dispatch Detail" />
          </Field>}
          {fields.on('pickup_challan') && <Field label="Pick Up Challan" required={fields.req('pickup_challan')}>
            <input value={entry ? head.pickup_challan : nextPc.data?.number ?? ''} readOnly tabIndex={-1} className="spl-ro"
                   placeholder={entry ? '—' : 'Loading…'} title="Assigned automatically when saved" />
          </Field>}
          {fields.on('company_name') && <Field label="Company Name" required={fields.req('company_name')}>
            <select value={head.company_name} onChange={(e) => setH('company_name', e.target.value)}>
              <option value="">{customers.data ? 'Select customer' : 'Loading…'}</option>
              {head.company_name && !companies.includes(head.company_name) && <option value={head.company_name}>{head.company_name}</option>}
              {companies.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </Field>}
          {fields.on('location') && <Field label="Location" required={fields.req('location')}><input value={head.location} placeholder="City or site" onChange={(e) => setH('location', e.target.value)} /></Field>}
          {fields.on('send_mode') && <Field label="Courier / By Hand" required={fields.req('send_mode')}>
            <select value={head.send_mode} onChange={(e) => setH('send_mode', e.target.value)}>
              <option value="">Select</option>
              {Object.entries(MODE).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </Field>}
          {fields.on('docket_no') && <Field label="Docket Number" required={fields.req('docket_no')}><input value={head.docket_no} placeholder="Courier docket" onChange={(e) => setH('docket_no', e.target.value)} /></Field>}
          {fields.on('booking_date') && <Field label="Booking Date" required={fields.req('booking_date')}><input type="date" value={head.booking_date} onChange={(e) => setH('booking_date', e.target.value)} /></Field>}
          {fields.on('collect_status') && <Field label="Status" required={fields.req('collect_status')}>
            <select value={head.collect_status} onChange={(e) => setH('collect_status', e.target.value)}>
              <option value="ready">{COLLECT.ready}</option>
              {head.collect_status === 'collected' && <option value="collected">{COLLECT.collected}</option>}
            </select>
          </Field>}
        </div>

        <div className="spl-head">
          <h3 className="itx-title"><IconBriefcase size={14} /> Spare details</h3>
          <span className="spl-count">{used.length} {used.length === 1 ? 'line' : 'lines'} · Qty {totalQty}</span>
        </div>
        <div className="spl-wrap">
          <table className="spl-table" ref={grid.ref} onKeyDown={grid.onKeyDown}>
            <colgroup>
              <col style={{ width: 40 }} />{fields.on('serial_number') && <col style={{ width: '14%' }} />}{fields.on('spare_name') && <col style={{ width: '18%' }} />}{fields.on('rma_no') && <col style={{ width: '12%' }} />}{fields.on('incident_id') && <col style={{ width: '12%' }} />}{fields.on('part_number') && <col style={{ width: '12%' }} />}{fields.on('qty') && <col style={{ width: 60 }} />}{fields.on('spare_description') && <col />}<col style={{ width: 40 }} />
            </colgroup>
            <thead><tr>
              <th className="spl-no">#</th>{fields.on('serial_number') && <th>Serial Number</th>}{fields.on('spare_name') && <th>Spare Name</th>}{fields.on('rma_no') && <th>RMA No</th>}{fields.on('incident_id') && <th>Incident ID</th>}{fields.on('part_number') && <th>Part Number</th>}{fields.on('qty') && <th className="spl-num">Qty</th>}{fields.on('spare_description') && <th>Description</th>}<th />
            </tr></thead>
            <tbody>
              {lines.map((l, n) => (
                <tr key={l.key}>
                  <td className="spl-no">{n + 1}</td>
                  {fields.on('serial_number') && <td className="spl-ac-cell">
                    <PickBox value={l.serial_number} items={serials} label={`Serial number, line ${n + 1}`} placeholder="Serial no." empty="No dispatched spare with that serial"
                             onChange={(v) => set(l.key, { serial_number: v })} onPick={(v) => lookUpLine(l, 'serial_number', v)} />
                  </td>}
                  {fields.on('spare_name') && <td className="spl-ac-cell">
                    <PickBox value={l.spare_name} items={spareNames} label={`Spare name, line ${n + 1}`} placeholder="Spare name" empty="No dispatched spare by that name"
                             onChange={(v) => set(l.key, { spare_name: v })}
                             onPick={(v) => {
                               // A part number left empty takes the dispatched spare's.
                               const d = sent.find((x) => norm(x.spare_name) === norm(v))
                               if (d && !l.part_number.trim()) set(l.key, { spare_name: v, part_number: s(d.part_number) })
                             }} />
                  </td>}
                  {fields.on('rma_no') && <td className="spl-ac-cell">
                    <PickBox value={l.rma_no} items={rmas} label={`RMA No, line ${n + 1}`} placeholder="RMA No" empty="No dispatch with that RMA No"
                             onChange={(v) => set(l.key, { rma_no: v })} onPick={(v) => lookUpLine(l, 'rma_no', v)} onLeave={() => lookUpLine(l, 'rma_no')}
                             invalid={lineBad(l, 'rma_no')} invalidText="Not dispatched" />
                  </td>}
                  {fields.on('incident_id') && <td className="spl-ac-cell">
                    <PickBox value={l.incident_id} items={incidents} label={`Incident ID, line ${n + 1}`} placeholder="Incident ID" empty="No dispatch with that Incident ID"
                             onChange={(v) => set(l.key, { incident_id: v })} onPick={(v) => lookUpLine(l, 'incident_id', v)} onLeave={() => lookUpLine(l, 'incident_id')}
                             invalid={lineBad(l, 'incident_id')} invalidText="Not dispatched" />
                  </td>}
                  {fields.on('part_number') && <td className="spl-ac-cell">
                    <PickBox value={l.part_number} items={parts} label={`Part number, line ${n + 1}`} placeholder="Part no." empty="No dispatched spare with that part number"
                             onChange={(v) => set(l.key, { part_number: v })}
                             onPick={(v) => {
                               // A spare name left empty takes the dispatched spare's.
                               const d = sent.find((x) => norm(x.part_number) === norm(v))
                               if (d && !l.spare_name.trim()) set(l.key, { part_number: v, spare_name: s(d.spare_name) })
                             }} />
                  </td>}
                  {fields.on('qty') && <td className="spl-num">{lineInput(l, n, 'qty', '1', { inputMode: 'decimal', className: l.qty.trim() && !(Number(l.qty) >= 0) ? 'is-bad' : '' })}</td>}
                  {fields.on('spare_description') && <td>{lineInput(l, n, 'spare_description', 'Condition, notes')}</td>}
                  <td className="spl-x">
                    {(
                      <button type="button" className="crm-icon-btn crm-icon-danger" title="Remove line" aria-label={`Remove line ${n + 1}`}
                              onClick={() => remove(l.key)}><IconTrash size={13} /></button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <button type="button" className="spl-add" onClick={add}><IconPlus size={13} /> Add item</button>
        </div>

        <div className="spl-grid spl-grid-3">
          {fields.on('received_by') && <Field label="Faulty Spare Received Person" required={fields.req('received_by')}><input value={head.received_by} placeholder="Who received it" onChange={(e) => setH('received_by', e.target.value)} /></Field>}
          {fields.on('handover_date') && <Field label="Handover Date" required={fields.req('handover_date')}><input type="date" value={head.handover_date} onChange={(e) => setH('handover_date', e.target.value)} /></Field>}
          {fields.on('logistics_remarks') && <Field label="Logistics Remarks" required={fields.req('logistics_remarks')}><input value={head.logistics_remarks} placeholder="e.g. Physically OK" onChange={(e) => setH('logistics_remarks', e.target.value)} /></Field>}
        </div>
      </div>
    </Dialog>
  )
}

/* Dispatch Management → Receive from TRC: spares coming back from the TRC, as a list laid out
 * like the other Dispatch tabs — search and status on top, the columns below.
 * Clicking a row (or Edit on it) opens the entry form in a popup.
 *
 * Its own register (/erp/trc-receipts). Every field is optional. "TRC TAT" is worked out by the
 * server: days from the handover date to the received date, or to today while not received. */

import { useState } from 'react'
import '../../styles/crm.css'
import { useQuery } from '../../lib/useQuery'
import { EmptyState, ErrorNote, Loading } from '../../components/ui'
import { IconBriefcase, IconCheck, IconDownload, IconEdit, IconPlus, IconSearch, IconTrash } from '../../components/Icons'
import { ColumnSettings, useColumns } from '../../components/ViewSettings'
import { RowMenu } from '../../components/RowMenu'
import ImportExport, { type IoColumn } from '../../components/ImportExport'
import { erp, type TrcReceipt } from '../erp/api'
import { DateText, Dialog, Field, useRun } from '../erp/parts'
import { cells, heads, type Col } from '../erp/listColumns'
import { Pager, usePaged } from '../../components/Pager'
import { useGridKeys } from '../masters/SpareDispatches'
import { itemsOf, PickBox, type PickItem } from './PickBox'
import { DEMO, FormFieldsButton, useFormColumns, useFormFields, useFormIo } from './formFields'
import type { FieldDef } from '../../components/ViewSettings'

const MODE: Record<string, string> = { courier: 'Courier', by_hand: 'By Hand' }
/* The TRC's result, in the order the team uses. Repair, Component Level OK and Replaced put the spare back into Stock. */
const STATUS: Record<string, string> = {
  repaired: 'Repair', not_repairable: 'Scrap (Non Repairable)', part_pending: 'Part Pending',
  component_level_ok: 'Component Level OK', replaced: 'Replaced',
}
const BACK_IN_STOCK = ['repaired', 'component_level_ok', 'replaced']
const CONDITION: Record<string, string> = { ok: 'Physically OK', damaged: 'Damaged' }
const LABELS: Record<string, Record<string, string>> = { send_mode: MODE, repair_status: STATUS, condition: CONDITION }

const text = (v: string | null) => v || '—'
const days = (n: number | null) => (n === null ? '—' : `${n} ${n === 1 ? 'day' : 'days'}`)

const ALL_COLUMNS: Array<Col<TrcReceipt>> = [
  { key: 'received_date', label: 'Received Date', td: (r) => <DateText iso={r.received_date} /> },
  { key: 'rma_no', label: 'RMA No', td: (r) => text(r.rma_no) },
  { key: 'incident_id', label: 'Incident ID', td: (r) => text(r.incident_id) },
  { key: 'company_name', label: 'Company Name', td: (r) => text(r.company_name) },
  { key: 'location', label: 'Location', td: (r) => text(r.location) },
  { key: 'spare_name', label: 'Spare Name', td: (r) => text(r.spare_name) },
  { key: 'part_number', label: 'Part Number', className: 'itl-mono', td: (r) => text(r.part_number) },
  { key: 'serial_number', label: 'Serial Number', className: 'itl-mono', td: (r) => text(r.serial_number) },
  { key: 'qty', label: 'Qty', thClass: 'crm-num', className: 'crm-num', td: (r) => (r.qty === null ? '—' : String(Number(r.qty))) },
  { key: 'repair_status', label: 'Repair Status', td: (r) => (r.repair_status ? STATUS[r.repair_status] : '—') },
  { key: 'stock', label: 'Back to Stock', title: (r) => r.stock_name || undefined, td: (r) => (
    r.adds_to_stock ? <span className="badge badge-success">+{Number(r.qty ?? 0)} · {r.stock_name}</span>
      : r.stock_id ? <span className="badge badge-neutral">Not added</span> : '—') },
  { key: 'condition', label: 'Reported Fault', td: (r) => (r.condition ? CONDITION[r.condition] : '—') },
  { key: 'use_spares', label: 'Use Spares', title: (r) => r.use_spares || undefined, td: (r) => text(r.use_spares ?? null) },
  { key: 'fault_finding', label: 'Fault Finding', title: (r) => r.fault_finding || undefined, td: (r) => text(r.fault_finding ?? null) },
  { key: 'repair_done', label: 'Repair Done', title: (r) => r.repair_done || undefined, td: (r) => text(r.repair_done) },
  { key: 'received_by', label: 'Received By', td: (r) => text(r.received_by) },
  { key: 'send_mode', label: 'Courier / By Hand', td: (r) => (r.send_mode ? MODE[r.send_mode] : '—') },
  { key: 'docket_no', label: 'Docket No', td: (r) => text(r.docket_no) },
  { key: 'handover_date', label: 'Handover Date', td: (r) => <DateText iso={r.handover_date} /> },
  { key: 'tat', label: 'TRC TAT', thClass: 'crm-num', className: 'crm-num', td: (r) => days(r.tat_days) },
  { key: 'remarks', label: 'Remarks', title: (r) => r.remarks || undefined, td: (r) => text(r.remarks) },
]

/* Only the columns needed day to day show at first, so the list fits without scrolling sideways; the rest are a tick away under Columns. */
const SHOWN = new Set(['rma_no', 'incident_id', 'part_number', 'serial_number', 'qty', 'use_spares', 'received_by', 'docket_no', 'handover_date', 'remarks'])
const COLUMNS: Array<Col<TrcReceipt>> = ALL_COLUMNS.map((c) => (SHOWN.has(c.key) ? c : { ...c, initial: false }))

const SEARCHED: Array<keyof TrcReceipt> = [
  'spare_name', 'spare_code', 'serial_number', 'part_number', 'company_name', 'docket_no', 'rma_no', 'incident_id', 'location', 'received_by',
]

/* ------------------------------------------------------------- the form --- */

type FieldSpec = {
  key: keyof TrcReceipt; label: string; section: 'reference' | 'spare' | 'receipt' | 'result'
  type?: 'date' | 'number' | 'textarea' | 'select'; options?: Record<string, string>; placeholder?: string
}

const FIELDS: FieldSpec[] = [
  { key: 'rma_no', label: 'RMA No', section: 'reference', placeholder: 'e.g. RMA-1024' },
  { key: 'incident_id', label: 'Incident ID', section: 'reference', placeholder: 'e.g. INC-5531' },
  { key: 'company_name', label: 'Company Name', section: 'reference', placeholder: 'Customer company' },
  { key: 'location', label: 'Location', section: 'reference', placeholder: 'City or site' },
  { key: 'spare_code', label: 'Spare Code', section: 'spare', placeholder: 'e.g. SP-001' },
  { key: 'spare_name', label: 'Spare Name', section: 'spare', placeholder: 'e.g. Power supply' },
  { key: 'part_number', label: 'Part Number', section: 'spare', placeholder: 'Manufacturer part no.' },
  { key: 'serial_number', label: 'Serial Number', section: 'spare', placeholder: 'Unit serial' },
  { key: 'qty', label: 'Qty', section: 'spare', type: 'number', placeholder: '0' },
  { key: 'handover_date', label: 'Handover Date', section: 'receipt', type: 'date' },
  { key: 'received_date', label: 'Received Date', section: 'receipt', type: 'date' },
  { key: 'received_by', label: 'Received By', section: 'receipt', placeholder: 'Who received it' },
  { key: 'send_mode', label: 'Courier / By Hand', section: 'receipt', type: 'select', options: MODE },
  { key: 'docket_no', label: 'Docket No', section: 'receipt', placeholder: 'Courier docket' },
  { key: 'repair_status', label: 'Repair Status', section: 'result', type: 'select', options: STATUS },
  { key: 'condition', label: 'Reported Fault', section: 'result', type: 'select', options: CONDITION },
  { key: 'use_spares', label: 'Use Spares', section: 'result', placeholder: 'Spares used in the repair' },
  { key: 'fault_finding', label: 'Fault Finding', section: 'result', type: 'textarea', placeholder: 'What the TRC found' },
  { key: 'repair_done', label: 'Repair Done', section: 'result', type: 'textarea', placeholder: 'What the TRC repaired or replaced' },
  { key: 'remarks', label: 'Remarks', section: 'result', type: 'textarea', placeholder: 'Anything worth noting' },
]


/* Import / Export: the same fields as the popup, in the same order. */
const IO: Array<IoColumn<TrcReceipt>> = FIELDS.filter((f) => f.key !== 'spare_code').map((f) => ({
  key: String(f.key), label: f.label,
  get: (r: TrcReceipt) => {
    const v = r[f.key]
    if (v === null || v === undefined) return ''
    if (f.key === 'qty') return Number(v)
    if (LABELS[f.key]) return LABELS[f.key][String(v)] ?? ''
    return String(v)
  },
  sample: f.type === 'date' ? '2026-12-18' : f.key === 'qty' ? '1' : LABELS[f.key] ? Object.values(LABELS[f.key])[0] : DEMO[String(f.key)] ?? '',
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
    } else if (LABELS[f.key]) {
      const opts = LABELS[f.key]
      const k = Object.keys(opts).find((o) => o === v.toLowerCase().replace(/[\s-]+/g, '_') || opts[o].toLowerCase() === v.toLowerCase())
      if (v && !k) throw new Error(`${f.label} must be ${Object.values(opts).join(' or ')}.`)
      out[f.key] = k ?? null
    } else out[f.key] = v || null
  }
  return out
}

export default function TrcReceipts() {
  const COLS = useFormColumns('dispatch-receive-form', RECEIVE_FORM, COLUMNS)
  const ioCols = useFormIo('dispatch-receive-form', RECEIVE_FORM, IO)
  const columns = useColumns('dispatch-trc-receipts', COLS)
  const list = useQuery('dispatch-trc-receipts-list', () => erp.trcReceipts())
  const [q, setQ] = useState('')
  const [status, setStatus] = useState('')
  const [editing, setEditing] = useState<TrcReceipt | 'new' | null>(null)
  const removing = useRun(() => list.reload())

  const needle = q.trim().toLowerCase()
  const rows = (list.data ?? []).filter((r) => (!status || r.repair_status === status) && (!needle || SEARCHED.some((k) => String(r[k] ?? '').toLowerCase().includes(needle))))
  const { pageRows, pager } = usePaged(rows, `${q}|${status}`)

  function remove(r: TrcReceipt) {
    if (!window.confirm(`Delete this entry${r.spare_name ? ` for “${r.spare_name}”` : ''}? This cannot be undone.`)) return
    void removing.run(() => erp.deleteTrcReceipt(r.id), 'That entry could not be deleted')
  }

  return (
    <div className="crm">
      <div className="crm-bar itl-bar">
        <div className="crm-search" style={{ maxWidth: 360 }}>
          <IconSearch size={15} />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)}
                 placeholder="Search spare, serial, part, company, docket" />
        </div>
        <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Repair status">
          <option value="">Any status</option>
          {Object.entries(STATUS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        {list.data && <span className="itl-count">{rows.length} of {list.data.length} entries</span>}
        <div className="crm-push" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <ImportExport excel name="trc-receive" columns={ioCols} rows={rows} build={buildRow}
            save={(body) => erp.saveTrcReceipt(body)} onDone={() => list.reload()} />
          <ColumnSettings defs={COLS} order={columns.pref.order} hidden={columns.pref.hidden}
            onSave={columns.save} onReset={columns.reset} />
        </div>
      </div>
      {list.error && <ErrorNote>{list.error}</ErrorNote>}
      {removing.error && <div style={{ marginBottom: 10 }}><ErrorNote>{removing.error}</ErrorNote></div>}
      <section className="card itl-card">
        {list.error ? null : !list.data ? <Loading /> : list.data.length === 0 ? (
          <EmptyState icon={<IconDownload size={22} />} title="No receive entries yet" body="Use Receive to add a spare back from the TRC." />
        ) : rows.length === 0 ? (
          <EmptyState icon={<IconSearch size={22} />} title="Nothing matches" body="Change the search or the status." />
        ) : (
          <><div className="table-wrap"><table className="itl">
            <thead><tr>
              {heads<TrcReceipt>(columns.visible)}
              <th className="itl-c-act">Actions</th>
            </tr></thead>
            <tbody>
              {pageRows.map((r) => (
                <tr key={r.id} className="itl-click" title="Click to edit" onClick={() => { if (!window.getSelection()?.toString()) setEditing(r) }}>
                  {cells<TrcReceipt>(columns.visible, r)}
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
          <Pager pager={pager} noun="receipt" /></>
        )}
      </section>
      {editing && (
        <ReceiveForm entry={editing === 'new' ? null : editing} group={editing === 'new' ? [] : (list.data ?? []).filter((x) => sameReceipt(x, editing))} onClose={() => setEditing(null)}
                     onSaved={() => { setEditing(null); list.reload() }} />
      )}
    </div>
  )
}

/* -------------------------------------------------------- the receipt, as lines --- */

/** Edit receipt opens every line saved together: a receipt has no D.C, so the same details on top (date, docket, person…). */
const RECEIPT_HEAD = ['company_name', 'location', 'received_date', 'received_by', 'send_mode', 'docket_no', 'handover_date', 'use_spares', 'fault_finding', 'repair_done', 'remarks'] as const
const sameReceipt = (a: TrcReceipt, b: TrcReceipt) => a.id === b.id
  || (Boolean(a.received_date) && RECEIPT_HEAD.every((k) => String(a[k] ?? '').trim().toLowerCase() === String(b[k] ?? '').trim().toLowerCase()))

type ReceiveLine = {
  key: number; id?: string; spare_code: string; serial_number: string; spare_name: string; rma_no: string; incident_id: string
  part_number: string; qty: string; repair_status: string; condition: string
}
let lineSeq = 0
const blankLine = (): ReceiveLine => ({
  key: ++lineSeq, spare_code: '', serial_number: '', spare_name: '', rma_no: '', incident_id: '', part_number: '', qty: '1',
  repair_status: '', condition: '',
})
const lineUsed = (l: ReceiveLine) =>
  Boolean(l.serial_number.trim() || l.spare_name.trim() || l.rma_no.trim() || l.incident_id.trim() || l.part_number.trim() || l.condition)
const str = (v: unknown) => (v === null || v === undefined ? '' : String(v))
const norm = (v: unknown) => str(v).trim().toLowerCase()
const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
type Earlier = Record<string, unknown>

/* Handover Status → Repair Status: repaired and replaced spares go back into Stock. */
const FROM_STATUS: Record<string, string> = {
  repair: 'repaired', scrap: 'not_repairable', part_pending: 'part_pending', component_level_ok: 'component_level_ok', replaced: 'replaced',
}

/** A handover's Reported Fault ("Physically OK" / "Damaged") as this form's Reported Fault key. */
const conditionOf = (v: unknown) =>
  Object.keys(CONDITION).find((k) => k === norm(v) || CONDITION[k].toLowerCase() === norm(v)) ?? ''

/** An earlier entry (a handover, a return or a dispatch) as a receive line. */
const lineFrom = (r: Earlier, key: number): ReceiveLine => ({
  key, spare_code: str(r.spare_code), serial_number: str(r.serial_number), spare_name: str(r.spare_name),
  rma_no: str(r.rma_no), incident_id: str(r.incident_id), part_number: str(r.part_number),
  qty: r.qty === null || r.qty === undefined ? '1' : String(Number(r.qty)),
  repair_status: str(r.repair_status) || FROM_STATUS[str(r.status)] || '',
  condition: conditionOf(r.reported_fault) || conditionOf(r.condition),
})

const RECEIVE_FORM: FieldDef[] = [
  { key: 'company_name', label: 'Company Name', section: 'head', fixed: true },
  { key: 'location', label: 'Location', section: 'head' },
  { key: 'received_date', label: 'Received Date', section: 'head' },
  { key: 'received_by', label: 'Received By', section: 'head' },
  { key: 'send_mode', label: 'Courier / By Hand', section: 'head' },
  { key: 'docket_no', label: 'Docket No', section: 'head' },
  { key: 'handover_date', label: 'Handover Date', section: 'head' },
  { key: 'repair_status', label: 'Repair Status', section: 'head' },
  { key: 'use_spares', label: 'Use Spares', section: 'head' },
  { key: 'fault_finding', label: 'Fault Finding', section: 'head' },
  { key: 'repair_done', label: 'Repair Done', section: 'head' },
  { key: 'remarks', label: 'Remarks', section: 'head' },
  { key: 'serial_number', label: 'Serial Number', section: 'lines' },
  { key: 'spare_name', label: 'Spare Name', section: 'lines' },
  { key: 'rma_no', label: 'RMA No', section: 'lines' },
  { key: 'incident_id', label: 'Incident ID', section: 'lines' },
  { key: 'part_number', label: 'Part Number', section: 'lines' },
  { key: 'qty', label: 'Qty', section: 'lines' },
  { key: 'condition', label: 'Reported Fault', section: 'lines' },
]

/** New receipt / Edit receipt, laid out like New dispatch: the receipt's details on top, one line a spare back from the TRC
 *  with its own repair result, then notes. A Serial Number, RMA No or Incident ID on a line fills it from Handover to TRC
 *  (else Return Detail, else Dispatch Detail). Each line is saved as its own receipt; repaired or replaced ones go back into Stock. */
export function ReceiveForm({ entry, group = [], onClose, onSaved }: { entry: TrcReceipt | null; group?: TrcReceipt[]; onClose: () => void; onSaved: () => void }) {
  const fields = useFormFields('dispatch-receive-form', RECEIVE_FORM)
  const [head, setHead] = useState(() => ({
    company_name: str(entry?.company_name), location: str(entry?.location),
    received_date: entry ? str(entry.received_date) : todayIso(), received_by: str(entry?.received_by),
    send_mode: str(entry?.send_mode), docket_no: str(entry?.docket_no), handover_date: str(entry?.handover_date),
    repair_status: str(entry?.repair_status), use_spares: str(entry?.use_spares), fault_finding: str(entry?.fault_finding),
    repair_done: str(entry?.repair_done), remarks: str(entry?.remarks),
  }))
  const [lines, setLines] = useState<ReceiveLine[]>(() => entry
    ? [entry, ...group.filter((g) => g.id !== entry.id)].map((entry) => ({
        key: ++lineSeq, id: entry.id, spare_code: str(entry.spare_code), serial_number: str(entry.serial_number), spare_name: str(entry.spare_name),
        rma_no: str(entry.rma_no), incident_id: str(entry.incident_id), part_number: str(entry.part_number),
        qty: entry.qty === null ? '' : String(Number(entry.qty)), repair_status: str(entry.repair_status), condition: str(entry.condition),
      }))
    : Array.from({ length: 3 }, blankLine))
  const [bad, setBad] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const { busy, error, run } = useRun()
  const setH = (k: keyof typeof head, v: string) => { setHead((h) => ({ ...h, [k]: v })); setBad(null) }
  const set = (key: number, patch: Partial<ReceiveLine>) => { setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l))); setBad(null) }
  const add = () => setLines((ls) => [...ls, blankLine()])
  const remove = (key: number) => setLines((ls) => (ls.length === 1 ? [blankLine()] : ls.filter((l) => l.key !== key)))
  const grid = useGridKeys(lines.length, add)

  const handovers = useQuery('dispatch-trc-handovers-list', () => erp.trcHandovers())
  const returns = useQuery('dispatch-returns-list', () => erp.spareReturns())
  const dispatches = useQuery('spare-dispatch-list:dispatch', () => erp.spareDispatches('dispatch'))
  const sources: Array<{ rows: Earlier[]; label: string; handover?: boolean }> = [
    { rows: (handovers.data ?? []) as unknown as Earlier[], label: 'Handover to TRC', handover: true },
    { rows: (returns.data ?? []) as unknown as Earlier[], label: 'Return Detail' },
    { rows: (dispatches.data ?? []) as unknown as Earlier[], label: 'Dispatch Detail' },
  ]

  /* Serial Number / RMA No / Incident ID on a line: that line's empty boxes (and the header's) from the newest entry with it. */
  function lookUp(l: ReceiveLine, k: 'serial_number' | 'rma_no' | 'incident_id', typed = l[k]) {
    const needle = norm(typed)
    if (!needle) return
    for (const src of sources) {
      const r = src.rows.find((x) => norm(x[k]) === needle)
      if (!r) continue
      const from = lineFrom(r, l.key)
      setLines((ls) => ls.map((x) => {
        if (x.key !== l.key) return x
        const next = { ...x }
        for (const f of ['spare_code', 'serial_number', 'spare_name', 'rma_no', 'incident_id', 'part_number', 'condition'] as const) {
          if (!next[f].trim() && from[f]) next[f] = from[f]
        }
        return next
      }))
      setHead((h) => ({
        ...h, company_name: h.company_name || str(r.company_name), location: h.location || str(r.location),
        repair_status: h.repair_status || from.repair_status,
        // An older handover may carry what the TRC found and used.
        use_spares: h.use_spares || str(r.use_spares), fault_finding: h.fault_finding || str(r.fault_finding),
        // A handover's date is the day it was made; a return carries its own handover date.
        handover_date: h.handover_date || (src.handover ? str(r.created_at).slice(0, 10) : str(r.handover_date)),
      }))
      setNote(`Filled from ${src.label}.`)
      return
    }
    setNote(null)
  }

  /* What the boxes offer, and what they accept: an RMA No or Incident ID that is on an earlier entry. */
  const hintOf = (r: Earlier) => [r.company_name, r.spare_name].filter(Boolean).join(' · ')
  const merge = (...lists: PickItem[][]) => {
    const seen = new Set<string>()
    return lists.flat().filter((i) => { const k = i.value.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true })
  }
  const itemsFor = (k: string) => merge(...sources.map((src) => itemsOf(src.rows, k, hintOf)))
  const serialItems = merge(itemsOf(sources[0].rows, 'serial_number', hintOf, 'handover'), itemsOf(sources[1].rows, 'serial_number', hintOf, 'return'))
  const rmaItems = itemsFor('rma_no')
  const incidentItems = itemsFor('incident_id')
  const loaded = Boolean(handovers.data && returns.data && dispatches.data)
  const known = (items: PickItem[], v: string) => !v.trim() || !loaded || items.some((i) => norm(i.value) === norm(v))
  // An old receipt keeps whatever it was saved with; a new one is checked.
  const lineBad = (l: ReceiveLine, k: 'rma_no' | 'incident_id') => !entry && !known(k === 'rma_no' ? rmaItems : incidentItems, l[k])

  const used = lines.filter(lineUsed)
  const totalQty = used.reduce((n, l) => n + (Number(l.qty) || 0), 0)
  const backQty = BACK_IN_STOCK.includes(head.repair_status) ? totalQty : 0
  const problem = (() => {
    const n = lines.findIndex((l) => lineUsed(l) && (lineBad(l, 'rma_no') || lineBad(l, 'incident_id')))
    if (n < 0) return null
    const l = lines[n]
    return lineBad(l, 'rma_no') ? `Line ${n + 1}: RMA No “${l.rma_no.trim()}” is not on any handover, return or dispatch. Pick one from the list.`
      : `Line ${n + 1}: Incident ID “${l.incident_id.trim()}” is not on any handover, return or dispatch. Pick one from the list.`
  })()

  function save() {
    if (used.length === 0) { setBad('Add at least one spare.'); return }
    if (problem) { setBad(problem); return }
    const miss = fields.missing(head, lines.map((l) => (used.includes(l) ? l : null)))
    if (miss) { setBad(miss); return }
    for (const [n, l] of lines.entries()) {
      if (lineUsed(l) && l.qty.trim() && !(Number(l.qty) >= 0)) { setBad(`Line ${n + 1}: Qty must be a number, 0 or more.`); return }
    }
    const t = (v: string) => v.trim() || null
    const shared = Object.fromEntries(Object.entries(head).map(([k, v]) => [k, t(v)]))
    const bodies = used.map((l) => ({
      ...shared, spare_code: t(l.spare_code), serial_number: t(l.serial_number), spare_name: t(l.spare_name), rma_no: t(l.rma_no),
      incident_id: t(l.incident_id), part_number: t(l.part_number), qty: t(l.qty), condition: t(l.condition),
    }))
    void run(async () => {
      let done = 0
      try {
        for (const [i, body] of bodies.entries()) { await erp.saveTrcReceipt(body, used[i].id); done += 1 }
      } catch (e) {
        if (done > 0) throw new Error(`${done} of ${bodies.length} lines were saved; line ${done + 1} could not be: ${(e as Error).message}`)
        throw e
      }
      // Edit: a saved line taken out of the table is deleted.
      const kept = new Set(used.map((l) => l.id).filter(Boolean))
      const gone = [...new Set([...(entry ? [entry.id] : []), ...group.map((g) => g.id)])].filter((id) => !kept.has(id))
      try {
        for (const id of gone) await erp.deleteTrcReceipt(id)
      } catch (e) {
        throw new Error(`Saved, but a removed line could not be deleted: ${(e as Error).message}`)
      }
      onSaved()
    }, 'This receipt could not be saved')
  }

  const lineInput = (l: ReceiveLine, n: number, k: 'spare_name' | 'part_number' | 'qty', ph: string, extra: Record<string, unknown> = {}) => (
    <input value={l[k]} placeholder={ph} aria-label={`${ph}, line ${n + 1}`} autoComplete="off"
           onChange={(e) => set(l.key, { [k]: e.target.value })} {...extra} />
  )
  const lineSelect = (l: ReceiveLine, n: number, k: 'condition', opts: Record<string, string>, label: string) => (
    <select value={l[k]} onChange={(e) => set(l.key, { [k]: e.target.value })} aria-label={`${label}, line ${n + 1}`}>
      <option value="">Select</option>
      {Object.entries(opts).map(([v, lb]) => <option key={v} value={v}>{lb}</option>)}
    </select>
  )

  return (
    <Dialog wide title={entry ? 'Edit receipt' : 'Receive from TRC'} subtitle="Spare back from the TRC" onClose={onClose}
            headAction={<FormFieldsButton defs={RECEIVE_FORM} fields={fields} title="Receive form fields" />}
            footer={<>
              {(bad || error || problem) ? <span className="error">{bad || error || problem}</span> : note && <span className="muted-sm">{note}</span>}
              <span className="crm-push" />
              <button className="btn" onClick={onClose}>Cancel</button>
              <button className="btn btn-primary" disabled={busy} onClick={save}>
                <IconCheck size={14} /> {busy ? 'Saving…' : entry ? 'Save changes' : 'Save receipt'}
              </button>
            </>}>
      <div className="spl">
        <div className="spl-grid">
          {fields.on('company_name') && <Field label="Company Name" required={fields.req('company_name')}><input value={head.company_name} placeholder="Customer company" onChange={(e) => setH('company_name', e.target.value)} /></Field>}
          {fields.on('location') && <Field label="Location" required={fields.req('location')}><input value={head.location} placeholder="City or site" onChange={(e) => setH('location', e.target.value)} /></Field>}
          {fields.on('received_date') && <Field label="Received Date" required={fields.req('received_date')}><input type="date" value={head.received_date} onChange={(e) => setH('received_date', e.target.value)} /></Field>}
          {fields.on('received_by') && <Field label="Received By" required={fields.req('received_by')}><input value={head.received_by} placeholder="Who received it" onChange={(e) => setH('received_by', e.target.value)} /></Field>}
          {fields.on('send_mode') && <Field label="Courier / By Hand" required={fields.req('send_mode')}>
            <select value={head.send_mode} onChange={(e) => setH('send_mode', e.target.value)}>
              <option value="">Select</option>
              {Object.entries(MODE).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </Field>}
          {fields.on('docket_no') && <Field label="Docket No" required={fields.req('docket_no')}><input value={head.docket_no} placeholder="Courier docket" onChange={(e) => setH('docket_no', e.target.value)} /></Field>}
          {fields.on('handover_date') && <Field label="Handover Date" required={fields.req('handover_date')}><input type="date" value={head.handover_date} onChange={(e) => setH('handover_date', e.target.value)} /></Field>}
          {fields.on('repair_status') && <Field label="Repair Status" required={fields.req('repair_status')}>
            <select value={head.repair_status} onChange={(e) => setH('repair_status', e.target.value)}>
              <option value="">Select</option>
              {Object.entries(STATUS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </Field>}
        </div>

        <div className="spl-head">
          <h3 className="itx-title"><IconBriefcase size={14} /> Spare details</h3>
          <span className="spl-count">{used.length} {used.length === 1 ? 'line' : 'lines'} · Qty {totalQty} · {backQty} back to stock</span>
        </div>
        <div className="spl-wrap">
          <table className="spl-table" ref={grid.ref} onKeyDown={grid.onKeyDown}>
            <colgroup>
              <col style={{ width: 40 }} />{fields.on('serial_number') && <col style={{ width: '13%' }} />}{fields.on('spare_name') && <col />}
              {fields.on('rma_no') && <col style={{ width: '11%' }} />}{fields.on('incident_id') && <col style={{ width: '11%' }} />}
              {fields.on('part_number') && <col style={{ width: '11%' }} />}{fields.on('qty') && <col style={{ width: 56 }} />}
              {fields.on('condition') && <col style={{ width: '14%' }} />}<col style={{ width: 40 }} />
            </colgroup>
            <thead><tr>
              <th className="spl-no">#</th>{fields.on('serial_number') && <th>Serial Number</th>}{fields.on('spare_name') && <th>Spare Name</th>}
              {fields.on('rma_no') && <th>RMA No</th>}{fields.on('incident_id') && <th>Incident ID</th>}{fields.on('part_number') && <th>Part Number</th>}
              {fields.on('qty') && <th className="spl-num">Qty</th>}{fields.on('condition') && <th>Reported Fault</th>}<th />
            </tr></thead>
            <tbody>
              {lines.map((l, n) => (
                <tr key={l.key}>
                  <td className="spl-no">{n + 1}</td>
                  {fields.on('serial_number') && <td className="spl-ac-cell">
                    <PickBox value={l.serial_number} items={serialItems} label={`Serial number, line ${n + 1}`} placeholder="Serial no." autoFocus={!entry && n === 0}
                             empty="No handover or return with that serial"
                             onChange={(v) => set(l.key, { serial_number: v })} onPick={(v) => lookUp(l, 'serial_number', v)} onLeave={() => lookUp(l, 'serial_number')} />
                  </td>}
                  {fields.on('spare_name') && <td>{lineInput(l, n, 'spare_name', 'Spare name')}</td>}
                  {fields.on('rma_no') && <td className="spl-ac-cell">
                    <PickBox value={l.rma_no} items={rmaItems} label={`RMA No, line ${n + 1}`} placeholder="RMA No" empty="Not on any handover, return or dispatch"
                             onChange={(v) => set(l.key, { rma_no: v })} onPick={(v) => lookUp(l, 'rma_no', v)} onLeave={() => lookUp(l, 'rma_no')}
                             invalid={lineBad(l, 'rma_no')} invalidText="Not on any handover, return or dispatch" />
                  </td>}
                  {fields.on('incident_id') && <td className="spl-ac-cell">
                    <PickBox value={l.incident_id} items={incidentItems} label={`Incident ID, line ${n + 1}`} placeholder="Incident ID" empty="Not on any handover, return or dispatch"
                             onChange={(v) => set(l.key, { incident_id: v })} onPick={(v) => lookUp(l, 'incident_id', v)} onLeave={() => lookUp(l, 'incident_id')}
                             invalid={lineBad(l, 'incident_id')} invalidText="Not on any handover, return or dispatch" />
                  </td>}
                  {fields.on('part_number') && <td>{lineInput(l, n, 'part_number', 'Part no.')}</td>}
                  {fields.on('qty') && <td className="spl-num">{lineInput(l, n, 'qty', '1', { inputMode: 'decimal', className: l.qty.trim() && !(Number(l.qty) >= 0) ? 'is-bad' : '' })}</td>}
                  {fields.on('condition') && <td>{lineSelect(l, n, 'condition', CONDITION, 'Reported Fault')}</td>}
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

        <div className="spl-grid spl-grid-4">
          {fields.on('use_spares') && <Field label="Use Spares" required={fields.req('use_spares')}><input value={head.use_spares} placeholder="Spares used in the repair" onChange={(e) => setH('use_spares', e.target.value)} /></Field>}
          {fields.on('fault_finding') && <Field label="Fault Finding" required={fields.req('fault_finding')}><input value={head.fault_finding} placeholder="What the TRC found" onChange={(e) => setH('fault_finding', e.target.value)} /></Field>}
          {fields.on('repair_done') && <Field label="Repair Done" required={fields.req('repair_done')}><input value={head.repair_done} placeholder="What the TRC repaired or replaced" onChange={(e) => setH('repair_done', e.target.value)} /></Field>}
          {fields.on('remarks') && <Field label="Remarks" required={fields.req('remarks')}><input value={head.remarks} placeholder="Anything worth noting" onChange={(e) => setH('remarks', e.target.value)} /></Field>}
        </div>
      </div>
    </Dialog>
  )
}

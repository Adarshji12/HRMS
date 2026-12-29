/* Dispatch Management → Handover to TRC: the "Handover To TRC" sheet as a list, laid out like
 * Return Detail — search and "Handover" on top, the sheet's columns below.
 * "Handover" (or Edit on a row) opens the entry form in a popup.
 *
 * Its own register (/erp/trc-handovers). Every field is optional, as on the sheet. "Returned
 * Ageing" is worked out by the server: days from the handover to the returned date, or to today. */

import { useState } from 'react'
import '../../styles/crm.css'
import { useQuery } from '../../lib/useQuery'
import { EmptyState, ErrorNote, Loading } from '../../components/ui'
import { IconBriefcase, IconCheck, IconEdit, IconPlus, IconSearch, IconTrash, IconUpload } from '../../components/Icons'
import { ColumnSettings, useColumns } from '../../components/ViewSettings'
import { RowMenu } from '../../components/RowMenu'
import ImportExport, { type IoColumn } from '../../components/ImportExport'
import { erp, type TrcHandover } from '../erp/api'
import { DateText, Dialog, Field, useRun } from '../erp/parts'
import { cells, heads, type Col } from '../erp/listColumns'
import { Pager, usePaged } from '../../components/Pager'
import { useGridKeys } from '../masters/SpareDispatches'
import { itemsOf, PickBox, type PickItem } from './PickBox'
import { DEMO, FormFieldsButton, useFormColumns, useFormFields, useFormIo } from './formFields'
import type { FieldDef } from '../../components/ViewSettings'

const CONDITION: Record<string, string> = { ok: 'Physically OK', damaged: 'Damaged' }
/* Where the spare stands at the TRC. The repair result itself is entered in Receive from TRC. */
const TRC_STATUS: Record<string, string> = {
  sent: 'Sent to TRC', under_repair: 'Under Repair', part_pending: 'Part Pending', ready: 'Ready to Collect',
}
/* Statuses older handovers were saved with, so they still read properly. */
const OLD_STATUS: Record<string, string> = {
  repair: 'Repair', scrap: 'Scrap (Non Repairable)', component_level_ok: 'Component Level OK', replaced: 'Replaced',
}
const STATUS_LABEL: Record<string, string> = { ...TRC_STATUS, ...OLD_STATUS }
const LABELS: Record<string, Record<string, string>> = { condition: CONDITION, status: STATUS_LABEL }

const text = (v: string | null) => v || '—'
const days = (n: number | null) => (n === null ? '—' : `${n} ${n === 1 ? 'day' : 'days'}`)

const ALL_COLUMNS: Array<Col<TrcHandover>> = [
  { key: 'pickup_challan', label: 'Pick Up Challan', td: (r) => text(r.pickup_challan ?? null) },
  { key: 'dc_number', label: 'D.C Number', className: 'itl-mono', td: (r) => text(r.dc_number) },
  { key: 'rma_no', label: 'RMA No', td: (r) => text(r.rma_no) },
  { key: 'incident_id', label: 'Incident ID', td: (r) => text(r.incident_id) },
  { key: 'company_name', label: 'Company Name', td: (r) => text(r.company_name) },
  { key: 'location', label: 'Location', td: (r) => text(r.location) },
  { key: 'spare_name', label: 'Spare Name', td: (r) => text(r.spare_name) },
  { key: 'part_number', label: 'Part Number', className: 'itl-mono', td: (r) => text(r.part_number) },
  { key: 'spare_description', label: 'Spare Description', title: (r) => r.spare_description || undefined, td: (r) => text(r.spare_description) },
  { key: 'serial_number', label: 'Serial Number', className: 'itl-mono', td: (r) => text(r.serial_number) },
  { key: 'qty', label: 'Qty', thClass: 'crm-num', className: 'crm-num', td: (r) => (r.qty === null ? '—' : String(Number(r.qty))) },
  { key: 'reported_fault', label: 'Reported Fault', title: (r) => r.reported_fault || undefined, td: (r) => text(r.reported_fault) },
  { key: 'final_remarks', label: 'Final Remarks', title: (r) => r.final_remarks || undefined, td: (r) => text(r.final_remarks) },
  { key: 'returned_date', label: 'Returned Date (if Returned by TRC)', td: (r) => <DateText iso={r.returned_date} /> },
  { key: 'returned_ageing', label: 'Returned Ageing', thClass: 'crm-num', className: 'crm-num', td: (r) => days(r.returned_ageing_days) },
]

/* Only the columns needed day to day show at first, so the list fits without scrolling sideways; the rest are a tick away under Columns. */
const SHOWN = new Set(['pickup_challan', 'company_name', 'spare_name', 'serial_number', 'qty', 'reported_fault', 'returned_date'])
const COLUMNS: Array<Col<TrcHandover>> = ALL_COLUMNS.map((c) => (SHOWN.has(c.key) ? c : { ...c, initial: false }))

const SEARCHED: Array<keyof TrcHandover> = [
  'pickup_challan', 'dc_number', 'spare_name', 'spare_code', 'serial_number', 'part_number', 'company_name', 'rma_no', 'incident_id', 'location',
]

/* ------------------------------------------------------------- the form --- */

type FieldSpec = {
  key: keyof TrcHandover; label: string; section: 'reference' | 'spare' | 'trc' | 'notes'
  type?: 'date' | 'number' | 'textarea' | 'select'; options?: Record<string, string>; placeholder?: string
}

const FIELDS: FieldSpec[] = [
  { key: 'pickup_challan', label: 'Pick Up Challan', section: 'reference', placeholder: 'From Return Detail' },
  { key: 'dc_number', label: 'D.C Number', section: 'reference', placeholder: 'e.g. SDC/26-27/0008' },
  { key: 'rma_no', label: 'RMA No', section: 'reference', placeholder: 'e.g. RMA-1024' },
  { key: 'incident_id', label: 'Incident ID', section: 'reference', placeholder: 'e.g. INC-5531' },
  { key: 'company_name', label: 'Company Name', section: 'reference', placeholder: 'Customer company' },
  { key: 'location', label: 'Location', section: 'reference', placeholder: 'City or site' },
  { key: 'spare_code', label: 'Spare Code', section: 'spare', placeholder: 'e.g. SP-001' },
  { key: 'spare_name', label: 'Spare Name', section: 'spare', placeholder: 'e.g. Power supply' },
  { key: 'part_number', label: 'Part Number', section: 'spare', placeholder: 'Manufacturer part no.' },
  { key: 'serial_number', label: 'Serial Number', section: 'spare', placeholder: 'Unit serial' },
  { key: 'qty', label: 'Qty', section: 'spare', type: 'number', placeholder: '0' },
  { key: 'returned_date', label: 'Returned Date (if Returned by TRC)', section: 'trc', type: 'date' },
  { key: 'spare_description', label: 'Spare Description', section: 'notes', type: 'textarea', placeholder: 'What the spare is, its condition…' },
  { key: 'reported_fault', label: 'Reported Fault', section: 'notes', type: 'textarea', placeholder: 'The fault as reported' },
  { key: 'final_remarks', label: 'Final Remarks', section: 'notes', type: 'textarea', placeholder: 'Anything worth noting' },
]


/* Import / Export: the same fields as the popup, in the same order. */
const IO: Array<IoColumn<TrcHandover>> = FIELDS.filter((f) => f.key !== 'spare_code').map((f) => ({
  key: String(f.key), label: f.label,
  get: (r: TrcHandover) => {
    const v = r[f.key]
    if (v === null || v === undefined) return ''
    if (f.key === 'qty') return Number(v)
    if (LABELS[f.key]) return LABELS[f.key][String(v)] ?? ''
    return String(v)
  },
  sample: f.type === 'date' ? '2026-12-18' : f.key === 'qty' ? '1' : f.key === 'spare_description' ? 'Physically OK' : LABELS[f.key] ? Object.values(LABELS[f.key])[0] : DEMO[String(f.key)] ?? '',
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

export default function TrcHandovers() {
  const COLS = useFormColumns('dispatch-handover-form', HANDOVER_FORM, COLUMNS)
  const ioCols = useFormIo('dispatch-handover-form', HANDOVER_FORM, IO)
  const columns = useColumns('dispatch-trc-handovers', COLS)
  const list = useQuery('dispatch-trc-handovers-list', () => erp.trcHandovers())
  const [q, setQ] = useState('')
  const [editing, setEditing] = useState<TrcHandover | 'new' | null>(null)
  const removing = useRun(() => list.reload())

  const needle = q.trim().toLowerCase()
  const rows = (list.data ?? []).filter((r) => !needle || SEARCHED.some((k) => String(r[k] ?? '').toLowerCase().includes(needle)))
  const { pageRows, pager } = usePaged(rows, q)

  function remove(r: TrcHandover) {
    if (!window.confirm(`Delete this entry${r.spare_name ? ` for “${r.spare_name}”` : ''}? This cannot be undone.`)) return
    void removing.run(() => erp.deleteTrcHandover(r.id), 'That entry could not be deleted')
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
          <ImportExport excel name="trc-handover" columns={ioCols} rows={rows} build={buildRow}
            save={(body) => erp.saveTrcHandover(body)} onDone={() => list.reload()} />
          <ColumnSettings defs={COLS} order={columns.pref.order} hidden={columns.pref.hidden}
            onSave={columns.save} onReset={columns.reset} />
          <button className="btn btn-primary" onClick={() => setEditing('new')}><IconPlus size={15} /> Handover</button>
        </div>
      </div>
      {list.error && <ErrorNote>{list.error}</ErrorNote>}
      {removing.error && <div style={{ marginBottom: 10 }}><ErrorNote>{removing.error}</ErrorNote></div>}
      <section className="card itl-card">
        {list.error ? null : !list.data ? <Loading /> : list.data.length === 0 ? (
          <EmptyState icon={<IconUpload size={22} />} title="No handover entries yet" body="Use Handover to add a spare sent to the TRC." />
        ) : rows.length === 0 ? (
          <EmptyState icon={<IconSearch size={22} />} title="Nothing matches" body="Change the search." />
        ) : (
          <><div className="table-wrap"><table className="itl">
            <thead><tr>
              {heads<TrcHandover>(columns.visible)}
              <th className="itl-c-act">Actions</th>
            </tr></thead>
            <tbody>
              {pageRows.map((r) => (
                <tr key={r.id} className="itl-click" title="Click to edit" onClick={() => { if (!window.getSelection()?.toString()) setEditing(r) }}>
                  {cells<TrcHandover>(columns.visible, r)}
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
          <Pager pager={pager} noun="handover" /></>
        )}
      </section>
      {editing && (
        <HandoverForm entry={editing === 'new' ? null : editing} group={editing === 'new' ? [] : (list.data ?? []).filter((x) => sameHandover(x, editing))} onClose={() => setEditing(null)}
                      onSaved={() => { setEditing(null); list.reload() }} />
      )}
    </div>
  )
}

/* ------------------------------------------------------ the handover, as lines --- */

/** Edit handover opens every line of its Pick Up Challan (an older one without a challan: of its D.C Number). */
const sameHandover = (a: TrcHandover, b: TrcHandover) => {
  if (a.id === b.id) return true
  const key = (h: TrcHandover) => ((h.pickup_challan ?? '').trim() ? `pc:${h.pickup_challan}` : (h.dc_number ?? '').trim() ? `dc:${h.dc_number}` : '').trim().toLowerCase()
  return Boolean(key(a)) && key(a) === key(b)
}

type HandoverLine = {
  key: number; id?: string; spare_code: string; serial_number: string; spare_name: string; rma_no: string; incident_id: string
  part_number: string; qty: string; reported_fault: string; spare_description: string
}
let lineSeq = 0
const blankLine = (): HandoverLine => ({
  key: ++lineSeq, spare_code: '', serial_number: '', spare_name: '', rma_no: '', incident_id: '', part_number: '', qty: '1',
  reported_fault: '', spare_description: '',
})
const lineUsed = (l: HandoverLine) =>
  Boolean(l.serial_number.trim() || l.spare_name.trim() || l.rma_no.trim() || l.incident_id.trim() || l.part_number.trim()
    || l.reported_fault.trim() || l.spare_description.trim())
const str = (v: unknown) => (v === null || v === undefined ? '' : String(v))
const norm = (v: unknown) => str(v).trim().toLowerCase()
type Earlier = Record<string, unknown>

/* Reported Fault on a handover line is picked from the same two choices as Receive from TRC. */
const DESCRIPTIONS = ['Physically OK', 'Damaged']

/** An earlier entry (a return, else a dispatch) as a handover line, serial number included. */
const lineFrom = (r: Earlier, key: number, _isReturn: boolean): HandoverLine => ({
  key, spare_code: str(r.spare_code), serial_number: str(r.serial_number), spare_name: str(r.spare_name),
  rma_no: str(r.rma_no), incident_id: str(r.incident_id), part_number: str(r.part_number),
  qty: r.qty === null || r.qty === undefined ? '1' : String(Number(r.qty)), reported_fault: '', spare_description: str(r.spare_description),
})

/** New handover / Edit handover, laid out like New dispatch: the challan on top, one line a faulty spare, then the TRC's result.
 *  Typing the D.C Number brings in that challan's returned spares (else its dispatched ones) as lines; an RMA No or Incident ID
 *  on a line fills that line. Each line is saved as its own handover entry, with the details above and below it. */
const HANDOVER_FORM: FieldDef[] = [
  { key: 'pickup_challan', label: 'Pick Up Challan', section: 'head' },
  { key: 'company_name', label: 'Company Name', section: 'head', fixed: true },
  { key: 'location', label: 'Location', section: 'head' },
  { key: 'returned_date', label: 'Returned Date', section: 'head' },
  { key: 'final_remarks', label: 'Final Remarks', section: 'head' },
  { key: 'serial_number', label: 'Serial Number', section: 'lines' },
  { key: 'spare_name', label: 'Spare Name', section: 'lines' },
  { key: 'rma_no', label: 'RMA No', section: 'lines' },
  { key: 'incident_id', label: 'Incident ID', section: 'lines' },
  { key: 'part_number', label: 'Part Number', section: 'lines' },
  { key: 'qty', label: 'Qty', section: 'lines' },
  { key: 'reported_fault', label: 'Reported Fault', section: 'lines' },
  { key: 'spare_description', label: 'Description', section: 'lines' },
]

function HandoverForm({ entry, group = [], onClose, onSaved }: { entry: TrcHandover | null; group?: TrcHandover[]; onClose: () => void; onSaved: () => void }) {
  const fields = useFormFields('dispatch-handover-form', HANDOVER_FORM)
  const [head, setHead] = useState(() => ({
    pickup_challan: str(entry?.pickup_challan), dc_number: str(entry?.dc_number), company_name: str(entry?.company_name), location: str(entry?.location),
    repair_status: str(entry?.repair_status),
    returned_date: str(entry?.returned_date), final_remarks: str(entry?.final_remarks),
  }))
  const [lines, setLines] = useState<HandoverLine[]>(() => entry
    ? [entry, ...group.filter((g) => g.id !== entry.id)].map((entry) => ({
        key: ++lineSeq, id: entry.id, spare_code: str(entry.spare_code), serial_number: str(entry.serial_number), spare_name: str(entry.spare_name),
        rma_no: str(entry.rma_no), incident_id: str(entry.incident_id), part_number: str(entry.part_number),
        qty: entry.qty === null ? '' : String(Number(entry.qty)), reported_fault: str(entry.reported_fault), spare_description: str(entry.spare_description),
      }))
    : Array.from({ length: 3 }, blankLine))
  const [bad, setBad] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const { busy, error, run } = useRun()
  const setH = (k: keyof typeof head, v: string) => { setHead((h) => ({ ...h, [k]: v })); setBad(null) }
  const set = (key: number, patch: Partial<HandoverLine>) => { setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l))); setBad(null) }
  const add = () => setLines((ls) => [...ls, blankLine()])
  const remove = (key: number) => setLines((ls) => (ls.length === 1 ? [blankLine()] : ls.filter((l) => l.key !== key)))
  const grid = useGridKeys(lines.length, add)

  const returns = useQuery('dispatch-returns-list', () => erp.spareReturns())
  const dispatches = useQuery('spare-dispatch-list:dispatch', () => erp.spareDispatches('dispatch'))
  const earlier = (): Array<{ rows: Earlier[]; isReturn: boolean; label: string }> => [
    { rows: (returns.data ?? []) as unknown as Earlier[], isReturn: true, label: 'Return Detail' },
    { rows: (dispatches.data ?? []) as unknown as Earlier[], isReturn: false, label: 'Dispatch Detail' },
  ]

  const fillHead = (r: Earlier) => setHead((h) => ({
    ...h, dc_number: h.dc_number || str(r.dc_number), pickup_challan: h.pickup_challan || str(r.pickup_challan), company_name: h.company_name || str(r.company_name),
    location: h.location || str(r.location),
  }))

  /* Pick Up Challan: the spares returned on that challan (Return Detail) come in as lines. */
  function lookUpChallan(typed = head.pickup_challan) {
    const needle = norm(typed)
    if (!needle || entry) return
    for (const src of earlier().filter((x) => x.isReturn)) {
      const hits = src.rows.filter((r) => norm(r.pickup_challan) === needle)
      if (hits.length === 0) continue
      fillHead(hits[0])
      setLines((ls) => {
        const kept = ls.filter(lineUsed)
        const id = (l: HandoverLine) => `${norm(l.rma_no)}|${norm(l.incident_id)}|${norm(l.serial_number)}|${norm(l.spare_name)}`
        const have = new Set(kept.map(id))
        const added = hits.map((r) => lineFrom(r, ++lineSeq, src.isReturn)).filter((l) => !have.has(id(l)))
        return [...kept, ...added].length ? [...kept, ...added] : [blankLine()]
      })
      setNote(`Filled ${hits.length} ${hits.length === 1 ? 'spare' : 'spares'} from ${src.label}.`)
      return
    }
    setNote(null)
  }

  /* RMA No / Incident ID / Serial Number on a line: that line's empty boxes (and the header's) from the newest entry with it. */
  function lookUpLine(l: HandoverLine, k: 'rma_no' | 'incident_id' | 'serial_number', typed = l[k]) {
    const needle = norm(typed)
    if (!needle) return
    for (const src of earlier()) {
      if (k === 'serial_number' && !src.isReturn) continue
      const r = src.rows.find((x) => norm(x[k]) === needle)
      if (!r) continue
      const from = lineFrom(r, l.key, src.isReturn)
      setLines((ls) => ls.map((x) => {
        if (x.key !== l.key) return x
        const next = { ...x }
        for (const f of ['spare_code', 'serial_number', 'spare_name', 'rma_no', 'incident_id', 'part_number', 'spare_description'] as const) {
          if (!next[f].trim() && from[f]) next[f] = from[f]
        }
        return next
      }))
      fillHead(r)
      setNote(`Filled from ${src.label}.`)
      return
    }
    setNote(null)
  }

  const used = lines.filter(lineUsed)
  const totalQty = used.reduce((n, l) => n + (Number(l.qty) || 0), 0)

  /* What the boxes offer, and what they accept: a D.C Number, RMA No or Incident ID from Return Detail or Dispatch Detail.
     A serial number is offered from Return Detail (the faulty units) but not required to be there. */
  const all = earlier()
  const hintOf = (r: Earlier) => [r.company_name, r.spare_name].filter(Boolean).join(' · ')
  const merge = (...lists: PickItem[][]) => {
    const seen = new Set<string>()
    return lists.flat().filter((i) => { const k = i.value.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true })
  }
  const challanItems = itemsOf(all[0].rows, 'pickup_challan', hintOf, 'return')
  const rmaItems = merge(itemsOf(all[0].rows, 'rma_no', hintOf), itemsOf(all[1].rows, 'rma_no', hintOf))
  const incidentItems = merge(itemsOf(all[0].rows, 'incident_id', hintOf), itemsOf(all[1].rows, 'incident_id', hintOf))
  const serialItems = itemsOf(all[0].rows, 'serial_number', hintOf, 'return')
  const loaded = Boolean(returns.data && dispatches.data)
  const known = (items: PickItem[], v: string) => !v.trim() || !loaded || items.some((i) => norm(i.value) === norm(v))
  // An old handover keeps whatever it was saved with; a new one is checked.
  const challanBad = !entry && !known(challanItems, head.pickup_challan)
  const lineBad = (l: HandoverLine, k: 'rma_no' | 'incident_id') => !entry && !known(k === 'rma_no' ? rmaItems : incidentItems, l[k])
  const problem = challanBad ? `Pick Up Challan “${head.pickup_challan.trim()}” is not in Return Detail. Pick one from the list.`
    : (() => {
        const n = lines.findIndex((l) => lineUsed(l) && (lineBad(l, 'rma_no') || lineBad(l, 'incident_id')))
        if (n < 0) return null
        const l = lines[n]
        return lineBad(l, 'rma_no') ? `Line ${n + 1}: RMA No “${l.rma_no.trim()}” is not in Return Detail or Dispatch Detail. Pick one from the list.`
          : `Line ${n + 1}: Incident ID “${l.incident_id.trim()}” is not in Return Detail or Dispatch Detail. Pick one from the list.`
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
      incident_id: t(l.incident_id), part_number: t(l.part_number), qty: t(l.qty), reported_fault: t(l.reported_fault),
      spare_description: t(l.spare_description),
    }))
    void run(async () => {
      let done = 0
      try {
        for (const [i, body] of bodies.entries()) { await erp.saveTrcHandover(body, used[i].id); done += 1 }
      } catch (e) {
        if (done > 0) throw new Error(`${done} of ${bodies.length} lines were saved; line ${done + 1} could not be: ${(e as Error).message}`)
        throw e
      }
      // Edit: a saved line taken out of the table is deleted.
      const kept = new Set(used.map((l) => l.id).filter(Boolean))
      const gone = [...new Set([...(entry ? [entry.id] : []), ...group.map((g) => g.id)])].filter((id) => !kept.has(id))
      try {
        for (const id of gone) await erp.deleteTrcHandover(id)
      } catch (e) {
        throw new Error(`Saved, but a removed line could not be deleted: ${(e as Error).message}`)
      }
      onSaved()
    }, 'This handover could not be saved')
  }

  const lineInput = (l: HandoverLine, n: number, k: keyof Omit<HandoverLine, 'key'>, ph: string, extra: Record<string, unknown> = {}) => (
    <input value={l[k]} placeholder={ph} aria-label={`${ph}, line ${n + 1}`} autoComplete="off"
           onChange={(e) => set(l.key, { [k]: e.target.value })} {...extra} />
  )

  return (
    <Dialog wide title={entry ? 'Edit handover' : 'New handover'} subtitle="Handover to TRC" onClose={onClose}
            headAction={<FormFieldsButton defs={HANDOVER_FORM} fields={fields} title="Handover form fields" />}
            footer={<>
              {(bad || error || problem) ? <span className="error">{bad || error || problem}</span> : note && <span className="muted-sm">{note}</span>}
              <span className="crm-push" />
              <button className="btn" onClick={onClose}>Cancel</button>
              <button className="btn btn-primary" disabled={busy} onClick={save}>
                <IconCheck size={14} /> {busy ? 'Saving…' : entry ? 'Save changes' : 'Save handover'}
              </button>
            </>}>
      <div className="spl">
        <div className="spl-grid spl-grid-3">
          {fields.on('pickup_challan') && <Field label="Pick Up Challan" required={fields.req('pickup_challan')}>
            <PickBox value={head.pickup_challan} items={challanItems} label="Pick Up Challan" autoFocus={!entry}
                     placeholder="Select or type the Pick Up Challan" empty={loaded ? 'No return with that Pick Up Challan' : 'Loading…'}
                     onChange={(v) => setH('pickup_challan', v)} onPick={(v) => lookUpChallan(v)} onLeave={() => lookUpChallan()}
                     invalid={challanBad} invalidText="Not in Return Detail" />
          </Field>}
          {fields.on('company_name') && <Field label="Company Name" required={fields.req('company_name')}><input value={head.company_name} placeholder="Customer company" onChange={(e) => setH('company_name', e.target.value)} /></Field>}
          {fields.on('location') && <Field label="Location" required={fields.req('location')}><input value={head.location} placeholder="City or site" onChange={(e) => setH('location', e.target.value)} /></Field>}
        </div>

        <div className="spl-head">
          <h3 className="itx-title"><IconBriefcase size={14} /> Spare details</h3>
          <span className="spl-count">{used.length} {used.length === 1 ? 'line' : 'lines'} · Qty {totalQty}</span>
        </div>
        <div className="spl-wrap">
          <table className="spl-table" ref={grid.ref} onKeyDown={grid.onKeyDown}>
            <colgroup>
              <col style={{ width: 40 }} />{fields.on('serial_number') && <col style={{ width: '13%' }} />}{fields.on('spare_name') && <col style={{ width: '15%' }} />}{fields.on('rma_no') && <col style={{ width: '11%' }} />}{fields.on('incident_id') && <col style={{ width: '11%' }} />}{fields.on('part_number') && <col style={{ width: '11%' }} />}{fields.on('qty') && <col style={{ width: 56 }} />}{fields.on('reported_fault') && <col />}{fields.on('spare_description') && <col style={{ width: '14%' }} />}<col style={{ width: 40 }} />
            </colgroup>
            <thead><tr>
              <th className="spl-no">#</th>{fields.on('serial_number') && <th>Serial Number</th>}{fields.on('spare_name') && <th>Spare Name</th>}{fields.on('rma_no') && <th>RMA No</th>}{fields.on('incident_id') && <th>Incident ID</th>}{fields.on('part_number') && <th>Part Number</th>}{fields.on('qty') && <th className="spl-num">Qty</th>}{fields.on('reported_fault') && <th>Reported Fault</th>}{fields.on('spare_description') && <th>Description</th>}<th />
            </tr></thead>
            <tbody>
              {lines.map((l, n) => (
                <tr key={l.key}>
                  <td className="spl-no">{n + 1}</td>
                  {fields.on('serial_number') && <td className="spl-ac-cell">
                    <PickBox value={l.serial_number} items={serialItems} label={`Serial number, line ${n + 1}`} placeholder="Faulty unit serial" empty="No return with that serial"
                             onChange={(v) => set(l.key, { serial_number: v })} onPick={(v) => lookUpLine(l, 'serial_number', v)} onLeave={() => lookUpLine(l, 'serial_number')} />
                  </td>}
                  {fields.on('spare_name') && <td>{lineInput(l, n, 'spare_name', 'Spare name')}</td>}
                  {fields.on('rma_no') && <td className="spl-ac-cell">
                    <PickBox value={l.rma_no} items={rmaItems} label={`RMA No, line ${n + 1}`} placeholder="RMA No" empty="No return or dispatch with that RMA No"
                             onChange={(v) => set(l.key, { rma_no: v })} onPick={(v) => lookUpLine(l, 'rma_no', v)} onLeave={() => lookUpLine(l, 'rma_no')}
                             invalid={lineBad(l, 'rma_no')} invalidText="Not in Return Detail or Dispatch Detail" />
                  </td>}
                  {fields.on('incident_id') && <td className="spl-ac-cell">
                    <PickBox value={l.incident_id} items={incidentItems} label={`Incident ID, line ${n + 1}`} placeholder="Incident ID" empty="No return or dispatch with that Incident ID"
                             onChange={(v) => set(l.key, { incident_id: v })} onPick={(v) => lookUpLine(l, 'incident_id', v)} onLeave={() => lookUpLine(l, 'incident_id')}
                             invalid={lineBad(l, 'incident_id')} invalidText="Not in Return Detail or Dispatch Detail" />
                  </td>}
                  {fields.on('part_number') && <td>{lineInput(l, n, 'part_number', 'Part no.')}</td>}
                  {fields.on('qty') && <td className="spl-num">{lineInput(l, n, 'qty', '1', { inputMode: 'decimal', className: l.qty.trim() && !(Number(l.qty) >= 0) ? 'is-bad' : '' })}</td>}
                  {fields.on('reported_fault') && <td>
                    <select value={l.reported_fault} onChange={(e) => set(l.key, { reported_fault: e.target.value })} aria-label={`Reported Fault, line ${n + 1}`}>
                      <option value="">Select</option>
                      {DESCRIPTIONS.map((d) => <option key={d} value={d}>{d}</option>)}
                      {l.reported_fault && !DESCRIPTIONS.includes(l.reported_fault) && <option value={l.reported_fault}>{l.reported_fault}</option>}
                    </select>
                  </td>}
                  {fields.on('spare_description') && <td>{lineInput(l, n, 'spare_description', 'Description')}</td>}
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

        <div className="spl-head">
          <h3 className="itx-title"><IconUpload size={14} /> TRC details</h3>
        </div>
        <div className="spl-grid" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
          {fields.on('returned_date') && <Field label="Returned Date (if Returned by TRC)" required={fields.req('returned_date')}><input type="date" value={head.returned_date} onChange={(e) => setH('returned_date', e.target.value)} /></Field>}
          {fields.on('final_remarks') && <Field label="Final Remarks" required={fields.req('final_remarks')}><input value={head.final_remarks} placeholder="Anything worth noting" onChange={(e) => setH('final_remarks', e.target.value)} /></Field>}
        </div>
      </div>
    </Dialog>
  )
}

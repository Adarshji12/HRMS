/* Dispatch Master → Stock: the fresh spare dispatch sheet as a list, laid out like
 * the Items master — search and "New stock" on top, the sheet's columns below.
 * "New stock" (or Edit on a row) opens the entry form in a popup.
 *
 * Its own register (/erp/spare-dispatches): not linked to items, stock,
 * dispatches or tickets. Every field is optional, as on the sheet. */

import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import '../../styles/crm.css'
import { useQuery } from '../../lib/useQuery'
import { EmptyState, ErrorNote, Loading } from '../../components/ui'
import { IconBriefcase, IconCheck, IconEdit, IconPlus, IconSearch, IconTrash, IconTruck } from '../../components/Icons'
import { ColumnSettings, useColumns, type FieldDef } from '../../components/ViewSettings'
import { RowMenu } from '../../components/RowMenu'
import ImportExport, { type IoColumn } from '../../components/ImportExport'
import { erp, type SpareDispatch } from '../erp/api'
import { crm } from '../crm/api'
import { DateText, Dialog, Field, SearchSelect, useRun, type PickOption } from '../erp/parts'
import { FormFieldsButton, useFormColumns, useFormFields, useFormIo } from '../dispatch/formFields'
import { cells, heads, type Col } from '../erp/listColumns'
import { Pager, usePaged } from '../../components/Pager'

const MODE: Record<string, string> = { courier: 'Courier', by_hand: 'By Hand' }
const STATUS: Record<string, string> = { in_transit: 'In Transit', delivered: 'Delivered', returned: 'Returned' }

const text = (v: string | null) => v || '—'
/** The status shown is the dispatch's own, as saved. A later Return Detail entry does not change it here. */
const shownStatus = (r: SpareDispatch) => r.delivery_status
const days = (n: number | null) => (n === null ? '—' : `${n} ${n === 1 ? 'day' : 'days'}`)

const COLUMNS: Array<Col<SpareDispatch>> = [
  { key: 'entry_date', label: 'Date', td: (r) => <DateText iso={r.entry_date} /> },
  { key: 'remarks', label: 'Remarks', title: (r) => r.remarks || undefined, td: (r) => text(r.remarks) },
  { key: 'dc_number', label: 'D.C Number', td: (r) => text(r.dc_number) },
  { key: 'rma_no', label: 'RMA No', td: (r) => text(r.rma_no) },
  { key: 'incident_id', label: 'Incident ID', td: (r) => text(r.incident_id) },
  { key: 'company_name', label: 'Company Name', td: (r) => text(r.company_name) },
  { key: 'location', label: 'Location', td: (r) => text(r.location) },
  { key: 'spare_code', label: 'Spare Code', className: 'itl-mono', td: (r) => text(r.spare_code) },
  { key: 'spare_name', label: 'Spare Name', td: (r) => text(r.spare_name) },
  { key: 'category', label: 'Category', td: (r) => text(r.category ?? null) },
  { key: 'part_number', label: 'Part Number', className: 'itl-mono', td: (r) => text(r.part_number) },
  { key: 'spare_description', label: 'Spare Description', title: (r) => r.spare_description || undefined, td: (r) => text(r.spare_description) },
  { key: 'serial_number', label: 'Serial Number', className: 'itl-mono', td: (r) => text(r.serial_number) },
  { key: 'qty', label: 'Qty', thClass: 'crm-num', className: 'crm-num', td: (r) => (r.qty === null ? '—' : String(Number(r.qty))) },
  { key: 'rate', label: 'Rate', thClass: 'crm-num', className: 'crm-num', td: (r) => (r.rate === null ? '—' : Number(r.rate).toLocaleString('en-IN', { maximumFractionDigits: 2 })) },
  { key: 'send_mode', label: 'Courier / By Hand', td: (r) => (r.send_mode ? MODE[r.send_mode] : '—') },
  { key: 'docket_no', label: 'Docket No', td: (r) => text(r.docket_no) },
  { key: 'dispatch_date', label: 'Dispatch Date', td: (r) => <DateText iso={r.dispatch_date} /> },
  { key: 'delivery_date', label: 'Delivery Date', td: (r) => <DateText iso={r.delivery_date} /> },
  { key: 'delivery_status', label: 'Delivery Status', td: (r) => { const st = shownStatus(r); return st ? STATUS[st] : '—' } },
  { key: 'ageing', label: 'Ageing (if not yet returned)', thClass: 'crm-num', className: 'crm-num', td: (r) => days(r.ageing_days) },
]

/* Stock only: one Qty — what is in stock now. It drops on dispatch and rises when a spare comes back from the TRC. */
const AVAILABLE: Col<SpareDispatch> = {
  key: 'available', label: 'Qty', thClass: 'crm-num', className: 'crm-num',
  title: (r) => `Received ${Number(r.qty ?? 0)} · dispatched ${Number(r.dispatched_qty ?? 0)} · back from TRC ${Number(r.returned_qty ?? 0)}`,
  td: (r) => {
    const n = Number(r.available_qty ?? r.qty ?? 0)
    return <strong style={{ color: n <= 0 ? 'var(--status-critical)' : 'var(--status-good)' }}>{n.toLocaleString('en-IN', { maximumFractionDigits: 3 })}</strong>
  },
}

/* Stock only: Fresh, or how many times this entry came back from the TRC repaired. */
const STOCK_STATUS: Col<SpareDispatch> = {
  key: 'stock_status', label: 'Status',
  td: (r) => {
    const n = Number(r.repaired_times ?? 0)
    return n > 0
      ? <span className="spl-rep" title={`Repaired ${n} ${n === 1 ? 'time' : 'times'}`}>{n}× repaired</span>
      : <span className="spl-rep is-fresh">Fresh</span>
  },
}

/* Master → Stock lists exactly what its popup asks for, in the same order. */
const pick = (k: string) => COLUMNS.find((c) => c.key === k)!
const BASIC_COLUMNS: Array<Col<SpareDispatch>> = [
  'entry_date', 'category', 'spare_name', 'part_number', 'serial_number', 'stock_status', 'available', 'rate', 'spare_description', 'remarks',
].map((k) => (k === 'available' ? AVAILABLE : k === 'stock_status' ? STOCK_STATUS : pick(k)))

const BADGE: Record<string, string> = { in_transit: 'badge badge-warning', delivered: 'badge badge-success', returned: 'badge badge-info' }
/* Dispatch Detail: one column for each field of the New dispatch popup, in its order: no more, no fewer.
   The ones needed day to day show at first; the rest are a tick away under Columns. */
const FULL_COLUMNS: Array<Col<SpareDispatch>> = [
  pick('entry_date'), pick('dc_number'), pick('company_name'),
  { ...pick('location'), initial: false },
  { ...pick('send_mode'), initial: false },
  { ...pick('docket_no'), initial: false },
  pick('serial_number'), pick('spare_name'), { ...pick('rma_no'), initial: false }, { ...pick('incident_id'), initial: false },
  { ...pick('part_number'), initial: false },
  pick('qty'),
  { ...pick('rate'), initial: false },
  { ...pick('dispatch_date'), initial: false },
  { ...pick('delivery_date'), initial: false },
  { ...pick('remarks'), initial: false },
  { key: 'delivery_status', label: 'Delivery Status', td: (r) => { const st = shownStatus(r); return st ? <span className={BADGE[st]}>{STATUS[st]}</span> : '—' } },
]

const SEARCHED: Array<keyof SpareDispatch> = [
  'spare_name', 'spare_code', 'serial_number', 'part_number', 'company_name', 'docket_no', 'dc_number', 'rma_no', 'incident_id', 'location', 'category',
]

/* Import / Export for Dispatch Detail. */
const IO: Array<IoColumn<SpareDispatch>> = [
  { key: 'entry_date', label: 'Date', get: (r) => r.entry_date ?? '', sample: '2026-12-18' },
  { key: 'rma_no', label: 'RMA No', get: (r) => r.rma_no ?? '', sample: 'RMA-1024' },
  { key: 'incident_id', label: 'Incident ID', get: (r) => r.incident_id ?? '', sample: 'INC-5531' },
  { key: 'spare_code', label: 'Spare Code', get: (r) => r.spare_code ?? '', sample: 'SP-001' },
  { key: 'spare_name', label: 'Spare Name', get: (r) => r.spare_name ?? '', sample: 'Power supply' },
  { key: 'part_number', label: 'Part Number', get: (r) => r.part_number ?? '', sample: 'PS-500' },
  { key: 'serial_number', label: 'Serial Number', get: (r) => r.serial_number ?? '', sample: 'SN123456' },
  { key: 'qty', label: 'Qty', get: (r) => (r.qty === null ? '' : Number(r.qty)), sample: '1' },
  { key: 'rate', label: 'Rate', get: (r) => (r.rate === null ? '' : Number(r.rate)), sample: '2500' },
  { key: 'spare_description', label: 'Spare Description', get: (r) => r.spare_description ?? '', sample: '500W PSU' },
  { key: 'remarks', label: 'Remarks', get: (r) => r.remarks ?? '', sample: 'Urgent' },
]

/* Import / Export for Dispatch Detail: every field of the New dispatch popup (useFormIo puts them in its order). */
const IO_DISPATCH: Array<IoColumn<SpareDispatch>> = [
  ...IO.filter((c) => c.key !== 'spare_code' && c.key !== 'spare_description'),
  { key: 'company_name', label: 'Company Name', get: (r) => r.company_name ?? '', sample: 'Acme Pvt Ltd' },
  { key: 'location', label: 'Location', get: (r) => r.location ?? '', sample: 'Delhi' },
  { key: 'send_mode', label: 'Courier / By Hand', get: (r) => (r.send_mode ? MODE[r.send_mode] : ''), sample: 'Courier' },
  { key: 'docket_no', label: 'Docket No', get: (r) => r.docket_no ?? '', sample: 'DK12345' },
  { key: 'dispatch_date', label: 'Dispatch Date', get: (r) => r.dispatch_date ?? '', sample: '2026-12-18' },
  { key: 'delivery_date', label: 'Delivery Date', get: (r) => r.delivery_date ?? '', sample: '2026-12-20' },
  { key: 'delivery_status', label: 'Delivery Status', get: (r) => (r.delivery_status ? STATUS[r.delivery_status] : ''), sample: 'In Transit' },
]

/* Import / Export for Master → Stock: the fields of the New stock popup, in its order and with its labels:
   the line (Category … Description), then Date and Remarks. The popup has no Spare Code, so neither does the sheet. */
const IO_CATEGORY: IoColumn<SpareDispatch> = { key: 'category', label: 'Category', get: (r) => r.category ?? '', sample: 'Laptop' }
const pickIo = (k: string) => (k === 'category' ? IO_CATEGORY : IO.find((c) => c.key === k)!)
const IO_STOCK: Array<IoColumn<SpareDispatch>> = [
  ...['category', 'spare_name', 'part_number', 'serial_number', 'qty', 'rate'].map(pickIo),
  { ...pickIo('spare_description'), label: 'Description' },
  ...['entry_date', 'remarks'].map(pickIo),
]

/** A date as Excel or a person writes it — 2026-12-18, 18-12-2026 or 18/12/2026 — as YYYY-MM-DD. */
function isoDate(raw: string): string | null {
  const v = raw.trim()
  if (!v) return null
  let m = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/)
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`
  m = v.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/)
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`
  throw new Error(`Date “${v}” is not a date — use DD-MM-YYYY.`)
}

function buildRow(rec: Record<string, string>): Record<string, unknown> {
  const t = (k: string) => (rec[k] ?? '').trim() || null
  const qty = t('qty')
  if (qty !== null && !(Number(qty) >= 0)) throw new Error(`Qty “${qty}” must be a number, 0 or more.`)
  const rate = t('rate')
  if (rate !== null && !(Number(rate) >= 0)) throw new Error(`Rate “${rate}” must be a number, 0 or more.`)
  const modeText = (t('send_mode') ?? '').toLowerCase().replace(/[\s-]+/g, '_')
  if (modeText && !(modeText in MODE)) throw new Error('Courier / By Hand must be Courier or By Hand.')
  const statusText = (t('delivery_status') ?? '').toLowerCase().replace(/[\s-]+/g, '_')
  const status = statusText ? Object.keys(STATUS).find((k) => k === statusText) ?? null : null
  if (statusText && !status) throw new Error(`Delivery Status must be In Transit, Delivered or Returned.`)
  return {
    entry_date: isoDate(rec.entry_date ?? ''), rma_no: t('rma_no'), incident_id: t('incident_id'), location: t('location'),
    company_name: t('company_name'), send_mode: modeText || null, docket_no: t('docket_no'),
    dispatch_date: isoDate(rec.dispatch_date ?? ''), delivery_date: isoDate(rec.delivery_date ?? ''),
    spare_code: t('spare_code'), spare_name: t('spare_name'), part_number: t('part_number'), serial_number: t('serial_number'), qty, rate,
    delivery_status: status, spare_description: t('spare_description'), remarks: t('remarks'), category: t('category'),
  }
}

/** Also shown as Dispatch Management → Dispatch Detail, where the button reads "Dispatch" (`addLabel`, `noun`). */
export default function SpareDispatches({ addLabel = 'New stock', noun = 'stock', full = false }: { addLabel?: string; noun?: string; full?: boolean } = {}) {
  const formCols = useFormColumns('dispatch-dispatch-form', DISPATCH_FORM, FULL_COLUMNS, ['dc_number'])
  const dispatchIo = useFormIo('dispatch-dispatch-form', DISPATCH_FORM, IO_DISPATCH)
  const DEFS = full ? formCols : BASIC_COLUMNS
  const columns = useColumns(full ? 'dispatch-detail' : 'dispatch-stock-basic', DEFS)
  const kind = full ? 'dispatch' : 'stock'
  const list = useQuery(`spare-dispatch-list:${kind}`, () => erp.spareDispatches(kind))
  const [q, setQ] = useState('')
  const [status, setStatus] = useState('')
  const [cat, setCat] = useState('')
  const categories = useSpareCategories(!full)
  const catNames = [...new Set([...categories, ...(list.data ?? []).map((r) => r.category ?? '').filter(Boolean)])]
  const [editing, setEditing] = useState<SpareDispatch | 'new' | null>(null)
  const removing = useRun(() => list.reload())

  const needle = q.trim().toLowerCase()
  const rows = (list.data ?? []).filter((r) =>
    (!status || shownStatus(r) === status)
    && (!cat || (r.category ?? '') === cat)
    && (!needle || SEARCHED.some((k) => String(r[k] ?? '').toLowerCase().includes(needle))))
  const { pageRows, pager } = usePaged(rows, `${q}|${status}|${cat}`)

  function remove(r: SpareDispatch) {
    if (!window.confirm(`Delete this entry${r.spare_name ? ` for “${r.spare_name}”` : ''}? This cannot be undone.`)) return
    void removing.run(() => erp.deleteSpareDispatch(r.id), 'That entry could not be deleted')
  }

  return (
    <div className="crm">
      <div className="crm-bar itl-bar">
        <div className="crm-search" style={{ maxWidth: 360 }}>
          <IconSearch size={15} />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)}
                 placeholder={full ? 'Search spare, serial, part, company, docket' : 'Search spare, code, serial, part'} />
        </div>
        {full && (
          <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Delivery status">
            <option value="">Any status</option>
            {Object.entries(STATUS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        )}
        {!full && (
          <select value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Category">
            <option value="">All categories</option>
            {catNames.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        )}
        {list.data && (!full && cat ? <CategorySummary name={cat} rows={rows} /> : <span className="itl-count">{rows.length} of {list.data.length} entries</span>)}
        <div className="crm-push" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <ImportExport excel name={full ? 'dispatch' : 'stock'} columns={full ? dispatchIo : IO_STOCK} rows={rows} build={buildRow}
            save={(body) => erp.saveSpareDispatch({ ...body, kind })} onDone={() => list.reload()} />
          <ColumnSettings defs={DEFS} order={columns.pref.order} hidden={columns.pref.hidden}
            onSave={columns.save} onReset={columns.reset} />
          <button className="btn btn-primary" onClick={() => setEditing('new')}><IconPlus size={15} /> {addLabel}</button>
        </div>
      </div>
      {list.error && <ErrorNote>{list.error}</ErrorNote>}
      {removing.error && <div style={{ marginBottom: 10 }}><ErrorNote>{removing.error}</ErrorNote></div>}
      <section className="card itl-card">
        {list.error ? null : !list.data ? <Loading /> : list.data.length === 0 ? (
          <EmptyState icon={<IconTruck size={22} />} title={`No ${noun} entries yet`} body={`Use ${addLabel} to add a fresh spare dispatch.`} />
        ) : rows.length === 0 ? (
          <EmptyState icon={<IconSearch size={22} />} title="Nothing matches" body={full ? 'Change the search or the status.' : 'Change the search.'} />
        ) : (
          <><div className="table-wrap"><table className="itl">
            <thead><tr>
              {heads<SpareDispatch>(columns.visible)}
              <th className="itl-c-act">Actions</th>
            </tr></thead>
            <tbody>
              {pageRows.map((r) => (
                <tr key={r.id} className="itl-click" title="Click to edit" onClick={() => { if (!window.getSelection()?.toString()) setEditing(r) }}>
                  {cells<SpareDispatch>(columns.visible, r)}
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
          <Pager pager={pager} noun="record" /></>
        )}
      </section>
      {editing === 'new' && !full && (
        <StockLinesForm onClose={() => setEditing(null)} onSaved={() => { setEditing(null); list.reload() }} />
      )}
      {editing === 'new' && full && (
        <DispatchLinesForm onClose={() => setEditing(null)} onSaved={() => { setEditing(null); list.reload() }} />
      )}
      {editing && editing !== 'new' && !full && (
        <StockLinesForm entry={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); list.reload() }} />
      )}
      {editing && editing !== 'new' && full && (
        <DispatchLinesForm entry={editing} group={editing.dc_number ? (list.data ?? []).filter((x) => x.dc_number === editing.dc_number) : [editing]} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); list.reload() }} />
      )}
    </div>
  )
}

/** Dispatch Master → Category: the active category names, in the master's order. */
function useSpareCategories(enabled = true): string[] {
  const q = useQuery('crm-master-spare-categories', () => crm.masters<{ name: string; is_active?: boolean }>('spare-categories'), { enabled })
  return (q.data ?? []).filter((c) => c.is_active !== false).map((c) => c.name)
}

/** One line for the chosen category: how much is in stock, and how much of it is fresh or repaired. */
function CategorySummary({ name, rows }: { name: string; rows: SpareDispatch[] }) {
  let total = 0, fresh = 0
  for (const r of rows) {
    const n = Math.max(0, Number(r.available_qty ?? r.qty ?? 0))
    total += n
    if (!(Number(r.repaired_times ?? 0) > 0)) fresh += n
  }
  const f = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 3 })
  return <span className="itl-count"><strong>{name}</strong> · {f(total)} in stock · Fresh {f(fresh)} · Repaired {f(total - fresh)}</span>
}

/* ------------------------------------------------------------- the form --- */

/** Every column the server stores, so an edit sends back what the popup does not show. */
const STORED: Array<keyof SpareDispatch> = [
  'entry_date', 'remarks', 'dc_number', 'rma_no', 'incident_id', 'company_name', 'location', 'spare_code', 'spare_name', 'part_number',
  'spare_description', 'serial_number', 'qty', 'rate', 'send_mode', 'docket_no', 'dispatch_date', 'delivery_date', 'delivery_status',
  'stock_condition', 'repair_count', 'category',
]

const today = () => new Date().toISOString().slice(0, 10)

/* ------------------------------------------------- moving around a line table --- */

/** Arrow keys and Enter move between the cells of a line table, as in a spreadsheet.
 *  ↑ ↓ keep the column; ← → move once the caret is at the start / end of the text; Enter goes down,
 *  and on the last line adds a new one (`onAdd`) and lands in the same column of it. */
export function useGridKeys(rowCount: number, onAdd: () => void, onEnter?: (row: number) => void) {
  const table = useRef<HTMLTableElement>(null)
  const pending = useRef<number | null>(null)
  const cellsOf = (tr: Element | null | undefined) =>
    tr ? [...tr.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLButtonElement>('input, select, .ss-btn')].filter((n) => !n.closest('.ss-pop')) : []
  useEffect(() => {
    if (pending.current === null || !table.current) return
    const rows = table.current.tBodies[0]?.rows
    const last = rows?.[rows.length - 1]
    cellsOf(last)[pending.current]?.focus()
    pending.current = null
  }, [rowCount])
  function onKeyDown(e: KeyboardEvent<HTMLTableElement>) {
    const el = e.target as HTMLElement
    // The dropdown's own list takes the arrows while it is open.
    if (el.closest('.ss-pop') || el.closest('.ss.is-open') || el.closest('.spl-ac.is-open')) return
    if (!(el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el.classList.contains('ss-btn'))) return
    const tr = el.closest('tr')
    if (!tr || !tr.parentElement || tr.parentElement.tagName !== 'TBODY') return
    const col = cellsOf(tr).indexOf(el as HTMLInputElement)
    const go = (target: Element | null | undefined, at: number) => {
      const next = cellsOf(target)[at]
      if (!next) return false
      e.preventDefault()
      next.focus()
      if (next instanceof HTMLInputElement) next.select()
      return true
    }
    const isText = el instanceof HTMLInputElement
    // On a closed dropdown Enter / Space open it; the arrows still move between cells.
    if (el.classList.contains('ss-btn') && (e.key === 'Enter' || e.key === ' ')) return
    const start = isText ? el.selectionStart ?? 0 : 0
    const end = isText ? el.selectionEnd ?? 0 : 0
    const len = isText ? el.value.length : 0
    if (e.key === 'ArrowUp' && !(el instanceof HTMLSelectElement)) go(tr.previousElementSibling, col)
    else if (e.key === 'ArrowDown' && !(el instanceof HTMLSelectElement)) go(tr.nextElementSibling, col)
    else if (e.key === 'ArrowLeft' && start === 0 && end === 0) {
      if (!go(tr, col - 1)) go(tr.previousElementSibling, cellsOf(tr.previousElementSibling).length - 1)
    } else if (e.key === 'ArrowRight' && start === len && end === len) {
      if (!go(tr, col + 1)) go(tr.nextElementSibling, 0)
    } else if (e.key === 'Enter') {
      onEnter?.([...tr.parentElement.children].indexOf(tr))
      if (!go(tr.nextElementSibling, col)) { e.preventDefault(); pending.current = col; onAdd() }
    }
  }
  return { ref: table, onKeyDown }
}

/* ------------------------------------------------------- new stock, as lines --- */

type StockLine = {
  key: number; category: string; spare_code: string; spare_name: string; part_number: string; serial_number: string
  qty: string; rate: string; spare_description: string
}
let lineSeq = 0
const blankLine = (from?: StockLine): StockLine => ({
  key: ++lineSeq, serial_number: '', qty: '1', category: from?.category ?? '',
  spare_code: from?.spare_code ?? '', spare_name: from?.spare_name ?? '', part_number: from?.part_number ?? '',
  rate: from?.rate ?? '', spare_description: from?.spare_description ?? '',
})
const lineUsed = (l: StockLine) =>
  Boolean(l.spare_code.trim() || l.spare_name.trim() || l.part_number.trim() || l.serial_number.trim() || l.rate.trim() || l.spare_description.trim())

/** Dispatch Master → New stock: a date, then one line a spare, as on the ERP's item tables. Each line is saved as its own
 *  Stock entry. "Add item" copies the line above without its serial, so five units of one spare are quick to enter.
 *  Edit (`entry`) is the same form with that entry filled in on the first line (its Qty as it was received); lines added
 *  under it are saved as new Stock entries. */
function StockLinesForm({ entry, onClose, onSaved }: { entry?: SpareDispatch; onClose: () => void; onSaved: () => void }) {
  const str = (v: unknown) => (v === null || v === undefined ? '' : String(v))
  const num = (v: unknown) => (v === null || v === undefined || v === '' ? '' : String(Number(v)))
  const [date, setDate] = useState(entry ? str(entry.entry_date) : today())
  const [remarks, setRemarks] = useState(entry ? str(entry.remarks) : '')
  const [entryKey] = useState(() => ++lineSeq)
  const [lines, setLines] = useState<StockLine[]>(() => entry
    ? [{
        key: entryKey, category: str(entry.category), spare_code: str(entry.spare_code), spare_name: str(entry.spare_name), part_number: str(entry.part_number),
        serial_number: str(entry.serial_number), qty: num(entry.qty), rate: num(entry.rate), spare_description: str(entry.spare_description),
      }, ...Array.from({ length: 4 }, () => blankLine())]
    : Array.from({ length: 5 }, () => blankLine()))
  const [bad, setBad] = useState<string | null>(null)
  const { busy, error, run } = useRun()
  const set = (key: number, patch: Partial<StockLine>) => { setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l))); setBad(null) }
  const add = () => setLines((ls) => [...ls, blankLine(ls[ls.length - 1])])
  /* Enter on a filled line copies it into the empty line below (all but the serial number); a click does not. */
  const copyDown = (row: number) => setLines((ls) => {
    const from = ls[row], below = ls[row + 1]
    if (!from || !below || !lineUsed(from) || lineUsed(below)) return ls
    return ls.map((l, i) => (i === row + 1 ? { ...blankLine(from), key: l.key, qty: from.qty } : l))
  })
  const grid = useGridKeys(lines.length, add, copyDown)
  const remove = (key: number) => setLines((ls) => (ls.length === 1 ? [blankLine()] : ls.filter((l) => l.key !== key || (entry && key === entryKey))))
  const categories = useSpareCategories()

  const used = lines.filter(lineUsed)
  /* A serial number names one unit, so a line with one has Qty 1; more units each need a line and a serial of their own. */
  const serialMany = (l: StockLine) => Boolean(l.serial_number.trim()) && Number(l.qty) > 1
  const manyMsg = (n: number, l: StockLine) =>
    `Line ${n + 1}: serial number ${l.serial_number.trim()} can be on one unit only. Keep Qty 1, or add ${Number(l.qty)} lines, each with its own serial number.`
  /* A serial number is unique within its category, so a line with a serial needs a category. */
  const serialKey = (l: StockLine) => `${l.category.trim().toLowerCase()}|${l.serial_number.trim().toLowerCase()}`
  const needsCategory = (l: StockLine) => Boolean(l.serial_number.trim()) && !l.category.trim()
  const categoryMsg = (n: number | null, l: StockLine) => `${n === null ? '' : `Line ${n + 1}: `}choose the Category for serial number ${l.serial_number.trim()}.`
  const serialCount = new Map<string, number>()
  for (const l of used) { if (l.serial_number.trim()) serialCount.set(serialKey(l), (serialCount.get(serialKey(l)) ?? 0) + 1) }
  const isDup = (l: StockLine) => Boolean(l.serial_number.trim()) && (serialCount.get(serialKey(l)) ?? 0) > 1

  function save() {
    if (entry && !lineUsed(lines[0])) { setBad('Line 1: enter the Spare Name.'); return }
    if (used.length === 0) { setBad('Add at least one spare.'); return }
    for (const [n, l] of lines.entries()) {
      if (!lineUsed(l)) continue
      if (!l.spare_code.trim() && !l.spare_name.trim()) { setBad(`Line ${n + 1}: enter the Spare Name.`); return }
      if (!(Number(l.qty) > 0)) { setBad(`Line ${n + 1}: enter a Qty of 1 or more.`); return }
      if (serialMany(l)) { setBad(manyMsg(n, l)); return }
      if (l.rate && !(Number(l.rate) >= 0)) { setBad(`Line ${n + 1}: Rate must be a number.`); return }
      if (needsCategory(l)) { setBad(categoryMsg(n, l)); return }
      if (isDup(l)) { setBad(`Serial number ${l.serial_number.trim()} under ${l.category.trim() || 'no category'} is entered twice.`); return }
    }
    if (entry) { saveEdit(); return }
    const t = (v: string) => v.trim() || null
    void run(async () => {
      await erp.saveStockLines({
        lines: used.map((l) => ({
          kind: 'stock', entry_date: date || null, remarks: t(remarks), category: t(l.category),
          spare_code: t(l.spare_code), spare_name: t(l.spare_name), part_number: t(l.part_number), serial_number: t(l.serial_number),
          qty: t(l.qty), rate: t(l.rate), spare_description: t(l.spare_description),
        })),
      })
      onSaved()
    }, 'This stock could not be saved')
  }

  /* Edit: the first line is the entry, saved over itself (what the table does not show, Spare Code and the dispatch
     fields, is sent back as it is); any other filled line becomes a new Stock entry. Checked above, as New stock is. */
  function saveEdit() {
    if (!entry) return
    const l = lines[0]
    const t = (v: string) => v.trim() || null
    const added = used.filter((x) => x.key !== entryKey)
    const body: Record<string, unknown> = Object.fromEntries(STORED.map((k) => [k, entry[k] ?? null]))
    Object.assign(body, {
      kind: entry.kind, entry_date: date || null, remarks: t(remarks),
      spare_name: t(l.spare_name), part_number: t(l.part_number), serial_number: t(l.serial_number),
      rate: t(l.rate), spare_description: t(l.spare_description), category: t(l.category),
      // Qty is what was received, as entered on New stock; what is left in stock is worked out from it.
      qty: t(l.qty),
    })
    body.stock_condition = body.stock_condition === 'repaired' ? 'repaired' : 'fresh'
    body.repair_count = body.stock_condition === 'repaired' ? Math.max(1, Number(body.repair_count) || 1) : 0
    void run(async () => {
      await erp.saveSpareDispatch(body, entry.id)
      if (added.length) {
        await erp.saveStockLines({
          lines: added.map((x) => ({
            kind: 'stock', entry_date: date || null, remarks: t(remarks), category: t(x.category),
            spare_code: t(x.spare_code), spare_name: t(x.spare_name), part_number: t(x.part_number), serial_number: t(x.serial_number),
            qty: t(x.qty), rate: t(x.rate), spare_description: t(x.spare_description),
          })),
        })
      }
      onSaved()
    }, 'This entry could not be saved')
  }

  return (
    <Dialog wide title={entry ? 'Edit stock' : 'New stock'} subtitle="Fresh spare details" onClose={onClose}
            footer={<>
              {(bad || error) ? <span className="error">{bad || error}</span> : (() => {
                const n = lines.findIndex(serialMany)
                return n >= 0 ? <span className="error">{manyMsg(n, lines[n])}</span> : null
              })()}
              <span className="crm-push" />
              <button className="btn" onClick={onClose}>Cancel</button>
              <button className="btn btn-primary" disabled={busy} onClick={save}>
                <IconCheck size={14} /> {busy ? 'Saving…' : entry ? 'Save changes' : 'Save stock'}
              </button>
            </>}>
      <div className="spl">
        <div className="spl-head">
          <h3 className="itx-title"><IconBriefcase size={14} /> Spare details</h3>
        </div>
        <div className="spl-wrap">
          <table className="spl-table" ref={grid.ref} onKeyDown={grid.onKeyDown}>
            <colgroup>
              <col style={{ width: 40 }} /><col style={{ width: '14%' }} /><col style={{ width: '18%' }} /><col style={{ width: '11%' }} /><col style={{ width: '13%' }} />
              <col style={{ width: 64 }} /><col style={{ width: 96 }} /><col /><col style={{ width: 40 }} />
            </colgroup>
            <thead><tr>
              <th className="spl-no">#</th><th>Category</th><th>Spare Name</th><th>Part Number</th><th>Serial Number</th>
              <th className="spl-num">Qty</th><th className="spl-num">Rate (₹)</th><th>Description</th><th />
            </tr></thead>
            <tbody>
              {lines.map((l, n) => {
                const dup = isDup(l)
                return (
                  <tr key={l.key}>
                    <td className="spl-no">{n + 1}</td>
                    <td>
                      <select value={l.category} onChange={(e) => set(l.key, { category: e.target.value })} aria-label={`Category, line ${n + 1}`}
                              className={needsCategory(l) ? 'spl-dim is-bad' : l.category ? '' : 'spl-dim'} autoFocus={n === 0}
                              title={needsCategory(l) ? 'A serial number needs a category' : undefined}>
                        <option value="">Select</option>
                        {(l.category && !categories.includes(l.category) ? [l.category, ...categories] : categories).map((c) => <option key={c} value={c}>{c}</option>)}
                      </select>
                    </td>
                    <td><input value={l.spare_name} placeholder="Spare name" onChange={(e) => set(l.key, { spare_name: e.target.value })} aria-label={`Spare name, line ${n + 1}`} /></td>
                    <td><input value={l.part_number} placeholder="Part no." onChange={(e) => set(l.key, { part_number: e.target.value })} aria-label={`Part number, line ${n + 1}`} /></td>
                    <td><input value={l.serial_number} placeholder="No serial" className={dup ? 'is-bad' : ''} title={dup ? 'Entered twice' : undefined}
                               onChange={(e) => set(l.key, { serial_number: e.target.value })} aria-label={`Serial number, line ${n + 1}`} /></td>
                    <td className="spl-num"><input inputMode="decimal" value={l.qty} placeholder="1" className={(lineUsed(l) && !(Number(l.qty) > 0)) || serialMany(l) ? 'is-bad' : ''}
                               title={serialMany(l) ? 'One serial number is one unit: keep Qty 1' : undefined}
                               onChange={(e) => set(l.key, { qty: e.target.value })} aria-label={`Qty, line ${n + 1}`} /></td>
                    <td className="spl-num"><input inputMode="decimal" value={l.rate} placeholder="0.00" onChange={(e) => set(l.key, { rate: e.target.value })} aria-label={`Rate, line ${n + 1}`} /></td>
                    <td><input value={l.spare_description} placeholder="Condition, notes" onChange={(e) => set(l.key, { spare_description: e.target.value })} aria-label={`Description, line ${n + 1}`} /></td>
                    <td className="spl-x">
                      {!(entry && l.key === entryKey) && (
                        <button type="button" className="crm-icon-btn crm-icon-danger" title="Remove line" aria-label={`Remove line ${n + 1}`}
                                onClick={() => remove(l.key)}><IconTrash size={13} /></button>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          <button type="button" className="spl-add" onClick={add}><IconPlus size={13} /> Add item</button>
        </div>
        <div className="spl-meta">
          <Field label="Date"><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label="Remarks"><input value={remarks} placeholder="Anything worth noting" onChange={(e) => setRemarks(e.target.value)} /></Field>
        </div>
      </div>
    </Dialog>
  )
}

/* ---------------------------------------------------- new dispatch, as lines --- */

/** A cell that suggests from Stock by one field (serial or part number): five on focus, every match once
 *  something is typed. ↑ ↓ and Enter pick while the list is open; Escape closes it. */
/** Fresh, or repaired (and how many times) — what a Stock entry's spares are. */
function conditionOf(r: SpareDispatch | undefined): { repaired: boolean; text: string } {
  const times = Number(r?.repaired_times ?? 0)
  const repaired = r?.stock_condition === 'repaired' || times > 0
  return { repaired, text: repaired ? `${Math.max(1, times)}X Repaired` : 'Fresh' }
}

function FieldPicker({ field, value, placeholder, options, rows, label, autoFocus, onType, onPick, onLeave }: {
  field: 'spare_code' | 'serial_number' | 'part_number'; value: string; placeholder: string; options: PickOption[]; rows: SpareDispatch[]
  label: string; autoFocus?: boolean; onType: (v: string) => void; onPick: (hit: SpareDispatch) => void; onLeave: () => void
}) {
  const [open, setOpen] = useState(false)
  const [at, setAt] = useState(0)
  const [typed, setTyped] = useState(false)
  const list = useRef<HTMLUListElement>(null)
  const rowOf = (id: string) => rows.find((r) => r.id === id)
  const needle = typed ? value.trim().toLowerCase() : ''
  const matched = options.filter((o) => {
    if (!needle) return true
    const r = rowOf(o.value)
    return `${r?.[field] ?? ''} ${o.label} ${r?.spare_code ?? ''} ${r?.serial_number ?? ''} ${r?.part_number ?? ''}`.toLowerCase().includes(needle)
  })
  const shown = needle ? matched : matched.slice(0, 5)
  useEffect(() => { list.current?.querySelector('.is-at')?.scrollIntoView({ block: 'nearest' }) }, [at, open])
  function pick(o: PickOption) {
    if (o.disabled) return
    const hit = rowOf(o.value)
    if (hit) onPick(hit)
    setOpen(false); setTyped(false)
  }
  /* First line: this field's value and the spare's name; under it the other two identifiers. */
  const others = (r: SpareDispatch | undefined) => {
    if (!r) return ''
    const bits: string[] = []
    if (field !== 'serial_number' && r.serial_number) bits.push(`SN ${r.serial_number}`)
    if (field !== 'part_number' && r.part_number) bits.push(`Part ${r.part_number}`)
    if (field !== 'spare_code' && r.spare_code) bits.push(`Code ${r.spare_code}`)
    return bits.join(' · ')
  }
  return (
    <div className={`spl-ac${open ? ' is-open' : ''}`}>
      <input value={value} placeholder={placeholder} autoFocus={autoFocus} aria-label={label} autoComplete="off"
             // Opened by a click or by typing, not on focus: the form focuses the first line as it opens,
             // and the arrow keys move into these cells from their neighbours.
             onClick={() => { if (!open) { setOpen(true); setAt(0); setTyped(false) } }}
             onChange={(e) => { onType(e.target.value); setTyped(true); setOpen(true); setAt(0) }}
             onBlur={() => { setOpen(false); onLeave() }}
             onKeyDown={(e) => {
               if (!open) return
               if (e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); setAt((n) => Math.min(shown.length - 1, n + 1)) }
               else if (e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); setAt((n) => Math.max(0, n - 1)) }
               else if (e.key === 'Enter' && shown[at] && (typed || at > 0 || !value.trim())) { e.preventDefault(); e.stopPropagation(); pick(shown[at]) }
               else if (e.key === 'Escape') { e.stopPropagation(); setOpen(false) }
             }} />
      {open && (
        <ul className="ss-list spl-ac-list" role="listbox" ref={list}>
          {shown.length === 0 ? <li className="ss-empty">No spare in stock matches</li> : shown.map((o, n) => {
            const r = rowOf(o.value)
            const extra = others(r)
            return (
              <li key={o.value} role="option" aria-selected={n === at} aria-disabled={o.disabled}
                  className={`${n === at ? 'is-at' : ''}${o.disabled ? ' is-off' : ''}`}
                  onMouseEnter={() => setAt(n)} onMouseDown={(e) => { e.preventDefault(); pick(o) }}>
                <span className="ss-opt"><b>{(r?.[field] as string | null) || '—'} · {o.label}</b>{extra && <small>{extra}</small>}</span>
                {r && (() => { const c = conditionOf(r); return <em className={`ss-tag spl-cond${c.repaired ? ' is-repaired' : ' is-fresh'}`}>{c.text}</em> })()}
                {o.tag && <em className="ss-tag">{o.tag}</em>}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

/** A text box with suggestions under it: five on focus, every match once something is typed. Anything may still be typed. */
function Suggest({ value, onChange, items, placeholder, label }: {
  value: string; onChange: (v: string) => void; items: Array<{ value: string; hint?: string }>; placeholder?: string; label: string
}) {
  const [open, setOpen] = useState(false)
  const [at, setAt] = useState(0)
  const [typed, setTyped] = useState(false)
  const needle = typed ? value.trim().toLowerCase() : ''
  const matched = items.filter((i) => !needle || i.value.toLowerCase().includes(needle))
  const shown = needle ? matched.slice(0, 50) : matched.slice(0, 5)
  const pick = (v: string) => { onChange(v); setOpen(false); setTyped(false) }
  return (
    <div className="spl-ac">
      <input value={value} placeholder={placeholder} aria-label={label} autoComplete="off"
             onFocus={() => { setOpen(true); setAt(0); setTyped(false) }}
             onChange={(e) => { onChange(e.target.value); setTyped(true); setOpen(true); setAt(0) }}
             onBlur={() => setOpen(false)}
             onKeyDown={(e) => {
               if (!open || shown.length === 0) return
               if (e.key === 'ArrowDown') { e.preventDefault(); setAt((n) => Math.min(shown.length - 1, n + 1)) }
               else if (e.key === 'ArrowUp') { e.preventDefault(); setAt((n) => Math.max(0, n - 1)) }
               else if (e.key === 'Enter') { e.preventDefault(); pick(shown[at].value) }
               else if (e.key === 'Escape') { e.stopPropagation(); setOpen(false) }
             }} />
      {open && shown.length > 0 && (
        <ul className="ss-list spl-ac-list" role="listbox" style={{ minWidth: '100%' }}>
          {shown.map((i, n) => (
            <li key={i.value} role="option" aria-selected={n === at} className={n === at ? 'is-at' : ''}
                onMouseEnter={() => setAt(n)} onMouseDown={(e) => { e.preventDefault(); pick(i.value) }}>
              <span className="ss-opt"><b>{i.value}</b></span>
              {i.hint && <em className="ss-tag">{i.hint}</em>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

type DispatchLine = {
  key: number; stock_id: string | null; rma_no: string; incident_id: string; spare_code: string; serial_number: string; spare_name: string; part_number: string
  spare_description: string; qty: string; rate: string; note: string | null
  /** Edit dispatch: the saved row this line is, and whether that row was saved before Stock was required. */
  id?: string; untied?: boolean
}
const blankDispatchLine = (): DispatchLine => ({
  key: ++lineSeq, stock_id: null, rma_no: '', incident_id: '', spare_code: '', serial_number: '', spare_name: '', part_number: '', spare_description: '', qty: '1', rate: '', note: null,
})

/** Dispatch Management → New dispatch: the challan's details once, then one line a spare taken from Stock.
 *  Every line goes out under the same D.C Number. */
const DISPATCH_FORM: FieldDef[] = [
  { key: 'entry_date', label: 'Date', section: 'head' },
  { key: 'company_name', label: 'Company Name', section: 'head', fixed: true },
  { key: 'location', label: 'Location', section: 'head' },
  { key: 'send_mode', label: 'Courier / By Hand', section: 'head' },
  { key: 'docket_no', label: 'Docket No', section: 'head' },
  { key: 'dispatch_date', label: 'Dispatch Date', section: 'head' },
  { key: 'delivery_date', label: 'Delivery Date', section: 'head' },
  { key: 'remarks', label: 'Remarks', section: 'head' },
  { key: 'delivery_status', label: 'Delivery Status', section: 'head', optionalOnly: true },
  { key: 'serial_number', label: 'Serial Number', section: 'lines' },
  // Picking the spare from Stock is what a dispatch is; its quantity is checked against Stock.
  { key: 'spare_name', label: 'Spare Name', section: 'lines', fixed: true },
  { key: 'rma_no', label: 'RMA No', section: 'lines' },
  { key: 'incident_id', label: 'Incident ID', section: 'lines' },
  { key: 'part_number', label: 'Part Number', section: 'lines' },
  { key: 'qty', label: 'Qty', section: 'lines', fixed: true },
  { key: 'rate', label: 'Rate', section: 'lines' },
]

function DispatchLinesForm({ entry, group, onClose, onSaved }: { entry?: SpareDispatch; group?: SpareDispatch[]; onClose: () => void; onSaved: () => void }) {
  const fields = useFormFields('dispatch-dispatch-form', DISPATCH_FORM)
  const str = (v: unknown) => (v === null || v === undefined ? '' : String(v))
  const [head, setHead] = useState<Record<string, string>>(() => entry
    ? {
        entry_date: str(entry.entry_date), company_name: str(entry.company_name), location: str(entry.location),
        send_mode: str(entry.send_mode), docket_no: str(entry.docket_no), dispatch_date: str(entry.dispatch_date),
        delivery_date: str(entry.delivery_date), delivery_status: str(entry.delivery_status), remarks: str(entry.remarks),
      }
    : {
        entry_date: today(), company_name: '', location: '',
        send_mode: '', docket_no: '', dispatch_date: '', delivery_date: '', delivery_status: '', remarks: '',
      })
  /* Edit: the same table, with every line of this D.C Number (the clicked one first). */
  const saved = entry ? [entry, ...(group ?? []).filter((g) => g.id !== entry.id)] : []
  const [lines, setLines] = useState<DispatchLine[]>(() => entry
    ? saved.map((e) => ({
        key: ++lineSeq, id: e.id, untied: !e.stock_id, stock_id: e.stock_id ?? null, rma_no: str(e.rma_no), incident_id: str(e.incident_id),
        spare_code: str(e.spare_code), serial_number: str(e.serial_number), spare_name: str(e.spare_name),
        part_number: str(e.part_number), spare_description: str(e.spare_description),
        qty: e.qty === null ? '' : String(Number(e.qty)), rate: e.rate === null ? '' : String(Number(e.rate)), note: null,
      }))
    : Array.from({ length: 5 }, blankDispatchLine))
  /* An older dispatch line that was never tied to a Stock entry is not held to Stock. */
  const untiedLine = (l: DispatchLine) => Boolean(l.untied && !l.stock_id)
  const [bad, setBad] = useState<string | null>(null)
  const { busy, error, run } = useRun()
  const stock = useQuery('spare-dispatch-list:stock', () => erp.spareDispatches('stock'))
  const nextDc = useQuery(`spare-dc-next:${head.entry_date || ''}`, () => (entry ? Promise.resolve(null) : erp.nextSpareDc(head.entry_date || undefined)))
  const customers = useQuery('dispatch-customers', () => crm.customers({}))
  const companies = [...new Set((customers.data ?? []).map((c) => (c.company || c.name || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b))
  const setH = (k: string, v: string) => { setHead((h) => ({ ...h, [k]: v })); setBad(null) }
  /* Location suggests the chosen company's city first, then places used on earlier dispatches, then other customers' cities. */
  const past = useQuery('spare-dispatch-list:dispatch', () => erp.spareDispatches('dispatch'))
  const places = (() => {
    const out = new Map<string, { value: string; hint?: string }>()
    const add = (v: string | null | undefined, hint?: string) => { const t = (v ?? '').trim(); if (t && !out.has(t.toLowerCase())) out.set(t.toLowerCase(), { value: t, hint }) }
    for (const c of customers.data ?? []) if ((c.company || c.name || '').trim() === head.company_name.trim() && head.company_name) add(c.city_name, 'Customer')
    for (const d of past.data ?? []) add(d.location, 'Used before')
    for (const c of customers.data ?? []) add(c.city_name)
    return [...out.values()]
  })()
  const set = (key: number, patch: Partial<DispatchLine>) => { setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l))); setBad(null) }
  const remove = (key: number) => setLines((ls) => (ls.length === 1 ? [blankDispatchLine()] : ls.filter((l) => l.key !== key)))
  const addLine = () => setLines((ls) => [...ls, blankDispatchLine()])
  const grid = useGridKeys(lines.length, addLine)

  const rowsOf = stock.data ?? []
  // On edit, this D.C's own saved qty is back in its Stock entry while it is being changed.
  const avail = (id: string | null) => Number(rowsOf.find((r) => r.id === id)?.available_qty ?? 0)
    + saved.filter((e) => id && e.stock_id === id).reduce((n, e) => n + Number(e.qty ?? 0), 0)
  /* What is left of a Stock entry after the other lines of this challan take theirs. */
  const leftFor = (l: DispatchLine) =>
    l.stock_id ? avail(l.stock_id) - lines.filter((o) => o.key !== l.key && o.stock_id === l.stock_id).reduce((n, o) => n + (Number(o.qty) || 0), 0) : null
  /* Shown as the Qty is typed, and again if Save is pressed: more than Stock has cannot be dispatched. */
  const overMsg = (n: number, l: DispatchLine) => {
    const left = Math.max(0, leftFor(l) ?? 0)
    return left === 0
      ? `Line ${n + 1}: ${l.spare_name || 'this spare'} is out of stock. Add it under Master → Dispatch Master → Stock first.`
      : `Line ${n + 1}: only ${left} of ${l.spare_name || 'this spare'} in stock, you entered ${Number(l.qty)}. Lower the Qty, or add ${Number(l.qty) - left} more under Master → Dispatch Master → Stock.`
  }
  const isOver = (l: DispatchLine) => { const left = leftFor(l); return !untiedLine(l) && left !== null && Number(l.qty) > left }

  const fill = (l: DispatchLine, hit: SpareDispatch) => set(l.key, {
    stock_id: hit.id, note: null,
    spare_code: hit.spare_code ?? '', serial_number: hit.serial_number ?? '',
    spare_name: hit.spare_name ?? '', part_number: hit.part_number ?? '', spare_description: hit.spare_description ?? '',
    rate: hit.rate === null || hit.rate === undefined ? '' : String(Number(hit.rate)),
  })
  function lookUp(l: DispatchLine, key: 'spare_code' | 'serial_number' | 'part_number') {
    const needle = l[key].trim().toLowerCase()
    if (!needle) return
    const matches = rowsOf.filter((r) => String(r[key] ?? '').trim().toLowerCase() === needle)
    // A serial is unique only within its category: the same one in two categories is not guessed at.
    const inStock = matches.filter((r) => Number(r.available_qty ?? 0) > 0)
    const pool = inStock.length ? inStock : matches
    if (key === 'serial_number' && pool.some((r) => r.id === l.stock_id)) return
    if (key === 'serial_number' && pool.length > 1) {
      set(l.key, { stock_id: null, note: `Serial in ${pool.length} categories, select the spare` })
      return
    }
    const hit = pool[0]
    if (!hit) { set(l.key, { stock_id: null, note: 'Not in stock' }); return }
    if (hit.id !== l.stock_id) fill(l, hit)
  }
  /* Spare Name opens the Stock list: name, then code · serial · part, and what is left. */
  const optionsFor = (l: DispatchLine): PickOption[] => rowsOf.map((r) => {
    const left = avail(r.id) - lines.filter((o) => o.key !== l.key && o.stock_id === r.id).reduce((n, o) => n + (Number(o.qty) || 0), 0)
    return {
      value: r.id, label: r.spare_name || r.spare_code || 'Unnamed spare',
      hint: [conditionOf(r).text, r.category, r.spare_code, r.serial_number && `SN ${r.serial_number}`, r.part_number].filter(Boolean).join(' · '),
      tag: `${left} left`, disabled: left <= 0 && r.id !== l.stock_id,
    }
  })

  const used = lines.filter((l) => l.id || l.stock_id || l.spare_code.trim() || l.serial_number.trim() || l.rma_no.trim() || l.incident_id.trim())
  const totalQty = used.reduce((n, l) => n + (Number(l.qty) || 0), 0)
  const totalValue = used.reduce((n, l) => n + (Number(l.qty) || 0) * (Number(l.rate) || 0), 0)

  function save() {
    if (used.length === 0) { setBad('Add at least one spare.'); return }
    const miss = fields.missing(head, lines.map((l) => (used.includes(l) ? l : null)))
    if (miss) { setBad(miss); return }
    for (const [n, l] of lines.entries()) {
      if (!used.includes(l)) continue
      if (!l.stock_id && !untiedLine(l)) { setBad(`Line ${n + 1}: pick the spare from stock — type its Serial Number or select the Spare Name.`); return }
      if (!(Number(l.qty) > 0)) { setBad(`Line ${n + 1}: enter the quantity to dispatch.`); return }
      if (isOver(l)) { setBad(overMsg(n, l)); return }
    }
    const t = (v: string) => v.trim() || null
    const shared = Object.fromEntries(Object.entries(head).map(([k, v]) => [k, t(v)]))
    const lineBody = (l: DispatchLine) => ({
      ...shared, kind: 'dispatch', stock_id: l.stock_id, rma_no: t(l.rma_no), incident_id: t(l.incident_id), spare_code: t(l.spare_code),
      serial_number: t(l.serial_number), spare_name: t(l.spare_name), part_number: t(l.part_number),
      spare_description: t(l.spare_description), qty: t(l.qty), rate: t(l.rate),
    })
    if (entry?.dc_number) {
      // Edit: every line of the D.C together — kept lines updated, new ones added, removed ones deleted.
      void run(async () => {
        await erp.saveDispatchGroup({ dc_number: entry.dc_number, lines: used.map((l) => ({ ...(l.id ? { id: l.id } : {}), ...lineBody(l) })) })
        onSaved()
      }, 'This dispatch could not be saved')
      return
    }
    if (entry) {
      // An old entry with no D.C Number: this one entry saved over itself; what the table does not show is sent back as it is.
      const l = used[0]
      const body: Record<string, unknown> = Object.fromEntries(STORED.map((k) => [k, entry[k] ?? null]))
      Object.assign(body, shared, {
        kind: 'dispatch', stock_id: l.stock_id, rma_no: t(l.rma_no), incident_id: t(l.incident_id), spare_code: t(l.spare_code),
        serial_number: t(l.serial_number), spare_name: t(l.spare_name), part_number: t(l.part_number),
        spare_description: t(l.spare_description), qty: t(l.qty), rate: t(l.rate), dc_number: entry.dc_number,
      })
      body.stock_condition = body.stock_condition === 'repaired' ? 'repaired' : 'fresh'
      body.repair_count = body.stock_condition === 'repaired' ? Math.max(1, Number(body.repair_count) || 1) : 0
      void run(async () => { await erp.saveSpareDispatch(body, entry.id); onSaved() }, 'This dispatch could not be saved')
      return
    }
    void run(async () => {
      await erp.saveDispatchLines({ lines: used.map(lineBody) })
      onSaved()
    }, 'This dispatch could not be saved')
  }

  const LABEL = { spare_code: 'Spare code', serial_number: 'Serial number', part_number: 'Part number' } as const
  const cell = (l: DispatchLine, n: number, k: 'spare_code' | 'serial_number' | 'part_number', ph: string) => (
    <FieldPicker field={k} value={l[k]} placeholder={ph} options={optionsFor(l)} rows={rowsOf} autoFocus={n === 0 && k === 'serial_number'}
      label={`${LABEL[k]}, line ${n + 1}`}
      onType={(v) => set(l.key, { [k]: v, ...(l.stock_id ? { stock_id: null } : {}) })}
      onPick={(hit) => fill(l, hit)} onLeave={() => lookUp(l, k)} />
  )

  return (
    <Dialog wide title={entry ? 'Edit dispatch' : 'New dispatch'} subtitle="Fresh spare dispatch details" onClose={onClose}
            headAction={<FormFieldsButton defs={DISPATCH_FORM} fields={fields} title="Dispatch form fields" />}
            footer={<>
              {(bad || error) ? <span className="error">{bad || error}</span> : (() => {
                const n = lines.findIndex(isOver)
                return n >= 0 ? <span className="error">{overMsg(n, lines[n])}</span> : null
              })()}
              <span className="crm-push" />
              <button className="btn" onClick={onClose}>Cancel</button>
              <button className="btn btn-primary" disabled={busy} onClick={save}>
                <IconCheck size={14} /> {busy ? 'Saving…' : entry ? 'Save changes' : 'Save dispatch'}
              </button>
            </>}>
      <div className="spl">
        <div className="spl-grid spl-grid-3">
          <Field label="D.C Number"><input value={entry ? str(entry.dc_number) : nextDc.data?.number ?? ''} readOnly tabIndex={-1} className="spl-ro" title="Assigned automatically when saved" /></Field>
          {fields.on('entry_date') && <Field label="Date" required={fields.req('entry_date')}><input type="date" value={head.entry_date} onChange={(e) => setH('entry_date', e.target.value)} /></Field>}
          {fields.on('company_name') && <Field label="Company Name" required={fields.req('company_name')}>
            <select value={head.company_name} onChange={(e) => setH('company_name', e.target.value)}>
              <option value="">{customers.data ? 'Select customer' : 'Loading…'}</option>
              {head.company_name && !companies.includes(head.company_name) && <option value={head.company_name}>{head.company_name}</option>}
              {companies.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </Field>}
          {fields.on('location') && <Field label="Location" required={fields.req('location')}><Suggest value={head.location} onChange={(v) => setH('location', v)} items={places} placeholder="City or site" label="Location" /></Field>}
          {fields.on('send_mode') && <Field label="Courier / By Hand" required={fields.req('send_mode')}>
            <select value={head.send_mode} onChange={(e) => setH('send_mode', e.target.value)}>
              <option value="">Select</option>
              {Object.entries(MODE).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </Field>}
          {fields.on('docket_no') && <Field label="Docket No" required={fields.req('docket_no')}><input value={head.docket_no} placeholder="Courier docket" onChange={(e) => setH('docket_no', e.target.value)} /></Field>}
        </div>

        <div className="spl-head">
          <h3 className="itx-title"><IconBriefcase size={14} /> Spare details</h3>
          <span className="spl-count">{used.length} {used.length === 1 ? 'line' : 'lines'} · Qty {totalQty} · ₹{totalValue.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</span>
        </div>
        <div className="spl-wrap">
          <table className="spl-table" ref={grid.ref} onKeyDown={grid.onKeyDown}>
            <colgroup>
              <col style={{ width: 40 }} />{fields.on('serial_number') && <col style={{ width: '14%' }} />}{fields.on('spare_name') && <col />}{fields.on('rma_no') && <col style={{ width: '11%' }} />}{fields.on('incident_id') && <col style={{ width: '11%' }} />}{fields.on('part_number') && <col style={{ width: '10%' }} />}{fields.on('qty') && <col style={{ width: 60 }} />}{fields.on('rate') && <col style={{ width: 88 }} />}<col style={{ width: 40 }} />
            </colgroup>
            <thead><tr>
              <th className="spl-no">#</th>{fields.on('serial_number') && <th>Serial Number</th>}{fields.on('spare_name') && <th>Spare Name</th>}{fields.on('rma_no') && <th>RMA No</th>}{fields.on('incident_id') && <th>Incident ID</th>}{fields.on('part_number') && <th>Part Number</th>}{fields.on('qty') && <th className="spl-num">Qty</th>}{fields.on('rate') && <th className="spl-num">Rate (₹)</th>}<th />
            </tr></thead>
            <tbody>
              {lines.map((l, n) => {
                const left = leftFor(l)
                const over = left !== null && Number(l.qty) > left
                return (
                  <tr key={l.key}>
                    <td className="spl-no">{n + 1}</td>
                    {fields.on('serial_number') && <td className="spl-ac-cell">{cell(l, n, 'serial_number', 'Serial no.')}</td>}
                    {fields.on('spare_name') && <td className={`spl-pick${l.note ? ' spl-miss' : ''}`}>
                      <SearchSelect label={`Spare name, line ${n + 1}`} value={l.stock_id ?? ''} options={optionsFor(l)}
                        placeholder={l.note ?? 'Select spare'} empty={stock.data ? 'No spare in stock matches' : 'Loading…'} limit={5} inGrid
                        onChange={(id) => { const hit = rowsOf.find((r) => r.id === id); if (hit) fill(l, hit) }} />
                    </td>}
                    {fields.on('rma_no') && <td><input value={l.rma_no} placeholder="RMA-1024" onChange={(e) => set(l.key, { rma_no: e.target.value })} aria-label={`RMA No, line ${n + 1}`} /></td>}
                    {fields.on('incident_id') && <td><input value={l.incident_id} placeholder="INC-5531" onChange={(e) => set(l.key, { incident_id: e.target.value })} aria-label={`Incident ID, line ${n + 1}`} /></td>}
                    {fields.on('part_number') && <td className="spl-ac-cell">{cell(l, n, 'part_number', 'Part no.')}</td>}
                    {fields.on('qty') && <td className="spl-num"><input inputMode="decimal" value={l.qty} placeholder="1" className={over ? 'is-bad' : ''} title={over ? `Only ${left} in stock` : undefined}
                               onChange={(e) => set(l.key, { qty: e.target.value })} aria-label={`Qty, line ${n + 1}`} /></td>}
                    {fields.on('rate') && <td className="spl-num"><input inputMode="decimal" value={l.rate} placeholder="0.00" onChange={(e) => set(l.key, { rate: e.target.value })} aria-label={`Rate, line ${n + 1}`} /></td>}
                    <td className="spl-x">
                      {(!entry || entry.dc_number) && (
                        <button type="button" className="crm-icon-btn crm-icon-danger" title="Remove line" aria-label={`Remove line ${n + 1}`}
                                onClick={() => remove(l.key)}><IconTrash size={13} /></button>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {(!entry || entry.dc_number) && <button type="button" className="spl-add" onClick={addLine}><IconPlus size={13} /> Add item</button>}
        </div>

        <div className="spl-grid">
          {fields.on('dispatch_date') && <Field label="Dispatch Date" required={fields.req('dispatch_date')}><input type="date" value={head.dispatch_date} onChange={(e) => setH('dispatch_date', e.target.value)} /></Field>}
          {fields.on('delivery_date') && <Field label="Delivery Date" required={fields.req('delivery_date')}><input type="date" value={head.delivery_date} onChange={(e) => setH('delivery_date', e.target.value)} /></Field>}
          {fields.on('remarks') && <Field label="Remarks" required={fields.req('remarks')}><input value={head.remarks} placeholder="Anything worth noting" onChange={(e) => setH('remarks', e.target.value)} /></Field>}
          {fields.on('delivery_status') && <Field label="Delivery Status" required={fields.req('delivery_status')}>
            <span className="crm-check spl-check">
              <input type="checkbox" checked={head.delivery_status === 'delivered'} onChange={(e) => setH('delivery_status', e.target.checked ? 'delivered' : '')} style={{ margin: 0 }} />
              <span>Delivered</span>
            </span>
          </Field>}
        </div>
      </div>
    </Dialog>
  )
}

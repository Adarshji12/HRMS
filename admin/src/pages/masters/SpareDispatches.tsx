/* Dispatch Master → Stock: the fresh spare dispatch sheet as a list, laid out like
 * the Items master — search and "New stock" on top, the sheet's columns below.
 * "New stock" (or Edit on a row) opens the entry form in a popup.
 *
 * Its own register (/erp/spare-dispatches): not linked to items, stock,
 * dispatches or tickets. Every field is optional, as on the sheet. */

import { useState } from 'react'
import '../../styles/crm.css'
import { useQuery } from '../../lib/useQuery'
import { EmptyState, ErrorNote, Loading } from '../../components/ui'
import { IconBriefcase, IconCheck, IconEdit, IconPlus, IconSearch, IconSheet, IconTrash, IconTruck } from '../../components/Icons'
import { ColumnSettings, useColumns } from '../../components/ViewSettings'
import { RowMenu } from '../../components/RowMenu'
import ImportExport, { type IoColumn } from '../../components/ImportExport'
import { erp, type SpareDispatch } from '../erp/api'
import { crm } from '../crm/api'
import { DateText, Dialog, Field, useRun } from '../erp/parts'
import { cells, heads, type Col } from '../erp/listColumns'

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

/* Stock only: Fresh until a unit of it comes back from the TRC (repaired or replaced), then Returned. */
const STOCK_STATUS: Col<SpareDispatch> = {
  key: 'stock_status', label: 'Status',
  title: (r) => (Number(r.returned_qty ?? 0) > 0 ? `${Number(r.returned_qty)} back from TRC` : undefined),
  td: (r) => (Number(r.returned_qty ?? 0) > 0
    ? <span className="badge badge-info">Returned</span>
    : <span className="badge badge-success">Fresh</span>),
}

/* Master → Stock lists exactly what its popup asks for, in the same order. */
const pick = (k: string) => COLUMNS.find((c) => c.key === k)!
const BASIC_COLUMNS: Array<Col<SpareDispatch>> = [
  'entry_date', 'spare_code', 'spare_name', 'part_number', 'serial_number', 'available', 'rate', 'stock_status', 'spare_description', 'remarks',
].map((k) => (k === 'available' ? AVAILABLE : k === 'stock_status' ? STOCK_STATUS : pick(k)))

/* Dispatch Detail: the popup's order, with related fields stacked in one cell so the
   table fits the screen. Part number, description, delivery date and remarks start hidden. */
const BADGE: Record<string, string> = { in_transit: 'badge badge-warning', delivered: 'badge badge-success', returned: 'badge badge-info' }
const two = (main: string | null, sub: string | null, mono = false) => (
  <>
    <div>{main || '—'}</div>
    {sub && <div className={mono ? 'itl-mono' : 'itl-muted'} style={{ fontSize: 12, marginTop: 2 }}>{sub}</div>}
  </>
)
const FULL_COLUMNS: Array<Col<SpareDispatch>> = [
  pick('entry_date'), pick('dc_number'), pick('rma_no'), pick('incident_id'),
  { key: 'customer', label: 'Company', td: (r) => two(r.company_name, r.location) },
  { key: 'spare', label: 'Spare', td: (r) => two(r.spare_name, r.serial_number, true) },
  { ...pick('spare_code'), initial: false },
  { ...pick('part_number'), initial: false },
  pick('qty'), pick('rate'),
  { key: 'sent_by', label: 'Courier / Docket', td: (r) => two(r.send_mode ? MODE[r.send_mode] : null, r.docket_no, true) },
  pick('dispatch_date'),
  { ...pick('delivery_date'), initial: false },
  { key: 'delivery_status', label: 'Status', td: (r) => { const st = shownStatus(r); return st ? <span className={BADGE[st]}>{STATUS[st]}</span> : '—' } },
  { ...pick('ageing'), label: 'Ageing' },
  { ...pick('spare_description'), initial: false },
  { ...pick('remarks'), initial: false },
]

const SEARCHED: Array<keyof SpareDispatch> = [
  'spare_name', 'spare_code', 'serial_number', 'part_number', 'company_name', 'docket_no', 'dc_number', 'rma_no', 'incident_id', 'location',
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

/* Import / Export for Master → Stock: the same fields as the New stock popup, in the same order. */
const pickIo = (k: string) => IO.find((c) => c.key === k)!
const IO_STOCK: Array<IoColumn<SpareDispatch>> = [
  ...['entry_date', 'spare_code', 'spare_name', 'part_number', 'serial_number', 'qty', 'rate', 'spare_description', 'remarks'].map(pickIo),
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
  const statusText = (t('delivery_status') ?? '').toLowerCase().replace(/[\s-]+/g, '_')
  const status = statusText ? Object.keys(STATUS).find((k) => k === statusText) ?? null : null
  if (statusText && !status) throw new Error(`Delivery Status must be In Transit, Delivered or Returned.`)
  return {
    entry_date: isoDate(rec.entry_date ?? ''), rma_no: t('rma_no'), incident_id: t('incident_id'), location: t('location'),
    spare_code: t('spare_code'), spare_name: t('spare_name'), part_number: t('part_number'), serial_number: t('serial_number'), qty, rate,
    delivery_status: status, spare_description: t('spare_description'), remarks: t('remarks'),
  }
}

/** Also shown as Dispatch Management → Dispatch Detail, where the button reads "Dispatch" (`addLabel`, `noun`). */
export default function SpareDispatches({ addLabel = 'New stock', noun = 'stock', full = false }: { addLabel?: string; noun?: string; full?: boolean } = {}) {
  const DEFS = full ? FULL_COLUMNS : BASIC_COLUMNS
  const columns = useColumns(full ? 'dispatch-detail' : 'dispatch-stock-basic', DEFS)
  const kind = full ? 'dispatch' : 'stock'
  const list = useQuery(`spare-dispatch-list:${kind}`, () => erp.spareDispatches(kind))
  const [q, setQ] = useState('')
  const [status, setStatus] = useState('')
  const [editing, setEditing] = useState<SpareDispatch | 'new' | null>(null)
  const removing = useRun(() => list.reload())

  const needle = q.trim().toLowerCase()
  const rows = (list.data ?? []).filter((r) =>
    (!status || shownStatus(r) === status)
    && (!needle || SEARCHED.some((k) => String(r[k] ?? '').toLowerCase().includes(needle))))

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
        {list.data && <span className="itl-count">{rows.length} of {list.data.length} entries</span>}
        <div className="crm-push" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <ImportExport name="stock" columns={full ? IO : IO_STOCK} rows={rows} build={buildRow}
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
          <div className="table-wrap"><table className="itl">
            <thead><tr>
              {heads<SpareDispatch>(columns.visible)}
              <th className="itl-c-act">Actions</th>
            </tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  {cells<SpareDispatch>(columns.visible, r)}
                  <td className="itl-c-act">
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
        )}
      </section>
      {editing === 'new' && !full && (
        <StockLinesForm onClose={() => setEditing(null)} onSaved={() => { setEditing(null); list.reload() }} />
      )}
      {editing && !(editing === 'new' && !full) && (
        <StockForm noun={noun} full={full} entry={editing === 'new' ? null : editing} onClose={() => setEditing(null)}
                   onSaved={() => { setEditing(null); list.reload() }} />
      )}
    </div>
  )
}

/* ------------------------------------------------------------- the form --- */

type FieldSpec = {
  key: keyof SpareDispatch; label: string; section: 'reference' | 'spare' | 'dispatch' | 'notes'
  type?: 'date' | 'number' | 'textarea' | 'select' | 'customer' | 'check'; options?: Record<string, string>; placeholder?: string
  /** Shown but not typed in, e.g. the D.C number the server assigns. */
  readOnly?: boolean
}

/* What the popup asks for. D.C number, company, location, courier / by hand, docket, the
   dispatch and delivery dates and the delivery status stay on the record and in the list, but are not
   entered here; editing an entry keeps whatever they already hold. */
const FIELDS: FieldSpec[] = [
  { key: 'entry_date', label: 'Date', section: 'reference', type: 'date' },
  { key: 'rma_no', label: 'RMA No', section: 'reference', placeholder: 'e.g. RMA-1024' },
  { key: 'incident_id', label: 'Incident ID', section: 'reference', placeholder: 'e.g. INC-5531' },
  { key: 'spare_name', label: 'Spare Name', section: 'spare', placeholder: 'e.g. Power supply' },
  { key: 'part_number', label: 'Part Number', section: 'spare', placeholder: 'Manufacturer part no.' },
  { key: 'serial_number', label: 'Serial Number', section: 'spare', placeholder: 'Unit serial' },
  { key: 'qty', label: 'Qty', section: 'spare', type: 'number', placeholder: '0' },
  { key: 'rate', label: 'Rate per unit', section: 'spare', type: 'number', placeholder: '0.00' },
  { key: 'spare_description', label: 'Spare Description', section: 'notes', type: 'textarea', placeholder: 'What the spare is, its condition…' },
  { key: 'remarks', label: 'Remarks', section: 'notes', type: 'textarea', placeholder: 'Anything worth noting' },
]

/* Dispatch Management → Dispatch Detail asks for every column of the sheet: the fields above,
   plus D.C number, company, courier / by hand, docket and the dispatch and delivery dates. */
const ALL_FIELDS: FieldSpec[] = [
  FIELDS[0],
  // Given by the server on save (SDC/26-27/0001) and unique; never typed.
  { key: 'dc_number', label: 'D.C Number', section: 'reference', placeholder: 'Assigned when saved', readOnly: true },
  FIELDS[1], FIELDS[2],
  { key: 'company_name', label: 'Company Name', section: 'reference', type: 'customer' },
  { key: 'location', label: 'Location', section: 'reference', placeholder: 'City or site' },
  { key: 'spare_code', label: 'Spare Code', section: 'spare', placeholder: 'e.g. SP-001' },
  ...FIELDS.filter((f) => f.section === 'spare'),
  { key: 'send_mode', label: 'Courier / By Hand', section: 'dispatch', type: 'select', options: MODE },
  { key: 'docket_no', label: 'Docket No', section: 'dispatch', placeholder: 'Courier docket' },
  { key: 'dispatch_date', label: 'Dispatch Date', section: 'dispatch', type: 'date' },
  { key: 'delivery_date', label: 'Delivery Date', section: 'dispatch', type: 'date' },
  // One tick: Delivered. Left clear, the dispatch has no status yet.
  { key: 'delivery_status', label: 'Delivery Status', section: 'notes', type: 'check' },
  ...FIELDS.filter((f) => f.section === 'notes'),
]

/* Master → Stock: Date, Spare Code and Spare Name on the first row; part, serial, qty and rate on the next. */
const BASIC_FIELDS: FieldSpec[] = [
  FIELDS[0],
  { key: 'spare_code', label: 'Spare Code', section: 'reference', placeholder: 'e.g. SP-001' },
  { ...FIELDS.find((f) => f.key === 'spare_name')!, section: 'reference' },
  ...FIELDS.filter((f) => f.section === 'spare' && f.key !== 'spare_name'),
  ...FIELDS.filter((f) => f.section === 'notes'),
]

const SECTIONS: Array<{ id: FieldSpec['section']; title: string; icon: JSX.Element }> = [
  { id: 'reference', title: 'Reference', icon: <IconSheet size={14} /> },
  { id: 'spare', title: 'Spare details', icon: <IconBriefcase size={14} /> },
  { id: 'dispatch', title: 'Dispatch', icon: <IconTruck size={14} /> },
  { id: 'notes', title: 'Status & notes', icon: <IconEdit size={14} /> },
]

/** Every column the server stores, so an edit sends back what the popup does not show. */
const STORED: Array<keyof SpareDispatch> = [
  'entry_date', 'remarks', 'dc_number', 'rma_no', 'incident_id', 'company_name', 'location', 'spare_code', 'spare_name', 'part_number',
  'spare_description', 'serial_number', 'qty', 'rate', 'send_mode', 'docket_no', 'dispatch_date', 'delivery_date', 'delivery_status',
]

/* The keys that look a spare up in Stock, and the details copied over when one matches. */
const LOOKUP: Array<keyof SpareDispatch> = ['rma_no', 'incident_id', 'spare_code', 'serial_number']
const FILLED: Array<keyof SpareDispatch> = [
  'rma_no', 'incident_id', 'spare_code', 'spare_name', 'part_number', 'serial_number', 'rate', 'spare_description',
]

const today = () => new Date().toISOString().slice(0, 10)

function StockForm({ noun, full, entry, onClose, onSaved }: { noun: string; full: boolean; entry: SpareDispatch | null; onClose: () => void; onSaved: () => void }) {
  const FIELDS = full ? ALL_FIELDS : BASIC_FIELDS
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(FIELDS.map((f) => {
      const v = entry?.[f.key]
      if (!entry && f.key === 'entry_date') return [f.key, today()]
      if (!full && entry && f.key === 'qty' && entry.available_qty !== undefined) return [f.key, String(Number(entry.available_qty))]
      return [f.key, v === null || v === undefined ? '' : f.key === 'qty' || f.key === 'rate' ? String(Number(v)) : String(v)]
    })))
  const { busy, error, run } = useRun()
  const [bad, setBad] = useState<string | null>(null)
  const set = (key: string, value: string) => { setValues((v) => ({ ...v, [key]: value })); setBad(null) }

  /* Dispatch Detail: typing an RMA No, Incident ID, Spare Code or Serial Number that is in Stock fills the spare's details from it. */
  const stock = useQuery('spare-dispatch-list:stock', () => (full ? erp.spareDispatches('stock') : Promise.resolve([])))
  const [found, setFound] = useState<{ ok: boolean; text: string } | null>(null)
  /* The Stock entry this dispatch takes from. Required for a new dispatch. */
  const [stockId, setStockId] = useState<string | null>(entry?.stock_id ?? null)
  const stockRow = (stock.data ?? []).find((r) => r.id === stockId) ?? null
  const freeQty = stockRow ? Number(stockRow.available_qty ?? stockRow.qty ?? 0) + (entry && entry.stock_id === stockId ? Number(entry.qty ?? 0) : 0) : null
  /* A new dispatch shows the D.C number it will get; the server still hands it out on save. */
  const nextDc = useQuery(`spare-dc-next:${values.entry_date || ''}`,
    () => (full && !entry ? erp.nextSpareDc(values.entry_date || undefined) : Promise.resolve(null)))
  /* Company Name picks from the CRM customers; a name saved earlier that is not one of them is kept as an option. */
  const customers = useQuery('dispatch-customers', () => (full ? crm.customers({}) : Promise.resolve([])))
  const companies = [...new Set((customers.data ?? []).map((c) => (c.company || c.name || '').trim()).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b))
  function lookUp(key: keyof SpareDispatch) {
    if (!full || !LOOKUP.includes(key)) return
    const needle = (values[key as string] ?? '').trim().toLowerCase()
    if (!needle) { setFound(null); return }
    const matches = (stock.data ?? []).filter((r) => String(r[key] ?? '').trim().toLowerCase() === needle)
    const hit = matches.find((r) => Number(r.available_qty ?? 0) > 0) ?? matches[0]
    if (!hit) {
      // A new RMA No / Incident ID belongs to this dispatch, not to stock: keep the spare already picked.
      if (stockId && (key === 'rma_no' || key === 'incident_id')) { setFound(null); return }
      setStockId(null); setFound({ ok: false, text: 'Not found in stock' }); return
    }
    setStockId(hit.id)
    setValues((v) => {
      const next = { ...v }
      for (const k of FILLED) {
        const val = hit[k]
        // Never overwrite an RMA No / Incident ID already typed for this dispatch.
        if ((k === 'rma_no' || k === 'incident_id') && k !== key && next[k]?.trim()) continue
        if (val !== null && val !== undefined && val !== '') next[k] = k === 'qty' || k === 'rate' ? String(Number(val)) : String(val)
      }
      if (!next.qty) next.qty = '1'
      return next
    })
    const left = Number(hit.available_qty ?? hit.qty ?? 0)
    setFound({ ok: left > 0, text: `From stock${hit.spare_name ? `: ${hit.spare_name}` : ''} · ${left} available` })
  }

  /* Shown under Qty as it is typed, rather than only when Save refuses: a spare that is not in Stock, or more than Stock
     has, has to be added under Dispatch Master → Stock first. An older dispatch that was never tied to stock is left alone. */
  const wantQty = Number(values.qty || 0)
  const qtyWarn = !full || !(wantQty > 0) || (entry && !entry.stock_id) ? null
    : !stockRow ? 'This spare is not in Stock. Add it under Master → Dispatch Master → Stock first.'
      : freeQty !== null && wantQty > freeQty
        ? `Only ${freeQty} in Stock. Add ${wantQty - freeQty} more under Master → Dispatch Master → Stock first.`
        : null

  function save() {
    if (values.qty && !(Number(values.qty) >= 0)) { setBad('Qty must be a number, 0 or more.'); return }
    if (values.rate && !(Number(values.rate) >= 0)) { setBad('Rate must be a number, 0 or more.'); return }
    if (full && !stockId && !(entry && !entry.stock_id)) { setBad('Pick the spare from stock — type its Spare Code, Serial Number or RMA No.'); return }
    if (full && freeQty !== null && Number(values.qty || 0) > freeQty) { setBad(`Only ${freeQty} available in stock.`); return }
    const body: Record<string, unknown> = Object.fromEntries(STORED.map((k) => [k, entry?.[k] ?? null]))
    for (const f of FIELDS) body[f.key] = values[f.key]?.trim() ? values[f.key].trim() : null
    // The spare code is not on the dispatch popup; it comes over from Stock with the rest.
    if (values.spare_code !== undefined && !FIELDS.some((f) => f.key === 'spare_code')) body.spare_code = values.spare_code || null
    body.kind = entry?.kind ?? (full ? 'dispatch' : 'stock')
    if (full) body.stock_id = stockId
    // Stock: the popup's Qty is what is in stock now; the server stores what was received (now + out − back).
    if (!full && entry && entry.available_qty !== undefined && body.qty !== null) {
      body.qty = String(Number(body.qty) + Number(entry.qty ?? 0) - Number(entry.available_qty))
    }
    void run(async () => { await erp.saveSpareDispatch(body, entry?.id); onSaved() }, 'This entry could not be saved')
  }

  const input = (f: FieldSpec, first: boolean) =>
    f.type === 'textarea' ? (
      <textarea rows={3} style={{ width: '100%', resize: 'vertical' }} value={values[f.key]} placeholder={f.placeholder} onChange={(e) => set(f.key, e.target.value)} />
    ) : f.type === 'check' ? (
      <span className="crm-check" style={{ alignItems: 'center', minHeight: 38, cursor: 'pointer' }}>
        <input type="checkbox" checked={values[f.key] === 'delivered'}
               onChange={(e) => set(f.key, e.target.checked ? 'delivered' : '')} style={{ margin: 0 }} />
        <span>Delivered</span>
      </span>
    ) : f.type === 'customer' ? (
      <select value={values[f.key]} onChange={(e) => set(f.key, e.target.value)}>
        <option value="">{customers.data ? 'Select customer' : 'Loading…'}</option>
        {values[f.key] && !companies.includes(values[f.key]) && <option value={values[f.key]}>{values[f.key]}</option>}
        {companies.map((c) => <option key={c} value={c}>{c}</option>)}
      </select>
    ) : f.type === 'select' ? (
      <select value={values[f.key]} onChange={(e) => set(f.key, e.target.value)}>
        <option value="">Select</option>
        {Object.entries(f.options!).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    ) : (
      <input type={f.type ?? 'text'} value={f.key === 'dc_number' && !entry ? nextDc.data?.number ?? '' : values[f.key]} placeholder={f.placeholder} autoFocus={first && !f.readOnly}
             {...(f.readOnly ? { readOnly: true, tabIndex: -1, title: 'Assigned automatically — unique for every dispatch', style: { cursor: 'not-allowed' } } : {})}
             {...(f.type === 'number' ? { min: '0', step: 'any', inputMode: 'decimal' as const, style: { width: '100%', maxWidth: 'none' } } : {})}
             onChange={(e) => set(f.key, e.target.value)}
             onBlur={() => lookUp(f.key)}
             onKeyDown={(e) => { if (e.key === 'Enter') lookUp(f.key) }} />
    )

  return (
    <Dialog wide title={entry ? `Edit ${noun}` : `New ${noun}`} subtitle="Fresh spare dispatch details" onClose={onClose}
            footer={<>
              {(bad || error) ? <span className="error">{bad || error}</span>
                : found && <span style={{ fontSize: 13, fontWeight: 500, color: found.ok ? 'var(--status-good)' : 'var(--text-muted)' }}>{found.text}</span>}
              <span className="crm-push" />
              <button className="btn" onClick={onClose}>Cancel</button>
              <button className="btn btn-primary" disabled={busy} onClick={save}>
                <IconCheck size={14} /> {busy ? 'Saving…' : entry ? 'Save changes' : `Save ${noun}`}
              </button>
            </>}>
      {/* The item form's layout (.itx), without its side panel. */}
      <div className="itx" style={{ gridTemplateColumns: 'minmax(0, 1fr)' }}>
        <div className="itx-main">
          {SECTIONS.map((sec) => {
            const fields = FIELDS.filter((f) => f.section === sec.id)
            if (fields.length === 0) return null
            const boxes = fields.filter((f) => f.type !== 'textarea')
            const notes = fields.filter((f) => f.type === 'textarea')
            return (
              <section key={sec.id} className="itx-section">
                <h3 className="itx-title">{sec.icon} {!full && sec.id === 'notes' ? 'Notes' : !full && sec.id === 'reference' ? 'Basic details' : sec.title}</h3>
                {boxes.length > 0 && (
                  // Three to a row when that fills the rows evenly (Date / RMA / Incident), else four.
                  <div className={`itx-grid${boxes.length === 5 ? ' itx-grid-5' : boxes.length % 4 !== 0 && boxes.length % 3 === 0 ? ' itx-grid-3' : ''}`}>
                    {boxes.map((f) => (
                      <Field key={f.key} label={f.label}>
                        {input(f, f.key === 'entry_date')}
                        {f.key === 'qty' && qtyWarn && <span className="spd-warn" role="alert">⚠ {qtyWarn}</span>}
                      </Field>
                    ))}
                  </div>
                )}
                {notes.length > 0 && (
                  <div className="itx-grid" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', marginTop: boxes.length ? 12 : 0 }}>
                    {notes.map((f) => <Field key={f.key} label={f.label}>{input(f, false)}</Field>)}
                  </div>
                )}
              </section>
            )
          })}
        </div>
      </div>
    </Dialog>
  )
}

/* ------------------------------------------------------- new stock, as lines --- */

type StockLine = {
  key: number; spare_code: string; spare_name: string; part_number: string; serial_number: string
  qty: string; rate: string; spare_description: string
}
let lineSeq = 0
const blankLine = (from?: StockLine): StockLine => ({
  key: ++lineSeq, serial_number: '', qty: '1',
  spare_code: from?.spare_code ?? '', spare_name: from?.spare_name ?? '', part_number: from?.part_number ?? '',
  rate: from?.rate ?? '', spare_description: from?.spare_description ?? '',
})
const lineUsed = (l: StockLine) =>
  Boolean(l.spare_code.trim() || l.spare_name.trim() || l.part_number.trim() || l.serial_number.trim() || l.rate.trim() || l.spare_description.trim())

/** Dispatch Master → New stock: a date, then one line a spare, as on the ERP's item tables. Each line is saved as its own
 *  Stock entry. "Add item" copies the line above without its serial, so five units of one spare are quick to enter. */
function StockLinesForm({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [date, setDate] = useState(today())
  const [remarks, setRemarks] = useState('')
  const [lines, setLines] = useState<StockLine[]>(() => [blankLine()])
  const [bad, setBad] = useState<string | null>(null)
  const { busy, error, run } = useRun()
  const set = (key: number, patch: Partial<StockLine>) => { setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l))); setBad(null) }
  const add = () => setLines((ls) => [...ls, blankLine(ls[ls.length - 1])])
  const remove = (key: number) => setLines((ls) => (ls.length === 1 ? [blankLine()] : ls.filter((l) => l.key !== key)))

  const used = lines.filter(lineUsed)
  const totalQty = used.reduce((n, l) => n + (Number(l.qty) || 0), 0)
  const totalValue = used.reduce((n, l) => n + (Number(l.qty) || 0) * (Number(l.rate) || 0), 0)
  const serialCount = new Map<string, number>()
  for (const l of used) { const k = l.serial_number.trim().toLowerCase(); if (k) serialCount.set(k, (serialCount.get(k) ?? 0) + 1) }

  function save() {
    if (used.length === 0) { setBad('Add at least one spare.'); return }
    for (const [n, l] of lines.entries()) {
      if (!lineUsed(l)) continue
      if (!l.spare_code.trim() && !l.spare_name.trim()) { setBad(`Line ${n + 1}: enter the Spare Code or Spare Name.`); return }
      if (!(Number(l.qty) > 0)) { setBad(`Line ${n + 1}: enter a Qty of 1 or more.`); return }
      if (l.rate && !(Number(l.rate) >= 0)) { setBad(`Line ${n + 1}: Rate must be a number.`); return }
      if (l.serial_number.trim() && (serialCount.get(l.serial_number.trim().toLowerCase()) ?? 0) > 1) { setBad(`Serial number ${l.serial_number.trim()} is entered twice.`); return }
    }
    const t = (v: string) => v.trim() || null
    void run(async () => {
      await erp.saveStockLines({
        lines: used.map((l) => ({
          kind: 'stock', entry_date: date || null, remarks: t(remarks),
          spare_code: t(l.spare_code), spare_name: t(l.spare_name), part_number: t(l.part_number), serial_number: t(l.serial_number),
          qty: t(l.qty), rate: t(l.rate), spare_description: t(l.spare_description),
        })),
      })
      onSaved()
    }, 'This stock could not be saved')
  }

  return (
    <Dialog wide title="New stock" subtitle="Fresh spare details" onClose={onClose}
            footer={<>
              {(bad || error) && <span className="error">{bad || error}</span>}
              <span className="crm-push" />
              <button className="btn" onClick={onClose}>Cancel</button>
              <button className="btn btn-primary" disabled={busy} onClick={save}>
                <IconCheck size={14} /> {busy ? 'Saving…' : 'Save stock'}
              </button>
            </>}>
      <div className="spl">
        <div className="spl-head">
          <h3 className="itx-title"><IconBriefcase size={14} /> Spare details</h3>
          <span className="spl-count">{used.length} {used.length === 1 ? 'line' : 'lines'} · Qty {totalQty} · ₹{totalValue.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</span>
        </div>
        <div className="spl-wrap">
          <table className="spl-table">
            <colgroup>
              <col style={{ width: 40 }} /><col style={{ width: '11%' }} /><col style={{ width: '20%' }} /><col style={{ width: '12%' }} /><col style={{ width: '13%' }} />
              <col style={{ width: 64 }} /><col style={{ width: 96 }} /><col /><col style={{ width: 110 }} /><col style={{ width: 40 }} />
            </colgroup>
            <thead><tr>
              <th className="spl-no">#</th><th>Spare Code</th><th>Spare Name</th><th>Part Number</th><th>Serial Number</th>
              <th className="spl-num">Qty</th><th className="spl-num">Rate (₹)</th><th>Description</th><th className="spl-num">Amount (₹)</th><th />
            </tr></thead>
            <tbody>
              {lines.map((l, n) => {
                const dup = Boolean(l.serial_number.trim()) && (serialCount.get(l.serial_number.trim().toLowerCase()) ?? 0) > 1
                const amount = (Number(l.qty) || 0) * (Number(l.rate) || 0)
                return (
                  <tr key={l.key}>
                    <td className="spl-no">{n + 1}</td>
                    <td><input value={l.spare_code} placeholder="Code" autoFocus={n === 0} onChange={(e) => set(l.key, { spare_code: e.target.value })} aria-label={`Spare code, line ${n + 1}`} /></td>
                    <td><input value={l.spare_name} placeholder="Spare name" onChange={(e) => set(l.key, { spare_name: e.target.value })} aria-label={`Spare name, line ${n + 1}`} /></td>
                    <td><input value={l.part_number} placeholder="Part no." onChange={(e) => set(l.key, { part_number: e.target.value })} aria-label={`Part number, line ${n + 1}`} /></td>
                    <td><input value={l.serial_number} placeholder="No serial" className={dup ? 'is-bad' : ''} title={dup ? 'Entered twice' : undefined}
                               onChange={(e) => set(l.key, { serial_number: e.target.value })} aria-label={`Serial number, line ${n + 1}`} /></td>
                    <td className="spl-num"><input inputMode="decimal" value={l.qty} placeholder="1" className={lineUsed(l) && !(Number(l.qty) > 0) ? 'is-bad' : ''}
                               onChange={(e) => set(l.key, { qty: e.target.value })} aria-label={`Qty, line ${n + 1}`} /></td>
                    <td className="spl-num"><input inputMode="decimal" value={l.rate} placeholder="0.00" onChange={(e) => set(l.key, { rate: e.target.value })} aria-label={`Rate, line ${n + 1}`} /></td>
                    <td><input value={l.spare_description} placeholder="Condition, notes" onChange={(e) => set(l.key, { spare_description: e.target.value })} aria-label={`Description, line ${n + 1}`} /></td>
                    <td className="spl-num spl-amt">{amount > 0 ? amount.toLocaleString('en-IN', { maximumFractionDigits: 2 }) : '—'}</td>
                    <td className="spl-x">
                      <button type="button" className="crm-icon-btn crm-icon-danger" title="Remove line" aria-label={`Remove line ${n + 1}`}
                              onClick={() => remove(l.key)}><IconTrash size={13} /></button>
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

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
import { IconBriefcase, IconCheck, IconEdit, IconPlus, IconReturn, IconSearch, IconSheet, IconTrash, IconTruck } from '../../components/Icons'
import { ColumnSettings, useColumns } from '../../components/ViewSettings'
import { RowMenu } from '../../components/RowMenu'
import ImportExport, { type IoColumn } from '../../components/ImportExport'
import { erp, type SpareReturn } from '../erp/api'
import { crm } from '../crm/api'
import { DateText, Dialog, Field, useRun } from '../erp/parts'
import { cells, heads, type Col } from '../erp/listColumns'
import { useAutoFill, type FillSource } from './autoFill'

const MODE: Record<string, string> = { courier: 'Courier', by_hand: 'By Hand' }

const text = (v: string | null) => v || '—'
const days = (n: number | null) => (n === null ? '—' : `${n} ${n === 1 ? 'day' : 'days'}`)

const COLUMNS: Array<Col<SpareReturn>> = [
  { key: 'pickup_challan', label: 'Pick Up Challan', td: (r) => text(r.pickup_challan) },
  { key: 'dc_number', label: 'D.C Number', className: 'itl-mono', td: (r) => text(r.dc_number) },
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
  { key: 'send_mode', label: 'Courier / By Hand', td: (r) => (r.send_mode ? MODE[r.send_mode] : '—') },
  { key: 'docket_no', label: 'Docket Number', td: (r) => text(r.docket_no) },
  { key: 'booking_date', label: 'Booking Date', td: (r) => <DateText iso={r.booking_date} /> },
  { key: 'return_ageing', label: 'Ageing of Returned', thClass: 'crm-num', className: 'crm-num', td: (r) => days(r.return_ageing_days) },
  { key: 'received_by', label: 'Faulty Spare Received Person', td: (r) => text(r.received_by) },
  { key: 'logistics_remarks', label: 'Logistics Remarks', title: (r) => r.logistics_remarks || undefined, td: (r) => text(r.logistics_remarks) },
  { key: 'handover_date', label: 'Handover Date', td: (r) => <DateText iso={r.handover_date} /> },
  { key: 'trc_ageing', label: 'TRC Ageing (Not Yet Returned)', thClass: 'crm-num', className: 'crm-num', td: (r) => days(r.trc_ageing_days) },
]

const SEARCHED: Array<keyof SpareReturn> = [
  'dc_number', 'spare_name', 'spare_code', 'serial_number', 'part_number', 'company_name', 'docket_no', 'pickup_challan', 'rma_no', 'incident_id', 'location', 'received_by',
]

/* ------------------------------------------------------------- the form --- */

type FieldSpec = {
  key: keyof SpareReturn; label: string; section: 'reference' | 'spare' | 'return' | 'notes'
  type?: 'date' | 'number' | 'textarea' | 'select' | 'customer'; options?: Record<string, string>; placeholder?: string
}

const FIELDS: FieldSpec[] = [
  { key: 'dc_number', label: 'D.C Number', section: 'reference', placeholder: 'Type it to fetch the dispatch' },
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
  { key: 'received_by', label: 'Faulty Spare Received Person', section: 'return', placeholder: 'Who received it' },
  { key: 'handover_date', label: 'Handover Date', section: 'return', type: 'date' },
  { key: 'spare_description', label: 'Spare Description', section: 'notes', type: 'textarea', placeholder: 'What the spare is, its condition…' },
  { key: 'logistics_remarks', label: 'Logistics Remarks', section: 'notes', type: 'textarea', placeholder: 'e.g. Physically OK' },
]

const SECTIONS: Array<{ id: FieldSpec['section']; title: string; icon: JSX.Element }> = [
  { id: 'reference', title: 'Reference', icon: <IconSheet size={14} /> },
  { id: 'spare', title: 'Spare details', icon: <IconBriefcase size={14} /> },
  { id: 'return', title: 'Return', icon: <IconTruck size={14} /> },
  { id: 'notes', title: 'Notes', icon: <IconReturn size={14} /> },
]

/* Import / Export: the same fields as the popup, in the same order. */
const IO: Array<IoColumn<SpareReturn>> = FIELDS.map((f) => ({
  key: String(f.key), label: f.label,
  get: (r: SpareReturn) => {
    const v = r[f.key]
    if (v === null || v === undefined) return ''
    if (f.key === 'qty') return Number(v)
    if (f.key === 'send_mode') return MODE[String(v)] ?? ''
    return String(v)
  },
  sample: f.type === 'date' ? '2026-12-18' : f.key === 'qty' ? '1' : f.key === 'send_mode' ? 'Courier' : '',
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
    } else out[f.key] = v || null
  }
  return out
}

export default function SpareReturns() {
  const columns = useColumns('dispatch-returns', COLUMNS)
  const list = useQuery('dispatch-returns-list', () => erp.spareReturns())
  const [q, setQ] = useState('')
  const [editing, setEditing] = useState<SpareReturn | 'new' | null>(null)
  const removing = useRun(() => list.reload())

  const needle = q.trim().toLowerCase()
  const rows = (list.data ?? []).filter((r) => !needle || SEARCHED.some((k) => String(r[k] ?? '').toLowerCase().includes(needle)))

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
          <ImportExport name="returns" columns={IO} rows={rows} build={buildRow}
            save={(body) => erp.saveSpareReturn(body)} onDone={() => list.reload()} />
          <ColumnSettings defs={COLUMNS} order={columns.pref.order} hidden={columns.pref.hidden}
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
          <div className="table-wrap"><table className="itl">
            <thead><tr>
              {heads<SpareReturn>(columns.visible)}
              <th className="itl-c-act">Actions</th>
            </tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  {cells<SpareReturn>(columns.visible, r)}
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
      {editing && (
        <ReturnForm entry={editing === 'new' ? null : editing} onClose={() => setEditing(null)}
                    onSaved={() => { setEditing(null); list.reload() }} />
      )}
    </div>
  )
}

/* Where RMA No / Incident ID / Serial Number / Spare Code look for earlier entries, in order. */
const FILL_FROM: FillSource[] = [
  { label: 'Dispatch Detail', load: () => erp.spareDispatches('dispatch') as unknown as Promise<Array<Record<string, unknown>>>, noSerial: true },
  { label: 'Stock', load: () => erp.spareDispatches('stock') as unknown as Promise<Array<Record<string, unknown>>>, noSerial: true, master: true },
]

function ReturnForm({ entry, onClose, onSaved }: { entry: SpareReturn | null; onClose: () => void; onSaved: () => void }) {
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(FIELDS.map((f) => {
      const v = entry?.[f.key]
      return [f.key, v === null || v === undefined ? '' : f.key === 'qty' ? String(Number(v)) : String(v)]
    })))
  const { busy, error, run } = useRun()
  const [bad, setBad] = useState<string | null>(null)
  const set = (key: string, value: string) => { setValues((v) => ({ ...v, [key]: value })); setBad(null) }
  // RMA No, Incident ID, Serial Number or Spare Code fills the empty boxes from earlier entries (see autoFill.ts).
  const fill = useAutoFill(FILL_FROM, FIELDS.map((f) => String(f.key)), values, setValues)

  function save() {
    if (values.qty && !(Number(values.qty) >= 0)) { setBad('Qty must be a number, 0 or more.'); return }
    const body: Record<string, unknown> = {}
    for (const f of FIELDS) body[f.key] = values[f.key]?.trim() ? values[f.key].trim() : null
    void run(async () => { await erp.saveSpareReturn(body, entry?.id); onSaved() }, 'This entry could not be saved')
  }

  /* Company Name picks from the CRM customers, as on Dispatch Detail; a name saved earlier
     (or filled from an earlier entry) that is not one of them is kept as an option. */
  const customers = useQuery('dispatch-customers', () => crm.customers({}))
  const companies = [...new Set((customers.data ?? []).map((c) => (c.company || c.name || '').trim()).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b))

  const input = (f: FieldSpec, first: boolean) =>
    f.type === 'textarea' ? (
      <textarea rows={3} style={{ width: '100%', resize: 'vertical' }} value={values[f.key]} placeholder={f.placeholder} onChange={(e) => set(f.key, e.target.value)} />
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
      <input type={f.type ?? 'text'} value={values[f.key]} placeholder={f.placeholder} autoFocus={first} {...fill.boxProps(String(f.key))}
             {...(f.type === 'number' ? { min: '0', step: 'any', inputMode: 'decimal' as const } : {})}
             onChange={(e) => set(f.key, e.target.value)} />
    )

  return (
    <Dialog wide title={entry ? 'Edit return' : 'New return'} subtitle="Faulty spare return details" onClose={onClose}
            footer={<>
              {(bad || error) && <span className="error">{bad || error}</span>}
              {!bad && !error && fill.note && <span className="muted-sm">{fill.note}</span>}
              <span className="crm-push" />
              <button className="btn" onClick={onClose}>Cancel</button>
              <button className="btn btn-primary" disabled={busy} onClick={save}>
                <IconCheck size={14} /> {busy ? 'Saving…' : entry ? 'Save changes' : 'Save return'}
              </button>
            </>}>
      <div className="itx" style={{ gridTemplateColumns: 'minmax(0, 1fr)' }}>
        <div className="itx-main">
          {SECTIONS.map((sec) => {
            const fields = FIELDS.filter((f) => f.section === sec.id)
            const boxes = fields.filter((f) => f.type !== 'textarea')
            const notes = fields.filter((f) => f.type === 'textarea')
            return (
              <section key={sec.id} className="itx-section">
                <h3 className="itx-title">{sec.icon} {sec.title}</h3>
                {boxes.length > 0 && (
                  <div className="itx-grid">
                    {boxes.map((f) => <Field key={f.key} label={f.label}>{input(f, f.key === 'pickup_challan')}</Field>)}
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

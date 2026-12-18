/* Dispatch Management → Receive from TRC: spares coming back from the TRC, as a list laid out
 * like the other Dispatch tabs — search, status and "Receive" on top, the columns below.
 * "Receive" (or Edit on a row) opens the entry form in a popup.
 *
 * Its own register (/erp/trc-receipts). Every field is optional. "TRC TAT" is worked out by the
 * server: days from the handover date to the received date, or to today while not received. */

import { useState } from 'react'
import '../../styles/crm.css'
import { useQuery } from '../../lib/useQuery'
import { EmptyState, ErrorNote, Loading } from '../../components/ui'
import { IconBriefcase, IconCheck, IconDownload, IconEdit, IconPlus, IconReturn, IconSearch, IconSheet, IconTrash } from '../../components/Icons'
import { ColumnSettings, useColumns } from '../../components/ViewSettings'
import { RowMenu } from '../../components/RowMenu'
import ImportExport, { type IoColumn } from '../../components/ImportExport'
import { erp, type TrcReceipt } from '../erp/api'
import { DateText, Dialog, Field, useRun } from '../erp/parts'
import { cells, heads, type Col } from '../erp/listColumns'
import { useAutoFill, type FillSource } from './autoFill'

const MODE: Record<string, string> = { courier: 'Courier', by_hand: 'By Hand' }
const STATUS: Record<string, string> = { repaired: 'Repaired', replaced: 'Replaced', not_repairable: 'Not Repairable' }
const CONDITION: Record<string, string> = { ok: 'Physically OK', damaged: 'Damaged' }
const LABELS: Record<string, Record<string, string>> = { send_mode: MODE, repair_status: STATUS, condition: CONDITION }

const text = (v: string | null) => v || '—'
const days = (n: number | null) => (n === null ? '—' : `${n} ${n === 1 ? 'day' : 'days'}`)

const COLUMNS: Array<Col<TrcReceipt>> = [
  { key: 'received_date', label: 'Received Date', td: (r) => <DateText iso={r.received_date} /> },
  { key: 'rma_no', label: 'RMA No', td: (r) => text(r.rma_no) },
  { key: 'incident_id', label: 'Incident ID', td: (r) => text(r.incident_id) },
  { key: 'company_name', label: 'Company Name', td: (r) => text(r.company_name) },
  { key: 'location', label: 'Location', td: (r) => text(r.location) },
  { key: 'spare_code', label: 'Spare Code', className: 'itl-mono', td: (r) => text(r.spare_code) },
  { key: 'spare_name', label: 'Spare Name', td: (r) => text(r.spare_name) },
  { key: 'part_number', label: 'Part Number', className: 'itl-mono', td: (r) => text(r.part_number) },
  { key: 'serial_number', label: 'Serial Number', className: 'itl-mono', td: (r) => text(r.serial_number) },
  { key: 'qty', label: 'Qty', thClass: 'crm-num', className: 'crm-num', td: (r) => (r.qty === null ? '—' : String(Number(r.qty))) },
  { key: 'repair_status', label: 'Repair Status', td: (r) => (r.repair_status ? STATUS[r.repair_status] : '—') },
  { key: 'stock', label: 'Back to Stock', title: (r) => r.stock_name || undefined, td: (r) => (
    r.adds_to_stock ? <span className="badge badge-success">+{Number(r.qty ?? 0)} · {r.stock_name}</span>
      : r.stock_id ? <span className="badge badge-neutral">Not added</span> : '—') },
  { key: 'condition', label: 'Condition', td: (r) => (r.condition ? CONDITION[r.condition] : '—') },
  { key: 'repair_done', label: 'Repair Done', title: (r) => r.repair_done || undefined, td: (r) => text(r.repair_done) },
  { key: 'received_by', label: 'Received By', td: (r) => text(r.received_by) },
  { key: 'send_mode', label: 'Courier / By Hand', td: (r) => (r.send_mode ? MODE[r.send_mode] : '—') },
  { key: 'docket_no', label: 'Docket No', td: (r) => text(r.docket_no) },
  { key: 'handover_date', label: 'Handover Date', td: (r) => <DateText iso={r.handover_date} /> },
  { key: 'tat', label: 'TRC TAT', thClass: 'crm-num', className: 'crm-num', td: (r) => days(r.tat_days) },
  { key: 'remarks', label: 'Remarks', title: (r) => r.remarks || undefined, td: (r) => text(r.remarks) },
]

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
  { key: 'condition', label: 'Condition', section: 'result', type: 'select', options: CONDITION },
  { key: 'repair_done', label: 'Repair Done', section: 'result', type: 'textarea', placeholder: 'What the TRC repaired or replaced' },
  { key: 'remarks', label: 'Remarks', section: 'result', type: 'textarea', placeholder: 'Anything worth noting' },
]

const SECTIONS: Array<{ id: FieldSpec['section']; title: string; icon: JSX.Element }> = [
  { id: 'reference', title: 'Reference', icon: <IconSheet size={14} /> },
  { id: 'spare', title: 'Spare details', icon: <IconBriefcase size={14} /> },
  { id: 'receipt', title: 'Receipt', icon: <IconDownload size={14} /> },
  { id: 'result', title: 'Repair result', icon: <IconReturn size={14} /> },
]

/* Import / Export: the same fields as the popup, in the same order. */
const IO: Array<IoColumn<TrcReceipt>> = FIELDS.map((f) => ({
  key: String(f.key), label: f.label,
  get: (r: TrcReceipt) => {
    const v = r[f.key]
    if (v === null || v === undefined) return ''
    if (f.key === 'qty') return Number(v)
    if (LABELS[f.key]) return LABELS[f.key][String(v)] ?? ''
    return String(v)
  },
  sample: f.type === 'date' ? '2026-12-18' : f.key === 'qty' ? '1' : LABELS[f.key] ? Object.values(LABELS[f.key])[0] : '',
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
  const columns = useColumns('dispatch-trc-receipts', COLUMNS)
  const list = useQuery('dispatch-trc-receipts-list', () => erp.trcReceipts())
  const [q, setQ] = useState('')
  const [status, setStatus] = useState('')
  const [editing, setEditing] = useState<TrcReceipt | 'new' | null>(null)
  const removing = useRun(() => list.reload())

  const needle = q.trim().toLowerCase()
  const rows = (list.data ?? []).filter((r) => (!status || r.repair_status === status) && (!needle || SEARCHED.some((k) => String(r[k] ?? '').toLowerCase().includes(needle))))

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
          <ImportExport name="trc-receive" columns={IO} rows={rows} build={buildRow}
            save={(body) => erp.saveTrcReceipt(body)} onDone={() => list.reload()} />
          <ColumnSettings defs={COLUMNS} order={columns.pref.order} hidden={columns.pref.hidden}
            onSave={columns.save} onReset={columns.reset} />
          <button className="btn btn-primary" onClick={() => setEditing('new')}><IconPlus size={15} /> Receive</button>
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
          <div className="table-wrap"><table className="itl">
            <thead><tr>
              {heads<TrcReceipt>(columns.visible)}
              <th className="itl-c-act">Actions</th>
            </tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  {cells<TrcReceipt>(columns.visible, r)}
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
        <ReceiveForm entry={editing === 'new' ? null : editing} onClose={() => setEditing(null)}
                     onSaved={() => { setEditing(null); list.reload() }} />
      )}
    </div>
  )
}

/* Where RMA No / Incident ID / Serial Number / Spare Code look for earlier entries, in order. */
const FILL_FROM: FillSource[] = [
  { label: 'Handover to TRC', load: () => erp.trcHandovers() as unknown as Promise<Array<Record<string, unknown>>> },
  { label: 'Return Detail', load: () => erp.spareReturns() as unknown as Promise<Array<Record<string, unknown>>> },
  { label: 'Dispatch Detail', load: () => erp.spareDispatches('dispatch') as unknown as Promise<Array<Record<string, unknown>>>, noSerial: true },
  { label: 'Stock', load: () => erp.spareDispatches('stock') as unknown as Promise<Array<Record<string, unknown>>>, noSerial: true, master: true },
]

function ReceiveForm({ entry, onClose, onSaved }: { entry: TrcReceipt | null; onClose: () => void; onSaved: () => void }) {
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
    void run(async () => { await erp.saveTrcReceipt(body, entry?.id); onSaved() }, 'This entry could not be saved')
  }

  const input = (f: FieldSpec, first: boolean) =>
    f.type === 'textarea' ? (
      <textarea rows={3} style={{ width: '100%', resize: 'vertical' }} value={values[f.key]} placeholder={f.placeholder} onChange={(e) => set(f.key, e.target.value)} />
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
    <Dialog wide title={entry ? 'Edit receipt' : 'Receive from TRC'} subtitle="Spare back from the TRC" onClose={onClose}
            footer={<>
              {(bad || error) && <span className="error">{bad || error}</span>}
              {!bad && !error && fill.note && <span className="muted-sm">{fill.note}</span>}
              <span className="crm-push" />
              <button className="btn" onClick={onClose}>Cancel</button>
              <button className="btn btn-primary" disabled={busy} onClick={save}>
                <IconCheck size={14} /> {busy ? 'Saving…' : entry ? 'Save changes' : 'Save receipt'}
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
                  <div className={`itx-grid${boxes.length === 5 ? ' itx-grid-5' : ''}`}>
                    {boxes.map((f) => <Field key={f.key} label={f.label}>{input(f, f.key === 'rma_no')}</Field>)}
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

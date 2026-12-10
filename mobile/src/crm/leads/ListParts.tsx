/* Filter sheet and CSV import for the leads list. */
import { useState } from 'react'
import { Btn, Chips, DateField, SelectField, useToast } from '../../kit'
import { Sheet } from '../../ui'
import { crmError, daysFromTodayISO, leadCalls, splitCsvLine, todayISO } from './data'
import { ItemField, MasterField, OwnerField } from './pickers'

export interface Filters {
  status_id: string; source_id: string; owner_id: string; industry_id: string; product_id: string
  state_id: string; district_id: string; city_id: string; follow_up: string; date_from: string; date_to: string
}
export const NO_FILTERS: Filters = {
  status_id: '', source_id: '', owner_id: '', industry_id: '', product_id: '', state_id: '', district_id: '', city_id: '',
  follow_up: '', date_from: '', date_to: '',
}
export const countFilters = (f: Filters) => Object.values(f).filter(Boolean).length

const PRESETS: { value: string; label: string; range: () => [string, string] }[] = [
  { value: 'today', label: 'Today', range: () => [todayISO(), todayISO()] },
  { value: '7', label: '7 days', range: () => [daysFromTodayISO(-6), todayISO()] },
  { value: '30', label: '30 days', range: () => [daysFromTodayISO(-29), todayISO()] },
  { value: '90', label: '90 days', range: () => [daysFromTodayISO(-90), todayISO()] },
  { value: 'month', label: 'This month', range: () => [todayISO().slice(0, 8) + '01', todayISO()] },
  { value: 'year', label: 'This year', range: () => [`${new Date().getFullYear()}-01-01`, todayISO()] },
]

export function FilterSheet({ value, onApply, onClose }: { value: Filters; onApply: (f: Filters) => void; onClose: () => void }) {
  const [f, setF] = useState<Filters>(value)
  const set = (p: Partial<Filters>) => setF((c) => ({ ...c, ...p }))
  const preset = PRESETS.find((p) => { const [a, b] = p.range(); return a === f.date_from && b === f.date_to })?.value ?? ''
  return (
    <Sheet title="Filter leads" onClose={onClose}>
      <MasterField label="Status" kind="statuses" value={f.status_id} onChange={(v) => set({ status_id: v })} placeholder="All statuses" />
      <SelectField label="Follow-up" value={f.follow_up} onChange={(v) => set({ follow_up: v })} placeholder="Any follow-up"
        options={[{ value: 'today', label: 'Due today' }, { value: 'overdue', label: 'Overdue' }, { value: 'upcoming', label: 'Upcoming' }, { value: 'none', label: 'No follow-up booked' }]} />
      <OwnerField label="Owner" value={f.owner_id} onChange={(v) => set({ owner_id: v })} placeholder="All owners" />
      <MasterField label="Lead source" kind="sources" value={f.source_id} onChange={(v) => set({ source_id: v })} placeholder="All sources" />
      <MasterField label="Industry" kind="industries" value={f.industry_id} onChange={(v) => set({ industry_id: v })} placeholder="All industries" />
      <ItemField label="Item" value={f.product_id} onChange={(v) => set({ product_id: v })} placeholder="All items" />
      <MasterField label="State" kind="states" value={f.state_id} onChange={(v) => set({ state_id: v, district_id: '', city_id: '' })} placeholder="All states" />
      <MasterField label="District" kind="districts" parentId={f.state_id} value={f.district_id} onChange={(v) => set({ district_id: v })} placeholder="All districts" />
      <MasterField label="City" kind="cities" parentId={f.state_id} value={f.city_id} onChange={(v) => set({ city_id: v })} placeholder="All cities" />
      <span className="fl">Created</span>
      <Chips value={preset} onChange={(v) => { const p = PRESETS.find((x) => x.value === v); if (p) { const [a, b] = p.range(); set({ date_from: a, date_to: b }) } }}
        options={PRESETS.map((p) => ({ value: p.value, label: p.label }))} />
      <div className="two">
        <DateField label="From" value={f.date_from} max={f.date_to || undefined} onChange={(v) => set({ date_from: v })} />
        <DateField label="To" value={f.date_to} min={f.date_from || undefined} onChange={(v) => set({ date_to: v })} />
      </div>
      <div className="two">
        <Btn onClick={() => setF(NO_FILTERS)}>Reset</Btn>
        <Btn kind="primary" disabled={Boolean(f.date_from) !== Boolean(f.date_to) || (f.date_from > f.date_to && Boolean(f.date_to))}
          onClick={() => { onApply(f); onClose() }}>Apply</Btn>
      </div>
    </Sheet>
  )
}

export function ImportSheet({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const toast = useToast()
  const [rows, setRows] = useState<Record<string, string>[]>([])
  const [fileName, setFileName] = useState('')
  const [owner, setOwner] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [problems, setProblems] = useState<string[]>([])

  async function read(file: File) {
    setErr(null); setProblems([])
    const lines = (await file.text()).split(/\r?\n/).filter((l) => l.trim())
    if (lines.length < 2) { setErr('That file has a header but no rows.'); return }
    const head = splitCsvLine(lines[0]).map((c) => c.trim().toLowerCase())
    setFileName(file.name)
    setRows(lines.slice(1).map((l) => { const c = splitCsvLine(l); const r: Record<string, string> = {}; head.forEach((h, i) => { r[h] = (c[i] ?? '').trim() }); return r }))
  }
  const mapped = rows.map((r) => ({
    name: r.name || r['lead name'] || r['full name'] || '', mobile: r.mobile || r.phone || r['mobile number'] || '',
    whatsapp: r.whatsapp || r['whatsapp number'] || undefined, company: r.company || undefined, email: r.email || undefined,
    source: r.source || r['lead source'] || undefined, status: r.status || undefined,
    industry: r.industry || r['industry / vertical'] || undefined, product: r.item || r.product || r['product / service'] || undefined,
    value: r.value || r['lead value'] || undefined, owner: r['lead owner'] || r.owner || r['assigned to'] || undefined,
    city: r.city || undefined, state: r.state || undefined, pincode: r.pincode || undefined, address: r.address || undefined, notes: r.notes || undefined,
    follow_up_date: r['follow-up date'] || r['follow up date'] || r['followup date'] || undefined,
    follow_up_type: r['follow-up type'] || r['follow up type'] || r['followup type'] || undefined,
  })).filter((r) => r.name && r.mobile)

  async function run() {
    setBusy(true); setErr(null)
    try {
      const res = await leadCalls.importLeads({ rows: mapped, owner_id: owner || null })
      if (res.errors.length) { setProblems(res.errors); setBusy(false); return }
      toast(`${res.created} lead${res.created === 1 ? '' : 's'} imported, ${res.skipped} skipped as duplicates.`)
      onDone(); onClose()
    } catch (e) { setErr(crmError(e)); setBusy(false) }
  }
  return (
    <Sheet title="Import leads" onClose={onClose}>
      <small className="muted">A CSV with a header row (Name, Mobile required; Company, Email, Source, Status, Industry, Item, Value, Lead Owner, City, State, Pincode, Address, Notes, Follow-up Date, Follow-up Type optional). Mobile numbers must be 10 digits; a mobile that is already a lead is skipped.</small>
      <label className="ff"><span className="fl">File</span>
        <input type="file" accept=".csv,text/csv" onChange={(e) => { const f = e.target.files?.[0]; if (f) void read(f) }} />
      </label>
      <OwnerField label="Assign every imported lead to" value={owner} onChange={setOwner} placeholder="As the file says, else the assignment rule" />
      {err && <div className="err">{err}</div>}
      {problems.length > 0 && <div className="err">Some rows were refused:<ul>{problems.slice(0, 8).map((p) => <li key={p}>{p}</li>)}</ul></div>}
      {fileName && <small className="muted">{fileName} — {mapped.length} usable row{mapped.length === 1 ? '' : 's'}{rows.length !== mapped.length ? `, ${rows.length - mapped.length} skipped for a missing name or mobile` : ''}</small>}
      <div className="two">
        <Btn onClick={onClose}>Cancel</Btn>
        <Btn kind="primary" busy={busy} disabled={mapped.length === 0} onClick={() => void run()}>Import {mapped.length}</Btn>
      </div>
    </Sheet>
  )
}

import { useMemo, useState } from 'react'
import { api, qs } from '../api'
import { Badge, Bar, Btn, Chips, Fab, IconBtn, LoadMore, RecordCard, SearchBar, SelectField, useDebounced } from '../kit'
import { useNav } from '../nav'
import { Empty, ErrorBox, Sheet, Spinner, today, useLoad } from '../ui'
import CustomerDetail from './customers/CustomerDetail'
import CustomerForm from './customers/CustomerForm'
import { CUSTOMER_TYPES, STATUS_OPTS, dueTone, inDays, label, masterOpts, parseTs, toneOf, useAssignees, useMaster, type Customer } from './customers/shared'
import './customers.css'

interface Filters { status: string; renewal: string; manager: string; created: string; type: string; industry: string; source: string; state: string; city: string }
const NONE: Filters = { status: '', renewal: '', manager: '', created: '', type: '', industry: '', source: '', state: '', city: '' }
const PAGE = 25

function inCreated(iso: string, created: string) {
  if (!created) return true
  const start = new Date(); start.setHours(0, 0, 0, 0)
  if (created === '7d') start.setDate(start.getDate() - 6)
  if (created === '30d') start.setDate(start.getDate() - 29)
  if (created === 'year') start.setMonth(0, 1)
  return parseTs(iso) >= start
}
const SORTS = [
  { value: 'renewal', label: 'Renewal date' }, { value: 'name', label: 'Name A–Z' }, { value: 'new', label: 'Newest' }, { value: 'old', label: 'Oldest' },
]

export default function Customers() {
  const { push } = useNav()
  const [q, setQ] = useState('')
  const dq = useDebounced(q.trim())
  const [f, setF] = useState<Filters>(NONE)
  const [draft, setDraft] = useState<Filters>(NONE)
  const [sheet, setSheet] = useState(false)
  const [sort, setSort] = useState('renewal')
  const [shown, setShown] = useState(PAGE)

  const list = useLoad(() => api.get<Customer[]>(`/crm/customers${qs({ q: dq || undefined, status: f.status || undefined, renewal: f.renewal || undefined, manager_id: f.manager || undefined })}`), [dq, f.status, f.renewal, f.manager])
  const all = useLoad(() => api.get<Customer[]>('/crm/customers'), [])
  const reloadAll = () => { void list.reload(); void all.reload() }

  const industries = useMaster('industries'); const sources = useMaster('sources'); const states = useMaster('states')
  const cities = useMaster('cities', draft.state || undefined, Boolean(draft.state))
  const team = useAssignees()
  const everyone = all.data ?? []
  const types = useMemo(() => [...new Set([...CUSTOMER_TYPES, ...everyone.map((r) => r.customer_type).filter((t): t is string => Boolean(t))])].sort(), [everyone])

  const rows = useMemo(() => {
    const r = (list.data ?? []).filter((c) => inCreated(c.created_at, f.created) && (!f.type || c.customer_type === f.type) && (!f.industry || c.industry_id === f.industry)
      && (!f.source || c.source_id === f.source) && (!f.state || c.state_id === f.state) && (!f.city || c.city_id === f.city))
    const d = (c: Customer) => c.primary_plan?.days_to_renewal ?? Number.MAX_SAFE_INTEGER
    return [...r].sort((a, b) => sort === 'name' ? a.name.localeCompare(b.name) : sort === 'new' ? b.created_at.localeCompare(a.created_at)
      : sort === 'old' ? a.created_at.localeCompare(b.created_at) : d(a) - d(b))
  }, [list.data, f, sort])

  const dueSoon = everyone.filter((c) => { const d = c.primary_plan?.days_to_renewal; return d !== null && d !== undefined && d >= 0 && d <= 30 }).length
  const expired = everyone.filter((c) => { const d = c.primary_plan?.days_to_renewal; return d !== null && d !== undefined && d < 0 }).length
  const active = everyone.filter((c) => c.status === 'active').length
  const onHold = everyone.filter((c) => c.status === 'on_hold').length
  const quick = f.renewal === 'due' ? 'due' : f.renewal === 'expired' ? 'expired' : f.status === 'active' ? 'active' : f.status === 'on_hold' ? 'on_hold' : 'all'
  const pickQuick = (v: string) => { setShown(PAGE); setF({ ...f, status: v === 'active' || v === 'on_hold' ? v : '', renewal: v === 'due' || v === 'expired' ? v : '' }) }
  const count = Object.values(f).filter(Boolean).length

  function exportCsv() {
    const cols: [string, (c: Customer) => string][] = [['Customer ID', (c) => c.code], ['Name', (c) => c.name], ['Company', (c) => c.company ?? ''], ['Mobile', (c) => c.mobile],
      ['Email', (c) => c.email ?? ''], ['Type', (c) => c.customer_type ?? ''], ['Industry', (c) => c.industry_name ?? ''], ['Source', (c) => c.source_name ?? ''],
      ['City', (c) => c.city_name ?? ''], ['State', (c) => c.state_name ?? ''], ['Manager', (c) => c.manager_name ?? ''], ['Status', (c) => c.status],
      ['Plan', (c) => c.primary_plan?.product_name ?? ''], ['Renewal', (c) => c.primary_plan?.renewal_on ?? ''], ['Added', (c) => c.created_at.slice(0, 10)]]
    const esc = (v: string) => `"${v.replace(/"/g, '""')}"`
    const text = [cols.map(([h]) => esc(h)).join(','), ...rows.map((c) => cols.map(([, g]) => esc(g(c))).join(','))].join('\r\n')
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' })); a.download = `customers-${today()}.csv`; a.click()
  }

  const open = (id: string) => push(<CustomerDetail id={id} onChanged={reloadAll} />)
  const set = (k: keyof Filters) => (v: string) => setDraft((d) => ({ ...d, [k]: v, ...(k === 'state' ? { city: '' } : {}) }))

  return (
    <>
      <Bar title="My Customers" sub={everyone.length ? `${rows.length} of ${everyone.length}` : undefined}
        right={<><IconBtn icon="card" label="Export CSV" onClick={exportCsv} /><IconBtn icon="refresh" label="Refresh" onClick={reloadAll} /></>} />
      <SearchBar value={q} onChange={(v) => { setQ(v); setShown(PAGE) }} placeholder="Search ID, name, company, mobile, email…" filterCount={count}
        onFilter={() => { setDraft(f); setSheet(true) }} />
      <Chips value={quick} onChange={pickQuick} options={[
        { value: 'all', label: `All ${everyone.length}` }, { value: 'active', label: `Active ${active}` }, { value: 'due', label: `Renewal due ${dueSoon}` },
        { value: 'expired', label: `Expired ${expired}` }, { value: 'on_hold', label: `On hold ${onHold}` }]} />
      <div className="cu-sort"><select value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort">{SORTS.map((s) => <option key={s.value} value={s.value}>Sort: {s.label}</option>)}</select>
        {(count > 0 || q) && <button className="link" onClick={() => { setF(NONE); setQ('') }}>Clear</button>}</div>

      {list.loading && !list.data ? <Spinner /> : list.error ? <ErrorBox text={list.error} retry={list.reload} /> : rows.length === 0 ? <Empty text={everyone.length ? 'No customers match.' : 'No customers yet. Tap + to add one.'} /> : (
        <>
          {rows.slice(0, shown).map((c) => (
            <RecordCard key={c.id} title={c.name} onClick={() => open(c.id)} badge={<Badge tone={toneOf(c.status)}>{label(c.status)}</Badge>}
              lines={[`${c.code}${c.company ? ` · ${c.company}` : ''}`, c.mobile, c.primary_plan ? `${c.primary_plan.product_name}${c.plan_count > 1 ? ` +${c.plan_count - 1} more` : ''}` : 'Nothing recorded',
                c.primary_plan?.renewal_on ? <span className={dueTone(c.primary_plan.days_to_renewal) === 'bad' ? 'red' : undefined}>Renewal {c.primary_plan.renewal_on} · {inDays(c.primary_plan.days_to_renewal)}</span> : null,
                [c.city_name, c.manager_name && `Mgr ${c.manager_name}`].filter(Boolean).join(' · ') || null]} />
          ))}
          <LoadMore shown={Math.min(shown, rows.length)} total={rows.length} onMore={() => setShown((n) => n + PAGE)} />
        </>
      )}
      <Fab label="Add customer" onClick={() => push(<CustomerForm onDone={reloadAll} />)} />

      {sheet && (
        <Sheet title="Filter customers" onClose={() => setSheet(false)}>
          <div className="cu-fsheet">
            <SelectField label="Status" value={draft.status} onChange={set('status')} options={STATUS_OPTS} placeholder="All statuses" />
            <SelectField label="Added" value={draft.created} onChange={set('created')} placeholder="All time"
              options={[{ value: 'today', label: 'Today' }, { value: '7d', label: 'Last 7 days' }, { value: '30d', label: 'Last 30 days' }, { value: 'year', label: 'This year' }]} />
            <SelectField label="Account manager" value={draft.manager} onChange={set('manager')} placeholder="All managers" options={(team.data ?? []).map((p) => ({ value: p.id, label: p.full_name }))} />
            <SelectField label="Renewal" value={draft.renewal} onChange={set('renewal')} placeholder="Any renewal" options={[{ value: 'due', label: 'Due in 30 days' }, { value: 'expired', label: 'Renewal passed' }]} />
            <SelectField label="Customer type" value={draft.type} onChange={set('type')} placeholder="All types" options={types.map((t) => ({ value: t, label: t }))} />
            <SelectField label="Industry" value={draft.industry} onChange={set('industry')} placeholder="All industries" options={masterOpts(industries.data)} />
            <SelectField label="Source" value={draft.source} onChange={set('source')} placeholder="All sources" options={masterOpts(sources.data)} />
            <SelectField label="State" value={draft.state} onChange={set('state')} placeholder="All states" options={masterOpts(states.data)} />
            <SelectField label="City" value={draft.city} onChange={set('city')} placeholder={draft.state ? 'All cities' : 'Pick a state first'} options={masterOpts(cities.data)} />
          </div>
          <div className="two"><Btn onClick={() => { setDraft(NONE) }}>Reset</Btn><Btn kind="primary" onClick={() => { setF(draft); setShown(PAGE); setSheet(false) }}>Apply</Btn></div>
        </Sheet>
      )}
    </>
  )
}

import { useMemo, useState } from 'react'
import { api, type User } from '../api'
import { Bar, Chips, DateField, Fab, IconBtn, LoadMore, RecordCard, SearchBar, Tabs, Btn } from '../kit'
import { useNav } from '../nav'
import { Sheet, fmtDate, money, useLoad } from '../ui'
import { Async, granted, isAdmin, type PUser } from './payroll/common'
import { StatusBadge, type Claim, type Summary } from './expense/common'
import NewClaim from './expense/NewClaim'
import ClaimScreen from './expense/ClaimScreen'
import Categories from './expense/Categories'

const STATUSES = ['', 'draft', 'submitted', 'approved', 'reimbursed', 'rejected', 'cancelled']
const PAGE = 25

function ClaimCards({ rows, showOwner, onChanged }: { rows: Claim[]; showOwner?: boolean; onChanged: () => void }) {
  const { push } = useNav()
  const [shown, setShown] = useState(PAGE)
  return (
    <>
      {rows.slice(0, shown).map((c) => (
        <RecordCard key={c.id} title={c.title} badge={<StatusBadge status={c.status} />}
          lines={[<b key="a">{money(c.total_amount, c.currency)}</b>, showOwner && c.user_name, `${c.line_count} ${c.line_count === 1 ? 'item' : 'items'}${c.claim_type === 'conveyance' ? ' · Local conveyance' : ''}${c.project_name ? ` · ${c.project_name}` : ''}`,
            fmtDate(c.submitted_at ?? c.created_at), c.created_by_name && `Filed by ${c.created_by_name}`]}
          onClick={() => push(<ClaimScreen id={c.id} onChanged={onChanged} />)} />
      ))}
      <LoadMore shown={Math.min(shown, rows.length)} total={rows.length} onMore={() => setShown((n) => n + PAGE)} />
    </>
  )
}

function Mine({ me }: { me: string }) {
  const { push } = useNav()
  const claims = useLoad(() => api.get<Claim[]>('/expenses?mine=true'), [])
  const sum = useLoad(() => api.get<Summary>(`/expenses/summary?user_id=${me}`), [me])
  const [status, setStatus] = useState(''); const [search, setSearch] = useState('')
  const [from, setFrom] = useState(''); const [to, setTo] = useState(''); const [sheet, setSheet] = useState(false)
  const reload = () => { void claims.reload(); void sum.reload() }
  const rows = useMemo(() => {
    const s = search.trim().toLowerCase()
    return (claims.data ?? []).filter((c) => {
      const d = (c.submitted_at ?? c.created_at).slice(0, 10)
      return (!status || c.status === status) && (!from || d >= from) && (!to || d <= to) &&
        (!s || c.title.toLowerCase().includes(s) || (c.project_name ?? '').toLowerCase().includes(s) || (c.note ?? '').toLowerCase().includes(s))
    })
  }, [claims.data, status, search, from, to])
  const d = sum.data
  return (
    <>
      {d && (
        <div className="ex-tiles">
          <div className="ex-tile"><small>Owed to you</small><b>{money(d.outstanding_amount, d.currency)}</b><small>{d.outstanding_count} approved, awaiting payment</small></div>
          <div className="ex-tile"><small>With your manager</small><b>{d.by_status.submitted?.count ?? 0}</b><small>{money(d.by_status.submitted?.amount ?? 0, d.currency)}</small></div>
          <div className="ex-tile"><small>Drafts</small><b>{d.by_status.draft?.count ?? 0}</b></div>
          <div className="ex-tile"><small>Paid this period</small><b>{money(d.by_status.reimbursed?.amount ?? 0, d.currency)}</b><small>{d.by_status.reimbursed?.count ?? 0} claims</small></div>
        </div>
      )}
      <SearchBar value={search} onChange={setSearch} placeholder="Search claims" onFilter={() => setSheet(true)} filterCount={(from ? 1 : 0) + (to ? 1 : 0)} />
      <Chips value={status} onChange={setStatus} options={STATUSES.map((v) => ({ value: v, label: v ? v[0].toUpperCase() + v.slice(1) : 'All' }))} />
      <Async q={{ ...claims, data: claims.data && rows.length ? rows : claims.data && claims.data.length ? ([] as Claim[]) : claims.data }} empty={claims.data?.length ? 'No claims match these filters.' : 'No claims yet.'}>
        {(r) => <ClaimCards rows={r} onChanged={reload} />}
      </Async>
      <Fab label="New claim" onClick={() => push(<NewClaim onDone={reload} />)} />
      {sheet && (
        <Sheet title="Filter by date" onClose={() => setSheet(false)}>
          <DateField label="From" value={from} onChange={setFrom} />
          <DateField label="To" value={to} onChange={setTo} />
          <div className="two"><Btn onClick={() => { setFrom(''); setTo('') }}>Clear</Btn><Btn kind="primary" onClick={() => setSheet(false)}>Apply</Btn></div>
        </Sheet>
      )}
    </>
  )
}

function Queue({ path, empty, heading }: { path: string; empty: string; heading: (rows: Claim[]) => string }) {
  const q = useLoad(() => api.get<Claim[]>(path), [path])
  const [search, setSearch] = useState('')
  return (
    <>
      <SearchBar value={search} onChange={setSearch} placeholder="Search employee or claim" />
      <Async q={q} empty={empty}>{(rows) => {
        const s = search.trim().toLowerCase()
        const f = rows.filter((c) => !s || c.title.toLowerCase().includes(s) || (c.user_name ?? '').toLowerCase().includes(s))
        return <><p className="ex-pad muted">{heading(rows)}</p><ClaimCards rows={f} showOwner onChanged={() => void q.reload()} /></>
      }}</Async>
    </>
  )
}

type T = 'mine' | 'review' | 'pay' | 'cats'
export default function Expense({ user }: { user: User }) {
  const u = user as PUser
  const [tab, setTab] = useState<T>('mine')
  const [tick, setTick] = useState(0)
  const tabs = [{ value: 'mine' as T, label: 'My claims' },
    // Same rule as the server (expenses.is_approver): owner, admin or manager, and not switched off for them.
    ...(['owner', 'admin', 'manager'].includes(user.role) && (user as unknown as Record<string, unknown>).can_approve_expenses !== false ? [{ value: 'review' as T, label: 'Review' }] : []),
    ...(granted(u, '/expenses/payments') ? [{ value: 'pay' as T, label: 'Payments' }] : []),
    ...(isAdmin(user) ? [{ value: 'cats' as T, label: 'Categories' }] : [])]
  return (
    <>
      <Bar title="Expense" right={<IconBtn icon="refresh" label="Refresh" onClick={() => setTick((n) => n + 1)} />} />
      {tabs.length > 1 && <Tabs value={tab} onChange={setTab} tabs={tabs} />}
      <div style={{ paddingBottom: 90 }} key={`${tab}-${tick}`}>
        {tab === 'mine' && <Mine me={user.id} />}
        {tab === 'review' && <Queue path="/expenses/review" empty="Nothing waiting on you." heading={(r) => `${r.length} awaiting · ${money(r.reduce((s, c) => s + c.total_amount, 0))}`} />}
        {tab === 'pay' && <Queue path="/expenses/payments" empty="Nothing outstanding." heading={(r) => `${money(r.reduce((s, c) => s + (c.approved_amount ?? c.total_amount), 0))} outstanding`} />}
        {tab === 'cats' && <Categories />}
      </div>
    </>
  )
}

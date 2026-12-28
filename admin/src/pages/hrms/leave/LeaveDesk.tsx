/* HRMS → Leave: Requests, Balances and Calendar for the people the viewer sees.
 * An administrator sees the company, a manager their reporting line. */

import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import '../../../styles/leavedesk.css'
import { api } from '../../../lib/api'
import { useQuery } from '../../../lib/useQuery'
import { canAdminister, useAuth } from '../../../lib/auth'
import { todayISO } from '../../../lib/format'
import { Empty, ErrorNote, Loading } from '../../../components/ui'
import { IconCalendar, IconCheck, IconChevronRight, IconClose, IconClock, IconPlus, IconReturn } from '../../../components/Icons'
import { RowMenu } from '../../../components/RowMenu'
import { Pager, usePaged } from '../../../components/Pager'
import { Dialog } from '../../crm/parts'
import { errorText, type LeaveSettingsOut } from './MyLeave'
import { ShortLeaveCard, ShortLeaveQueue } from './ShortLeave'
import ApplyDialog from './ApplyLeaveDialog'

type Tab = 'requests' | 'balances' | 'calendar' | 'short'
type Status = 'pending' | 'approved' | 'rejected' | 'cancelled'

interface Item {
  id: string; user_id: string; name: string; code: string | null; leave_type: string; color: string | null
  start_date: string; end_date: string; is_half_day: boolean; half_day_session: string | null
  duration_milli_days: number; reason: string | null; contact_phone: string | null
  status: Status; applied_at: string; review_note: string | null; waiting_on_me: boolean
}
interface Requests { counts: Record<Status, number>; waiting_on_me: number; items: Item[] }

const days = (milli: number) => {
  const d = milli / 1000
  return `${Number.isInteger(d) ? d : d.toFixed(1)} day${d === 1 ? '' : 's'}`
}
const dmy = (iso: string) => iso.split('-').reverse().join('/')
const range = (a: string, b: string) => (a === b ? dmy(a) : `${dmy(a)} – ${dmy(b)}`)

/** `mine`: an employee's own leave page: the same desk, scoped to themselves, with Withdraw in place of Approve and Reject. */
export default function LeaveDesk({ mine = false }: { mine?: boolean }) {
  const [params, setParams] = useSearchParams()
  const policy = useQuery<LeaveSettingsOut>('leave-policy', () => api.get<LeaveSettingsOut>('/leave/settings'))
  const shortOn = policy.data?.short_leave_enabled === true
  const tab: Tab = (['requests', 'balances', 'calendar', ...(shortOn ? ['short'] as const : [])] as const).find((t) => t === params.get('tab')) ?? 'requests'
  const [applying, setApplying] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [refresh, setRefresh] = useState(0)
  return (
    <div className="ld">
      <div className="ld-head">
          <nav className="ld-tabs" role="tablist">
            {([['requests', 'Requests', <IconReturn size={15} key="a" />], ['balances', 'Balances', <IconClock size={15} key="b" />], ['calendar', 'Calendar', <IconCalendar size={15} key="c" />],
               ...(shortOn ? [['short', 'Short leave', <IconClock size={15} key="d" />]] as const : [])] as const).map(([key, label, icon]) => (
              <button key={key} role="tab" aria-selected={tab === key} className={`ld-tab${tab === key ? ' is-on' : ''}`} onClick={() => setParams({ tab: key }, { replace: true })}>
                {icon} {label}
              </button>
            ))}
          </nav>
          {tab === 'requests' && <button type="button" className="btn btn-primary" onClick={() => setApplying(true)}><IconPlus size={15} /> Apply for Leave</button>}
      </div>
      {tab === 'requests' ? <RequestsTab refresh={refresh} notice={notice} mine={mine} />
        : tab === 'balances' ? <BalancesTab mine={mine} />
        : tab === 'short' ? (
          <>
            {notice && <div className="notice notice-ok" style={{ marginBottom: 12 }}>{notice}</div>}
            {mine
              ? <ShortLeaveCard reloadKey={refresh} onDone={(m) => { setNotice(m); setRefresh((n) => n + 1) }} />
              : <ShortLeaveQueue showEmpty onDone={(m) => setNotice(m)} />}
          </>
        ) : <CalendarTab mine={mine} />}
      {applying && <ApplyDialog onClose={() => setApplying(false)} onDone={(m) => { setApplying(false); setNotice(m); setRefresh((n) => n + 1) }} />}
    </div>
  )
}

/* ------------------------------------------------------------- requests -- */

const TILES: Array<{ key: Status; label: string; icon: JSX.Element; tone: string }> = [
  { key: 'pending', label: 'Awaiting', icon: <IconClock size={20} />, tone: 'warn' },
  { key: 'approved', label: 'Approved', icon: <IconCheck size={20} />, tone: 'good' },
  { key: 'rejected', label: 'Rejected', icon: <IconClose size={20} />, tone: 'bad' },
  { key: 'cancelled', label: 'Cancelled', icon: <IconClose size={20} />, tone: 'muted' },
]

function RequestsTab({ refresh, notice: outer, mine }: { refresh: number; notice: string | null; mine: boolean }) {
  const [view, setView] = useState<Status | 'all'>(mine ? 'all' : 'pending')
  const [inner, setNotice] = useState<string | null>(null)
  const notice = inner ?? outer
  const q = useQuery<Requests>('leave-desk-requests', () => api.get<Requests>('/leave/requests'))
  useEffect(() => { if (refresh) void q.reload() }, [refresh]) // eslint-disable-line react-hooks/exhaustive-deps
  const rows = (q.data?.items ?? []).filter((i) => view === 'all' || i.status === view)
  const { pageRows, pager } = usePaged(rows, view)
  if (q.error) return <ErrorNote>{errorText(q.error)}</ErrorNote>
  if (!q.data) return <Loading />
  const data = q.data

  return (
    <>
      <div className="ld-tiles">
        {TILES.map((t) => (
          <button key={t.key} type="button" className={`ld-tile ld-${t.tone}${view === t.key ? ' is-on' : ''}`} onClick={() => setView(t.key)}>
            <span className="ld-tile-icon">{t.icon}</span>
            <span className="ld-tile-text"><span className="ld-tile-label">{t.label}</span><b>{data.counts[t.key] ?? 0}</b></span>
          </button>
        ))}
      </div>

      <section className="card ld-card">
        <div className="ld-bar">
          <div className="ld-pills">
            {([['pending', 'Awaiting'], ['approved', 'Approved'], ['rejected', 'Rejected'], ['cancelled', 'Cancelled'], ['all', 'All']] as const).map(([k, label]) => (
              <button key={k} type="button" className={`ld-pill${view === k ? ' is-on' : ''}`} onClick={() => setView(k)}>
                {label} <span className="ld-count">{k === 'all' ? data.items.length : (data.counts[k] ?? 0)}</span>
              </button>
            ))}
          </div>
        </div>
        {notice && <div className="notice notice-ok" style={{ margin: 16 }}>{notice}</div>}
        {rows.length === 0 ? (
          <div className="ld-empty"><span className="ld-empty-icon"><IconReturn size={22} /></span><b>Nothing here</b><p>{mine ? 'Apply for leave and it shows here.' : 'Leave applications land here for a decision.'}</p></div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead><tr>{!mine && <th>Employee</th>}<th>Leave</th><th>Dates</th><th>Days</th><th>Reason</th><th>Contact</th><th>Status</th><th /></tr></thead>
              <tbody>
                {pageRows.map((r) => <Row key={r.id} r={r} mine={mine} onDone={(m) => { setNotice(m); void q.reload() }} />)}
              </tbody>
            </table>
          </div>
        )}
        <Pager pager={pager} noun="request" />
      </section>

    </>
  )
}

function Row({ r, onDone, mine }: { r: Item; onDone: (message: string) => void; mine: boolean }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function decide(approve: boolean) {
    let note: string | null = null
    if (!approve) {
      note = window.prompt('Why are you rejecting it? The employee is told.')
      if (!note || !note.trim()) return
    }
    setBusy(true); setError(null)
    try {
      await api.post(`/leave/applications/${r.id}/decision`, { approve, note })
      onDone(approve ? `Approved ${r.name}’s leave.` : `Rejected ${r.name}’s leave.`)
    } catch (err) {
      setError(errorText(err))
    } finally { setBusy(false) }
  }
  async function withdraw() {
    if (!window.confirm('Withdraw this leave application?')) return
    setBusy(true); setError(null)
    try {
      await api.post(`/leave/applications/${r.id}/cancel`, { reason: null })
      onDone('Withdrawn. Any days it was holding are available again.')
    } catch (err) {
      setError(errorText(err))
    } finally { setBusy(false) }
  }
  const canWithdraw = mine && (r.status === 'pending' || (r.status === 'approved' && r.end_date >= todayISO()))
  return (
    <tr>
      {!mine && <td><span className="ld-who"><span className="ld-av">{r.name.split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase()}</span><span><b>{r.name}</b>{r.code && <span className="ld-sub">{r.code}</span>}</span></span></td>}
      <td><span className="ld-type" style={{ ['--c' as string]: r.color ?? '#0ea5e9' }}><span className="ld-dot" style={{ background: r.color ?? '#0ea5e9' }} />{r.leave_type}</span></td>
      <td className="ld-dates">{range(r.start_date, r.end_date)}{r.is_half_day && <span className="ld-sub">{r.half_day_session === 'second_half' ? 'Second half' : 'First half'}</span>}</td>
      <td className="ld-days">{days(r.duration_milli_days)}</td>
      <td><div className="ld-reason" title={r.reason ?? undefined}>{r.reason ?? '—'}</div></td>
      <td className="muted-sm" style={{ whiteSpace: 'nowrap' }}>{r.contact_phone ? `+91 ${r.contact_phone}` : '—'}</td>
      <td><span className={`ld-status ld-s-${r.status}`}>{r.status === 'pending' ? 'Awaiting' : r.status[0].toUpperCase() + r.status.slice(1)}</span>{error && <div className="muted-sm" style={{ color: 'var(--unprod)' }}>{error}</div>}</td>
      <td className="ld-act">
        {(canWithdraw || r.waiting_on_me) && (
          <RowMenu vertical label={`More actions for ${r.name}`} items={[
            ...(canWithdraw ? [{ label: 'Withdraw', icon: <IconReturn size={14} />, disabled: busy, onClick: () => void withdraw() }] : []),
            ...(r.waiting_on_me ? [
              { label: 'Approve', icon: <IconCheck size={14} />, disabled: busy, onClick: () => void decide(true) },
              { label: 'Reject', icon: <IconClose size={14} />, disabled: busy, danger: true, onClick: () => void decide(false) },
            ] : []),
          ]} />
        )}
      </td>
    </tr>
  )
}

/* ---------------------------------------------------------------- apply -- */

/* ------------------------------------------------------------- balances -- */

interface Matrix {
  year: number; years: Array<{ year: number; label: string }>
  types: Array<{ id: string; code: string; name: string; color: string }>
  rows: Array<{ user_id: string; name: string; code: string | null; department: string | null; cells: Record<string, { balance: number; entitled: number }> }>
}
const num = (milli: number) => String(Math.round(milli / 100) / 10)

function BalancesTab({ mine }: { mine: boolean }) {
  const { user } = useAuth()
  const [year, setYear] = useState<number | null>(null)
  const [dept, setDept] = useState('')
  const [carry, setCarry] = useState(false)
  const q = useQuery<Matrix>(`leave-desk-matrix:${year ?? 'now'}`, () => api.get<Matrix>(`/leave/balances/matrix${year ? `?year=${year}` : ''}`))
  const rows = (q.data?.rows ?? []).filter((r) => !dept || r.department === dept)
  const { pageRows, pager } = usePaged(rows, `${year}|${dept}`)
  if (q.error) return <ErrorNote>{errorText(q.error)}</ErrorNote>
  if (!q.data) return <Loading />
  const m = q.data
  const depts = Array.from(new Set(m.rows.map((r) => r.department).filter(Boolean))) as string[]
  const label = m.years.find((y) => y.year === m.year)?.label ?? String(m.year)
  return (
    <section className="card ld-card">
      <div className="ld-bar">
        <div><b>Leave Balance</b><div className="muted-sm">Leave year {label}</div></div>
        <div className="ld-bar-right">
          {!mine && <select value={dept} onChange={(e) => setDept(e.target.value)}><option value="">All departments</option>{depts.map((d) => <option key={d}>{d}</option>)}</select>}
          <select value={m.year} onChange={(e) => setYear(Number(e.target.value))}>{m.years.map((y) => <option key={y.year} value={y.year}>{y.label}</option>)}</select>
          {!mine && canAdminister(user) && <button type="button" className="btn" onClick={() => setCarry(true)}>↻ Carry forward</button>}
        </div>
      </div>
      {rows.length === 0 ? <Empty>No employees to show.</Empty> : (
        <div className="table-wrap">
          <table className="ld-matrix">
            <thead><tr><th>EMPLOYEE</th>{m.types.map((t) => <th key={t.id} className="ld-c">{t.code}</th>)}</tr></thead>
            <tbody>
              {pageRows.map((r) => (
                <tr key={r.user_id}>
                  <td><b>{r.name}</b><div className="muted-sm">{[r.code, r.department].filter(Boolean).join(' · ')}</div></td>
                  {m.types.map((t) => {
                    const c = r.cells[t.id]
                    return <td key={t.id} className="ld-c"><b style={{ color: c.entitled ? t.color : undefined }} className={c.entitled ? '' : 'muted-sm'}>{num(c.balance)}</b><div className="muted-sm">of {num(c.entitled)}</div></td>
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pager pager={pager} noun="employee" />
      {carry && <CarryDialog years={m.years} current={m.year} onClose={() => setCarry(false)} onDone={() => { setCarry(false); void q.reload() }} />}
    </section>
  )
}

function CarryDialog({ years, current, onClose, onDone }: { years: Matrix['years']; current: number; onClose: () => void; onDone: () => void }) {
  const [from, setFrom] = useState(current - 1)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<string | null>(null)
  const into = from + 1
  const label = (y: number) => years.find((x) => x.year === y)?.label ?? String(y)
  async function run() {
    setBusy(true); setError(null)
    try {
      const r = await api.post<{ people: number; carried_milli_days: number; lapsed_milli_days: number }>('/leave/carry-forward', { from_year: from, into_year: into })
      setResult(`Carried ${days(r.carried_milli_days)} for ${r.people} people; ${days(r.lapsed_milli_days)} lapsed.`)
    } catch (err) { setError(errorText(err)) } finally { setBusy(false) }
  }
  return (
    <Dialog title="Carry balances forward" onClose={result ? onDone : onClose} narrow
            footer={result ? <button className="btn btn-primary" onClick={onDone}>Done</button> : <><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={busy} onClick={() => void run()}>{busy ? 'Running…' : 'Run'}</button></>}>
      <div className="ld-carry">
      <div className="ld-two">
        <label>From<select value={from} onChange={(e) => setFrom(Number(e.target.value))}>{[current - 2, current - 1, current].map((y) => <option key={y} value={y}>{label(y)}</option>)}</select></label>
        <label>Into<select value={into} disabled><option>{label(into)}</option></select></label>
      </div>
      <p className="muted-sm" style={{ marginTop: 12 }}>Types that carry forward move what is left, up to each type’s cap. Types that do not carry forward are written off as lapsed, so the ledger explains where the days went. Running this twice does nothing the second time.</p>
      {result && <div className="notice notice-ok">{result}</div>}
      {error && <ErrorNote>{error}</ErrorNote>}
      </div>
    </Dialog>
  )
}

/* ------------------------------------------------------------- calendar -- */

interface CalItem { id: string; user_id: string; name: string; department: string | null; leave_type: string; color: string; start_date: string; end_date: string; status: string; is_half_day: boolean }
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

function CalendarTab({ mine }: { mine: boolean }) {
  const now = new Date()
  const [year, setYear] = useState(now.getFullYear())
  const [month, setMonth] = useState(now.getMonth() + 1)
  const [dept, setDept] = useState('')
  const q = useQuery<{ items: CalItem[] }>(`leave-desk-cal:${year}-${month}`, () => api.get<{ items: CalItem[] }>(`/leave/calendar?year=${year}&month=${month}`))
  const items = (q.data?.items ?? []).filter((i) => !dept || i.department === dept)
  const depts = useMemo(() => Array.from(new Set((q.data?.items ?? []).map((i) => i.department).filter(Boolean))) as string[], [q.data])
  const last = new Date(year, month, 0).getDate()
  const people = Array.from(new Map(items.map((i) => [i.user_id, i.name])).entries())
  const iso = (d: number) => `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`
  const today = todayISO()
  const shift = (by: number) => {
    const d = new Date(year, month - 1 + by, 1)
    setYear(d.getFullYear())
    setMonth(d.getMonth() + 1)
  }
  const onThisMonth = year === now.getFullYear() && month === now.getMonth() + 1
  /* One swatch per leave type actually on the calendar, in its own colour. */
  const types = Array.from(new Map(items.map((i) => [i.leave_type, i.color])).entries())
  const firstDay = iso(1)
  const lastDay = iso(last)
  /** Days of leave this person has in the month, half days counted as a half. */
  const daysFor = (uid: string) => {
    let n = 0
    for (let d = 1; d <= last; d += 1) {
      const day = iso(d)
      const hit = items.find((x) => x.user_id === uid && x.start_date <= day && x.end_date >= day)
      if (hit) n += hit.is_half_day ? 0.5 : 1
    }
    return n
  }

  return (
    <section className="card ld-card ld-calcard">
      <div className="ld-bar">
        {mine ? <span /> : <select value={dept} onChange={(e) => setDept(e.target.value)}><option value="">All departments</option>{depts.map((d) => <option key={d}>{d}</option>)}</select>}
        <div className="ld-bar-right ld-nav">
          <button type="button" className="ld-nav-btn" onClick={() => shift(-1)} aria-label="Previous month" title="Previous month">
            <span style={{ display: 'inline-flex', transform: 'rotate(180deg)' }}><IconChevronRight size={16} /></span>
          </button>
          <select value={month} onChange={(e) => setMonth(Number(e.target.value))} aria-label="Month">{MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</select>
          <select value={year} onChange={(e) => setYear(Number(e.target.value))} aria-label="Year">{[year - 2, year - 1, year, year + 1, year + 2].map((y) => <option key={y}>{y}</option>)}</select>
          <button type="button" className="ld-nav-btn" onClick={() => shift(1)} aria-label="Next month" title="Next month">
            <IconChevronRight size={16} />
          </button>
          <button type="button" className="btn ld-today-btn" onClick={() => { setYear(now.getFullYear()); setMonth(now.getMonth() + 1) }} disabled={onThisMonth}>
            Today
          </button>
        </div>
      </div>
      {q.error ? <ErrorNote>{errorText(q.error)}</ErrorNote> : !q.data ? <Loading /> : people.length === 0 ? (
        <div className="ld-empty"><b>Nobody is on leave this month</b><p>Approved and pending leave both appear here.</p></div>
      ) : (
        <div className="ld-cal-wrap">
          <table className="ld-cal">
            <thead><tr><th>Employee</th>{Array.from({ length: last }, (_, i) => {
              const dow = new Date(year, month - 1, i + 1).getDay()
              const isToday = iso(i + 1) === today
              return (
                <th key={i} className={`ld-d ld-dh${dow === 0 || dow === 6 ? ' ld-wk' : ''}${isToday ? ' ld-today' : ''}`}>
                  <span className="ld-dow">{'SMTWTFS'[dow]}</span>
                  <span className="ld-dn">{i + 1}</span>
                </th>
              )
            })}</tr></thead>
            <tbody>
              {people.map(([uid, name]) => {
                const total = daysFor(uid)
                return (
                  <tr key={uid}>
                    <td>
                      <span className="ld-who">
                        <span className="ld-av">{name.split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase()}</span>
                        <span className="ld-who-name">{name}</span>
                        <span className="ld-who-count" title="Days of leave this month">{total}d</span>
                      </span>
                    </td>
                    {Array.from({ length: last }, (_, i) => {
                      const day = iso(i + 1)
                      const dow = new Date(year, month - 1, i + 1).getDay()
                      const hit = items.find((x) => x.user_id === uid && x.start_date <= day && x.end_date >= day)
                      /* Round the ends of a run so a multi-day leave reads as one bar, not a row of tiles. */
                      const starts = hit && (hit.start_date === day || day === firstDay)
                      const ends = hit && (hit.end_date === day || day === lastDay)
                      return (
                        <td key={i} className={`ld-d${dow === 0 || dow === 6 ? ' ld-wk' : ''}${day === today ? ' ld-today' : ''}`}
                            title={hit ? `${hit.leave_type}${hit.is_half_day ? ' · half day' : ''}${hit.status === 'pending' ? ' · awaiting approval' : ''}` : undefined}>
                          {hit && (
                            <span className={`ld-pill${hit.status === 'pending' ? ' is-pend' : ''}${starts ? ' is-s' : ''}${ends ? ' is-e' : ''}${hit.is_half_day ? ' is-half' : ''}`}
                                  style={{ ['--c' as string]: hit.color }} />
                          )}
                        </td>
                      )
                    })}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      <div className="ld-legend">
        <span className="ld-lg"><span className="ld-pill is-s is-e ld-lg-sw" /> Approved</span>
        <span className="ld-lg"><span className="ld-pill is-s is-e is-pend ld-lg-sw" /> Awaiting approval</span>
        {types.length > 0 && <span className="ld-lg-sep" aria-hidden />}
        {types.map(([type, color]) => (
          <span key={type} className="ld-lg"><i className="ld-lg-dot" style={{ background: color }} />{type}</span>
        ))}
      </div>
    </section>
  )
}

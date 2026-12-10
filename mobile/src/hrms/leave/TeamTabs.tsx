import { useMemo, useState } from 'react'
import { api, errText, type User } from '../../api'
import { Badge, Btn, Chips, RecordCard, SelectField, TextArea, TextField, useToast } from '../../kit'
import { useNav } from '../../nav'
import { Empty, ErrorBox, Sheet, Spinner, today, useLoad } from '../../ui'
import { ApplicationDetail } from './MyLeaveTab'
import {
  STATUS_TEXT, STATUS_TONE, dayLabel, days, initials, isAdmin, overlaps, rangeLabel, sessionLabel,
  type LeaveApplication,
} from './shared'

/* ---------------------------------------------------------- decide sheet -- */
function DecideSheet({ a, approve, onClose, onDone }: { a: { id: string; user_name: string | null; start_date: string; end_date: string; duration_milli_days: number }; approve: boolean; onClose: () => void; onDone: () => void }) {
  const toast = useToast()
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  async function go() {
    if (!approve && !note.trim()) { setErr('Say why you are rejecting it — the employee is entitled to the reason.'); return }
    setBusy(true); setErr(null)
    try {
      await api.post(`/leave/applications/${a.id}/decision`, { approve, note: note.trim() || null })
      toast(approve
        ? `Approved ${dayLabel(a.duration_milli_days)} for ${a.user_name ?? 'that employee'} (${rangeLabel(a.start_date, a.end_date)}). Their balance has been debited.`
        : `Rejected ${a.user_name ?? 'that request'}'s ${rangeLabel(a.start_date, a.end_date)}. Nothing was debited.`)
      onDone()
    } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  return (
    <Sheet title={approve ? `Approve — debit ${dayLabel(a.duration_milli_days)}` : 'Reject request'} onClose={onClose}>
      {err && <div className="err">{err}</div>}
      {approve
        ? <TextField label="Note" value={note} onChange={setNote} maxLength={2000} placeholder="e.g. Approved, please plan handover" hint="Optional on an approval; the employee sees it." />
        : <TextArea label="Why are you rejecting it?" required value={note} onChange={setNote} placeholder="Two people already off that week; can you move it to the following Monday?" hint="Required. The employee is told." />}
      {!approve && <small className="muted">Rejecting is not withdrawing. Nothing has been debited yet, so a rejection simply releases the {dayLabel(a.duration_milli_days)} this request is holding.</small>}
      <div className="two">
        <Btn onClick={onClose} disabled={busy}>Cancel</Btn>
        <Btn kind={approve ? 'primary' : 'danger'} busy={busy} onClick={() => void go()}>{approve ? 'Approve' : 'Confirm rejection'}</Btn>
      </div>
    </Sheet>
  )
}

/* ------------------------------------------------------ approvals (queue) -- */
const VIEWS = [{ value: 'pending', label: 'Awaiting you' }, { value: 'approved', label: 'Approved' }, { value: 'rejected', label: 'Rejected' }] as const
type View = (typeof VIEWS)[number]['value']

export function ApprovalsTab({ user, onChanged }: { user: User; onChanged: () => void }) {
  const { push } = useNav()
  const [view, setView] = useState<View>('pending')
  const [deciding, setDeciding] = useState<{ a: LeaveApplication; approve: boolean } | null>(null)
  const q = useLoad(() => api.get<LeaveApplication[]>(`/leave/applications/review?status=${view}`), [view])
  const booked = useLoad(() => api.get<LeaveApplication[]>('/leave/applications/review?status=approved'), [])
  const rows = q.data ?? []
  const cover = useMemo(() => [...(booked.data ?? []), ...(view === 'pending' ? rows : [])], [booked.data, rows, view])
  const reload = () => { void q.reload(); void booked.reload(); onChanged() }
  const requested = rows.reduce((s, r) => s + r.duration_milli_days, 0)
  const oldest = rows.reduce<string | null>((acc, r) => (acc === null || r.applied_at < acc ? r.applied_at : acc), null)
  const negative = rows.filter((r) => r.balance_after_milli_days !== null && r.balance_after_milli_days < 0).length

  return (
    <>
      <Chips options={[...VIEWS]} value={view} onChange={setView} />
      {q.error ? <ErrorBox text={q.error} retry={q.reload} /> : q.loading && !q.data ? <Spinner /> : (
        <div className="lv-pad lv-stack">
          {view === 'pending' && (
            <div className="grid2">
              <div className="card"><small className="muted">Awaiting you</small><p className="big">{rows.length}</p><small className="muted">{rows.length ? 'decide these' : 'queue is clear'}</small></div>
              <div className="card"><small className="muted">Days requested</small><p className="big">{days(requested)}</p><small className="muted">frozen at apply time</small></div>
              <div className="card"><small className="muted">Oldest request</small><p className="big">{oldest ? new Date(oldest).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '—'}</p></div>
              <div className="card"><small className="muted">Would go negative</small><p className={`big ${negative ? 'red' : ''}`}>{negative}</p></div>
            </div>
          )}
          {rows.length === 0 ? <Empty text={view === 'pending' ? 'Nothing is waiting on you. New requests from anyone reporting to you land here as soon as they are filed.' : view === 'approved' ? 'Nobody in your team has approved leave on record.' : 'You have not rejected anything.'} /> :
            rows.map((a) => {
              const self = a.user_id === user.id
              const decidable = view === 'pending' && (!self || user.role === 'owner')
              const after = a.balance_after_milli_days
              const clashes = cover.filter((o) => o.id !== a.id && o.user_id !== a.user_id && overlaps(a.start_date, a.end_date, o.start_date, o.end_date)).sort((x, y) => x.start_date.localeCompare(y.start_date))
              return (
                <RecordCard key={a.id}
                  title={a.user_name ?? 'Unknown employee'}
                  badge={<Badge tone={STATUS_TONE[a.status]}>{STATUS_TEXT[a.status]}</Badge>}
                  onClick={() => push(<ApplicationDetail a={a} selfId={user.id} isAdmin={isAdmin(user)} onChanged={reload} />)}
                  lines={[
                    `${a.leave_type_name ?? 'Leave'} · ${rangeLabel(a.start_date, a.end_date)}${a.is_half_day ? ` (${sessionLabel(a.half_day_session).toLowerCase()})` : ''}`,
                    <span key="c">Costs <b>{dayLabel(a.duration_milli_days)}</b>{after !== null && <> · left afterwards <b className={after < 0 ? 'red' : ''}>{days(after)}</b>{after < 0 && ' (arrears)'}</>}</span>,
                    a.reason && `“${a.reason}”`,
                    a.status === 'rejected' && a.review_note && `Your reason: ${a.review_note}`,
                    a.status === 'approved' && `${a.debited_at ? 'Debited' : 'Approved but not yet debited'}${a.reviewed_by_name ? ` by ${a.reviewed_by_name}` : ''}`,
                    decidable && (clashes.length === 0
                      ? <small key="cl" className="muted">Nobody else in your team is off during {rangeLabel(a.start_date, a.end_date)}.</small>
                      : <small key="cl" className="red">{clashes.length} other {clashes.length === 1 ? 'person is' : 'people are'} off in the same window: {clashes.map((o) => `${o.user_name ?? 'Someone'} ${rangeLabel(o.start_date, o.end_date)}${o.status === 'pending' ? ' (also awaiting you)' : ''}`).join('; ')}</small>),
                    view === 'pending' && self && user.role !== 'owner' && <small key="s" className="muted">This is your own request. You cannot decide it — somebody else has to, because approval spends a balance.</small>,
                  ]}
                  foot={decidable ? (
                    <div className="two" onClick={(e) => e.stopPropagation()}>
                      <Btn kind="primary" onClick={() => setDeciding({ a, approve: true })}>Approve</Btn>
                      <Btn onClick={() => setDeciding({ a, approve: false })}>Reject…</Btn>
                    </div>
                  ) : undefined} />
              )
            })}
        </div>
      )}
      {deciding && <DecideSheet a={deciding.a} approve={deciding.approve} onClose={() => setDeciding(null)} onDone={() => { setDeciding(null); reload() }} />}
    </>
  )
}

/* ---------------------------------------------- requests (LeaveDesk, scope) -- */
interface Item {
  id: string; user_id: string; name: string; code: string | null; leave_type: string; color: string | null
  start_date: string; end_date: string; is_half_day: boolean; half_day_session: string | null
  duration_milli_days: number; reason: string | null; contact_phone: string | null
  status: 'pending' | 'approved' | 'rejected' | 'cancelled'; applied_at: string; review_note: string | null; waiting_on_me: boolean
}
interface Requests { counts: Record<string, number>; waiting_on_me: number; items: Item[] }

export function RequestsTab({ user, refreshKey, onChanged }: { user: User; refreshKey: number; onChanged: () => void }) {
  const [view, setView] = useState('pending')
  const [deciding, setDeciding] = useState<{ a: Item; approve: boolean } | null>(null)
  const [wd, setWd] = useState<Item | null>(null)
  const toast = useToast()
  const q = useLoad(() => api.get<Requests>('/leave/requests'), [refreshKey])
  if (q.error) return <ErrorBox text={q.error} retry={q.reload} />
  if (!q.data) return <Spinner />
  const d = q.data
  const rows = d.items.filter((i) => view === 'all' || i.status === view)
  const opts = [['pending', 'Awaiting'], ['approved', 'Approved'], ['rejected', 'Rejected'], ['cancelled', 'Cancelled'], ['all', 'All']].map(([v, l]) => ({ value: v, label: `${l} ${v === 'all' ? d.items.length : d.counts[v] ?? 0}` }))
  const reload = () => { void q.reload(); onChanged() }
  async function withdraw(i: Item) {
    try { await api.post(`/leave/applications/${i.id}/cancel`, { reason: null }); toast('Withdrawn. Any days it was holding are available again.'); setWd(null); reload() } catch (e) { toast(errText(e), 'err') }
  }
  return (
    <>
      <Chips options={opts} value={view} onChange={setView} />
      <div className="lv-pad lv-stack">
        {rows.length === 0 ? <Empty text="Nothing here. Leave applications land here for a decision." /> : rows.map((r) => {
          const mineRow = r.user_id === user.id
          const canWd = mineRow && (r.status === 'pending' || (r.status === 'approved' && r.end_date >= today()))
          return (
            <RecordCard key={r.id} title={r.name || 'Employee'}
              badge={<Badge tone={STATUS_TONE[r.status]}>{r.status === 'pending' ? 'Awaiting' : STATUS_TEXT[r.status]}</Badge>}
              lines={[
                <span key="t"><i className="lv-dot" style={{ background: r.color ?? '#0ea5e9' }} />{r.leave_type}{r.code ? ` · ${r.code}` : ''}</span>,
                `${rangeLabel(r.start_date, r.end_date)}${r.is_half_day ? ` · ${r.half_day_session === 'second_half' ? 'Second half' : 'First half'}` : ''} · ${dayLabel(r.duration_milli_days)}`,
                r.reason && `Reason: ${r.reason}`,
                r.contact_phone && `Contact: +91 ${r.contact_phone}`,
                r.review_note && `Note: ${r.review_note}`,
              ]}
              foot={(r.waiting_on_me || canWd) ? (
                <div className="two">
                  {r.waiting_on_me && <><Btn kind="primary" onClick={() => setDeciding({ a: r, approve: true })}>Approve</Btn><Btn onClick={() => setDeciding({ a: r, approve: false })}>Reject</Btn></>}
                  {canWd && <Btn onClick={() => setWd(r)}>Withdraw</Btn>}
                </div>
              ) : undefined} />
          )
        })}
      </div>
      {deciding && <DecideSheet a={{ id: deciding.a.id, user_name: deciding.a.name, start_date: deciding.a.start_date, end_date: deciding.a.end_date, duration_milli_days: deciding.a.duration_milli_days }}
        approve={deciding.approve} onClose={() => setDeciding(null)} onDone={() => { setDeciding(null); reload() }} />}
      {wd && <Sheet title="Withdraw leave application?" onClose={() => setWd(null)}>
        <p>Any days it was holding are released.</p>
        <div className="two"><Btn onClick={() => setWd(null)}>Keep it</Btn><Btn kind="danger" onClick={() => void withdraw(wd)}>Withdraw</Btn></div>
      </Sheet>}
    </>
  )
}

/* ---------------------------------------------------- balances matrix -- */
interface Matrix {
  year: number; years: { year: number; label: string }[]
  types: { id: string; code: string; name: string; color: string }[]
  rows: { user_id: string; name: string; code: string | null; department: string | null; cells: Record<string, { balance: number; entitled: number }> }[]
}
const num = (milli: number) => String(Math.round(milli / 100) / 10)

function CarrySheet({ years, current, onClose, onDone }: { years: Matrix['years']; current: number; onClose: () => void; onDone: () => void }) {
  const [from, setFrom] = useState(current - 1)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [result, setResult] = useState<string | null>(null)
  const label = (y: number) => years.find((x) => x.year === y)?.label ?? String(y)
  async function run() {
    setBusy(true); setErr(null)
    try {
      const r = await api.post<{ people: number; carried_milli_days: number; lapsed_milli_days: number }>('/leave/carry-forward', { from_year: from, into_year: from + 1 })
      setResult(`Carried ${dayLabel(r.carried_milli_days)} for ${r.people} people; ${dayLabel(r.lapsed_milli_days)} lapsed.`)
    } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  return (
    <Sheet title="Carry balances forward" onClose={result ? onDone : onClose}>
      <SelectField label="From" value={String(from)} onChange={(v) => setFrom(Number(v) || from)} placeholder="From" options={[current - 2, current - 1, current].map((y) => ({ value: String(y), label: label(y) }))} />
      <small className="muted">Into {label(from + 1)}. Types that carry forward move what is left, up to each type's cap. Types that do not are written off as lapsed. Running this twice does nothing the second time.</small>
      {result && <div className="ok">{result}</div>}
      {err && <div className="err">{err}</div>}
      {result ? <Btn kind="primary" onClick={onDone}>Done</Btn> : <div className="two"><Btn onClick={onClose}>Cancel</Btn><Btn kind="primary" busy={busy} onClick={() => void run()}>Run</Btn></div>}
    </Sheet>
  )
}

export function BalancesTab({ user }: { user: User }) {
  const [year, setYear] = useState<number | null>(null)
  const [dept, setDept] = useState('')
  const [carry, setCarry] = useState(false)
  const q = useLoad(() => api.get<Matrix>(`/leave/balances/matrix${year ? `?year=${year}` : ''}`), [year])
  if (q.error) return <ErrorBox text={q.error} retry={q.reload} />
  if (!q.data) return <Spinner />
  const m = q.data
  const depts = Array.from(new Set(m.rows.map((r) => r.department).filter(Boolean))) as string[]
  const rows = m.rows.filter((r) => !dept || r.department === dept)
  const label = m.years.find((y) => y.year === m.year)?.label ?? String(m.year)
  return (
    <>
      <div className="lv-pad lv-stack">
        <small className="muted">Leave year {label}</small>
        <SelectField label="Leave year" value={String(m.year)} onChange={(v) => setYear(Number(v) || null)} placeholder="Year" options={m.years.map((y) => ({ value: String(y.year), label: y.label }))} />
        <SelectField label="Department" value={dept} onChange={setDept} placeholder="All departments" options={depts.map((d) => ({ value: d, label: d }))} />
        {isAdmin(user) && <Btn onClick={() => setCarry(true)}>↻ Carry forward</Btn>}
        {rows.length === 0 ? <Empty text="No employees to show." /> : rows.map((r) => (
          <div className="card" key={r.user_id}>
            <b>{r.name}</b><small className="muted block">{[r.code, r.department].filter(Boolean).join(' · ')}</small>
            <div className="lv-cells">
              {m.types.map((t) => { const c = r.cells[t.id] ?? { balance: 0, entitled: 0 }; return (
                <div key={t.id} title={t.name}><small className="muted">{t.code}</small><b style={{ color: c.entitled ? t.color : undefined }}>{num(c.balance)}</b><small className="muted">of {num(c.entitled)}</small></div>
              ) })}
            </div>
          </div>
        ))}
      </div>
      {carry && <CarrySheet years={m.years} current={m.year} onClose={() => setCarry(false)} onDone={() => { setCarry(false); void q.reload() }} />}
    </>
  )
}

/* ------------------------------------------------------------ calendar -- */
interface CalItem { id: string; user_id: string; name: string; department: string | null; leave_type: string; color: string; start_date: string; end_date: string; status: string; is_half_day: boolean }
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

export function CalendarTab({ mine }: { mine: boolean }) {
  const now = new Date()
  const [year, setYear] = useState(now.getFullYear())
  const [month, setMonth] = useState(now.getMonth() + 1)
  const [dept, setDept] = useState('')
  const q = useLoad(() => api.get<{ items: CalItem[] }>(`/leave/calendar?year=${year}&month=${month}`), [year, month])
  const all = q.data?.items ?? []
  const items = all.filter((i) => !dept || i.department === dept)
  const depts = useMemo(() => Array.from(new Set(all.map((i) => i.department).filter(Boolean))) as string[], [all])
  const last = new Date(year, month, 0).getDate()
  const people = Array.from(new Map(items.map((i) => [i.user_id, i.name])).entries())
  const iso = (d: number) => `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`
  const t0 = today()
  return (
    <div className="lv-pad lv-stack">
      <div className="two">
        <SelectField label="Month" value={String(month)} onChange={(v) => setMonth(Number(v) || month)} placeholder="Month" options={MONTHS.map((m, i) => ({ value: String(i + 1), label: m }))} />
        <SelectField label="Year" value={String(year)} onChange={(v) => setYear(Number(v) || year)} placeholder="Year" options={[year - 2, year - 1, year, year + 1, year + 2].map((y) => ({ value: String(y), label: String(y) }))} />
      </div>
      {!mine && depts.length > 0 && <SelectField label="Department" value={dept} onChange={setDept} placeholder="All departments" options={depts.map((d) => ({ value: d, label: d }))} />}
      {q.error ? <ErrorBox text={q.error} retry={q.reload} /> : !q.data ? <Spinner /> : people.length === 0 ? <Empty text="Nobody is on leave this month. Approved and pending leave both appear here." /> : (
        <div className="lv-calwrap">
          <table className="lv-cal">
            <thead><tr><th>Employee</th>{Array.from({ length: last }, (_, i) => {
              const dow = new Date(year, month - 1, i + 1).getDay()
              return <th key={i} className={`${dow === 0 || dow === 6 ? 'wk' : ''}${iso(i + 1) === t0 ? ' today' : ''}`}><span>{'SMTWTFS'[dow]}</span>{i + 1}</th>
            })}</tr></thead>
            <tbody>
              {people.map(([uid, name]) => (
                <tr key={uid}>
                  <td><span className="lv-av">{initials(name)}</span> {name}</td>
                  {Array.from({ length: last }, (_, i) => {
                    const day = iso(i + 1)
                    const dow = new Date(year, month - 1, i + 1).getDay()
                    const hit = items.find((x) => x.user_id === uid && x.start_date <= day && x.end_date >= day)
                    return <td key={i} className={`${dow === 0 || dow === 6 ? 'wk' : ''}${hit ? (hit.status === 'pending' ? ' pend' : ' on') : ''}`} style={hit ? { ['--c' as string]: hit.color } : undefined} title={hit ? `${hit.leave_type}${hit.status === 'pending' ? ' (awaiting)' : ''}` : undefined} />
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <small className="muted"><i className="lv-key on" /> Approved <i className="lv-key pend" /> Awaiting approval · colours are the leave type's own.</small>
      {people.length > 0 && <div className="lv-stack">
        {items.map((i) => <RecordCard key={i.id} title={i.name} badge={<Badge tone={i.status === 'pending' ? 'warn' : 'good'}>{i.status === 'pending' ? 'Awaiting' : 'Approved'}</Badge>}
          lines={[`${i.leave_type} · ${rangeLabel(i.start_date, i.end_date)}${i.is_half_day ? ' · half day' : ''}`, i.department]} />)}
      </div>}
    </div>
  )
}

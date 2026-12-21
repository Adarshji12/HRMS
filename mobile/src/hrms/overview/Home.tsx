import { useState } from 'react'
import { api, errText, qs, type User } from '../../api'
import { Badge, Btn, Section, useToast } from '../../kit'
import { dayLabel } from '../leave/shared'
import { Empty, Spinner, fmtDate, fmtDateTime, fmtTime, today, useLoad } from '../../ui'

interface Day { date: string; status: string; check_in_at: string | null; check_out_at: string | null; worked_minutes: number; is_late: boolean; late_minutes: number }
interface Bal { id: string; leave_type_id: string; leave_type_name: string | null; leave_type_code: string | null; available_milli_days: number; pending_milli_days: number; is_paid: boolean }
interface Holiday { id: string; holiday_date: string; name: string; is_optional: boolean; opted_in: boolean; holiday_type?: string; description: string | null }
interface Counts { leave: number; timesheet: number; regularization: number; expense: number; loan: number; performance: number; total: number }
interface Ann { id: string; title: string; body: string; is_pinned: boolean; requires_acknowledgement: boolean; published_at: string | null; published_by_name: string | null; read_at: string | null; acknowledged_at: string | null }
interface Birthday { user_id: string; full_name: string; on: string }

const hm = (m: number) => `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`
const greeting = () => { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening' }
const soft = <T,>(run: () => Promise<T>) => () => run().catch(() => null)

function Stat({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return <div className="card"><small className="muted">{label}</small><p className={`big ${tone ?? ''}`}>{value}</p></div>
}

function Announcement({ a, onChanged }: { a: Ann; onChanged: () => void }) {
  const toast = useToast()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  async function mark(ack: boolean) {
    setBusy(true)
    try { await api.post(`/engagement/announcements/${a.id}/read`, { acknowledge: ack }); if (ack) toast('Acknowledged'); onChanged() }
    catch (e) { toast(errText(e), 'err') } finally { setBusy(false) }
  }
  return (
    <div className="card ov-ann">
      <div className="between" onClick={() => { setOpen(!open); if (!open && !a.read_at) void mark(false) }} role="button">
        <b>{a.is_pinned ? '📌 ' : ''}{a.title}</b>
        {!a.read_at ? <Badge tone="info">New</Badge> : a.requires_acknowledgement && !a.acknowledged_at ? <Badge tone="warn">Action</Badge> : null}
      </div>
      <small className="muted">{a.published_at ? fmtDateTime(a.published_at) : ''}{a.published_by_name ? ` · ${a.published_by_name}` : ''}</small>
      {open && <p className="ov-body">{a.body}</p>}
      {open && a.requires_acknowledgement && (a.acknowledged_at
        ? <small className="muted">Acknowledged {fmtDateTime(a.acknowledged_at)}</small>
        : <Btn kind="primary" busy={busy} onClick={() => void mark(true)}>I acknowledge</Btn>)}
    </div>
  )
}

/** Employee home: the Welcome panel plus the figures HrmsHub / the dashboard carry for one person. */
export default function Home({ user, team, admin }: { user: User; team: boolean; admin: boolean }) {
  const t = today()
  const monthStart = `${t.slice(0, 8)}01`
  const todayQ = useLoad(soft(() => api.get<Day | null>('/attendance/me/today')), [])
  const monthQ = useLoad(soft(() => api.get<Day[]>(`/attendance/me${qs({ start: monthStart, end: t })}`)), [])
  const balQ = useLoad(soft(() => api.get<Bal[]>('/leave/balances')), [])
  const holQ = useLoad(soft(() => api.get<Holiday[]>('/leave/holidays')), [])
  const apprQ = useLoad(soft(() => api.get<Counts>('/approvals/counts')), [])
  const annQ = useLoad(soft(() => api.get<Ann[]>('/engagement/announcements')), [])
  const hrQ = useLoad(soft(() => (admin ? api.get<{ birthday_lookahead_days: number }>('/hr/settings') : Promise.resolve(null))), [])
  const bdayQ = useLoad(soft(() => (admin && hrQ.data && hrQ.data.birthday_lookahead_days > 0
    ? api.get<Birthday[]>(`/people/reports/birthdays${qs({ within_days: hrQ.data.birthday_lookahead_days })}`) : Promise.resolve([] as Birthday[]))), [admin, hrQ.data?.birthday_lookahead_days])
  const teamQ = useLoad(soft(() => (team ? api.get<Day[]>(`/attendance/team${qs({ start: t, end: t })}`) : Promise.resolve(null))), [])
  const empQ = useLoad(soft(() => (admin ? api.get<{ is_active: boolean; status?: string }[]>('/admin/employees') : Promise.resolve(null))), [])
  const payQ = useLoad(soft(() => (admin ? api.get<{ period_year: number; period_month: number; status: string }[]>('/payruns') : Promise.resolve(null))), [])

  const d = todayQ.data
  const status = !d?.check_in_at ? 'Not checked in' : d.check_out_at ? 'Day complete' : 'You are checked in'
  const month = monthQ.data ?? []
  const count = (s: string) => month.filter((x) => x.status === s).length
  const late = month.filter((x) => x.is_late).length
  const workedMin = month.reduce((s, x) => s + (x.worked_minutes || 0), 0)
  const upcoming = (holQ.data ?? []).filter((h) => h.holiday_date >= t && (!h.is_optional || h.opted_in)).slice(0, 5)
  const ann = [...(annQ.data ?? [])].sort((a, b) => Number(b.is_pinned) - Number(a.is_pinned))
  const ap = apprQ.data
  const people = (empQ.data ?? []).filter((p) => p.is_active && (p.status ?? 'active') !== 'inactive')
  const teamRows = teamQ.data
  const present = teamRows ? teamRows.filter((r) => r.status === 'present' || r.status === 'half_day').length : null
  const latest = [...(payQ.data ?? [])].sort((a, b) => b.period_year * 100 + b.period_month - (a.period_year * 100 + a.period_month))[0]
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

  return (
    <div className="ov-stack">
      <div className="card ov-hero">
        <h2>{greeting()}, <span>{user.full_name.split(/\s+/)[0]}</span></h2>
        <small>{new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</small>
      </div>

      <Section title="Today">
        {todayQ.loading && !d ? <Spinner /> : (
          <>
            <div className="between"><b>{status}</b>{d?.check_in_at && !d.check_out_at && <Badge tone="warn">No check-out</Badge>}</div>
            <div className="ov-three">
              <div><b>{d?.check_in_at ? fmtTime(d.check_in_at) : '—'}</b><small>Check in</small></div>
              <div><b>{d?.check_out_at ? fmtTime(d.check_out_at) : '—'}</b><small>Check out</small></div>
              <div><b>{d?.check_in_at ? hm(d.worked_minutes) : '—'}</b><small>Working hours</small></div>
            </div>
            {d?.is_late && <small className="red">Late by {d.late_minutes} min</small>}
          </>
        )}
      </Section>

      <Section title="My month">
        {monthQ.loading && !monthQ.data ? <Spinner /> : (
          <div className="grid2">
            <Stat label="Present" value={String(count('present'))} />
            <Stat label="Absent" value={String(count('absent'))} tone={count('absent') ? 'red' : ''} />
            <Stat label="Late" value={String(late)} tone={late ? 'red' : ''} />
            <Stat label="On leave" value={String(count('on_leave'))} />
            <Stat label="Half days" value={String(count('half_day'))} />
            <Stat label="Hours worked" value={hm(workedMin)} />
          </div>
        )}
      </Section>

      <Section title="Leave balances">
        {balQ.loading && !balQ.data ? <Spinner /> : !balQ.data?.length ? <Empty text="No leave balances" /> : (
          <div className="grid2">
            {balQ.data.map((b) => <div className="card" key={b.leave_type_id}><small className="muted">{b.leave_type_name ?? 'Leave'}</small><p className="big">{dayLabel(b.available_milli_days)}</p>{b.pending_milli_days > 0 && <small className="muted">{dayLabel(b.pending_milli_days)} pending</small>}</div>)}
          </div>
        )}
      </Section>

      {ap && ap.total > 0 && (
        <Section title="Waiting for your approval" right={<Badge tone="warn">{ap.total}</Badge>}>
          <div className="ov-chips">
            {([['leave', 'Leave'], ['timesheet', 'Timesheets'], ['regularization', 'Regularization'], ['expense', 'Expenses'], ['loan', 'Loans'], ['performance', 'Performance']] as const)
              .filter(([k]) => ap[k] > 0).map(([k, l]) => <span key={k} className="ov-chip">{l} <b>{ap[k]}</b></span>)}
          </div>
        </Section>
      )}

      <Section title="Upcoming holidays">
        {holQ.loading && !holQ.data ? <Spinner /> : upcoming.length === 0 ? <Empty text="No upcoming holidays" /> : upcoming.map((h) => (
          <div className="between ov-row" key={h.id}><span><b>{h.name}</b>{h.is_optional && <small className="muted"> · optional</small>}</span><small className="muted">{fmtDate(h.holiday_date)}</small></div>
        ))}
      </Section>

      {admin && (bdayQ.data?.length ?? 0) > 0 && (
        <Section title="Upcoming birthdays">
          {bdayQ.data!.map((b) => <div className="between ov-row" key={b.user_id + b.on}><b>{b.full_name}</b><small className="muted">{b.on === t ? 'Today' : fmtDate(b.on)}</small></div>)}
        </Section>
      )}

      <Section title="Announcements">
        {annQ.loading && !annQ.data ? <Spinner /> : ann.length === 0 ? <Empty text="No announcements" /> : (
          <div className="ov-stack">{ann.map((a) => <Announcement key={a.id} a={a} onChanged={() => void annQ.reload()} />)}</div>
        )}
      </Section>

      {team && (
        <Section title="Company today">
          <div className="grid2">
            {admin && <Stat label="Total headcount" value={empQ.data ? String(people.length) : '—'} />}
            <Stat label="Present today" value={present === null ? '—' : String(present)} />
            {admin && <Stat label="Latest payroll run" value={latest ? `${MON[latest.period_month - 1]} ${latest.period_year}` : '—'} />}
            {admin && latest && <Stat label="Payroll status" value={latest.status} />}
          </div>
          {present !== null && admin && empQ.data && <small className="muted">{present} / {people.length} in</small>}
        </Section>
      )}
    </div>
  )
}

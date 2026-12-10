import type { ReactNode } from 'react'
import { api, type User } from '../api'
import { Badge, Bar, IconBtn, Section } from '../kit'
import { useNav } from '../nav'
import { Spinner, fmtDate, money, today as todayStr, useLoad } from '../ui'
import Attendance from './Attendance'
import { isAdmin, isTeam } from './attendance/common'
import './hrdashboard/hd.css'

interface Emp { id: string; full_name: string; email: string; is_active: boolean; status?: string | null; joined_on?: string | null; employee_code?: string | null; designation_name?: string | null; department_name?: string | null }
interface Dept { id: string; name: string; is_active: boolean; member_count: number }
interface DayRow { user_id?: string; date: string; status: string; is_late: boolean; user_name: string | null }
interface Counts { leave: number; timesheet: number; regularization: number; expense: number; loan: number; total: number }
interface LeaveOverview { headcount: number; on_leave: { user_id: string; user_name: string; leave_type_name: string; start_date: string; end_date: string; is_half_day: boolean }[] }
interface PayRun { id: string; period_year: number; period_month: number; status: string; pay_date: string | null; total_net: number; employee_count: number }
interface Ticket { id: string; status: string; priority: string }
interface Probation { user_id: string; full_name: string | null; probation_end_on: string | null }
interface Doc { id: string; user_id: string; user_name: string | null; title: string | null; doc_type: string; expires_on: string | null; days_to_expiry: number | null }
interface Bday { user_id: string; full_name: string | null; on: string }

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** Resolve to null on any failure so one denied card never takes the page down. */
const soft = <T,>(run: () => Promise<T>) => () => run().catch(() => null)
const plusDays = (iso: string, n: number) => { const d = new Date(`${iso}T00:00:00`); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
const NA = ({ what }: { what?: string }) => <p className="hd-na">Not available{what ? ` — ${what}` : '.'}</p>

export default function HrDashboard({ user }: { user: User }) {
  const { push } = useNav()
  const admin = isAdmin(user), team = isTeam(user)
  const today = todayStr()
  const now = new Date()

  const employees = useLoad(soft(() => api.get<Emp[]>('/admin/employees')), [])
  const departments = useLoad(soft(() => api.get<Dept[]>('/org/departments')), [])
  const attendance = useLoad(soft(() => (team ? api.get<DayRow[]>(`/attendance/team?start=${today}&end=${today}`) : Promise.resolve(null))), [])
  const approvals = useLoad(soft(() => api.get<Counts>('/approvals/counts')), [])
  const leave = useLoad(soft(() => (team ? api.get<LeaveOverview>(`/leave/overview?year=${now.getFullYear()}&month=${now.getMonth() + 1}&window_start=${today}&window_end=${plusDays(today, 7)}`) : Promise.resolve(null))), [])
  const hrs = useLoad(soft(() => api.get<{ probation_warn_days: number; document_warn_days: number; birthday_lookahead_days: number }>('/hr/settings')), [])
  const probWin = hrs.data?.probation_warn_days ?? 30, docWin = hrs.data?.document_warn_days ?? 60, bdayWin = hrs.data?.birthday_lookahead_days ?? 30
  const settled = !hrs.loading
  const probation = useLoad(soft(() => (admin && settled ? api.get<Probation[]>(`/people/reports/probation-due?within_days=${probWin}`) : Promise.resolve(null))), [settled, probWin])
  const documents = useLoad(soft(() => (admin && settled ? api.get<Doc[]>(`/people/reports/documents-expiring?within_days=${docWin}`) : Promise.resolve(null))), [settled, docWin])
  const birthdays = useLoad(soft(() => (admin && settled && bdayWin > 0 ? api.get<Bday[]>(`/people/reports/birthdays?within_days=${bdayWin}`) : Promise.resolve(null))), [settled, bdayWin])
  const payruns = useLoad(soft(() => (admin ? api.get<PayRun[]>('/payruns') : Promise.resolve(null))), [])
  const tickets = useLoad(soft(() => (team ? api.get<Ticket[]>('/helpdesk/staff/tickets?open_only=true') : Promise.resolve(null))), [])

  const reloadAll = () => [employees, departments, attendance, approvals, leave, hrs, probation, documents, birthdays, payruns, tickets].forEach((q) => void q.reload())
  if (employees.loading && !employees.data) return <><Bar title="HR Dashboard" /><Spinner /></>

  const people = employees.data ?? []
  const active = people.filter((p) => p.is_active && (p.status ?? 'active') !== 'inactive')
  const headcount = active.length
  const monthKey = today.slice(0, 7)
  const joinedThisMonth = people.filter((p) => p.joined_on?.startsWith(monthKey))
  const preJoining = people.filter((p) => p.status === 'pending_setup').length

  const rows = attendance.data ?? null
  const present = rows ? rows.filter((r) => r.status === 'present' || r.status === 'half_day') : []
  const late = present.filter((r) => r.is_late).length
  const onLeaveRows = rows ? rows.filter((r) => r.status === 'on_leave').length : 0
  const absent = rows ? rows.filter((r) => r.status === 'absent').length : 0
  const marked = present.length + onLeaveRows + absent
  const notMarked = Math.max(0, headcount - marked)
  const away = leave.data?.on_leave ?? []
  const awayToday = away.filter((a) => a.start_date <= today && a.end_date >= today)
  const latestRun = [...(payruns.data ?? [])].sort((a, b) => b.period_year * 100 + b.period_month - (a.period_year * 100 + a.period_month))[0]
  const openTickets = tickets.data ?? null
  const high = (openTickets ?? []).filter((t) => t.priority === 'urgent' || t.priority === 'high').length

  const kpis: { label: string; value: ReactNode; hint: string; tone: string; go?: () => void }[] = [
    { label: 'Headcount', value: headcount, hint: preJoining ? `${preJoining} pre-joining` : 'Active employees', tone: '' },
    { label: 'New joiners', value: joinedThisMonth.length, hint: `Joined in ${MONTHS[now.getMonth()]}`, tone: 'good' },
    { label: 'Present today', value: rows ? present.length : '—', hint: rows ? `${late} late · ${headcount ? Math.round((present.length / headcount) * 100) : 0}% in` : 'Not available', tone: 'good', go: team ? () => push(<Attendance user={user} />) : undefined },
    { label: 'On leave today', value: leave.data ? awayToday.length : rows ? onLeaveRows : '—', hint: `${away.length} away in the next 7 days`, tone: 'warn' },
    { label: 'Pending approvals', value: approvals.data?.total ?? '—', hint: 'Waiting on a decision', tone: (approvals.data?.total ?? 0) > 0 ? 'bad' : '' },
  ]
  const slices = [
    { key: 'present', label: 'Present', value: present.length - late, color: 'var(--green)' },
    { key: 'late', label: 'Late', value: late, color: '#d97706' },
    { key: 'leave', label: 'On leave', value: onLeaveRows, color: '#2563eb' },
    { key: 'absent', label: 'Absent', value: absent, color: 'var(--red)' },
    { key: 'none', label: 'Not marked', value: notMarked, color: '#94a3b8' },
  ]
  const depts = [...(departments.data ?? [])].filter((d) => d.is_active).sort((a, b) => b.member_count - a.member_count)
  const deptMax = Math.max(1, ...depts.map((d) => d.member_count))
  const approvalRows = [
    ['Leave applications', approvals.data?.leave], ['Attendance corrections', approvals.data?.regularization], ['Timesheets', approvals.data?.timesheet],
    ['Expense claims', approvals.data?.expense], ['Loans & advances', approvals.data?.loan],
  ] as const
  const recent = [...people].filter((p) => p.joined_on).sort((a, b) => (b.joined_on ?? '').localeCompare(a.joined_on ?? '')).slice(0, 6)
  const nothingDue = !(probation.data ?? []).length && !(documents.data ?? []).length && !(birthdays.data ?? []).length

  return (
    <>
      <Bar title="HR Dashboard" sub={now.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })} right={<IconBtn icon="refresh" label="Refresh" onClick={reloadAll} />} />
      <div className="hd-pad">
        <div className="hd-kpis">
          {kpis.map((k) => (
            <button key={k.label} className={`hd-kpi ${k.tone}`} onClick={k.go} disabled={!k.go} style={k.go ? undefined : { cursor: 'default' }}>
              <small>{k.label}</small><b>{k.value}</b><small>{k.hint}</small>
            </button>
          ))}
        </div>

        <Section title="Today’s attendance" right={rows ? <small className="muted">{marked} of {headcount} accounted for</small> : undefined}>
          {!rows ? <NA what="Attendance is visible to managers and administrators." /> : (
            <div className="hd-att">
              <Donut slices={slices} centre={present.length} caption="present" />
              <ul className="hd-leg">{slices.map((s) => (
                <li key={s.key}><span className="hd-sw" style={{ background: s.color }} /><span>{s.label}</span><b>{s.value}</b><small className="muted">{headcount ? Math.round((s.value / headcount) * 100) : 0}%</small></li>
              ))}</ul>
            </div>
          )}
        </Section>

        <Section title="Headcount by department" right={depts.length ? <small className="muted">{depts.length} departments</small> : undefined}>
          {!departments.data ? <NA /> : depts.length === 0 ? <p className="hd-na">No departments yet.</p> : depts.map((d) => (
            <div className="hd-bar" key={d.id}><span className="nm" title={d.name}>{d.name}</span><span className="tr"><i style={{ width: `${(d.member_count / deptMax) * 100}%` }} /></span><b>{d.member_count}</b></div>
          ))}
        </Section>

        <Section title="Pending approvals">
          {!approvals.data ? <NA /> : approvalRows.map(([label, v]) => (
            <div className="hd-item" key={label}><span className="m">{label}</span><span className={`hd-cnt ${v ? 'hot' : ''}`}>{v ?? 0}</span></div>
          ))}
        </Section>

        <Section title="Who’s away" right={<small className="muted">Today and next 7 days</small>}>
          {!leave.data ? <NA what="Leave is visible to managers and administrators." /> : away.length === 0 ? <p className="hd-na">Nobody is on approved leave this week.</p> : away.slice(0, 8).map((a) => {
            const nowOn = a.start_date <= today && a.end_date >= today
            return (
              <div className="hd-item" key={`${a.user_id}-${a.start_date}`}>
                <span className="m"><b>{a.user_name}</b><small>{a.leave_type_name} · {fmtDate(a.start_date)}{a.end_date !== a.start_date ? ` – ${fmtDate(a.end_date)}` : ''}{a.is_half_day ? ' (half day)' : ''}</small></span>
                <Badge tone={nowOn ? 'warn' : 'mute'}>{nowOn ? 'Today' : 'Upcoming'}</Badge>
              </div>
            )
          })}
        </Section>

        <Section title="Reminders" right={<small className="muted">Probation {probWin}d · documents {docWin}d{bdayWin > 0 ? ` · birthdays ${bdayWin}d` : ''}</small>}>
          {!probation.data && !documents.data ? <NA what="Reminders are for administrators." /> : (
            <>
              {(probation.data ?? []).slice(0, 5).map((p) => (
                <div className="hd-item" key={`p-${p.user_id}`}><span className="m"><b>{p.full_name ?? 'Employee'}</b><small>Probation ends {p.probation_end_on ? fmtDate(p.probation_end_on) : 'soon'}</small></span><Badge tone="warn">Confirm</Badge></div>
              ))}
              {(documents.data ?? []).slice(0, 5).map((d) => {
                const exp = d.days_to_expiry !== null && d.days_to_expiry < 0
                return <div className="hd-item" key={`d-${d.id}`}><span className="m"><b>{d.user_name ?? 'Employee'}</b><small>{d.title ?? d.doc_type} · expires {d.expires_on ? fmtDate(d.expires_on) : '—'}</small></span><Badge tone={exp ? 'bad' : 'mute'}>{d.days_to_expiry === null ? '—' : exp ? 'Expired' : `${d.days_to_expiry}d`}</Badge></div>
              })}
              {(birthdays.data ?? []).slice(0, 5).map((b) => (
                <div className="hd-item" key={`b-${b.user_id}`}><span className="m"><b>{b.full_name ?? 'Employee'}</b><small>Birthday {b.on === today ? 'today' : fmtDate(b.on)}</small></span><Badge tone="good">Wish</Badge></div>
              ))}
              {nothingDue && <p className="hd-na">Nothing due — no probations ending, documents expiring or birthdays soon.</p>}
            </>
          )}
        </Section>

        <Section title="Recent joiners">
          {!employees.data ? <NA /> : recent.length === 0 ? <p className="hd-na">No joining dates recorded yet.</p> : recent.map((p) => (
            <div className="hd-item" key={p.id}>
              <span className="m"><b>{p.full_name}</b><small>{p.employee_code ?? p.email}{p.designation_name ? ` · ${p.designation_name}` : ''}{p.department_name ? ` · ${p.department_name}` : ''}</small></span>
              <span style={{ textAlign: 'right', fontSize: 12.5 }}>{p.joined_on ? fmtDate(p.joined_on) : '—'}{p.joined_on?.startsWith(monthKey) && <><br /><Badge tone="good">New</Badge></>}</span>
            </div>
          ))}
        </Section>

        <Section title="Payroll">
          {!payruns.data ? <NA what="Payroll is for administrators with salary access." /> : !latestRun ? <p className="hd-na">No pay run yet.</p> : (
            <div className="hd-pay">
              <small className="muted">{MONTHS[latestRun.period_month - 1]} {latestRun.period_year}</small>
              <b>{money(latestRun.total_net)}</b>
              <small className="muted">Net pay · {latestRun.employee_count} employees{latestRun.pay_date ? ` · pay date ${fmtDate(latestRun.pay_date)}` : ''}</small>
              <span><Badge tone={latestRun.status === 'paid' || latestRun.status === 'finalized' ? 'good' : 'warn'}>{latestRun.status}</Badge></span>
            </div>
          )}
        </Section>

        <Section title="Helpdesk">
          {!openTickets ? <NA what="The queue is for helpdesk staff." /> : (
            <div className="hd-pay"><b>{openTickets.length}</b><small className="muted">open tickets{high > 0 ? ` · ${high} high priority` : ''}</small></div>
          )}
        </Section>
      </div>
    </>
  )
}

function Donut({ slices, centre, caption }: { slices: { key: string; value: number; color: string }[]; centre: number; caption: string }) {
  const total = slices.reduce((a, s) => a + s.value, 0)
  const R = 38, C = 2 * Math.PI * R
  let off = 0
  return (
    <svg width="132" height="132" viewBox="0 0 100 100" role="img" aria-label="Attendance split">
      <circle cx="50" cy="50" r={R} fill="none" stroke="var(--surface2)" strokeWidth="14" />
      {total > 0 && slices.filter((s) => s.value > 0).map((s) => {
        const len = (s.value / total) * C
        const el = <circle key={s.key} cx="50" cy="50" r={R} fill="none" stroke={s.color} strokeWidth="14" strokeDasharray={`${len} ${C - len}`} strokeDashoffset={-off} transform="rotate(-90 50 50)" />
        off += len
        return el
      })}
      <text x="50" y="50" textAnchor="middle" fontSize="18" fontWeight="700" fill="currentColor">{centre}</text>
      <text x="50" y="63" textAnchor="middle" fontSize="8" fill="var(--muted)">{caption}</text>
    </svg>
  )
}

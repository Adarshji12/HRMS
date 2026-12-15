/* HR Dashboard — the whole of HR on one screen.
 *
 * There is no single HR summary endpoint, so this page reads the ones each
 * module already serves — employees, departments, today's attendance, the
 * approvals counts, leave, probation, documents, payroll,
 * helpdesk — and lays them out as one overview.
 *
 * Every read is soft: a call the viewer has no right to, or one that fails,
 * empties only its own card ("Not available") instead of taking the page
 * down. Admin-only reads are not even attempted for somebody who is not one,
 * so a manager does not fill the network tab with refusals.
 */

import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import '../../../styles/hrdash.css'
import { api } from '../../../lib/api'
import { useQuery } from '../../../lib/useQuery'
import { canAdminister, canViewTeam, useAuth } from '../../../lib/auth'
import { money, shortDate, todayISO } from '../../../lib/format'
import type { ApprovalCounts, EmployeeDocument, User } from '../../../lib/types'
import { Avatar, Loading } from '../../../components/ui'
import { Donut, type Slice } from '../../../components/charts'
import {
  IconAlert, IconCheck, IconChevronRight, IconClock, IconLifebuoy,
  IconChart, IconPlus, IconReturn, IconUsers,
} from '../../../components/Icons'

/* ------------------------------------------------------------- shapes --- */

interface DayRow {
  user_id?: string
  date: string
  status: string
  is_late: boolean
  user_name: string | null
}

interface LeaveOverview {
  headcount: number
  on_leave: Array<{
    user_id: string; user_name: string; leave_type_name: string
    start_date: string; end_date: string; is_half_day: boolean
  }>
}

interface PayRun {
  id: string; period_year: number; period_month: number; status: string
  pay_date: string | null; total_net: number; employee_count: number
}

interface Ticket { id: string; status: string; priority: string }

interface Moments {
  birthdays: Array<{ user_id: string; full_name: string | null; employee_code: string | null; on: string }>
  anniversaries: Array<{ user_id: string; full_name: string | null; employee_code: string | null; joined_on: string; on: string; years: number }>
  joiners: Array<{ user_id: string; full_name: string | null; employee_code: string | null; joined_on: string }>
  confirmations: Array<{ user_id: string; full_name: string | null; employee_code: string | null; probation_end_on: string; confirmation_status: string }> | null
  exits: ExitRow[] | null
}

interface ExitRow {
  id: string; user_id: string; user_name: string | null; employee_code: string | null
  designation_name: string | null; reason: string; status: string
  notice_date: string; last_working_day: string | null; completed_at: string | null
}

/* ------------------------------------------------------------ helpers --- */

/** Resolve to null on any failure — see the note at the top. */
const soft = <T,>(run: () => Promise<T>) => () => run().catch(() => null)

const plusDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00`)
  d.setDate(d.getDate() + n)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/* ============================================================= the page === */

export default function HrDashboard() {
  const { user } = useAuth()
  const admin = canAdminister(user)
  const team = canViewTeam(user)
  const today = todayISO()
  const now = new Date()

  const employees = useQuery('hrd-employees', soft(() => api.get<User[]>('/admin/employees')))
  const attendance = useQuery(`hrd-att-${today}`, soft(() =>
    team ? api.get<DayRow[]>(`/attendance/team?start=${today}&end=${today}`) : Promise.resolve(null)))
  const approvals = useQuery('hrd-approvals', soft(() => api.get<ApprovalCounts>('/approvals/counts')))
  const leave = useQuery(`hrd-leave-${today}`, soft(() =>
    team
      ? api.get<LeaveOverview>(
        `/leave/overview?year=${now.getFullYear()}&month=${now.getMonth() + 1}&window_start=${today}&window_end=${plusDays(today, 7)}`)
      : Promise.resolve(null)))
  const hrs = useQuery('hrd-settings', soft(() =>
    api.get<{ document_warn_days: number }>('/hr/settings')))
  const docWin = hrs.data?.document_warn_days ?? 60
  const documents = useQuery(`hrd-documents-${hrs.loading ? "wait" : docWin}`, soft(() =>
    admin && !hrs.loading
      ? api.get<EmployeeDocument[]>(`/people/reports/documents-expiring?within_days=${docWin}`)
      : Promise.resolve(null)))
  /* The people cards and exits: open to everyone with HRMS; the server scopes
     confirmations and exits to what the caller may see (null for self-only). */
  const moments = useQuery('hrd-moments', soft(() => api.get<Moments>('/people/reports/moments')))
  const exitsData = moments.data?.exits ?? null
  const hrView = !!moments.data && moments.data.exits !== null
  const payruns = useQuery('hrd-payruns', soft(() =>
    admin ? api.get<PayRun[]>('/payruns') : Promise.resolve(null)))
  const tickets = useQuery('hrd-tickets', soft(() =>
    team ? api.get<Ticket[]>('/helpdesk/staff/tickets?open_only=true') : Promise.resolve(null)))

  if (employees.loading && !employees.data) return <Loading label="Building the HR overview…" />

  /* ---- derived figures ---- */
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

  const latestRun = [...(payruns.data ?? [])]
    .sort((a, b) => b.period_year * 100 + b.period_month - (a.period_year * 100 + a.period_month))[0]
  const openTickets = tickets.data ?? null

  const kpis: Array<{ label: string; value: ReactNode; hint: string; tone: string; to?: string; icon: ReactNode }> = [
    { label: 'Headcount', value: headcount, hint: preJoining ? `${preJoining} pre-joining` : 'Active employees', tone: 'brand', to: '/employees', icon: <IconUsers size={16} /> },
    { label: 'New joiners', value: joinedThisMonth.length, hint: `Joined in ${MONTHS[now.getMonth()]}`, tone: 'good', to: '/employees?joined=month', icon: <IconPlus size={16} /> },
    { label: 'Present today', value: rows ? present.length : '—', hint: rows ? `${late} late · ${headcount ? Math.round((present.length / headcount) * 100) : 0}% in` : 'Not available', tone: 'good', to: team ? '/attendance/team?status=present' : undefined, icon: <IconCheck size={16} /> },
    { label: 'On leave today', value: leave.data ? awayToday.length : rows ? onLeaveRows : '—', hint: `${away.length} away in the next 7 days`, tone: 'warn', to: team ? '/attendance/team?status=on_leave' : undefined, icon: <IconReturn size={16} /> },
    { label: 'Pending approvals', value: approvals.data?.total ?? '—', hint: 'Waiting on a decision', tone: (approvals.data?.total ?? 0) > 0 ? 'bad' : 'idle', to: '/approvals', icon: <IconClock size={16} /> },
  ]

  const slices: Slice[] = [
    { key: 'present', label: 'Present', value: present.length - late, color: 'var(--status-good)' },
    { key: 'late', label: 'Late', value: late, color: 'var(--status-warn)' },
    { key: 'leave', label: 'On leave', value: onLeaveRows, color: 'var(--series-2, var(--brand))' },
    { key: 'absent', label: 'Absent', value: absent, color: 'var(--status-critical)' },
    { key: 'none', label: 'Not marked', value: notMarked, color: 'var(--neutral-mark, var(--border-strong))' },
  ]


  const approvalRows = [
    { key: 'leave', label: 'Leave applications', value: approvals.data?.leave ?? 0 },
    { key: 'regularization', label: 'Attendance corrections', value: approvals.data?.regularization ?? 0 },
    { key: 'timesheet', label: 'Timesheets', value: approvals.data?.timesheet ?? 0 },
    { key: 'expense', label: 'Expense claims', value: approvals.data?.expense ?? 0 },
    { key: 'loan', label: 'Loans & advances', value: approvals.data?.loan ?? 0 },
  ]


  /* A self-only view has no company figures to show, and a card that can only say
     "—" is noise: both are left out. */
  const shownKpis = (hrView || team)
    ? kpis.filter((k) => k.value !== '—' && (hrView || (k.label !== 'Headcount' && k.label !== 'New joiners')))
    : []

  const dateLine = now.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })

  return (
    <div className="hrd hrd-compact">
      {/* ------------------------------------------------------------ hero */}
      <header className="hrd-hero">
        <div className="hrd-hero-text">
          <span className="hrd-eyebrow">HRMS · {dateLine}</span>
          <h1 className="hrd-title">HR Dashboard</h1>
        </div>
        <div className="hrd-hero-actions">
          <Link className="btn" to="/approvals">
            Approvals
            {(approvals.data?.total ?? 0) > 0 && <span className="hrd-pill-count">{approvals.data!.total}</span>}
          </Link>
          {admin && (
            <Link className="btn btn-primary" to="/employees/new">
              <IconPlus size={15} /> Add employee
            </Link>
          )}
        </div>
      </header>

      {/* ------------------------------------------------------------- kpis */}
      {shownKpis.length > 0 && (
      <div className="hrd-kpis" role="group" aria-label="HR summary">
        {shownKpis.map((k) => {
          const body = (
            <>
              <span className="hrd-kpi-top">
                <span className="hrd-kpi-label">{k.label}</span>
                <span className="hrd-kpi-icon" aria-hidden>{k.icon}</span>
              </span>
              <span className="hrd-kpi-value">{k.value}</span>
              <span className="hrd-kpi-hint">{k.hint}</span>
            </>
          )
          return k.to
            ? <Link key={k.label} to={k.to} className={`hrd-kpi tone-${k.tone}`}>{body}</Link>
            : <div key={k.label} className={`hrd-kpi tone-${k.tone}`}>{body}</div>
        })}
      </div>
      )}

      {/* ------------------------------------- workforce + joining & exits */}
      {hrView && (
        <div className="hrd-row hrd-row-wf">
          <Workforce people={active} attendance={rows} headcount={headcount} />
          <JoinExit today={today} people={people} exits={exitsData} />
        </div>
      )}

      {/* ------------------------------------------- attendance + approvals */}
      <div className="hrd-row hrd-row-auto">
        {attendance.data !== null && (
        <Panel title="Today’s attendance" note={rows ? `${marked} of ${headcount} accounted for` : undefined}
               link={team ? { to: '/attendance/team', label: 'Team attendance' } : undefined}>
          {!rows ? <NA what="Attendance is visible to managers and administrators." /> : (
            <div className="hrd-att">
              <Donut slices={slices} total={present.length} caption="present" unit="people" size={176} />
              <ul className="hrd-legend">
                {slices.map((s) => (
                  <li key={s.key}>
                    <span className="hrd-swatch" style={{ background: s.color }} aria-hidden />
                    <span className="hrd-legend-name">{s.label}</span>
                    <span className="hrd-legend-value">{s.value}</span>
                    <span className="hrd-legend-pct">{headcount ? Math.round((s.value / headcount) * 100) : 0}%</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Panel>
        )}

        {approvals.data !== null && (team || (approvals.data?.total ?? 0) > 0) && (
        <Panel title="Pending approvals" link={{ to: '/approvals', label: 'Open inbox' }}>
          {!approvals.data ? <NA /> : (
            <ul className="hrd-list">
              {approvalRows.map((a) => (
                <li key={a.key}>
                  <Link to="/approvals" className="hrd-list-row">
                    <span className="hrd-list-main">{a.label}</span>
                    <span className={`hrd-count${a.value ? ' is-hot' : ''}`}>{a.value}</span>
                    <IconChevronRight size={14} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        )}

      </div>

      {/* --------------------------- away + documents + payroll/helpdesk */}
      <div className="hrd-row hrd-row-auto hrd-row-auto3">
        {leave.data !== null && (
        <Panel title="Who’s away" note="Today and the next 7 days" link={team ? { to: '/attendance/team', label: 'Team attendance' } : undefined}>
          {!leave.data ? <NA what="Leave is visible to managers and administrators." /> : away.length === 0 ? (
            <p className="hrd-empty">Nobody is on approved leave this week.</p>
          ) : (
            <ul className="hrd-people">
              {away.slice(0, 6).map((a) => {
                const now = a.start_date <= today && a.end_date >= today
                return (
                  <li key={`${a.user_id}-${a.start_date}`}>
                    <Avatar name={a.user_name} small />
                    <span className="hrd-person">
                      <span className="hrd-person-name">{a.user_name}</span>
                      <span className="hrd-person-meta">
                        {a.leave_type_name} · {shortDate(a.start_date)}
                        {a.end_date !== a.start_date && ` – ${shortDate(a.end_date)}`}
                        {a.is_half_day && ' (half day)'}
                      </span>
                    </span>
                    <span className={`hrd-tag${now ? ' is-now' : ''}`}>{now ? 'Today' : 'Upcoming'}</span>
                  </li>
                )
              })}
            </ul>
          )}
        </Panel>
        )}

        {documents.data !== null && (
        <Panel title="Documents expiring" note={`Within ${docWin} days`}
               link={admin ? { to: '/hrms/settings', label: 'Windows' } : undefined}>
          {!documents.data ? <NA what="Documents are for administrators." /> : documents.data.length === 0 ? (
            <p className="hrd-empty">No documents expiring soon.</p>
          ) : (
            <ul className="hrd-people">
              {documents.data.slice(0, 6).map((d) => (
                <li key={`d-${d.id}`}>
                  <span className={`hrd-dot-icon ${d.days_to_expiry !== null && d.days_to_expiry < 0 ? 'tone-bad' : 'tone-idle'}`} aria-hidden>
                    <IconAlert size={14} />
                  </span>
                  <span className="hrd-person">
                    <Link to={`/people/${d.user_id}`} className="hrd-person-name">{d.user_name ?? 'Employee'}</Link>
                    <span className="hrd-person-meta">{d.title ?? d.doc_type} · expires {d.expires_on ? shortDate(d.expires_on) : '—'}</span>
                  </span>
                  <span className={`hrd-tag${d.days_to_expiry !== null && d.days_to_expiry < 0 ? ' is-bad' : ''}`}>
                    {d.days_to_expiry === null ? '—' : d.days_to_expiry < 0 ? 'Expired' : `${d.days_to_expiry}d`}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        )}
        {(payruns.data !== null || tickets.data !== null) && (
        <div className="hrd-stack">
          {payruns.data !== null && (
          <Panel title="Payroll" link={admin ? { to: '/payroll', label: 'Pay runs' } : undefined}>
            {!payruns.data ? <NA what="Payroll is for administrators with salary access." /> : !latestRun ? (
              <p className="hrd-empty">No pay run yet.</p>
            ) : (
              <div className="hrd-pay">
                <span className="hrd-pay-period">{MONTHS[latestRun.period_month - 1]} {latestRun.period_year}</span>
                <span className="hrd-pay-net">{money(latestRun.total_net)}</span>
                <span className="hrd-pay-meta">
                  Net pay · {latestRun.employee_count} employees
                </span>
                <span className={`hrd-status is-${latestRun.status}`}>{latestRun.status}</span>
              </div>
            )}
          </Panel>
          )}
          {tickets.data !== null && (
          <Panel title="Helpdesk" link={team ? { to: '/helpdesk/queue', label: 'Queue' } : undefined}>
            {!openTickets ? <NA what="The queue is for helpdesk staff." /> : (
              <div className="hrd-help">
                <span className="hrd-dot-icon tone-brand" aria-hidden><IconLifebuoy size={16} /></span>
                <span className="hrd-person">
                  <span className="hrd-help-value">{openTickets.length}</span>
                  <span className="hrd-person-meta">
                    open tickets
                    {openTickets.filter((t) => t.priority === 'urgent' || t.priority === 'high').length > 0 &&
                      ` · ${openTickets.filter((t) => t.priority === 'urgent' || t.priority === 'high').length} high priority`}
                  </span>
                </span>
              </div>
            )}
          </Panel>
          )}
        </div>
        )}
      </div>

      {/* ------------------------------------------------- people updates */}
      {moments.data && <PeopleCards today={today} data={moments.data} canAdd={admin} />}
    </div>
  )
}

/* ------------------------------------------------------------- pieces --- */

function Panel({
  title, note, link, children,
}: {
  title: string
  note?: string
  link?: { to: string; label: string }
  children: ReactNode
}) {
  return (
    <section className="hrd-panel">
      <header className="hrd-panel-head">
        <div>
          <h2 className="hrd-panel-title">{title}</h2>
          {note && <span className="hrd-panel-note">{note}</span>}
        </div>
        {link && (
          <Link to={link.to} className="hrd-panel-link">
            {link.label} <IconChevronRight size={13} />
          </Link>
        )}
      </header>
      <div className="hrd-panel-body">{children}</div>
    </section>
  )
}

function NA({ what }: { what?: string }) {
  return <p className="hrd-empty hrd-na">Not available{what ? ` — ${what}` : '.'}</p>
}


/* ---------------------------------------------------- workforce breakdown --- */

type WfTab = 'department' | 'branch' | 'type' | 'status'

const EMPLOYMENT_LABELS: Record<string, string> = {
  full_time: 'Full-time', part_time: 'Part-time', contract: 'Contract', intern: 'Intern', consultant: 'Consultant',
}
const STATUS_LABELS: Record<string, string> = { active: 'Active', pending_setup: 'Pre-joining', inactive: 'Inactive' }

/**
 * Headcount split four ways, with today's present / leave / absent beside each
 * group. People are the active roster; the attendance columns are blank for
 * somebody who may not see the team's register.
 */
function Workforce({ people, attendance, headcount }: {
  people: User[]
  attendance: DayRow[] | null
  headcount: number
}) {
  const [tab, setTab] = useState<WfTab>('department')
  const byUser = new Map((attendance ?? []).filter((r) => r.user_id).map((r) => [r.user_id!, r.status]))

  const keyOf = (p: User): string => {
    if (tab === 'department') return p.department_name || 'No department'
    if (tab === 'branch') return p.work_location || 'No branch'
    if (tab === 'type') return p.employment_type ? EMPLOYMENT_LABELS[p.employment_type] ?? p.employment_type : 'Not set'
    return STATUS_LABELS[p.status ?? 'active'] ?? p.status ?? 'Active'
  }

  const groups = new Map<string, { people: number; present: number; leave: number; absent: number }>()
  for (const p of people) {
    const g = groups.get(keyOf(p)) ?? { people: 0, present: 0, leave: 0, absent: 0 }
    g.people += 1
    const st = byUser.get(p.id)
    if (st === 'present' || st === 'half_day') g.present += 1
    else if (st === 'on_leave') g.leave += 1
    else if (st === 'absent') g.absent += 1
    groups.set(keyOf(p), g)
  }
  const list = [...groups.entries()].sort((a, b) => b[1].people - a[1].people)
  const max = Math.max(1, ...list.map(([, g]) => g.people))
  const tabs: Array<[WfTab, string]> = [['department', 'Department'], ['branch', 'Branch'], ['type', 'Employment type'], ['status', 'Status']]
  const label = tabs.find(([k]) => k === tab)![1]
  const cell = (n: number) => (attendance ? <span className={n ? undefined : 'hrd-muted'}>{n}</span> : <span className="hrd-muted">—</span>)

  return (
    <section className="hrd-panel">
      <header className="hrd-panel-head">
        <div>
          <h2 className="hrd-panel-title"><IconUsers size={15} /> Workforce breakdown</h2>
          <span className="hrd-panel-note">{headcount} active employees</span>
        </div>
      </header>
      <div className="hrd-panel-body">
        <div className="hrd-seg" role="tablist" aria-label="Break down by">
          {tabs.map(([k, l]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k}
                    className={tab === k ? 'is-on' : undefined} onClick={() => setTab(k)}>
              {l}{tab === k && <small>{list.length}</small>}
            </button>
          ))}
        </div>
        {list.length === 0 ? <p className="hrd-empty">No active employees yet.</p> : (
          <div className="hrd-wf">
            <div className="hrd-wf-row hrd-wf-head">
              <span>{label}</span><span>People</span><span>Present</span><span>Leave</span><span>Absent</span>
            </div>
            <div className="hrd-wf-body">
              {list.map(([name, g]) => (
                <div className="hrd-wf-row" key={name}>
                  <span className="hrd-wf-name">
                    <span title={name}>{name}</span>
                    <span className="hrd-wf-track"><span style={{ width: `${(g.people / max) * 100}%` }} /></span>
                  </span>
                  <b>{g.people}</b>
                  {cell(g.present)}
                  {cell(g.leave)}
                  {cell(g.absent)}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </section>
  )
}

/* ------------------------------------------------- joining & exit summary --- */

/** The day an exit took effect: the agreed last day, else when it was closed. */
const exitDay = (x: ExitRow) => x.last_working_day ?? (x.status === 'completed' && x.completed_at ? x.completed_at.slice(0, 10) : null)

function JoinExit({ today, people, exits }: { today: string; people: User[]; exits: ExitRow[] | null }) {
  const monthKey = today.slice(0, 7)
  const y = Number(today.slice(0, 4))
  const m = Number(today.slice(5, 7)) - 1
  /* The last twelve months, oldest first, ending with this one. */
  const months = Array.from({ length: 12 }, (_, i) => {
    const d = new Date(y, m - 11 + i, 1)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
  })
  const first = `${months[0]}-01`

  const joined = new Map<string, number>()
  for (const p of people) {
    if (p.joined_on && p.joined_on >= first && p.joined_on <= today) {
      const k = p.joined_on.slice(0, 7)
      joined.set(k, (joined.get(k) ?? 0) + 1)
    }
  }
  const left = new Map<string, number>()
  for (const x of exits ?? []) {
    const d = x.status === 'cancelled' ? null : exitDay(x)
    if (d && d >= first && d <= today) left.set(d.slice(0, 7), (left.get(d.slice(0, 7)) ?? 0) + 1)
  }
  const sum = (map: Map<string, number>) => [...map.values()].reduce((a, b) => a + b, 0)
  const tiles = [
    { label: 'Joined this month', value: joined.get(monthKey) ?? 0, tone: 'brand' },
    { label: 'Exited this month', value: exits ? left.get(monthKey) ?? 0 : '—', tone: 'bad' },
    { label: 'Joined (12 mo)', value: sum(joined), tone: 'good' },
    { label: 'Left (12 mo)', value: exits ? sum(left) : '—', tone: 'warn' },
  ]

  /* Grouped columns: joined and left side by side for each month. */
  const W = 560, H = 170, padL = 26, padB = 22, padT = 10
  const plotH = H - padT - padB
  const peak = Math.max(1, ...months.map((k) => Math.max(joined.get(k) ?? 0, left.get(k) ?? 0)))
  const slot = (W - padL) / months.length
  const bar = Math.min(14, slot / 3)
  const yOf = (v: number) => padT + plotH - (v / peak) * plotH
  const ticks = peak <= 4 ? Array.from({ length: peak + 1 }, (_, i) => i) : [0, Math.round(peak / 2), peak]

  return (
    <section className="hrd-panel">
      <header className="hrd-panel-head">
        <div>
          <h2 className="hrd-panel-title"><IconChart size={15} /> Joining &amp; exit summary</h2>
          <span className="hrd-panel-note">Last 12 months</span>
        </div>
      </header>
      <div className="hrd-panel-body">
        <div className="hrd-je-tiles">
          {tiles.map((t) => (
            <div key={t.label} className={`hrd-je-tile tone-${t.tone}`}>
              <b>{t.value}</b>
              <span>{t.label}</span>
            </div>
          ))}
        </div>
        <svg className="hrd-je-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Joined and left by month">
          {ticks.map((v) => (
            <g key={v}>
              <line x1={padL} x2={W} y1={yOf(v)} y2={yOf(v)} className="hrd-je-grid" />
              <text x={padL - 6} y={yOf(v) + 3} textAnchor="end" className="hrd-je-axis">{v}</text>
            </g>
          ))}
          {months.map((k, i) => {
            const j = joined.get(k) ?? 0
            const l = left.get(k) ?? 0
            const cx = padL + slot * i + slot / 2
            const label = `${MONTHS[Number(k.slice(5)) - 1]} ${k.slice(0, 4)}`
            return (
              <g key={k}>
                <title>{`${label}: ${j} joined, ${l} left`}</title>
                {j > 0 && <rect x={cx - bar - 1} y={yOf(j)} width={bar} height={padT + plotH - yOf(j)} rx="2" className="hrd-je-join" />}
                {l > 0 && <rect x={cx + 1} y={yOf(l)} width={bar} height={padT + plotH - yOf(l)} rx="2" className="hrd-je-left" />}
                <text x={cx} y={H - 6} textAnchor="middle" className="hrd-je-axis">{MONTHS[Number(k.slice(5)) - 1]}</text>
              </g>
            )
          })}
        </svg>
        <div className="hrd-je-legend">
          <span><i className="hrd-je-join" /> Joined</span>
          <span><i className="hrd-je-left" /> Left</span>
        </div>
      </div>
    </section>
  )
}

/* ---------------------------------------------------------- people cards --- */

interface PersonRow {
  id: string
  userId: string
  name: string
  code: string | null
  /** The muted text on the right: "7 days ago", "10 Dec 2026", "in 7 days" … */
  when: string
  bad?: boolean
}

const dayDiff = (fromIso: string, toIso: string) =>
  Math.round((new Date(`${toIso}T00:00:00`).getTime() - new Date(`${fromIso}T00:00:00`).getTime()) / 86_400_000)

const longDate = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })

const ago = (n: number) => (n <= 0 ? 'Today' : n === 1 ? 'Yesterday' : `${n} days ago`)
const ahead = (n: number) => (n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : `in ${n} days`)

/** How many rows a card shows before "+N more". */
const PREVIEW = 3

/**
 * The people lists HR checks every morning, one card each: joiners of the last
 * month, birthdays and joining anniversaries in the coming week, confirmations
 * due in the next month, and resignations of the last month.
 */
function PeopleCards({ today, data, canAdd }: { today: string; data: Moments; canAdd: boolean }) {
  const monthAgo = (() => {
    const d = new Date(`${today}T00:00:00`); d.setDate(d.getDate() - 30)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  })()

  const joiners: PersonRow[] = data.joiners.map((p) => ({
    id: `j-${p.user_id}`, userId: p.user_id, name: p.full_name ?? 'Employee', code: p.employee_code,
    when: ago(dayDiff(p.joined_on, today)),
  }))

  const bdays: PersonRow[] = data.birthdays.map((b) => ({
    id: `b-${b.user_id}`, userId: b.user_id, name: b.full_name ?? 'Employee', code: b.employee_code,
    when: b.on === today ? 'Today' : longDate(b.on),
  }))

  const confirms: PersonRow[] | null = data.confirmations && data.confirmations.map((c) => {
    const n = dayDiff(today, c.probation_end_on)
    return { id: `c-${c.user_id}`, userId: c.user_id, name: c.full_name ?? 'Employee', code: c.employee_code,
             when: n < 0 ? `overdue ${-n} day${n === -1 ? '' : 's'}` : ahead(n), bad: n < 0 }
  })

  const resigned: PersonRow[] | null = data.exits && data.exits
    .filter((x) => x.reason === 'resignation' && x.notice_date >= monthAgo && x.notice_date <= today)
    .sort((a, b) => b.notice_date.localeCompare(a.notice_date))
    .map((x) => ({ id: `r-${x.id}`, userId: x.user_id, name: x.user_name ?? 'Employee',
                   code: x.employee_code, when: ago(dayDiff(x.notice_date, today)) }))

  const anniversaries: PersonRow[] = data.anniversaries.map((a) => ({
    id: `a-${a.user_id}`, userId: a.user_id, name: a.full_name ?? 'Employee', code: a.employee_code,
    when: `${longDate(a.joined_on)} - ${a.years} year${a.years === 1 ? '' : 's'}`,
  }))

  const cards: Array<{ key: string; title: string; rows: PersonRow[] | null; empty: string; add?: string }> = [
    { key: 'j', title: 'New Joiners for Last 1 Month', rows: joiners, empty: 'No one joined in the last month', add: canAdd ? '/employees/new' : undefined },
    { key: 'b', title: 'Upcoming Birthdays for a week', rows: bdays, empty: 'No birthdays this week' },
    { key: 'c', title: 'Confirmation due for next 1 Month', rows: confirms, empty: 'No confirmations due' },
    { key: 'r', title: 'Resigned Employees for Last 1 Month', rows: resigned, empty: 'No resignations in the last month', add: canAdd ? '/offboarding' : undefined },
    { key: 'a', title: 'Joining Anniversary for a week', rows: anniversaries, empty: 'No anniversaries this week' },
  ]

  return (
    <div className="hrd-pc-grid">
      {/* A card whose list the caller may not see (null) is left out, not shown empty. */}
      {cards.filter((c) => c.rows !== null).map(({ key, ...c }) => <PeopleCard key={key} {...c} linked={canAdd} />)}
    </div>
  )
}

/** `linked`: rows open the HR record — only for those who may read other people's records. */
function PeopleCard({ title, rows, empty, add, linked }: { title: string; rows: PersonRow[] | null; empty: string; add?: string; linked: boolean }) {
  const [open, setOpen] = useState(false)
  const shown = rows ? (open ? rows : rows.slice(0, PREVIEW)) : []
  const more = rows ? rows.length - PREVIEW : 0
  return (
    <section className="hrd-panel hrd-pc">
      <header className="hrd-pc-head">
        <h3>{title}</h3>
        {add && <Link to={add} className="hrd-pc-add">Add</Link>}
      </header>
      {!rows ? <p className="hrd-pc-empty">Not available</p> : rows.length === 0 ? (
        <p className="hrd-pc-empty">{empty}</p>
      ) : (
        <>
          <ul className={`hrd-pc-list${open ? ' is-open' : ''}`}>
            {shown.map((r) => (
              <li key={r.id}>
                {linked ? (
                  <Link to={`/people/${r.userId}`} className="hrd-pc-row">
                  <Avatar name={r.name} small />
                  <span className="hrd-pc-who">
                    <span className="hrd-pc-name" title={r.name}>{r.name}</span>
                    {r.code && <span className="hrd-pc-code">({r.code})</span>}
                  </span>
                  <span className={`hrd-pc-when${r.bad ? ' is-bad' : ''}`}>{r.when}</span>
                  </Link>
                ) : (
                  <div className="hrd-pc-row">
                  <Avatar name={r.name} small />
                  <span className="hrd-pc-who">
                    <span className="hrd-pc-name" title={r.name}>{r.name}</span>
                    {r.code && <span className="hrd-pc-code">({r.code})</span>}
                  </span>
                  <span className={`hrd-pc-when${r.bad ? ' is-bad' : ''}`}>{r.when}</span>
                  </div>
                )}
              </li>
            ))}
          </ul>
          {more > 0 && (
            <button type="button" className="hrd-pc-more" onClick={() => setOpen((v) => !v)}>
              {open ? 'Show less' : `+${more} more`}
            </button>
          )}
        </>
      )}
    </section>
  )
}

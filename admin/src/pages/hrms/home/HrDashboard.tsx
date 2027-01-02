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

import { useState, type CSSProperties, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import '../../../styles/hrdash.css'
import { api } from '../../../lib/api'
import { useQuery } from '../../../lib/useQuery'
import { canAdminister, canViewTeam, useAuth } from '../../../lib/auth'
import { money, shortDate, todayISO } from '../../../lib/format'
import type { ApprovalCounts, EmployeeDocument, User } from '../../../lib/types'
import { Avatar, Loading } from '../../../components/ui'
import { Donut, type Slice } from '../../../components/charts'
import { useTooltip } from '../../../components/Tooltip'
import {
  IconAlert, IconCheck, IconChevronRight, IconClock, IconLifebuoy,
  IconChart, IconPlus, IconReturn, IconUsers, IconCalendar, IconSheet, IconCard, IconBriefcase, IconStar, IconUser,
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
  /* Role scope "Only themselves": the page is about them alone. */
  const selfView = !!moments.data && !hrView && !team
  const me = useQuery(`hrd-me-${selfView}`, soft(() =>
    selfView ? api.get<MyRecord>('/people/me') : Promise.resolve(null)))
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
    { key: 'leave', label: 'On leave', value: onLeaveRows, color: '#7c3aed' },
    { key: 'absent', label: 'Absent', value: absent, color: 'var(--status-critical)' },
    { key: 'none', label: 'Not marked', value: notMarked, color: 'var(--neutral-mark, var(--border-strong))' },
  ]


  const approvalRows = [
    { key: 'leave', label: 'Leave applications', value: approvals.data?.leave ?? 0, icon: <IconCalendar size={15} />, color: '#6a4fc4' },
    { key: 'regularization', label: 'Attendance corrections', value: approvals.data?.regularization ?? 0, icon: <IconClock size={15} />, color: 'var(--status-warn)' },
    { key: 'timesheet', label: 'Timesheets', value: approvals.data?.timesheet ?? 0, icon: <IconSheet size={15} />, color: 'var(--brand)' },
    { key: 'expense', label: 'Expense claims', value: approvals.data?.expense ?? 0, icon: <IconCard size={15} />, color: '#0e8fb5' },
    { key: 'loan', label: 'Loans & advances', value: approvals.data?.loan ?? 0, icon: <IconBriefcase size={15} />, color: 'var(--status-good)' },
  ]

  const approvalMax = Math.max(0, ...approvalRows.map((a) => a.value))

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
              <span className="hrd-kpi-icon" aria-hidden>{k.icon}</span>
              <span className="hrd-kpi-text">
                <span className="hrd-kpi-label">{k.label}</span>
                <span className="hrd-kpi-value">{k.value}</span>
                <span className="hrd-kpi-hint">{k.hint}</span>
              </span>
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
            <div className="hrd-att2">
              <Gauge value={present.length} total={headcount} />
              <div className="hrd-att2-tiles">
                {slices.map((sl) => (
                  <div key={sl.key} className="hrd-att2-tile" style={{ '--tone': sl.color } as CSSProperties}>
                    <span className="hrd-att2-name"><i aria-hidden />{sl.label}</span>
                    <b>{sl.value}</b>
                    <span className="hrd-att2-meter"><span style={{ width: `${headcount ? (sl.value / headcount) * 100 : 0}%` }} /></span>
                    <small>{headcount ? Math.round((sl.value / headcount) * 100) : 0}% of team</small>
                  </div>
                ))}
              </div>
            </div>
          )}
        </Panel>
        )}

        {approvals.data !== null && (team || (approvals.data?.total ?? 0) > 0) && (
        <Panel title="Pending approvals" link={{ to: '/approvals', label: 'Open inbox' }}>
          {!approvals.data ? <NA /> : (
            <ul className="hrd-list hrd-appr">
              {approvalRows.map((a) => (
                <li key={a.key} style={{ '--tone': a.color } as CSSProperties}>
                  <Link to="/approvals" className="hrd-list-row">
                    <span className="hrd-appr-icon" aria-hidden>{a.icon}</span>
                    <span className="hrd-list-main">
                      {a.label}
                      <span className="hrd-appr-bar"><span style={{ width: `${approvalMax ? (a.value / approvalMax) * 100 : 0}%` }} /></span>
                    </span>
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
      {selfView
        ? <MySnapshot today={today} me={me.data ?? null} fallback={user} />
        : moments.data && <PeopleCards today={today} data={moments.data} canAdd={admin} />}
    </div>
  )
}

/* ------------------------------------------------- self-only snapshot --- */

interface MyRecord {
  full_name: string | null
  employee_code: string | null
  joined_on: string | null
  designation: string | null
  department: string | null
  manager_name: string | null
  date_of_birth: string | null
}

/** The next time a yearly date comes round, today included. */
function nextYearly(iso: string, today: string): string {
  const [, m, d] = iso.split('-').map(Number)
  const y = Number(today.slice(0, 4))
  for (const year of [y, y + 1]) {
    const day = m === 2 && d === 29 && !(year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)) ? 28 : d
    const next = `${year}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    if (next >= today) return next
  }
  return iso
}

function tenure(joined: string, today: string): string {
  const [jy, jm, jd] = joined.split('-').map(Number)
  const [ty, tm, td] = today.split('-').map(Number)
  let months = (ty - jy) * 12 + (tm - jm) - (td < jd ? 1 : 0)
  if (months < 0) months = 0
  const y = Math.floor(months / 12), m = months % 12
  if (!y && !m) return 'Less than a month'
  return [y && `${y} yr${y === 1 ? '' : 's'}`, m && `${m} mo${m === 1 ? '' : 's'}`].filter(Boolean).join(' ')
}

/**
 * What a person whose role scope is "Only themselves" sees in place of the
 * company's people cards: their own record, dates and shortcuts.
 */
function MySnapshot({ today, me, fallback }: { today: string; me: MyRecord | null; fallback: User | null }) {
  const name = me?.full_name ?? fallback?.full_name ?? 'You'
  const joined = me?.joined_on ?? fallback?.joined_on ?? null
  const role = [me?.designation, me?.department].filter(Boolean).join(' · ')

  const anniversary = joined ? nextYearly(joined, today) : null
  const years = anniversary && joined ? Number(anniversary.slice(0, 4)) - Number(joined.slice(0, 4)) : 0
  const birthday = me?.date_of_birth ? nextYearly(me.date_of_birth, today) : null

  const tiles: Array<{ key: string; icon: ReactNode; label: string; value: string; hint: string; hot?: boolean }> = [
    { key: 'tenure', icon: <IconBriefcase size={16} />, label: 'With the company', value: joined ? tenure(joined, today) : '—',
      hint: joined ? `Since ${longDate(joined)}` : 'Joining date not set' },
    { key: 'anniv', icon: <IconStar size={16} />, label: 'Work anniversary',
      value: anniversary && years >= 1 ? shortDate(anniversary) : '—',
      hint: anniversary && years >= 1 ? `${ahead(dayDiff(today, anniversary))} · ${years} year${years === 1 ? '' : 's'}` : 'First one after a year',
      hot: anniversary === today && years >= 1 },
    { key: 'bday', icon: <IconCalendar size={16} />, label: 'Birthday', value: birthday ? shortDate(birthday) : '—',
      hint: birthday ? ahead(dayDiff(today, birthday)) : 'Add it in My profile', hot: birthday === today },
  ]

  const links = [
    { to: '/attendance', label: 'My attendance', icon: <IconClock size={15} /> },
    { to: '/leave', label: 'Leave', icon: <IconReturn size={15} /> },
    { to: '/payslips', label: 'Payslips', icon: <IconCard size={15} /> },
    { to: '/profile', label: 'My profile', icon: <IconUser size={15} /> },
  ]

  return (
    <div className="hrd-me">
      <section className="hrd-panel hrd-me-card">
        <div className="hrd-me-id">
          <Avatar name={name} />
          <div className="hrd-me-who">
            <h2>{name}</h2>
            <span>{role || 'Employee'}</span>
          </div>
        </div>
        <dl className="hrd-me-facts">
          <div><dt>Employee ID</dt><dd>{me?.employee_code ?? fallback?.employee_code ?? '—'}</dd></div>
          <div><dt>Reporting manager</dt><dd>{me?.manager_name ?? '—'}</dd></div>
          <div><dt>Date of joining</dt><dd>{joined ? longDate(joined) : '—'}</dd></div>
        </dl>
      </section>

      <div className="hrd-me-tiles">
        {tiles.map((t) => (
          <div key={t.key} className={`hrd-panel hrd-me-tile${t.hot ? ' is-hot' : ''}`}>
            <span className="hrd-me-icon" aria-hidden>{t.icon}</span>
            <span className="hrd-me-label">{t.label}</span>
            <b>{t.value}</b>
            <small>{t.hot ? (t.key === 'bday' ? 'Happy birthday!' : 'Happy work anniversary!') : t.hint}</small>
          </div>
        ))}
      </div>

      <nav className="hrd-panel hrd-me-links" aria-label="Shortcuts">
        {links.map((l) => (
          <Link key={l.to} to={l.to} className="hrd-me-link">
            <span className="hrd-me-icon" aria-hidden>{l.icon}</span>
            {l.label}
            <IconChevronRight size={14} />
          </Link>
        ))}
      </nav>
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
  full_time: 'Full-time', part_time: 'Part-time', contract: 'Contract', intern: 'Intern', consultant: 'Consultant', onroll: 'Onroll', trainee: 'Trainee',
}
const STATUS_LABELS: Record<string, string> = { active: 'Active', pending_setup: 'Pre-joining', inactive: 'Inactive' }

/** Identity colours for the groups, in fixed order; the rest fold into "Other". */
const WF_SERIES = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--series-4)']
const WF_OTHER = 'var(--neutral-mark, #9aa7b4)'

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
  const tooltip = useTooltip()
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
  const list = [...groups.entries()].sort((a, b) => b[1].people - a[1].people || a[0].localeCompare(b[0]))
  const total = list.reduce((n, [, g]) => n + g.people, 0)
  const colorOf = (i: number) => (i < WF_SERIES.length ? WF_SERIES[i] : WF_OTHER)
  const slices: Slice[] = list.slice(0, WF_SERIES.length).map(([name, g], i) => ({ key: name, label: name, value: g.people, color: colorOf(i) }))
  const rest = list.slice(WF_SERIES.length).reduce((n, [, g]) => n + g.people, 0)
  if (rest) slices.push({ key: '__other', label: 'Other', value: rest, color: WF_OTHER })
  const tabs: Array<[WfTab, string]> = [['department', 'Department'], ['branch', 'Branch'], ['type', 'Employment type'], ['status', 'Status']]
  const label = tabs.find(([k]) => k === tab)![1]
  const pct = (n: number) => (total ? Math.round((n / total) * 100) : 0)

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
          <div className="hrd-wf2">
            <div className="hrd-wf2-ring">
              <Donut slices={slices} total={total} caption="employees" unit="people" size={150} />
            </div>
            <div className="hrd-wf2-list" role="table" aria-label={`Employees by ${label.toLowerCase()}`}>
              <div className="hrd-wf2-row hrd-wf2-head" role="row">
                <span role="columnheader">{label}</span>
                <span role="columnheader">Today</span>
                <span role="columnheader">People</span>
              </div>
              <div className="hrd-wf2-body">
                {list.map(([name, g], i) => {
                  const unmarked = Math.max(0, g.people - g.present - g.leave - g.absent)
                  const seg = (n: number, cls: string, what: string) => n > 0 && (
                    <span className={cls} style={{ flexGrow: n }}
                          onMouseMove={(e) => tooltip.show(e, { title: name, rows: [[what, `${n} of ${g.people}`]] })}
                          onMouseLeave={tooltip.hide} />
                  )
                  return (
                    <div className="hrd-wf2-row" role="row" key={name}>
                      <span className="hrd-wf2-name" role="cell">
                        <i style={{ background: colorOf(i) }} aria-hidden />
                        <span title={name}>{name}</span>
                      </span>
                      <span role="cell" className="hrd-wf2-today">
                        {attendance ? (
                          <>
                            <span className="hrd-wf2-bar" aria-label={`${g.present} present, ${g.leave} on leave, ${g.absent} absent`}>
                              {seg(g.present, 'is-present', 'Present')}
                              {seg(g.leave, 'is-leave', 'On leave')}
                              {seg(g.absent, 'is-absent', 'Absent')}
                              {seg(unmarked, 'is-none', 'Not marked')}
                            </span>
                            <small><b>{g.present}</b> present · <b>{g.leave}</b> leave · <b>{g.absent}</b> absent</small>
                          </>
                        ) : <span className="hrd-muted">—</span>}
                      </span>
                      <span role="cell" className="hrd-wf2-count"><b>{g.people}</b><small>{pct(g.people)}%</small></span>
                    </div>
                  )
                })}
              </div>
              {attendance && (
                <div className="hrd-wf2-key">
                  <span><i className="is-present" />Present</span>
                  <span><i className="is-leave" />On leave</span>
                  <span><i className="is-absent" />Absent</span>
                  <span><i className="is-none" />Not marked</span>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  )
}

/** Half-ring meter: the share of the team present today. */
function Gauge({ value, total }: { value: number; total: number }) {
  const share = total ? Math.min(1, value / total) : 0
  const R = 70, C = Math.PI * R
  return (
    <div className="hrd-gauge">
      <svg viewBox="0 0 180 100" role="img" aria-label={`${value} of ${total} present`}>
        <path d="M20,90 A70,70 0 0 1 160,90" className="hrd-gauge-track" />
        {share > 0 && <path d="M20,90 A70,70 0 0 1 160,90" className="hrd-gauge-fill" strokeDasharray={`${share * C} ${C}`} />}
      </svg>
      <div className="hrd-gauge-text">
        <b>{Math.round(share * 100)}%</b>
        <span>{value} of {total} present</span>
      </div>
    </div>
  )
}

/* ------------------------------------------------- joining & exit summary --- */

/** The day an exit took effect: the agreed last day, else when it was closed. */
const exitDay = (x: ExitRow) => x.last_working_day ?? (x.status === 'completed' && x.completed_at ? x.completed_at.slice(0, 10) : null)

/** A column with only its top corners rounded, standing on the baseline. */
const colPath = (x: number, y: number, w: number, h: number) => {
  const r = Math.min(4, w / 2, h)
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`
}

function JoinExit({ today, people, exits }: { today: string; people: User[]; exits: ExitRow[] | null }) {
  const tooltip = useTooltip()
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
  const net = sum(joined) - (exits ? sum(left) : 0)
  const tiles = [
    { label: 'Joined this month', value: joined.get(monthKey) ?? 0, tone: 'brand', icon: <IconPlus size={14} /> },
    { label: 'Exited this month', value: exits ? left.get(monthKey) ?? 0 : '—', tone: 'bad', icon: <IconReturn size={14} /> },
    { label: 'Joined (12 mo)', value: sum(joined), tone: 'good', icon: <IconUsers size={14} /> },
    { label: 'Left (12 mo)', value: exits ? sum(left) : '—', tone: 'warn', icon: <IconChart size={14} /> },
  ]

  /* Grouped columns: joined and left side by side for each month. */
  const W = 600, H = 200, padL = 28, padR = 6, padB = 24, padT = 18
  const plotH = H - padT - padB
  const peak = Math.max(1, ...months.map((k) => Math.max(joined.get(k) ?? 0, left.get(k) ?? 0)))
  const top = peak <= 4 ? peak : Math.ceil(peak / 2) * 2
  const slot = (W - padL - padR) / months.length
  const bar = Math.min(16, slot / 3)
  const yOf = (v: number) => padT + plotH - (v / top) * plotH
  const ticks = top <= 4 ? Array.from({ length: top + 1 }, (_, i) => i) : [0, top / 2, top]
  const base = padT + plotH

  return (
    <section className="hrd-panel">
      <header className="hrd-panel-head">
        <div>
          <h2 className="hrd-panel-title"><IconChart size={15} /> Joining &amp; exit summary</h2>
          <span className="hrd-panel-note">Last 12 months · net {net > 0 ? `+${net}` : net}</span>
        </div>
      </header>
      <div className="hrd-panel-body">
        <div className="hrd-je-tiles">
          {tiles.map((t) => (
            <div key={t.label} className={`hrd-je-tile tone-${t.tone}`}>
              <span className="hrd-je-ico" aria-hidden>{t.icon}</span>
              <div>
                <b>{t.value}</b>
                <span title={t.label}>{t.label}</span>
              </div>
            </div>
          ))}
        </div>
        <svg className="hrd-je-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Joined and left by month">
          {ticks.map((v) => (
            <g key={v}>
              <line x1={padL} x2={W - padR} y1={yOf(v)} y2={yOf(v)} className={v === 0 ? 'hrd-je-base' : 'hrd-je-grid'} />
              <text x={padL - 8} y={yOf(v) + 3.5} textAnchor="end" className="hrd-je-axis">{v}</text>
            </g>
          ))}
          {months.map((k, i) => {
            const j = joined.get(k) ?? 0
            const l = left.get(k) ?? 0
            const x0 = padL + slot * i
            const cx = x0 + slot / 2
            const label = `${MONTHS[Number(k.slice(5)) - 1]} ${k.slice(0, 4)}`
            const now = k === monthKey
            return (
              <g key={k}
                 onMouseMove={(e) => tooltip.show(e, { title: label, rows: [['Joined', String(j)], ['Left', exits ? String(l) : '—']] })}
                 onMouseLeave={tooltip.hide}>
                <rect x={x0} y={padT - 6} width={slot} height={plotH + 6} className={`hrd-je-hit${now ? ' is-now' : ''}`} />
                {j > 0 && <path d={colPath(cx - bar - 1, yOf(j), bar, base - yOf(j))} className="hrd-je-join" />}
                {l > 0 && <path d={colPath(cx + 1, yOf(l), bar, base - yOf(l))} className="hrd-je-left" />}
                {j > 0 && <text x={cx - bar / 2 - 1} y={yOf(j) - 5} textAnchor="middle" className="hrd-je-val">{j}</text>}
                {l > 0 && <text x={cx + bar / 2 + 1} y={yOf(l) - 5} textAnchor="middle" className="hrd-je-val">{l}</text>}
                <text x={cx} y={H - 7} textAnchor="middle" className={`hrd-je-axis${now ? ' is-now' : ''}`}>{MONTHS[Number(k.slice(5)) - 1]}</text>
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

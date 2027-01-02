import { useState, type CSSProperties, type ReactNode } from 'react'
import { api, type User } from '../api'
import { Badge, Bar, Chips, IconBtn, Section } from '../kit'
import { useNav } from '../nav'
import { Spinner, fmtDate, money, today as todayStr, useLoad } from '../ui'
import Attendance from './Attendance'
import { isAdmin, isTeam } from './attendance/common'
import './hrdashboard/hd.css'

/* HR Dashboard — mirrors the web HR Dashboard: every read is soft, and a card the
   viewer may not see is left out rather than shown empty. */

interface Emp {
  id: string; full_name: string; email: string; is_active: boolean; status?: string | null; joined_on?: string | null
  employee_code?: string | null; department_name?: string | null; work_location?: string | null; employment_type?: string | null
}
interface DayRow { user_id?: string; date: string; status: string; is_late: boolean; user_name: string | null }
interface Counts { leave: number; timesheet: number; regularization: number; expense: number; loan: number; total: number }
interface LeaveOverview { headcount: number; on_leave: { user_id: string; user_name: string; leave_type_name: string; start_date: string; end_date: string; is_half_day: boolean }[] }
interface PayRun { id: string; period_year: number; period_month: number; status: string; pay_date: string | null; total_net: number; employee_count: number }
interface Ticket { id: string; status: string; priority: string }
interface Doc { id: string; user_id: string; user_name: string | null; title: string | null; doc_type: string; expires_on: string | null; days_to_expiry: number | null }
interface ExitRow { id: string; user_id: string; user_name: string | null; employee_code: string | null; reason: string; status: string; notice_date: string; last_working_day: string | null; completed_at: string | null }
interface Moments {
  birthdays: { user_id: string; full_name: string | null; employee_code: string | null; on: string }[]
  anniversaries: { user_id: string; full_name: string | null; employee_code: string | null; joined_on: string; on: string; years: number }[]
  joiners: { user_id: string; full_name: string | null; employee_code: string | null; joined_on: string }[]
  confirmations: { user_id: string; full_name: string | null; employee_code: string | null; probation_end_on: string }[] | null
  exits: ExitRow[] | null
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const soft = <T,>(run: () => Promise<T>) => () => run().catch(() => null)
const plusDays = (iso: string, n: number) => { const d = new Date(`${iso}T00:00:00`); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
const pctOf = (n: number, of: number) => (of ? Math.round((n / of) * 100) : 0)

export default function HrDashboard({ user }: { user: User }) {
  const { push } = useNav()
  const admin = isAdmin(user), team = isTeam(user)
  const today = todayStr()
  const now = new Date()

  const employees = useLoad(soft(() => api.get<Emp[]>('/admin/employees')), [])
  const attendance = useLoad(soft(() => (team ? api.get<DayRow[]>(`/attendance/team?start=${today}&end=${today}`) : Promise.resolve(null))), [])
  const approvals = useLoad(soft(() => api.get<Counts>('/approvals/counts')), [])
  const leave = useLoad(soft(() => (team ? api.get<LeaveOverview>(`/leave/overview?year=${now.getFullYear()}&month=${now.getMonth() + 1}&window_start=${today}&window_end=${plusDays(today, 7)}`) : Promise.resolve(null))), [])
  const hrs = useLoad(soft(() => api.get<{ document_warn_days: number }>('/hr/settings')), [])
  const docWin = hrs.data?.document_warn_days ?? 60
  const settled = !hrs.loading
  const documents = useLoad(soft(() => (admin && settled ? api.get<Doc[]>(`/people/reports/documents-expiring?within_days=${docWin}`) : Promise.resolve(null))), [settled, docWin])
  const moments = useLoad(soft(() => api.get<Moments>('/people/reports/moments')), [])
  // Role scope "Only themselves": their own record in place of the company people cards.
  const selfView = !!moments.data && moments.data.exits === null && !team
  const me = useLoad(soft(() => (selfView ? api.get<MyRecord>('/people/me') : Promise.resolve(null))), [selfView])
  const payruns = useLoad(soft(() => (admin ? api.get<PayRun[]>('/payruns') : Promise.resolve(null))), [])
  const tickets = useLoad(soft(() => (team ? api.get<Ticket[]>('/helpdesk/staff/tickets?open_only=true') : Promise.resolve(null))), [])

  const reloadAll = () => [employees, attendance, approvals, leave, hrs, documents, moments, payruns, tickets].forEach((q) => void q.reload())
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
  const hrView = !!moments.data && moments.data.exits !== null

  const kpis: { label: string; value: ReactNode; hint: string; tone: string; go?: () => void }[] = [
    { label: 'Headcount', value: headcount, hint: preJoining ? `${preJoining} pre-joining` : 'Active employees', tone: 'brand' },
    { label: 'New joiners', value: joinedThisMonth.length, hint: `Joined in ${MONTHS[now.getMonth()]}`, tone: 'good' },
    { label: 'Present today', value: rows ? present.length : '—', hint: rows ? `${late} late · ${pctOf(present.length, headcount)}% in` : '', tone: 'good', go: team ? () => push(<Attendance user={user} />) : undefined },
    { label: 'On leave today', value: leave.data ? awayToday.length : rows ? onLeaveRows : '—', hint: `${away.length} away in the next 7 days`, tone: 'warn' },
    { label: 'Pending approvals', value: approvals.data?.total ?? '—', hint: 'Waiting on a decision', tone: (approvals.data?.total ?? 0) > 0 ? 'bad' : 'idle' },
  ]
  const shownKpis = (hrView || team) ? kpis.filter((k) => k.value !== '—' && (hrView || (k.label !== 'Headcount' && k.label !== 'New joiners'))) : []

  const slices = [
    { key: 'present', label: 'Present', value: present.length - late, color: 'var(--green)' },
    { key: 'late', label: 'Late', value: late, color: '#d97706' },
    { key: 'leave', label: 'On leave', value: onLeaveRows, color: '#7c3aed' },
    { key: 'absent', label: 'Absent', value: absent, color: 'var(--red)' },
    { key: 'none', label: 'Not marked', value: notMarked, color: '#94a3b8' },
  ]
  const approvalRows = [
    ['Leave applications', approvals.data?.leave], ['Attendance corrections', approvals.data?.regularization], ['Timesheets', approvals.data?.timesheet],
    ['Expense claims', approvals.data?.expense], ['Loans & advances', approvals.data?.loan],
  ] as const

  return (
    <>
      <Bar title="HR Dashboard" sub={now.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })} right={<IconBtn icon="refresh" label="Refresh" onClick={reloadAll} />} />
      <div className="hd-pad">
        {shownKpis.length > 0 && (
          <div className="hd-kpis">
            {shownKpis.map((k) => (
              <button key={k.label} className={`hd-kpi tone-${k.tone}`} onClick={k.go} disabled={!k.go} style={k.go ? undefined : { cursor: 'default' }}>
                <small>{k.label}</small><b>{k.value}</b>{k.hint && <small>{k.hint}</small>}
              </button>
            ))}
          </div>
        )}

        {hrView && <Workforce people={active} attendance={rows} headcount={headcount} />}
        {hrView && <JoinExit today={today} people={people} exits={moments.data!.exits} />}

        {rows && (
          <Section title="Today’s attendance" right={<small className="muted">{marked} of {headcount} accounted for</small>}>
            <div className="hd-att2">
              <Gauge value={present.length} total={headcount} />
              <div className="hd-att2-tiles">
                {slices.map((sl) => (
                  <div key={sl.key} className="hd-att2-tile" style={{ '--tone': sl.color } as CSSProperties}>
                    <span className="hd-att2-name"><i />{sl.label}</span>
                    <b>{sl.value}</b>
                    <span className="hd-meter"><span style={{ width: `${pctOf(sl.value, headcount)}%` }} /></span>
                    <small>{pctOf(sl.value, headcount)}% of team</small>
                  </div>
                ))}
              </div>
            </div>
          </Section>
        )}

        {approvals.data && (team || approvals.data.total > 0) && (
          <Section title="Pending approvals">
            {approvalRows.map(([label, v]) => (
              <div className="hd-item" key={label}><span className="m">{label}</span><span className={`hd-cnt ${v ? 'hot' : ''}`}>{v ?? 0}</span></div>
            ))}
          </Section>
        )}

        {leave.data && (
          <Section title="Who’s away" right={<small className="muted">Today and next 7 days</small>}>
            {away.length === 0 ? <p className="hd-na">Nobody is on approved leave this week.</p> : away.slice(0, 6).map((a) => {
              const nowOn = a.start_date <= today && a.end_date >= today
              return (
                <div className="hd-item" key={`${a.user_id}-${a.start_date}`}>
                  <span className="m"><b>{a.user_name}</b><small>{a.leave_type_name} · {fmtDate(a.start_date)}{a.end_date !== a.start_date ? ` – ${fmtDate(a.end_date)}` : ''}{a.is_half_day ? ' (half day)' : ''}</small></span>
                  <Badge tone={nowOn ? 'warn' : 'mute'}>{nowOn ? 'Today' : 'Upcoming'}</Badge>
                </div>
              )
            })}
          </Section>
        )}

        {documents.data && (
          <Section title="Documents expiring" right={<small className="muted">Within {docWin} days</small>}>
            {documents.data.length === 0 ? <p className="hd-na">No documents expiring soon.</p> : documents.data.slice(0, 6).map((d) => {
              const exp = d.days_to_expiry !== null && d.days_to_expiry < 0
              return <div className="hd-item" key={d.id}><span className="m"><b>{d.user_name ?? 'Employee'}</b><small>{d.title ?? d.doc_type} · expires {d.expires_on ? fmtDate(d.expires_on) : '—'}</small></span><Badge tone={exp ? 'bad' : 'mute'}>{d.days_to_expiry === null ? '—' : exp ? 'Expired' : `${d.days_to_expiry}d`}</Badge></div>
            })}
          </Section>
        )}

        {payruns.data && (
          <Section title="Payroll">
            {!latestRun ? <p className="hd-na">No pay run yet.</p> : (
              <div className="hd-pay">
                <small className="muted">{MONTHS[latestRun.period_month - 1]} {latestRun.period_year}</small>
                <b>{money(latestRun.total_net)}</b>
                <small className="muted">Net pay · {latestRun.employee_count} employees{latestRun.pay_date ? ` · pay date ${fmtDate(latestRun.pay_date)}` : ''}</small>
                <span><Badge tone={latestRun.status === 'paid' ? 'good' : 'warn'}>{latestRun.status}</Badge></span>
              </div>
            )}
          </Section>
        )}

        {openTickets && (
          <Section title="Helpdesk">
            <div className="hd-pay"><b>{openTickets.length}</b><small className="muted">open tickets{high > 0 ? ` · ${high} high priority` : ''}</small></div>
          </Section>
        )}

        {selfView ? <MySnapshot today={today} me={me.data ?? null} user={user} />
          : moments.data && <PeopleCards today={today} data={moments.data} />}
      </div>
    </>
  )
}

/* ---------------------------------------------------- workforce breakdown --- */

type WfTab = 'department' | 'branch' | 'type' | 'status'
const EMPLOYMENT_LABELS: Record<string, string> = { full_time: 'Full-time', part_time: 'Part-time', contract: 'Contract', intern: 'Intern', consultant: 'Consultant', onroll: 'Onroll', trainee: 'Trainee' }
const STATUS_LABELS: Record<string, string> = { active: 'Active', pending_setup: 'Pre-joining', inactive: 'Inactive' }
const WF_SERIES = ['#004070', '#087999', '#18b8e0', '#386984']
const WF_OTHER = '#9aa7b4'

function Workforce({ people, attendance, headcount }: { people: Emp[]; attendance: DayRow[] | null; headcount: number }) {
  const [tab, setTab] = useState<WfTab>('department')
  const byUser = new Map((attendance ?? []).filter((r) => r.user_id).map((r) => [r.user_id!, r.status]))
  const keyOf = (p: Emp): string => {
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
  const slices = list.slice(0, WF_SERIES.length).map(([name, g], i) => ({ key: name, value: g.people, color: colorOf(i) }))
  const rest = list.slice(WF_SERIES.length).reduce((n, [, g]) => n + g.people, 0)
  if (rest) slices.push({ key: '__other', value: rest, color: WF_OTHER })

  return (
    <Section title="Workforce breakdown" right={<small className="muted">{headcount} active employees</small>}>
      <Chips value={tab} onChange={setTab} options={[{ value: 'department', label: 'Department' }, { value: 'branch', label: 'Branch' }, { value: 'type', label: 'Employment type' }, { value: 'status', label: 'Status' }]} />
      {list.length === 0 ? <p className="hd-na">No active employees yet.</p> : (
        <>
          <div className="hd-ring"><Donut slices={slices} centre={total} caption="employees" /></div>
          {list.map(([name, g], i) => {
            const unmarked = Math.max(0, g.people - g.present - g.leave - g.absent)
            const seg = (n: number, cls: string) => n > 0 && <span className={cls} style={{ flexGrow: n }} />
            return (
              <div className="hd-wf" key={name}>
                <div className="hd-wf-top">
                  <span className="hd-wf-name"><i style={{ background: colorOf(i) }} /><span>{name}</span></span>
                  <span className="hd-wf-count"><b>{g.people}</b><small>{pctOf(g.people, total)}%</small></span>
                </div>
                {attendance && (
                  <>
                    <span className="hd-wf-bar">{seg(g.present, 'is-present')}{seg(g.leave, 'is-leave')}{seg(g.absent, 'is-absent')}{seg(unmarked, 'is-none')}</span>
                    <small><b>{g.present}</b> present · <b>{g.leave}</b> leave · <b>{g.absent}</b> absent</small>
                  </>
                )}
              </div>
            )
          })}
          {attendance && (
            <div className="hd-key">
              <span><i className="is-present" />Present</span><span><i className="is-leave" />On leave</span>
              <span><i className="is-absent" />Absent</span><span><i className="is-none" />Not marked</span>
            </div>
          )}
        </>
      )}
    </Section>
  )
}

/* ------------------------------------------------- joining & exit summary --- */

const exitDay = (x: ExitRow) => x.last_working_day ?? (x.status === 'completed' && x.completed_at ? x.completed_at.slice(0, 10) : null)
const colPath = (x: number, y: number, w: number, h: number) => {
  const r = Math.min(3, w / 2, h)
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`
}

function JoinExit({ today, people, exits }: { today: string; people: Emp[]; exits: ExitRow[] | null }) {
  const monthKey = today.slice(0, 7)
  const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7)) - 1
  const months = Array.from({ length: 12 }, (_, i) => { const d = new Date(y, m - 11 + i, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` })
  const first = `${months[0]}-01`
  const joined = new Map<string, number>()
  for (const p of people) if (p.joined_on && p.joined_on >= first && p.joined_on <= today) joined.set(p.joined_on.slice(0, 7), (joined.get(p.joined_on.slice(0, 7)) ?? 0) + 1)
  const left = new Map<string, number>()
  for (const x of exits ?? []) {
    const d = x.status === 'cancelled' ? null : exitDay(x)
    if (d && d >= first && d <= today) left.set(d.slice(0, 7), (left.get(d.slice(0, 7)) ?? 0) + 1)
  }
  const sum = (map: Map<string, number>) => [...map.values()].reduce((a, b) => a + b, 0)
  const net = sum(joined) - (exits ? sum(left) : 0)
  const tiles = [
    { label: 'Joined this month', value: joined.get(monthKey) ?? 0, tone: 'var(--brand)' },
    { label: 'Exited this month', value: exits ? left.get(monthKey) ?? 0 : '—', tone: 'var(--red)' },
    { label: 'Joined (12 mo)', value: sum(joined), tone: 'var(--green)' },
    { label: 'Left (12 mo)', value: exits ? sum(left) : '—', tone: '#d97706' },
  ]
  const W = 360, H = 170, padL = 22, padR = 4, padB = 22, padT = 16
  const plotH = H - padT - padB
  const peak = Math.max(1, ...months.map((k) => Math.max(joined.get(k) ?? 0, left.get(k) ?? 0)))
  const top = peak <= 4 ? peak : Math.ceil(peak / 2) * 2
  const slot = (W - padL - padR) / months.length
  const bar = Math.min(10, slot / 3)
  const yOf = (v: number) => padT + plotH - (v / top) * plotH
  const ticks = top <= 4 ? Array.from({ length: top + 1 }, (_, i) => i) : [0, top / 2, top]
  const base = padT + plotH

  return (
    <Section title="Joining & exit summary" right={<small className="muted">Last 12 months · net {net > 0 ? `+${net}` : net}</small>}>
      <div className="hd-je-tiles">
        {tiles.map((t) => <div key={t.label} className="hd-je-tile" style={{ '--tone': t.tone } as CSSProperties}><b>{t.value}</b><small>{t.label}</small></div>)}
      </div>
      <svg className="hd-je-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Joined and left by month">
        {ticks.map((v) => (
          <g key={v}>
            <line x1={padL} x2={W - padR} y1={yOf(v)} y2={yOf(v)} className={v === 0 ? 'base' : 'grid'} />
            <text x={padL - 6} y={yOf(v) + 3.5} textAnchor="end" className="axis">{v}</text>
          </g>
        ))}
        {months.map((k, i) => {
          const j = joined.get(k) ?? 0, l = left.get(k) ?? 0
          const x0 = padL + slot * i, cx = x0 + slot / 2, now = k === monthKey
          return (
            <g key={k}>
              {now && <rect x={x0} y={padT - 6} width={slot} height={plotH + 6} className="now" />}
              {j > 0 && <path d={colPath(cx - bar - 1, yOf(j), bar, base - yOf(j))} className="join" />}
              {l > 0 && <path d={colPath(cx + 1, yOf(l), bar, base - yOf(l))} className="left" />}
              {j > 0 && <text x={cx - bar / 2 - 1} y={yOf(j) - 4} textAnchor="middle" className="val">{j}</text>}
              {l > 0 && <text x={cx + bar / 2 + 1} y={yOf(l) - 4} textAnchor="middle" className="val">{l}</text>}
              <text x={cx} y={H - 6} textAnchor="middle" className={`axis${now ? ' on' : ''}`}>{MONTHS[Number(k.slice(5)) - 1].slice(0, 1)}</text>
            </g>
          )
        })}
      </svg>
      <div className="hd-key"><span><i className="join" />Joined</span><span><i className="left" />Left</span></div>
    </Section>
  )
}

/* ---------------------------------------------------- self-only snapshot --- */

interface MyRecord { full_name: string | null; employee_code: string | null; joined_on: string | null; designation: string | null; department: string | null; manager_name: string | null; date_of_birth: string | null }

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
  const months = Math.max(0, (ty - jy) * 12 + (tm - jm) - (td < jd ? 1 : 0))
  const y = Math.floor(months / 12), m = months % 12
  if (!y && !m) return 'Less than a month'
  return [y && `${y} yr${y === 1 ? '' : 's'}`, m && `${m} mo${m === 1 ? '' : 's'}`].filter(Boolean).join(' ')
}

function MySnapshot({ today, me, user }: { today: string; me: MyRecord | null; user: User }) {
  const name = me?.full_name ?? user.full_name
  const joined = me?.joined_on ?? null
  const anniv = joined ? nextYearly(joined, today) : null
  const years = anniv && joined ? Number(anniv.slice(0, 4)) - Number(joined.slice(0, 4)) : 0
  const bday = me?.date_of_birth ? nextYearly(me.date_of_birth, today) : null
  const facts: [string, string][] = [
    ['Employee ID', me?.employee_code ?? '—'],
    ['Reporting manager', me?.manager_name ?? '—'],
    ['Date of joining', joined ? longDate(joined) : '—'],
    ['With the company', joined ? tenure(joined, today) : '—'],
    ['Work anniversary', anniv && years >= 1 ? `${longDate(anniv)} · ${ahead(dayDiff(today, anniv))}` : '—'],
    ['Birthday', bday ? `${longDate(bday).slice(0, 6)} · ${ahead(dayDiff(today, bday))}` : '—'],
  ]
  return (
    <Section title="My snapshot">
      <div className="hd-item">
        <span className="hd-av">{name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase()}</span>
        <span className="m"><b>{name}</b><small>{[me?.designation, me?.department].filter(Boolean).join(' · ') || 'Employee'}</small></span>
      </div>
      {facts.map(([k, v]) => (
        <div className="hd-item hd-kv" key={k}><span className="m"><small>{k}</small></span><b>{v}</b></div>
      ))}
    </Section>
  )
}

/* ---------------------------------------------------------- people cards --- */

interface PersonRow { id: string; name: string; code: string | null; when: string; bad?: boolean }
const dayDiff = (a: string, b: string) => Math.round((new Date(`${b}T00:00:00`).getTime() - new Date(`${a}T00:00:00`).getTime()) / 86_400_000)
const longDate = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
const ago = (n: number) => (n <= 0 ? 'Today' : n === 1 ? 'Yesterday' : `${n} days ago`)
const ahead = (n: number) => (n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : `in ${n} days`)

function PeopleCards({ today, data }: { today: string; data: Moments }) {
  const monthAgo = plusDays(today, -30)
  const cards: { key: string; title: string; rows: PersonRow[] | null; empty: string }[] = [
    { key: 'j', title: 'New joiners · last 1 month', empty: 'No one joined in the last month',
      rows: data.joiners.map((p) => ({ id: `j-${p.user_id}`, name: p.full_name ?? 'Employee', code: p.employee_code, when: ago(dayDiff(p.joined_on, today)) })) },
    { key: 'b', title: 'Upcoming birthdays · this week', empty: 'No birthdays this week',
      rows: data.birthdays.map((b) => ({ id: `b-${b.user_id}`, name: b.full_name ?? 'Employee', code: b.employee_code, when: b.on === today ? 'Today' : longDate(b.on) })) },
    { key: 'c', title: 'Confirmation due · next 1 month', empty: 'No confirmations due',
      rows: data.confirmations && data.confirmations.map((c) => { const n = dayDiff(today, c.probation_end_on); return { id: `c-${c.user_id}`, name: c.full_name ?? 'Employee', code: c.employee_code, when: n < 0 ? `overdue ${-n} day${n === -1 ? '' : 's'}` : ahead(n), bad: n < 0 } }) },
    { key: 'r', title: 'Resigned · last 1 month', empty: 'No resignations in the last month',
      rows: data.exits && data.exits.filter((x) => x.reason === 'resignation' && x.notice_date >= monthAgo && x.notice_date <= today)
        .sort((a, b) => b.notice_date.localeCompare(a.notice_date))
        .map((x) => ({ id: `r-${x.id}`, name: x.user_name ?? 'Employee', code: x.employee_code, when: ago(dayDiff(x.notice_date, today)) })) },
    { key: 'a', title: 'Joining anniversary · this week', empty: 'No anniversaries this week',
      rows: data.anniversaries.map((a) => ({ id: `a-${a.user_id}`, name: a.full_name ?? 'Employee', code: a.employee_code, when: `${longDate(a.joined_on)} · ${a.years} year${a.years === 1 ? '' : 's'}` })) },
  ]
  return <>{cards.filter((c) => c.rows !== null).map((c) => <PeopleCard key={c.key} title={c.title} rows={c.rows!} empty={c.empty} />)}</>
}

function PeopleCard({ title, rows, empty }: { title: string; rows: PersonRow[]; empty: string }) {
  const [open, setOpen] = useState(false)
  const shown = open ? rows : rows.slice(0, 3)
  const more = rows.length - 3
  return (
    <Section title={title}>
      {rows.length === 0 ? <p className="hd-na">{empty}</p> : (
        <>
          {shown.map((r) => (
            <div className="hd-item" key={r.id}>
              <span className="hd-av">{r.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase()}</span>
              <span className="m"><b>{r.name}</b>{r.code && <small>{r.code}</small>}</span>
              <small className={r.bad ? 'red' : 'muted'}>{r.when}</small>
            </div>
          ))}
          {more > 0 && <button type="button" className="link hd-more" onClick={() => setOpen((v) => !v)}>{open ? 'Show less' : `+${more} more`}</button>}
        </>
      )}
    </Section>
  )
}

/* ------------------------------------------------------------- charts --- */

function Gauge({ value, total }: { value: number; total: number }) {
  const share = total ? Math.min(1, value / total) : 0
  const C = Math.PI * 70
  return (
    <div className="hd-gauge">
      <svg viewBox="0 0 180 100" role="img" aria-label={`${value} of ${total} present`}>
        <path d="M20,90 A70,70 0 0 1 160,90" className="track" />
        {share > 0 && <path d="M20,90 A70,70 0 0 1 160,90" className="fill" strokeDasharray={`${share * C} ${C}`} />}
      </svg>
      <div className="hd-gauge-text"><b>{Math.round(share * 100)}%</b><span>{value} of {total} present</span></div>
    </div>
  )
}

function Donut({ slices, centre, caption }: { slices: { key: string; value: number; color: string }[]; centre: number; caption: string }) {
  const total = slices.reduce((a, s) => a + s.value, 0)
  const R = 38, C = 2 * Math.PI * R
  let off = 0
  return (
    <svg width="140" height="140" viewBox="0 0 100 100" role="img">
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

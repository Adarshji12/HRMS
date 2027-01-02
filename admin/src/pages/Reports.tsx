import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import '../styles/org.css'
import '../styles/timesheets.css'
import '../styles/reports.css'
import { api } from '../lib/api'
import { canViewTeam, useAuth } from '../lib/auth'
import { useQuery } from '../lib/useQuery'
import { daysAgoISO, duration, todayISO } from '../lib/format'
import type { Department, Team, User } from '../lib/types'
import { DatePresets, type Range } from '../components/DatePresets'
import { ErrorNote, Loading } from '../components/ui'
import { ExportButton } from '../components/ExportButton'
import FilterPopup, { FilterField } from '../components/FilterPopup'
import { Pager, usePaged } from '../components/Pager'
import { rupees } from './Projects'
import {
  IconArrowLeft, IconBriefcase, IconChevronDown, IconBuilding, IconCalendar, IconCard, IconChart, IconCheck, IconClock, IconFolder, IconGauge, IconGlobe,
  IconGrid, IconMonitor, IconPin, IconReturn, IconSearch, IconShield, IconSheet, IconSliders, IconStar, IconTruck, IconUser,
  IconUsers,
} from '../components/Icons'
import { ReportDashboard, type DashboardData } from '../components/ReportDashboard'

interface Column {
  key: string
  label: string
  type: 'text' | 'duration' | 'number' | 'percent' | 'money' | 'date' | 'time'
}

interface ReportData {
  key: string
  title: string
  description: string
  columns: Column[]
  rows: Array<Record<string, unknown>>
  totals: Record<string, number> | null
  row_count: number
  start: string
  end: string
  timezone: string
}

interface CatalogueEntry {
  key: string
  title: string
  group: string
  head: string
  /** False for a report of how things stand today: the date range does not apply. */
  dated?: boolean
}

/** The heads whose reports are about people, so the employee / team / department filters apply. */
const PEOPLE_HEADS = new Set(['hr', 'payroll', 'crm', 'desk'])

/** One formatter for every report — the reason columns carry a type. */
function renderCell(value: unknown, type: Column['type']) {
  if (value === null || value === undefined || value === '') return <span className="muted-sm">—</span>
  switch (type) {
    case 'duration':
      return duration(Number(value))
    case 'money':
      return rupees(Number(value))
    case 'percent':
      return `${value}%`
    case 'number':
      return Number(value).toLocaleString('en-IN')
    case 'date': {
      const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value))
      return m ? `${m[3]}-${m[2]}-${m[1]}` : String(value)
    }
    case 'time':
      return String(value).slice(11, 16) || String(value)
    default:
      return String(value)
  }
}

const NUMERIC: Column['type'][] = ['duration', 'number', 'percent', 'money']

const GOOD = /^(won|paid|done|delivered|repaired|replaced|component level ok|active|posted|approved|collected|completed|closed|received|yes|present|confirmed|settled)$/i
const WARN = /^(pending|due|ready|ready to collect|draft|submitted|open|in transit|not set|partly paid|partial|on hold|pre-joining|in progress|scheduled|dispatched)$/i
const BAD = /^(missed|lost|cancelled|rejected|not repairable|overdue|absent|inactive|failed|damaged|scrap)$/i

/** Status-like columns read as a small badge, so a long register scans at a glance. */
function isStatus(c: Column) {
  return c.type === 'text' && /status|condition|stage|delivery/i.test(`${c.key} ${c.label}`)
}

function Badge({ value }: { value: unknown }) {
  const text = String(value ?? '')
  if (!text) return <span className="muted-sm">—</span>
  const tone = GOOD.test(text) ? 'good' : BAD.test(text) ? 'bad' : WARN.test(text) ? 'warn' : 'plain'
  return <span className={`rpt-badge is-${tone}`}>{text}</span>
}

/** An icon per report, picked from its name, so the list on the left scans like a menu. */
const ICON_RULES: Array<[RegExp, ReactNode]> = [
  [/dashboard/i, <IconGrid size={16} />],
  [/late|idle|time|turnaround|tat|timesheet/i, <IconClock size={16} />],
  [/leave|holiday|probation|follow/i, <IconCalendar size={16} />],
  [/regulari|approv|repair status|onboarding/i, <IconCheck size={16} />],
  [/salary|pay|loan|receipt|payment|statutory|component|quotation/i, <IconCard size={16} />],
  [/receivable|outstanding|return|exit/i, <IconReturn size={16} />],
  [/headcount|employee|joiner|team|customer|lead/i, <IconUsers size={16} />],
  [/visit/i, <IconPin size={16} />],
  [/support|call/i, <IconStar size={16} />],
  [/stock|inventory|asset|register/i, <IconFolder size={16} />],
  [/dispatch/i, <IconTruck size={16} />],
  [/trc/i, <IconSliders size={16} />],
  [/purchase|order/i, <IconBriefcase size={16} />],
  [/sales|voucher/i, <IconSheet size={16} />],
  [/website/i, <IconGlobe size={16} />],
  [/application|activity|productiv|coding|screenshot|device/i, <IconMonitor size={16} />],
  [/project/i, <IconBuilding size={16} />],
  [/attendance|presence/i, <IconUser size={16} />],
  [/summary/i, <IconGauge size={16} />],
]

function iconFor(entry: CatalogueEntry): ReactNode {
  return ICON_RULES.find(([re]) => re.test(entry.title))?.[1] ?? <IconChart size={16} />
}

const TILE_TONES = ['brand', 'warn', 'good', 'violet', 'bad']
const TILE_ICON: Record<string, ReactNode> = {
  records: <IconSheet size={16} />, duration: <IconClock size={16} />, money: <IconCard size={16} />,
  number: <IconChart size={16} />, percent: <IconGauge size={16} />,
}

/** One line under each report's name on the report cards. */
const BLURB: Record<string, string> = {
  time: 'Tracked working time per employee, day by day.',
  activity: 'Active and idle time from the desk agent.',
  attendance: 'When each device was busy, first to last activity.',
  idle: 'Idle stretches and how long they lasted.',
  timesheet: 'Worked against expected hours, with overtime.',
  productivity: 'Productive, neutral and unproductive time.',
  application: 'Time spent in each application.',
  website: 'Time spent on each website.',
  screenshot: 'Screenshots captured per employee and day.',
  employee: 'One line per employee with their totals.',
  team: 'Totals rolled up for each team.',
  project: 'Time logged against each project.',
  coding: 'Time in editors and coding tools.',
  late_early: 'Late arrivals and early leaving, day by day.',
  regularization: 'Attendance corrections raised and their status.',
  leave_balance: 'Leave left for each employee as of today.',
  leave_applications: 'Every leave request and its approval.',
  holiday_utilization: 'Holidays taken against the calendar.',
  asset_register: 'Every asset with its holder and condition.',
  asset_history: 'Who held each asset, and when.',
  onboarding_status: 'New joiners and their onboarding progress.',
  crm_leads: 'Every lead with its owner, source and stage.',
  crm_lead_summary: 'Leads won, lost and open for each owner.',
  crm_follow_ups: 'Follow-ups due, done and missed.',
  crm_visits: 'Customer visits with place and outcome.',
  crm_quotations: 'Quotations sent and their value.',
  crm_customers: 'All customers with contact details.',
  crm_support_calls: 'Support calls logged and their status.',
  dispatch_stock_summary: 'Stock on hand at each location.',
  dispatch_register: 'Every dispatch with courier and status.',
  dispatch_return_pending: 'Returns still waiting to be picked up.',
  dispatch_trc_pending: 'Items waiting at the repair centre.',
  dispatch_trc_status: 'Repair outcome for each item sent.',
  dispatch_trc_tat: 'How long repairs took, item by item.',
  erp_sales_register: 'Every sale invoice for the period.',
  erp_sales_orders: 'Sale orders and what is still pending.',
  erp_receivables: 'What customers still owe, as of today.',
  erp_purchase_orders: 'Purchase orders raised to vendors.',
  erp_purchase_bills: 'Every purchase bill for the period.',
  erp_stock_summary: 'Stock quantity and value for each item.',
  erp_vouchers: 'Money received and paid out.',
  hr_employee_list: 'Every employee with department and manager.',
  hr_headcount: 'How many people work in each department.',
  hr_new_joiners: 'Employees who joined in the period.',
  hr_probation: 'Probations ending soon or overdue.',
  hr_exits: 'Employees who left, with reason.',
  hr_attendance_summary: 'Present, absent and leave days per month.',
  payroll_salary_register: 'Salary paid to each employee, head by head.',
  payroll_run_summary: 'Totals for each pay run.',
  payroll_components: 'Earnings and deductions, component by component.',
  payroll_statutory: 'PF, ESI, PT and TDS deducted.',
  payroll_loans: 'Loans and advances given.',
  payroll_loan_recovery: 'Instalments due and recovered.',
}

/** An icon for each report group, by its name; a group not listed takes its first report's icon. */
const GROUP_ICON: Array<[RegExp, ReactNode]> = [
  [/^sales/i, <IconSheet size={16} />], [/purchase/i, <IconBriefcase size={16} />],
  [/inventory|stock|asset/i, <IconFolder size={16} />], [/account|salary/i, <IconCard size={16} />],
  [/attendance|time/i, <IconClock size={16} />], [/leave/i, <IconCalendar size={16} />],
  [/onboarding/i, <IconCheck size={16} />], [/employee|people|customer/i, <IconUsers size={16} />],
  [/statutory/i, <IconShield size={16} />], [/loan/i, <IconReturn size={16} />],
  [/lead/i, <IconStar size={16} />], [/activity/i, <IconPin size={16} />],
  [/dispatch/i, <IconTruck size={16} />], [/return/i, <IconReturn size={16} />],
  [/trc/i, <IconSliders size={16} />], [/productiv/i, <IconGauge size={16} />],
  [/work/i, <IconBuilding size={16} />],
]
const groupIcon = (group: string, first: CatalogueEntry) =>
  GROUP_ICON.find(([re]) => re.test(group))?.[1] ?? iconFor(first)

/** The Reports heads down the side of the report cards, in menu order. */
const HEAD_LINKS: Array<{ head: string; to: string; label: string; icon: ReactNode; tone: string }> = [
  { head: 'hr', to: '/reports/hr', label: 'HR', icon: <IconUsers size={15} />, tone: 'blue' },
  { head: 'payroll', to: '/reports/payroll', label: 'Payroll', icon: <IconCard size={15} />, tone: 'violet' },
  { head: 'crm', to: '/reports/crm', label: 'CRM', icon: <IconStar size={15} />, tone: 'pink' },
  { head: 'erp', to: '/reports/erp', label: 'ERP', icon: <IconSheet size={15} />, tone: 'teal' },
  { head: 'dispatch', to: '/reports/dispatch', label: 'Dispatch', icon: <IconTruck size={15} />, tone: 'orange' },
  { head: 'assets', to: '/reports/assets', label: 'Assets', icon: <IconBuilding size={15} />, tone: 'green' },
  { head: 'desk', to: '/reports', label: 'Desk Monitor', icon: <IconGauge size={15} />, tone: 'slate' },
]

const groupAnchor = (group: string) => `rptc-g-${group.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`

/** Card colours, one per group in turn. */
const GROUP_TONES = ['blue', 'violet', 'teal', 'orange', 'green', 'pink', 'slate']

const fmtDay = (iso?: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? '')
  return m ? `${m[3]}-${m[2]}-${m[1]}` : ''
}

export default function Reports({ head = 'desk' }: { head?: string }) {
  const { user } = useAuth()
  /* The chosen report lives in the URL so a search result, a bookmark and a
     shared link can all name one. Same pattern as Screenshots. */
  const [urlParams, setUrlParams] = useSearchParams()
  const catalogue = useQuery<CatalogueEntry[]>(`report-catalogue:${head}`, () =>
    api.get<CatalogueEntry[]>(`/reports/catalogue?head=${head}`),
  )
  const asked = urlParams.get('r')
  const entries = catalogue.data ?? []
  /* No report named: the report cards. "dashboard" is the head's dashboard; anything else a report. */
  const onDash = asked === 'dashboard'
  const onList = !asked || (!onDash && !!catalogue.data && !entries.some((e) => e.key === asked))
  const selected = onDash || onList ? '' : (asked as string)
  const people = PEOPLE_HEADS.has(head)
  const setSelected = (key: string) => setUrlParams(key ? { r: key } : {})
  const [range, setRange] = useState<Range>({
    start: daysAgoISO(29),
    end: todayISO(),
    preset: 'custom',
  })
  const [userId, setUserId] = useState('')
  const [teamId, setTeamId] = useState('')
  const [departmentId, setDepartmentId] = useState('')
  const [search, setSearch] = useState('')
  /* Every head this person may open, for the list down the side; the server leaves out the rest. */
  const allReports = useQuery<CatalogueEntry[]>('report-catalogue:all', () => api.get<CatalogueEntry[]>('/reports/catalogue'))
  const headCount = (h: string) => (allReports.data ?? []).filter((e) => e.head === h).length
  /** A head's groups in catalogue order, each with how many reports it holds. */
  const groupsOf = (h: string) => {
    const source = h === head && catalogue.data ? catalogue.data : (allReports.data ?? []).filter((e) => e.head === h)
    const out = new Map<string, number>()
    for (const e of source) out.set(e.group, (out.get(e.group) ?? 0) + 1)
    return [...out.entries()]
  }
  /* Heads folded shut in the side list; every head starts open. */
  const [shutHeads, setShutHeads] = useState<string[]>([])
  const toggleHead = (h: string) => setShutHeads((list) => (list.includes(h) ? list.filter((x) => x !== h) : [...list, h]))
  const groupAsked = urlParams.get('g') ?? ''

  const employees = useQuery<User[]>('employees', () => api.get<User[]>('/admin/employees'))
  const teams = useQuery<Team[]>('teams', () => api.get<Team[]>('/org/teams'))
  const departments = useQuery<Department[]>('departments', () =>
    api.get<Department[]>('/org/departments'),
  )

  const params = new URLSearchParams({ start: range.start, end: range.end })
  if (people && userId) params.set('user_id', userId)
  if (people && teamId) params.set('team_id', teamId)
  if (people && departmentId) params.set('department_id', departmentId)
  const query = params.toString()

  const { data, error, loading, refetching } = useQuery<ReportData>(
    `report:${selected}:${query}`,
    () => (selected ? api.get<ReportData>(`/reports/${selected}?${query}`) : Promise.resolve(null as unknown as ReportData)),
  )

  // Search filters client-side on purpose: the report is already loaded, and a
  // round-trip per keystroke would be slower and no more accurate.
  const rows = useMemo(() => {
    if (!data) return []
    const needle = search.trim().toLowerCase()
    if (!needle) return data.rows
    return data.rows.filter((row) =>
      data.columns.some((c) => String(row[c.key] ?? '').toLowerCase().includes(needle)),
    )
  }, [data, search])
  const dash = useQuery<DashboardData | null>(
    `report-dash:${head}:${onDash ? query : 'off'}`,
    () => (onDash ? api.get<DashboardData>(`/reports/dashboard?head=${head}&${query}`) : Promise.resolve(null)),
  )

  const { pageRows, pager } = usePaged(rows, `${selected}|${query}|${search}`)

  const groups = useMemo(() => {
    const map = new Map<string, CatalogueEntry[]>()
    for (const entry of catalogue.data ?? []) {
      const list = map.get(entry.group) ?? []
      list.push(entry)
      map.set(entry.group, list)
    }
    return [...map.entries()]
  }, [catalogue.data])
  /* A group picked in the side list scrolls its cards into view. */
  useEffect(() => {
    if (!onList || !groupAsked || !catalogue.data) return
    document.getElementById(groupAnchor(groupAsked))?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [onList, groupAsked, catalogue.data, head])
  const current = entries.find((e) => e.key === selected)
  const dated = onDash || current?.dated !== false

  /* The totals up top as tiles: the row count first, then the first few totals the report carries. */
  const tiles = useMemo(() => {
    if (!data) return []
    const out: Array<{ label: string; value: ReactNode; type: string }> = [
      { label: 'Records', value: rows.length.toLocaleString('en-IN'), type: 'records' },
    ]
    for (const c of data.columns) {
      if (out.length >= 5) break
      const v = data.totals?.[c.key]
      if (v !== undefined && v !== null && NUMERIC.includes(c.type)) out.push({ label: c.label, value: renderCell(v, c.type), type: c.type })
    }
    return out
  }, [data, rows.length])

  return (
    <div className="rpt">
      {onList ? (
        <div className="rptc-layout">
        {catalogue.data && entries.length > 0 && (
          <nav className="rptc-side" aria-label="Reports">
            {HEAD_LINKS.filter((l) => l.head === head || headCount(l.head) > 0).map((l) => (
              <div key={l.head} className={`rptc-side-head tone-${l.tone}`}>
                <div className="rptc-side-row">
                  <Link to={l.to}
                        className={`rptc-side-item tone-${l.tone}${l.head === head ? ' is-on' : ''}`}
                        aria-current={l.head === head && !groupAsked ? 'page' : undefined}>
                    <span className="rptc-side-icon" aria-hidden>{l.icon}</span>
                    <span className="rptc-side-name" title={`${l.label} reports`}>{l.label}</span>
                    <span className="rptc-side-count">{l.head === head ? entries.length : headCount(l.head)}</span>
                  </Link>
                  <button type="button" className={`rptc-side-fold${shutHeads.includes(l.head) ? ' is-shut' : ''}`}
                          onClick={() => toggleHead(l.head)}
                          aria-expanded={!shutHeads.includes(l.head)}
                          aria-label={`${shutHeads.includes(l.head) ? 'Show' : 'Hide'} ${l.label} groups`}>
                    <IconChevronDown size={14} />
                  </button>
                </div>
                {!shutHeads.includes(l.head) && (
                  <div className="rptc-side-sub">
                    {groupsOf(l.head).map(([g, n]) => {
                      const on = l.head === head && groupAsked === g
                      return (
                        <Link key={g} to={`${l.to}?g=${encodeURIComponent(g)}`}
                              className={`rptc-side-subitem${on ? ' is-on' : ''}`} aria-current={on ? 'true' : undefined}>
                          <span className="rptc-side-dot" aria-hidden />
                          <span className="rptc-side-name">{g}</span>
                          <span className="rptc-side-subcount">{n}</span>
                        </Link>
                      )
                    })}
                  </div>
                )}
              </div>
            ))}
          </nav>
        )}
        <div className="rptc">
          {catalogue.error && <ErrorNote>{catalogue.error}</ErrorNote>}
          {!catalogue.data && !catalogue.error && <Loading label="Loading reports…" />}
          {catalogue.data && (
            <section className="rptc-group tone-blue">
              <header className="rptc-group-head">
                <span className="rptc-group-icon" aria-hidden><IconGrid size={17} /></span>
                <h2>Overview</h2>
                <span className="rptc-group-sub">Key figures and charts at a glance</span>
              </header>
              <div className="rptc-grid">
                <button type="button" className="rptc-card" onClick={() => setSelected('dashboard')}>
                  <span className="rptc-card-icon" aria-hidden><IconGrid size={17} /></span>
                  <span className="rptc-card-text">
                    <b>Dashboard</b>
                    <span>Headline numbers and charts for the period.</span>
                  </span>
                </button>
              </div>
            </section>
          )}
          {groups.map(([group, list], gi) => (
            <section key={group} id={groupAnchor(group)} className={`rptc-group${groupAsked === group ? ' is-asked' : ''} tone-${GROUP_TONES[(gi + 1) % GROUP_TONES.length]}`}>
              <header className="rptc-group-head">
                <span className="rptc-group-icon" aria-hidden>{groupIcon(group, list[0])}</span>
                <h2>{group}</h2>
                <span className="rptc-group-count">{list.length} report{list.length === 1 ? '' : 's'}</span>
              </header>
              <div className="rptc-grid">
                {list.map((entry) => (
                  <button key={entry.key} type="button" className="rptc-card" onClick={() => setSelected(entry.key)}>
                    <span className="rptc-card-icon" aria-hidden>{iconFor(entry)}</span>
                    <span className="rptc-card-text">
                      <b>{entry.title}</b>
                      <span>{BLURB[entry.key] ?? `${entry.group} report.`}</span>
                    </span>
                  </button>
                ))}
              </div>
            </section>
          ))}
          {catalogue.data && entries.length === 0 && <p className="empty">No reports available.</p>}
        </div>
        </div>
      ) : (
      <div className="rpt-main">
        <section className="rpt-head">
          <button type="button" className="rpt-back-btn" onClick={() => setSelected('')}
                  title="All reports" aria-label="Back to all reports">
            <IconArrowLeft size={16} />
          </button>
          <div className="rpt-titles">
            <span className="rpt-eyebrow">{onDash ? 'Overview' : current?.group ?? 'Reports'}</span>
            <h2 className="rpt-title">{onDash ? dash.data?.title ?? 'Dashboard' : current?.title ?? data?.title ?? 'Report'}</h2>
          </div>
          {(dated || (people && canViewTeam(user))) && (
            <div className="rpt-filters">
              {dated && <DatePresets value={range} onChange={setRange} />}
              {/* "All employees" means one person when an employee is looking, so the chooser is hidden then. */}
              {people && canViewTeam(user) && (
                <FilterPopup
                  count={[userId, teamId, departmentId].filter(Boolean).length}
                  onReset={() => { setUserId(''); setTeamId(''); setDepartmentId('') }}
                >
                  <FilterField label="Employee">
                    <select value={userId} onChange={(e) => setUserId(e.target.value)}>
                      <option value="">All employees</option>
                      {employees.data?.map((emp) => (
                        <option key={emp.id} value={emp.id}>{emp.full_name}</option>
                      ))}
                    </select>
                  </FilterField>
                  <FilterField label="Team">
                    <select value={teamId} onChange={(e) => { setTeamId(e.target.value); setDepartmentId('') }}>
                      <option value="">All teams</option>
                      {teams.data?.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                    </select>
                  </FilterField>
                  <FilterField label="Department">
                    <select value={departmentId} onChange={(e) => { setDepartmentId(e.target.value); setTeamId('') }}>
                      <option value="">All departments</option>
                      {departments.data?.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                    </select>
                  </FilterField>
                </FilterPopup>
              )}
            </div>
          )}
        </section>

        {onDash ? (
          dash.error ? <ErrorNote>{dash.error}</ErrorNote>
            : !dash.data ? <Loading label="Building the dashboard…" />
            : <div className={dash.refetching ? 'refetching' : undefined}><ReportDashboard data={dash.data} onOpen={setSelected} /></div>
        ) : (<>
        {error && <ErrorNote>{error}</ErrorNote>}
        {catalogue.data && entries.length === 0 && <p className="empty">No reports available.</p>}

        {tiles.length > 0 && (
          <div className="rpt-tiles" style={{ '--n': Math.max(tiles.length, 3) } as CSSProperties}>
            {tiles.map((t, i) => (
              <div key={t.label} className={`rpt-tile tone-${TILE_TONES[i % TILE_TONES.length]}`}>
                <span className="rpt-tile-icon" aria-hidden>{TILE_ICON[t.type] ?? <IconChart size={16} />}</span>
                <span className="rpt-tile-text">
                  <span title={t.label}>{t.label}</span>
                  <strong>{t.value}</strong>
                </span>
              </div>
            ))}
          </div>
        )}

        <section className={`rpt-card${refetching ? ' refetching' : ''}`}>
          <div className="rpt-card-bar">
            <span className="rpt-count">
              <IconCalendar size={14} />
              {data ? (dated ? `${fmtDay(data.start)} – ${fmtDay(data.end)}` : 'As on today') : ''}
              {search && data && <small>{rows.length.toLocaleString('en-IN')} of {data.row_count.toLocaleString('en-IN')} rows match</small>}
            </span>
            <label className="rpt-search">
              <IconSearch size={15} />
              <input type="search" placeholder="Search in report" value={search} onChange={(e) => setSearch(e.target.value)} />
            </label>
            <ExportButton
              href={`/reports/${selected}/export.xlsx?${query}`}
              filename={`${selected}-report-${range.start}-to-${range.end}.xlsx`}
              label="Excel"
              iconOnly={false}
              className="btn btn-primary rpt-export"
              disabled={!data || data.row_count === 0}
            />
          </div>
          {loading ? (
            <Loading label="Running…" />
          ) : !data || rows.length === 0 ? (
            <div className="rpt-empty">
              <IconChart size={28} />
              <span>{search ? 'No rows match your search' : 'No data for the selected period'}</span>
            </div>
          ) : (
            <>
              <div className="rpt-table-wrap">
                <table className="rpt-table">
                  <thead>
                    <tr>
                      <th className="rpt-sn">#</th>
                      {data.columns.map((c) => (
                        <th key={c.key} className={NUMERIC.includes(c.type) ? 'num' : undefined}>{c.label}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {pageRows.map((row, index) => (
                      <tr key={index}>
                        <td className="rpt-sn">{(pager.page - 1) * pager.pageSize + index + 1}</td>
                        {data.columns.map((c) => (
                          <td key={c.key} className={NUMERIC.includes(c.type) ? 'num' : undefined}>
                            {isStatus(c) ? <Badge value={row[c.key]} /> : renderCell(row[c.key], c.type)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                  {data.totals && (
                    <tfoot>
                      <tr>
                        <td className="rpt-sn" />
                        {data.columns.map((c, index) => (
                          <td key={c.key} className={NUMERIC.includes(c.type) ? 'num' : undefined}>
                            {index === 0
                              ? 'Total'
                              : data.totals?.[c.key] !== undefined
                                ? renderCell(data.totals[c.key], c.type)
                                : ''}
                          </td>
                        ))}
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
              <Pager pager={pager} noun="row" />
            </>
          )}
        </section>
        </>)}
      </div>
      )}
    </div>
  )
}

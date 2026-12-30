import { useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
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
  IconBriefcase, IconBuilding, IconCalendar, IconCard, IconChart, IconCheck, IconClock, IconFolder, IconGauge, IconGlobe,
  IconGrid, IconMonitor, IconPanel, IconPin, IconReturn, IconSearch, IconSheet, IconSliders, IconStar, IconTruck, IconUser,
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

const RAIL_KEY = 'reports.rail.shut'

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
  /* The head's dashboard opens first; a report opens from its chip, a tile or a chart. */
  const onDash = !asked || asked === 'dashboard' || (!!catalogue.data && !entries.some((e) => e.key === asked))
  const selected = onDash ? '' : (asked as string)
  const people = PEOPLE_HEADS.has(head)
  const setSelected = (key: string) => setUrlParams({ r: key }, { replace: true })
  const [range, setRange] = useState<Range>({
    start: daysAgoISO(29),
    end: todayISO(),
    preset: 'custom',
  })
  const [userId, setUserId] = useState('')
  const [teamId, setTeamId] = useState('')
  const [departmentId, setDepartmentId] = useState('')
  const [search, setSearch] = useState('')
  const [railShut, setRailShut] = useState(() => localStorage.getItem(RAIL_KEY) === '1')
  const toggleRail = () => setRailShut((v) => { localStorage.setItem(RAIL_KEY, v ? '0' : '1'); return !v })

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
    <div className={`rpt rpt-split${railShut ? ' rail-shut' : ''}`}>
      <nav className={`rpt-rail${railShut ? ' is-shut' : ''}`} aria-label="Reports">
        <div className="rpt-rail-top">
          <span className="rpt-rail-head">Overview</span>
          <button
            type="button"
            className="rpt-rail-toggle"
            onClick={toggleRail}
            title={railShut ? 'Expand' : 'Collapse'}
            aria-label={railShut ? 'Expand' : 'Collapse'}
          >
            <IconPanel size={14} />
          </button>
        </div>
        <button
          type="button"
          className={`rpt-link${onDash ? ' is-on' : ''}`}
          onClick={() => setSelected('dashboard')}
          aria-current={onDash ? 'true' : undefined}
          title="Dashboard"
        >
          <IconGrid size={16} /> <span>Dashboard</span>
        </button>
        {groups.map(([group, list]) => (
          <div key={group} className="rpt-rail-group">
            <span className="rpt-rail-head">{group}</span>
            {list.map((entry) => (
              <button
                key={entry.key}
                type="button"
                className={`rpt-link${selected === entry.key ? ' is-on' : ''}`}
                onClick={() => setSelected(entry.key)}
                aria-current={selected === entry.key ? 'true' : undefined}
                title={entry.title}
              >
                {iconFor(entry)} <span>{entry.title}</span>
              </button>
            ))}
          </div>
        ))}
      </nav>

      <div className="rpt-main">
        <section className="rpt-head">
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
    </div>
  )
}

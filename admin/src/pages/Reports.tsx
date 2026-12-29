import { useMemo, useState, type ReactNode } from 'react'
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
import { Pager, usePaged } from '../components/Pager'
import { rupees } from './Projects'
import { IconChart, IconSearch } from '../components/Icons'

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
  const selected = entries.find((e) => e.key === asked)?.key ?? entries[0]?.key ?? ''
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
  const dated = current?.dated !== false

  /* The totals up top as tiles: the row count first, then the first few totals the report carries. */
  const tiles = useMemo(() => {
    if (!data) return []
    const out: Array<{ label: string; value: ReactNode }> = [
      { label: 'Records', value: rows.length.toLocaleString('en-IN') },
    ]
    for (const c of data.columns) {
      if (out.length >= 5) break
      const v = data.totals?.[c.key]
      if (v !== undefined && v !== null && NUMERIC.includes(c.type)) out.push({ label: c.label, value: renderCell(v, c.type) })
    }
    return out
  }, [data, rows.length])

  return (
    <div className="rpt">
      <nav className="rpt-bar" aria-label="Reports">
        {groups.map(([group, list]) => (
          <div key={group} className="rpt-group">
            <span className="rpt-group-name">{group}</span>
            <div className="rpt-chips">
              {list.map((entry) => (
                <button
                  key={entry.key}
                  type="button"
                  className={`rpt-item${selected === entry.key ? ' is-on' : ''}`}
                  onClick={() => setSelected(entry.key)}
                  aria-current={selected === entry.key ? 'true' : undefined}
                >
                  {entry.title}
                </button>
              ))}
            </div>
          </div>
        ))}
      </nav>

      <div className="rpt-main">
        <section className="rpt-head">
          <div className="rpt-head-top">
            <div className="rpt-titles">
              <span className="rpt-eyebrow">{current?.group ?? 'Reports'}</span>
              <h2 className="rpt-title">{current?.title ?? data?.title ?? 'Report'}</h2>
            </div>
            <div className="rpt-head-side">
              <label className="rpt-search">
                <IconSearch size={15} />
                <input type="search" placeholder="Search in report" value={search} onChange={(e) => setSearch(e.target.value)} />
              </label>
              {data && dated && <span className="rpt-period">{fmtDay(data.start)} – {fmtDay(data.end)}</span>}
              <ExportButton
                href={`/reports/${selected}/export.xlsx?${query}`}
                filename={`${selected}-report-${range.start}-to-${range.end}.xlsx`}
                label="Excel"
                iconOnly={false}
                className="btn btn-primary rpt-export"
                disabled={!data || data.row_count === 0}
              />
            </div>
          </div>
          {(dated || (people && canViewTeam(user))) && (
          <div className="rpt-filters">
            {dated && <DatePresets value={range} onChange={setRange} />}
            {/* "All employees" means one person when an employee is looking, so the chooser is hidden then. */}
            {people && canViewTeam(user) && (
              <>
                <select value={userId} onChange={(e) => setUserId(e.target.value)}>
                  <option value="">All employees</option>
                  {employees.data?.map((emp) => (
                    <option key={emp.id} value={emp.id}>{emp.full_name}</option>
                  ))}
                </select>
                <select value={teamId} onChange={(e) => { setTeamId(e.target.value); setDepartmentId('') }}>
                  <option value="">All teams</option>
                  {teams.data?.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
                <select value={departmentId} onChange={(e) => { setDepartmentId(e.target.value); setTeamId('') }}>
                  <option value="">All departments</option>
                  {departments.data?.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                </select>
              </>
            )}
          </div>
          )}
        </section>

        {error && <ErrorNote>{error}</ErrorNote>}
        {catalogue.data && entries.length === 0 && <p className="empty">No reports available.</p>}

        {tiles.length > 0 && (
          <div className="rpt-tiles">
            {tiles.map((t) => (
              <div key={t.label} className="rpt-tile">
                <span>{t.label}</span>
                <strong>{t.value}</strong>
              </div>
            ))}
          </div>
        )}

        <section className={`rpt-card${refetching ? ' refetching' : ''}`}>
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
      </div>
    </div>
  )
}

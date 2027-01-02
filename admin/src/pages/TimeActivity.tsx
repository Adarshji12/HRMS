import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import '../styles/org.css'
import '../styles/timesheets.css'
import { api } from '../lib/api'
import { useQuery } from '../lib/useQuery'
import { clockTime, duration, todayISO } from '../lib/format'
import type { Dashboard as DashboardData } from '../lib/types'
import { ChartCard } from '../components/ChartCard'
import { HourlyChart, HOURLY_LEGEND, RankedBars, TimelineStrip } from '../components/charts'
import { Loading, ErrorNote, OnlineBadge } from '../components/ui'
import { IconAlert, IconCheck, IconClock, IconGauge, IconMonitor } from '../components/Icons'
import { Kpi, displayName, initials } from './Timesheets'
import { ExportButton } from '../components/ExportButton'
import { Pager, usePaged } from '../components/Pager'
import { BreakdownTable } from './Dashboard'
import { DatePresets, type Range } from '../components/DatePresets'

interface EmployeeDayData {
  date: string
  timezone: string
  employee: { full_name: string }
  totals: DashboardData['totals']
  timeline: Array<{
    id: string
    started_at: string
    ended_at: string
    duration_s: number
    active_s: number
    idle_s: number
    app_name: string
    window_title: string
    is_browser: boolean
    browser: string | null
    url_domain: string | null
    url_full: string | null
    productivity: 'productive' | 'unproductive' | 'neutral'
    is_idle: boolean
  }>
  attendance: Array<{
    started_at: string
    ended_at: string | null
    duration_s: number
    end_reason: string | null
  }>
}

/**
 * Time & Activity.
 *
 * The org-wide view answers "what did the company do today"; picking a person
 * switches to their timeline. Both live here rather than in two pages because
 * the drill-down is the normal path, and a separate URL for it would lose the
 * date and filters on the way.
 */
export default function TimeActivity() {
  const [range, setRange] = useState<Range>({ start: todayISO(), end: todayISO(), preset: 'today' })
  const [subject, setSubject] = useState<string>('')

  const dashboard = useQuery<DashboardData>(`activity-overview:${range.end}`, () =>
    api.get<DashboardData>(`/admin/dashboard?day=${range.end}`),
  )

  const day = useQuery<EmployeeDayData>(
    `activity-person:${subject}:${range.end}`,
    () => api.get<EmployeeDayData>(`/admin/employees/${subject}/day?day=${range.end}`),
    { enabled: Boolean(subject) },
  )

  // The date filter sits in the head of the page's main card, under the summary cards.
  const toolbar = (
    <div className="ts-toolbar is-inline">
      <div className="ts-tools-left">
        <DatePresets value={range} onChange={(next) => setRange(next)} singleDay />
      </div>
      <ExportButton
        href={`/admin/reports/export.csv?start=${range.end}&end=${range.end}${
          subject ? `&user_id=${subject}` : ''
        }`}
        filename={`time-activity-${range.end}.csv`}
        disabled={!dashboard.data || dashboard.data.totals.tracked_s === 0}
      />
    </div>
  )
  const waiting = (error: string | null) => (
    <section className="card ts-team-card">
      <div className="card-head ts-card-head">{toolbar}</div>
      {error ? <ErrorNote>{error}</ErrorNote> : <Loading />}
    </section>
  )

  return (
    <div>
      {subject ? (
        day.error || day.loading || !day.data ? waiting(day.error) : (
          <PersonDay data={day.data} toolbar={toolbar} onBack={() => setSubject('')} />
        )
      ) : dashboard.error || dashboard.loading || !dashboard.data ? waiting(dashboard.error) : (
        <Overview data={dashboard.data} onPick={setSubject} toolbar={toolbar} />
      )}
    </div>
  )
}

const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0)
const niceDay = (iso: string) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })

/** The hourly chart drawn at the card's real width, so its labels stay a normal size. */
function FluidHourly({ data }: { data: DashboardData['hourly'] }) {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const el = box.current
    if (!el) return
    const measure = () => setWidth(Math.round(el.clientWidth))
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  return <div ref={box} className="ta-hourly">{width > 0 && <HourlyChart data={data} width={width} height={190} />}</div>
}

function ActivityKpis({ totals, extra }: { totals: DashboardData['totals']; extra?: ReactNode }) {
  return (
    <div className="ts-kpis">
      <Kpi tone="blue" icon={<IconClock size={15} />} label="Working time" value={duration(totals.tracked_s)}
        meta="Tracked by the agent" />
      <Kpi tone="violet" icon={<IconGauge size={15} />} label="Active" value={duration(totals.active_s)}
        bar={Math.min(100, totals.efficiency_pct)} meta={`${totals.efficiency_pct}% of tracked`} />
      <Kpi tone="slate" icon={<IconMonitor size={15} />} label="Idle" value={duration(totals.idle_s)}
        meta={`${pct(totals.idle_s, totals.tracked_s)}% of tracked`} />
      <Kpi tone="green" icon={<IconCheck size={15} />} label="Productive" value={duration(totals.productive_s)}
        meta={`${pct(totals.productive_s, totals.tracked_s)}% of tracked`} />
      {extra ?? (
        <Kpi tone="red" icon={<IconAlert size={15} />} label="Unproductive" value={duration(totals.unproductive_s)}
          meta={`${pct(totals.unproductive_s, totals.tracked_s)}% of tracked`} />
      )}
    </div>
  )
}

function Overview({
  data,
  onPick,
  toolbar,
}: {
  data: DashboardData
  onPick: (userId: string) => void
  toolbar: ReactNode
}) {
  const { totals } = data
  const { pageRows, pager } = usePaged(data.employees, data.date)
  const online = data.employees.filter((e) => e.is_online).length
  return (
    <>
      <ActivityKpis totals={totals} />

      <section className="card ts-team-card ta-card">
        <div className="card-head ts-card-head">
          <h2 className="card-title">Employees <span className="ts-count">{data.employees.length}</span></h2>
          {toolbar}
        </div>
        <div className="table-wrap">
          <table className="ts-team">
            <thead>
              <tr>
                <th>Employee</th><th>Status</th>
                <th className="num">Working</th><th className="num">Active</th>
                <th className="num">Idle</th><th className="ta-col-prod">Productivity</th>
                <th className="num">First seen</th><th className="num">Last seen</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.map((row) => (
                <tr key={row.user_id} className="ts-team-row" onClick={() => onPick(row.user_id)}>
                  <td>
                    <div className="ts-emp">
                      <span className="ts-avatar is-sm" aria-hidden>{initials(row.full_name)}</span>
                      <span className="ts-emp-text">
                        <button className="ts-emp-name" onClick={(e) => { e.stopPropagation(); onPick(row.user_id) }}>
                          {displayName(row.full_name)}
                        </button>
                        <span className="ts-emp-mail">{row.team ?? 'No team'}</span>
                      </span>
                    </div>
                  </td>
                  <td><OnlineBadge online={row.is_online} /></td>
                  <td className="num"><b>{duration(row.tracked_s)}</b></td>
                  <td className="num">{duration(row.active_s)}</td>
                  <td className="num muted-sm">{duration(row.idle_s)}</td>
                  <td className="ta-col-prod">
                    <div className="ts-progress">
                      <b>{row.productivity_pct}%</b>
                      <span className={`ts-meter${row.productivity_pct >= 70 ? ' is-full' : ''}`}>
                        <i style={{ width: `${Math.min(100, row.productivity_pct)}%` }} />
                      </span>
                    </div>
                  </td>
                  <td className="num muted-sm">{clockTime(row.first_activity, data.timezone)}</td>
                  <td className="num muted-sm">{clockTime(row.last_activity, data.timezone)}</td>
                </tr>
              ))}
              {data.employees.length === 0 && (
                <tr><td colSpan={8} className="empty">Nobody tracked on this day.</td></tr>
              )}
            </tbody>
          </table>
        </div>
        <Pager pager={pager} noun="employee" />
      </section>

      <div className="ta-block">
        <ChartCard title="Activity by hour" note={`${niceDay(data.date)} · ${online} online now`} legend={HOURLY_LEGEND}>
          <FluidHourly data={data.hourly} />
        </ChartCard>
      </div>

      <div className="grid grid-2 ta-block">
        <ChartCard
          title="Top applications"
          legend={HOURLY_LEGEND}
          table={<BreakdownTable rows={data.top_apps} head="Application" />}
        >
          <RankedBars items={data.top_apps.slice(0, 8)} />
        </ChartCard>
        <ChartCard
          title="Top websites"
          legend={HOURLY_LEGEND}
          table={<BreakdownTable rows={data.top_domains} head="Domain" />}
        >
          <RankedBars items={data.top_domains.slice(0, 8)} emptyLabel="No browsing recorded" />
        </ChartCard>
      </div>

    </>
  )
}

function PersonDay({ data, toolbar, onBack }: { data: EmployeeDayData; toolbar: ReactNode; onBack: () => void }) {
  const { totals } = data
  const { pageRows, pager } = usePaged(data.timeline, `${data.employee.full_name}|${data.date}`)
  return (
    <>
      <button className="ts-back" onClick={onBack}>← Back to everyone</button>

      <ActivityKpis totals={totals} extra={
        <Kpi tone="red" icon={<IconAlert size={15} />} label="Productivity" value={`${totals.productivity_pct}%`}
          bar={Math.min(100, totals.productivity_pct)} meta={`${duration(totals.unproductive_s)} unproductive`} />
      } />

      <section className="card ts-team-card ta-card">
        <div className="card-head ts-card-head">
          <div className="ts-emp">
            <span className="ts-avatar" aria-hidden>{initials(data.employee.full_name)}</span>
            <span className="ts-emp-text">
              <span className="ta-person-name">{displayName(data.employee.full_name)}</span>
              <span className="ts-emp-mail">{niceDay(data.date)} · {data.timezone}</span>
            </span>
          </div>
          {toolbar}
        </div>
      </section>

      <div className="ta-block">
        <ChartCard
          title="Day timeline"
          note="each block is one focused window"
          legend={[...HOURLY_LEGEND, { label: 'Idle', color: 'var(--gridline)' }]}
        >
          <TimelineStrip segments={data.timeline} />
        </ChartCard>
      </div>

      <section className="card ts-team-card ta-block">
        <div className="card-head">
          <h2 className="card-title">Login / logout</h2>
          <span className="card-note">agent start and stop</span>
        </div>
        {data.attendance.length === 0 ? (
          <p className="empty">The agent did not run on this day.</p>
        ) : (
          <div className="table-wrap">
            <table className="ts-team">
              <thead>
                <tr><th>Started</th><th>Ended</th><th className="num">Duration</th><th>Close</th></tr>
              </thead>
              <tbody>
                {data.attendance.map((row) => (
                  <tr key={row.started_at}>
                    <td>{clockTime(row.started_at, data.timezone)}</td>
                    <td>{row.ended_at ? clockTime(row.ended_at, data.timezone) : 'still running'}</td>
                    <td className="num">{duration(row.duration_s)}</td>
                    <td className="muted-sm">{row.end_reason ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card ts-team-card">
        <div className="card-head">
          <h2 className="card-title">Usage detail <span className="ts-count">{data.timeline.length}</span></h2>
          <Link className="btn btn-sm" to="/apps">Open full log</Link>
        </div>
        <div className="table-wrap">
          <table className="ts-team">
            <thead>
              <tr>
                <th>Start</th><th>Application</th><th>Website / window</th>
                <th className="num">Duration</th><th className="num">Idle</th><th>Class</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.map((row) => (
                <tr key={row.id}>
                  <td>{clockTime(row.started_at, data.timezone)}</td>
                  <td>{row.app_name}</td>
                  <td className="muted-sm" style={{ maxWidth: 340 }}>
                    {row.url_domain ?? row.window_title ?? '—'}
                  </td>
                  <td className="num">{duration(row.duration_s)}</td>
                  <td className="num">{duration(row.idle_s)}</td>
                  <td>
                    {row.is_idle ? <span className="ts-tag">Idle</span>
                      : <span className={`ts-chip ta-class-${row.productivity}`}>{row.productivity[0].toUpperCase() + row.productivity.slice(1)}</span>}
                  </td>
                </tr>
              ))}
              {data.timeline.length === 0 && (
                <tr><td colSpan={6} className="empty">No activity recorded.</td></tr>
              )}
            </tbody>
          </table>
        </div>
        <Pager pager={pager} noun="record" />
      </section>
    </>
  )
}

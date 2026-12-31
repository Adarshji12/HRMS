import { useMemo, useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import '../../../styles/attendance.css'
import { api } from '../../../lib/api'
import { useQuery } from '../../../lib/useQuery'
import { canViewTeam, useAuth } from '../../../lib/auth'
import { clockTime } from '../../../lib/format'
import { Empty, EmptyState, ErrorNote, Identity, Loading, StatTile } from '../../../components/ui'
import {
  DayDetail,
  DayFlags,
  hm,
  longDate,
  orgToday,
  STATUS,
  StatusPill,
  type AttendanceDay,
  type AttendanceStatus,
  type LateSummary,
} from './MyAttendance'
import { ColumnSettings, useColumns, type ColumnDef } from '../../../components/ViewSettings'
import { Pager, usePaged } from '../../../components/Pager'
import { Dialog } from '../../crm/parts'
import { IconFilter, IconSearch } from '../../../components/Icons'
import {
  canApproveRegularization,
  DayRegularization,
  RegularizationQueue,
  type RegRequest,
} from './regularization'

type Panel = 'muster' | 'late' | 'corrections'

type MusterColumn = ColumnDef & {
  td: (row: AttendanceDay, ctx: { timezone: string | undefined; onOpen: (userId: string, name: string) => void }) => ReactNode
  className?: string
  thClass?: string
}

const WORK_MODE_LABEL: Record<string, string> = {
  office: 'Office',
  work_from_home: 'Work from home',
  on_duty: 'On duty',
}

const MUSTER_COLUMNS: MusterColumn[] = [
  { key: 'employee', label: 'Employee', locked: true, td: (row, ctx) => (
    <Identity
      name={row.user_name ?? 'Unnamed'}
      small
      meta={
        row.user_id ? (
          <button
            className="link-btn"
            onClick={() => ctx.onOpen(row.user_id!, row.user_name ?? 'Employee')}
          >
            Monthly
          </button>
        ) : null
      }
    />
  ) },
  { key: 'shift', label: 'Shift', className: 'muted-sm', td: (row) => (
    row.shift_name ? (
      <>
        {row.shift_name}
        <div className="muted-sm">
          {row.shift_start_time} – {row.shift_end_time}
        </div>
      </>
    ) : (
      'Unassigned'
    )
  ) },
  { key: 'in', label: 'In', td: (row, ctx) => clockTime(row.check_in_at, ctx.timezone) },
  { key: 'out', label: 'Out', td: (row, ctx) => clockTime(row.check_out_at, ctx.timezone) },
  { key: 'worked', label: 'Worked', className: 'num', thClass: 'num', td: (row) => <b>{hm(row.worked_minutes)}</b> },
  { key: 'status', label: 'Status', td: (row) => <StatusPill status={row.status} /> },
  { key: 'flags', label: 'Flags', td: (row) => <DayFlags day={row} /> },
  { key: 'work_mode', label: 'Work mode', initial: false, td: (row) => (row.work_mode ? WORK_MODE_LABEL[row.work_mode] ?? row.work_mode : '—') },
  { key: 'late', label: 'Late by', initial: false, className: 'num', thClass: 'num', td: (row) => (row.is_late ? hm(row.late_minutes) : '—') },
  { key: 'early_out', label: 'Early out by', initial: false, className: 'num', thClass: 'num', td: (row) => (row.is_early_out ? hm(row.early_out_minutes) : '—') },
  { key: 'note', label: 'Note', initial: false, className: 'muted-sm', td: (row) => row.note || '—' },
]

export default function TeamAttendance() {
  const { user, organization } = useAuth()
  const tz = organization?.timezone
  const today = orgToday(tz)
  const [day, setDay] = useState(today)
  // Tiles on the HR dashboard arrive here with ?status=present or ?status=on_leave.
  const [urlParams] = useSearchParams()
  const [status, setStatus] = useState(urlParams.get('status') ?? '')
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [q, setQ] = useState('')
  const [subject, setSubject] = useState<{ id: string; name: string } | null>(null)
  const [panel, setPanel] = useState<Panel>('muster')

  /* `can_approve_regularization` restricts rather than grants, so absent means
     not-restricted. The server gates the queue on this flag *and* on the team
     role — D-002 kept it separate from `can_approve_leave` because the lead who
     signs off "you were in the office at 09:15" is routinely not the person who
     signs off "you may take nine days off". Only one of those spends a balance,
     and only one rewrites the record payroll reads. */
  const mayDecide = canApproveRegularization(user)

  /* The rail and the route already hide this from an employee. Kept here so a
     bookmark lands on an explanation rather than an empty table: the endpoint
     is TeamViewer-only and would 403. */
  if (!canViewTeam(user)) {
    return (
      <EmptyState
        title="Team attendance is for managers"
        body="You can see your own punches and calendar on My attendance."
      />
    )
  }

  /* One toolbar, no page title (the tab names the page): find on the left, the Muster / Corrections switch on the right.
     On Muster it sits under the day's tiles; Muster places it. */
  const toolbar = !subject && (
        <div className="ta-toolbar">
          <div className="ta-tools-left">
            {panel === 'muster' && (
              <>
                <label className="ta-search">
                  <IconSearch size={15} />
                  <input
                    type="search"
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                    placeholder="Search name…"
                    aria-label="Search people"
                  />
                </label>
                <button type="button" className={`btn ta-filter${filtersOpen ? ' is-on' : ''}`} onClick={() => setFiltersOpen(true)}>
                  <IconFilter size={14} /> Filters{(day !== today || status) && <span className="ts-count">{(day !== today ? 1 : 0) + (status ? 1 : 0)}</span>}
                </button>
              </>
            )}
          </div>
          <div className="ts-toggle">
            <button
              className={`ts-toggle-btn${panel === 'muster' ? ' ts-toggle-on' : ''}`}
              onClick={() => setPanel('muster')}
            >
              Muster
            </button>
            <button
              className={`ts-toggle-btn${panel === 'late' ? ' ts-toggle-on' : ''}`}
              onClick={() => setPanel('late')}
            >
              Month
            </button>
            {mayDecide && (
              <button
                className={`ts-toggle-btn${panel === 'corrections' ? ' ts-toggle-on' : ''}`}
                onClick={() => setPanel('corrections')}
              >
                Corrections
              </button>
            )}
          </div>
        </div>
  )

  /* Each panel puts the toolbar in its own card head, so the page is one card, not two. */
  return (
    <div>
      {mayDecide && panel === 'corrections' && !subject ? (
        <RegularizationQueue timeZone={tz} toolbar={toolbar} />
      ) : panel === 'late' && !subject ? (
        <LateMonth today={today} toolbar={toolbar} onOpen={(id, name) => setSubject({ id, name })} />
      ) : subject ? (
        <PersonHistory
          userId={subject.id}
          name={subject.name}
          end={day}
          timezone={tz}
          mayFileOnBehalf={mayDecide}
          onBack={() => setSubject(null)}
        />
      ) : (
        <>
          {filtersOpen && (
            <Dialog title="Filters" onClose={() => setFiltersOpen(false)}
              footer={<>
                <button type="button" className="btn" onClick={() => setFiltersOpen(false)}>Close</button>
                <button type="button" className="btn" onClick={() => { setDay(today); setStatus(''); setFiltersOpen(false) }}>Reset</button>
                <button type="button" className="btn btn-primary" onClick={() => setFiltersOpen(false)}>Apply</button>
              </>}>
              <div style={{ display: 'grid', gap: 14, padding: '4px 22px 10px' }}>
                <label style={{ display: 'grid', gap: 6, fontWeight: 600, fontSize: 13 }}>Date
                  <span className="att-cal-nav">
                    <input type="date" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} aria-label="Day" />
                    <button type="button" className="btn btn-sm" onClick={() => setDay(today)} disabled={day === today}>Today</button>
                  </span>
                </label>
                <label style={{ display: 'grid', gap: 6, fontWeight: 600, fontSize: 13 }}>Status
                  <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
                    <option value="">All statuses</option>
                    {(Object.keys(STATUS) as AttendanceStatus[]).map((key) => (
                      <option key={key} value={key}>{STATUS[key].label}</option>
                    ))}
                  </select>
                </label>
              </div>
            </Dialog>
          )}

          <Muster
            day={day}
            today={today}
            status={status}
            q={q}
            timezone={tz}
            toolbar={toolbar}
            onOpen={(id, name) => setSubject({ id, name })}
          />
        </>
      )}
    </div>
  )
}

/* ------------------------------------------------------------------ late -- */

const days = (milli: number | null | undefined) => (milli == null ? '—' : `${milli / 1000}`)

function LateMonth({ today, toolbar, onOpen }: { today: string; toolbar: ReactNode; onOpen: (id: string, name: string) => void }) {
  const [month, setMonth] = useState(today.slice(0, 7))
  const [y, m] = month.split('-').map(Number)
  const { data, error, loading, refetching } = useQuery<LateSummary>(`att-team-late:${month}`, () =>
    api.get<LateSummary>(`/attendance/late-summary?team=true&year=${y}&month=${m}`),
  )
  const anyOn = Boolean(data && (data.enabled || data.absence_enabled))
  const sum = (a: number | null, b: number | null) => (a == null && b == null ? null : (a ?? 0) + (b ?? 0))
  const { pageRows: lateRows, pager: latePager } = usePaged(data?.rows, month)
  // The month's totals across everyone, for the tiles above the table (same look as Muster).
  const totals = useMemo(() => {
    const t = { absent: 0, half: 0, missing: 0, late: 0, deduction: 0 }
    for (const r of data?.rows ?? []) {
      t.absent += r.absent_days
      t.half += r.half_days
      t.missing += r.missing_punch_days
      t.late += r.late_count
      t.deduction += r.penalty_milli_days + r.attendance_penalty_milli_days
    }
    return t
  }, [data])

  return (
    <>
    {data && anyOn && (
      <div className="grid grid-tiles ms-tiles" style={{ marginBottom: 12 }}>
        <StatTile label="Employees" value={String(data.rows.length)} meta={new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })} />
        {data.absence_enabled && <StatTile label="Absent" value={String(totals.absent)} accent={totals.absent ? 'var(--status-critical)' : undefined} />}
        {data.absence_enabled && <StatTile label="Half day" value={String(totals.half)} />}
        {data.absence_enabled && <StatTile label="No check-out" value={String(totals.missing)} />}
        {data.enabled && <StatTile label="Late / early" value={String(totals.late)} accent={totals.late ? 'var(--status-warn)' : undefined} />}
        <StatTile label="Deduction (days)" value={days(totals.deduction)} accent={totals.deduction ? 'var(--status-critical)' : undefined} />
      </div>
    )}
    <section className="card ms-card">
      <div className="card-head ms-head">
        <h2 className="card-title">Month summary</h2>
        <input className="ms-month" type="month" value={month} max={today.slice(0, 7)} onChange={(e) => e.target.value && setMonth(e.target.value)} aria-label="Month" />
        <div className="ms-head-bar">{toolbar}</div>
      </div>
      {error && <ErrorNote>{error}</ErrorNote>}
      {loading && !data && <Loading />}
      {data && !anyOn && <Empty>Deductions are off. Switch them on in Attendance settings → Late rule / Absent / half day.</Empty>}
      {data && anyOn && (
        <div className={`table-wrap${refetching ? ' refetching' : ''}`}>
          <table>
            <thead>
              <tr>
                <th>Employee</th>
                {data.absence_enabled && <th className="num">Absent</th>}
                {data.absence_enabled && <th className="num">Half day</th>}
                {data.absence_enabled && <th className="num">No check-out</th>}
                {data.enabled && <th className="num">Late / early</th>}
                <th className="num">Deduction (days)</th>
                <th className="num">From leave</th>
                <th className="num">Loss of pay</th>
              </tr>
            </thead>
            <tbody>
              {lateRows.map((row) => {
                const total = row.penalty_milli_days + row.attendance_penalty_milli_days
                return (
                  <tr key={row.user_id} className="clickable" onClick={() => onOpen(row.user_id, row.user_name ?? '')}>
                    <td><Identity name={row.user_name ?? '—'} /></td>
                    {data.absence_enabled && <td className="num">{row.absent_days}</td>}
                    {data.absence_enabled && <td className="num">{row.half_days}</td>}
                    {data.absence_enabled && <td className="num">{row.missing_punch_days}</td>}
                    {data.enabled && <td className="num">{row.late_count} / {row.free_count}</td>}
                    <td className="num">{total > 0 ? <b style={{ color: 'var(--status-critical)' }}>{days(total)}</b> : '0'}</td>
                    <td className="num">{days(sum(row.booked_from_leave_milli_days, row.attendance_from_leave_milli_days))}</td>
                    <td className="num">{days(sum(row.booked_lop_milli_days, row.attendance_lop_milli_days))}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {data && anyOn && <Pager pager={latePager} noun="employee" />}
    </section>
    </>
  )
}

/* ---------------------------------------------------------------- muster -- */

function Muster({
  day,
  today,
  status,
  q,
  timezone,
  toolbar,
  onOpen,
}: {
  day: string
  today: string
  status: string
  q: string
  timezone: string | undefined
  toolbar: ReactNode
  onOpen: (userId: string, name: string) => void
}) {
  const columns = useColumns('attendance-muster', MUSTER_COLUMNS)
  const { data, error, loading, refetching } = useQuery<AttendanceDay[]>(`att-team:${day}`, () =>
    api.get<AttendanceDay[]>(`/attendance/team?start=${day}&end=${day}&everyone=true`),
  )

  const counts = useMemo(() => {
    const out: Record<string, number> = {}
    let late = 0
    let missing = 0
    let worked = 0
    for (const row of data ?? []) {
      out[row.status] = (out[row.status] ?? 0) + 1
      if (row.is_late) late += 1
      if (row.is_missing_punch) missing += 1
      worked += row.worked_minutes
    }
    return { out, late, missing, worked }
  }, [data])

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return (data ?? [])
      .filter((row) => (status ? row.status === status : true))
      .filter((row) => (needle ? (row.user_name ?? '').toLowerCase().includes(needle) : true))
      .sort((a, b) => (a.user_name ?? '').localeCompare(b.user_name ?? ''))
  }, [data, status, q])
  const { pageRows, pager } = usePaged(rows, `${day}|${status}|${q}`)

  if (error) return <>{toolbar}<ErrorNote>{error}</ErrorNote></>
  if (loading && !data) return <>{toolbar}<Loading /></>
  if (!data) return <>{toolbar}</>

  return (
    <div className={refetching ? 'refetching' : undefined}>
      <div className="grid grid-tiles ms-tiles" style={{ marginBottom: 12 }}>
        <StatTile label="Records" value={String(data.length)} meta={longDate(day)} />
        <StatTile label="Present" value={String(counts.out.present ?? 0)} accent="var(--status-good)" />
        <StatTile
          label="Absent"
          value={String(counts.out.absent ?? 0)}
          accent={counts.out.absent ? 'var(--status-critical)' : undefined}
        />
        <StatTile label="Half day / leave" value={`${counts.out.half_day ?? 0} / ${counts.out.on_leave ?? 0}`} />
        <StatTile
          label="Late"
          value={String(counts.late)}
          meta={counts.missing ? `${counts.missing} with no check-out` : undefined}
          accent={counts.late ? 'var(--status-warn)' : undefined}
        />
      </div>

      {/* Search, filters and the Muster / Month switch share the muster's own head: one card, not two. */}
      <section className="card ms-card">
        <div className="card-head ms-head">
          <div className="ms-head-bar">{toolbar}</div>
          <div className="att-req-tools">
          {counts.worked > 0 && <span className="ms-chip">{hm(counts.worked)} worked</span>}
          <ColumnSettings defs={MUSTER_COLUMNS} order={columns.pref.order} hidden={columns.pref.hidden}
                          onSave={columns.save} onReset={columns.reset} />
          </div>
        </div>


        {data.length === 0 ? (
          <EmptyState
            title="No attendance for this day"
            body={
              day >= today
                ? 'Nobody in your team has punched yet today, and the nightly job has not classified the day.'
                : 'Nobody in your reporting line has a record on this date. If that is wrong, an administrator can re-run the classification for the range from Attendance settings.'
            }
          />
        ) : rows.length === 0 ? (
          <Empty>No one matches that filter.</Empty>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  {columns.visible.map((col) => (
                    <th key={col.key} className={(col as MusterColumn).thClass}>{col.label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {pageRows.map((row) => (
                  <tr key={row.user_id ?? row.date}>
                    {columns.visible.map((col) => (
                      <td key={col.key} className={(col as MusterColumn).className}>
                        {(col as MusterColumn).td(row, { timezone, onOpen })}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data.length > 0 && <Pager pager={pager} noun="employee" />}
      </section>
    </div>
  )
}

/* -------------------------------------------------------- person history -- */

function PersonHistory({
  userId,
  name,
  end,
  timezone,
  mayFileOnBehalf,
  onBack,
}: {
  userId: string
  name: string
  end: string
  timezone: string | undefined
  /** D-008: filing for somebody who has no laptop is a real requirement, and it
      is a *separate*, permission-gated endpoint with the subject in the path —
      never an optional `user_id` on the ordinary submit body. */
  mayFileOnBehalf: boolean
  onBack: () => void
}) {
  const { user } = useAuth()
  const [ym, setYm] = useState(() => ({ y: Number(end.slice(0, 4)), m: Number(end.slice(5, 7)) }))
  const [open, setOpen] = useState<string | null>(null)
  const { data: month, error, loading, refetching, reload } = useQuery<PersonMonth>(
    `att-team-month:${userId}:${ym.y}-${ym.m}`,
    () => api.get<PersonMonth>(`/attendance/team/month?user_id=${userId}&year=${ym.y}&month=${ym.m}`),
  )
  const data = month?.days

  /* Same endpoint as the employee's own history, with the subject named. The
     hierarchy service scopes it exactly as it scopes the review queue: an
     employee passing somebody else's id gets a 403, not a filtered empty list,
     so there is nothing here that could quietly widen. */
  const regQ = useQuery<RegRequest[]>(`att-team-person-reg:${userId}`, () =>
    api.get<RegRequest[]>(`/regularization?user_id=${userId}`),
  )

  const openDay = open ? (data ?? []).find((row) => row.date === open) ?? null : null
  const step = (by: number) => {
    setOpen(null)
    setYm(({ y, m }) => {
      const t = y * 12 + (m - 1) + by
      return { y: Math.floor(t / 12), m: (t % 12) + 1 }
    })
  }
  const years = useMemo(() => {
    const now = Number(end.slice(0, 4))
    const from = Math.min(Number((month?.joined_on ?? end).slice(0, 4)), ym.y, now - 1)
    return Array.from({ length: now + 1 - from + 1 }, (_, i) => from + i)
  }, [end, month?.joined_on, ym.y])

  const totals = useMemo(() => {
    let worked = 0
    let late = 0
    let lateMinutes = 0
    let missing = 0
    let present = 0
    for (const row of data ?? []) {
      worked += row.worked_minutes
      if (row.is_late) {
        late += 1
        lateMinutes += row.late_minutes
      }
      if (row.is_missing_punch) missing += 1
      if (row.status === 'present') present += 1
    }
    return { worked, late, lateMinutes, missing, present }
  }, [data])

  return (
    <div className="tap">
      <div className="tap-head">
        <button className="btn btn-sm" onClick={onBack} aria-label="Back to the muster" title="Back to the muster">
          ←
        </button>
        <span className="tap-avatar" aria-hidden>{name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase()}</span>
        <div className="tap-who">
          <h2>{name}</h2>
          <span>{month?.employee_code ?? ''}{month?.joined_on ? `${month.employee_code ? ' · ' : ''}Joined ${shortDay(month.joined_on)}` : ''}</span>
        </div>
        {month && data && (
          <div className="tap-kpis">
            <div className="tap-kpi"><span>Present</span><b style={{ color: 'var(--status-good)' }}>{totals.present}</b></div>
            <div className="tap-kpi"><span>Worked</span><b>{hm(totals.worked)}</b></div>
            <div className="tap-kpi">
              <span>Late</span>
              <b style={totals.late ? { color: 'var(--status-warn)' } : undefined}>{totals.late}</b>
              {totals.late > 0 && <small>{hm(totals.lateMinutes)}</small>}
            </div>
            <div className="tap-kpi">
              <span>Missing check-out</span>
              <b style={totals.missing ? { color: 'var(--status-critical)' } : undefined}>{totals.missing}</b>
            </div>
          </div>
        )}
      </div>

      {error && <ErrorNote>{error}</ErrorNote>}
      {loading && !month && <Loading />}

      {month && data && (
        <div className={refetching ? 'refetching' : undefined}>
          <section className="card">
            <div className="amg-bar">
              <h3 className="tap-sec-title">Monthly attendance</h3>
              <button className="btn btn-sm amg-step" onClick={() => step(-1)} aria-label="Previous month">‹</button>
              <select value={ym.m} onChange={(e) => { setOpen(null); setYm({ ...ym, m: Number(e.target.value) }) }} aria-label="Month">
                {MONTHS.map((label, i) => <option key={label} value={i + 1}>{label}</option>)}
              </select>
              <select value={ym.y} onChange={(e) => { setOpen(null); setYm({ ...ym, y: Number(e.target.value) }) }} aria-label="Year">
                {years.map((y) => <option key={y} value={y}>{y}</option>)}
              </select>
              <button className="btn btn-sm amg-step" onClick={() => step(1)} aria-label="Next month">›</button>
            </div>

            <MonthGrid month={month} year={ym.y} mon={ym.m} name={name} open={open} onPick={(d) => setOpen(open === d ? null : d)} />

            {open && (
              <>
                {regQ.error && <ErrorNote>{regQ.error}</ErrorNote>}
                {openDay ? (
                  <DayDetail day={openDay} timezone={timezone} onClose={() => setOpen(null)}>
                    <DayRegularization
                      key={open}
                      date={open}
                      day={openDay}
                      timeZone={timezone}
                      requests={regQ.data}
                      onFiled={() => {
                        regQ.reload()
                        reload()
                      }}
                      canFile={mayFileOnBehalf}
                      /* Filing about yourself goes through the ordinary
                         endpoint even when you hold the flag: the on-behalf
                         path exists to record that somebody else asked, and
                         routing a self-filed request through it would make the
                         audit row say so falsely. */
                      onBehalf={userId === user?.id ? null : { userId, name }}
                    />
                  </DayDetail>
                ) : null}
              </>
            )}
          </section>

          {data.length > 0 && (
            <section className="card tap-log">
              <div className="tap-log-head">
                <h3 className="tap-sec-title">Daily log</h3>
                <span className="ms-chip">{data.length} days</span>
              </div>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Shift</th>
                      <th>In</th>
                      <th>Out</th>
                      <th className="num">Worked</th>
                      <th>Status</th>
                      <th>Flags</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...data].reverse().map((row) => (
                      <tr key={row.date}>
                        <td>
                          <button className="link-btn" onClick={() => setOpen(open === row.date ? null : row.date)}>
                            {longDate(row.date)}
                          </button>
                        </td>
                        <td className="muted-sm">{row.shift_name ?? 'Unassigned'}</td>
                        <td>{clockTime(row.check_in_at, timezone)}</td>
                        <td>{clockTime(row.check_out_at, timezone)}</td>
                        <td className="num"><b>{hm(row.worked_minutes)}</b></td>
                        <td><StatusPill status={row.status} /></td>
                        <td><DayFlags day={row} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  )
}

interface PersonMonth {
  user_id: string
  user_name: string | null
  employee_code: string | null
  joined_on: string | null
  today: string
  days: AttendanceDay[]
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const WEEKDAY = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa']

/** The letter and colour of one day box. Work from home is a present day with that work mode. */
function cellOf(row: AttendanceDay): { cls: string; letter: string } {
  if (row.status === 'present') return row.work_mode === 'work_from_home' ? { cls: 'wfh', letter: 'W' } : { cls: 'p', letter: 'P' }
  if (row.status === 'absent') return { cls: 'a', letter: 'A' }
  if (row.status === 'half_day') return { cls: 'hd', letter: 'HD' }
  if (row.status === 'on_leave') return { cls: 'l', letter: 'L' }
  if (row.status === 'holiday') return { cls: 'h', letter: 'H' }
  return { cls: 'wo', letter: '' }
}

function MonthGrid({ month, year, mon, name, open, onPick }: {
  month: PersonMonth
  year: number
  mon: number
  name: string
  open: string | null
  onPick: (day: string) => void
}) {
  const count = new Date(year, mon, 0).getDate()
  const byDate = new Map(month.days.map((d) => [d.date, d]))
  const pad = (n: number) => String(n).padStart(2, '0')
  const t = { p: 0, a: 0, hd: 0, l: 0, payable: 0 }
  for (const d of month.days) {
    if (d.status === 'present') { t.p += 1; t.payable += 1 }
    else if (d.status === 'absent') t.a += 1
    else if (d.status === 'half_day') { t.hd += 1; t.payable += 0.5 }
    else if (d.status === 'on_leave') { t.l += 1; t.payable += 1 }
    else t.payable += 1
  }
  const worked = month.days.reduce((s, d) => s + d.worked_minutes, 0)
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase()

  return (
    <>
      <div className="table-wrap amg-wrap">
        <table className="amg">
          <thead>
            <tr>
              <th className="amg-emp">Employee</th>
              {Array.from({ length: count }, (_, i) => {
                const wd = new Date(year, mon - 1, i + 1).getDay()
                return (
                  <th key={i} className={wd === 0 || wd === 6 ? 'amg-we' : undefined}>
                    {i + 1}<small>{WEEKDAY[wd]}</small>
                  </th>
                )
              })}
              <th className="amg-n">P</th>
              <th className="amg-n">A</th>
              <th className="amg-n">HD</th>
              <th className="amg-n">L</th>
              <th className="amg-pay">Payable</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className="amg-emp">
                <span className="amg-who">
                  <span className="amg-av">{initials}</span>
                  <span>
                    <b>{name}</b>
                    {month.employee_code && <small>{month.employee_code}</small>}
                  </span>
                </span>
              </td>
              {Array.from({ length: count }, (_, i) => {
                const iso = `${year}-${pad(mon)}-${pad(i + 1)}`
                const wd = new Date(year, mon - 1, i + 1).getDay()
                const row = byDate.get(iso)
                const we = wd === 0 || wd === 6 ? ' amg-we' : ''
                if (!row) {
                  const before = month.joined_on != null && iso < month.joined_on
                  return (
                    <td key={iso} className={we.trim() || undefined}>
                      <span className={`amg-box ${before ? 'is-none' : 'is-future'}`} title={before ? 'Not employed' : undefined} />
                    </td>
                  )
                }
                const c = cellOf(row)
                return (
                  <td key={iso} className={we.trim() || undefined}>
                    <button
                      type="button"
                      className={`amg-box is-${c.cls}${open === iso ? ' is-open' : ''}${row.is_late ? ' is-late' : ''}`}
                      title={`${longDate(iso)} · ${STATUS[row.status]?.label ?? row.status}`}
                      onClick={() => onPick(iso)}
                    >
                      {c.letter}
                    </button>
                  </td>
                )
              })}
              <td className="amg-n" style={{ color: 'var(--status-good)' }}>{t.p}</td>
              <td className="amg-n" style={{ color: 'var(--status-critical)' }}>{t.a}</td>
              <td className="amg-n">{t.hd}</td>
              <td className="amg-n">{t.l}</td>
              <td className="amg-pay"><b>{t.payable}</b><small>{worked ? hm(worked) : '—'}</small></td>
            </tr>
          </tbody>
        </table>
      </div>
      <div className="amg-legend">
        <span><i className="is-p" />Present</span>
        <span><i className="is-hd" />Half Day</span>
        <span><i className="is-wfh" />Work From Home</span>
        <span><i className="is-l" />On Leave</span>
        <span><i className="is-a" />Absent</span>
        <span><i className="is-wo" />Week Off</span>
        <span><i className="is-h" />Holiday</span>
        <span><i className="is-none" />Not employed</span>
      </div>
    </>
  )
}

const shortDay = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })

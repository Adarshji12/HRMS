import { useMemo, useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import '../../../styles/attendance.css'
import { api } from '../../../lib/api'
import { useQuery } from '../../../lib/useQuery'
import { canViewTeam, useAuth } from '../../../lib/auth'
import { clockTime } from '../../../lib/format'
import { Empty, EmptyState, ErrorNote, Identity, Loading, StatTile } from '../../../components/ui'
import {
  addDays,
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
import { Dialog } from '../../crm/parts'
import { IconFilter, IconSearch } from '../../../components/Icons'
import {
  canApproveRegularization,
  DayRegularization,
  RegularizationQueue,
  type RegRequest,
} from './regularization'

/** How far back the per-person drill-down reaches. */
const DETAIL_DAYS = 30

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
            Last {DETAIL_DAYS} days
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

  return (
    <div>
      {/* One toolbar, no page title (the tab names the page): find on the left, the Muster / Corrections switch on the right. */}
      {!subject && (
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
      )}

      {mayDecide && panel === 'corrections' && !subject ? (
        <RegularizationQueue timeZone={tz} />
      ) : panel === 'late' && !subject ? (
        <LateMonth today={today} onOpen={(id, name) => setSubject({ id, name })} />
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
            onOpen={(id, name) => setSubject({ id, name })}
          />
        </>
      )}
    </div>
  )
}

/* ------------------------------------------------------------------ late -- */

const days = (milli: number | null | undefined) => (milli == null ? '—' : `${milli / 1000}`)

function LateMonth({ today, onOpen }: { today: string; onOpen: (id: string, name: string) => void }) {
  const [month, setMonth] = useState(today.slice(0, 7))
  const [y, m] = month.split('-').map(Number)
  const { data, error, loading, refetching } = useQuery<LateSummary>(`att-team-late:${month}`, () =>
    api.get<LateSummary>(`/attendance/late-summary?team=true&year=${y}&month=${m}`),
  )
  const anyOn = Boolean(data && (data.enabled || data.absence_enabled))
  const sum = (a: number | null, b: number | null) => (a == null && b == null ? null : (a ?? 0) + (b ?? 0))

  return (
    <section className="card">
      <div className="card-head">
        <h2 className="card-title">Month summary</h2>
        <input type="month" value={month} max={today.slice(0, 7)} onChange={(e) => e.target.value && setMonth(e.target.value)} aria-label="Month" />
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
              {data.rows.map((row) => {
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
    </section>
  )
}

/* ---------------------------------------------------------------- muster -- */

function Muster({
  day,
  today,
  status,
  q,
  timezone,
  onOpen,
}: {
  day: string
  today: string
  status: string
  q: string
  timezone: string | undefined
  onOpen: (userId: string, name: string) => void
}) {
  const columns = useColumns('attendance-muster', MUSTER_COLUMNS)
  const { data, error, loading, refetching } = useQuery<AttendanceDay[]>(`att-team:${day}`, () =>
    api.get<AttendanceDay[]>(`/attendance/team?start=${day}&end=${day}`),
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

  if (error) return <ErrorNote>{error}</ErrorNote>
  if (loading && !data) return <Loading />
  if (!data) return null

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

      <section className="card ms-card">
        <div className="card-head">
          <div className="ms-title">
            <h2 className="card-title">Muster</h2>
            {counts.worked > 0 && <span className="ms-chip">{hm(counts.worked)} worked</span>}
          </div>
          <div className="att-req-tools">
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
                {rows.map((row) => (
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
  const start = addDays(end, -(DETAIL_DAYS - 1))
  const [open, setOpen] = useState<string | null>(null)
  const { data, error, loading, refetching, reload } = useQuery<AttendanceDay[]>(
    `att-team-person:${userId}:${end}`,
    () =>
      api.get<AttendanceDay[]>(
        `/attendance/team?user_id=${userId}&start=${start}&end=${end}`,
      ),
  )

  /* Same endpoint as the employee's own history, with the subject named. The
     hierarchy service scopes it exactly as it scopes the review queue: an
     employee passing somebody else's id gets a 403, not a filtered empty list,
     so there is nothing here that could quietly widen. */
  const regQ = useQuery<RegRequest[]>(`att-team-person-reg:${userId}`, () =>
    api.get<RegRequest[]>(`/regularization?user_id=${userId}`),
  )

  const openDay = open ? (data ?? []).find((row) => row.date === open) ?? null : null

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
          <span>{shortDay(start)} – {shortDay(end)}</span>
        </div>
      </div>

      {error && <ErrorNote>{error}</ErrorNote>}
      {loading && !data && <Loading />}

      {data && (
        <div className={refetching ? 'refetching' : undefined}>
          <div className="grid grid-tiles ms-tiles tap-tiles">
            <StatTile label="Present" value={String(totals.present)} accent="var(--status-good)" />
            <StatTile label="Worked" value={hm(totals.worked)} />
            <StatTile
              label="Late"
              value={String(totals.late)}
              meta={totals.late ? `${hm(totals.lateMinutes)} in total` : 'never late'}
              accent={totals.late ? 'var(--status-warn)' : undefined}
            />
            <StatTile
              label="Missing check-out"
              value={String(totals.missing)}
              accent={totals.missing ? 'var(--status-critical)' : undefined}
            />
          </div>

          <section className="card">
            <div className="card-head">
              <h2 className="card-title">Last {DETAIL_DAYS} days</h2>
            </div>
            {data.length === 0 ? (
              <EmptyState
                title="No records in this window"
                body="Either this person has not punched in the last thirty days, or they have moved out of your reporting line."
              />
            ) : (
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
                          <button
                            className="link-btn"
                            onClick={() => setOpen(open === row.date ? null : row.date)}
                          >
                            {longDate(row.date)}
                          </button>
                        </td>
                        <td className="muted-sm">{row.shift_name ?? 'Unassigned'}</td>
                        <td>{clockTime(row.check_in_at, timezone)}</td>
                        <td>{clockTime(row.check_out_at, timezone)}</td>
                        <td className="num">
                          <b>{hm(row.worked_minutes)}</b>
                        </td>
                        <td>
                          <StatusPill status={row.status} />
                        </td>
                        <td>
                          <DayFlags day={row} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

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
        </div>
      )}
    </div>
  )
}

const shortDay = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })

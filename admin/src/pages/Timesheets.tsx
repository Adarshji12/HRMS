import { Fragment, useState, type FormEvent, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import '../styles/timesheets.css'
import { api } from '../lib/api'
import { useQuery } from '../lib/useQuery'
import { useAuth } from '../lib/auth'
import { todayISO } from '../lib/format'
import type { Project } from '../lib/types'
import { Loading, ErrorNote } from '../components/ui'
import { RowMenu } from '../components/RowMenu'
import { IconAlert, IconCalendar, IconCheck, IconChevronRight, IconClock, IconPlus, IconStar, IconTrash } from '../components/Icons'
import { ExportButton } from '../components/ExportButton'
import { Pager, usePaged } from '../components/Pager'
import {
  ColumnSettings, FieldSettings, useColumns, useFieldModes,
  type ColumnDef, type FieldDef, type FieldSection,
} from '../components/ViewSettings'

type Period = 'daily' | 'weekly' | 'monthly'

interface DayRow {
  date: string
  weekday: string
  is_working_day: boolean
  tracked_minutes: number
  entered_minutes: number
  worked_minutes: number
  active_minutes: number
  idle_minutes: number
  billable_minutes: number
  non_billable_minutes: number
  expected_minutes: number
  overtime_minutes: number
  shortfall_minutes: number
  first_activity: string | null
  last_activity: string | null
}

interface Totals {
  tracked_minutes: number
  entered_minutes: number
  worked_minutes: number
  active_minutes: number
  idle_minutes: number
  billable_minutes: number
  non_billable_minutes: number
  expected_minutes: number
  overtime_minutes: number
  shortfall_minutes: number
  days_worked: number
  working_days: number
}

interface Approval {
  id?: string
  status: 'draft' | 'submitted' | 'approved' | 'rejected'
  submitted_at?: string | null
  reviewed_at?: string | null
  note?: string | null
  approved_worked_minutes?: number
  approved_overtime_minutes?: number
}

interface Entry {
  id: string
  entry_date: string
  minutes: number
  project_id: string | null
  project_name: string | null
  description: string | null
  is_billable: boolean
  source: string
}

interface Sheet {
  user_id: string
  full_name: string
  period_type: Period
  period_start: string
  period_end: string
  timezone: string
  days: DayRow[]
  totals: Totals
  approval: Approval
  entries: Entry[]
  can_edit: boolean
  can_review: boolean
}

interface TeamSheet {
  period_start: string
  period_end: string
  rows: Array<{ user_id: string; full_name: string; email: string; totals: Totals; approval: Approval }>
  totals: Record<string, number>
  pending_approvals: number
}

/** Minutes → "7h 30m". Never a decimal — payroll reads this, not a chart. */
export function hm(minutes: number): string {
  const m = Math.max(0, Math.round(minutes))
  if (m === 0) return '—'
  const hours = Math.floor(m / 60)
  const h = hours.toLocaleString('en-IN')
  const rest = m % 60
  if (hours === 0) return `${rest}m`
  if (rest === 0) return `${h}h`
  return `${h}h ${rest}m`
}

function shiftPeriod(iso: string, period: Period, direction: -1 | 1): string {
  const d = new Date(`${iso}T12:00:00`)
  if (period === 'daily') d.setDate(d.getDate() + direction)
  else if (period === 'weekly') d.setDate(d.getDate() + 7 * direction)
  else d.setMonth(d.getMonth() + direction)
  return d.toISOString().slice(0, 10)
}

const STATUS_TEXT: Record<Approval['status'], string> = {
  draft: 'Draft',
  submitted: 'Awaiting approval',
  approved: 'Approved',
  rejected: 'Changes requested',
}

export function ApprovalPill({ status }: { status: Approval['status'] }) {
  return <span className={`ts-pill ts-${status}`}>{STATUS_TEXT[status]}</span>
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** "2026-12-28" → "28 Dec 2026" (year left off when it is not wanted). */
function niceDate(iso: string, withYear = true): string {
  const [y, m, d] = iso.split('-').map(Number)
  return `${d} ${MONTHS[(m || 1) - 1]}${withYear ? ` ${y}` : ''}`
}
function periodLabel(start: string, end: string): string {
  if (start === end) return niceDate(start)
  return `${niceDate(start, start.slice(0, 4) !== end.slice(0, 4))} – ${niceDate(end)}`
}
/** "AMAN CHOURASIA" → "Aman Chourasia"; names typed in mixed case are left alone. */
export function displayName(name: string): string {
  if (name !== name.toUpperCase()) return name
  return name.toLowerCase().replace(/(^|[\s.'-])(\p{L})/gu, (_m, a: string, b: string) => a + b.toUpperCase())
}
export const initials = (name: string) =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?'
/** Summary cards read better with "0h" than a dash. */
const hm0 = (minutes: number) => (Math.round(minutes) > 0 ? hm(minutes) : '0h')
const pctOf = (part: number, whole: number) => (whole > 0 ? Math.min(100, Math.round((part / whole) * 100)) : 0)

export function Kpi({ tone, icon, label, value, meta, bar }: {
  tone: string; icon: ReactNode; label: string; value: string; meta?: ReactNode; bar?: number
}) {
  return (
    <div className={`ts-kpi tone-${tone}`}>
      <div className="ts-kpi-head">
        <span className="ts-kpi-icon" aria-hidden>{icon}</span>
        <span className="ts-kpi-label">{label}</span>
      </div>
      <div className="ts-kpi-value">{value}</div>
      {bar !== undefined && (
        <div className="ts-kpi-bar" role="progressbar" aria-valuenow={bar} aria-valuemin={0} aria-valuemax={100}>
          <i style={{ width: `${bar}%` }} />
        </div>
      )}
      {meta && <div className="ts-kpi-meta">{meta}</div>}
    </div>
  )
}

/** The period on screen, as the dates the export endpoint wants.

 Mirrors shiftPeriod's definition of a period, so the file and the table can
 never disagree about which week "this week" is. */
function periodBounds(iso: string, period: Period): { start: string; end: string } {
  const d = new Date(`${iso}T12:00:00`)
  if (period === 'daily') return { start: iso, end: iso }
  if (period === 'weekly') {
    const monday = new Date(d)
    monday.setDate(d.getDate() - ((d.getDay() + 6) % 7))
    const sunday = new Date(monday)
    sunday.setDate(monday.getDate() + 6)
    return { start: monday.toISOString().slice(0, 10), end: sunday.toISOString().slice(0, 10) }
  }
  const first = new Date(d.getFullYear(), d.getMonth(), 1, 12)
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0, 12)
  return { start: first.toISOString().slice(0, 10), end: last.toISOString().slice(0, 10) }
}

type TeamRow = TeamSheet['rows'][number]
type TeamColumn = ColumnDef & { td: (row: TeamRow, ctx: { onOpen: (userId: string) => void }) => ReactNode; className?: string; thClass?: string }

const TEAM_COLUMNS: TeamColumn[] = [
  { key: 'employee', label: 'Employee', locked: true, td: (row, ctx) => (
    <div className="ts-emp">
      <span className="ts-avatar is-sm" aria-hidden>{initials(row.full_name)}</span>
      <span className="ts-emp-text">
        <button className="ts-emp-name" onClick={(e) => { e.stopPropagation(); ctx.onOpen(row.user_id) }}>
          {displayName(row.full_name)}
        </button>
        <span className="ts-emp-mail">{row.email}</span>
      </span>
    </div>
  ) },
  { key: 'tracked', label: 'Tracked', className: 'num', thClass: 'num', td: (row) => hm(row.totals.tracked_minutes) },
  { key: 'entered', label: 'Entered', className: 'num', thClass: 'num', td: (row) => hm(row.totals.entered_minutes) },
  { key: 'worked', label: 'Worked', className: 'ts-col-progress', thClass: 'ts-col-progress', td: (row) => {
    const pct = pctOf(row.totals.worked_minutes, row.totals.expected_minutes)
    return (
      <div className="ts-progress">
        <b>{hm(row.totals.worked_minutes)}</b>
        {row.totals.expected_minutes > 0 && (
          <span className={`ts-meter${pct >= 100 ? ' is-full' : ''}`} title={`${pct}% of expected`}><i style={{ width: `${pct}%` }} /></span>
        )}
      </div>
    )
  } },
  { key: 'expected', label: 'Expected', className: 'num', thClass: 'num', td: (row) => hm(row.totals.expected_minutes) },
  { key: 'overtime', label: 'Overtime', className: 'num', thClass: 'num', td: (row) => (
    row.totals.overtime_minutes > 0
      ? <span className="ts-chip ts-chip-over">+{hm(row.totals.overtime_minutes)}</span>
      : <span className="muted-sm">—</span>
  ) },
  { key: 'billable', label: 'Billable', className: 'num', thClass: 'num', td: (row) => hm(row.totals.billable_minutes) },
  { key: 'status', label: 'Status', td: (row) => <ApprovalPill status={row.approval.status} /> },
  { key: 'non_billable', label: 'Non-billable', initial: false, className: 'num', thClass: 'num', td: (row) => hm(row.totals.non_billable_minutes) },
  { key: 'shortfall', label: 'Shortfall', initial: false, className: 'num', thClass: 'num', td: (row) => hm(row.totals.shortfall_minutes) },
  { key: 'idle', label: 'Idle', initial: false, className: 'num', thClass: 'num', td: (row) => hm(row.totals.idle_minutes) },
  { key: 'days', label: 'Days worked', initial: false, className: 'num', thClass: 'num', td: (row) => `${row.totals.days_worked} of ${row.totals.working_days}` },
]

const ENTRY_FIELDS: FieldDef[] = [
  { key: 'entry_date', label: 'Date', section: 'entry', fixed: true },
  { key: 'hours', label: 'Hours', section: 'entry', fixed: true },
  { key: 'project_id', label: 'Project', section: 'entry' },
  { key: 'description', label: 'What was it?', section: 'entry' },
  { key: 'is_billable', label: 'Billable', section: 'entry', optionalOnly: true },
]
const ENTRY_SECTIONS: FieldSection[] = [{ id: 'entry', label: 'Entry' }]

export default function Timesheets() {
  const { user } = useAuth()
  const canSeeTeam = user?.role !== 'employee'
  const [view, setView] = useState<'mine' | 'team'>(canSeeTeam ? 'team' : 'mine')
  const [period, setPeriod] = useState<Period>('weekly')
  const [day, setDay] = useState(todayISO())
  const [subject, setSubject] = useState<string>('')
  const bounds = periodBounds(day, period)

  // The filters sit inside the table card's head, under the summary cards.
  const toolbar = (
      <div className="ts-toolbar is-inline">
        {canSeeTeam && (
          <div className="ts-toggle" role="group" aria-label="View">
            {(['team', 'mine'] as const).map((v) => (
              <button
                key={v}
                className={`ts-toggle-btn ${view === v ? 'ts-toggle-on' : ''}`}
                onClick={() => { setView(v); setSubject('') }}
                aria-pressed={view === v}
              >
                {v === 'team' ? 'Team' : 'Mine'}
              </button>
            ))}
          </div>
        )}

        <div className="ts-toggle" role="group" aria-label="Period">
          {(['daily', 'weekly', 'monthly'] as const).map((p) => (
            <button
              key={p}
              className={`ts-toggle-btn ${period === p ? 'ts-toggle-on' : ''}`}
              onClick={() => setPeriod(p)}
              aria-pressed={period === p}
            >
              {p[0].toUpperCase() + p.slice(1)}
            </button>
          ))}
        </div>

        <div className="ts-nav">
          <button className="ts-nav-btn" onClick={() => setDay(shiftPeriod(day, period, -1))} aria-label="Previous period">
            <span style={{ display: 'inline-flex', transform: 'rotate(180deg)' }}><IconChevronRight size={16} /></span>
          </button>
          <input className="ts-date" type="date" value={day} onChange={(e) => setDay(e.target.value)} />
          <button className="ts-nav-btn" onClick={() => setDay(shiftPeriod(day, period, 1))} aria-label="Next period">
            <IconChevronRight size={16} />
          </button>
          <button className="btn btn-sm ts-today" onClick={() => setDay(todayISO())} disabled={day === todayISO()}>
            Today
          </button>
          <span className="ts-bar-sep" aria-hidden />
          {/* The endpoint takes start and end, so the file matches the period on screen. */}
          <ExportButton
            href={`/timesheets/export.csv?start=${bounds.start}&end=${bounds.end}`}
            filename={`timesheets-${bounds.start}-to-${bounds.end}.csv`}
          />
        </div>
      </div>
  )

  return (
    <div>
      {view === 'team' && !subject ? (
        <TeamView period={period} day={day} onOpen={setSubject} toolbar={toolbar} />
      ) : (
        <PersonView
          toolbar={toolbar}
          period={period}
          day={day}
          userId={view === 'team' ? subject : undefined}
          onBack={view === 'team' ? () => setSubject('') : undefined}
        />
      )}
    </div>
  )
}

/* ----------------------------------------------------------------- team --- */

function TeamView({
  period,
  day,
  onOpen,
  toolbar,
}: {
  period: Period
  day: string
  onOpen: (userId: string) => void
  toolbar: ReactNode
}) {
  const columns = useColumns('timesheet-team', TEAM_COLUMNS)
  const { data, error, loading, refetching } = useQuery<TeamSheet>(
    `ts-team:${period}:${day}`,
    () => api.get<TeamSheet>(`/timesheets/team?day=${day}&period=${period}`),
  )
  const { pageRows, pager } = usePaged(data?.rows, `${period}|${day}`)

  if (error || loading || !data) {
    return (
      <section className="card ts-team-card">
        <div className="card-head ts-card-head">{toolbar}</div>
        {error ? <ErrorNote>{error}</ErrorNote> : <Loading />}
      </section>
    )
  }

  return (
    <div className={refetching ? 'refetching' : undefined}>
      <div className="ts-kpis">
        <Kpi tone="blue" icon={<IconClock size={15} />} label="Worked" value={hm0(data.totals.worked_minutes)}
          bar={pctOf(data.totals.worked_minutes, data.totals.expected_minutes)}
          meta={`${pctOf(data.totals.worked_minutes, data.totals.expected_minutes)}% of expected`} />
        <Kpi tone="slate" icon={<IconCalendar size={15} />} label="Expected" value={hm0(data.totals.expected_minutes)}
          meta={`${data.rows.length} employee${data.rows.length === 1 ? '' : 's'} · ${periodLabel(data.period_start, data.period_end)}`} />
        <Kpi tone="green" icon={<IconStar size={15} />} label="Billable" value={hm0(data.totals.billable_minutes)}
          meta={`${pctOf(data.totals.billable_minutes, data.totals.worked_minutes)}% of worked`} />
        <Kpi tone="orange" icon={<IconPlus size={15} />} label="Overtime" value={hm0(data.totals.overtime_minutes)}
          meta={data.totals.overtime_minutes > 0 ? 'Beyond expected hours' : 'No overtime'} />
        <Kpi tone="violet" icon={<IconCheck size={15} />} label="Awaiting approval" value={String(data.pending_approvals)}
          meta={data.pending_approvals ? 'Needs your review' : 'Nothing pending'} />
      </div>

      <section className="card ts-team-card">
        <div className="card-head ts-card-head">
          <h2 className="card-title">Team <span className="ts-count">{data.rows.length}</span></h2>
          {toolbar}
          <ColumnSettings defs={TEAM_COLUMNS} order={columns.pref.order} hidden={columns.pref.hidden}
                          onSave={columns.save} onReset={columns.reset} />
        </div>
        <div className="table-wrap">
          <table className="ts-team">
            <thead>
              <tr>
                {columns.visible.map((col) => (
                  <th key={col.key} className={(col as TeamColumn).thClass}>{col.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {pageRows.map((row) => (
                <tr key={row.user_id} className="ts-team-row" onClick={() => onOpen(row.user_id)}>
                  {columns.visible.map((col) => (
                    <td key={col.key} className={(col as TeamColumn).className}>
                      {(col as TeamColumn).td(row, { onOpen })}
                    </td>
                  ))}
                </tr>
              ))}
              {data.rows.length === 0 && (
                <tr><td colSpan={columns.visible.length} className="empty">Nobody in scope.</td></tr>
              )}
            </tbody>
          </table>
        </div>
        <Pager pager={pager} noun="employee" />
      </section>
    </div>
  )
}

/* --------------------------------------------------------------- person --- */

function PersonView({
  period,
  day,
  userId,
  onBack,
  toolbar,
}: {
  period: Period
  day: string
  userId?: string
  onBack?: () => void
  toolbar: ReactNode
}) {
  const query = `day=${day}&period=${period}${userId ? `&user_id=${userId}` : ''}`
  const { data, error, loading, reload } = useQuery<Sheet>(`ts:${query}`, () =>
    api.get<Sheet>(`/timesheets?${query}`),
  )
  const [adding, setAdding] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const { pageRows: entryRows, pager: entryPager } = usePaged(data?.entries, query)

  if (error || loading || !data) {
    return (
      <section className="card ts-team-card">
        <div className="card-head ts-card-head">{toolbar}</div>
        {error ? <ErrorNote>{error}</ErrorNote> : <Loading />}
      </section>
    )
  }

  const { totals, approval } = data
  const locked = approval.status === 'submitted' || approval.status === 'approved'

  async function act(fn: () => Promise<unknown>, message: string) {
    setBusy(true)
    setActionError(null)
    setNotice(null)
    try {
      await fn()
      reload()
      setNotice(message)
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Action failed')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div>
      {onBack && (
        <button className="ts-back" onClick={onBack}>← Back to team</button>
      )}

      <div className="ts-kpis">
        <Kpi tone="blue" icon={<IconClock size={16} />} label="Worked" value={hm0(totals.worked_minutes)}
          bar={pctOf(totals.worked_minutes, totals.expected_minutes)}
          meta={<>{hm0(totals.tracked_minutes)} tracked · {hm0(totals.entered_minutes)} entered</>} />
        <Kpi tone="slate" icon={<IconCalendar size={16} />} label="Expected" value={hm0(totals.expected_minutes)}
          meta={`${totals.working_days} working day${totals.working_days === 1 ? '' : 's'}`} />
        <Kpi tone="orange" icon={<IconPlus size={16} />} label="Overtime" value={hm0(totals.overtime_minutes)}
          meta={totals.overtime_minutes > 0 ? 'Beyond expected hours' : 'No overtime'} />
        <Kpi tone="red" icon={<IconAlert size={16} />} label="Shortfall" value={hm0(totals.shortfall_minutes)}
          meta={totals.shortfall_minutes > 0 ? `${pctOf(totals.shortfall_minutes, totals.expected_minutes)}% of expected` : 'On target'} />
        <Kpi tone="green" icon={<IconStar size={16} />} label="Billable" value={hm0(totals.billable_minutes)}
          meta={`${pctOf(totals.billable_minutes, totals.worked_minutes)}% of worked`} />
      </div>

      <div className="ts-person">
        <div className="ts-person-id">
          <span className="ts-avatar" aria-hidden>{initials(data.full_name)}</span>
          <div className="ts-person-text">
            <h2>{displayName(data.full_name)}</h2>
            <p>
              <span><IconCalendar size={13} /> {periodLabel(data.period_start, data.period_end)}</span>
              <span className="ts-dot" aria-hidden />
              <span><IconClock size={13} /> {data.timezone}</span>
            </p>
          </div>
        </div>
        <div className="ts-person-actions">
          <ApprovalPill status={approval.status} />
          {!locked && (
            <button
              className="btn btn-primary btn-sm"
              disabled={busy}
              onClick={() =>
                act(
                  () => api.post(`/timesheets/submit?${query}`),
                  'Submitted for approval.',
                )
              }
            >
              Submit for approval
            </button>
          )}
          {data.can_review && approval.status === 'submitted' && (
            <>
              <button
                className="btn btn-primary btn-sm"
                disabled={busy}
                onClick={() =>
                  act(
                    () => api.post(`/timesheets/${data.user_id}/approve?${query}`, { note: null }),
                    'Approved. Totals are frozen at this figure.',
                  )
                }
              >
                Approve
              </button>
              <button
                className="btn btn-sm"
                disabled={busy}
                onClick={() => {
                  const note = window.prompt('What needs correcting?')
                  if (!note?.trim()) return
                  void act(
                    () =>
                      api.post(`/timesheets/${data.user_id}/reject?${query}`, {
                        note: note.trim(),
                      }),
                    'Sent back for changes.',
                  )
                }}
              >
                Request changes
              </button>
            </>
          )}
        </div>
      </div>

      {notice && <div className="notice" style={{ marginBottom: 14 }}>{notice}</div>}
      {actionError && <ErrorNote>{actionError}</ErrorNote>}

      {approval.status === 'rejected' && approval.note && (
        <div className="ts-warn" style={{ marginBottom: 14 }}>
          <b>Changes requested.</b> {approval.note}
        </div>
      )}
      {approval.status === 'approved' && (
        <div className="notice" style={{ marginBottom: 14 }}>
          Approved at <b>{hm(approval.approved_worked_minutes ?? 0)}</b> worked
          {approval.approved_overtime_minutes
            ? `, including ${hm(approval.approved_overtime_minutes)} overtime`
            : ''}
          . That figure is frozen — later corrections to activity will not change it.
        </div>
      )}


      <section className="card ts-team-card" style={{ marginBottom: 14 }}>
        <div className="card-head ts-card-head">
          <h2 className="card-title">Days <span className="ts-count">{totals.days_worked} of {totals.working_days} worked</span></h2>
          {toolbar}
        </div>
        <div className="table-wrap">
          <table className="ts-days">
            <thead>
              <tr>
                <th>Day</th><th className="ts-col-progress">Worked</th><th className="num">Tracked</th>
                <th className="num">Entered</th><th className="num">Expected</th>
                <th className="num">Over / short</th><th className="num">Idle</th><th>Span</th>
              </tr>
            </thead>
            <tbody>
              {data.days.map((row) => {
                const today = row.date === todayISO()
                const pct = pctOf(row.worked_minutes, row.expected_minutes)
                return (
                  <tr key={row.date} className={[!row.is_working_day && 'ts-offday', today && 'ts-today-row'].filter(Boolean).join(' ') || undefined}>
                    <td>
                      <div className="ts-day">
                        <span className="ts-day-dow">{row.weekday}</span>
                        <span className="ts-day-date">{niceDate(row.date, false)}</span>
                        {today && <span className="ts-tag ts-tag-today">Today</span>}
                        {!row.is_working_day && <span className="ts-tag">Week off</span>}
                      </div>
                    </td>
                    <td className="ts-col-progress">
                      <div className="ts-progress">
                        <b>{hm(row.worked_minutes)}</b>
                        {row.expected_minutes > 0 && (
                          <span className={`ts-meter${pct >= 100 ? ' is-full' : ''}`}><i style={{ width: `${pct}%` }} /></span>
                        )}
                      </div>
                    </td>
                    <td className="num">{hm(row.tracked_minutes)}</td>
                    <td className="num">{hm(row.entered_minutes)}</td>
                    <td className="num muted-sm">{hm(row.expected_minutes)}</td>
                    <td className="num">
                      {row.overtime_minutes > 0 ? (
                        <span className="ts-chip ts-chip-over">+{hm(row.overtime_minutes)}</span>
                      ) : row.shortfall_minutes > 0 ? (
                        <span className="ts-chip ts-chip-short">−{hm(row.shortfall_minutes)}</span>
                      ) : row.worked_minutes > 0 ? (
                        <span className="ts-chip ts-chip-ok"><IconCheck size={12} /> On time</span>
                      ) : (
                        <span className="muted-sm">—</span>
                      )}
                    </td>
                    <td className="num muted-sm">{hm(row.idle_minutes)}</td>
                    <td className="muted-sm ts-span">
                      {row.first_activity
                        ? `${row.first_activity.slice(11, 16)} – ${(row.last_activity ?? '').slice(11, 16)}`
                        : '—'}
                    </td>
                  </tr>
                )
              })}
            </tbody>
            <tfoot>
              <tr>
                <td>Total</td>
                <td className="ts-col-progress"><b>{hm0(totals.worked_minutes)}</b></td>
                <td className="num">{hm(totals.tracked_minutes)}</td>
                <td className="num">{hm(totals.entered_minutes)}</td>
                <td className="num">{hm(totals.expected_minutes)}</td>
                <td className="num">
                  {totals.overtime_minutes > 0 && <span className="ts-chip ts-chip-over">+{hm(totals.overtime_minutes)}</span>}
                  {totals.shortfall_minutes > 0 && <span className="ts-chip ts-chip-short">−{hm(totals.shortfall_minutes)}</span>}
                  {!totals.overtime_minutes && !totals.shortfall_minutes && '—'}
                </td>
                <td className="num">{hm(totals.idle_minutes)}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      </section>

      <section className="card">
        <div className="card-head">
          <h2 className="card-title">Entered by hand</h2>
          {data.can_edit && (
            <button className="btn btn-sm" onClick={() => setAdding((v) => !v)}>
              {adding ? 'Cancel' : 'Add entry'}
            </button>
          )}
        </div>

        {locked && (
          <p className="setting-hint" style={{ marginTop: -6, marginBottom: 12 }}>
            This period is {approval.status}. Entries are frozen
            {data.can_edit ? ' for everyone except administrators.' : '.'}
          </p>
        )}

        {adding && (
          <AddEntry
            userId={userId}
            defaultDate={data.days.find((d) => d.is_working_day)?.date ?? data.period_start}
            onDone={() => { setAdding(false); reload() }}
          />
        )}

        {data.entries.length === 0 ? (
          <div className="ts-empty">
            <span className="ts-empty-icon" aria-hidden><IconClock size={20} /></span>
            <b>No manual entries</b>
            <span>Client meetings, calls or time on site can be added here.</span>
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>Date</th><th className="num">Time</th><th>Project</th><th>Note</th><th>Billable</th><th /></tr>
              </thead>
              <tbody>
                {entryRows.map((entry) => (
                  <tr key={entry.id}>
                    <td>{entry.entry_date}</td>
                    <td className="num">{hm(entry.minutes)}</td>
                    <td>
                      {entry.project_id ? (
                        <Link className="row-link" to={`/projects/${entry.project_id}`}>
                          {entry.project_name}
                        </Link>
                      ) : (
                        <span className="muted-sm">—</span>
                      )}
                    </td>
                    <td className="muted-sm">{entry.description ?? ''}</td>
                    <td>{entry.is_billable ? <span className="badge">Billable</span> : ''}</td>
                    <td className="num">
                      {data.can_edit && (
                        <RowMenu vertical label={`More actions for ${entry.entry_date}`} items={[
                          { label: 'Remove', icon: <IconTrash size={14} />, danger: true, onClick: () => act(() => api.del(`/timesheets/entries/${entry.id}`), 'Entry removed.') },
                        ]} />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pager pager={entryPager} noun="entry" />
      </section>
    </div>
  )
}

function AddEntry({
  userId,
  defaultDate,
  onDone,
}: {
  userId?: string
  defaultDate: string
  onDone: () => void
}) {
  const [form, setForm] = useState({
    entry_date: defaultDate,
    hours: 1,
    project_id: '',
    description: '',
    is_billable: false,
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const projects = useQuery<Project[]>('projects:false', () => api.get<Project[]>('/projects'))
  const fields = useFieldModes('timesheet-entry-form', ENTRY_FIELDS)
  const fm = fields.mode
  const rq = (key: string) => fm(key) === 'mandatory'
  const star = (key: string) => (rq(key) ? <span className="lf-req"> *</span> : null)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if ((rq('project_id') && !form.project_id) || (rq('description') && !form.description.trim())) {
      setError('Fill in the fields marked *.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      await api.post('/timesheets/entries', {
        user_id: userId ?? null,
        entry_date: form.entry_date,
        // The form asks for hours because that is how people think about a
        // meeting; the API stores minutes because that is what adds up.
        minutes: Math.round(form.hours * 60),
        project_id: form.project_id || null,
        description: form.description || null,
        is_billable: form.is_billable,
      })
      onDone()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the entry')
    } finally {
      setBusy(false)
    }
  }

  const fieldNodes: Record<string, ReactNode> = {
    entry_date: (
      <label className="setting">
        Date
        <input type="date" value={form.entry_date} onChange={(e) => setForm({ ...form, entry_date: e.target.value })} required />
      </label>
    ),
    hours: (
      <label className="setting">
        Hours
        <input placeholder="e.g. 2"
          type="number"
          min={0.25}
          max={24}
          step={0.25}
          value={form.hours}
          onChange={(e) => setForm({ ...form, hours: Number(e.target.value) })}
          required
        />
      </label>
    ),
    project_id: fm('project_id') !== 'hide' && (
      <label className="setting">
        Project{star('project_id')}
        <select value={form.project_id} onChange={(e) => setForm({ ...form, project_id: e.target.value })}>
          <option value="">None</option>
          {projects.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>
    ),
    description: fm('description') !== 'hide' && (
      <label className="setting">
        What was it?{star('description')}
        <input
          value={form.description}
          onChange={(e) => setForm({ ...form, description: e.target.value })}
          placeholder="Client workshop, offsite"
        />
      </label>
    ),
    is_billable: fm('is_billable') !== 'hide' && (
      <div className="setting">
        <label className="switch-row">
          <input type="checkbox" checked={form.is_billable} onChange={(e) => setForm({ ...form, is_billable: e.target.checked })} />
          <span>Billable</span>
        </label>
      </div>
    ),
  }

  return (
    <form className="ts-entry-form" onSubmit={submit}>
      <div className="lf-settings">
        <FieldSettings defs={ENTRY_FIELDS} sections={ENTRY_SECTIONS} modes={fields.modes} order={fields.order}
                       onSave={fields.save} onReset={fields.reset} title="Entry fields" />
      </div>
      {error && <div style={{ marginBottom: 12 }}><ErrorNote>{error}</ErrorNote></div>}
      <div className="settings-grid">
        {fields.orderOf('entry').map((key) => <Fragment key={key}>{fieldNodes[key]}</Fragment>)}
      </div>
      <div style={{ marginTop: 14 }}>
        <button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Add entry'}</button>
      </div>
    </form>
  )
}

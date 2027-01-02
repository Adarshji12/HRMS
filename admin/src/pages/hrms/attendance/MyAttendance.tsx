import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import '../../../styles/attendance.css'
import '../../../styles/attendance-premium.css'
import { ApiError, api } from '../../../lib/api'
import { useQuery } from '../../../lib/useQuery'
import { useAuth } from '../../../lib/auth'
import { clockTime } from '../../../lib/format'
import { ErrorNote, StatTile } from '../../../components/ui'
import {
  IconArrowLeft,
  IconCalendar,
  IconCheck,
  IconChevronRight,
  IconEdit,
  IconPin,
  IconClock,
  IconClose,
  IconGauge,
  IconInfo,
  IconSignOut,
} from '../../../components/Icons'
import LocationSharing from '../../../components/LocationSharing'
import SelfieCapture from '../../../components/SelfieCapture'
import WorkModePicker, { type WorkMode } from '../../../components/WorkModePicker'
import { DayRegularization, MyRegularizations, type RegRequest } from './regularization'

/* ------------------------------------------------------------------ types --
   Page-local, mirroring app/schemas/attendance.py. Not added to lib/types.ts,
   which is lead-owned. */

export type AttendanceStatus =
  | 'present'
  | 'absent'
  | 'half_day'
  | 'on_leave'
  | 'holiday'
  | 'weekly_off'

export type Enforcement = 'off' | 'flag_only' | 'required'

/** `AttendanceDayOut`. One calendar cell, one muster row. */
export interface AttendanceDay {
  date: string
  status: AttendanceStatus
  check_in_at: string | null
  check_out_at: string | null
  check_in_source: string | null
  check_out_source: string | null
  worked_minutes: number
  is_geo_verified_in: boolean
  is_geo_verified_out: boolean
  /** Not measured against an office: Manual attendance, or "punch from anywhere". Never flagged UNVERIFIED. */
  geo_exempt?: boolean
  check_in_distance_m: number | null
  check_out_distance_m: number | null
  shift_id: string | null
  shift_name: string | null
  shift_start_time: string | null
  shift_end_time: string | null
  is_late: boolean
  late_minutes: number
  is_early_out: boolean
  /** An approved short leave that day. */
  short_leave?: 'late_arrival' | 'early_leaving' | null
  early_out_minutes: number
  is_missing_punch: boolean
  /** What the employee declared at check-in. Null on rows written before work
   *  modes existed, and on every punch the desktop agent fills in. */
  work_mode: 'office' | 'work_from_home' | 'on_duty' | null
  /** Typed at the punch. Often the only record of which client site an on-duty
   *  day was actually at. */
  note: string | null
  is_regularized: boolean
  has_pending_regularization: boolean
  /** Present on the muster, null on the employee's own calendar. */
  user_id: string | null
  user_name: string | null
}

/** `PunchResultOut`. The verdict is about *this punch*, not about the day. */
interface PunchResult {
  record: AttendanceDay
  is_geo_verified: boolean
  distance_m: number | null
  nearest_office_name: string | null
  enforcement: Enforcement
  /** Why the location was not checked: Manual attendance, or allowed to punch from anywhere. */
  exempt_reason?: 'manual' | 'anywhere' | null
}

export interface OfficeLocation {
  id: string
  name: string
  address: string | null
  /** The branch this site belongs to, and where it is; set from Organisation → Location. */
  branch_id?: string | null
  branch_name?: string | null
  state?: string | null
  district?: string | null
  city?: string | null
  /** Null until the site is mapped; an unmapped site cannot verify a punch. */
  lat: number | null
  lng: number | null
  radius_m: number
  is_active: boolean
  created_at: string
  /** Active employees whose work location is this site. */
  employee_count?: number
}

export interface LateSummary {
  enabled: boolean
  year: number
  month: number
  free_count: number
  penalty_per_late_milli_days: number
  leave_type_name: string | null
  absence_enabled: boolean
  half_day_leave_type_name: string | null
  rows: Array<{
    user_id: string
    user_name: string | null
    late_count: number
    free_count: number
    penalty_milli_days: number
    booked_from_leave_milli_days: number | null
    booked_lop_milli_days: number | null
    absent_days: number
    half_days: number
    missing_punch_days: number
    attendance_penalty_milli_days: number
    attendance_from_leave_milli_days: number | null
    attendance_lop_milli_days: number | null
  }>
}

export interface AttendanceSettingsPayload {
  /** Whether employees may share their live position. HR switches it for the whole company. */
  gps_tracking_enabled?: boolean
  geofence_enforcement: Enforcement
  active_location_count: number
  /* Per-work-mode overrides. `null` on the wire means "follow
     geofence_enforcement" — the console renders that as a real choice rather
     than a blank, so an administrator can tell a mode that has been decided
     from one riding the default. */
  geofence_office: Enforcement | null
  geofence_work_from_home: Enforcement | null
  geofence_on_duty: Enforcement | null
  /* Overtime policy: whether it counts, the minutes below which nothing counts,
     and whether work on a day off counts. */
  overtime_enabled: boolean
  overtime_min_minutes: number
  overtime_on_off_days: boolean
  overtime_rate_mode: string
  overtime_derived_from: string
  overtime_flat_rate_paise: number
  overtime_mult_working_x100: number
  overtime_mult_off_x100: number
  overtime_mult_holiday_x100: number
  overtime_round_minutes: number
  overtime_max_hours_month: number
  overtime_requires_approval: boolean
  overtime_pay_through_payroll: boolean
  manual_enabled: boolean
  manual_web_enabled: boolean
  manual_mobile_enabled: boolean
  face_enabled: boolean
  biometric_enabled: boolean
  site_enabled?: boolean
  manual_ip_enabled?: boolean
  late_rule_enabled?: boolean
  late_free_per_month?: number
  late_penalty_milli_days?: number
  late_leave_type_id?: string | null
  absence_deduction_enabled?: boolean
  half_day_leave_type_id?: string | null
  missing_punch_as?: 'half_day' | 'absent' | 'present'
}

/* ---------------------------------------------------------------- helpers -- */

/** Minutes → "7h 30m". The wire is integer minutes everywhere (D-012). */
export function hm(minutes: number): string {
  const m = Math.max(0, Math.round(minutes))
  if (m === 0) return '—'
  const h = Math.floor(m / 60)
  const rest = m % 60
  if (h === 0) return `${rest}m`
  if (rest === 0) return `${h}h`
  return `${h}h ${rest}m`
}

export interface TypedFailure {
  reason: string | null
  message: string
}

/**
 * Pull a `{reason, message}` refusal back out of an ApiError.
 *
 * The services raise typed details precisely so the console can render prose
 * instead of a status code, and `lib/api.ts` now keeps the `reason` code on
 * `ApiError` rather than flattening the whole detail into the message — so that
 * is what this reads first. Branching on the code and not on the sentence is
 * the point: `pending_request_exists` earns a different offer to the employee
 * than `future_date` does, and matching on prose breaks the first time somebody
 * improves the wording.
 *
 * The JSON fallback below is kept for a browser still holding a client from
 * before that change, where the typed body did arrive stringified in `message`.
 */
export function typedError(err: unknown): TypedFailure {
  if (err instanceof ApiError && err.reason) {
    return { reason: err.reason, message: err.message }
  }
  const raw = err instanceof Error ? err.message : String(err)
  if (raw.startsWith('{')) {
    try {
      const body = JSON.parse(raw) as { reason?: unknown; message?: unknown }
      if (typeof body.message === 'string' && body.message) {
        return {
          reason: typeof body.reason === 'string' ? body.reason : null,
          message: body.message,
        }
      }
    } catch {
      // Not a typed body, or truncated by the client's 300-character cap.
      // Fall through and show whatever text we were given.
    }
  }
  return { reason: null, message: raw }
}

/**
 * Today in the organisation's calendar, not the browser's.
 *
 * The server's attendance day is `local_day(org)` (D-003), so a viewer in
 * another timezone asking for "today" by browser clock would page the wrong
 * day. `en-CA` is the locale that formats as YYYY-MM-DD.
 */
export function orgToday(timezone: string | undefined): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone || undefined,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date())
  } catch {
    return isoDate(new Date())
  }
}

export function isoDate(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export function addDays(iso: string, delta: number): string {
  const [y, m, d] = iso.split('-').map(Number)
  const date = new Date(y, m - 1, d)
  date.setDate(date.getDate() + delta)
  return isoDate(date)
}

export function longDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString(undefined, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  })
}

export const STATUS: Record<AttendanceStatus, { label: string; short: string; color: string }> = {
  present: { label: 'Present', short: 'Present', color: 'var(--status-good)' },
  absent: { label: 'Absent', short: 'Absent', color: 'var(--status-critical)' },
  half_day: { label: 'Half day', short: 'Half day', color: 'var(--status-warn)' },
  on_leave: { label: 'On leave', short: 'Leave', color: 'var(--prod)' },
  holiday: { label: 'Holiday', short: 'Holiday', color: 'var(--brand)' },
  weekly_off: { label: 'Weekly off', short: 'Off', color: 'var(--text-muted)' },
}

/** Status is *stored* by the nightly job (D-010) — never re-derived here. */
export function StatusPill({ status }: { status: AttendanceStatus }) {
  const meta = STATUS[status] ?? { label: status, color: 'var(--text-muted)' }
  return (
    <span className="att-status">
      <span className="att-status-dot" style={{ background: meta.color }} />
      {meta.label}
    </span>
  )
}

/** The read-time verdicts (D-010) plus the two states worth a badge. */
export function DayFlags({ day }: { day: AttendanceDay }) {
  const flags: Array<{ key: string; className: string; text: string; title: string }> = []
  /* First, because it is context for every flag after it rather than a problem
     of its own — UNVERIFIED beside WFH is expected, and beside OFFICE is not.
     Only shown when it is not `office`: the default carries no information, and
     a badge on every ordinary day is furniture. */
  if (day.work_mode && day.work_mode !== 'office') {
    flags.push({
      key: 'mode',
      className: 'att-flag-mode',
      text: day.work_mode === 'work_from_home' ? 'WFH' : 'ON DUTY',
      title:
        (day.work_mode === 'work_from_home'
          ? 'Declared as working from home at check-in.'
          : 'Declared as on duty — client site, field visit or travel.') +
        (day.note ? ` — “${day.note}”` : ''),
    })
  }
  if (day.is_late) {
    flags.push({
      key: 'late',
      className: 'att-flag-late',
      text: `LATE ${day.late_minutes}m`,
      title: `${day.late_minutes} minutes after the shift start${day.shift_name ? ` of ${day.shift_name}` : ''}`,
    })
  }
  if (day.is_early_out) {
    flags.push({
      key: 'early',
      className: 'att-flag-early',
      text: `EARLY ${day.early_out_minutes}m`,
      title: `Left ${day.early_out_minutes} minutes before the shift ended`,
    })
  }
  if (day.short_leave) {
    flags.push({
      key: 'short',
      className: 'att-flag-mode',
      text: 'SHORT LEAVE',
      title: day.short_leave === 'late_arrival' ? 'Approved short leave: late arrival' : 'Approved short leave: early leaving',
    })
  }
  if (day.is_missing_punch) {
    flags.push({
      key: 'missing',
      className: 'att-flag-missing',
      text: 'NO OUT',
      title: 'Checked in but never checked out',
    })
  }
  if (day.is_regularized) {
    flags.push({
      key: 'reg',
      className: 'att-flag-reg',
      text: 'FIXED',
      // D-028: the badge is also the answer to "why has this day stopped
      // changing". A regularised row is frozen against the nightly job, so
      // without this the employee sees a day that ignores every later
      // correction to the rota and has nothing to explain it.
      title:
        'Corrected by an approved regularisation. The nightly job leaves this day alone from now on, so it no longer follows the rota or the holiday calendar.',
    })
  }
  if (day.has_pending_regularization) {
    flags.push({
      key: 'pending',
      className: 'att-flag-reg',
      text: 'PENDING',
      title: 'A regularisation request for this day is awaiting a decision',
    })
  }
  /* A corrected check-in is *deliberately* not geo-verified — the service
     clears the coordinates on the half it moves, because a latitude captured at
     09:02 is not evidence for a check-in a manager reset to 08:30. Flagging it
     UNVERIFIED beside FIXED reads as a second problem when it is the same one,
     already explained. */
  if (day.check_in_at && !day.is_geo_verified_in && !day.geo_exempt && day.check_in_source !== 'regularized') {
    flags.push({
      key: 'geo',
      className: 'att-flag-geo',
      text: 'UNVERIFIED',
      title:
        day.check_in_distance_m != null
          ? `Checked in about ${day.check_in_distance_m} m from the nearest office`
          : 'No location was attached to the check-in, or location checks are off',
    })
  }
  if (flags.length === 0) return null
  return (
    <div className="att-flags">
      {flags.map((f) => (
        <span key={f.key} className={`att-flag ${f.className}`} title={f.title}>
          {f.text}
        </span>
      ))}
    </div>
  )
}

/* ----------------------------------------------------------- geolocation -- */

/** Short on purpose: a permission prompt nobody answers must not strand the
    button, and an unverified punch is a perfectly good punch. */
const GEO_TIMEOUT_MS = 8000
/** A reading this close is taken at once; a vaguer one waits for a better one. */
const GEO_GOOD_ENOUGH_M = 50

interface Fix {
  lat: number
  lng: number
  accuracy_m: number | null
}

interface GeoAttempt {
  fix: Fix | null
  /** Why there is no fix, in words an employee can read. Never an error. */
  why: string | null
}

const GEO_REASON: Record<number, string> = {
  1: 'you did not allow location access',
  2: 'your device could not work out where it is',
  3: 'finding your location took too long',
}

function toFix(position: GeolocationPosition): Fix {
  const accuracy = position.coords.accuracy
  return {
    lat: position.coords.latitude,
    lng: position.coords.longitude,
    // The server widens the fence by this, so it must stay inside the
    // schema's 0…100000 bound rather than arriving as Infinity.
    accuracy_m: Number.isFinite(accuracy) ? Math.min(100000, Math.max(0, Math.round(accuracy))) : null,
  }
}

/**
 * Ask the browser where we are, and give up quickly.
 *
 * The first reading a browser gives is often a rough network guess, kilometres
 * off; sharper ones follow within seconds. So it watches for a few seconds and
 * keeps the most accurate reading, stopping early once one is within
 * GEO_GOOD_ENOUGH_M. A reading cached over 15 s ago is not accepted.
 *
 * Resolves rather than rejects: denial is the *normal* path, and the caller
 * punches either way. `PunchIn.lat`/`lng` are optional server-side for exactly
 * this reason.
 */
function requestFix(): Promise<GeoAttempt> {
  return new Promise((resolve) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      resolve({ fix: null, why: 'this browser cannot report a location' })
      return
    }
    let best: GeolocationPosition | null = null
    let settled = false
    let watch = -1
    let lastError = 3
    const finish = (attempt: GeoAttempt) => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      if (watch !== -1) navigator.geolocation.clearWatch(watch)
      resolve(attempt)
    }
    const timer = window.setTimeout(
      () => finish(best ? { fix: toFix(best), why: null } : { fix: null, why: GEO_REASON[lastError] ?? 'finding your location took too long' }),
      GEO_TIMEOUT_MS,
    )
    watch = navigator.geolocation.watchPosition(
      (position) => {
        if (!best || position.coords.accuracy < best.coords.accuracy) best = position
        if (position.coords.accuracy <= GEO_GOOD_ENOUGH_M) finish({ fix: toFix(position), why: null })
      },
      // Refused: stop now. Anything else can pass (a reading is not ready yet); keep waiting until the timer.
      (err) => {
        lastError = err.code
        if (err.code === 1) finish({ fix: null, why: GEO_REASON[1] })
      },
      { enableHighAccuracy: true, timeout: GEO_TIMEOUT_MS, maximumAge: 15_000 },
    )
    if (settled) navigator.geolocation.clearWatch(watch)
  })
}

/* -------------------------------------------------------------- the page -- */

/** The org's wall clock, ticking each second. Display only — nothing is stamped from it. */
function useNow(timezone: string | undefined) {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000)
    return () => window.clearInterval(id)
  }, [])
  const opts = (o: Intl.DateTimeFormatOptions): Intl.DateTimeFormatOptions => {
    try {
      new Intl.DateTimeFormat(undefined, { timeZone: timezone || undefined })
      return { ...o, timeZone: timezone || undefined }
    } catch {
      return o
    }
  }
  return {
    time: now.toLocaleTimeString(undefined, opts({ hour: '2-digit', minute: '2-digit', second: '2-digit' })),
    date: now.toLocaleDateString(undefined, opts({ weekday: 'short', month: 'short', day: 'numeric' })),
    hour: Number(now.toLocaleTimeString('en-GB', opts({ hour: '2-digit', hour12: false })).slice(0, 2)),
  }
}

/** What the browser says about location access, said plainly. Never blocks a punch. */
function useGeoBadge(): { label: string; tone: 'ok' | 'ask' | 'bad' } {
  const [state, setState] = useState<PermissionState | 'none' | 'unknown'>('unknown')
  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setState('none')
      return
    }
    let status: PermissionStatus | null = null
    let alive = true
    navigator.permissions
      ?.query({ name: 'geolocation' as PermissionName })
      .then((s) => {
        if (!alive) return
        status = s
        setState(s.state)
        s.onchange = () => setState(s.state)
      })
      .catch(() => alive && setState('unknown'))
    return () => {
      alive = false
      if (status) status.onchange = null
    }
  }, [])
  if (state === 'granted') return { label: 'GPS ready', tone: 'ok' }
  if (state === 'denied') return { label: 'GPS blocked', tone: 'bad' }
  if (state === 'none') return { label: 'No GPS', tone: 'bad' }
  return { label: 'GPS will ask', tone: 'ask' }
}

interface PunchNotice {
  kind: 'in' | 'out'
  result: PunchResult
  geoWhy: string | null
}

export default function MyAttendance() {
  const { organization } = useAuth()
  const tz = organization?.timezone
  const today = orgToday(tz)
  const [month, setMonth] = useState(() => today.slice(0, 7))

  const todayQ = useQuery<AttendanceDay | null>('att-me-today', () =>
    api.get<AttendanceDay | null>('/attendance/me/today'),
  )
  /* Yesterday, only so a night shift can be closed. `punch_out` looks back one
     day for an open row (PUNCH_OUT_LOOKBACK_DAYS = 1), so a button that read
     only today's row would hide itself from exactly the people who work
     through midnight. */
  const yesterdayQ = useQuery<AttendanceDay[]>(`att-me-prev:${today}`, () =>
    api.get<AttendanceDay[]>(
      `/attendance/me?start=${addDays(today, -1)}&end=${addDays(today, -1)}`,
    ),
  )
  const settingsQ = useQuery<AttendanceSettingsPayload>('att-settings', () =>
    api.get<AttendanceSettingsPayload>('/attendance/settings'),
  )
  const officesQ = useQuery<OfficeLocation[]>('att-locations', () =>
    api.get<OfficeLocation[]>('/attendance/locations'),
  )

  const bounds = monthBounds(month)
  const monthQ = useQuery<AttendanceDay[]>(`att-me:${bounds.start}`, () =>
    api.get<AttendanceDay[]>(`/attendance/me?start=${bounds.start}&end=${bounds.end}`),
  )

  /* One query serves both the panel under a selected day and the history card
     below the calendar. `GET /regularization` takes its subject from the
     authenticated caller — there is no `user_id` to pass and nothing here that
     could widen it. Unbounded on purpose: a person files a handful of these a
     year, and the history is the durable record D-006 points at, so paging it
     by month would hide exactly the older request somebody is looking for. */
  const regQ = useQuery<RegRequest[]>('att-me-reg', () => api.get<RegRequest[]>('/regularization'))

  const [selected, setSelected] = useState<string | null>(null)

  function reloadAll() {
    todayQ.reload()
    yesterdayQ.reload()
    monthQ.reload()
  }

  /* A filed request changes `has_pending_regularization` on the day, so the
     calendar has to come back too — otherwise the cell keeps claiming there is
     nothing outstanding while the panel under it shows the request. */
  function reloadRegularization() {
    regQ.reload()
    reloadAll()
  }

  return (
    <div className="att2">
      <LocationSharing />
      <PunchCard
        today={todayQ.data}
        loading={todayQ.loading}
        error={todayQ.error}
        yesterday={yesterdayQ.data?.[0] ?? null}
        enforcement={settingsQ.data?.geofence_enforcement}
        manualOff={Boolean(settingsQ.data && (!settingsQ.data.manual_enabled || !settingsQ.data.manual_web_enabled))}
        offices={officesQ.data}
        timezone={tz}
        onPunched={reloadAll}
      />

      <MonthCalendar
        month={month}
        onMonth={setMonth}
        today={today}
        days={monthQ.data}
        loading={monthQ.loading}
        refetching={monthQ.refetching}
        error={monthQ.error}
        selected={selected}
        onSelect={setSelected}
        timezone={tz}
        requests={regQ.data}
        onFiled={reloadRegularization}
      />

      <MyRegularizations
        rows={regQ.data}
        loading={regQ.loading}
        refetching={regQ.refetching}
        error={regQ.error}
        timeZone={tz}
        onOpenDay={(date) => {
          setMonth(date.slice(0, 7))
          setSelected(date)
        }}
      />
    </div>
  )
}

/* ------------------------------------------------------------ punch card -- */

function PunchCard({
  today,
  loading,
  error,
  yesterday,
  enforcement,
  manualOff,
  offices,
  timezone,
  onPunched,
}: {
  today: AttendanceDay | null | undefined
  loading: boolean
  error: string | null
  yesterday: AttendanceDay | null
  enforcement: Enforcement | undefined
  /** The company has switched manual check-in on the web off (Settings → Attendance → Methods). */
  manualOff: boolean
  offices: OfficeLocation[] | undefined
  timezone: string | undefined
  onPunched: () => void
}) {
  /* Which button is in flight and how far along, so only that button changes
     its own label. `null` is idle. */
  const [phase, setPhase] = useState<{ kind: 'in' | 'out'; step: 'locating' | 'sending' } | null>(
    null,
  )
  const [notice, setNotice] = useState<PunchNotice | null>(null)
  const [failure, setFailure] = useState<(TypedFailure & { geoWhy: string | null }) | null>(null)
  const [note, setNote] = useState('')
  const [camera, setCamera] = useState(false)
  /* Office is the default because it is the common case, and because it is the
     strict one: a mode that relaxes the geofence should be chosen deliberately,
     not arrived at by leaving a form alone. */
  const [workMode, setWorkMode] = useState<WorkMode>('office')

  const busy = phase !== null
  /* Only a night shift carries over midnight. A day shift's check-in left open
     yesterday is a missed check-out (it reads Half day), and today starts fresh. */
  const yesterdayNight = Boolean(yesterday?.shift_start_time && yesterday?.shift_end_time
    && yesterday.shift_end_time <= yesterday.shift_start_time)
  const openNightShift =
    yesterday && yesterday.check_in_at && !yesterday.check_out_at && yesterdayNight ? yesterday : null
  const canPunchIn = !manualOff && !today?.check_in_at && !openNightShift
  const canPunchOut = !manualOff && Boolean((today?.check_in_at && !today.check_out_at) || openNightShift)
  const activeOffices = (offices ?? []).filter((o) => o.is_active)

  async function punch(kind: 'in' | 'out', selfie: string | null = null) {
    setNotice(null)
    setFailure(null)
    setPhase({ kind, step: 'locating' })
    const attempt = await requestFix()
    setPhase({ kind, step: 'sending' })
    try {
      const result = await api.post<PunchResult>(`/attendance/punch/${kind}`, {
        lat: attempt.fix?.lat ?? null,
        lng: attempt.fix?.lng ?? null,
        accuracy_m: attempt.fix?.accuracy_m ?? null,
        source: 'web',
        note: note.trim() || null,
        // Only on the way in. Punching out does not re-ask: the day's mode was
        // declared this morning and the server reads it off the row, so a
        // second question here could only contradict the first.
        work_mode: kind === 'in' ? workMode : null,
        selfie,
      })
      setNotice({ kind, result, geoWhy: attempt.why })
      setNote('')
      setWorkMode('office')
      onPunched()
    } catch (err) {
      const failed = typedError(err)
      // The branch wants a selfie: open the camera, then punch again with the photo.
      if (kind === 'in' && failed.reason === 'selfie_required') setCamera(true)
      else setFailure({ ...failed, geoWhy: attempt.why })
    } finally {
      setPhase(null)
    }
  }

  const label = (kind: 'in' | 'out', idle: string) => {
    if (phase?.kind !== kind) return idle
    return phase.step === 'locating' ? 'Finding your location…' : 'Recording…'
  }

  /* Where the day stands, in a word. Derived from the same two rows the
     buttons read, so the badge and the buttons can never disagree. */
  const dayState: 'open' | 'out' | 'in' | 'idle' = openNightShift
    ? 'open'
    : today?.check_out_at
      ? 'out'
      : today?.check_in_at
        ? 'in'
        : 'idle'
  const stateLabel = { idle: 'Not checked in', in: 'Checked in', out: 'Checked out', open: 'Night shift open' }[dayState]
  const clock = useNow(timezone)
  const geo = useGeoBadge()
  const greeting = clock.hour < 12 ? 'Good morning' : clock.hour < 17 ? 'Good afternoon' : 'Good evening'

  return (
    <section className="card att-hero">
      {camera && (
        <SelfieCapture
          onCancel={() => { setCamera(false); setFailure({ reason: 'selfie_required', message: 'A selfie is needed to punch in at your branch.', geoWhy: null }) }}
          onDone={(photo) => { setCamera(false); void punch('in', photo) }}
        />
      )}
      <div className="att-hero-bar">
        <span className={`att-state att-state-${dayState}`}>
          <span className="att-state-dot" />
          {stateLabel}
        </span>
        <span className="att-greet">{greeting}</span>
        <span className="att-clockpill">
          <IconClock size={14} />
          <span className="att-clockpill-time">{clock.time}</span>
          <span className="att-clockpill-sep" aria-hidden>•</span>
          <span>{clock.date}</span>
        </span>
        <span className={`att-geo att-geo-${geo.tone}`}>
          <IconPin size={14} /> {geo.label}
        </span>
      </div>
      <div className="att-punch">
        <div className="att-hero-main">
          {loading ? (
            <div className="att-skel-stack" role="status" aria-label="Reading today…">
              <span className="att-skel att-skel-pill" />
              <span className="att-skel att-skel-title" />
              <span className="att-skel att-skel-line" />
              <span className="att-skel att-skel-block" />
            </div>
          ) : error ? (
            <ErrorNote>{error}</ErrorNote>
          ) : (
            <>
              <div className="att-clock">
                {today?.check_in_at
                  ? clockTime(today.check_in_at, timezone)
                  : openNightShift
                    ? clockTime(openNightShift.check_in_at, timezone)
                    : 'Not in yet'}
              </div>
              <div className="att-clock-sub">
                {openNightShift
                  ? `Checked in on ${openNightShift.date} — a night shift still open. Punching out closes that day, not today.`
                  : today?.check_in_at
                    ? `Checked in today${today.shift_name ? ` · ${today.shift_name} ${today.shift_start_time}–${today.shift_end_time}` : ''}`
                    : null}
              </div>

              {/* Asked before the buttons, and only while a check-in is still
                  possible: once the day is open the declaration is made and
                  re-offering it would imply it could still be changed here. */}
              {canPunchIn && (
                <WorkModePicker value={workMode} onChange={setWorkMode} disabled={busy} />
              )}

              <label className="att-notefield">
                <span className="att-notefield-label">Note (optional)</span>
                <span className="att-inputwrap">
                  <input
                    className="att-note-input"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    maxLength={500}
                    placeholder="At the client's office today"
                    disabled={busy}
                  />
                  <IconEdit size={15} />
                </span>
              </label>

              <div className="att-actions">
                <button
                  className="btn btn-primary att-btn-in"
                  disabled={busy || !canPunchIn}
                  onClick={() => void punch('in')}
                >
                  {phase?.kind === 'in' ? <span className="att-btn-spin" aria-hidden /> : <IconCheck size={16} />}
                  {label('in', 'Punch in')}
                </button>
                <button
                  className="btn att-btn-out"
                  disabled={busy || !canPunchOut}
                  onClick={() => void punch('out')}
                >
                  {phase?.kind === 'out' ? <span className="att-btn-spin" aria-hidden /> : <IconSignOut size={16} />}
                  {label('out', 'Punch out')}
                </button>
                {manualOff ? (
                  <span className="muted-sm">Manual check-in and check-out is switched off for your company.</span>
                ) : !canPunchIn && !canPunchOut && (
                  <span className="muted-sm">Today is closed. Nothing left to punch.</span>
                )}
              </div>
            </>
          )}
        </div>

        <aside className="att-hero-side" aria-label="Today at a glance">
          <div className="att-pairs">
            <div className="att-info">
              <div className="att-info-head">
                <span className="att-pair-label">Status today</span>
                <span className="att-info-icon att-tone-brand"><IconInfo size={16} /></span>
              </div>
              <div className="att-pair-value">
                {today ? <StatusPill status={today.status} /> : <span>No record yet</span>}
              </div>
            </div>
            <div className="att-info">
              <div className="att-info-head">
                <span className="att-pair-label">Shift</span>
                <span className="att-info-icon att-tone-indigo"><IconClock size={16} /></span>
              </div>
              <div className="att-pair-value">{today?.shift_name ?? 'Unassigned'}</div>
              {today?.shift_start_time && (
                <div className="att-pair-meta">{today.shift_start_time} – {today.shift_end_time}</div>
              )}
            </div>
            <div className="att-info">
              <div className="att-info-head">
                <span className="att-pair-label">Checked out</span>
                <span className="att-info-icon att-tone-warn"><IconSignOut size={16} /></span>
              </div>
              <div className="att-pair-value">{clockTime(today?.check_out_at ?? null, timezone)}</div>
              {today?.check_in_at && !today.check_out_at && <div className="att-pair-meta">Pending exit punch.</div>}
            </div>
            <div className="att-info">
              <div className="att-info-head">
                <span className="att-pair-label">Worked</span>
                <span className="att-info-icon att-tone-good"><IconGauge size={16} /></span>
              </div>
              <div className="att-pair-value">{hm(today?.worked_minutes ?? 0)}</div>
            </div>
          </div>

          {today && <div style={{ marginTop: 10 }}><DayFlags day={today} /></div>}

          <div className="att-offices">
            {enforcement === 'required' && (
              <p style={{ margin: '0 0 6px' }}>
                <b>This organisation requires a location to punch.</b> If your browser blocks it,
                the punch is refused and you will need a regularisation — so allow location access
                when asked.
              </p>
            )}
            {enforcement === 'off' && (
              <p style={{ margin: '0 0 6px' }}>Location checks are off here. Nothing is measured.</p>
            )}
            {activeOffices.length > 0 ? (
              <>
                <div className="att-offices-head"><IconPin size={15} /> <b>Office locations:</b></div>
                <div className="att-offices-list">
                  {activeOffices.map((o) => (
                    <span key={o.id} className="att-office">
                      {o.name} <span className="att-chip">{o.radius_m} m</span>
                    </span>
                  ))}
                </div>
              </>
            ) : (
              enforcement !== 'off' && (
                <>No office locations are set up, so no punch can be verified against one.</>
              )
            )}
          </div>
        </aside>
      </div>

      {notice && (
        <div style={{ marginTop: 14 }}>
          <PunchVerdict notice={notice} timezone={timezone} />
        </div>
      )}
      {failure && (
        <div style={{ marginTop: 14 }}>
          <ErrorNote>
            {failure.message}
            {failure.geoWhy && failure.reason === 'location_required' && (
              <div className="att-verdict-detail">
                Your browser reported that {failure.geoWhy}.
              </div>
            )}
          </ErrorNote>
        </div>
      )}
    </section>
  )
}

/**
 * What actually happened, said honestly.
 *
 * An unverified punch is **accepted and flagged**, so this is never styled as
 * an error. The three cases it must keep apart: verified at an office; recorded
 * with no location at all; recorded outside the fence at a measured distance.
 */
function PunchVerdict({ notice, timezone }: { notice: PunchNotice; timezone: string | undefined }) {
  const { kind, result, geoWhy } = notice
  const stamp = clockTime(
    kind === 'in' ? result.record.check_in_at : result.record.check_out_at,
    timezone,
  )
  const verb = kind === 'in' ? 'Punched in' : 'Punched out'

  if (result.enforcement === 'off') {
    return (
      <div className="att-verdict att-verdict-plain">
        <b>
          {verb} at {stamp}.
        </b>{' '}
        {result.exempt_reason === 'manual' ? 'You are on Manual attendance, so you can punch from anywhere.'
          : result.exempt_reason === 'anywhere' ? 'You can punch from anywhere, so your location is not checked.'
          : 'Location checks are switched off for this organisation, so nothing was measured.'}
        {kind === 'out' && result.record.worked_minutes > 0 && (
          <div className="att-verdict-detail">
            Worked today: {hm(result.record.worked_minutes)}.
          </div>
        )}
      </div>
    )
  }

  if (result.is_geo_verified) {
    return (
      <div className="att-verdict att-verdict-ok">
        <b>
          {verb} at {stamp}
          {result.nearest_office_name ? ` — verified at ${result.nearest_office_name}` : ' — verified'}.
        </b>
        {kind === 'out' && result.record.worked_minutes > 0 && (
          <div className="att-verdict-detail">
            Worked today: {hm(result.record.worked_minutes)}.
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="att-verdict att-verdict-flag">
      <b>
        {verb} at {stamp}. Recorded, but not verified against an office.
      </b>
      <div className="att-verdict-detail">
        {geoWhy
          ? `Your location was not attached because ${geoWhy}. That is fine — the punch counts, it is simply marked unverified.`
          : result.distance_m != null
            ? `You were about ${result.distance_m} m from ${result.nearest_office_name ?? 'the nearest office'}, outside its area. The punch counts and is flagged; your manager may ask about it.`
            : 'There is no active office location to check against, so nothing could be verified.'}
        {kind === 'out' && result.record.worked_minutes > 0 && (
          <> Worked today: {hm(result.record.worked_minutes)}.</>
        )}
      </div>
    </div>
  )
}

/* -------------------------------------------------------------- calendar -- */

function monthBounds(month: string): { start: string; end: string } {
  const [y, m] = month.split('-').map(Number)
  return { start: isoDate(new Date(y, m - 1, 1)), end: isoDate(new Date(y, m, 0)) }
}

function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number)
  const d = new Date(y, m - 1 + delta, 1)
  return isoDate(d).slice(0, 7)
}

function monthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number)
  return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
}

const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

function MonthCalendar({
  month,
  onMonth,
  today,
  days,
  loading,
  refetching,
  error,
  selected,
  onSelect,
  timezone,
  requests,
  onFiled,
}: {
  month: string
  onMonth: (m: string) => void
  today: string
  days: AttendanceDay[] | undefined
  loading: boolean
  refetching: boolean
  error: string | null
  selected: string | null
  onSelect: (iso: string | null) => void
  timezone: string | undefined
  requests: RegRequest[] | undefined
  onFiled: () => void
}) {
  const byDate = useMemo(() => {
    const map = new Map<string, AttendanceDay>()
    for (const day of days ?? []) map.set(day.date, day)
    return map
  }, [days])

  const summary = useMemo(() => {
    const counts: Record<string, number> = {}
    let worked = 0
    let late = 0
    let missing = 0
    for (const day of days ?? []) {
      counts[day.status] = (counts[day.status] ?? 0) + 1
      worked += day.worked_minutes
      if (day.is_late) late += 1
      if (day.is_missing_punch) missing += 1
    }
    return { counts, worked, late, missing }
  }, [days])

  const { start, end } = monthBounds(month)
  const [firstY, firstM] = start.split('-').map(Number)
  const lateQ = useQuery<LateSummary>(`att-late:${month}`, () =>
    api.get<LateSummary>(`/attendance/late-summary?year=${firstY}&month=${firstM}`),
  )
  const lateRow = lateQ.data?.enabled ? lateQ.data.rows[0] : undefined
  const leading = (new Date(firstY, firstM - 1, 1).getDay() + 6) % 7
  const total = Number(end.split('-')[2])
  const cells: Array<string | null> = [
    ...Array<null>(leading).fill(null),
    ...Array.from({ length: total }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`),
  ]

  const selectedDay = selected ? (byDate.get(selected) ?? null) : null

  return (
    <section className="card att-calcard">
      <div className="card-head">
        <h2 className="card-title att-title-icon"><IconCalendar size={17} /> Calendar</h2>
        <div className="att-cal-nav">
          <button className="btn btn-sm" onClick={() => onMonth(shiftMonth(month, -1))} aria-label="Previous month">
            <IconArrowLeft size={14} />
          </button>
          <span className="att-cal-month">{monthLabel(month)}</span>
          <button className="btn btn-sm" onClick={() => onMonth(shiftMonth(month, 1))} aria-label="Next month">
            <IconChevronRight size={14} />
          </button>
          <button
            className="btn btn-sm"
            onClick={() => onMonth(today.slice(0, 7))}
            disabled={month === today.slice(0, 7)}
          >
            This month
          </button>
        </div>
      </div>

      {error && <ErrorNote>{error}</ErrorNote>}
      {loading && !days && <CalendarSkeleton />}

      {days && (
        <div className={refetching ? 'refetching' : undefined}>
          <div className="att-kpis">
            <StatTile icon={<IconCheck size={15} />} label="Present" value={String(summary.counts.present ?? 0)} accent="var(--status-good)" />
            <StatTile icon={<IconClose size={15} />} label="Absent" value={String(summary.counts.absent ?? 0)} accent={summary.counts.absent ? 'var(--status-critical)' : undefined} />
            <StatTile icon={<IconClock size={15} />} label="Half days" value={String(summary.counts.half_day ?? 0)} accent="var(--status-warn)" />
            <StatTile icon={<IconCalendar size={15} />} label="On leave" value={String(summary.counts.on_leave ?? 0)} accent="var(--prod)" />
            <StatTile
              icon={<IconGauge size={15} />}
              label="Worked"
              value={hm(summary.worked)}
              meta={`${summary.late} late · ${summary.missing} missing a check-out`}
            />
            {lateRow && (
              <StatTile
                icon={<IconClock size={15} />}
                label="Late / early"
                value={`${lateRow.late_count} / ${lateRow.free_count}`}
                meta={lateRow.penalty_milli_days > 0 ? `${lateRow.penalty_milli_days / 1000} day deduction` : undefined}
                accent={lateRow.penalty_milli_days > 0 ? 'var(--status-critical)' : undefined}
              />
            )}
          </div>

          {/* The grid renders even with nothing in it, rather than being
              replaced by the note: an empty month is precisely when somebody
              needs to open a day and ask for it to be corrected, and a page
              that swaps the calendar for a sentence takes that away. */}
          {
            <>
              <div className="att-cal-grid" role="grid" aria-label={`Attendance for ${monthLabel(month)}`}>
                {DOW.map((label) => (
                  <div key={label} className="att-cal-dow">
                    {label}
                  </div>
                ))}
                {cells.map((iso, index) => {
                  if (iso === null) return <div key={`blank-${index}`} className="att-cell att-cell-blank" />
                  const day = byDate.get(iso)
                  const number = Number(iso.slice(8))
                  const classes = [
                    'att-cell',
                    day ? `att-${day.status}` : 'att-cell-none',
                    iso === today ? 'att-cell-today' : '',
                    iso === selected ? 'att-cell-on' : '',
                  ]
                    .filter(Boolean)
                    .join(' ')
                  /* A day with no row is still selectable if it is in the past:
                     "I was on a client site all Tuesday and never punched" is
                     not an edge case, it is the case regularization exists for
                     (D-007), and before the nightly job runs there is no row to
                     click. A future day genuinely has nothing to say. */
                  const openable = Boolean(day) || iso <= today
                  return (
                    <button
                      key={iso}
                      type="button"
                      className={classes}
                      disabled={!openable}
                      aria-pressed={iso === selected}
                      onClick={() => onSelect(iso === selected ? null : iso)}
                      title={day ? `${longDate(iso)} — ${STATUS[day.status]?.label ?? day.status}` : longDate(iso)}
                    >
                      <span className="att-daynum">{number}</span>
                      {day && <span className="att-cell-label">{STATUS[day.status]?.short ?? day.status}</span>}
                      {day && <DayFlags day={day} />}
                      {day?.check_in_at && (
                        <span className="att-cell-time">
                          {clockTime(day.check_in_at, timezone)}
                          {day.check_out_at ? `–${clockTime(day.check_out_at, timezone)}` : ''}
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>

              <div className="att-legend">
                {(Object.keys(STATUS) as AttendanceStatus[]).map((key) => (
                  <span key={key} className="att-legend-item">
                    <span className={`att-swatch att-sw-${key}`} />
                    {STATUS[key].label}
                  </span>
                ))}
                <span className="att-legend-item">
                  <span className="att-swatch att-sw-none" />
                  No record yet
                </span>
              </div>
            </>
          }

          {selected &&
            (selectedDay ? (
              <DayDetail day={selectedDay} timezone={timezone} onClose={() => onSelect(null)}>
                <DayRegularization
                  key={selected}
                  date={selected}
                  day={selectedDay}
                  timeZone={timezone}
                  requests={requests}
                  onFiled={onFiled}
                  onBehalf={null}
                />
              </DayDetail>
            ) : (
              /* No attendance row at all — nothing was ever punched and the
                 nightly job has not classified the day yet. Approval creates
                 the row (D-007), so this is a perfectly fileable day; there is
                 simply no record to lay out above the form. */
              <AttDayModal
                title={longDate(selected)}
                subtitle="Nothing is recorded for this day yet. An approved correction creates the record."
                badge={<span className="att-modal-badge">No record</span>}
                onClose={() => onSelect(null)}
              >
                <DayRegularization
                  key={selected}
                  date={selected}
                  day={null}
                  timeZone={timezone}
                  requests={requests}
                  onFiled={onFiled}
                  onBehalf={null}
                />
              </AttDayModal>
            ))}
        </div>
      )}
    </section>
  )
}

/** Placeholder while the month loads: the same grid, so nothing jumps when it fills. */
function CalendarSkeleton() {
  return (
    <div role="status" aria-label="Loading the calendar">
      <div className="att-kpis">
        {Array.from({ length: 5 }, (_, i) => <span key={i} className="att-skel att-skel-kpi" />)}
      </div>
      <div className="att-cal-grid">
        {Array.from({ length: 28 }, (_, i) => <span key={i} className="att-skel att-skel-cell" />)}
      </div>
    </div>
  )
}

/**
 * One day, opened out.
 *
 * `children` is the slot the regularization block hangs off — the correction
 * form and that day's request history. It is a slot rather than a prop bundle
 * so `TeamAttendance` can mount the same detail box with the *on-behalf* form
 * inside it (D-008) without this component learning anything about
 * regularization, or about who is allowed to file one.
 */
export function DayDetail({
  day,
  timezone,
  onClose,
  children,
}: {
  day: AttendanceDay
  timezone: string | undefined
  onClose?: () => void
  children?: ReactNode
}) {
  const grid = (
      <div className="att-detail-grid">
        <div>
          <div className="att-pair-label">Checked in</div>
          <div className="att-pair-value">{clockTime(day.check_in_at, timezone)}</div>
          <div className="att-pair-meta">
            {/* A corrected punch must never read as GPS-confirmed. The service
                clears the coordinates on the half it moves, so "no location
                attached" would be technically true and thoroughly misleading —
                it sounds like the employee's browser refused, not like a human
                decided this time. */}
            {day.check_in_at
              ? day.check_in_source === 'regularized'
                ? 'Set by an approved correction — no location evidence'
                : day.is_geo_verified_in
                  ? 'Verified at an office'
                  : day.check_in_distance_m != null
                    ? `About ${day.check_in_distance_m} m from the nearest office`
                    : 'No location attached'
              : '—'}
            {day.check_in_source ? ` · ${day.check_in_source}` : ''}
          </div>
        </div>
        <div>
          <div className="att-pair-label">Checked out</div>
          <div className="att-pair-value">{clockTime(day.check_out_at, timezone)}</div>
          <div className="att-pair-meta">
            {day.check_out_at
              ? day.check_out_source === 'regularized'
                ? 'Set by an approved correction — no location evidence'
                : day.is_geo_verified_out
                  ? 'Verified at an office'
                  : day.check_out_distance_m != null
                    ? `About ${day.check_out_distance_m} m from the nearest office`
                    : 'No location attached'
              : 'Still open'}
            {day.check_out_source ? ` · ${day.check_out_source}` : ''}
          </div>
        </div>
        <div>
          <div className="att-pair-label">Worked</div>
          <div className="att-pair-value">{hm(day.worked_minutes)}</div>
        </div>
        <div>
          <div className="att-pair-label">Shift that day</div>
          <div className="att-pair-value">{day.shift_name ?? 'Unassigned'}</div>
          <div className="att-pair-meta">
            {day.shift_start_time ? `${day.shift_start_time} – ${day.shift_end_time}` : 'Nothing to be late for'}
          </div>
        </div>
        <div>
          <div className="att-pair-label">Punctuality</div>
          <div className="att-pair-value">
            {day.is_late ? `${day.late_minutes}m late` : day.check_in_at ? 'On time' : '—'}
          </div>
          <div className="att-pair-meta">
            {day.is_early_out ? `Left ${day.early_out_minutes}m early` : ''}
          </div>
        </div>
        <div>
          <div className="att-pair-label">Corrections</div>
          <div className="att-pair-value">
            {day.is_regularized ? 'Regularised' : day.has_pending_regularization ? 'Request pending' : 'None'}
          </div>
          <div className="att-pair-meta">
            {day.is_regularized
              ? 'Frozen — the nightly job will not revisit this day.'
              : day.has_pending_regularization
                ? 'Nothing changes until it is decided.'
                : ''}
          </div>
        </div>
      </div>

    )
  // Opened from a calendar or a list, the day is a popup over the page.
  if (onClose) {
    return (
      <AttDayModal
        title={`${day.user_name ? `${day.user_name} · ` : ''}${longDate(day.date)}`}
        subtitle={day.shift_name ? `Shift: ${day.shift_name}` : 'No shift assigned'}
        badge={<StatusPill status={day.status} />}
        onClose={onClose}
      >
        {grid}
        {children}
      </AttDayModal>
    )
  }
  return (
    <div className="att-detail">
      <div className="att-detail-head">
        <div className="att-detail-title">
          {day.user_name ? `${day.user_name} · ` : ''}
          {longDate(day.date)}
        </div>
        <StatusPill status={day.status} />
      </div>
      {grid}
      {children}
    </div>
  )
}

/** A day of attendance as a popup: title row with the status and a close
 *  button, a scrolling body. Escape or a click outside closes it. */
export function AttDayModal({ title, subtitle, badge, onClose, children }: {
  title: string
  subtitle?: ReactNode
  badge?: ReactNode
  onClose: () => void
  children: ReactNode
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = previous
    }
  }, [onClose])
  return createPortal(
    <div className="att-modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="att-modal" role="dialog" aria-modal="true" aria-label={title}>
        <div className="att-modal-head">
          <span className="att-modal-icon" aria-hidden><IconCalendar size={18} /></span>
          <div className="att-modal-titles">
            <h2>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          {badge}
          <button type="button" className="att-modal-close" aria-label="Close" onClick={onClose}>
            <IconClose size={16} />
          </button>
        </div>
        <div className="att-modal-body">{children}</div>
      </div>
    </div>,
    document.body,
  )
}

import { useEffect, useState, type ReactNode } from 'react'
import { api, ApiError, type User } from '../../api'
import { Badge, Btn, KV, Section, type Tone } from '../../kit'
import { Sheet } from '../../ui'
import './attendance.css'

/* Types mirror server/app/schemas/attendance.py and regularization.py */
export type AttendanceStatus = 'present' | 'absent' | 'half_day' | 'on_leave' | 'holiday' | 'weekly_off'
export type Enforcement = 'off' | 'flag_only' | 'required'
export type WorkMode = 'office' | 'work_from_home' | 'on_duty'

export interface AttendanceDay {
  date: string; status: AttendanceStatus
  check_in_at: string | null; check_out_at: string | null
  check_in_source: string | null; check_out_source: string | null
  worked_minutes: number
  is_geo_verified_in: boolean; is_geo_verified_out: boolean
  check_in_distance_m: number | null; check_out_distance_m: number | null
  shift_id: string | null; shift_name: string | null; shift_start_time: string | null; shift_end_time: string | null
  is_late: boolean; late_minutes: number; is_early_out: boolean; early_out_minutes: number
  is_missing_punch: boolean
  work_mode: WorkMode | null; note: string | null
  is_regularized: boolean; has_pending_regularization: boolean
  user_id: string | null; user_name: string | null
}
export interface PunchResult {
  record: AttendanceDay; is_geo_verified: boolean; distance_m: number | null
  nearest_office_name: string | null; enforcement: Enforcement
}
export interface OfficeLocation { id: string; name: string; address: string | null; lat: number | null; lng: number | null; radius_m: number; is_active: boolean }
export interface AttSettings {
  gps_tracking_enabled?: boolean; geofence_enforcement: Enforcement
  manual_enabled: boolean; manual_web_enabled: boolean; manual_mobile_enabled: boolean
}
export type RegStatus = 'pending' | 'approved' | 'rejected'
export interface RegRequest {
  id: string; user_id: string; date: string
  requested_check_in: string | null; requested_check_out: string | null
  reason: string; status: string
  created_by_user_id: string | null; reviewed_by_user_id: string | null; reviewed_at: string | null
  review_note: string | null; created_at: string
  user_name: string | null; reviewer_name: string | null; created_by_name: string | null
}

/* Role predicates (copied: importing hrms/index would create a cycle). */
export const isTeam = (u: User) => (u.data_scope ? u.data_scope !== 'self' : ['owner', 'admin', 'manager'].includes(u.role))
export const isAdmin = (u: User) => u.role === 'owner' || u.role === 'admin'
/** can_approve_regularization restricts, never grants: absent means allowed. */
export const canApproveReg = (u: User) => u.can_approve_regularization !== false

/* ---------------------------------------------------------------- helpers */
export function hm(minutes: number): string {
  const m = Math.max(0, Math.round(minutes))
  if (m === 0) return '—'
  const h = Math.floor(m / 60), r = m % 60
  return h === 0 ? `${r}m` : r === 0 ? `${h}h` : `${h}h ${r}m`
}
export const asUTC = (iso: string) => (/(?:Z|[+-]\d{2}:?\d{2})$/.test(iso) ? iso : `${iso}Z`)
const instant = (iso: string) => new Date(asUTC(iso))
export function clockTime(iso: string | null | undefined, tz?: string): string {
  if (!iso) return '—'
  try { return instant(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', timeZone: tz || undefined }) }
  catch { return instant(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) }
}
export function dateTimeText(iso: string | null | undefined, tz?: string): string {
  if (!iso) return '—'
  try { return instant(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone: tz || undefined }) }
  catch { return instant(iso).toLocaleString() }
}
export const isoDate = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
export function orgToday(tz: string | undefined): string {
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: tz || undefined, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()) }
  catch { return isoDate(new Date()) }
}
export function addDays(iso: string, delta: number): string {
  const [y, m, d] = iso.split('-').map(Number)
  return isoDate(new Date(y, m - 1, d + delta))
}
export function longDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
}
export function monthBounds(month: string) {
  const [y, m] = month.split('-').map(Number)
  return { start: isoDate(new Date(y, m - 1, 1)), end: isoDate(new Date(y, m, 0)) }
}
export const shiftMonth = (month: string, delta: number) => { const [y, m] = month.split('-').map(Number); return isoDate(new Date(y, m - 1 + delta, 1)).slice(0, 7) }
export const monthLabel = (month: string) => { const [y, m] = month.split('-').map(Number); return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' }) }

export interface TypedFailure { reason: string | null; message: string }
export function typedError(err: unknown): TypedFailure {
  if (err instanceof ApiError && err.reason) return { reason: err.reason, message: err.message }
  const raw = err instanceof Error ? err.message : String(err)
  if (raw.startsWith('{')) {
    try { const b = JSON.parse(raw) as { reason?: unknown; message?: unknown }; if (typeof b.message === 'string') return { reason: typeof b.reason === 'string' ? b.reason : null, message: b.message } } catch { /* plain */ }
  }
  return { reason: null, message: raw }
}

/** The organisation's timezone (GET /org/company is readable by everyone); device zone until it arrives. */
export function useOrgTz(): string | undefined {
  const [tz, setTz] = useState<string | undefined>(undefined)
  useEffect(() => {
    let live = true
    api.get<{ timezone?: string }>('/org/company').then((c) => { if (live && c.timezone) setTz(c.timezone) }).catch(() => undefined)
    return () => { live = false }
  }, [])
  return tz
}

/* ----- org-clock <-> instant (the server validates requested times in org tz) */
function zoneOffsetMs(utcMs: number, tz: string): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(utcMs))
  const g = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? '0')
  return Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second')) - utcMs
}
export function zonedWallToISO(dateISO: string, hhmm: string, plusDays: number, tz: string | undefined): string | null {
  const [y, m, d] = dateISO.split('-').map(Number)
  const [hh, mi] = hhmm.split(':').map(Number)
  if (![y, m, d, hh, mi].every((n) => Number.isFinite(n))) return null
  const wall = Date.UTC(y, m - 1, d + plusDays, hh, mi)
  if (!tz) return new Date(y, m - 1, d + plusDays, hh, mi).toISOString()
  try { const first = wall - zoneOffsetMs(wall, tz); return new Date(wall - zoneOffsetMs(first, tz)).toISOString() }
  catch { return new Date(y, m - 1, d + plusDays, hh, mi).toISOString() }
}
export function zonedHHMM(iso: string | null | undefined, tz: string | undefined): string {
  if (!iso) return ''
  try { return new Intl.DateTimeFormat('en-GB', { timeZone: tz || undefined, hourCycle: 'h23', hour: '2-digit', minute: '2-digit' }).format(instant(iso)) } catch { return '' }
}
function zonedDate(iso: string, tz: string | undefined): string {
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: tz || undefined, year: 'numeric', month: '2-digit', day: '2-digit' }).format(instant(iso)) } catch { return '' }
}
export const minutesBetween = (a: string | null, b: string | null) => (!a || !b ? null : Math.round((instant(b).getTime() - instant(a).getTime()) / 60000))
export function since(iso: string | null): string {
  if (!iso) return '—'
  const s = (Date.now() - instant(iso).getTime()) / 1000
  if (s < 90) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  return `${Math.floor(s / 86400)}d ago`
}
export function askedLabel(row: RegRequest, tz: string | undefined): string {
  const parts: string[] = []
  if (row.requested_check_in) parts.push(`in ${zonedHHMM(row.requested_check_in, tz)}`)
  if (row.requested_check_out) parts.push(`out ${zonedHHMM(row.requested_check_out, tz)}${zonedDate(row.requested_check_out, tz) !== row.date ? ' next day' : ''}`)
  return parts.join(' · ') || 'no change'
}
export function previewLabel(s: string | null, e: string | null, date: string, tz: string | undefined) {
  const parts: string[] = []
  if (s) parts.push(`in ${zonedHHMM(s, tz)}`)
  if (e) parts.push(`out ${zonedHHMM(e, tz)}${zonedDate(e, tz) !== date ? ' next day' : ''}`)
  return parts.join(' · ')
}
export const filerLabel = (r: RegRequest) => (!r.created_by_user_id || r.created_by_user_id === r.user_id ? null : r.created_by_name ?? 'someone else')
export function supersededIds(rows: RegRequest[]): Map<string, RegRequest> {
  const latest = new Map<string, RegRequest>()
  for (const r of rows) {
    if (r.status !== 'approved') continue
    const k = `${r.user_id}|${r.date}`, h = latest.get(k)
    if (!h || (r.reviewed_at ?? r.created_at) > (h.reviewed_at ?? h.created_at)) latest.set(k, r)
  }
  const out = new Map<string, RegRequest>()
  for (const r of rows) { if (r.status !== 'approved') continue; const w = latest.get(`${r.user_id}|${r.date}`); if (w && w.id !== r.id) out.set(r.id, w) }
  return out
}

/* --------------------------------------------------------------- display */
export const STATUS: Record<AttendanceStatus, { label: string; short: string; tone: Tone }> = {
  present: { label: 'Present', short: 'Present', tone: 'good' },
  absent: { label: 'Absent', short: 'Absent', tone: 'bad' },
  half_day: { label: 'Half day', short: 'Half', tone: 'warn' },
  on_leave: { label: 'On leave', short: 'Leave', tone: 'info' },
  holiday: { label: 'Holiday', short: 'Holiday', tone: 'info' },
  weekly_off: { label: 'Weekly off', short: 'Off', tone: 'mute' },
}
export const StatusBadge = ({ status }: { status: AttendanceStatus }) => <Badge tone={STATUS[status]?.tone ?? 'mute'}>{STATUS[status]?.label ?? status}</Badge>
export const REG_TONE: Record<string, Tone> = { pending: 'warn', approved: 'good', rejected: 'bad' }
export const RegBadge = ({ status }: { status: string }) => <Badge tone={REG_TONE[status] ?? 'mute'}>{status === 'pending' ? 'Awaiting decision' : status}</Badge>
export const WORK_MODE_LABEL: Record<string, string> = { office: 'Office', work_from_home: 'Work from home', on_duty: 'On duty' }

export function DayFlags({ day }: { day: AttendanceDay }) {
  const f: { k: string; cls: string; t: string }[] = []
  if (day.work_mode && day.work_mode !== 'office') f.push({ k: 'm', cls: 'mode', t: day.work_mode === 'work_from_home' ? 'WFH' : 'ON DUTY' })
  if (day.is_late) f.push({ k: 'l', cls: 'late', t: `LATE ${day.late_minutes}m` })
  if (day.is_early_out) f.push({ k: 'e', cls: 'late', t: `EARLY ${day.early_out_minutes}m` })
  if (day.is_missing_punch) f.push({ k: 'x', cls: 'bad', t: 'NO OUT' })
  if (day.is_regularized) f.push({ k: 'r', cls: 'mode', t: 'FIXED' })
  if (day.has_pending_regularization) f.push({ k: 'p', cls: 'mode', t: 'PENDING' })
  if (day.check_in_at && !day.is_geo_verified_in && day.check_in_source !== 'regularized') f.push({ k: 'g', cls: 'geo', t: 'UNVERIFIED' })
  if (!f.length) return null
  return <div className="at-flags">{f.map((x) => <span key={x.k} className={`at-flag ${x.cls}`}>{x.t}</span>)}</div>
}

function geoLine(at: string | null, src: string | null, verified: boolean, dist: number | null) {
  if (!at) return null
  const base = src === 'regularized' ? 'Set by an approved correction — no location evidence'
    : verified ? 'Verified at an office' : dist != null ? `About ${dist} m from the nearest office` : 'No location attached'
  return `${base}${src ? ` · ${src}` : ''}`
}

/** Every per-day field in one sheet; `children` hangs the corrections block off it. */
export function DayDetailBody({ day, tz, children }: { day: AttendanceDay; tz: string | undefined; children?: ReactNode }) {
  return (
    <>
      <div className="at-sheet-status"><StatusBadge status={day.status} /><DayFlags day={day} /></div>
      <Section title="Punches">
        <KV label="Checked in" value={clockTime(day.check_in_at, tz)} />
        <KV label="Check-in location" value={geoLine(day.check_in_at, day.check_in_source, day.is_geo_verified_in, day.check_in_distance_m)} />
        <KV label="Checked out" value={day.check_out_at ? clockTime(day.check_out_at, tz) : day.check_in_at ? 'Still open' : '—'} />
        <KV label="Check-out location" value={geoLine(day.check_out_at, day.check_out_source, day.is_geo_verified_out, day.check_out_distance_m)} />
        <KV label="Worked" value={hm(day.worked_minutes)} />
        <KV label="Work mode" value={day.work_mode ? WORK_MODE_LABEL[day.work_mode] : null} />
        <KV label="Note" value={day.note} />
      </Section>
      <Section title="Shift and punctuality">
        <KV label="Shift" value={day.shift_name ?? 'Unassigned'} />
        <KV label="Shift time" value={day.shift_start_time ? `${day.shift_start_time} – ${day.shift_end_time}` : null} />
        <KV label="Punctuality" value={day.is_late ? `${day.late_minutes}m late` : day.check_in_at ? 'On time' : null} />
        <KV label="Early out" value={day.is_early_out ? `${day.early_out_minutes}m early` : null} />
        <KV label="Corrections" value={day.is_regularized ? 'Regularised (frozen)' : day.has_pending_regularization ? 'Request pending' : 'None'} />
      </Section>
      {children}
    </>
  )
}

/* ------------------------------------------------- regularization pieces */
export function Outcome({ row, tz, supersededBy }: { row: RegRequest; tz: string | undefined; supersededBy?: RegRequest }) {
  const who = <small className="block muted">{row.reviewer_name ? `${row.reviewer_name} · ` : ''}{dateTimeText(row.reviewed_at, tz)}{!row.reviewer_name && row.reviewed_at ? ' (reviewer no longer on the system)' : ''}</small>
  if (row.status === 'pending') return <small className="block muted">Nothing has changed yet. Filed {since(row.created_at)} · {dateTimeText(row.created_at, tz)}</small>
  if (row.status === 'rejected') return <div className="at-out"><b>Nothing was changed.</b> The record stands as it was.{row.review_note && <div className="at-quote">“{row.review_note}”</div>}{who}<small className="block muted">You can file a corrected request for the same day.</small></div>
  return (
    <div className="at-out"><b>Written to the record as {askedLabel(row, tz)}.</b>
      {row.review_note && <div className="at-quote">“{row.review_note}”</div>}{who}
      {supersededBy ? <small className="block muted">Replaced by a later correction approved {dateTimeText(supersededBy.reviewed_at, tz)}; the record now reads {askedLabel(supersededBy, tz)}.</small>
        : <small className="block muted">The corrected punch carries no location evidence, and the nightly job will not touch this day again.</small>}
    </div>
  )
}

export function RequestCard({ row, tz, supersededBy, showName, onOpenDay }: { row: RegRequest; tz: string | undefined; supersededBy?: RegRequest; showName?: boolean; onOpenDay?: () => void }) {
  const filer = filerLabel(row)
  return (
    <div className="at-req">
      <div className="between"><b>{showName ? `${row.user_name ?? 'Unnamed'} · ` : ''}{longDate(row.date)}</b><RegBadge status={row.status} /></div>
      <div className="at-asked">{askedLabel(row, tz)}</div>
      {filer && <small className="muted">filed by {filer}</small>}
      <div className="at-quote">“{row.reason}”</div>
      <Outcome row={row} tz={tz} supersededBy={supersededBy} />
      {onOpenDay && <button className="link" onClick={onOpenDay}>Open day</button>}
    </div>
  )
}

interface Draft { wantIn: boolean; wantOut: boolean; inTime: string; outTime: string; outNextDay: boolean; reason: string }
const firstDraft = (day: AttendanceDay | null | undefined, tz: string | undefined): Draft => ({
  wantIn: !day?.check_in_at, wantOut: !day?.check_out_at,
  inTime: zonedHHMM(day?.check_in_at, tz) || day?.shift_start_time?.slice(0, 5) || '09:00',
  outTime: zonedHHMM(day?.check_out_at, tz) || day?.shift_end_time?.slice(0, 5) || '18:00',
  outNextDay: false, reason: '',
})

export function RegularizationForm({ date, day, tz, onBehalf, onFiled }: { date: string; day: AttendanceDay | null | undefined; tz: string | undefined; onBehalf: { userId: string; name: string } | null; onFiled: () => void }) {
  const [d, setD] = useState<Draft>(() => firstDraft(day, tz))
  const [busy, setBusy] = useState(false)
  const [fail, setFail] = useState<TypedFailure | null>(null)
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((p) => ({ ...p, [k]: v }))
  const s = d.wantIn ? zonedWallToISO(date, d.inTime, 0, tz) : null
  const e = d.wantOut ? zonedWallToISO(date, d.outTime, d.outNextDay ? 1 : 0, tz) : null
  const problems: string[] = []
  if (!d.wantIn && !d.wantOut) problems.push('Tick at least one punch. A request that changes nothing cannot be approved.')
  if (!d.reason.trim()) problems.push('Give a reason — the manager deciding this has nothing else to go on.')
  if (s && e && e <= s) problems.push(d.outNextDay ? 'The check-out is still not after the check-in.' : 'The check-out is earlier than the check-in. If this was a night shift, tick “next morning”.')
  const span = minutesBetween(s, e)
  async function submit() {
    setBusy(true); setFail(null)
    try {
      await api.post(onBehalf ? `/regularization/on-behalf/${onBehalf.userId}` : '/regularization', { date, requested_check_in: s, requested_check_out: e, reason: d.reason.trim() })
      setD(firstDraft(day, tz)); onFiled()
    } catch (err) { setFail(typedError(err)) } finally { setBusy(false) }
  }
  return (
    <div className="at-form">
      <label className="check"><input type="checkbox" checked={d.wantIn} disabled={busy} onChange={(x) => set('wantIn', x.target.checked)} /> Correct the check-in</label>
      <input type="time" value={d.inTime} disabled={busy || !d.wantIn} onChange={(x) => set('inTime', x.target.value)} />
      <small className="muted">{day?.check_in_at ? `Currently ${zonedHHMM(day.check_in_at, tz)}. Leave unticked if it is right — approval overwrites whatever it touches.` : 'No check-in was ever recorded for this day.'}</small>
      <label className="check"><input type="checkbox" checked={d.wantOut} disabled={busy} onChange={(x) => set('wantOut', x.target.checked)} /> Correct the check-out</label>
      <input type="time" value={d.outTime} disabled={busy || !d.wantOut} onChange={(x) => set('outTime', x.target.value)} />
      <label className="check"><input type="checkbox" checked={d.outNextDay} disabled={busy || !d.wantOut} onChange={(x) => set('outNextDay', x.target.checked)} /> …the next morning (night shift)</label>
      <small className="muted">{day?.check_out_at ? `Currently ${zonedHHMM(day.check_out_at, tz)}.` : 'No check-out was recorded, so this day never closed.'}</small>
      <textarea rows={3} maxLength={2000} value={d.reason} disabled={busy} onChange={(x) => set('reason', x.target.value)}
        placeholder={onBehalf ? 'Laptop was with IT all morning; confirmed with the site register.' : 'Was at the client site from 08:30 and could not reach the punch screen.'} />
      <div className="at-preview">Asking for <b>{s || e ? previewLabel(s, e, date, tz) : '—'}</b> on {longDate(date)}{span !== null && span > 0 ? ` · ${hm(span)} worked` : ''}{tz ? ` · times are ${tz}` : ''}</div>
      {problems.length > 0 && <ul className="at-problems">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
      {fail && <div className="err">{fail.message}{fail.reason === 'pending_request_exists' && ' Only a pending request blocks a new one.'}</div>}
      <Btn kind="primary" busy={busy} disabled={problems.length > 0} onClick={() => void submit()}>{onBehalf ? `File for ${onBehalf.name}` : 'Ask for this correction'}</Btn>
      {onBehalf && <small className="muted">Recorded as filed by you on {onBehalf.name}’s behalf.</small>}
    </div>
  )
}

export function DayRegularization({ date, day, tz, requests, onFiled, onBehalf, canFile = true }: { date: string; day: AttendanceDay | null | undefined; tz: string | undefined; requests: RegRequest[] | undefined; onFiled: () => void; onBehalf: { userId: string; name: string } | null; canFile?: boolean }) {
  const [open, setOpen] = useState(false)
  const mine = (requests ?? []).filter((r) => r.date === date)
  const sup = supersededIds(requests ?? [])
  const pending = mine.find((r) => r.status === 'pending')
  const future = date > orgToday(tz)
  return (
    <Section title="Corrections" right={canFile && !pending && !future ? <button className="link" onClick={() => setOpen(!open)}>{open ? 'Cancel' : onBehalf ? 'File a correction' : 'Ask for a correction'}</button> : undefined}>
      {mine.length ? mine.map((r) => <RequestCard key={r.id} row={r} tz={tz} supersededBy={sup.get(r.id)} />)
        : <small className="muted block">{future ? 'This day has not happened yet, so there is nothing to correct.' : 'No correction has ever been asked for on this day.'}</small>}
      {!canFile ? <small className="muted block">Filing on somebody else’s behalf is a separate permission an administrator can switch on for you.</small>
        : pending ? <small className="muted block">A request for this day is already open, so a second one cannot be filed until it is decided.</small>
        : open && <RegularizationForm date={date} day={day} tz={tz} onBehalf={onBehalf} onFiled={() => { setOpen(false); onFiled() }} />}
    </Section>
  )
}

export function DaySheet({ date, day, tz, onClose, requests, onFiled, onBehalf, canFile, name }: { date: string; day: AttendanceDay | null; tz: string | undefined; onClose: () => void; requests: RegRequest[] | undefined; onFiled: () => void; onBehalf: { userId: string; name: string } | null; canFile?: boolean; name?: string }) {
  const reg = <DayRegularization key={date} date={date} day={day} tz={tz} requests={requests} onFiled={onFiled} onBehalf={onBehalf} canFile={canFile} />
  return (
    <Sheet title={`${name ? name + ' · ' : ''}${longDate(date)}`} onClose={onClose}>
      <div className="at-sheetbody">
        {day ? <DayDetailBody day={day} tz={tz}>{reg}</DayDetailBody>
          : <><small className="muted block">Nothing is recorded for this day — no punch, and the nightly job has not classified it yet. An approved correction creates the record from scratch.</small>{reg}</>}
      </div>
    </Sheet>
  )
}

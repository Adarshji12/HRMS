import { useEffect, useMemo, useRef, useState } from 'react'
import { api, qs } from '../../api'
import { Btn, Chips, IconBtn } from '../../kit'
import { Empty, ErrorBox, Spinner, useLoad } from '../../ui'
import {
  type AttendanceDay, type AttendanceStatus, type AttSettings, type OfficeLocation, type PunchResult, type RegRequest, type TypedFailure, type WorkMode,
  DayFlags, DaySheet, StatusBadge, STATUS, WORK_MODE_LABEL, addDays, asUTC, clockTime, hm, longDate, monthBounds, monthLabel, orgToday, shiftMonth, typedError,
} from './common'
import Selfie from './Selfie'
import { dutyTrackingSupported, openLocationSettings, syncDutyTracking, useDutyStatus } from './dutyTracking'

interface Fix { lat: number; lng: number; accuracy_m: number | null }
const GEO_REASON: Record<number, string> = { 1: 'you did not allow location access', 2: 'your device could not work out where it is', 3: 'finding your location took too long' }
const GEO_TIMEOUT = 8000
const GEO_GOOD_ENOUGH_M = 50
const toFix = (p: GeolocationPosition): Fix => { const a = p.coords.accuracy; return { lat: p.coords.latitude, lng: p.coords.longitude, accuracy_m: Number.isFinite(a) ? Math.min(100000, Math.max(0, Math.round(a))) : null } }

/** The first reading is often a rough network guess; watch a few seconds and keep the most accurate one (same as desktop). */
function requestFix(): Promise<{ fix: Fix | null; why: string | null }> {
  return new Promise((resolve) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) return resolve({ fix: null, why: 'this device cannot report a location' })
    let best: GeolocationPosition | null = null
    let done = false
    let watch = -1
    let lastError = 3
    const finish = (v: { fix: Fix | null; why: string | null }) => {
      if (done) return
      done = true; window.clearTimeout(timer); if (watch !== -1) navigator.geolocation.clearWatch(watch); resolve(v)
    }
    const timer = window.setTimeout(() => finish(best ? { fix: toFix(best), why: null } : { fix: null, why: GEO_REASON[lastError] ?? 'finding your location took too long' }), GEO_TIMEOUT)
    watch = navigator.geolocation.watchPosition(
      (p) => { if (!best || p.coords.accuracy < best.coords.accuracy) best = p; if (p.coords.accuracy <= GEO_GOOD_ENOUGH_M) finish({ fix: toFix(p), why: null }) },
      (e) => { lastError = e.code; if (e.code === 1) finish({ fix: null, why: GEO_REASON[1] }) },
      { enableHighAccuracy: true, timeout: GEO_TIMEOUT, maximumAge: 15000 })
    if (done) navigator.geolocation.clearWatch(watch)
  })
}

/** Shares the position with managers while this screen is open, when HR allows it (same as desktop LocationSharing). */
function useLocationSharing(allowed: boolean) {
  const [note, setNote] = useState<string | null>(null)
  const latest = useRef<GeolocationPosition | null>(null)
  useEffect(() => {
    if (!allowed) return
    if (!('geolocation' in navigator)) { setNote('This device cannot share a location.'); return }
    const watch = navigator.geolocation.watchPosition((p) => { latest.current = p; setNote(null) },
      (e) => setNote(e.code === e.PERMISSION_DENIED ? 'Location permission was refused.' : 'Your position is not available right now.'),
      { enableHighAccuracy: true, maximumAge: 30000, timeout: 30000 })
    const send = () => {
      const p = latest.current; if (!p) return; latest.current = null
      void api.post('/location/pings', { points: [{ lat: p.coords.latitude, lng: p.coords.longitude, accuracy_m: p.coords.accuracy, speed_mps: p.coords.speed ?? null, at: new Date(p.timestamp).toISOString() }] }).catch(() => undefined)
    }
    const first = window.setTimeout(send, 4000), timer = window.setInterval(send, 60000)
    return () => { navigator.geolocation.clearWatch(watch); window.clearTimeout(first); window.clearInterval(timer) }
  }, [allowed])
  return allowed ? note : null
}

function useNow(tz: string | undefined) {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => { const id = window.setInterval(() => setNow(new Date()), 1000); return () => window.clearInterval(id) }, [])
  const o = (x: Intl.DateTimeFormatOptions): Intl.DateTimeFormatOptions => { try { new Intl.DateTimeFormat(undefined, { timeZone: tz || undefined }); return { ...x, timeZone: tz || undefined } } catch { return x } }
  return { time: now.toLocaleTimeString(undefined, o({ hour: '2-digit', minute: '2-digit', second: '2-digit' })), date: now.toLocaleDateString(undefined, o({ weekday: 'short', month: 'short', day: 'numeric' })) }
}

const MODES: { value: WorkMode }[] = [{ value: 'office' }, { value: 'work_from_home' }, { value: 'on_duty' }]
interface Notice { kind: 'in' | 'out'; result: PunchResult; geoWhy: string | null }

export default function MyAttendanceTab({ tz, requests, reloadRegs }: { tz: string | undefined; requests: RegRequest[] | undefined; reloadRegs: () => void }) {
  const today = orgToday(tz)
  const [month, setMonth] = useState(() => today.slice(0, 7))
  const [view, setView] = useState<'calendar' | 'list'>('calendar')
  const [selected, setSelected] = useState<string | null>(null)

  const todayQ = useLoad(() => api.get<AttendanceDay | null>('/attendance/me/today'), [])
  const yestQ = useLoad(() => api.get<AttendanceDay[]>(`/attendance/me${qs({ start: addDays(today, -1), end: addDays(today, -1) })}`), [today])
  const settingsQ = useLoad(() => api.get<AttSettings>('/attendance/settings'), [])
  const officesQ = useLoad(() => api.get<OfficeLocation[]>('/attendance/locations'), [])
  const b = monthBounds(month)
  const monthQ = useLoad(() => api.get<AttendanceDay[]>(`/attendance/me${qs({ start: b.start, end: b.end })}`), [month])
  // In the Android app, duty tracking (dutyTracking.ts) shares location during the shift instead.
  const gpsNote = useLocationSharing(!dutyTrackingSupported() && settingsQ.data?.gps_tracking_enabled !== false && !!settingsQ.data)

  const reloadAll = () => { void todayQ.reload(); void yestQ.reload(); void monthQ.reload() }
  const sel = selected ? monthQ.data?.find((d) => d.date === selected) ?? null : null

  return (
    <>
      <PunchCard today={todayQ.data} loading={todayQ.loading && !todayQ.data} error={todayQ.error} yesterday={yestQ.data?.[0] ?? null}
        settings={settingsQ.data} offices={officesQ.data} tz={tz} gpsNote={gpsNote} onPunched={reloadAll} onRefresh={() => { reloadAll(); void settingsQ.reload(); void officesQ.reload() }} />
      <Month month={month} setMonth={setMonth} today={today} days={monthQ.data} loading={monthQ.loading} error={monthQ.error} reload={monthQ.reload}
        view={view} setView={setView} onSelect={setSelected} tz={tz} />
      {selected && <DaySheet date={selected} day={sel} tz={tz} onClose={() => setSelected(null)} requests={requests} onBehalf={null}
        onFiled={() => { reloadRegs(); reloadAll() }} />}
    </>
  )
}

function PunchCard({ today, loading, error, yesterday, settings, offices, tz, gpsNote, onPunched, onRefresh }: {
  today: AttendanceDay | null | undefined; loading: boolean; error: string | null; yesterday: AttendanceDay | null
  settings: AttSettings | null; offices: OfficeLocation[] | null; tz: string | undefined; gpsNote: string | null; onPunched: () => void; onRefresh: () => void
}) {
  const [phase, setPhase] = useState<{ kind: 'in' | 'out'; step: 'locating' | 'sending' } | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [failure, setFailure] = useState<(TypedFailure & { geoWhy: string | null }) | null>(null)
  const [note, setNote] = useState('')
  const [mode, setMode] = useState<WorkMode>('office')
  const [camera, setCamera] = useState(false)
  const duty = useDutyStatus()
  const clock = useNow(tz)
  const enforcement = settings?.geofence_enforcement
  const manualOff = Boolean(settings && (!settings.manual_enabled || !settings.manual_mobile_enabled))
  const busy = phase !== null
  // Yesterday's open punch counts as a running night shift only while it is recent; older than
  // 16h it is a forgotten punch-out (fixed by regularisation) and must not block today's punch in.
  // Only a night shift carries over midnight; a day shift left open yesterday is a missed check-out.
  const yesterdayNight = Boolean(yesterday?.shift_start_time && yesterday?.shift_end_time
    && yesterday.shift_end_time <= yesterday.shift_start_time)
  const openNight = yesterday && yesterday.check_in_at && !yesterday.check_out_at && !today?.check_in_at && yesterdayNight
    && Date.now() - Date.parse(asUTC(yesterday.check_in_at)) < 16 * 3600_000 ? yesterday : null
  const canIn = !manualOff && !today?.check_in_at && !openNight
  const canOut = !manualOff && Boolean((today?.check_in_at && !today.check_out_at) || openNight)
  const active = (offices ?? []).filter((o) => o.is_active)
  const dayState: 'open' | 'out' | 'in' | 'idle' = openNight ? 'open' : today?.check_out_at ? 'out' : today?.check_in_at ? 'in' : 'idle'
  const stateLabel = { idle: 'Not checked in', in: 'Checked in', out: 'Checked out', open: 'Night shift open' }[dayState]

  async function punch(kind: 'in' | 'out', selfie: string | null = null) {
    setNotice(null); setFailure(null); setPhase({ kind, step: 'locating' })
    const a = await requestFix()
    setPhase({ kind, step: 'sending' })
    try {
      const result = await api.post<PunchResult>(`/attendance/punch/${kind}`, {
        lat: a.fix?.lat ?? null, lng: a.fix?.lng ?? null, accuracy_m: a.fix?.accuracy_m ?? null,
        source: 'mobile_web', note: note.trim() || null, work_mode: kind === 'in' ? mode : null,
        ...(selfie ? { selfie } : {}),
      })
      setNotice({ kind, result, geoWhy: a.why }); setNote(''); setMode('office'); onPunched()
      void syncDutyTracking() // punch in starts duty tracking on the phone; punch out stops it
    } catch (e) {
      const failed = typedError(e)
      // The branch wants a selfie: open the camera, then punch again with the photo.
      if (kind === 'in' && failed.reason === 'selfie_required' && !selfie) setCamera(true)
      else setFailure({ ...failed, geoWhy: a.why })
    } finally { setPhase(null) }
  }
  const label = (kind: 'in' | 'out', idle: string) => (phase?.kind !== kind ? idle : phase.step === 'locating' ? 'Finding your location…' : 'Recording…')

  return (
    <div className="card at-hero">
      {camera && (
        <Selfie
          onCancel={() => { setCamera(false); setFailure({ reason: 'selfie_required', message: 'A selfie is needed to punch in at your branch.', geoWhy: null }) }}
          onDone={(shot) => { setCamera(false); void punch('in', shot) }}
        />
      )}
      <div className="at-bar">
        <span className={`at-state ${dayState}`}>{stateLabel}</span>
        <small className="muted grow">{clock.time} · {clock.date}</small>
        <IconBtn icon="refresh" label="Refresh" onClick={onRefresh} />
      </div>
      {loading ? <Spinner /> : error ? <ErrorBox text={error} retry={onRefresh} /> : (
        <>
          <div className="at-time">{today?.check_in_at ? clockTime(today.check_in_at, tz) : openNight ? clockTime(openNight.check_in_at, tz) : 'Not in yet'}</div>
          {(openNight || today?.check_in_at) && <small className="muted">{openNight ? `Checked in on ${openNight.date} — a night shift still open. Punching out closes that day, not today.`
            : `Checked in today${today?.shift_name ? ` · ${today.shift_name} ${today.shift_start_time}–${today.shift_end_time}` : ''}`}</small>}
          {canIn && (
            <div className="at-modes" role="radiogroup" aria-label="Where are you working?">
              <b style={{ fontSize: 13 }}>Where are you working?</b>
              {MODES.map((m) => (
                <button key={m.value} type="button" disabled={busy} className={`at-mode ${mode === m.value ? 'on' : ''}`} onClick={() => setMode(m.value)}>
                  <b>{WORK_MODE_LABEL[m.value]}</b>
                </button>
              ))}
            </div>
          )}
          <label className="ff"><span className="fl">Note (optional)</span>
            <input value={note} maxLength={500} disabled={busy} onChange={(e) => setNote(e.target.value)} placeholder="At the client's office today" />
            </label>
          <div className="two">
            <Btn kind="primary" disabled={busy || !canIn} onClick={() => void punch('in')}>{label('in', 'Punch in')}</Btn>
            <Btn kind="danger" disabled={busy || !canOut} onClick={() => void punch('out')}>{label('out', 'Punch out')}</Btn>
          </div>
          {!openNight && !today?.check_in_at && yesterday?.check_in_at && !yesterday.check_out_at && <small className="muted">Punch-out missing for {yesterday.date}.</small>}
          {manualOff ? <small className="muted">Manual check-in and check-out is switched off for your company.</small>
            : !canIn && !canOut && <small className="muted">Today is closed. Nothing left to punch.</small>}
          {notice && <Verdict n={notice} tz={tz} />}
          {failure && <div className="err">{failure.message}{failure.geoWhy && failure.reason === 'location_required' && <small className="block">Your phone reported that {failure.geoWhy}.</small>}</div>}
          {failure?.reason === 'selfie_required' && canIn && <Btn kind="primary" disabled={busy} onClick={() => { setFailure(null); setCamera(true) }}>Take selfie & punch in</Btn>}
          <div className="at-gl">
            <div><small>Status today</small>{today ? <StatusBadge status={today.status} /> : <b>No record yet</b>}</div>
            <div><small>Shift</small><b>{today?.shift_name ?? 'Unassigned'}</b>{today?.shift_start_time && <small>{`${today.shift_start_time} – ${today.shift_end_time}`}</small>}</div>
            <div><small>Checked out</small><b>{clockTime(today?.check_out_at, tz)}</b></div>
            <div><small>Worked</small><b>{hm(today?.worked_minutes ?? 0)}</b></div>
          </div>
          {today && <DayFlags day={today} />}
          <div className="at-offices">
            {enforcement === 'required' && <p><b>This organisation requires a location to punch.</b> If it is blocked the punch is refused and you will need a regularisation — allow location access when asked.</p>}
            {active.length > 0 ? <><b>Office locations:</b><div>{active.map((o) => <span key={o.id} className="at-chip">{o.name} · {o.radius_m} m</span>)}</div></>
              : enforcement !== 'off' && <p>No office locations are set up, so no punch can be verified against one.</p>}
            {gpsNote && <p>{gpsNote}</p>}
          </div>
          {duty === 'blocked' && (
            <div className="err">Location is off or not allowed.
              <Btn kind="ghost" onClick={() => void openLocationSettings()}>Open settings</Btn>
            </div>
          )}
        </>
      )}
    </div>
  )
}

function Verdict({ n, tz }: { n: Notice; tz: string | undefined }) {
  const { kind, result, geoWhy } = n
  const stamp = clockTime(kind === 'in' ? result.record.check_in_at : result.record.check_out_at, tz)
  const verb = kind === 'in' ? 'Punched in' : 'Punched out'
  const worked = kind === 'out' && result.record.worked_minutes > 0 ? ` Worked today: ${hm(result.record.worked_minutes)}.` : ''
  if (result.enforcement === 'off') return <div className="at-verdict"><b>{verb} at {stamp}.</b>{result.exempt_reason ? '' : ' Location checks are switched off for this organisation, so nothing was measured.'}{worked}</div>
  if (result.is_geo_verified) return <div className="at-verdict ok"><b>{verb} at {stamp}{result.nearest_office_name ? ` — verified at ${result.nearest_office_name}` : ' — verified'}.</b>{worked}</div>
  return (
    <div className="at-verdict flag"><b>{verb} at {stamp}. Recorded, but not verified against an office.</b>{' '}
      {geoWhy ? `Your location was not attached because ${geoWhy}. That is fine — the punch counts, it is simply marked unverified.`
        : result.distance_m != null ? `You were about ${result.distance_m} m from ${result.nearest_office_name ?? 'the nearest office'}, outside its area. The punch counts and is flagged; your manager may ask about it.`
          : 'There is no active office location to check against, so nothing could be verified.'}{worked}</div>
  )
}

function Month({ month, setMonth, today, days, loading, error, reload, view, setView, onSelect, tz }: {
  month: string; setMonth: (m: string) => void; today: string; days: AttendanceDay[] | null; loading: boolean; error: string | null; reload: () => void
  view: 'calendar' | 'list'; setView: (v: 'calendar' | 'list') => void; onSelect: (d: string) => void; tz: string | undefined
}) {
  const byDate = useMemo(() => new Map((days ?? []).map((d) => [d.date, d])), [days])
  const sum = useMemo(() => {
    const c: Record<string, number> = {}; let worked = 0, late = 0, missing = 0
    for (const d of days ?? []) { c[d.status] = (c[d.status] ?? 0) + 1; worked += d.worked_minutes; if (d.is_late) late++; if (d.is_missing_punch) missing++ }
    return { c, worked, late, missing }
  }, [days])
  const { start, end } = monthBounds(month)
  const [fy, fm] = start.split('-').map(Number)
  const leading = (new Date(fy, fm - 1, 1).getDay() + 6) % 7
  const cells: (string | null)[] = [...Array<null>(leading).fill(null), ...Array.from({ length: Number(end.slice(8)) }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`)]

  return (
    <>
      <div className="at-mnav">
        <button className="btn sm" onClick={() => setMonth(shiftMonth(month, -1))} aria-label="Previous month">‹</button>
        <b>{monthLabel(month)}</b>
        <button className="btn sm" onClick={() => setMonth(shiftMonth(month, 1))} aria-label="Next month">›</button>
        <button className="btn sm" disabled={month === today.slice(0, 7)} onClick={() => setMonth(today.slice(0, 7))}>This month</button>
      </div>
      <Chips options={[{ value: 'calendar', label: 'Calendar' }, { value: 'list', label: 'List' }]} value={view} onChange={setView} />
      {error && <div style={{ padding: '0 16px' }}><ErrorBox text={error} retry={reload} /></div>}
      {loading && !days && <Spinner />}
      {days && (
        <>
          <div className="at-kpis">
            <div className="at-kpi"><b>{sum.c.present ?? 0}</b><small>Present</small></div>
            <div className="at-kpi"><b>{sum.c.absent ?? 0}</b><small>Absent</small></div>
            <div className="at-kpi"><b>{sum.c.half_day ?? 0}</b><small>Half days</small></div>
            <div className="at-kpi"><b>{sum.c.on_leave ?? 0}</b><small>On leave</small></div>
            <div className="at-kpi"><b>{hm(sum.worked)}</b><small>Worked</small></div>
            <div className="at-kpi"><b>{sum.late} / {sum.missing}</b><small>Late / no check-out</small></div>
          </div>
          {days.length === 0 && <Empty text={`No attendance recorded in ${monthLabel(month)}.`} />}
          {view === 'calendar' ? (
            <>
              <div className="at-cal">
                {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <div key={d} className="at-dow">{d}</div>)}
                {cells.map((iso, i) => {
                  if (!iso) return <div key={`b${i}`} className="at-cell blank" />
                  const day = byDate.get(iso)
                  return (
                    <button key={iso} className={`at-cell ${day ? day.status : ''} ${iso === today ? 'today' : ''}`} disabled={!day && iso > today} onClick={() => onSelect(iso)}>
                      <span className="n">{Number(iso.slice(8))}</span>
                      {day && <span className="l">{STATUS[day.status]?.short}</span>}
                      {day && (day.is_late || day.is_missing_punch || day.has_pending_regularization) && <span className="dot" />}
                    </button>
                  )
                })}
              </div>
              <div className="at-legend">{(Object.keys(STATUS) as AttendanceStatus[]).map((k) => <span key={k}>{STATUS[k].label}</span>)}</div>
            </>
          ) : (
            <div className="at-list">
              {[...days].reverse().map((d) => (
                <div key={d.date} className="rcard tap" style={{ margin: '0 0 10px' }} role="button" onClick={() => onSelect(d.date)}>
                  <div className="between"><b className="rtitle">{longDate(d.date)}</b><StatusBadge status={d.status} /></div>
                  <div className="rline">{d.check_in_at ? `${clockTime(d.check_in_at, tz)} – ${d.check_out_at ? clockTime(d.check_out_at, tz) : 'open'} · ${hm(d.worked_minutes)}` : 'No punches'}</div>
                  <div className="rline">{d.shift_name ?? 'No shift'}{d.check_in_source ? ` · ${d.check_in_source}` : ''}{d.check_in_at ? (d.is_geo_verified_in ? ' · geo verified' : '') : ''}</div>
                  <DayFlags day={d} />
                </div>
              ))}
            </div>
          )}
        </>
      )}
      <div style={{ height: 8 }} />
    </>
  )
}

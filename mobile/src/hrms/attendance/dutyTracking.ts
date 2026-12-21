/* Duty-time location tracking for the Android app.
 *
 * While the person is punched in, a foreground service (with a visible notification, as Android
 * requires) keeps reporting their position even when the app is in the background or the phone is
 * locked. It starts on punch-in, stops on punch-out or sign-out, and resumes when the app is opened
 * again during a shift. Points are kept on the phone and sent in batches, so a stretch without
 * internet is uploaded later (the server accepts points up to two days old, 50 per request).
 *
 * Every queued point belongs to the person who was signed in when it was taken: a queue left by
 * somebody else is never sent under the current account.
 *
 * In a browser this does nothing: the Attendance screen's own while-open sharing covers that case. */
import { useSyncExternalStore } from 'react'
import { Capacitor, registerPlugin } from '@capacitor/core'
import type { BackgroundGeolocationPlugin, Location } from '@capacitor-community/background-geolocation'
import { api, getToken } from '../../api'

const BG = registerPlugin<BackgroundGeolocationPlugin>('BackgroundGeolocation')
const QUEUE_KEY = 'lrs.duty.queue'
const OWNER_KEY = 'lrs.duty.owner'

const MIN_METRES = 50 // ignore smaller movements (battery, GPS jitter)
const MIN_GAP_MS = 60_000 // at most one point a minute
const MAX_ACCURACY_M = 200 // drop fixes too vague to place on a map
const FLUSH_EVERY_MS = 2 * 60_000 // send at least this often while points are waiting
const FLUSH_AT = 10 // or as soon as this many are waiting
const BATCH = 50 // server limit per request
const MAX_AGE_MS = 47 * 3600_000 // server keeps points up to 2 days old
const MAX_QUEUE = 2000
/** A punch left open longer than this is a forgotten punch-out, not a shift: tracking stops. */
const MAX_SHIFT_MS = 16 * 3600_000

interface Point { lat: number; lng: number; accuracy_m: number | null; speed_mps: number | null; at: string }

export const dutyTrackingSupported = () => Capacitor.isNativePlatform()

let watcherId: string | null = null
let starting: Promise<void> | null = null
let generation = 0 // bumped on every stop/sign-out; a watcher created for an older generation is removed at once
let currentUser: string | null = null
let shiftStartedAt = 0 // check-in time of the open punch being tracked
let lastKept = 0
let lastFlush = 0
let flushing = false

/* ---- status for the punch screen (permission refused, location off) ---- */
export type DutyStatus = 'off' | 'on' | 'blocked'
let status: DutyStatus = 'off'
const listeners = new Set<() => void>()
const setStatus = (s: DutyStatus) => { if (s !== status) { status = s; listeners.forEach((l) => l()) } }
export const useDutyStatus = () => useSyncExternalStore((cb) => { listeners.add(cb); return () => { listeners.delete(cb) } }, () => status)
export const openLocationSettings = () => BG.openSettings().catch(() => undefined)

/* ---- the queue on the phone ---- */
const readQueue = (): Point[] => { try { return JSON.parse(localStorage.getItem(QUEUE_KEY) ?? '[]') as Point[] } catch { return [] } }
const writeQueue = (q: Point[]) => localStorage.setItem(QUEUE_KEY, JSON.stringify(q.slice(-MAX_QUEUE)))
const clearQueue = () => { localStorage.removeItem(QUEUE_KEY); localStorage.removeItem(OWNER_KEY) }

/** Ties the queue to this person; a queue left by somebody else is dropped, never sent as theirs. */
function claimQueue(userId: string) {
  const owner = localStorage.getItem(OWNER_KEY)
  if (owner && owner !== userId) clearQueue()
  localStorage.setItem(OWNER_KEY, userId)
}

async function flush(force = false) {
  if (flushing || !getToken() || !currentUser || localStorage.getItem(OWNER_KEY) !== currentUser) return
  const fresh = readQueue().filter((p) => Date.now() - Date.parse(p.at) < MAX_AGE_MS)
  if (!fresh.length) { writeQueue([]); return }
  if (!force && fresh.length < FLUSH_AT && Date.now() - lastFlush < FLUSH_EVERY_MS) return
  flushing = true
  lastFlush = Date.now()
  writeQueue(fresh) // drop points too old for the server
  let disabled = false
  try {
    for (let i = 0; i < fresh.length; i += BATCH) {
      const batch = fresh.slice(i, i + BATCH)
      const res = await api.post<{ saved: number; enabled?: boolean }>('/location/pings', { points: batch })
      // Remove only what was sent: new fixes may have been queued while this request was out.
      const sent = new Set(batch.map((p) => p.at))
      writeQueue(readQueue().filter((p) => !sent.has(p.at)))
      // HR switched tracking off for the company: nothing is kept, so stop collecting.
      if (res.enabled === false) { writeQueue([]); disabled = true; break }
    }
  } catch {
    // Offline, server unreachable or session expired: unsent points stay queued for the next flush.
  } finally {
    flushing = false
  }
  if (disabled) await stopDutyTracking()
}

function onFix(loc?: Location) {
  if (!loc || !Number.isFinite(loc.latitude) || !Number.isFinite(loc.longitude)) return
  // Forgotten punch-out: stop rather than follow them home and through the night.
  if (shiftStartedAt && Date.now() - shiftStartedAt > MAX_SHIFT_MS) { void stopDutyTracking(); return }
  if (loc.accuracy > MAX_ACCURACY_M) return
  const at = loc.time ?? Date.now()
  if (at - lastKept < MIN_GAP_MS) return
  lastKept = at
  const q = readQueue()
  q.push({
    lat: loc.latitude, lng: loc.longitude,
    accuracy_m: Number.isFinite(loc.accuracy) ? Math.min(100_000, Math.max(0, loc.accuracy)) : null,
    speed_mps: loc.speed != null && loc.speed >= 0 ? Math.min(500, loc.speed) : null,
    at: new Date(at).toISOString(),
  })
  writeQueue(q)
  void flush()
}

async function removeWatcher() {
  if (starting) await starting
  const id = watcherId
  watcherId = null
  if (id) { try { await BG.removeWatcher({ id }) } catch { /* already gone */ } }
}

async function startDutyTracking(): Promise<void> {
  if (!dutyTrackingSupported() || watcherId) return
  if (starting) return starting
  const gen = generation
  starting = (async () => {
    try {
      const id = await BG.addWatcher({
        backgroundTitle: 'LRS Workforce — on duty',
        backgroundMessage: 'Your location is shared with your company until you punch out.',
        requestPermissions: true,
        stale: false,
        distanceFilter: MIN_METRES,
      }, (loc, err) => {
        if (err) { setStatus('blocked'); return } // permission refused or location switched off
        setStatus('on')
        onFix(loc)
      })
      // Signed out (or stopped) while the permission prompt was open: do not leave it running.
      if (gen !== generation) { try { await BG.removeWatcher({ id }) } catch { /* gone */ } return }
      watcherId = id
      setStatus('on')
    } catch {
      watcherId = null
      setStatus('blocked')
    } finally {
      starting = null
    }
  })()
  return starting
}

/** Punch-out, HR switched tracking off, or a forgotten punch-out: stop and send what is left. */
export async function stopDutyTracking(): Promise<void> {
  generation++
  shiftStartedAt = 0
  await removeWatcher()
  setStatus('off')
  await flush(true)
}

/** Session expired: stop, but keep unsent points; they go up when the same person signs in again. */
export async function suspendDutyTracking(): Promise<void> {
  generation++
  await removeWatcher()
  setStatus('off')
  currentUser = null
}

/** Sign-out: stop and forget anything not yet sent (it belongs to the person who signed out). */
export async function endDutyTrackingOnSignOut(): Promise<void> {
  generation++
  shiftStartedAt = 0
  await removeWatcher()
  setStatus('off')
  currentUser = null
  clearQueue()
}

interface Day { check_in_at: string | null; check_out_at: string | null }
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
/** An open punch that is still a plausible shift (not a punch-out forgotten yesterday). */
const openSince = (d: Day | null | undefined) => {
  if (!d?.check_in_at || d.check_out_at) return 0
  const t = Date.parse(/(?:Z|[+-]\d{2}:?\d{2})$/.test(d.check_in_at) ? d.check_in_at : `${d.check_in_at}Z`)
  return Number.isFinite(t) && Date.now() - t < MAX_SHIFT_MS ? t : 0
}

/** Asks the server whether this person is on duty now, and starts or stops tracking to match. */
export async function syncDutyTracking(userId: string | null = currentUser): Promise<void> {
  if (!dutyTrackingSupported() || !getToken() || !userId) return
  currentUser = userId
  claimQueue(userId)
  try {
    const y = ymd(new Date(Date.now() - 86_400_000))
    const [settings, today, yest] = await Promise.all([
      api.get<{ gps_tracking_enabled?: boolean }>('/attendance/settings'),
      api.get<Day | null>('/attendance/me/today'),
      api.get<Day[]>(`/attendance/me?start=${y}&end=${y}`),
    ])
    const since = openSince(today) || (!today?.check_in_at ? Math.max(0, ...(yest ?? []).map(openSince)) : 0)
    if (settings.gps_tracking_enabled !== false && since) {
      shiftStartedAt = since
      await startDutyTracking()
    } else {
      await stopDutyTracking()
    }
  } catch {
    void flush() // offline: keep whatever is running, try to send later
  }
}

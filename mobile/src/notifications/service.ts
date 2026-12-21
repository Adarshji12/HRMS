/**
 * Notifications without a push server.
 *
 * The app polls three sources while its process is alive (start, resume, every 5 minutes):
 *  - GET /notifications/history   events the server logged for this person
 *  - loadPending (approvals/model) what is waiting for their decision, same as the Approvals badge
 *  - GET /crm/follow-ups          their own pending follow-ups (CRM on only)
 * New history rows and a rising approvals total are shown as local notifications at once;
 * follow-up due times are scheduled ahead so they fire even when the app is closed.
 * Outside the Android/iOS shell only the in-app list is kept up to date.
 */
import { useSyncExternalStore } from 'react'
import { Capacitor } from '@capacitor/core'
import type { LocalNotificationsPlugin } from '@capacitor/local-notifications'
import { api, qs, errText, type User } from '../api'
import { accessFor, instantMs, loadPending } from '../approvals/model'

export type NotifTarget = 'approvals' | 'followups' | 'notifications'

export interface HistoryItem {
  key: string
  kind: string
  title: string
  label: string
  subject: string
  status: string
  at: string
  ms: number
  target: NotifTarget
}
export interface DueFollowUp { id: string; name: string; dueAt: string; ms: number; purpose: string | null; overdue: boolean }
export interface NotifState {
  userId: string | null
  items: HistoryItem[]
  approvals: number
  followups: { today: DueFollowUp[]; overdue: DueFollowUp[] }
  lastSeen: number
  loading: boolean
  error: string | null
  syncedAt: number | null
}

/* ------------------------------------------------------------ storage -- */
const P = 'lrs.notif.'
const K = {
  user: `${P}user`,
  lastNotified: `${P}lastNotified`,
  lastSeen: `${P}lastSeen`,
  approvals: `${P}approvals`,
  fuDay: `${P}fuDay`,
  scheduled: `${P}scheduled`,
  asked: `${P}asked`,
  channel: `${P}channel`,
  shown: `${P}shown`,
}
const read = (k: string) => { try { return localStorage.getItem(k) } catch { return null } }
const write = (k: string, v: string) => { try { localStorage.setItem(k, v) } catch { /* storage full or blocked */ } }
const readNum = (k: string): number | null => { const v = read(k); if (v === null) return null; const n = Number(v); return Number.isFinite(n) ? n : null }
/** Everything but the device-level flags (permission already asked, channel created). */
const clearStorage = () => {
  try {
    const keys: string[] = []
    for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k?.startsWith(P) && k !== K.asked && k !== K.channel) keys.push(k) }
    keys.forEach((k) => localStorage.removeItem(k))
  } catch { /* ignore */ }
}

/* --------------------------------------------------------------- store -- */
const blank = (): NotifState => ({
  userId: null, items: [], approvals: 0, followups: { today: [], overdue: [] },
  lastSeen: readNum(K.lastSeen) ?? 0, loading: false, error: null, syncedAt: null,
})
let state: NotifState = blank()
const subs = new Set<() => void>()
const set = (patch: Partial<NotifState>) => { state = { ...state, ...patch }; subs.forEach((f) => f()) }
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }

export const getNotificationsState = () => state
export function useNotifications(): NotifState { return useSyncExternalStore(subscribe, getNotificationsState, getNotificationsState) }
const unreadOf = (s: NotifState) => s.items.filter((i) => i.ms > s.lastSeen).length
/** Unread history items, for a badge. */
export function useUnreadCount(): number {
  return useSyncExternalStore(subscribe, () => unreadOf(state), () => unreadOf(state))
}
export function markAllRead() {
  const newest = Math.max(Date.now(), ...state.items.map((i) => i.ms))
  write(K.lastSeen, String(newest))
  set({ lastSeen: newest })
}

/* --------------------------------------------------------- tap routing -- */
const tapHandlers = new Set<(t: NotifTarget) => void>()
let pendingTap: NotifTarget | null = null
/** Called when the person taps one of our phone notifications. A tap that opened the app before anyone subscribed is delivered on subscribe. */
export function onNotificationTap(cb: (target: NotifTarget) => void): () => void {
  tapHandlers.add(cb)
  if (pendingTap) { const t = pendingTap; pendingTap = null; cb(t) }
  return () => { tapHandlers.delete(cb) }
}
const deliverTap = (t: NotifTarget) => {
  if (tapHandlers.size) tapHandlers.forEach((f) => f(t))
  else pendingTap = t
}

/* -------------------------------------------------------------- native -- */
const native = () => Capacitor.isNativePlatform()
let pluginP: Promise<LocalNotificationsPlugin | null> | null = null
let tapWired = false
function plugin(): Promise<LocalNotificationsPlugin | null> {
  if (!native()) return Promise.resolve(null)
  pluginP ??= import('@capacitor/local-notifications')
    .then(async ({ LocalNotifications }) => {
      if (!tapWired) {
        tapWired = true
        await LocalNotifications.addListener('localNotificationActionPerformed', (a) => {
          const t = (a.notification.extra as { target?: NotifTarget } | undefined)?.target
          deliverTap(t === 'approvals' || t === 'followups' ? t : 'notifications')
        }).catch(() => undefined)
      }
      return LocalNotifications
    })
    .catch(() => null)
  return pluginP
}
// Wire the tap listener as early as possible so a cold-start tap is not lost.
if (native()) void plugin()

const CHANNEL = 'lrs-alerts'
async function ready(ln: LocalNotificationsPlugin, mayAsk: boolean): Promise<boolean> {
  try {
    let perm = await ln.checkPermissions()
    if (perm.display !== 'granted' && mayAsk && !read(K.asked)) {
      write(K.asked, '1')
      perm = await ln.requestPermissions()
    }
    if (perm.display !== 'granted') return false
    if (Capacitor.getPlatform() === 'android' && !read(K.channel)) {
      await ln.createChannel({ id: CHANNEL, name: 'Alerts', importance: 4, visibility: 1, vibration: true })
      write(K.channel, '1')
    }
    return true
  } catch { return false }
}

/** Stable positive 31-bit hash, for notification ids. */
const hash = (s: string) => { let h = 0; for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0; return h >>> 1 }
const ID_APPROVALS = 1001
const ID_FU_SUMMARY = 1002
const ID_HISTORY_SUMMARY = 1003
const historyId = (key: string) => 10_000 + (hash(key) % 900_000_000)
const followUpId = (id: string) => 1_000_000_000 + (hash(id) % 1_000_000_000)

interface Out { id: number; title: string; body: string; target: NotifTarget; at?: number }
async function show(ln: LocalNotificationsPlugin, list: Out[]) {
  if (!list.length) return
  await ln.schedule({
    notifications: list.map((n) => ({
      id: n.id, title: n.title, body: n.body, channelId: CHANNEL, extra: { target: n.target }, autoCancel: true,
      ...(n.at ? { schedule: { at: new Date(n.at), allowWhileIdle: true } } : {}),
    })),
  })
}

/* ------------------------------------------------------- history rows -- */
interface RawHistory { kind: string; label: string; subject: string; status: string; sent_at: string }
const outcome = (s: string) => {
  const m = /\b(approved|rejected|returned|cancelled|resolved)\b/i.exec(s)
  return m ? m[1].toLowerCase() : null
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
function titleFor(kind: string, subject: string): string {
  const o = outcome(subject)
  switch (kind) {
    case 'leave_decided': return o ? `Leave ${o}` : 'Leave decision'
    case 'regularization_decided': return o ? `Attendance correction ${o}` : 'Attendance correction decision'
    case 'timesheet_decided': return o ? `Timesheet ${o}` : 'Timesheet decision'
    case 'leave_applied': return 'New leave request'
    case 'regularization_submitted': return 'New attendance correction'
    case 'leave_cancelled': return 'Leave withdrawn'
    case 'leave_balance_low': return 'Leave balance low'
    case 'ticket_assigned': return 'Ticket assigned'
    case 'ticket_resolved': return 'Ticket resolved'
    case 'approvals_pending': return 'Timesheets waiting'
    case 'timesheet_due': return 'Timesheet due'
    case 'agent_silent': return 'Agent stopped reporting'
    case 'device_enrolled': return 'Device enrolled'
    case 'offboarding_completed': return 'Exit completed'
    case 'weekly_summary': return 'Weekly summary'
    case 'billing_attention': return 'Billing needs attention'
    case 'capacity_warning': return 'Seat or storage limit'
    case 'birthday': return 'Happy birthday'
    case 'work_anniversary': return 'Work anniversary'
    case 'sales_target_assigned': return 'Sales target assigned'
    case 'sales_target_completed': return 'Sales target met'
    case 'new_employee_onboarding': return 'New team member'
    default: return cap(kind.replace(/_/g, ' '))
  }
}
const APPROVER_KINDS = new Set(['leave_applied', 'regularization_submitted', 'leave_cancelled', 'approvals_pending'])
function toItem(r: RawHistory): HistoryItem {
  return {
    key: `${r.kind}|${r.sent_at}|${r.subject}`,
    kind: r.kind, title: titleFor(r.kind, r.subject), label: r.label, subject: r.subject, status: r.status,
    at: r.sent_at, ms: instantMs(r.sent_at), target: APPROVER_KINDS.has(r.kind) ? 'approvals' : 'notifications',
  }
}

/* ------------------------------------------------------------ sources -- */
interface RawFollowUp { id: string; subject_name: string | null; due_at: string; purpose: string | null; status: string; owner_id: string | null }
const localDay = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
const clock = (ms: number) => new Date(ms).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true })
/** How far ahead follow-up reminders are scheduled, so they still fire if the app is not opened tomorrow. */
const AHEAD_MS = 3 * 86_400_000
const MAX_SCHEDULED = 60

async function crmOn(): Promise<boolean> {
  try {
    const m = await api.get<{ modules?: Record<string, { enabled: boolean }> }>('/org/modules')
    return m.modules?.crm ? Boolean(m.modules.crm.enabled) : true
  } catch { return true }
}
async function loadFollowUps(user: User): Promise<DueFollowUp[] | null> {
  if (!(await crmOn())) return null
  try {
    const rows = await api.get<RawFollowUp[]>(`/crm/follow-ups${qs({ status: 'pending', owner_id: user.id, due_to: new Date(Date.now() + AHEAD_MS).toISOString() })}`)
    const now = Date.now()
    return rows
      .filter((r) => r.status === 'pending' && (!r.owner_id || r.owner_id === user.id))
      .map((r) => { const ms = instantMs(r.due_at); return { id: r.id, name: r.subject_name || 'Follow-up', dueAt: r.due_at, ms, purpose: r.purpose, overdue: ms < now } })
      .filter((r) => Number.isFinite(r.ms))
      .sort((a, b) => a.ms - b.ms)
  } catch { return null }
}

/* ---------------------------------------------------------------- sync -- */
let current: User | null = null
let timer: ReturnType<typeof setInterval> | null = null
let offResume: (() => void) | null = null
let inflight: Promise<void> | null = null
const POLL_MS = 5 * 60_000

async function syncOnce(user: User): Promise<void> {
  set({ loading: true, error: null })
  const acc = accessFor(user)
  const [hist, counts, fus] = await Promise.all([
    api.get<{ items: RawHistory[] }>(`/notifications/history${qs({ days: 30, limit: 50 })}`).then((r) => ({ ok: r.items }), (e) => ({ err: errText(e) })),
    // Same count as the Approvals tab badge, so the two never disagree.
    acc.lanes.size ? loadPending(user, acc).then((r) => r.items.filter((i) => i.canDecide).length, () => null) : Promise.resolve(0),
    loadFollowUps(user),
  ])
  if (current?.id !== user.id) return // signed out or switched while loading

  const items = 'ok' in hist ? hist.ok.map(toItem).filter((i) => Number.isFinite(i.ms)).sort((a, b) => b.ms - a.ms) : state.items
  const now = Date.now()
  const today = localDay(now)
  const fuList = fus ?? []
  const followups = {
    overdue: fuList.filter((f) => f.overdue),
    today: fuList.filter((f) => !f.overdue && localDay(f.ms) === today),
  }
  const newest = items.length ? items[0].ms : 0

  // First sync for this person on this device: no burst of old history on the phone,
  // and only the last day counts as unread.
  // Only a successful load sets the baseline: a failed first load must not make all of history "new".
  if ('ok' in hist && readNum(K.lastNotified) === null) write(K.lastNotified, String(newest))
  if (readNum(K.lastSeen) === null) write(K.lastSeen, String(now - 86_400_000))
  const lastSeen = readNum(K.lastSeen) ?? 0

  set({
    userId: user.id, items, approvals: counts ?? state.approvals, followups, lastSeen,
    loading: false, error: 'err' in hist ? hist.err : null, syncedAt: now,
  })

  const ln = await plugin()
  if (!ln || current?.id !== user.id) return
  const allowed = await ready(ln, true)

  // 1) New history rows.
  const lastNotified = readNum(K.lastNotified)
  // The same event can come back with a later time (queued, then sent): match it by kind and subject.
  const shown = readShown().filter((x) => now - x.ms < 2 * 86_400_000)
  const seen = (i: HistoryItem) => shown.some((x) => x.k === `${i.kind}|${i.subject}` && Math.abs(x.ms - i.ms) < 30 * 60_000)
  const fresh = 'ok' in hist && lastNotified !== null ? items.filter((i) => i.ms > lastNotified && !seen(i)) : []
  if ('ok' in hist && lastNotified !== null && newest > lastNotified) write(K.lastNotified, String(newest))
  if (fresh.length) write(K.shown, JSON.stringify([...fresh.map((i) => ({ k: `${i.kind}|${i.subject}`, ms: i.ms })), ...shown].slice(0, 100)))

  // 2) Approvals total went up.
  const prevApprovals = readNum(K.approvals)
  if (counts !== null) write(K.approvals, String(counts))
  // First check on this device only records the number; it does not announce what was already waiting.
  const approvalsUp = counts !== null && counts > 0 && prevApprovals !== null && counts > prevApprovals

  // 3) Follow-ups: one summary a day.
  const fuSummary = fus !== null && read(K.fuDay) !== today && (followups.today.length + followups.overdue.length) > 0
  if (fus !== null && (followups.today.length + followups.overdue.length) > 0) write(K.fuDay, today)

  if (!allowed) return
  const out: Out[] = []
  if (fresh.length > 3) {
    out.push({ id: ID_HISTORY_SUMMARY, title: `${fresh.length} new notifications`, body: fresh.slice(0, 5).map((f) => f.title).join(', '), target: 'notifications' })
  } else {
    fresh.forEach((f) => out.push({ id: historyId(f.key), title: f.title, body: f.subject, target: f.target }))
  }
  if (approvalsUp) out.push({ id: ID_APPROVALS, title: `${counts} waiting for your approval`, body: '', target: 'approvals' })
  if (fuSummary) {
    const parts = [followups.today.length ? `${followups.today.length} due today` : '', followups.overdue.length ? `${followups.overdue.length} overdue` : ''].filter(Boolean)
    out.push({ id: ID_FU_SUMMARY, title: `Follow-ups: ${parts.join(', ')}`, body: [...followups.overdue, ...followups.today].slice(0, 4).map((f) => f.name).join(', '), target: 'followups' })
  }
  try { await show(ln, out) } catch { /* a refused notification must not break the sync */ }

  // 4) Scheduled reminders at each upcoming follow-up due time.
  if (fus !== null) await scheduleFollowUps(ln, fuList.filter((f) => f.ms > now).slice(0, MAX_SCHEDULED))
}

interface Sched { id: number; at: number; title: string }
async function scheduleFollowUps(ln: LocalNotificationsPlugin, upcoming: DueFollowUp[]) {
  const prev = storedSchedule()
  const now = Date.now()
  const next: Sched[] = upcoming.map((f) => ({ id: followUpId(f.id), at: f.ms, title: `Follow-up due: ${f.name} at ${clock(f.ms)}` }))
  const nextById = new Map(next.map((s) => [s.id, s]))
  const prevById = new Map(prev.map((s) => [s.id, s]))
  // Cancel only ones still waiting to fire (cancelling a fired one would pull it out of the tray).
  const stale = prev.filter((s) => s.at > now && (!nextById.has(s.id) || nextById.get(s.id)!.at !== s.at || nextById.get(s.id)!.title !== s.title))
  const add = next.filter((s) => { const p = prevById.get(s.id); return !p || p.at !== s.at || p.title !== s.title })
  try {
    if (stale.length) await ln.cancel({ notifications: stale.map((s) => ({ id: s.id })) })
    const purpose = new Map(upcoming.map((f) => [followUpId(f.id), f.purpose ?? '']))
    if (add.length) await show(ln, add.map((s) => ({ id: s.id, title: s.title, body: purpose.get(s.id) ?? '', target: 'followups', at: s.at })))
    write(K.scheduled, JSON.stringify(next))
  } catch { /* try again next sync */ }
}

/** Fetch everything now (also used by the screen's refresh button). */
export function syncNotificationsNow(): Promise<void> {
  const user = current
  if (!user) return Promise.resolve()
  if (inflight) return inflight
  const p: Promise<void> = syncOnce(user)
    .catch((e) => { set({ loading: false, error: errText(e) }) })
    .finally(() => { if (inflight === p) inflight = null })
  inflight = p
  return p
}

/** Begin polling for this signed-in person. Safe to call again (e.g. on re-render). */
export function startNotifications(user: User) {
  if (current?.id === user.id && timer) return
  stopNotifications()
  inflight = null // a load still running for somebody else must not block this person's first sync
  const owner = read(K.user)
  if (owner && owner !== user.id) { void cancelScheduled(storedSchedule()); clearStorage() }
  write(K.user, user.id)
  current = user
  state = { ...blank(), userId: user.id }
  subs.forEach((f) => f())
  void syncNotificationsNow()
  timer = setInterval(() => void syncNotificationsNow(), POLL_MS)
  if (native()) {
    import('@capacitor/app')
      .then(({ App }) => App.addListener('resume', () => void syncNotificationsNow()))
      .then((h) => { if (current?.id === user.id && timer) offResume = () => void h.remove(); else void h.remove() })
      .catch(() => undefined)
  }
}

/** Stop polling (keeps stored state and scheduled reminders). */
export function stopNotifications() {
  if (timer) clearInterval(timer)
  timer = null
  offResume?.()
  offResume = null
  current = null
}

function readShown(): { k: string; ms: number }[] {
  try { return JSON.parse(read(K.shown) ?? '[]') as { k: string; ms: number }[] } catch { return [] }
}
function storedSchedule(): Sched[] {
  try { return JSON.parse(read(K.scheduled) ?? '[]') as Sched[] } catch { return [] }
}
async function cancelScheduled(prev: Sched[]) {
  const ln = await plugin()
  if (!ln) return
  try {
    const ids = [...prev.map((s) => s.id), ID_APPROVALS, ID_FU_SUMMARY, ID_HISTORY_SUMMARY]
    await ln.cancel({ notifications: ids.map((id) => ({ id })) })
  } catch { /* ignore */ }
}

/** Sign-out: stop, cancel scheduled reminders and forget everything stored. */
export async function resetNotifications() {
  stopNotifications()
  inflight = null
  const prev = storedSchedule()
  clearStorage()
  await cancelScheduled(prev)
  state = { ...blank(), lastSeen: 0 }
  subs.forEach((f) => f())
}

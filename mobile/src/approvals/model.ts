/**
 * Approvals data layer: which lanes this person may decide (the same rules the
 * desktop inbox uses), how each lane is fetched, and how a decision is posted.
 */
import { api, ApiError, errText, type User } from '../api'
import { notifyApprovalsChanged } from './events'
import { days, fmtDate, money } from '../ui'

export type Lane =
  | 'regularization' | 'leave' | 'timesheet' | 'expense' | 'conveyance'
  | 'loan' | 'incentive' | 'performance' | 'costsheet' | 'erp'

export const LANE_LABEL: Record<Lane, string> = {
  regularization: 'Attendance', leave: 'Leave', timesheet: 'Timesheet', expense: 'Expense',
  conveyance: 'Conveyance', loan: 'Loan', incentive: 'Incentive', performance: 'Review',
  costsheet: 'Costsheet', erp: 'ERP',
}
export const LANE_ORDER: Lane[] = ['regularization', 'leave', 'timesheet', 'expense', 'conveyance', 'loan', 'incentive', 'performance', 'costsheet', 'erp']

export const ERP_LABEL: Record<string, string> = {
  purchase_requisition: 'Requisition', purchase_order: 'Purchase order', stock_adjustment: 'Stock adjustment',
  sales_order: 'Sales order', credit_note: 'Credit note',
}

/* ------------------------------------------------------------ server rows -- */
export interface RegRow { id: string; user_id: string; user_name: string | null; date: string; requested_check_in: string | null; requested_check_out: string | null; reason: string; status: string; created_by_user_id: string | null; created_by_name: string | null; reviewed_at: string | null; review_note: string | null; reviewer_name: string | null; created_at: string }
export interface LeaveRow { id: string; user_id: string; user_name: string | null; leave_type_id: string; leave_type_name: string | null; start_date: string; end_date: string; is_half_day: boolean; half_day_session: string | null; duration_milli_days: number; reason: string | null; contact_phone: string | null; status: string; applied_at: string; reviewed_at: string | null; reviewed_by_name: string | null; review_note: string | null; balance_after_milli_days: number | null }
export interface ClaimRow { id: string; user_id: string; user_name: string | null; title: string; note: string | null; total_amount: number; currency: string; submitted_at: string | null; created_at: string; line_count: number; claim_type?: string; status: string; reviewed_at: string | null; reviewer_name: string | null; review_note: string | null }
export interface LoanRow { id: string; user_id: string; user_name: string | null; principal: number; approved_principal: number | null; instalment_count: number; interest_rate_bps: number; purpose: string | null; requested_on: string; currency?: string; status: string; reviewed_at: string | null; reviewer_name: string | null; review_note: string | null; created_at: string }
export interface IncentiveRow { id: string; user_id: string; name: string | null; period_year: number; period_month: number; target: number; achieved: number; amount: number; status: string; review_note: string | null; created_at: string | null }
export interface ReviewRow { id: string; user_id: string; user_name: string | null; cycle_name: string | null; self_submitted_at: string | null; created_at: string; self_comment: string | null; goals: { id: string; title: string; self_rating: number | null }[] }
export interface SheetRow { user_id: string; full_name: string; email: string; totals: { worked_minutes: number; expected_minutes: number; overtime_minutes: number; shortfall_minutes: number; days_worked: number }; approval: { status: string; submitted_at?: string | null; reviewed_at?: string | null; note?: string | null } }
export interface Sheet { period_start: string; period_end: string; rows: SheetRow[] }
export interface CostRow { id: string; lead_id: string; lead_name: string | null; lead_code: string | null; title: string; customer_name: string | null; owner_name: string | null; expected_revenue: string; margin_percent: string | null; costsheet_status: string; costsheet: { name: string } | null; created_at: string }
export interface ErpRow { kind: string; id: string; number: string | null; title: string; amount: string; subject_name: string | null; submitted_at: string | null; level: string | null; state: 'pending' | 'approved' | 'rejected'; doc_status: string; can_decide: boolean; own: boolean; reviewed_by_name: string | null; reviewed_at: string | null; review_note: string | null }

export type Src =
  | { t: 'regularization'; row: RegRow }
  | { t: 'leave'; row: LeaveRow }
  | { t: 'timesheet'; row: SheetRow; start: string; end: string }
  | { t: 'expense' | 'conveyance'; row: ClaimRow }
  | { t: 'loan'; row: LoanRow }
  | { t: 'incentive'; row: IncentiveRow }
  | { t: 'performance'; row: ReviewRow }
  | { t: 'costsheet'; row: CostRow }
  | { t: 'erp'; row: ErpRow }

export interface Item {
  key: string
  lane: Lane
  userId: string
  who: string
  /** When it started waiting (pending) or when it was filed (history). */
  at: string
  /** One-line headline. */
  title: string
  lines: string[]
  quote: string | null
  state: 'pending' | 'approved' | 'rejected'
  decidedBy: string | null
  decidedAt: string | null
  decisionNote: string | null
  /** Whether the reader may act on it (false for their own request or another approver's rung). */
  canDecide: boolean
  /** Reject needs a written reason (everything but costsheets). */
  noteOnReject: boolean
  /** Bulk approve is offered for these lanes only, as on desktop. */
  bulk: boolean
  src: Src
  /** Id to ask `/workflow/records/{id}` about, when the flow has a chain. */
  chainId: string | null
}

/* -------------------------------------------------------------- helpers -- */
export function instantMs(iso: string | null | undefined): number {
  if (!iso) return Number.NaN
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return Date.parse(`${iso}T00:00:00`)
  return Date.parse(/(?:Z|[+-]\d{2}:?\d{2})$/.test(iso) ? iso : `${iso}Z`)
}
export const when = (iso: string | null | undefined) => {
  const ms = instantMs(iso)
  return Number.isNaN(ms) ? '—' : new Date(ms).toLocaleString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true })
}
export const clock = (iso: string | null | undefined) => {
  const ms = instantMs(iso)
  return Number.isNaN(ms) ? '—' : new Date(ms).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })
}
export const waited = (iso: string, now = Date.now()) => {
  const ms = instantMs(iso)
  if (Number.isNaN(ms)) return 'unknown'
  const s = Math.max(0, (now - ms) / 1000)
  if (s < 3600) { const m = Math.max(1, Math.floor(s / 60)); return `${m} min` }
  if (s < 86400) { const h = Math.floor(s / 3600); return `${h} hr${h === 1 ? '' : 's'}` }
  const d = Math.floor(s / 86400)
  return `${d} day${d === 1 ? '' : 's'}`
}
export const ageTone = (iso: string, now = Date.now()): 'good' | 'warn' | 'bad' => {
  const h = (now - instantMs(iso)) / 3_600_000
  if (!Number.isFinite(h) || h < 24) return 'good'
  return h < 72 ? 'warn' : 'bad'
}
export const mins = (m: number) => {
  const v = Math.max(0, Math.round(m))
  return v === 0 ? '—' : `${Math.floor(v / 60)}h ${String(v % 60).padStart(2, '0')}m`
}
export const rupeeStr = (v: string | number | null | undefined) =>
  v === null || v === undefined || v === '' ? '—' : new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(v))
export const rangeText = (a: string, b: string) => (a === b ? fmtDate(a) : `${fmtDate(a)} → ${fmtDate(b)}`)
export const sessionText = (s: string | null) => (s === 'first_half' ? 'first half' : s === 'second_half' ? 'second half' : s ?? '')
export const shiftDays = (iso: string, delta: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + delta * 86_400_000).toISOString().slice(0, 10)
export const todayLocal = () => { const n = new Date(); return new Date(n.getTime() - n.getTimezoneOffset() * 60_000).toISOString().slice(0, 10) }

/* ----------------------------------------------------------- permissions -- */
type Rights = Record<string, Record<string, boolean>> | null | undefined
export interface Access { team: boolean; owner: boolean; lanes: Set<Lane>; ticked: Set<Lane>; any: boolean }

export function accessFor(user: User): Access {
  const u = user as unknown as Record<string, unknown>
  const rights = u.menu_rights as Rights
  const permits = (flag: string) => u[flag] !== false
  const team = u.data_scope ? u.data_scope !== 'self' : user.role === 'owner' || user.role === 'admin' || user.role === 'manager'
  const row = rights?.['/approvals']
  const tabOpen = (tab: string, legacy = true) => {
    const said = row && row.access ? row[`tab_${tab}`] : undefined
    if (said !== undefined) return said
    return tab === 'costsheet' ? legacy : true
  }
  const tabTicked = (tab: string) => Boolean(row?.access && row[`tab_${tab}`] === true)
  // Same rule as the server (services/expenses.is_approver): role first, flag second. A wider data scope alone is not enough.
  const exp = ['owner', 'admin', 'manager'].includes(user.role) && permits('can_approve_expenses')
  const may: Record<Lane, boolean> = {
    leave: team && permits('can_approve_leave') && tabOpen('leave'),
    regularization: team && permits('can_approve_regularization') && tabOpen('regularization'),
    timesheet: team && permits('can_approve_timesheets') && tabOpen('timesheet'),
    expense: exp && tabOpen('expense'),
    conveyance: exp && tabOpen('conveyance'),
    // Server rule (services/loans.py): only an owner or admin reviews loans; the flag alone is not enough.
    loan: (user.role === 'owner' || user.role === 'admin') && permits('can_approve_loans') && tabOpen('loan'),
    incentive: team && tabOpen('incentive'),
    performance: team && tabOpen('performance'),
    costsheet: tabOpen('costsheet', team),
    erp: rights?.['/erp/approvals'] !== undefined ? Boolean(rights['/erp/approvals'].access) : user.role !== 'employee',
  }
  const lanes = new Set(LANE_ORDER.filter((l) => may[l]))
  const ticked = new Set(LANE_ORDER.filter((l) => tabTicked(l)))
  const owner = user.role === 'owner'
  return { team, owner, lanes, ticked, any: lanes.size > 0 || ticked.size > 0 }
}

/* ---------------------------------------------------------- normalisation -- */
const safe = async <T,>(p: Promise<T>, errs: string[], label: string): Promise<T | null> => {
  // A lane the server says this person may not approve is simply empty for them, not an error to show.
  try { return await p } catch (e) { if (!(e instanceof ApiError && e.status === 403)) errs.push(`${label}: ${errText(e)}`); return null }
}
const stateOf = (s: string): Item['state'] => (s === 'approved' || s === 'reimbursed' || s === 'active' || s === 'closed' || s === 'disbursed' ? 'approved' : s === 'rejected' ? 'rejected' : 'pending')

function regItem(r: RegRow, self: string, owner: boolean): Item {
  const ask = [r.requested_check_in && `in ${clock(r.requested_check_in)}`, r.requested_check_out && `out ${clock(r.requested_check_out)}`].filter(Boolean).join(' · ') || 'no change'
  return { key: `reg:${r.id}`, lane: 'regularization', userId: r.user_id, who: r.user_name ?? 'Unknown employee', at: r.created_at,
    title: `Correct ${fmtDate(r.date)}`, lines: [ask], quote: r.reason || null, state: stateOf(r.status),
    decidedBy: r.reviewer_name, decidedAt: r.reviewed_at, decisionNote: r.review_note, canDecide: owner || r.user_id !== self, noteOnReject: true, bulk: true,
    src: { t: 'regularization', row: r }, chainId: r.id }
}
function leaveItem(r: LeaveRow, self: string, owner: boolean): Item {
  const after = r.balance_after_milli_days
  return { key: `leave:${r.id}`, lane: 'leave', userId: r.user_id, who: r.user_name ?? 'Unknown employee', at: r.applied_at,
    title: `${days(r.duration_milli_days)} · ${r.leave_type_name ?? 'Leave'}`,
    lines: [rangeText(r.start_date, r.end_date) + (r.is_half_day ? ` (${sessionText(r.half_day_session) || 'half day'})` : ''),
      ...(after !== null && after !== undefined ? [`Balance afterwards ${days(after)}${after < 0 ? ' — arrears' : ''}`] : [])],
    quote: r.reason, state: stateOf(r.status), decidedBy: r.reviewed_by_name, decidedAt: r.reviewed_at, decisionNote: r.review_note,
    canDecide: owner || r.user_id !== self, noteOnReject: true, bulk: true, src: { t: 'leave', row: r }, chainId: r.id }
}
function claimItem(r: ClaimRow, self: string, owner: boolean): Item {
  const conv = r.claim_type === 'conveyance'
  return { key: `exp:${r.id}`, lane: conv ? 'conveyance' : 'expense', userId: r.user_id, who: r.user_name ?? 'Unknown employee', at: r.submitted_at ?? r.created_at,
    title: `${money(r.total_amount, r.currency)} · ${r.title}`, lines: [`${r.line_count} ${r.line_count === 1 ? 'line' : 'lines'}`],
    quote: r.note, state: stateOf(r.status), decidedBy: r.reviewer_name, decidedAt: r.reviewed_at, decisionNote: r.review_note,
    canDecide: owner || r.user_id !== self, noteOnReject: true, bulk: true, src: { t: conv ? 'conveyance' : 'expense', row: r }, chainId: r.id }
}
function loanItem(r: LoanRow, self: string, owner: boolean): Item {
  return { key: `loan:${r.id}`, lane: 'loan', userId: r.user_id, who: r.user_name ?? 'Unknown employee', at: r.requested_on,
    title: `${money(r.principal)} over ${r.instalment_count} ${r.instalment_count === 1 ? 'instalment' : 'instalments'}`,
    lines: [r.interest_rate_bps === 0 ? 'Interest free' : `${(r.interest_rate_bps / 100).toFixed(2)}% simple interest`],
    quote: r.purpose, state: stateOf(r.status), decidedBy: r.reviewer_name, decidedAt: r.reviewed_at, decisionNote: r.review_note,
    canDecide: owner || r.user_id !== self, noteOnReject: true, bulk: true, src: { t: 'loan', row: r }, chainId: r.id }
}
function incentiveItem(r: IncentiveRow, self: string, owner: boolean): Item {
  const per = `${String(r.period_month).padStart(2, '0')}/${r.period_year}`
  return { key: `inc:${r.id}`, lane: 'incentive', userId: r.user_id, who: r.name ?? 'Unknown employee',
    at: r.created_at ?? `${r.period_year}-${String(r.period_month).padStart(2, '0')}-28`,
    title: `${money(r.amount)} sales incentive · ${per}`, lines: [`Target ${r.target} · achieved ${r.achieved}`],
    quote: null, state: stateOf(r.status), decidedBy: null, decidedAt: null, decisionNote: r.review_note,
    canDecide: owner || r.user_id !== self, noteOnReject: true, bulk: true, src: { t: 'incentive', row: r }, chainId: r.id }
}
function reviewItem(r: ReviewRow, self: string, owner: boolean): Item {
  const rated = r.goals.filter((g) => g.self_rating !== null).length
  return { key: `rev:${r.id}`, lane: 'performance', userId: r.user_id, who: r.user_name ?? 'Unknown employee', at: r.self_submitted_at ?? r.created_at,
    title: `Self-assessment · ${r.cycle_name ?? 'this round'}`, lines: [`${rated} of ${r.goals.length} goals rated`],
    quote: r.self_comment, state: 'pending', decidedBy: null, decidedAt: null, decisionNote: null,
    canDecide: owner || r.user_id !== self, noteOnReject: true, bulk: true, src: { t: 'performance', row: r }, chainId: r.id }
}
function sheetItem(row: SheetRow, s: Sheet, self: string, owner: boolean): Item {
  const t = row.totals
  return { key: `ts:${row.user_id}:${s.period_start}`, lane: 'timesheet', userId: row.user_id, who: row.full_name,
    at: row.approval.submitted_at || `${s.period_end}T00:00:00`,
    title: `${mins(t.worked_minutes)} · ${fmtDate(s.period_start)} – ${fmtDate(s.period_end)}`,
    lines: [`${t.days_worked} ${t.days_worked === 1 ? 'day' : 'days'} worked${t.expected_minutes > 0 ? ` of ${mins(t.expected_minutes)} expected` : ''}${t.overtime_minutes > 0 ? ` · overtime ${mins(t.overtime_minutes)}` : ''}`],
    quote: null, state: stateOf(row.approval.status === 'submitted' ? 'pending' : row.approval.status), decidedBy: null, decidedAt: row.approval.reviewed_at ?? null, decisionNote: row.approval.note ?? null,
    canDecide: owner || row.user_id !== self, noteOnReject: true, bulk: true, src: { t: 'timesheet', row, start: s.period_start, end: s.period_end }, chainId: null }
}
function costItem(r: CostRow): Item {
  return { key: `cost:${r.id}`, lane: 'costsheet', userId: '', who: r.owner_name ?? 'Unassigned', at: r.created_at,
    title: `${r.title}`, lines: [[r.lead_name, r.customer_name].filter(Boolean).join(' · '), `Revenue ${rupeeStr(r.expected_revenue)}${r.margin_percent ? ` · margin ${r.margin_percent}%` : ''}`].filter(Boolean),
    quote: null, state: r.costsheet_status === 'approved' ? 'approved' : r.costsheet_status === 'rejected' ? 'rejected' : 'pending',
    decidedBy: null, decidedAt: null, decisionNote: null, canDecide: true, noteOnReject: false, bulk: false, src: { t: 'costsheet', row: r }, chainId: null }
}
function erpItem(r: ErpRow): Item {
  return { key: `erp:${r.kind}:${r.id}`, lane: 'erp', userId: '', who: r.subject_name ?? '—', at: r.submitted_at ?? '',
    title: `${ERP_LABEL[r.kind] ?? r.kind} ${r.number ?? '(awaiting number)'} · ${rupeeStr(r.amount)}`, lines: [r.title, r.level ?? ''].filter(Boolean),
    quote: null, state: r.state, decidedBy: r.reviewed_by_name, decidedAt: r.reviewed_at, decisionNote: r.review_note,
    canDecide: r.can_decide, noteOnReject: true, bulk: false, src: { t: 'erp', row: r }, chainId: r.id }
}

/* ---------------------------------------------------------------- loading -- */
export interface Loaded { items: Item[]; errors: string[] }

export async function loadPending(user: User, acc: Access): Promise<Loaded> {
  const errs: string[] = []
  const self = user.id, owner = acc.owner
  const has = (l: Lane) => acc.lanes.has(l)
  const wk = todayLocal(), prev = shiftDays(wk, -7)
  const [regs, leaves, claims, loans, inc, cycles, sNow, sPrev, cost, erp] = await Promise.all([
    has('regularization') ? safe(api.get<RegRow[]>('/regularization/review?status=pending'), errs, 'Attendance') : null,
    has('leave') ? safe(api.get<LeaveRow[]>('/leave/applications/review?status=pending'), errs, 'Leave') : null,
    has('expense') || has('conveyance') ? safe(api.get<ClaimRow[]>('/expenses/review'), errs, 'Expenses') : null,
    has('loan') ? safe(api.get<LoanRow[]>('/loans?status=requested'), errs, 'Loans') : null,
    has('incentive') ? safe(api.get<IncentiveRow[]>('/incentives?status=pending'), errs, 'Incentives') : null,
    has('performance') ? safe(api.get<{ id: string; status: string }[]>('/performance/cycles'), errs, 'Appraisals') : null,
    has('timesheet') ? safe(api.get<Sheet>(`/timesheets/team?period=weekly&day=${wk}`), errs, 'Timesheets') : null,
    has('timesheet') ? safe(api.get<Sheet>(`/timesheets/team?period=weekly&day=${prev}`), errs, 'Timesheets') : null,
    has('costsheet') ? api.get<CostRow[]>('/crm/opportunities?costsheet_status=requested').catch(() => null) : null,
    has('erp') ? api.get<ErpRow[]>('/erp/approvals/register').catch(() => null) : null,
  ])
  const reviews: ReviewRow[] = []
  for (const c of (cycles ?? []).filter((c) => c.status === 'open')) {
    const r = await safe(api.get<ReviewRow[]>(`/performance/cycles/${c.id}/reviews?status_filter=self_submitted`), errs, 'Appraisals')
    if (r) reviews.push(...r)
  }
  const out: Item[] = []
  for (const r of regs ?? []) out.push(regItem(r, self, owner))
  for (const r of leaves ?? []) out.push(leaveItem(r, self, owner))
  const seen = new Set<string>()
  for (const s of [sPrev, sNow]) for (const row of s?.rows ?? []) {
    if (row.approval.status !== 'submitted') continue
    const k = `${row.user_id}:${s!.period_start}`
    if (seen.has(k)) continue
    seen.add(k); out.push(sheetItem(row, s!, self, owner))
  }
  for (const r of claims ?? []) { const it = claimItem(r, self, owner); if (has(it.lane)) out.push(it) }
  for (const r of loans ?? []) out.push(loanItem(r, self, owner))
  for (const r of inc ?? []) if (r.user_id !== self) out.push(incentiveItem(r, self, owner))
  for (const r of reviews) out.push(reviewItem(r, self, owner))
  for (const r of cost ?? []) if (r.costsheet_status === 'pending') out.push(costItem(r))
  for (const r of erp ?? []) if (r.state === 'pending') out.push(erpItem(r))
  return { items: out, errors: errs }
}

/** Decided items, the desktop's equivalent of the decided tabs and registers. */
export async function loadHistory(user: User, acc: Access): Promise<Loaded> {
  const errs: string[] = []
  const self = user.id, owner = acc.owner
  const has = (l: Lane) => acc.lanes.has(l)
  const both = async <T,>(fn: (s: string) => Promise<T[]>, statuses: string[], label: string) => {
    const r = await Promise.all(statuses.map((s) => safe(fn(s), errs, label)))
    return r.flatMap((x) => x ?? [])
  }
  const wk = todayLocal(), prev = shiftDays(wk, -7)
  const [regs, leaves, claims, loans, inc, sNow, sPrev, cost, erp] = await Promise.all([
    has('regularization') ? both((s) => api.get<RegRow[]>(`/regularization/review?status=${s}`), ['approved', 'rejected'], 'Attendance') : [],
    has('leave') ? both((s) => api.get<LeaveRow[]>(`/leave/applications/review?status=${s}`), ['approved', 'rejected'], 'Leave') : [],
    has('expense') || has('conveyance') ? both((s) => api.get<ClaimRow[]>(`/expenses?status=${s}`), ['approved', 'rejected', 'reimbursed'], 'Expenses') : [],
    has('loan') ? both((s) => api.get<LoanRow[]>(`/loans?status=${s}`), ['approved', 'rejected', 'active', 'closed'], 'Loans') : [],
    has('incentive') ? both((s) => api.get<IncentiveRow[]>(`/incentives?status=${s}`), ['approved', 'rejected'], 'Incentives') : [],
    has('timesheet') ? safe(api.get<Sheet>(`/timesheets/team?period=weekly&day=${wk}`), errs, 'Timesheets') : null,
    has('timesheet') ? safe(api.get<Sheet>(`/timesheets/team?period=weekly&day=${prev}`), errs, 'Timesheets') : null,
    has('costsheet') ? api.get<CostRow[]>('/crm/opportunities?costsheet_status=requested').catch(() => null) : null,
    has('erp') ? api.get<ErpRow[]>('/erp/approvals/register').catch(() => null) : null,
  ])
  const out: Item[] = []
  for (const r of regs) if (r.user_id !== self || owner) out.push(regItem(r, self, owner))
  for (const r of leaves) out.push(leaveItem(r, self, owner))
  for (const r of claims) { if (r.user_id === self && !owner) continue; const it = claimItem(r, self, owner); if (has(it.lane)) out.push(it) }
  for (const r of loans) if (r.user_id !== self || owner) out.push(loanItem(r, self, owner))
  for (const r of inc) if (r.user_id !== self) out.push(incentiveItem(r, self, owner))
  const seen = new Set<string>()
  for (const s of [sPrev, sNow]) for (const row of s?.rows ?? []) {
    if (row.approval.status !== 'approved' && row.approval.status !== 'rejected') continue
    const k = `${row.user_id}:${s!.period_start}`
    if (seen.has(k)) continue
    seen.add(k); out.push(sheetItem(row, s!, self, owner))
  }
  for (const r of cost ?? []) if (r.costsheet_status !== 'pending') out.push(costItem(r))
  for (const r of erp ?? []) if (r.state !== 'pending') out.push(erpItem(r))
  // Every decided row is read-only, whatever its lane says.
  return { items: out.map((i) => ({ ...i, canDecide: false })).filter((i) => i.state !== 'pending'), errors: errs }
}

/* ------------------------------------------------------------- deciding -- */
export async function decide(item: Item, approve: boolean, note: string): Promise<void> {
  try { await decideOnce(item, approve, note) } finally { notifyApprovalsChanged() }
}
async function decideOnce(item: Item, approve: boolean, note: string): Promise<void> {
  const n = note.trim()
  const s = item.src
  const status = approve ? 'approved' : 'rejected'
  switch (s.t) {
    case 'regularization': await api.post(`/regularization/${s.row.id}/review`, { status, review_note: n || null }); return
    case 'leave': await api.post(`/leave/applications/${s.row.id}/decision`, { approve, note: n || null }); return
    case 'timesheet': {
      const q = `day=${s.start}&period=weekly`
      if (approve) await api.post(`/timesheets/${s.row.user_id}/approve?${q}`, { note: n || null })
      else await api.post(`/timesheets/${s.row.user_id}/reject?${q}`, { note: n })
      return
    }
    case 'expense': case 'conveyance': await api.post(`/expenses/${s.row.id}/review`, { status, review_note: n || null }); return
    case 'loan': await api.post(`/loans/${s.row.id}/review`, { status, review_note: n || null }); return
    case 'incentive': await api.post(`/incentives/${s.row.id}/decision`, { approve, note: n || null }); return
    case 'performance': await api.post(`/performance/reviews/${s.row.id}/decision`, { approve, note: n || null }); return
    case 'costsheet': await api.post(`/crm/opportunities/${s.row.id}/costsheet-decision`, { decision: status }); return
    case 'erp': {
      const path: Record<string, string> = { purchase_requisition: 'requisitions', purchase_order: 'purchase-orders', stock_adjustment: 'stock-docs', sales_order: 'sales-orders', credit_note: 'credit-notes' }
      await api.post(`/erp/${path[s.row.kind]}/${s.row.id}/decide`, { approve, note: n || undefined }); return
    }
  }
}

/** What to say once a decision landed (the same sentences the desktop gives). */
export function outcome(item: Item, approve: boolean): string {
  switch (item.lane) {
    case 'regularization': return approve ? 'Approved. The attendance record has been rewritten.' : 'Rejected. The attendance record is untouched.'
    case 'leave': return approve ? 'Approved. The leave has been debited from their balance.' : 'Rejected. Nothing was debited.'
    case 'timesheet': return approve ? 'Approved. The totals are frozen for payroll.' : 'Sent back for changes.'
    case 'expense': case 'conveyance': return approve ? 'Approved. It now waits on finance to pay it.' : 'Rejected. They can correct and resubmit.'
    case 'loan': return approve ? 'Sanctioned. It is not paid out until somebody disburses it.' : 'Refused.'
    case 'incentive': return approve ? 'Approved. It goes on the next pay run.' : 'Refused.'
    case 'performance': return approve ? 'Passed on to HR to finalise.' : 'Sent back to the employee.'
    case 'costsheet': return approve ? 'Costsheet approved.' : 'Costsheet rejected.'
    case 'erp': return approve ? 'Approved.' : 'Rejected.'
  }
}

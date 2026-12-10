import type { Tone } from '../../kit'
import type { User } from '../../api'

/** 1/1000 of a day — mirrors the desktop (`MyLeave.tsx`). Integer arithmetic only. */
export const MILLI = 1000

export interface LeaveType {
  id: string; name: string; code: string | null; description: string | null; is_paid: boolean
  allow_half_day: boolean; is_comp_off: boolean; is_active: boolean; color?: string
  min_notice_days: number; requires_approval: boolean
}
export interface LeaveBalance {
  id: string; user_id: string; leave_type_id: string; year: number
  opening_milli_days: number; accrued_milli_days: number; used_milli_days: number; adjusted_milli_days: number
  balance_milli_days: number; entitled_milli_days: number; pending_milli_days: number; available_milli_days: number
  leave_type_name: string | null; leave_type_code: string | null; is_paid: boolean
  adjusted_reason: string | null; adjusted_at: string | null
}
export type LeaveStatus = 'pending' | 'approved' | 'rejected' | 'cancelled'
export interface LeaveApplication {
  id: string; user_id: string; leave_type_id: string; start_date: string; end_date: string
  is_half_day: boolean; half_day_session: 'first_half' | 'second_half' | null
  duration_milli_days: number; reason: string | null; contact_phone: string | null; status: LeaveStatus
  applied_at: string; reviewed_at: string | null; reviewed_by_user_id: string | null; review_note: string | null
  cancelled_at: string | null; debited_at: string | null
  user_name: string | null; leave_type_name: string | null; reviewed_by_name: string | null
  balance_after_milli_days: number | null
}
export interface Holiday {
  id: string; holiday_date: string; name: string; description: string | null; is_optional: boolean
  is_active: boolean; holiday_type?: string; branch_name?: string | null; opted_in: boolean
}
export interface CompOffCredit {
  id: string; earned_date: string; reason: string | null; credit_milli_days: number; expires_at: string
  granted_by_name: string | null; is_expired: boolean; is_used: boolean
}

/** Milli-days -> "1½", "2.25", "0" (same as desktop). */
export function days(milli: number): string {
  const whole = Math.trunc(Math.abs(milli) / MILLI)
  const rest = Math.abs(milli) % MILLI
  const sign = milli < 0 ? '−' : ''
  if (rest === 0) return `${sign}${whole}`
  if (rest === MILLI / 2) return `${sign}${whole === 0 ? '' : whole}½`
  return `${sign}${whole}.${String(rest).padStart(3, '0').replace(/0+$/, '')}`
}
export const dayLabel = (milli: number) => `${days(milli)} ${Math.abs(milli) === MILLI ? 'day' : 'days'}`
export const signedDays = (milli: number) => (milli === 0 ? '0' : milli > 0 ? `+${days(milli)}` : days(milli))

const SHORT = (iso: string) => new Date(iso + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
export function rangeLabel(start: string, end: string): string {
  const thisYear = String(new Date().getFullYear())
  const suffix = start.slice(0, 4) === thisYear ? '' : ` ${start.slice(0, 4)}`
  return start === end ? `${SHORT(start)}${suffix}` : `${SHORT(start)} – ${SHORT(end)}${suffix}`
}
export const overlaps = (aS: string, aE: string, bS: string, bE: string) => aS <= bE && bS <= aE
export const sessionLabel = (s: string | null) => (s === 'first_half' ? 'First half' : s === 'second_half' ? 'Second half' : '')

export const STATUS_TEXT: Record<string, string> = { pending: 'Awaiting approval', approved: 'Approved', rejected: 'Rejected', cancelled: 'Cancelled' }
export const STATUS_TONE: Record<string, Tone> = { pending: 'warn', approved: 'good', rejected: 'bad', cancelled: 'mute' }

/** Same predicates as hrms/index.tsx (copied to avoid an import cycle). */
export const isTeam = (u: User) => (u.data_scope ? u.data_scope !== 'self' : ['owner', 'admin', 'manager'].includes(u.role))
export const isAdmin = (u: User) => u.role === 'owner' || u.role === 'admin'
export function canApproveLeave(u: User): boolean {
  return typeof u.can_approve_leave === 'boolean' ? u.can_approve_leave : isTeam(u)
}
export const initials = (n: string) => n.split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase()

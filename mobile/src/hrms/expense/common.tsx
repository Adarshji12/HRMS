import { Badge, type Tone } from '../../kit'
import './expense.css'

export type ClaimStatus = 'draft' | 'submitted' | 'approved' | 'rejected' | 'reimbursed' | 'cancelled'
export interface Category { id: string; name: string; description: string | null; requires_receipt: boolean; max_amount: number | null; is_active: boolean; line_count: number }
export interface Line {
  id: string; claim_id: string; category_id: string; spent_on: string; description: string; merchant: string | null; amount: number
  receipt_name: string | null; receipt_type: string | null; receipt_size: number; category_name: string | null
  start_time?: string | null; end_time?: string | null; from_location?: string | null; to_location?: string | null; customer_name?: string | null
  so_number?: string | null; conveyance_mode?: string | null; distance_km?: number | null; rate_per_km?: number | null; conveyance_amount?: number | null
  food_amount?: number; parking_amount?: number; remarks?: string | null; has_receipt: boolean; receipt_required: boolean
}
export interface Claim {
  id: string; user_id: string; title: string; note: string | null; project_id: string | null; status: ClaimStatus; total_amount: number; currency: string
  approved_amount: number | null; submitted_at: string | null; reviewed_at: string | null; review_note: string | null; reimbursed_at: string | null
  payment_reference: string | null; created_at: string; user_name: string | null; reviewer_name: string | null; reimbursed_by_name: string | null
  created_by_name: string | null; project_name: string | null; claim_type?: string; employee_grade?: string | null; user_code?: string | null
  user_designation?: string | null; user_department?: string | null; user_location?: string | null; work_location?: string | null; project_label?: string | null
  line_count: number; can_edit: boolean; can_submit: boolean; can_review: boolean; can_reimburse: boolean; can_cancel: boolean
}
export interface ClaimDetail extends Claim { lines: Line[] }
export interface Summary { by_status: Record<string, { count: number; amount: number }>; outstanding_amount: number; outstanding_count: number; awaiting_review: number; currency: string }

export const statusTone = (s: string): Tone => (s === 'reimbursed' ? 'good' : s === 'approved' ? 'info' : s === 'rejected' || s === 'cancelled' ? 'bad' : s === 'submitted' ? 'warn' : 'mute')
export const StatusBadge = ({ status }: { status: string }) => <Badge tone={statusTone(status)}>{status}</Badge>

export function toPaise(input: string): number | null {
  const cleaned = input.replace(/[,\s₹]/g, '')
  if (!cleaned || !/^\d*\.?\d*$/.test(cleaned)) return null
  const v = Number(cleaned)
  return Number.isFinite(v) ? Math.round(v * 100) : null
}
export const isoToday = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }

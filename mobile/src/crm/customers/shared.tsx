import { useEffect, useState } from 'react'
import { api, errText, qs } from '../../api'
import { Empty, useLoad } from '../../ui'
import { useDebounced } from '../../kit'

export interface Master { id: string; name: string; is_active: boolean; closes_interaction?: boolean; state_id?: string | null; country_id?: string | null }
export interface CustomerPlan {
  id: string; customer_id: string; product_id: string | null; product_name: string; plan_name: string | null
  start_on: string; end_on: string | null; renewal_on: string | null; amount: string
  payment_status: 'pending' | 'partial' | 'paid'; status: 'active' | 'expired' | 'cancelled'
  notes: string | null; days_to_renewal: number | null
}
export interface Customer {
  id: string; code: string; name: string; company: string | null; mobile: string; whatsapp: string | null; email: string | null
  customer_type: string | null; industry_id: string | null; industry_name: string | null
  source_id: string | null; source_name: string | null; gstin: string | null
  country_id: string | null; state_id: string | null; state_name: string | null; city_id: string | null; city_name: string | null
  pincode: string | null; address: string | null; manager_id: string | null; manager_name: string | null
  created_by_name?: string | null; status: 'active' | 'on_hold' | 'expired' | 'churned'; notes: string | null
  converted_from_lead_id: string | null; created_at: string; primary_plan: CustomerPlan | null; plan_count: number
}
export interface Interaction {
  id: string; ticket_no: string; customer_id: string; customer_name: string | null; direction: 'inbound' | 'outbound'
  disposition_id: string | null; disposition_name: string | null; status: 'open' | 'closed'; remarks: string | null
  staff_id: string | null; staff_name: string | null; follow_up_id: string | null; follow_up_due_at: string | null
  closed_at: string | null; created_at: string
}
export interface FollowUp {
  id: string; due_at: string; purpose: string | null; notes: string | null; status: 'pending' | 'done' | 'cancelled'
  outcome: string | null; completed_at: string | null; owner_name: string | null; is_overdue: boolean
}
export interface Visit {
  id: string; visit_no: string; scheduled_at: string; visit_type_name: string | null; purpose: string | null
  employee_name: string | null; status: string; outcome: string | null
}
export interface QuotationRow {
  id: string; number: string | null; quote_date: string; valid_until: string | null; grand_total: string; status: string; created_by_name: string | null
}
export interface CustomerDetailData extends Customer {
  plans: CustomerPlan[]; interactions: Interaction[]; visits: Visit[]; follow_ups: FollowUp[]; quotations: QuotationRow[]
}
export interface Disposition extends Master { closes_interaction: boolean }

export const CUSTOMER_TYPES = ['Enterprise', 'SMB', 'Individual', 'Reseller']
export const STATUS_OPTS = [
  { value: 'active', label: 'Active' }, { value: 'on_hold', label: 'On hold' },
  { value: 'expired', label: 'Expired' }, { value: 'churned', label: 'Churned' },
]
export const label = (s: string | null | undefined) => (s ? s.replace(/_/g, ' ') : '')
export const toneOf = (s: string | null | undefined): 'good' | 'bad' | 'warn' | 'info' | 'mute' => {
  switch (s) {
    case 'active': case 'paid': case 'done': case 'completed': case 'closed': case 'accepted': return 'good'
    case 'on_hold': case 'partial': case 'pending': case 'scheduled': case 'in_progress': case 'open': case 'sent': return 'warn'
    case 'churned': case 'cancelled': case 'rejected': case 'failed': return 'bad'
    default: return 'mute'
  }
}
export const inDays = (d: number | null | undefined) => (d === null || d === undefined ? '—' : d === 0 ? 'today' : d > 0 ? `in ${d}d` : `${Math.abs(d)}d ago`)
export const dueTone = (d: number | null | undefined): 'bad' | 'warn' | 'mute' => (d === null || d === undefined ? 'mute' : d < 0 ? 'bad' : d <= 30 ? 'warn' : 'mute')
export const digits = (s: string) => s.replace(/\D/g, '')
export function waLink(mobile: string | null | undefined) {
  let d = digits(mobile ?? '')
  if (d.startsWith('00')) d = d.slice(2)
  else if (d.length === 11 && d.startsWith('0')) d = d.slice(1)
  if (d.length === 10) d = '91' + d
  return d.length >= 11 ? `https://wa.me/${d}` : undefined
}
export const phoneBad = (s: string) => {
  if (s.trim() === '') return false
  let d = s.replace(/[\s-]/g, '')
  if (!/^\+?\d+$/.test(d)) return true
  if (d.startsWith('+91')) d = d.slice(3)
  else if (d.length === 12 && d.startsWith('91')) d = d.slice(2)
  return !/^\d{10}$/.test(d)
}
export const isoLocal = (v: string) => (v ? new Date(v).toISOString() : null)
/** Server timestamps may lack a zone; they are UTC. */
export const parseTs = (iso: string) => new Date(/(?:Z|[+-]\d{2}:?\d{2})$/.test(iso) ? iso : `${iso}Z`)

export function useMaster<T extends Master = Master>(kind: string, parentId?: string, enabled = true) {
  return useLoad(
    () => (enabled ? api.get<T[]>(`/crm/masters/${kind}${qs({ parent_id: parentId })}`) : Promise.resolve([] as T[])),
    [kind, parentId, enabled])
}
export const masterOpts = (rows: Master[] | null, keep?: string) =>
  (rows ?? []).filter((r) => r.is_active || r.id === keep).map((r) => ({ value: r.id, label: r.name }))

export function useAssignees() {
  return useLoad(() => api.get<{ id: string; full_name: string }[]>('/crm/assignees').catch(() => [] as { id: string; full_name: string }[]), [])
}

/** Inline type-ahead over customers (server search). */
export function CustomerPick({ value, onPick }: { value: Customer | null; onPick: (c: Customer | null) => void }) {
  const [text, setText] = useState('')
  const q = useDebounced(text.trim(), 300)
  const [rows, setRows] = useState<Customer[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    setErr(null)
    if (value || q.length < 2) { setRows(null); return }
    let live = true
    api.get<Customer[]>(`/crm/customers${qs({ q })}`).then((r) => live && setRows(r.slice(0, 15))).catch((e) => live && setErr(errText(e)))
    return () => { live = false }
  }, [q, value])
  if (value) {
    return (
      <div className="cu-picked">
        <div><b>{value.name}</b><small className="block">{value.code} · {value.mobile}{value.company ? ` · ${value.company}` : ''}</small></div>
        <button type="button" className="link" onClick={() => onPick(null)}>Change</button>
      </div>
    )
  }
  return (
    <div className="cu-pick">
      <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Search Customer ID, name, mobile or email…" />
      {err && <small className="fe">{err}</small>}
      {rows && (rows.length === 0 ? <Empty text="No customer found. Add them on My Customers first." /> : (
        <ul>{rows.map((c) => (
          <li key={c.id}><button type="button" onClick={() => onPick(c)}><b>{c.name}</b><small>{c.code} · {c.mobile}{c.company ? ` · ${c.company}` : ''}</small></button></li>
        ))}</ul>
      ))}
    </div>
  )
}

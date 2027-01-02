/* CRM lead data layer for mobile: the shapes of crm.py / crm_opportunity.py and the calls the
   desktop makes (admin/src/pages/crm/api.ts). Money is a decimal string in rupees. */
import { api } from '../../api'

export interface Master { id: string; name: string; is_active: boolean }
export type OpportunityStage = 'qualified' | 'proposal' | 'commit' | 'won' | 'lost'
export type OpportunityFile = 'costsheet' | 'quotation'
export type CostsheetStatus = 'none' | 'pending' | 'approved' | 'rejected'

export interface Opportunity {
  id: string; lead_id: string; lead_code: string | null; lead_name: string | null
  title: string; customer_id: string | null; customer_name: string | null
  expected_revenue: string; probability: number; expected_closing: string | null; priority: number
  tags: string[]; requirement_type_id: string | null; requirement_type_name: string | null
  oem_id: string | null; oem_name: string | null; raw_cost: string | null
  margin: string | null; margin_percent: string | null
  team_id: string | null; team_name: string | null; is_mail_send: boolean
  stage: OpportunityStage; lost_reason: string | null; costsheet_status: CostsheetStatus
  notes: string | null; owner_id: string | null; owner_name: string | null
  costsheet: { name: string; size: number | null } | null
  quotation: { name: string; size: number | null } | null
  created_at: string
}
export interface OpportunityInput {
  title: string; customer_id: string | null; expected_revenue: string; probability: number
  expected_closing: string | null; priority: number; tags: string[]
  requirement_type_id: string | null; oem_id: string | null; raw_cost: string | null; team_id: string | null
  is_mail_send: boolean; send_costsheet_for_approval: boolean; notes: string | null
  stage?: OpportunityStage | null; lost_reason?: string | null
}
export interface LeadStatus extends Master { behaviour: 'default' | 'in_progress' | 'won' | 'lost'; colour: string; sort_order: number; lead_count: number }
export interface Country extends Master { iso2: string | null; dial_code: string | null; mobile_length: number }
export interface Lead {
  id: string; code: string; name: string; company: string | null; mobile: string; whatsapp: string | null; email: string | null
  status_id: string | null; status_name: string | null; status_colour: string | null; status_behaviour: string | null
  source_id: string | null; source_name: string | null; industry_id: string | null; industry_name: string | null
  product_id: string | null; product_name: string | null; owner_id: string | null; owner_name: string | null
  created_by_name?: string | null; state_id: string | null; state_name: string | null
  city_id: string | null; city_name: string | null; pincode: string | null; address: string | null; notes: string | null
  value: string | null; next_follow_up_at: string | null; last_contacted_at: string | null
  customer_id: string | null; converted_at: string | null; lost_reason: string | null; created_at: string; updated_at: string
}
export interface LeadPage { rows: Lead[]; total: number; page: number; page_size: number }
export interface Activity { id: string; kind: string; body: string; actor_id: string | null; actor_name: string | null; created_at: string }
export interface FollowUp {
  id: string; lead_id: string | null; customer_id: string | null; subject_name: string | null; subject_mobile: string | null
  subject_kind: 'lead' | 'customer'; owner_id: string | null; owner_name: string | null; due_at: string
  purpose: string | null; notes: string | null; status: 'pending' | 'done' | 'cancelled'; outcome: string | null
  completed_at: string | null; created_at: string; is_overdue: boolean
}
export interface QuotationRow {
  id: string; number: string; customer_name: string | null; company: string | null; quote_date: string
  valid_until: string | null; status: string; grand_total: string; created_by_name: string | null
}
export interface LeadDetailData extends Lead { activities: Activity[]; follow_ups: FollowUp[]; quotations: QuotationRow[] }
export interface Item { id: string; code: string; name: string; sale_price: string }

export const leadCalls = {
  leads: (p: string) => api.get<LeadPage>(`/crm/leads${p}`),
  lead: (id: string) => api.get<LeadDetailData>(`/crm/leads/${id}`),
  createLead: (body: unknown) => api.post<Lead>('/crm/leads', body),
  patchLead: (id: string, body: unknown) => api.patch<Lead>(`/crm/leads/${id}`, body),
  deleteLead: (id: string, reason?: string) => api.del(`/crm/leads/${id}${reason ? `?reason=${encodeURIComponent(reason)}` : ''}`),
  moveLead: (id: string, body: { status_id: string; note?: string | null }) => api.post<Lead>(`/crm/leads/${id}/status`, body),
  checkMobile: (mobile: string, excludeId?: string) =>
    api.get<{ exists: boolean; code?: string; name?: string | null; owner_name?: string | null }>(
      `/crm/leads/check-mobile?mobile=${encodeURIComponent(mobile)}${excludeId ? `&exclude_id=${excludeId}` : ''}`),
  addActivity: (id: string, body: unknown) => api.post<Activity>(`/crm/leads/${id}/activities`, body),
  emailLead: (id: string, body: unknown) => api.post<Activity>(`/crm/leads/${id}/email`, body),
  convertLead: (id: string, body: unknown) => api.post<unknown>(`/crm/leads/${id}/convert`, body),
  assignLeads: (body: unknown) => api.post<{ moved: number }>('/crm/leads/assign', body),
  importLeads: (body: unknown) => api.post<{ created: number; skipped: number; errors: string[] }>('/crm/leads/import', body),
  opportunities: (leadId: string) => api.get<Opportunity[]>(`/crm/leads/${leadId}/opportunities`),
  createOpportunity: (leadId: string, body: OpportunityInput) => api.post<Opportunity>(`/crm/leads/${leadId}/opportunities`, body),
  updateOpportunity: (id: string, body: OpportunityInput) => api.put<Opportunity>(`/crm/opportunities/${id}`, body),
  deleteOpportunity: (id: string) => api.del(`/crm/opportunities/${id}`),
  setStage: (id: string, stage: OpportunityStage, lostReason?: string) =>
    api.post<Opportunity>(`/crm/opportunities/${id}/stage`, { stage, lost_reason: lostReason ?? null }),
  decideCostsheet: (id: string, decision: 'approved' | 'rejected') =>
    api.post<Opportunity>(`/crm/opportunities/${id}/costsheet-decision`, { decision }),
  uploadOppFile: (id: string, which: OpportunityFile, file: File) => {
    const f = new FormData(); f.append('file', file)
    return api.upload<Opportunity>(`/crm/opportunities/${id}/files/${which}`, f)
  },
  removeOppFile: (id: string, which: OpportunityFile) => api.del<Opportunity>(`/crm/opportunities/${id}/files/${which}`),
  createFollowUp: (body: unknown) => api.post<FollowUp>('/crm/follow-ups', body),
  updateFollowUp: (id: string, body: unknown) => api.patch<FollowUp>(`/crm/follow-ups/${id}`, body),
  completeFollowUp: (id: string, body: unknown) => api.post<FollowUp>(`/crm/follow-ups/${id}/complete`, body),
  cancelFollowUp: (id: string) => api.del(`/crm/follow-ups/${id}`),
}

/* ---- helpers -------------------------------------------------------------- */
const hasZone = (s: string) => /(?:Z|[+-]\d{2}:?\d{2})$/.test(s)
export function localToISO(v: string): string | null {
  if (!v) return null
  const d = new Date(v)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}
export function isoToLocalInput(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(hasZone(iso) ? iso : `${iso}Z`)
  if (Number.isNaN(d.getTime())) return ''
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}
export const toDate = (iso: string) => new Date(hasZone(iso) ? iso : `${iso}Z`)
export const todayISO = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10)
export const daysFromTodayISO = (n: number) => {
  const d = new Date(); d.setDate(d.getDate() + n)
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
}
export const inr = (v: string | number | null | undefined, decimals = 0) =>
  v === null || v === undefined || v === '' ? '' : `₹${Number(v).toLocaleString('en-IN', { maximumFractionDigits: decimals })}`
export function whatsappDigits(mobile: string | null | undefined): string | null {
  let d = (mobile ?? '').replace(/\D/g, '')
  if (d.startsWith('00')) d = d.slice(2)
  else if (d.length === 11 && d.startsWith('0')) d = d.slice(1)
  if (d.length === 10) d = '91' + d
  return d.length >= 11 ? d : null
}
export function whatsappLink(mobile: string | null | undefined, text?: string) {
  const d = whatsappDigits(mobile)
  return d ? `https://wa.me/${d}${text ? `?text=${encodeURIComponent(text)}` : ''}` : null
}
export const onlyDigits = (raw: string, max: number) => raw.replace(/\D/g, '').slice(0, max)
export function nationalDigits(stored: string | null | undefined, dial: string, length: number): string {
  const all = (stored ?? '').replace(/\D/g, '')
  const code = dial.replace(/\D/g, '')
  const rest = code && all.startsWith(code) && all.length > length ? all.slice(code.length) : all
  return rest.length > length ? rest.slice(-length) : rest
}
export function leadDetailsText(l: Lead): string {
  const place = [l.address, l.city_name, l.state_name].filter(Boolean).join(', ') + (l.pincode ? ` - ${l.pincode}` : '')
  const rows: [string, string | null | undefined][] = [
    ['Company', l.company], ['Mobile', l.mobile], ['WhatsApp', l.whatsapp && l.whatsapp !== l.mobile ? l.whatsapp : null],
    ['Email', l.email], ['Status', l.status_name], ['Source', l.source_name], ['Industry', l.industry_name],
    ['Product', l.product_name], ['Value', l.value], ['Address', place.trim() === '' || place.trim() === '-' ? null : place],
    ['Next follow-up', l.next_follow_up_at ? toDate(l.next_follow_up_at).toLocaleString('en-IN') : null],
    ['Assigned to', l.owner_name], ['Notes', l.notes],
  ]
  return `Lead: ${l.name}${l.code ? ` (${l.code})` : ''}\n${rows.filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join('\n')}`
}
/** A typed refusal arrives as JSON text in some paths; show its sentence. */
export function crmError(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e ?? '')
  if (raw.trimStart().startsWith('{')) {
    try { const p = JSON.parse(raw) as { message?: string; reason?: string }; return p.message ?? p.reason ?? raw } catch { /* not JSON */ }
  }
  return raw || 'Something went wrong'
}
/** Split one CSV line honouring quoted commas. */
export function splitCsvLine(line: string): string[] {
  const cells: string[] = []
  let cur = '', q = false
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (c === '"') { if (q && line[i + 1] === '"') { cur += '"'; i++ } else q = !q }
    else if (c === ',' && !q) { cells.push(cur); cur = '' } else cur += c
  }
  cells.push(cur)
  return cells.map((x) => x.replace(/^"|"$/g, ''))
}

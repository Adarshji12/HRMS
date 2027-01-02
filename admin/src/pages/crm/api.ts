/* CRM data layer — the types every CRM page shares, and the small helpers that
   would otherwise be re-derived on nine screens.

   Page-local rather than in `lib/types.ts`, the same shape Assets and Timesheets
   use: `lib/types.ts` is lead-owned and does not carry module contracts. These
   mirror `app/schemas/crm.py` exactly; when one changes, both change.

   Money arrives as a **decimal string** ("21240.00"), not paise. That is
   deliberate on the server side — the arithmetic is done in Decimal and the
   string is what it produced — so `lib/format.money` (which takes paise) is the
   wrong tool here and `rupees()` below is the right one. Never parse one of
   these into a float and add it to another; ask the server for the total. */

import { api, ApiError } from '../../lib/api'

/* ------------------------------------------------------------------ types --- */

export interface Master {
  id: string
  name: string
  is_active: boolean
}

export type OpportunityFile = 'costsheet' | 'quotation'
export type OpportunityStage = 'qualified' | 'proposal' | 'commit' | 'won' | 'lost'

export type CostsheetStatus = 'none' | 'pending' | 'approved' | 'rejected'

export interface Opportunity {
  id: string
  lead_id: string
  /** The lead's code and name, so a list of opportunities needs no second call. */
  lead_code: string | null
  lead_name: string | null
  title: string
  customer_id: string | null
  customer_name: string | null
  expected_revenue: string
  probability: number
  expected_closing: string | null
  priority: number
  tags: string[]
  requirement_type_id: string | null
  requirement_type_name: string | null
  oem_id: string | null
  oem_name: string | null
  raw_cost: string | null
  /** Revenue less raw cost, and as a share of revenue — worked out by the server. */
  margin: string | null
  margin_percent: string | null
  team_id: string | null
  team_name: string | null
  is_mail_send: boolean
  stage: OpportunityStage
  lost_reason: string | null
  /** none = not sent; pending = sent for approval; then the decision. */
  costsheet_status: CostsheetStatus
  notes: string | null
  /** The lead's owner: an opportunity's salesperson. */
  owner_id: string | null
  owner_name: string | null
  costsheet: { name: string; size: number | null } | null
  quotation: { name: string; size: number | null } | null
  created_at: string
}

export interface OpportunityInput {
  title: string
  customer_id: string | null
  expected_revenue: string
  probability: number
  expected_closing: string | null
  priority: number
  tags: string[]
  requirement_type_id: string | null
  oem_id: string | null
  raw_cost: string | null
  team_id: string | null
  is_mail_send: boolean
  /** Ticked on the form: send the costsheet to the approvers. Unticking withdraws it. */
  send_costsheet_for_approval: boolean
  notes: string | null
  stage?: OpportunityStage | null
  /** Required when the stage becomes Lost. */
  lost_reason?: string | null
}

export interface LeadStatus extends Master {
  behaviour: 'default' | 'in_progress' | 'won' | 'lost'
  colour: string
  sort_order: number
  lead_count: number
  /** Only the roles / people below may move a lead into this status. */
  restricted?: boolean
  allowed_role_ids?: string[]
  allowed_user_ids?: string[]
  allowed_names?: string[]
  /** Whether the signed-in person may move a lead here. */
  can_set?: boolean
}

export interface LeadSource extends Master {
  is_intake_default: boolean
}

export interface Country extends Master {
  iso2: string | null
  dial_code: string | null
  /** Digits in a mobile number, not counting the dial code. */
  mobile_length: number
}

export interface StateRow extends Master {
  country_id: string
  country_name: string | null
  gst_code: string | null
}

export interface CityRow extends Master {
  state_id: string
  state_name: string | null
  country_id: string | null
}

export interface Disposition extends Master {
  closes_interaction: boolean
  sort_order: number
}

export interface VisitType extends Master {
  colour: string
  requires_otp: boolean
  sort_order: number
}

export interface Lead {
  id: string
  code: string
  name: string
  company: string | null
  mobile: string
  whatsapp: string | null
  email: string | null
  status_id: string | null
  status_name: string | null
  status_colour: string | null
  status_behaviour: string | null
  source_id: string | null
  source_name: string | null
  industry_id: string | null
  industry_name: string | null
  product_id: string | null
  product_name: string | null
  owner_id: string | null
  owner_name: string | null
  created_by_name?: string | null
  state_id: string | null
  state_name: string | null
  city_id: string | null
  city_name: string | null
  pincode: string | null
  address: string | null
  notes: string | null
  value: string | null
  next_follow_up_at: string | null
  last_contacted_at: string | null
  customer_id: string | null
  converted_at: string | null
  lost_reason: string | null
  created_at: string
  updated_at: string
}

export interface LeadPage {
  rows: Lead[]
  total: number
  page: number
  page_size: number
}

export interface Activity {
  id: string
  kind: string
  body: string
  actor_id: string | null
  actor_name: string | null
  created_at: string
}

export interface FollowUp {
  id: string
  lead_id: string | null
  customer_id: string | null
  subject_name: string | null
  subject_mobile: string | null
  subject_kind: 'lead' | 'customer'
  owner_id: string | null
  owner_name: string | null
  due_at: string
  purpose: string | null
  notes: string | null
  status: 'pending' | 'done' | 'cancelled'
  outcome: string | null
  completed_at: string | null
  created_at: string
  is_overdue: boolean
}

export interface LeadDetail extends Lead {
  activities: Activity[]
  follow_ups: FollowUp[]
  quotations: QuotationRow[]
}

export interface CustomerPlan {
  id: string
  customer_id: string
  product_id: string | null
  product_name: string
  plan_name: string | null
  start_on: string
  end_on: string | null
  renewal_on: string | null
  amount: string
  payment_status: 'pending' | 'partial' | 'paid'
  status: 'active' | 'expired' | 'cancelled'
  notes: string | null
  days_to_renewal: number | null
}

export interface Customer {
  id: string
  code: string
  name: string
  company: string | null
  mobile: string
  whatsapp: string | null
  email: string | null
  customer_type: string | null
  industry_id: string | null
  industry_name: string | null
  source_id: string | null
  source_name: string | null
  gstin: string | null
  country_id: string | null
  state_id: string | null
  state_name: string | null
  city_id: string | null
  city_name: string | null
  pincode: string | null
  address: string | null
  manager_id: string | null
  manager_name: string | null
  created_by_name?: string | null
  status: 'active' | 'on_hold' | 'expired' | 'churned'
  notes: string | null
  converted_from_lead_id: string | null
  created_at: string
  primary_plan: CustomerPlan | null
  plan_count: number
}

export interface Interaction {
  id: string
  ticket_no: string
  customer_id: string
  customer_name: string | null
  direction: 'inbound' | 'outbound'
  disposition_id: string | null
  disposition_name: string | null
  status: 'open' | 'closed'
  remarks: string | null
  staff_id: string | null
  staff_name: string | null
  follow_up_id: string | null
  follow_up_due_at: string | null
  closed_at: string | null
  created_at: string
}

export interface Visit {
  id: string
  visit_no: string
  customer_id: string | null
  lead_id: string | null
  /** Who the visit is for. `customer_name` / `customer_mobile` hold that
   *  lead's or customer's name and number either way. */
  subject_kind: 'lead' | 'customer'
  customer_name: string | null
  customer_mobile: string | null
  visit_type_id: string | null
  visit_type_name: string | null
  contact_person: string | null
  mobile: string | null
  address: string | null
  priority: 'low' | 'medium' | 'high' | 'urgent'
  purpose: string | null
  notes: string | null
  assigned_to: string | null
  employee_name: string | null
  created_by_name?: string | null
  scheduled_at: string
  started_at: string | null
  completed_at: string | null
  status: 'scheduled' | 'in_progress' | 'completed' | 'cancelled'
  outcome: string | null
  duration_minutes: number | null
  otp_required: boolean
  otp_verified: boolean
  created_at: string
}

export interface CustomerDetail extends Customer {
  plans: CustomerPlan[]
  interactions: Interaction[]
  visits: Visit[]
  follow_ups: FollowUp[]
  quotations: QuotationRow[]
}

export interface QuotationLine {
  id?: string
  product_id: string | null
  name: string
  description: string | null
  hsn_sac: string | null
  quantity: string
  rate: string
  discount: string
  discount_is_percent: boolean
  gst_percent: string
  taxable_value?: string
  tax_amount?: string
  amount?: string
  sort_order?: number
}

export type QuotationStatus =
  | 'draft' | 'sent' | 'failed' | 'accepted' | 'rejected' | 'expired'

/** What a quotation is tied to, for the delete warning. */
export interface QuotationLinks {
  number: string
  status: QuotationStatus
  grand_total: string
  line_count: number
  lead_name: string | null
  customer_name: string | null
  sales_orders: string[]
}

export interface QuotationRow {
  id: string
  number: string
  customer_name: string | null
  company: string | null
  quote_date: string
  valid_until: string | null
  status: QuotationStatus
  grand_total: string
  created_by: string | null
  created_by_name: string | null
  lead_id: string | null
  customer_id: string | null
  created_at: string
}

export interface Quotation extends QuotationRow {
  gstin: string | null
  mobile: string | null
  whatsapp: string | null
  email: string | null
  city: string | null
  state: string | null
  pincode: string | null
  billing_address: string | null
  shipping_address: string | null
  sub_total: string
  discount_total: string
  taxable_value: string
  cgst: string
  sgst: string
  igst: string
  is_interstate: boolean
  terms: string | null
  notes: string | null
  /** The style it was raised in (CRM Settings -> Quotation). */
  style: 'simple' | 'detailed'
  subject: string | null
  letter_body: string | null
  payment_terms: string | null
  delivery_terms: string | null
  warranty_terms: string | null
  sent_at: string | null
  decided_at: string | null
  lines: QuotationLine[]
}

export interface ReminderRecipient {
  id?: string
  name: string | null
  email: string | null
  mobile?: string | null
}

export interface Reminder {
  id: string
  name: string
  message: string | null
  image_url: string | null
  template_name: string | null
  audience: 'list' | 'leads' | 'customers'
  audience_filter: Record<string, unknown>
  start_on: string
  end_on: string | null
  send_time: string
  weekdays: number[]
  is_active: boolean
  last_run_on: string | null
  created_at: string
  recipient_count: number
  scheduled_sends: number
  recipients: ReminderRecipient[]
}

export interface ReminderRun {
  id: string
  reminder_id: string
  reminder_name: string | null
  run_on: string
  recipients: number
  sent: number
  failed: number
  note: string | null
  created_at: string
}

export interface CrmSettings {
  assignment_rule: 'unassigned' | 'fixed' | 'round_robin'
  default_owner_id: string | null
  assignment_pool: string[]
  intake_enabled: boolean
  intake_url: string | null
  quotation_prefix: string
  quotation_terms: string | null
  quotation_validity_days: number
  quotation_setup: QuotationSetup
  /** What the next quotation dated today would be numbered. */
  quotation_next_number: string
  visit_prefix: string
  ticket_prefix: string
  renewal_window_days: number
  reminders_enabled: boolean
  /** On: one mobile number may belong to only one lead. */
  block_duplicate_leads: boolean
  /** Whether two leads may share a name. */
  allow_duplicate_lead_name: boolean
  /** Whether two customers may share a name, a company name or a mobile number. */
  allow_duplicate_customer_name: boolean
  allow_duplicate_customer_company: boolean
  allow_duplicate_customer_mobile: boolean
}

export type LetterheadTemplate = 'banded' | 'classic' | 'stripe' | 'formal' | 'minimal'

/** CRM Settings → Quotation, as one document (schemas/crm.py QuotationSetup). */
export interface QuotationSetup {
  style: 'simple' | 'detailed'
  company_name: string | null
  phone: string | null
  email: string | null
  website: string | null
  gstin: string | null
  address: string | null
  number_format: string | null
  default_gst: string
  bank_enabled: boolean
  bank_name: string | null
  account_name: string | null
  account_number: string | null
  ifsc: string | null
  branch: string | null
  upi_enabled: boolean
  upi_id: string | null
  upi_name: string | null
  footer: string | null
  signatory: string | null
  /* Detailed / Proposal: the letterhead. */
  accent_color: string
  letterhead_align: 'left' | 'center' | 'right'
  tagline: string | null
  cin: string | null
  pan: string | null
  show_gstin_in_header: boolean
  letterhead_template: LetterheadTemplate
  header_show_on: 'all' | 'first'
  show_tagline: boolean
  show_cin: boolean
  show_pan: boolean
  show_address: boolean
  show_phone: boolean
  show_email: boolean
  show_website: boolean
  footer_style: 'band' | 'line' | 'none'
  footer_show_on: 'all' | 'last'
  footer_align: 'left' | 'center' | 'right'
  footer_lines: string | null
  footer_contact: boolean
  footer_color: string
  page_border: 'none' | 'thin' | 'double'
  /* Detailed / Proposal: the covering letter and terms. {customer}, {company},
     {number} and {date} are filled in per quotation. */
  letter_subject: string | null
  letter_greeting: string | null
  letter_body: string | null
  letter_closing: string | null
  payment_terms: string | null
  delivery_terms: string | null
  warranty_terms: string | null
  /** Read-only: set by uploading on the same screen. */
  has_logo?: boolean
  has_stamp?: boolean
  images_version?: string | null
}

/** What the quotation editor reads from settings; open to every CRM user. */
export interface QuotationDefaults {
  home_state: string | null
  default_gst: string
  validity_days: number
  terms: string | null
  /** Style, letterhead and templates: which fields the editor shows, and
      what the preview prints. */
  setup: QuotationSetup | null
}

export interface TrendPoint {
  day: string
  new_leads: number
  converted: number
}

export interface FunnelStage {
  status_id: string | null
  name: string
  colour: string
  behaviour: string
  count: number
  percent: number
}

export interface SourceStat {
  name: string
  count: number
  converted: number
  conversion_rate: number
}

export interface OwnerStat {
  owner_id: string | null
  name: string
  total: number
  converted: number
  pending_follow_ups: number
  conversion_rate: number
}

export interface LeadDashboard {
  total_leads: number
  total_leads_all_time: number
  new_leads: number
  todays_leads: number
  follow_ups_due_today: number
  pending_follow_ups: number
  overdue_follow_ups: number
  qualified_leads: number
  converted_leads: number
  lost_leads: number
  conversion_rate: number
  trend: TrendPoint[]
  funnel: FunnelStage[]
  sources: SourceStat[]
  owners: OwnerStat[]
}

/* ---------------------------------------------------------------- helpers --- */

/** The server's typed refusal, rendered as the sentence it wrote.
 *
 * `api.ts` flattens a non-string `detail` to JSON text, so a 409 arrives as
 * `{"reason":"master_in_use","message":"42 leads still use this entry…"}`. The
 * message is right there; showing the JSON instead is the bug this prevents. */
export function crmError(err: unknown, fallback: string): string {
  const raw = err instanceof ApiError || err instanceof Error ? err.message : String(err ?? '')
  if (!raw) return fallback
  if (raw.trimStart().startsWith('{')) {
    try {
      const parsed = JSON.parse(raw) as { message?: unknown; reason?: unknown }
      if (typeof parsed.message === 'string') return parsed.message
      if (typeof parsed.reason === 'string') return parsed.reason
    } catch {
      /* Not JSON after all. */
    }
  }
  return raw
}

/** A decimal string from the API, as rupees. Never used for arithmetic. */
export function rupees(value: string | number | null | undefined): string {
  const amount = Number(value ?? 0)
  if (!Number.isFinite(amount)) return '₹0.00'
  return `₹${amount.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`
}

/** The same, without the paise — for tiles, where two decimals are noise. */
export function rupeesShort(value: string | number | null | undefined): string {
  const amount = Number(value ?? 0)
  if (!Number.isFinite(amount)) return '₹0'
  return `₹${Math.round(amount).toLocaleString('en-IN')}`
}

/** `<input type="datetime-local">` ⇄ an ISO instant.
 *
 * The input speaks browser-local time with no zone; the API speaks UTC. These
 * two are the only place that conversion happens, so a follow-up booked for
 * 3pm is 3pm where the person booking it is sitting. */
export function localToISO(value: string): string | null {
  if (!value) return null
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString()
}

export function isoToLocalInput(iso: string | null | undefined): string {
  if (!iso) return ''
  const withZone = /(?:Z|[+-]\d{2}:?\d{2})$/.test(iso) ? iso : `${iso}Z`
  const parsed = new Date(withZone)
  if (Number.isNaN(parsed.getTime())) return ''
  const offset = parsed.getTimezoneOffset() * 60_000
  return new Date(parsed.getTime() - offset).toISOString().slice(0, 16)
}

export function todayISO(): string {
  const now = new Date()
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 10)
}

export function daysFromTodayISO(days: number): string {
  const now = new Date()
  now.setDate(now.getDate() + days)
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 10)
}

/** "in 12d" / "6d ago" / "today" — the renewal and due-date column. */
export function inDays(days: number | null | undefined): string {
  if (days === null || days === undefined) return '—'
  if (days === 0) return 'today'
  if (days > 0) return `in ${days}d`
  return `${Math.abs(days)}d ago`
}

/** Query string from a filter object, skipping the empties. */
export function qs(params: Record<string, string | number | undefined | null>): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue
    search.set(key, String(value))
  }
  const text = search.toString()
  return text ? `?${text}` : ''
}

/* ------------------------------------------------------------------- calls --- */

export const crm = {
  masters: <T = Master>(kind: string, parentId?: string) =>
    api.get<T[]>(`/crm/masters/${kind}${qs({ parent_id: parentId })}`),
  createMaster: <T = Master>(kind: string, body: unknown) =>
    api.post<T>(`/crm/masters/${kind}`, body),
  updateMaster: <T = Master>(kind: string, id: string, body: unknown) =>
    api.put<T>(`/crm/masters/${kind}/${id}`, body),
  deleteMaster: (kind: string, id: string) => api.del(`/crm/masters/${kind}/${id}`),

  settings: () => api.get<CrmSettings>('/crm/settings'),
  emailQuotation: (id: string, body: { to: string; cc: string | null; subject: string; message: string }) =>
    api.post<void>(`/crm/quotations/${id}/email`, body),
  leadDefaults: () => api.get<{ owner_id: string | null; rule: string; may_assign: boolean; may_assign_customers: boolean }>('/crm/lead-defaults'),
  quotationDefaults: () => api.get<QuotationDefaults>('/crm/quotation-defaults'),
  saveSettings: (body: Partial<CrmSettings>) => api.put<CrmSettings>('/crm/settings', body),
  rotateIntake: () => api.post<CrmSettings>('/crm/settings/intake-token'),

  dashboard: (params: Record<string, string | undefined>) =>
    api.get<LeadDashboard>(`/crm/dashboard${qs(params)}`),

  leads: (params: Record<string, string | number | undefined>) =>
    api.get<LeadPage>(`/crm/leads${qs(params)}`),
  lead: (id: string) => api.get<LeadDetail>(`/crm/leads/${id}`),
  createLead: (body: unknown) => api.post<Lead>('/crm/leads', body),
  /** Is this number already a lead? `name` is withheld for a lead outside the viewer's reach. */
  checkLeadMobile: (mobile: string, excludeId?: string) =>
    api.get<{ exists: boolean; code?: string; name?: string | null; owner_name?: string | null }>(
      `/crm/leads/check-mobile?mobile=${encodeURIComponent(mobile)}${excludeId ? `&exclude_id=${excludeId}` : ''}`,
    ),
  patchLead: (id: string, body: unknown) => api.patch<Lead>(`/crm/leads/${id}`, body),
  opportunities: (leadId: string) => api.get<Opportunity[]>(`/crm/leads/${leadId}/opportunities`),
  createOpportunity: (leadId: string, body: OpportunityInput) =>
    api.post<Opportunity>(`/crm/leads/${leadId}/opportunities`, body),
  updateOpportunity: (id: string, body: OpportunityInput) =>
    api.put<Opportunity>(`/crm/opportunities/${id}`, body),
  deleteOpportunity: (id: string) => api.del(`/crm/opportunities/${id}`),
  setOpportunityStage: (id: string, stage: OpportunityStage, lostReason?: string) =>
    api.post<Opportunity>(`/crm/opportunities/${id}/stage`, { stage, lost_reason: lostReason ?? null }),
  decideCostsheet: (id: string, decision: 'approved' | 'rejected') =>
    api.post<Opportunity>(`/crm/opportunities/${id}/costsheet-decision`, { decision }),
  uploadOpportunityFile: (id: string, which: OpportunityFile, file: File) => {
    const form = new FormData()
    form.append('file', file)
    return api.upload<Opportunity>(`/crm/opportunities/${id}/files/${which}`, form)
  },
  removeOpportunityFile: (id: string, which: OpportunityFile) =>
    api.del<Opportunity>(`/crm/opportunities/${id}/files/${which}`),
  moveLead: (id: string, body: unknown) => api.post<Lead>(`/crm/leads/${id}/status`, body),
  deleteLead: (id: string, reason?: string) => api.del(`/crm/leads/${id}${reason ? `?reason=${encodeURIComponent(reason)}` : ''}`),
  deleteCustomer: (id: string) => api.del(`/crm/customers/${id}`),
  addActivity: (id: string, body: unknown) =>
    api.post<Activity>(`/crm/leads/${id}/activities`, body),
  emailLead: (id: string, body: { to: string; name: string | null; subject: string; body: string; bcc: string[] }) =>
    api.post<Activity>(`/crm/leads/${id}/email`, body),
  convertLead: (id: string, body: unknown) =>
    api.post<Customer>(`/crm/leads/${id}/convert`, body),
  access: () => api.get<AccessMember[]>('/crm/access'),
  setAccess: (userId: string, body: { lead_scope?: AccessScope | null; customer_scope?: AccessScope | null }) =>
    api.put<AccessMember>(`/crm/access/${userId}`, body),
  assignLeads: (body: unknown) => api.post<{ moved: number }>('/crm/leads/assign', body),
  importLeads: (body: unknown) =>
    api.post<{ created: number; skipped: number; errors: string[]; skipped_rows?: number[] }>('/crm/leads/import', body),

  followUps: (params: Record<string, string | undefined>) =>
    api.get<FollowUp[]>(`/crm/follow-ups${qs(params)}`),
  createFollowUp: (body: unknown) => api.post<FollowUp>('/crm/follow-ups', body),
  updateFollowUp: (id: string, body: unknown) => api.patch<FollowUp>(`/crm/follow-ups/${id}`, body),
  completeFollowUp: (id: string, body: unknown) =>
    api.post<FollowUp>(`/crm/follow-ups/${id}/complete`, body),
  cancelFollowUp: (id: string) => api.del(`/crm/follow-ups/${id}`),
  deleteFollowUp: (id: string) => api.del(`/crm/follow-ups/${id}?permanent=true`),
  importFollowUps: (body: unknown) =>
    api.post<{ created: number; errors: string[] }>('/crm/follow-ups/import', body),

  customers: (params: Record<string, string | undefined>) =>
    api.get<Customer[]>(`/crm/customers${qs(params)}`),
  customer: (id: string) => api.get<CustomerDetail>(`/crm/customers/${id}`),
  createCustomer: (body: unknown) => api.post<Customer>('/crm/customers', body),
  patchCustomer: (id: string, body: unknown) => api.patch<Customer>(`/crm/customers/${id}`, body),
  addPlan: (customerId: string, body: unknown) =>
    api.post<CustomerPlan>(`/crm/customers/${customerId}/plans`, body),
  updatePlan: (planId: string, body: unknown) => api.put<CustomerPlan>(`/crm/plans/${planId}`, body),
  deletePlan: (planId: string) => api.del(`/crm/plans/${planId}`),

  interactions: (params: Record<string, string | number | undefined>) =>
    api.get<Interaction[]>(`/crm/interactions${qs(params)}`),
  supportSummary: () =>
    api.get<{ logged_today: number; open: number; closed: number }>('/crm/interactions/summary'),
  logInteraction: (body: unknown) => api.post<Interaction>('/crm/interactions', body),
  closeInteraction: (id: string) => api.post<Interaction>(`/crm/interactions/${id}/close`),

  visits: (params: Record<string, string | undefined>) =>
    api.get<Visit[]>(`/crm/visits${qs(params)}`),
  visitSummary: () =>
    api.get<{
      today: number; pending: number; in_progress: number
      completed: number; overdue: number; cancelled: number
    }>('/crm/visits/summary'),
  createVisit: (body: unknown) => api.post<Visit>('/crm/visits', body),
  patchVisit: (id: string, body: unknown) => api.patch<Visit>(`/crm/visits/${id}`, body),
  issueOtp: (id: string) => api.post<{ otp: string }>(`/crm/visits/${id}/otp`),
  startVisit: (id: string, body: unknown) => api.post<Visit>(`/crm/visits/${id}/start`, body),
  closeVisit: (id: string, body: unknown) => api.post<Visit>(`/crm/visits/${id}/close`, body),
  cancelVisit: (id: string, reason?: string) => api.post<Visit>(`/crm/visits/${id}/cancel`, { reason: reason || null }),
  deleteVisit: (id: string, reason?: string) => api.del(`/crm/visits/${id}${reason ? `?reason=${encodeURIComponent(reason)}` : ''}`),

  quotations: (params: Record<string, string | undefined>) =>
    api.get<QuotationRow[]>(`/crm/quotations${qs(params)}`),
  quotationSummary: () =>
    api.get<{ count: number; open_value: string; accepted_value: string; expired: number }>(
      '/crm/quotations/summary',
    ),
  quotation: (id: string) => api.get<Quotation>(`/crm/quotations/${id}`),
  createQuotation: (body: unknown) => api.post<Quotation>('/crm/quotations', body),
  updateQuotation: (id: string, body: unknown) => api.put<Quotation>(`/crm/quotations/${id}`, body),
  setQuotationStatus: (id: string, body: unknown) =>
    api.post<Quotation>(`/crm/quotations/${id}/status`, body),
  duplicateQuotation: (id: string) => api.post<Quotation>(`/crm/quotations/${id}/duplicate`),
  deleteQuotation: (id: string, reason?: string) => api.del(`/crm/quotations/${id}${reason ? `?reason=${encodeURIComponent(reason)}` : ''}`),
  quotationLinks: (id: string) => api.get<QuotationLinks>(`/crm/quotations/${id}/links`),

  reminders: () => api.get<Reminder[]>('/crm/reminders'),
  reminderHistory: () => api.get<ReminderRun[]>('/crm/reminders/history'),
  createReminder: (body: unknown) => api.post<Reminder>('/crm/reminders', body),
  updateReminder: (id: string, body: unknown) => api.put<Reminder>(`/crm/reminders/${id}`, body),
  toggleReminder: (id: string, active: boolean) =>
    api.post<Reminder>(`/crm/reminders/${id}/active?active=${active}`),
  deleteReminder: (id: string) => api.del(`/crm/reminders/${id}`),
}

/** The country code assumed for a number typed without one: leads and customers here are Indian numbers, saved as 10 digits. */
const DEFAULT_COUNTRY_CODE = '91'

/** A number in the form WhatsApp needs: digits only, with the country code. wa.me refuses a bare 10-digit number. */
export function whatsappDigits(mobile: string | null | undefined): string | null {
  let digits = (mobile ?? '').replace(/\D/g, '')
  if (digits.startsWith('00')) digits = digits.slice(2)
  else if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1)
  if (digits.length === 10) digits = DEFAULT_COUNTRY_CODE + digits
  return digits.length >= 11 ? digits : null
}

/** WhatsApp deep link for a number, or null when there is nothing valid to dial. */
export function whatsappLink(mobile: string | null | undefined, text?: string): string | null {
  const digits = whatsappDigits(mobile)
  if (!digits) return null
  return `https://wa.me/${digits}${text ? `?text=${encodeURIComponent(text)}` : ''}`
}

/** How much of the lead or customer book a person sees: their own, everybody's,
 *  or everybody's with the right to hand it out. null means nobody has set it. */
export type AccessScope = 'own' | 'all' | 'all_assign'

export interface AccessMember {
  user_id: string
  name: string
  email: string
  team: string | null
  is_admin: boolean
  own_leads: number
  own_customers: number
  lead_scope: AccessScope | null
  customer_scope: AccessScope | null
  lead_default: string
  customer_default: string
}

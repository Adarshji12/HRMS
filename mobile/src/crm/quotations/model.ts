/* Quotation types, API helpers and the one pure pricing function. */
import { api, qs } from '../../api'
import type { Tone } from '../../kit'

export type QuotationStatus = 'draft' | 'sent' | 'failed' | 'accepted' | 'rejected' | 'expired'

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

export interface QuotationSetup {
  style: 'simple' | 'detailed'
  company_name: string | null
  phone: string | null
  email: string | null
  website: string | null
  gstin: string | null
  address: string | null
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
  accent_color: string
  letterhead_align: 'left' | 'center'
  tagline: string | null
  cin: string | null
  pan: string | null
  show_gstin_in_header: boolean
  letter_subject: string | null
  letter_greeting: string | null
  letter_body: string | null
  letter_closing: string | null
  payment_terms: string | null
  delivery_terms: string | null
  warranty_terms: string | null
  has_logo?: boolean
  has_stamp?: boolean
  images_version?: string | null
}

export interface QuotationDefaults {
  home_state: string | null
  default_gst: string
  validity_days: number
  terms: string | null
  setup: QuotationSetup | null
}

export interface Summary { count: number; open_value: string; accepted_value: string; expired: number }

export interface Item {
  id: string; code: string; name: string; hsn_sac: string | null; gst_percent: string
  sale_price: string; is_active: boolean; description: string | null
}
export interface CustomerLite {
  id: string; code: string; name: string; company: string | null; mobile: string; whatsapp: string | null
  email: string | null; gstin: string | null; state_name: string | null; city_name: string | null
  pincode: string | null; address: string | null
}
export interface LeadLite {
  id: string; code: string; name: string; company: string | null; mobile: string; whatsapp: string | null
  email: string | null; state_name: string | null; city_name: string | null; pincode: string | null
  address: string | null; product_id: string | null
}

export interface Opportunity {
  id: string; lead_id: string; lead_code: string | null; lead_name: string | null; title: string
  customer_name: string | null; expected_revenue: string; margin_percent: string | null
  costsheet_status: 'none' | 'pending' | 'approved' | 'rejected'; owner_name: string | null
  costsheet: { name: string; size: number | null } | null; created_at: string
}

/** What a quotation is tied to, for the delete warning. */
export interface QuotationLinks {
  number: string
  status: string
  grand_total: string
  line_count: number
  lead_name: string | null
  customer_name: string | null
  sales_orders: string[]
}

export const crmq = {
  list: (p: Record<string, string | undefined>) => api.get<QuotationRow[]>(`/crm/quotations${qs(p)}`),
  summary: () => api.get<Summary>('/crm/quotations/summary'),
  get: (id: string) => api.get<Quotation>(`/crm/quotations/${id}`),
  create: (body: unknown) => api.post<Quotation>('/crm/quotations', body),
  update: (id: string, body: unknown) => api.put<Quotation>(`/crm/quotations/${id}`, body),
  setStatus: (id: string, status: string) => api.post<Quotation>(`/crm/quotations/${id}/status`, { status }),
  duplicate: (id: string) => api.post<Quotation>(`/crm/quotations/${id}/duplicate`),
  remove: (id: string, reason?: string) => api.del(`/crm/quotations/${id}${reason ? `?reason=${encodeURIComponent(reason)}` : ''}`),
  links: (id: string) => api.get<QuotationLinks>(`/crm/quotations/${id}/links`),
  email: (id: string, body: { to: string; cc: string | null; subject: string; message: string }) =>
    api.post<void>(`/crm/quotations/${id}/email`, body),
  defaults: () => api.get<QuotationDefaults>('/crm/quotation-defaults'),
  items: () => api.get<Item[]>(`/erp/items${qs({ active_only: 'true' })}`),
  customers: () => api.get<CustomerLite[]>('/crm/customers'),
  customer: (id: string) => api.get<CustomerLite>(`/crm/customers/${id}`),
  leads: (q: string) => api.get<{ rows: LeadLite[] }>(`/crm/leads${qs({ q: q || undefined, page_size: 50 })}`),
  lead: (id: string) => api.get<LeadLite>(`/crm/leads/${id}`),
  costsheets: () => api.get<Opportunity[]>('/crm/opportunities?costsheet_status=requested'),
  decideCostsheet: (id: string, decision: 'approved' | 'rejected') =>
    api.post<Opportunity>(`/crm/opportunities/${id}/costsheet-decision`, { decision }),
}

export const STATUSES: { value: QuotationStatus; label: string }[] = [
  { value: 'draft', label: 'Draft' }, { value: 'sent', label: 'Sent' }, { value: 'failed', label: 'Failed' },
  { value: 'accepted', label: 'Accepted' }, { value: 'rejected', label: 'Rejected' }, { value: 'expired', label: 'Expired' },
]
export const statusLabel = (s: string) => STATUSES.find((x) => x.value === s)?.label ?? s
export const statusTone = (s: string): Tone =>
  s === 'accepted' ? 'good' : s === 'rejected' || s === 'failed' ? 'bad' : s === 'expired' ? 'warn' : s === 'sent' ? 'info' : 'mute'
export const isDecided = (s: string) => s === 'accepted' || s === 'rejected'
/** Open = draft/sent (QuotationStatus.is_open on the server). */
export const isOpen = (s: string) => s === 'draft' || s === 'sent'

/* ----------------------------------------------------------------- pricing -- */
/** Round half up to paise, as the server's `_money` does. */
const money2 = (n: number) => Math.round((n + Number.EPSILON) * 100 + 1e-7) / 100
const num = (v: string | number | null | undefined) => { const n = Number(v ?? 0); return Number.isFinite(n) ? n : 0 }

export interface PriceLine {
  quantity: string; rate: string; discount: string; discount_is_percent: boolean; gst_percent: string
}
export interface Totals {
  sub_total: number; discount_total: number; taxable_value: number
  cgst: number; sgst: number; igst: number; tax: number; grand_total: number
  lines: { taxable: number; tax: number; amount: number }[]
}

/**
 * Pricing, mirroring server `_price_lines` exactly: per line gross = qty x rate,
 * less discount (percent or amount, clamped to gross), GST on the remainder;
 * every figure rounded half-up to paise per line and totals summed from the
 * rounded lines. CGST takes half of the tax, SGST the remainder; an inter-state
 * document carries all tax as IGST. The server's saved figures are authoritative.
 */
export function priceQuotation(lines: PriceLine[], interstate: boolean): Totals {
  let sub = 0, disc = 0, taxable = 0, taxTotal = 0
  const out: Totals['lines'] = []
  for (const l of lines) {
    const gross = money2(Math.round(num(l.quantity) * 1000) / 1000 * num(l.rate))
    const raw = l.discount_is_percent ? money2((gross * num(l.discount)) / 100) : money2(num(l.discount))
    const d = Math.min(raw, gross)
    const lt = money2(gross - d)
    const tax = money2((lt * num(l.gst_percent)) / 100)
    out.push({ taxable: lt, tax, amount: money2(lt + tax) })
    sub += gross; disc += d; taxable += lt; taxTotal += tax
  }
  const half = money2(taxTotal / 2)
  return {
    sub_total: money2(sub), discount_total: money2(disc), taxable_value: money2(taxable),
    cgst: interstate ? 0 : half, sgst: interstate ? 0 : money2(taxTotal - half),
    igst: interstate ? money2(taxTotal) : 0, tax: money2(taxTotal), grand_total: money2(taxable + taxTotal), lines: out,
  }
}

export const rs = (v: string | number | null | undefined) => {
  const n = Number(v ?? 0)
  return `₹${(Number.isFinite(n) ? n : 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}
export const rsShort = (v: string | number | null | undefined) => `₹${Math.round(Number(v ?? 0) || 0).toLocaleString('en-IN')}`
export const plain = (v: string | null | undefined) => { const n = Number(v ?? 0); return Number.isInteger(n) ? String(n) : n.toFixed(2) }
export const daysFromToday = (days: number) => {
  const d = new Date(); d.setDate(d.getDate() + days)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
/** A mobile is ten digits, with or without +91 / 91; spaces and dashes tolerated. */
export function phoneBad(v: string) {
  if (v.trim() === '') return false
  let d = v.replace(/[\s-]/g, '')
  if (!/^\+?\d+$/.test(d)) return true
  if (d.startsWith('+91')) d = d.slice(3)
  else if (d.length === 12 && d.startsWith('91')) d = d.slice(2)
  return !/^\d{10}$/.test(d)
}
export const looksLikeEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim())

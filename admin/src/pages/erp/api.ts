/* ERP data layer — the shapes `app/services/erp` returns, and one call per route.

   Money and quantity arrive as decimal strings ("10620.00", "6.000"), exactly
   like the CRM's. Display them with `rupees()` and `qtyText()`; never add two of
   them as floats on the client — the server already sent the total. */

import { api } from '../../lib/api'

export { crmError as erpError, rupees, rupeesShort } from '../crm/api'

/* ------------------------------------------------------------------ types --- */

export type Capability =
  | 'can_manage_erp_masters'
  | 'can_verify_vendors'
  | 'can_manage_procurement'
  | 'can_approve_purchases'
  | 'can_manage_inventory'
  | 'can_approve_stock'
  | 'can_manage_sales_orders'
  | 'can_approve_sales_orders'
  | 'can_delete_sales_orders'
  | 'can_manage_billing'
  | 'can_approve_billing'

export type Access = Record<Capability, boolean>

export interface ChainStep {
  id: string
  level: number
  status: 'pending' | 'approved' | 'rejected' | 'skipped' | 'escalated'
  reviewer_rule: string
  reviewer_user_id: string | null
  reviewer_name?: string | null
  acted_by_name?: string | null
  acted_at: string | null
  note: string | null
}

export interface SaleBillLine {
  id: string; line_no: number; item_id: string | null; description: string; lot_no: string | null; quantity: string; free_qty: string
  uom: string | null; mrp: string; rate: string; discount_percent: string; discount_amount: string; gst_percent: string
  taxable: string; tax: string; amount: string; po_line_id?: string | null
}
export interface Overview {
  month: string
  kpis: { sales: string; purchases: string; receipts: string; payments: string }
  groups: Array<{ title: string; rows: Array<{ label: string; to: string; count_month: number; value_month: string; count_all: number; open?: number }> }>
}

export interface SaleBill {
  id: string; number: string; bill_date: string; bill_type: 'credit' | 'cash'; ledger_id: string | null; walkin_id: string | null
  party_name: string; warehouse_id: string | null; warehouse_name: string | null
  sub_total: string; discount_total: string; tax_total: string; grand_total: string; notes: string | null; created_at: string
  doc_type?: string; valid_till?: string | null; against_number?: string | null; status?: string; station?: string | null; mobile?: string | null
  qty_total?: string; supplier_inv_no?: string | null; supplier_inv_date?: string | null; due_date?: string | null; balance?: string
  lines?: SaleBillLine[]
}

export interface StockOpeningRow {
  item_id: string; code: string; name: string; make: string | null; category: string | null; uom: string
  quantity: string; rate: string; value: string; lot_count: number
}
export interface OpeningLot {
  id: string; lot_no: string; barcode: string | null; quantity: string
  mrp: string; pur_rate: string; rate_a: string; rate_b: string; rate_c: string; value: string
}
export type OpeningLotIn = Partial<Omit<OpeningLot, 'id' | 'value'>>

export interface Warehouse {
  id: string
  code: string
  name: string
  kind: 'warehouse' | 'hub' | 'branch' | 'site' | 'engineer'
  description?: string | null
  address: string | null
  state: string | null
  custodian_id: string | null
  custodian_name: string | null
  is_active: boolean
  is_default?: boolean
  /** How many racks are made inside it. */
  racks?: number
  /** What it holds now: items with stock, total units and value at average cost. */
  stock_items?: number
  stock_qty?: string
  stock_value?: string
}

export interface Station {
  id: string
  name: string
  state_id: string
  state_name: string | null
  district_id: string | null
  district_name: string | null
  pincode: string | null
  is_active: boolean
  /** How many ledgers are at this station. */
  ledgers: number
  /** standard = came with the India list, custom = added by the company. */
  source: 'standard' | 'custom'
}

export interface BillSeries {
  id: string
  transaction: string
  name: string
  used_for: string | null
  prefix: string
  suffix: string
  digits: number
  restart: 'never' | 'april' | 'january'
  next_number: number
  issued: number
  applicable_from: string | null
  print_title: string | null
  default_groups: string[]
  billing_type: 'company' | 'retail' | 'wholesale'
  print_layout: string | null
  paper: string
  user_ids: string[]
  is_default: boolean
  is_active: boolean
}

export interface BillSeriesData {
  transactions: Array<{ key: string; label: string; group: 'sales' | 'purchase' | 'others' }>
  series: BillSeries[]
}

export interface Lookup {
  id: string
  kind: string
  name: string
  description: string | null
  parent_name: string | null
  data: Record<string, unknown>
  is_active: boolean
  /** For units and HSN codes: how many items use it. */
  items?: number
}

/** Dispatch Master → Stock: one fresh spare sent out. Standalone — linked to nothing else. */
export interface SpareDispatch {
  id: string
  /** stock = Master → Stock; dispatch = Dispatch Management → Dispatch Detail. */
  kind: 'stock' | 'dispatch'
  /** Stock: how the spare came in, and when repaired, how many times. */
  stock_condition?: 'fresh' | 'repaired'
  repair_count?: number
  /** Stock: repairs from the TRC, and those plus the ones entered. */
  trc_repairs?: number
  repaired_times?: number
  category?: string | null
  spare_code: string | null
  /** Dispatch Detail: the Stock entry this dispatch was taken from. */
  stock_id: string | null
  /** Stock entries only: received (qty) − dispatched + back from the TRC. Worked out by the server. */
  dispatched_qty?: string
  returned_qty?: string
  available_qty?: string
  entry_date: string | null
  remarks: string | null
  dc_number: string | null
  rma_no: string | null
  incident_id: string | null
  company_name: string | null
  location: string | null
  spare_name: string | null
  part_number: string | null
  spare_description: string | null
  serial_number: string | null
  qty: string | null
  rate: string | null
  send_mode: 'courier' | 'by_hand' | null
  docket_no: string | null
  dispatch_date: string | null
  delivery_date: string | null
  delivery_status: 'in_transit' | 'delivered' | 'returned' | null
  /** A Return Detail entry names this dispatch's RMA No or Incident ID; worked out by the server. */
  returned?: boolean
  /** Days since dispatch while the spare is not returned; worked out by the server. */
  ageing_days: number | null
}

/** Dispatch Management → Return Detail: one faulty spare coming back. Standalone — linked to nothing else. */
export interface SpareReturn {
  id: string
  dc_number: string | null
  pickup_challan: string | null
  collect_status: 'ready' | 'collected' | null
  rma_no: string | null
  incident_id: string | null
  company_name: string | null
  location: string | null
  spare_code: string | null
  spare_name: string | null
  part_number: string | null
  spare_description: string | null
  serial_number: string | null
  qty: string | null
  send_mode: 'courier' | 'by_hand' | null
  docket_no: string | null
  booking_date: string | null
  received_by: string | null
  logistics_remarks: string | null
  handover_date: string | null
  /** Days since the booking date; worked out by the server. */
  return_ageing_days: number | null
  /** Days since the handover date; worked out by the server. */
  trc_ageing_days: number | null
}

/** Dispatch Management → Handover to TRC: one faulty spare sent to the TRC. Standalone — linked to nothing else. */
export interface TrcHandover {
  id: string
  pickup_challan?: string | null
  dc_number: string | null
  rma_no: string | null
  incident_id: string | null
  company_name: string | null
  location: string | null
  spare_code: string | null
  spare_name: string | null
  part_number: string | null
  spare_description: string | null
  serial_number: string | null
  qty: string | null
  reported_fault: string | null
  fault_finding: string | null
  use_spares: string | null
  status: string | null
  final_remarks: string | null
  returned_date: string | null
  /** repaired | replaced | not_repairable */
  repair_status: string | null
  /** ok | damaged */
  condition: string | null
  created_at: string
  /** Days from the handover (the entry's date) to the returned date, or to today; worked out by the server. */
  returned_ageing_days: number | null
}

/** Dispatch Settings → how new D.C numbers look, and the number the next one gets. */
export interface DcFormat {
  prefix: string
  separator: '/' | '-' | ''
  year: 'short' | 'long' | 'none'
  digits: number
  next_number: number
  preview: string
}

/** Dispatch Management → Receive from TRC: one spare coming back from the TRC. Standalone — linked to nothing else. */
export interface TrcReceipt {
  id: string
  fault_finding?: string | null
  use_spares?: string | null
  spare_code: string | null
  /** The Stock entry it was matched to (spare code, else serial), and whether it adds to that stock. */
  stock_id: string | null
  stock_name: string | null
  adds_to_stock: boolean
  rma_no: string | null
  incident_id: string | null
  company_name: string | null
  location: string | null
  spare_name: string | null
  part_number: string | null
  serial_number: string | null
  qty: string | null
  handover_date: string | null
  received_date: string | null
  received_by: string | null
  send_mode: 'courier' | 'by_hand' | null
  docket_no: string | null
  repair_status: 'repaired' | 'replaced' | 'not_repairable' | null
  condition: 'ok' | 'damaged' | null
  repair_done: string | null
  remarks: string | null
  /** Days from the handover date to the received date (or today); worked out by the server. */
  tat_days: number | null
}

export interface Walkin {
  id: string
  name: string
  mobile: string | null
  whatsapp: string | null
  email: string | null
  dob: string | null
  anniversary: string | null
  remark: string | null
  is_active: boolean
  created_at: string
  bills: number
  total_bought: string
  last_bill: string | null
}

export interface Salesman {
  id: string
  code: string
  name: string
  mobile: string | null
  email: string | null
  area_beat: string | null
  commission_pct: string
  monthly_target: string | null
  allow_login: boolean
  is_active: boolean
  /** How many ledgers name this salesman. */
  ledgers: number
}

export interface AccountNode {
  id: string
  name: string
  code: string | null
  parent_id: string | null
  depth: number
  is_system: boolean
  is_archived: boolean
  /** Signed: debit positive, credit negative, rolled up from everything beneath. */
  balance: string
  accounts: number
}

export interface AccountTree {
  groups: AccountNode[]
  ledgers: Array<{ id: string; name: string; code: string; group_id: string | null; balance: string; is_active: boolean; account_group: string }>
  totals: Record<string, { balance: string; accounts: number }>
}

export interface AccountGroup {
  id: string
  name: string
  code?: string | null
  parent_id: string | null
  /** 0 for a top heading (Assets), one more for each level down. */
  depth: number
  is_system: boolean
}

export type VoucherType = 'receipt' | 'payment'

export interface VoucherPosting {
  ledger_id: string; ledger: string; station: string | null; entry: 'dr' | 'cr'
  debit: string; credit: string; narration: string | null
}

export interface Voucher {
  id: string; voucher_type: VoucherType; number: string; voucher_date: string; party: string
  narration: string | null; amount: string; status: 'posted' | 'cancelled'
  debit: string; credit: string; entered_at: string | null; entered_by: string | null
  cancel_reason: string | null; postings: VoucherPosting[]
  /** The bills this voucher settled. */
  allocations?: Array<{ doc_type: 'invoice' | 'sale_bill'; doc_id: string; doc_number: string | null; amount: string }>
}

/** A bill a receipt or payment can still settle. */
export interface VoucherPending {
  doc_type: 'invoice' | 'sale_bill'; id: string; number: string | null; date: string; due_date: string | null; total: string; pending: string
}

export interface VoucherBody {
  allocations?: Array<{ doc_type: 'invoice' | 'sale_bill'; doc_id: string; amount: string }>
  voucher_date: string
  narration: string | null
  lines: Array<{ ledger_id: string; entry: 'dr' | 'cr'; amount: string; narration: string | null }>
}

export interface Ledger {
  id: string
  code: string
  name: string
  account_group: string
  station: string | null
  mail_to: string | null
  address1: string | null
  address2: string | null
  address3: string | null
  country: string | null
  state: string | null
  city: string | null
  pincode: string | null
  category: string | null
  balancing_method: 'bill_by_bill' | 'on_account'
  opening_balance: string
  opening_type: 'dr' | 'cr'
  credit_days: number
  credit_limit: string | null
  mobile: string | null
  whatsapp: string | null
  mobile1: string | null
  ledger_type: 'unregistered' | 'registered' | 'composition' | 'consumer' | 'overseas'
  gstin: string | null
  pan: string | null
  contact_person: string | null
  designation: string | null
  email: string | null
  dob: string | null
  anniversary: string | null
  website: string | null
  bank_holder: string | null
  bank_name: string | null
  bank_account: string | null
  ifsc: string | null
  bank_branch: string | null
  bill_at: 'sale_bill_setting' | 'mrp' | 'retail' | 'wholesale' | 'special'
  salesman: string | null
  area_route: string | null
  notes: string | null
  is_active: boolean
  balance: string
  balance_type: 'dr' | 'cr'
}

export interface Item {
  id: string
  created_at?: string
  code: string
  name: string
  description: string | null
  item_type: 'goods' | 'service'
  category: string | null
  uom: string
  hsn_sac: string | null
  gst_percent: string
  purchase_gst_percent: string
  make: string | null
  model: string | null
  part_number: string | null
  is_serialized: boolean
  warranty_months: number
  weight_kg: string
  volume_m3: string
  standard_cost: string
  sale_price: string
  reorder_level: string
  min_level: string
  max_level: string
  crm_product_id: string | null
  image: string | null
  barcode: string | null
  /** The rack it sits on, by name. */
  rack?: string | null
  tags: string[] | null
  is_favorite: boolean
  can_be_sold: boolean
  can_be_purchased: boolean
  track_inventory: boolean
  is_active: boolean
  available_qty: string
  /** Names of the stores holding stock of this item, comma separated. */
  stores?: string
  below_reorder: boolean
  is_stocked: boolean
}

export interface VendorBank {
  id: string
  account_name: string
  account_number: string
  ifsc: string
  bank_name: string | null
  status: 'pending' | 'verified' | 'rejected' | 'superseded'
  created_by_name: string | null
  verified_by_name: string | null
  note: string | null
}

export interface Vendor {
  id: string
  code: string
  legal_name: string
  vendor_type: string
  category: string | null
  gstin: string | null
  pan: string | null
  contact_name: string | null
  email: string | null
  phone: string | null
  address: string | null
  city: string | null
  state: string | null
  pincode: string | null
  payment_terms_days: number
  advance_allowed: boolean
  is_msme: boolean
  msme_number: string | null
  agreement_expiry: string | null
  agreement_expired: boolean
  status: 'draft' | 'pending' | 'active' | 'suspended' | 'blacklisted'
  status_reason: string | null
  created_by: string | null
  created_by_name: string | null
  approved_by_name: string | null
  performance_score: string | null
  banks: VendorBank[]
}

export interface CustomerSite {
  id: string
  name: string
  address: string | null
  state: string | null
  contact_name: string | null
  contact_phone: string | null
  is_active: boolean
}

export interface CustomerAccount {
  customer_id: string
  customer_code: string
  customer_name: string
  contact_name: string
  mobile: string
  email: string | null
  crm_gstin: string | null
  account: null | {
    id: string
    legal_name: string | null
    gstin: string | null
    pan: string | null
    billing_address: string | null
    billing_state: string | null
    shipping_address: string | null
    credit_limit: string
    credit_days: number
    credit_hold: boolean
    hold_reason: string | null
    sites: CustomerSite[]
  }
  outstanding: string
  overdue: string
  oldest_overdue_days: number
  open_order_value: string
}

export interface DocLine {
  id: string
  item_id: string | null
  item_code?: string | null
  description: string
  hsn_sac?: string | null
  uom?: string
  quantity: string
  rate?: string
  discount_percent?: string
  discount_amount?: string
  discount2_percent?: string
  discount2_amount?: string
  free_qty?: string
  is_charge?: boolean
  cess_percent?: string
  cess_amount?: string
  gst_percent?: string
  taxable_value?: string
  tax_amount?: string
  amount?: string
  is_serialized?: boolean
  is_stocked?: boolean
  /** On a credit note: the invoice line it returns. */
  source_line_id?: string | null
}

export interface Requisition {
  id: string
  number: string
  title: string
  purpose: string | null
  requested_by: string
  requested_by_name: string | null
  required_by: string | null
  warehouse_id: string | null
  project_id: string | null
  sales_order_id: string | null
  status: string
  estimated_total: string
  submitted_at: string | null
  reviewed_by_name: string | null
  review_note: string | null
  cancel_reason: string | null
  created_at: string
  chain: ChainStep[]
  lines: (DocLine & { estimated_rate: string; ordered_qty: string; remaining_qty: string })[]
}

export interface VendorQuote {
  id: string
  vendor_id: string
  vendor_name: string | null
  round: number
  quote_ref: string | null
  quote_date: string | null
  valid_until: string | null
  delivery_days: number | null
  payment_terms: string | null
  warranty: string | null
  notes: string | null
  freight: string
  taxable_total: string
  tax_total: string
  landed_total: string
  is_selected: boolean
  created_at: string
  lines: { rfq_line_id: string; rate: string; discount_percent: string; gst_percent: string; make: string | null }[]
}

export interface RfqLine extends DocLine {
  requisition_line_id: string | null
  specification: string | null
  target_rate: string | null
}

export interface RfqVendor {
  vendor_id: string
  legal_name: string
  code: string
  email: string | null
  phone: string | null
  gstin: string | null
  address: string | null
  contact_name: string | null
  quoted: boolean
  rounds: number
}

export interface Rfq {
  id: string
  number: string
  title: string
  requisition_id: string | null
  requisition_number: string | null
  rfq_date: string | null
  due_date: string | null
  required_by: string | null
  warehouse_id: string | null
  warehouse_name: string | null
  payment_terms: string | null
  delivery_terms: string | null
  quote_validity_days: number | null
  contact_person: string | null
  notes: string | null
  terms: string | null
  status: 'draft' | 'issued' | 'awarded' | 'cancelled'
  award_reason: string | null
  issued_at: string | null
  created_at: string
  created_by: string | null
  created_by_name: string | null
  quotes_received: number
  lowest_landed: string | null
  awarded_vendor: string | null
  awarded_total: string | null
  purchase_order_id: string | null
  purchase_order_number: string | null
  lines: RfqLine[]
  vendors: RfqVendor[]
  quotes: VendorQuote[]
}

export interface Comparison {
  rfq: Rfq
  quotes: (VendorQuote & { rank: number; is_lowest: boolean; vendor_score: string | null })[]
  lines: (RfqLine & {
    rates: Record<string, { rate: string; discount_percent: string; net_rate: string; gst_percent: string; make: string | null; amount: string }>
    lowest_rate: string | null
  })[]
}

export interface PurchaseOrder {
  id: string
  /** Fully received through a purchase bill — shown as Converted. */
  billed?: boolean
  number: string
  revision: number
  ledger_id?: string | null
  vendor_id: string
  vendor_name: string | null
  vendor_code: string | null
  requisition_id: string | null
  rfq_id: string | null
  sales_order_id: string | null
  project_id: string | null
  warehouse_id: string | null
  warehouse_name: string | null
  order_date: string
  expected_date: string | null
  committed_date: string | null
  company?: string | null
  vendor_quote_ref?: string | null
  vendor_quote_date?: string | null
  contact_person?: string | null
  billing_address?: string | null
  vendor_gstin?: string | null
  vendor_state?: string | null
  vendor_address?: string | null
  vendor_contact?: string | null
  vendor_phone?: string | null
  vendor_email?: string | null
  warehouse_address?: string | null
  attachments?: { id: string; name: string; type: string; size: number; at: string; by_name: string }[]
  payment_terms: string | null
  delivery_terms: string | null
  ld_percent_per_week: string
  ld_cap_percent: string
  ld_amount: string
  ld_waived: boolean
  ld_waiver_reason: string | null
  sub_total: string
  tax_total: string
  other_charges?: string
  cgst?: string
  sgst?: string
  igst?: string
  freight: string
  grand_total: string
  terms: string | null
  notes: string | null
  status: string
  created_by: string
  created_by_name: string | null
  reviewed_by_name: string | null
  review_note: string | null
  closed_reason: string | null
  is_overdue: boolean
  /** Who a submitted order is waiting on — the chain's reviewer, or the
   *  people holding the approve-purchases capability. */
  is_interstate: boolean
  waiting_on?: string[]
  created_at?: string
  submitted_at?: string | null
  reviewed_at?: string | null
  chain: ChainStep[]
  lines: (DocLine & { received_qty: string; pending_qty: string; hsn_sac: string | null; expected_date?: string | null })[]
  receipts: { id: string; number: string; received_on: string; status: string; days_late: number; ld_amount: string }[]
}

export interface GoodsReceipt {
  id: string
  number: string
  purchase_order_id: string
  po_number: string | null
  vendor_name: string | null
  warehouse_name: string | null
  received_on: string
  challan_ref: string | null
  invoice_ref: string | null
  status: 'posted' | 'reversed'
  days_late: number
  ld_amount: string
  received_by_name: string | null
  reverse_reason: string | null
  lines: {
    id: string
    description: string
    received_qty: string
    accepted_qty: string
    rejected_qty: string
    condition: string
    unit_cost: string
    serials: string[] | null
  }[]
}

export interface StockBalance {
  id: string
  item_id: string
  item_code: string
  item_name: string
  uom: string
  is_serialized: boolean
  warehouse_id: string
  warehouse_name: string
  condition: string
  quantity: string
  reserved_qty: string
  available_qty: string
  avg_cost: string
  value: string
  reorder_level: string
}

export interface Movement {
  id: string
  item_code: string
  item_name: string
  uom: string
  warehouse_name: string
  condition: string
  kind: string
  quantity: string
  unit_cost: string
  value: string
  balance_after: string
  ref_type: string
  ref_number: string | null
  serials: string[] | null
  reason: string | null
  created_at: string
  created_by_name: string | null
}

export interface SerialRow {
  id: string
  serial_no: string
  item_code: string
  item_name: string
  status: string
  condition: string
  warehouse_name: string | null
  warranty_until: string | null
  customer_id: string | null
  history: { id: string; kind: string; ref_number: string | null; warehouse_name: string | null; condition: string | null; created_at: string }[]
}

export interface StockDoc {
  id: string
  number: string
  kind: 'issue' | 'return' | 'transfer' | 'adjustment' | 'opening'
  from_warehouse_id: string | null
  from_warehouse_name: string | null
  to_warehouse_id: string | null
  to_warehouse_name: string | null
  doc_date: string
  reason: string | null
  notes: string | null
  status: string
  value: string
  created_by: string
  created_by_name: string | null
  reviewed_by_name: string | null
  review_note: string | null
  recipient_id: string | null
  recipient_name: string | null
  project_id: string | null
  project_name: string | null
  chain: ChainStep[]
  lines: { id: string; item_id: string; item_code: string | null; item_name: string | null; uom: string | null; quantity: string; condition: string; unit_cost: string; serials: string[] | null; is_serialized: boolean }[]
}

export interface Milestone {
  id: string
  name: string
  kind: string
  taxable_amount: string
  gst_percent: string
  due_date: string | null
  status: 'pending' | 'ready' | 'invoiced'
  evidence: string | null
  invoice_id: string | null
}

export interface SalesOrderQuery {
  status?: string
  approval?: string
  delivery?: string
  q?: string
  date_from?: string
  date_to?: string
  sort?: string
  direction?: 'asc' | 'desc'
}

/** One page of the list, with the whole book counted by status beside it. */
export interface SalesOrderPage {
  rows: SalesOrder[]
  total: number
  page: number
  page_size: number
  pages: number
  summary: Record<string, { count: number; value: string }>
}

/** One order as its own page reads it: the list row plus what it links to. */
export interface SalesOrderDetail extends SalesOrder {
  created_at: string
  reviewed_at: string | null
  customer: {
    id: string; code: string | null; name: string; company: string | null; mobile: string | null; email: string | null
    gstin: string | null; pan: string | null; billing_state: string | null; credit_days: number | null
    credit_limit: string | null; credit_hold: boolean; outstanding: string; overdue: string
  }
  quotation: null | { id: string; number: string; status: string; quote_date: string | null; grand_total: string }
  dispatch_details: {
    id: string; number: string; status: string; dispatch_date: string; warehouse: string | null
    transporter: string | null; vehicle_no: string | null; tracking_ref: string | null; eway_bill_no: string | null
    value: string; ship_to: string | null; delivered_on: string | null; pod_received_by: string | null; pod_note: string | null
    cancel_reason: string | null; created_by_name: string | null; created_at: string
    lines: {
      id: string; order_line_id: string; description: string; quantity: string
      invoiced_qty: string; returned_qty: string; replaced_qty: string; free_qty: string; serials: string[]
    }[]
  }[]
  returns: {
    id: string; number: string; dispatch_id: string; return_date: string; warehouse: string; condition: string
    reason: string; value: string; replace: boolean; created_by_name: string | null
    lines: { description: string; quantity: string; serials: string[] }[]
  }[]
  invoice_details: {
    id: string; number: string | null; kind: string; status: string; invoice_date: string; due_date: string | null
    grand_total: string; amount_received: string; amount_credited: string; outstanding: string; created_by_name: string | null
  }[]
  receipts: {
    id: string; number: string; invoice_id: string; received_on: string; amount: string; mode: string
    reference: string | null; status: string; created_by_name: string | null
  }[]
  payment_summary: { order_value: string; invoiced: string; credited: string; received: string; outstanding: string; to_bill: string }
  activity: { id: string; action: string; at: string; by: string | null; target: string | null; detail: Record<string, unknown> }[]
}

export interface SalesOrder {
  id: string
  number: string
  customer_id: string
  customer_name: string
  quotation_id: string | null
  quotation_number: string | null
  site_id: string | null
  site_name: string | null
  customer_po_number: string | null
  customer_po_date: string | null
  customer_po_value: string | null
  order_date: string
  required_by: string | null
  billing_address: string | null
  shipping_address: string | null
  place_of_supply: string | null
  payment_terms: string | null
  is_interstate: boolean
  sub_total: string
  tax_total: string
  grand_total: string
  quoted_total: string | null
  has_deviation: boolean
  deviation_note: string | null
  hold_reason: string | null
  notes: string | null
  status: string
  created_by: string
  created_by_name: string | null
  reviewed_by_name: string | null
  review_note: string | null
  closed_reason: string | null
  invoiced_total: string
  pending_amount: string
  approval_status: 'not_submitted' | 'pending' | 'approved' | 'rejected' | 'cancelled'
  approval_level: number | null
  submitted_at: string | null
  delivery_status: 'not_applicable' | 'pending' | 'partial' | 'in_transit' | 'delivered' | 'converted'
  customer_email: string | null
  customer_mobile: string | null
  customer_gstin: string | null
  salesperson_id?: string | null
  salesperson_name?: string | null
  order_type?: string
  priority?: string
  reference?: string | null
  delivery_terms?: string | null
  delivery_mode?: string | null
  transporter_name?: string | null
  freight_terms?: string | null
  delivery_instructions?: string | null
  terms?: string | null
  internal_notes?: string | null
  freight?: string
  other_charges?: string
  charges_gst_percent?: string | null
  cgst?: string
  sgst?: string
  igst?: string
  attachments?: { id: string; name: string; type: string; size: number; at: string; by_name: string }[]
  chain: ChainStep[]
  lines: (DocLine & {
    fulfilment: 'stock' | 'procure' | 'service'
    reserved_qty: string
    reserved_warehouse_id: string | null
    dispatched_qty: string
    invoiced_qty: string
    pending_qty: string
    available_qty: string | null
  })[]
  milestones: Milestone[]
  dispatches: { id: string; number: string; dispatch_date: string; status: string; value: string; uninvoiced: boolean; unbilled_value: string }[]
  invoices: { id: string; number: string | null; kind: string; status: string; grand_total: string; invoice_date: string }[]
}

export interface Dispatch {
  id: string
  number: string
  sales_order_id: string
  order_number: string | null
  customer_name: string | null
  customer_id: string | null
  warehouse_name: string | null
  dispatch_date: string
  transporter: string | null
  tracking_ref: string | null
  vehicle_no: string | null
  eway_bill_no: string | null
  ship_to: string | null
  status: 'dispatched' | 'delivered' | 'cancelled'
  delivered_on: string | null
  pod_received_by: string | null
  value: string
  uninvoiced: boolean
  lines: { id: string; description: string; quantity: string; invoiced_qty: string; serials: string[] | null }[]
}

/** A payment against an invoice. Never deleted: a mistaken one is reversed,
 *  and keeps who reversed it, when and why. */
export interface InvoiceReceipt {
  id: string
  number: string
  received_on: string
  amount: string
  tds_amount: string
  mode: string
  reference: string | null
  notes?: string | null
  status: 'posted' | 'reversed' | string
  created_at?: string
  created_by_name?: string | null
  reverse_reason?: string | null
  reversed_at?: string | null
  reversed_by_name?: string | null
  /** The company account it went into, as it was named then. */
  deposit_account_id?: string | null
  deposit_account?: string | null
  has_proof?: boolean
  proof_name?: string | null
  /** Later corrections of the details, oldest first. */
  corrections?: { at: string; by_name: string; reason: string; changes: Record<string, [unknown, unknown]> }[]
}

export interface Invoice {
  id: string
  number: string | null
  /** The store the stock came out of. */
  warehouse_id?: string | null
  kind: 'product' | 'service' | 'milestone' | 'proforma' | 'credit_note'
  customer_id: string
  customer_name: string
  gstin: string | null
  billing_address: string | null
  shipping_address: string | null
  salesperson_id: string | null
  salesperson_name: string | null
  recipient_bank: BankAccount | null
  payment_reference: string | null
  payment_ref_standard: boolean
  delivery_date: string | null
  bill_discount_percent: string
  round_off: string
  bill_discount_amount: string
  cess_total: string
  additional_discount: string
  discount_reason: string | null
  customer_po_number: string | null
  reverse_charge: boolean
  dispatch_doc_number: string | null
  transporter_name: string | null
  vehicle_number: string | null
  eway_bill_number: string | null
  lr_number: string | null
  place_of_supply: string | null
  sales_order_id: string | null
  order_number: string | null
  original_invoice_id: string | null
  original_number: string | null
  invoice_date: string
  due_date: string | null
  is_interstate: boolean
  sub_total: string
  cgst: string
  sgst: string
  igst: string
  tax_total: string
  grand_total: string
  amount_received: string
  amount_credited: string
  outstanding: string
  days_overdue: number
  reason: string | null
  notes: string | null
  terms: string | null
  status: 'draft' | 'submitted' | 'posted' | 'rejected' | 'cancelled'
  created_by: string
  created_by_name: string | null
  posted_by_name: string | null
  reviewed_by_name: string | null
  review_note: string | null
  cancel_reason: string | null
  chain: ChainStep[]
  lines: DocLine[]
  receipts: InvoiceReceipt[]
  credit_notes: {
    id: string; number: string | null; status: string; grand_total: string
    invoice_date?: string | null; reason?: string | null; created_by_name?: string | null; posted_at?: string | null
  }[]
  /** Per invoice line: what live credit notes have already returned. */
  returned?: Record<string, { quantity: string; taxable_value: string }>
}

export interface Ageing {
  buckets: string[]
  rows: (Record<string, string | number> & { customer_id: string; customer_name: string; total: string; invoices: number })[]
  totals: Record<string, string>
  total: string
}

export interface PendingApproval {
  kind: 'purchase_requisition' | 'purchase_order' | 'stock_adjustment' | 'sales_order' | 'credit_note'
  id: string
  number: string | null
  title: string
  amount: string
  subject_name: string | null
  submitted_at: string | null
  level: string | null
}

/** A document on the ERP Approvals screen: pending or already decided. */
export interface ApprovalRow extends PendingApproval {
  state: 'pending' | 'approved' | 'rejected'
  doc_status: string
  can_decide: boolean
  own: boolean
  reviewed_by_name: string | null
  reviewed_at: string | null
  review_note: string | null
}

export interface Dashboard {
  capabilities: Access
  procurement: Record<string, number | string>
  inventory: Record<string, number | string> & {
    low_stock_items: { id: string; code: string; name: string; available: string; reorder_level: string }[]
  }
  sales: Record<string, number | string>
  billing: Record<string, number | string>
  analytics: DashboardAnalytics
}

export interface DashboardAnalytics {
  trend: { month: string; label: string; sales: string; purchases: string; collections: string }[]
  kpis: {
    sales_month: string
    sales_last_month: string
    purchases_month: string
    purchases_last_month: string
    collections_month: string
    collections_last_month: string
    sales_fy: string
    dso_days: number | null
  }
  ageing: { bucket: string; amount: string }[]
  top_customers: { name: string; total: string; invoices: number }[]
  top_items: { name: string; quantity: string; total: string }[]
  order_status: Record<string, number>
  recent: {
    kind: 'invoice' | 'credit_note' | 'sales_order' | 'purchase_order'
    id: string
    number: string | null
    party: string | null
    date: string
    amount: string
    status: string
  }[]
}

export interface ErpSettingsRow {
  grn_over_receipt_pct: string
  allow_negative_stock: boolean
  invoice_maker_checker: boolean
  default_credit_days: number
  block_orders_overdue_days: number
  po_terms: string | null
  invoice_terms: string | null
  bank_accounts: BankAccount[] | null
}

/** One of the company's own bank accounts, kept on ERP settings. */
export interface BankAccount {
  id?: string
  label: string | null
  bank_name: string
  account_name: string | null
  account_number: string
  ifsc: string | null
  branch: string | null
  upi_id: string | null
  is_default: boolean
}

/* ------------------------------------------------------------------ calls --- */

const B = '/erp'

function qs(params: Record<string, string | number | boolean | null | undefined>): string {
  const entries = Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '')
  if (!entries.length) return ''
  return '?' + new URLSearchParams(entries.map(([k, v]) => [k, String(v)])).toString()
}

type Body = Record<string, unknown>

export const erp = {
  access: () => api.get<Access>(`${B}/access`),
  dashboard: () => api.get<Dashboard>(`${B}/dashboard`),
  overview: () => api.get<Overview>(`${B}/overview`),
  approvalRegister: () => api.get<ApprovalRow[]>(`${B}/approvals/register`),
  approvals: () => api.get<PendingApproval[]>(`${B}/approvals`),
  settings: () => api.get<ErpSettingsRow>(`${B}/settings`),
  saveSettings: (body: ErpSettingsRow) => api.put<ErpSettingsRow>(`${B}/settings`, body),

  warehouses: (activeOnly = false) => api.get<Warehouse[]>(`${B}/warehouses${qs({ active_only: activeOnly || undefined })}`),
  saveWarehouse: (body: Body, id?: string) =>
    id ? api.put<Warehouse>(`${B}/warehouses/${id}`, body) : api.post<Warehouse>(`${B}/warehouses`, body),
  deleteWarehouse: (id: string) => api.del(`${B}/warehouses/${id}`),
  deleteItem: (id: string) => api.del(`${B}/items/${id}`),
  saveOpenings: (rows: Array<{ id: string; opening_balance: string; opening_type: 'dr' | 'cr' }>) =>
    api.put<{ updated: number }>(`${B}/ledger-openings`, { rows }),
  assignRack: (rack: string | null, item_ids: string[]) => api.post<{ updated: number; rack: string | null }>(`${B}/items/rack`, { rack, item_ids }),
  stockOpenings: (p: { warehouse_id: string; q?: string; company?: string; category?: string; with_stock?: boolean }) =>
    api.get<StockOpeningRow[]>(`${B}/stock-openings${qs(p)}`),
  openingLots: (itemId: string, warehouse_id: string) => api.get<OpeningLot[]>(`${B}/stock-openings/${itemId}${qs({ warehouse_id })}`),
  saveOpeningLots: (itemId: string, warehouse_id: string, lots: OpeningLotIn[]) =>
    api.put<{ item_id: string; quantity: string; lots: OpeningLot[] }>(`${B}/stock-openings/${itemId}`, { warehouse_id, lots }),
  saleBills: (p: { q?: string; doc_type?: string } = {}) => api.get<SaleBill[]>(`${B}/sale-bills${qs(p)}`),
  saleBill: (id: string) => api.get<SaleBill>(`${B}/sale-bills/${id}`),
  createSaleBill: (body: Body) => api.post<SaleBill>(`${B}/sale-bills`, body),
  updateQuotation: (id: string, body: Body) => api.put<SaleBill>(`${B}/sale-bills/${id}`, body),
  setQuotationStatus: (id: string, status: string) => api.patch<SaleBill>(`${B}/sale-bills/${id}/status`, { status }),
  stations: () => api.get<Station[]>(`${B}/stations`),
  saveStation: (body: Body, id?: string) =>
    id ? api.put<Station>(`${B}/stations/${id}`, body) : api.post<Station>(`${B}/stations`, body),
  deleteStation: (id: string) => api.del(`${B}/stations/${id}`),
  billSeries: () => api.get<BillSeriesData>(`${B}/bill-series`),
  saveBillSeries: (body: Body, id?: string) =>
    id ? api.put<BillSeries>(`${B}/bill-series/${id}`, body) : api.post<BillSeries>(`${B}/bill-series`, body),
  deleteBillSeries: (id: string) => api.del(`${B}/bill-series/${id}`),
  lookups: (kind: string, p: { q?: string; active?: boolean } = {}) => api.get<Lookup[]>(`${B}/lookups/${kind}${qs(p)}`),
  saveLookup: (kind: string, body: Body, id?: string) =>
    id ? api.put<Lookup>(`${B}/lookups/${kind}/${id}`, body) : api.post<Lookup>(`${B}/lookups/${kind}`, body),
  deleteLookup: (kind: string, id: string) => api.del(`${B}/lookups/${kind}/${id}`),
  walkins: (p: { q?: string; active?: boolean } = {}) => api.get<Walkin[]>(`${B}/walkin-customers${qs(p)}`),
  saveWalkin: (body: Body, id?: string) =>
    id ? api.put<Walkin>(`${B}/walkin-customers/${id}`, body) : api.post<Walkin>(`${B}/walkin-customers`, body),
  deleteWalkin: (id: string) => api.del(`${B}/walkin-customers/${id}`),
  spareDispatches: (kind?: 'stock' | 'dispatch') => api.get<SpareDispatch[]>(`${B}/spare-dispatches${kind ? `?kind=${kind}` : ''}`),
  saveSpareDispatch: (body: Body, id?: string) =>
    id ? api.put<SpareDispatch>(`${B}/spare-dispatches/${id}`, body) : api.post<SpareDispatch>(`${B}/spare-dispatches`, body),
  saveDispatchLines: (body: Body) => api.post<SpareDispatch[]>(`${B}/spare-dispatches/dispatch-lines`, body),
  /** Edit dispatch: every line of one D.C Number — lines with an id are updated, new ones added, left-out ones deleted. */
  saveDispatchGroup: (body: Body) => api.put<SpareDispatch[]>(`${B}/spare-dispatches/dc-group`, body),
  saveStockLines: (body: Body) => api.post<SpareDispatch[]>(`${B}/spare-dispatches/stock-lines`, body),
  nextSpareDc: (on?: string) => api.get<{ number: string }>(`${B}/spare-dispatches/next-dc${on ? `?on=${on}` : ''}`),
  dcFormat: () => api.get<DcFormat>(`${B}/dispatch-settings/dc-format`),
  saveDcFormat: (body: Body) => api.put<DcFormat>(`${B}/dispatch-settings/dc-format`, body),
  nextPickupChallan: (on?: string) => api.get<{ number: string }>(`${B}/spare-returns/next-pc${on ? `?on=${on}` : ''}`),
  pcFormat: () => api.get<DcFormat>(`${B}/dispatch-settings/pc-format`),
  savePcFormat: (body: Body) => api.put<DcFormat>(`${B}/dispatch-settings/pc-format`, body),
  deleteSpareDispatch: (id: string) => api.del(`${B}/spare-dispatches/${id}`),
  spareReturns: () => api.get<SpareReturn[]>(`${B}/spare-returns`),
  saveSpareReturn: (body: Body, id?: string) =>
    id ? api.put<SpareReturn>(`${B}/spare-returns/${id}`, body) : api.post<SpareReturn>(`${B}/spare-returns`, body),
  deleteSpareReturn: (id: string) => api.del(`${B}/spare-returns/${id}`),
  trcHandovers: () => api.get<TrcHandover[]>(`${B}/trc-handovers`),
  saveTrcHandover: (body: Body, id?: string) =>
    id ? api.put<TrcHandover>(`${B}/trc-handovers/${id}`, body) : api.post<TrcHandover>(`${B}/trc-handovers`, body),
  deleteTrcHandover: (id: string) => api.del(`${B}/trc-handovers/${id}`),
  trcReceipts: () => api.get<TrcReceipt[]>(`${B}/trc-receipts`),
  saveTrcReceipt: (body: Body, id?: string) =>
    id ? api.put<TrcReceipt>(`${B}/trc-receipts/${id}`, body) : api.post<TrcReceipt>(`${B}/trc-receipts`, body),
  deleteTrcReceipt: (id: string) => api.del(`${B}/trc-receipts/${id}`),
  salesmen: (p: { q?: string; active?: boolean } = {}) => api.get<Salesman[]>(`${B}/salesmen${qs(p)}`),
  saveSalesman: (body: Body, id?: string) =>
    id ? api.put<Salesman>(`${B}/salesmen/${id}`, body) : api.post<Salesman>(`${B}/salesmen`, body),
  deleteSalesman: (id: string) => api.del(`${B}/salesmen/${id}`),
  accountTree: (archived = false) => api.get<AccountTree>(`${B}/accounts${archived ? '?archived=true' : ''}`),
  updateAccountGroup: (id: string, body: Body) => api.patch<{ id: string; name: string; code: string | null }>(`${B}/account-groups/${id}`, body),
  archiveAccountGroup: (id: string, archived: boolean) => api.post(`${B}/account-groups/${id}/archive`, { archived }),
  deleteAccountGroup: (id: string) => api.del(`${B}/account-groups/${id}`),
  archiveLedger: (id: string, archived: boolean) => api.post<Ledger>(`${B}/ledgers/${id}/archive`, { archived }),
  ledger: (id: string) => api.get<Ledger>(`${B}/ledgers/${id}`),
  accountGroups: () => api.get<AccountGroup[]>(`${B}/account-groups`),
  addAccountGroup: (body: Body) => api.post<AccountGroup>(`${B}/account-groups`, body),
  vouchers: (type: VoucherType, p: { start?: string; end?: string } = {}) => api.get<Voucher[]>(`${B}/vouchers/${type}${qs(p)}`),
  voucherPending: (type: VoucherType, ledgerId: string, voucherId?: string) => api.get<VoucherPending[]>(`${B}/vouchers/${type}/pending${qs({ ledger_id: ledgerId, voucher_id: voucherId })}`),
  voucherNumber: (type: VoucherType, on: string) => api.get<{ number: string }>(`${B}/vouchers/${type}/next-number${qs({ on })}`),
  createVoucher: (type: VoucherType, body: VoucherBody) => api.post<Voucher>(`${B}/vouchers/${type}`, body),
  voucher: (id: string) => api.get<Voucher>(`${B}/vouchers/item/${id}`),
  updateVoucher: (id: string, body: VoucherBody) => api.put<Voucher>(`${B}/vouchers/item/${id}`, body),
  cancelVoucher: (id: string, reason: string) => api.post<Voucher>(`${B}/vouchers/item/${id}/cancel`, { reason }),
  ledgerBalance: (id: string) => api.get<{ ledger_id: string; name: string; balance: string; side: 'dr' | 'cr' }>(`${B}/vouchers/ledger-balance/${id}`),
  ledgers: (p: { q?: string } = {}) => api.get<Ledger[]>(`${B}/ledgers${qs(p)}`),
  saveLedger: (body: Body, id?: string) =>
    id ? api.put<Ledger>(`${B}/ledgers/${id}`, body) : api.post<Ledger>(`${B}/ledgers`, body),
  deleteLedger: (id: string) => api.del(`${B}/ledgers/${id}`),
  deleteVendor: (id: string) => api.del(`${B}/vendors/${id}`),

  items: (p: { q?: string; active_only?: boolean; item_type?: string } = {}) => api.get<Item[]>(`${B}/items${qs(p)}`),
  saveItem: (body: Body, id?: string) =>
    id ? api.put<Item>(`${B}/items/${id}`, body) : api.post<Item>(`${B}/items`, body),

  vendors: (p: { q?: string; status?: string } = {}) => api.get<Vendor[]>(`${B}/vendors${qs(p)}`),
  saveVendor: (body: Body, id?: string) =>
    id ? api.put<Vendor>(`${B}/vendors/${id}`, body) : api.post<Vendor>(`${B}/vendors`, body),
  submitVendor: (id: string) => api.post<Vendor>(`${B}/vendors/${id}/submit`),
  decideVendor: (id: string, approve: boolean, note?: string) =>
    api.post<Vendor>(`${B}/vendors/${id}/decide`, { approve, note }),
  vendorStatus: (id: string, status: string, reason: string) =>
    api.post<Vendor>(`${B}/vendors/${id}/status`, { status, reason }),
  addBank: (id: string, body: Body) => api.post<Vendor>(`${B}/vendors/${id}/banks`, body),
  verifyBank: (id: string, bankId: string, approve: boolean, note?: string) =>
    api.post<Vendor>(`${B}/vendors/${id}/banks/${bankId}/verify`, { approve, note }),

  customers: (q?: string) => api.get<CustomerAccount[]>(`${B}/customers${qs({ q })}`),
  customer: (id: string) => api.get<CustomerAccount>(`${B}/customers/${id}`),
  customerFromLedger: (ledger_id: string) => api.post<CustomerAccount>(`${B}/customers/from-ledger`, { ledger_id }),
  saveCustomer: (id: string, body: Body) => api.put<CustomerAccount>(`${B}/customers/${id}`, body),
  customerHold: (id: string, hold: boolean, reason: string) =>
    api.post<CustomerAccount>(`${B}/customers/${id}/hold`, { hold, reason }),
  addSite: (id: string, body: Body) => api.post<CustomerAccount>(`${B}/customers/${id}/sites`, body),

  requisitions: (p: { status?: string; mine?: boolean } = {}) => api.get<Requisition[]>(`${B}/requisitions${qs(p)}`),
  requisition: (id: string) => api.get<Requisition>(`${B}/requisitions/${id}`),
  saveRequisition: (body: Body, id?: string) =>
    id ? api.put<Requisition>(`${B}/requisitions/${id}`, body) : api.post<Requisition>(`${B}/requisitions`, body),
  requisitionAction: (id: string, action: 'submit' | 'revise') => api.post<Requisition>(`${B}/requisitions/${id}/${action}`),
  decideRequisition: (id: string, approve: boolean, note?: string) =>
    api.post<Requisition>(`${B}/requisitions/${id}/decide`, { approve, note }),
  cancelRequisition: (id: string, reason: string) => api.post<Requisition>(`${B}/requisitions/${id}/cancel`, { reason }),
  requisitionToPo: (id: string, vendorId: string) =>
    api.post<PurchaseOrder>(`${B}/requisitions/${id}/purchase-order${qs({ vendor_id: vendorId })}`),

  rfqs: () => api.get<Rfq[]>(`${B}/rfqs`),
  rfq: (id: string) => api.get<Rfq>(`${B}/rfqs/${id}`),
  createRfq: (body: Body) => api.post<Rfq>(`${B}/rfqs`, body),
  updateRfq: (id: string, body: Body) => api.put<Rfq>(`${B}/rfqs/${id}`, body),
  inviteRfqVendors: (id: string, vendorIds: string[]) => api.post<Rfq>(`${B}/rfqs/${id}/vendors`, { vendor_ids: vendorIds }),
  issueRfq: (id: string) => api.post<Rfq>(`${B}/rfqs/${id}/issue`),
  addQuote: (id: string, body: Body) => api.post<Rfq>(`${B}/rfqs/${id}/quotes`, body),
  comparison: (id: string) => api.get<Comparison>(`${B}/rfqs/${id}/comparison`),
  award: (id: string, quoteId: string, reason?: string) => api.post<Rfq>(`${B}/rfqs/${id}/award`, { quote_id: quoteId, reason }),
  cancelRfq: (id: string, reason: string) => api.post<Rfq>(`${B}/rfqs/${id}/cancel`, { reason }),
  rfqToPo: (id: string) => api.post<PurchaseOrder>(`${B}/rfqs/${id}/purchase-order`),

  purchaseOrders: (p: { status?: string; q?: string; ledger_id?: string } = {}) => api.get<PurchaseOrder[]>(`${B}/purchase-orders${qs(p)}`),
  purchaseOrder: (id: string) => api.get<PurchaseOrder>(`${B}/purchase-orders/${id}`),
  sendPurchaseOrder: (id: string, body: { to: string; subject: string; message: string; pdf: string }) =>
    api.post<PurchaseOrder>(`${B}/purchase-orders/${id}/send`, body),
  addPoAttachment: (id: string, body: { name: string; data: string }) => api.post<PurchaseOrder>(`${B}/purchase-orders/${id}/attachments`, body),
  poAttachment: (id: string, attId: string) => api.get<{ name: string; data: string }>(`${B}/purchase-orders/${id}/attachments/${attId}`),
  removePoAttachment: (id: string, attId: string) => api.del<PurchaseOrder>(`${B}/purchase-orders/${id}/attachments/${attId}`),
  nextSaleBillNumber: (docType: string, on: string) => api.get<{ number: string | null }>(`${B}/sale-bills/next-number${qs({ doc_type: docType, on })}`),
  nextPoNumber: (on: string) => api.get<{ number: string; company_state?: string | null }>(`${B}/purchase-orders/next-number${qs({ on })}`),
  savePurchaseOrder: (body: Body, id?: string) =>
    id ? api.put<PurchaseOrder>(`${B}/purchase-orders/${id}`, body) : api.post<PurchaseOrder>(`${B}/purchase-orders`, body),
  submitPurchaseOrder: (id: string) => api.post<PurchaseOrder>(`${B}/purchase-orders/${id}/submit`),
  decidePurchaseOrder: (id: string, approve: boolean, note?: string) =>
    api.post<PurchaseOrder>(`${B}/purchase-orders/${id}/decide`, { approve, note }),
  acknowledgePurchaseOrder: (id: string, committed_date?: string) =>
    api.post<PurchaseOrder>(`${B}/purchase-orders/${id}/acknowledge`, { committed_date }),
  deletePurchaseOrder: (id: string) => api.del<void>(`${B}/purchase-orders/${id}`),
  purchaseOrderReason: (id: string, action: 'amend' | 'cancel' | 'short-close' | 'waive-ld', reason: string) =>
    api.post<PurchaseOrder>(`${B}/purchase-orders/${id}/${action}`, { reason }),

  goodsReceipts: (poId?: string) => api.get<GoodsReceipt[]>(`${B}/goods-receipts${qs({ po_id: poId })}`),
  postGoodsReceipt: (body: Body) => api.post<GoodsReceipt>(`${B}/goods-receipts`, body),
  reverseGoodsReceipt: (id: string, reason: string) => api.post<GoodsReceipt>(`${B}/goods-receipts/${id}/reverse`, { reason }),

  stock: (p: { item_id?: string; warehouse_id?: string; condition?: string } = {}) =>
    api.get<StockBalance[]>(`${B}/stock${qs(p)}`),
  movements: (p: { item_id?: string; warehouse_id?: string } = {}) => api.get<Movement[]>(`${B}/stock/movements${qs(p)}`),
  serials: (q: string) => api.get<SerialRow[]>(`${B}/stock/serials${qs({ q })}`),
  availableSerials: (itemId: string, warehouseId: string, condition?: string) =>
    api.get<string[]>(`${B}/stock/serials/available${qs({ item_id: itemId, warehouse_id: warehouseId, condition })}`),
  stockDocParties: () => api.get<{
    people: { id: string; name: string }[]
    projects: { id: string; name: string; code: string | null; client: string | null }[]
  }>(`${B}/stock-docs/parties`),
  stockDocs: (p: { kind?: string; status?: string } = {}) => api.get<StockDoc[]>(`${B}/stock-docs${qs(p)}`),
  saveStockDoc: (body: Body, id?: string) =>
    id ? api.put<StockDoc>(`${B}/stock-docs/${id}`, body) : api.post<StockDoc>(`${B}/stock-docs`, body),
  stockDocAction: (id: string, action: 'post' | 'receive' | 'submit') => api.post<StockDoc>(`${B}/stock-docs/${id}/${action}`),
  decideStockDoc: (id: string, approve: boolean, note?: string) =>
    api.post<StockDoc>(`${B}/stock-docs/${id}/decide`, { approve, note }),
  cancelStockDoc: (id: string, reason: string) => api.post<StockDoc>(`${B}/stock-docs/${id}/cancel`, { reason }),

  deleteSalesOrder: (id: string) => api.del<void>(`${B}/sales-orders/${id}`),
  sendSalesOrder: (id: string, body: { to: string; subject: string; message: string; pdf: string }) =>
    api.post<SalesOrder>(`${B}/sales-orders/${id}/send`, body),
  salesOrdersPage: (p: SalesOrderQuery & { page?: number; page_size?: number }) =>
    api.get<SalesOrderPage>(`${B}/sales-orders/page${qs({ ...p })}`),
  salesOrders: (p: { status?: string; q?: string; customer_id?: string; date_from?: string; date_to?: string } = {}) =>
    api.get<SalesOrder[]>(`${B}/sales-orders${qs(p)}`),
  salesOrder: (id: string) => api.get<SalesOrderDetail>(`${B}/sales-orders/${id}`),
  saveSalesOrder: (body: Body, id?: string) =>
    id ? api.put<SalesOrder>(`${B}/sales-orders/${id}`, body) : api.post<SalesOrder>(`${B}/sales-orders`, body),
  nextSoNumber: (on: string) => api.get<{ number: string; company_state?: string | null }>(`${B}/sales-orders/next-number${qs({ on })}`),
  addSoAttachment: (id: string, body: { name: string; data: string }) => api.post<SalesOrder>(`${B}/sales-orders/${id}/attachments`, body),
  soAttachment: (id: string, attId: string) => api.get<{ name: string; data: string }>(`${B}/sales-orders/${id}/attachments/${attId}`),
  removeSoAttachment: (id: string, attId: string) => api.del<SalesOrder>(`${B}/sales-orders/${id}/attachments/${attId}`),
  salesOrderFromQuotation: (quotationId: string) =>
    api.post<SalesOrder>(`${B}/sales-orders/from-quotation`, { quotation_id: quotationId }),
  salesOrderAction: (id: string, action: 'submit' | 'revise' | 'unreserve') =>
    api.post<SalesOrder>(`${B}/sales-orders/${id}/${action}`),
  decideSalesOrder: (id: string, approve: boolean, note?: string) =>
    api.post<SalesOrder>(`${B}/sales-orders/${id}/decide`, { approve, note }),
  holdSalesOrder: (id: string, hold: boolean, reason: string) =>
    api.post<SalesOrder>(`${B}/sales-orders/${id}/hold`, { hold, reason }),
  reserve: (id: string, warehouseId: string) => api.post<SalesOrder>(`${B}/sales-orders/${id}/reserve`, { warehouse_id: warehouseId }),
  shortageRequisition: (id: string) => api.post<Requisition>(`${B}/sales-orders/${id}/shortage-requisition`),
  salesOrderReason: (id: string, action: 'cancel' | 'close', reason: string) =>
    api.post<SalesOrder>(`${B}/sales-orders/${id}/${action}`, { reason }),
  milestoneReady: (id: string, evidence: string) => api.post<SalesOrder>(`${B}/milestones/${id}/ready`, { evidence }),

  dispatches: (p: { status?: string; uninvoiced?: boolean } = {}) => api.get<Dispatch[]>(`${B}/dispatches${qs(p)}`),
  createDispatch: (body: Body) => api.post<Dispatch>(`${B}/dispatches`, body),
  deliver: (id: string, body: Body) => api.post<Dispatch>(`${B}/dispatches/${id}/deliver`, body),
  salesReturn: (dispatchId: string, body: Body) => api.post<SalesOrderDetail>(`${B}/dispatches/${dispatchId}/returns`, body),
  amendSalesOrder: (id: string, reason: string) => api.post<SalesOrderDetail>(`${B}/sales-orders/${id}/amend`, { reason }),
  duplicateSalesOrder: (id: string) => api.post<SalesOrderDetail>(`${B}/sales-orders/${id}/duplicate`, {}),
  dispatchTransport: (id: string, body: Body) => api.put<Dispatch>(`${B}/dispatches/${id}/transport`, body),
  cancelDispatch: (id: string, reason: string) => api.post<Dispatch>(`${B}/dispatches/${id}/cancel`, { reason }),

  invoices: (p: { kind?: string; status?: string; q?: string; outstanding_only?: boolean; customer_id?: string } = {}) =>
    api.get<Invoice[]>(`${B}/invoices${qs(p)}`),
  invoice: (id: string) => api.get<Invoice>(`${B}/invoices/${id}`),
  ageing: () => api.get<Ageing>(`${B}/invoices/ageing`),
  saveInvoice: (body: Body, id?: string) =>
    id ? api.put<Invoice>(`${B}/invoices/${id}`, body) : api.post<Invoice>(`${B}/invoices`, body),
  invoiceFromDispatch: (dispatchId: string) => api.post<Invoice>(`${B}/invoices/from-dispatch`, { dispatch_id: dispatchId }),
  invoiceFromMilestone: (milestoneId: string) =>
    api.post<Invoice>(`${B}/invoices/from-milestone`, { milestone_id: milestoneId }),
  nextInvoiceNumber: (kind: string, on: string) =>
    api.get<{ number: string; company_state: string | null }>(`${B}/invoices/next-number${qs({ kind, on })}`),
  postInvoice: (id: string) => api.post<Invoice>(`${B}/invoices/${id}/post`),
  cancelInvoice: (id: string, reason: string) => api.post<Invoice>(`${B}/invoices/${id}/cancel`, { reason }),
  uncancelInvoice: (id: string) => api.post<Invoice>(`${B}/invoices/${id}/uncancel`),
  deleteInvoice: (id: string) => api.del(`${B}/invoices/${id}`),
  createCreditNote: (body: Body) => api.post<Invoice>(`${B}/credit-notes`, body),
  decideCreditNote: (id: string, approve: boolean, note?: string) =>
    api.post<Invoice>(`${B}/credit-notes/${id}/decide`, { approve, note }),
  recordReceipt: (body: Body) => api.post<Invoice>(`${B}/receipts`, body),
  correctReceipt: (id: string, body: Body) => api.patch<Invoice>(`${B}/receipts/${id}`, body),
  receiptProof: (id: string) => api.get<{ name: string; data: string }>(`${B}/receipts/${id}/proof`),
  reverseReceipt: (id: string, reason: string) => api.post<Invoice>(`${B}/receipts/${id}/reverse`, { reason }),
}

/* ---------------------------------------------------------------- helpers --- */

/** "6.000" → "6", "2.500" → "2.5". Quantities are stored to three places. */
export function qtyText(value: string | number | null | undefined): string {
  const n = Number(value ?? 0)
  if (!Number.isFinite(n)) return '0'
  return n.toLocaleString('en-IN', { maximumFractionDigits: 3 })
}

export const CONDITIONS = ['good', 'quarantine', 'defective', 'doa', 'rma', 'demo', 'scrap'] as const

export const FLOW_LABEL: Record<PendingApproval['kind'], string> = {
  purchase_requisition: 'Requisition',
  purchase_order: 'Purchase order',
  stock_adjustment: 'Stock adjustment',
  sales_order: 'Sales order',
  credit_note: 'Credit note',
}

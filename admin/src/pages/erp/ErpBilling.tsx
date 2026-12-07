/* Billing — invoices, credit notes, receipts and the receivables ageing.
 *
 * Product invoices are raised from a dispatch and milestone invoices from a
 * ready milestone (on the sales order); neither is typed. A draft carries no
 * number until it is posted. Credit notes are approved by somebody other than
 * whoever raised them, like any other money leaving the company. */

import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useQuery } from '../../lib/useQuery'
import { canAdminister, useAuth } from '../../lib/auth'
import { EmptyState, ErrorNote, Loading } from '../../components/ui'
import { IconCard, IconCheck, IconClose, IconDownload, IconFilter, IconEdit, IconFolder, IconPlus, IconPrinter, IconReturn, IconSearch, IconSheet, IconSliders, IconTrash, IconUser } from '../../components/Icons'
import { erp, erpError, qtyText, rupees, type CustomerAccount, type Invoice, type InvoiceReceipt, type Item, type SalesOrder, type Walkin } from './api'
import { PartyPicker, PendingOrders, WalkinDetails, type PendingLine } from './ErpSaleBill'
import AskBox from './AskBox'
import { todayISO } from '../crm/api'
import { downloadCsv, downloadXlsx } from '../../lib/sheet'
import { CrmPage, OwnerSelect } from '../crm/parts'
import '../../styles/invoice.css'
import '../../styles/salebill.css'
import '../../styles/salebill-theme.css'
import InvoicePrint, { downloadInvoicePdf } from './InvoicePrint'
import RowShare from '../../components/RowShare'
import type { IoColumn } from '../../components/ImportExport'
import { ColumnSettings, FieldSettings, useColumns, useFieldModes, type ColumnDef, type FieldDef, type FieldSection } from '../../components/ViewSettings'
import {
  ChainView, DateText, DecideBar, Dialog, ErpPage, ErpState,
  Note, ReasonDialog, useAccess, useItems, useRun,
} from './parts'

type Tab = 'invoices' | 'to_bill' | 'credit_notes' | 'receipts' | 'ageing'

const BILL_TABS: [Tab, string][] = [
  ['invoices', 'Invoices'], ['to_bill', 'Dispatched, not billed'], ['credit_notes', 'Credit notes'],
  ['receipts', 'Receipts'], ['ageing', 'Ageing'],
]

export default function ErpBilling() {
  const [tab, setTab] = useState<Tab>(() => {
    const asked = new URLSearchParams(window.location.search).get('tab')
    return BILL_TABS.some(([key]) => key === asked) ? (asked as Tab) : 'invoices'
  })
  const [params, setParams] = useSearchParams()
  const [openId, setOpenId] = useState<string | null>(params.get('open'))
  useEffect(() => { if (params.get('open')) { setOpenId(params.get('open')); setParams({}, { replace: true }) } }, [params, setParams])
  const [reload, setReload] = useState(0)
  return (
    <ErpPage>
      <div className="bil-tabs" role="tablist" aria-label="Billing sections">
        {BILL_TABS.map(([key, label]) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key} className={tab === key ? 'is-on' : undefined}
                  onClick={() => setTab(key)}>{label}</button>
        ))}
      </div>
      {/* The invoice view can change any of these, so each reloads with it. */}
      {tab === 'invoices' && <InvoiceList key={reload} kind="invoice" onOpen={setOpenId} />}
      {tab === 'credit_notes' && <InvoiceList key={reload} kind="credit_note" onOpen={setOpenId} />}
      {tab === 'to_bill' && <ToBill key={reload} onOpen={setOpenId} />}
      {tab === 'receipts' && <Receipts key={reload} onOpen={setOpenId} />}
      {tab === 'ageing' && <AgeingTab key={reload} />}
      {openId && <InvoiceDrawer id={openId} onOpen={setOpenId} onClose={() => setOpenId(null)} onChanged={() => setReload((n) => n + 1)} />}
    </ErpPage>
  )
}

/** Invoices on their own — the menu entry under Sales Orders. The same list
 *  and drawer as Billing's first tab, without the receivables around it. */
export function ErpInvoices() {
  const [params, setParams] = useSearchParams()
  const [openId, setOpenId] = useState<string | null>(params.get('open'))
  useEffect(() => { if (params.get('open')) { setOpenId(params.get('open')); setParams({}, { replace: true }) } }, [params, setParams])
  const [reload, setReload] = useState(0)
  const { can, loaded } = useAccess()
  const biller = can('can_manage_billing')
  // Opening Invoices starts a new invoice; the list is the second tab. Somebody
  // who cannot bill only ever sees the list.
  const [view, setView] = useState<'new' | 'list' | null>(null)
  const shown = view ?? (loaded && !biller ? 'list' : 'new')
  // No heading and no tabs: the top bar already says ERP › Invoices. The
  // form's action bar links to the list, and the list back to a new invoice.
  return (
    <CrmPage>
      {!loaded ? <Loading /> : shown === 'new' && biller ? (
        <ManualInvoice key={reload} inline onClose={() => setView('list')} onShowAll={() => setView('list')}
          onSaved={(inv) => { setReload((n) => n + 1); setView('list'); setOpenId(inv.id) }} />
      ) : (
        <InvoiceList key={reload} kind="invoice" onOpen={setOpenId} onNew={biller ? () => setView('new') : undefined} />
      )}
      {openId && <InvoiceDrawer id={openId} onOpen={setOpenId} onClose={() => setOpenId(null)} onChanged={() => setReload((n) => n + 1)} />}
    </CrmPage>
  )
}

export type PayState = 'draft' | 'pending' | 'unpaid' | 'partial' | 'overdue' | 'paid' | 'issued' | 'cancelled' | 'rejected'

/** Where an invoice stands, in the words a biller uses. */
export function payState(i: Invoice): PayState {
  if (i.status === 'draft') return 'draft'
  if (i.status === 'cancelled') return 'cancelled'
  if (i.status === 'rejected') return 'rejected'
  if (i.status === 'submitted') return 'pending'
  if (i.kind === 'proforma') return 'issued'
  if (i.kind === 'credit_note') return 'paid'
  if (Number(i.outstanding) <= 0) return 'paid'
  if (i.days_overdue > 0) return 'overdue'
  return Number(i.amount_received) + Number(i.amount_credited) > 0 ? 'partial' : 'unpaid'
}
export const PAY_LABEL: Record<PayState, string> = {
  draft: 'Draft', pending: 'Awaiting approval', unpaid: 'Unpaid', partial: 'Partly paid',
  overdue: 'Overdue', paid: 'Paid', issued: 'Issued', cancelled: 'Cancelled', rejected: 'Rejected',
}
const editableKinds = ['service', 'proforma']

/** Why this invoice cannot be deleted right now — or null when it can. The
 *  same rules as the server's: a draft by anyone who bills; an issued one by
 *  an administrator, while no live payment or issued credit note is against
 *  it (a reversed payment does not count). */
function deleteBlock(i: Invoice, biller: boolean, admin: boolean): string | null {
  if (!biller) return 'You do not have billing permission'
  if (i.status === 'draft' || i.status === 'rejected') return null
  if (i.kind === 'credit_note') return 'A credit note is not deleted'
  if (!admin) return 'Only an administrator can delete an issued invoice — cancel it instead'
  if (i.receipts.some((r) => r.status === 'posted')) return 'A payment is recorded — reverse the payment first, then cancel the invoice'
  if (i.receipts.length) return 'Its payment history is kept for audit — cancel the invoice instead'
  if (i.credit_notes.some((c) => c.status !== 'draft' && c.status !== 'rejected')) return 'A credit note is issued against it — it cannot be deleted'
  return null
}

/** Is this the latest number issued in its series and year? Then deleting it
 *  hands the number back; otherwise the series keeps a gap. */
function isLatestNumber(inv: Invoice, all: Invoice[]): boolean {
  const key = (n: string) => n.replace(/\//g, '-').replace(/-\d+$/, '')
  const seq = (n: string) => Number(n.replace(/\//g, '-').split('-').pop())
  if (!inv.number) return false
  return !all.some((o) => o.id !== inv.id && o.number && key(o.number) === key(inv.number!) && seq(o.number) > seq(inv.number!))
}

function confirmDeleteIssued(inv: Invoice, latest: boolean): boolean {
  return window.confirm(
    `Delete ${inv.number} permanently?\n\n`
    + (latest
      ? 'It is the latest number in its series, so the next invoice will reuse it — no gap.'
      : 'It is not the latest number, so the series will have a gap where it was. GST returns list such gaps as cancelled/deleted documents.')
    + '\n\nThis cannot be undone. It is recorded in the audit log.',
  )
}

const DOC_STATUSES: [Invoice['status'], string][] = [
  ['draft', 'Draft'], ['submitted', 'Awaiting approval'], ['posted', 'Posted'], ['rejected', 'Rejected'], ['cancelled', 'Cancelled'],
]

export type DateRange = '' | 'today' | 'this_month' | 'last_month' | 'this_quarter' | 'this_fy' | 'last_fy' | 'custom'
export const DATE_RANGES: [Exclude<DateRange, ''>, string][] = [
  ['today', 'Today'], ['this_month', 'This month'], ['last_month', 'Last month'], ['this_quarter', 'This quarter'],
  ['this_fy', 'This financial year'], ['last_fy', 'Last financial year'], ['custom', 'Custom range'],
]

/** From and to dates (inclusive, yyyy-mm-dd) for a named range. Financial
 *  years and quarters run from April. */
export function rangeDates(r: DateRange): [string, string] {
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  const now = new Date()
  const y = now.getFullYear()
  const m = now.getMonth()
  const fy = m >= 3 ? y : y - 1
  switch (r) {
    case 'today': return [iso(now), iso(now)]
    case 'this_month': return [iso(new Date(y, m, 1)), iso(new Date(y, m + 1, 0))]
    case 'last_month': return [iso(new Date(y, m - 1, 1)), iso(new Date(y, m, 0))]
    case 'this_quarter': {
      const q0 = m - (((m - 3) % 3) + 3) % 3
      return [iso(new Date(y, q0, 1)), iso(new Date(y, q0 + 3, 0))]
    }
    case 'this_fy': return [`${fy}-04-01`, `${fy + 1}-03-31`]
    case 'last_fy': return [`${fy - 1}-04-01`, `${fy}-03-31`]
    default: return ['', '']
  }
}

/** The rows on screen, as a spreadsheet: every figure a biller or an
 *  accountant asks for, amounts as numbers. */
function invoiceSheet(rows: Invoice[]) {
  const n = (v: string | null | undefined) => Number(v ?? 0)
  const header = ['Number', 'Type', 'Status', 'Payment status', 'Invoice date', 'Due date', 'Days overdue', 'Customer', 'GSTIN',
    'Place of supply', 'Party Order', 'Sales order', 'Salesperson', 'Taxable value', 'CGST', 'SGST', 'IGST', 'Cess', 'Round off',
    'Grand total', 'Received', 'Credited', 'Balance due', 'Payment reference', 'E-way bill', 'Vehicle', 'Credit against', 'Reason']
  const tax = (i: Invoice) => i.status === 'posted' && i.kind !== 'proforma' && i.kind !== 'credit_note'
  const data = rows.map((i) => [
    i.number ?? 'Draft', INV_TITLE[i.kind] ?? i.kind, DOC_STATUSES.find(([k]) => k === i.status)?.[1] ?? i.status,
    tax(i) ? PAY_LABEL[payState(i)] : '', i.invoice_date, i.due_date ?? '', tax(i) && i.days_overdue > 0 ? i.days_overdue : '',
    i.customer_name, i.gstin ?? '', i.place_of_supply ?? '', i.customer_po_number ?? '', i.order_number ?? '', i.salesperson_name ?? '',
    n(i.sub_total), n(i.cgst), n(i.sgst), n(i.igst), n(i.cess_total), n(i.round_off), n(i.grand_total),
    tax(i) ? n(i.amount_received) : '', tax(i) ? n(i.amount_credited) : '', tax(i) ? n(i.outstanding) : '',
    i.payment_reference ?? '', i.eway_bill_number ?? '', i.vehicle_number ?? '', i.original_number ?? '', i.reason ?? '',
  ])
  return { header, data, money: [13, 14, 15, 16, 17, 18, 19, 20, 21, 22] }
}

const BILL_SECTIONS: FieldSection[] = [
  { id: 'head', label: 'Bill header' }, { id: 'more', label: 'More details' },
  { id: 'order', label: 'Order & tax' }, { id: 'transport', label: 'Transport' }, { id: 'notes', label: 'Notes & terms' },
]
// Header and the More details panel only; the item grid and totals are untouched.
// The party is the one thing the server requires.
const BILL_FIELDS: FieldDef[] = [
  { key: 'customer', label: 'Name (party)', section: 'head', fixed: true },
  { key: 'invoice_date', label: 'Date', section: 'head' },
  { key: 'store', label: 'Store', section: 'head' },
  { key: 'bill_no', label: 'Bill no. (assigned automatically)', section: 'head', optionalOnly: true },
  { key: 'bill_type', label: 'Type (credit / cash)', section: 'head' },
  { key: 'salesperson_id', label: 'Salesman', section: 'head', initial: 'hide' },
  { key: 'place_of_supply', label: 'Supply (place of supply)', section: 'head', initial: 'hide' },
  { key: 'due_date', label: 'Due', section: 'head', initial: 'hide' },
  { key: 'billing_address', label: 'Billing address', section: 'more' },
  { key: 'shipping_address', label: 'Shipping address', section: 'more', optionalOnly: true },
  { key: 'delivery_date', label: 'Delivery date', section: 'more' },
  { key: 'recipient_bank', label: 'Recipient bank', section: 'more' },
  { key: 'payment_reference', label: 'Payment reference', section: 'more' },
  { key: 'customer_po_number', label: 'Party Order number', section: 'order' },
  { key: 'reverse_charge', label: 'Reverse charge', section: 'order', optionalOnly: true },
  { key: 'dispatch_doc_number', label: 'Dispatch doc. no.', section: 'transport' },
  { key: 'transporter_name', label: 'Transporter name', section: 'transport' },
  { key: 'vehicle_number', label: 'Vehicle no.', section: 'transport' },
  { key: 'eway_bill_number', label: 'E-way bill no.', section: 'transport' },
  { key: 'lr_number', label: 'LR / receipt no.', section: 'transport' },
  { key: 'notes', label: 'Notes', section: 'notes' },
  { key: 'terms', label: 'Terms & conditions', section: 'notes' },
]

/* The invoice list's columns. The ones from Invoice to Status are what the list has always
   shown; the rest are extras a person can add. The Actions column stays last, outside. */
const invoicePaid = (i: Invoice) => i.status === 'posted' && i.kind !== 'proforma'
type InvoiceColumn = ColumnDef & {
  td: (i: Invoice) => ReactNode
  className?: string | ((i: Invoice) => string | undefined)
  thClass?: string
}
const INV_DASH = <span className="itl-muted">—</span>
const SHARE_COLUMNS: IoColumn<Invoice>[] = [
  { key: 'customer', label: 'Customer', get: (i) => i.customer_name },
  { key: 'date', label: 'Date', get: (i) => i.invoice_date },
  { key: 'due', label: 'Due', get: (i) => i.due_date },
  { key: 'taxable', label: 'Taxable value', get: (i) => rupees(i.sub_total) },
  { key: 'tax', label: 'Total tax', get: (i) => rupees(Number(i.tax_total) + Number(i.cess_total ?? 0)) },
  { key: 'net', label: 'Net amount', get: (i) => rupees(i.grand_total) },
  { key: 'balance', label: 'Balance due', get: (i) => rupees(i.outstanding) },
]
const INVOICE_COLUMNS: InvoiceColumn[] = [
  { key: 'number', label: 'Invoice / credit note no.', locked: true, td: (i) => (
    <>
      <span className="ivl-no">{i.number ?? <em>Draft</em>}</span>
      {/* A tax invoice is the usual thing; only say so when it is not. */}
      {(i.kind === 'proforma' || i.kind === 'credit_note') && <small className="ivl-kind">{INV_TITLE[i.kind] ?? i.kind}</small>}
    </>
  ) },
  { key: 'customer', label: 'Customer', td: (i) => (
    <span className="ivl-cust" title={i.gstin ? `${i.customer_name} · ${i.gstin}` : i.customer_name}>{i.customer_name}</span>
  ) },
  { key: 'date', label: 'Date', className: 'ivl-date-cell', td: (i) => <DateText iso={i.invoice_date} /> },
  { key: 'due', label: 'Due', className: 'ivl-date-cell', td: (i) => (
    <>
      <DateText iso={i.due_date} />
      {payState(i) === 'overdue' && <small className="ivl-late">{i.days_overdue}d overdue</small>}
    </>
  ) },
  { key: 'taxable', label: 'Taxable value', thClass: 'crm-num', className: 'crm-num', td: (i) => <>{rupees(i.sub_total)}</> },
  { key: 'gst', label: 'GST', thClass: 'crm-num', className: 'crm-num', td: (i) => <>{rupees(Number(i.cgst ?? 0) + Number(i.sgst ?? 0) + Number(i.igst ?? 0))}</> },
  { key: 'tax_total', label: 'Total tax', thClass: 'crm-num', className: 'crm-num', td: (i) => <>{rupees(Number(i.tax_total) + Number(i.cess_total ?? 0))}</> },
  { key: 'grand_total', label: 'Net amount', thClass: 'crm-num', className: 'crm-num ivl-amt', td: (i) => <>{rupees(i.grand_total)}</> },
  { key: 'paid', label: 'Paid', thClass: 'crm-num', className: (i) => `crm-num${Number(i.amount_received) > 0 ? ' ivl-paid' : ' ivl-zero'}`, td: (i) => (
    <>
      {invoicePaid(i) ? rupees(i.amount_received) : '—'}
      {Number(i.amount_credited) > 0 && <small className="ivl-kind">+ {rupees(i.amount_credited)} credited</small>}
    </>
  ) },
  { key: 'balance', label: 'Balance due', thClass: 'crm-num',
    className: (i) => `crm-num${Number(i.outstanding) > 0 && invoicePaid(i) ? ' ivl-due' : ' ivl-zero'}`,
    td: (i) => <>{invoicePaid(i) ? rupees(i.outstanding) : '—'}</> },
  { key: 'status', label: 'Status', td: (i) => { const st = payState(i); return <span className={`ivl-state is-${st}`}><i aria-hidden />{PAY_LABEL[st]}</span> } },
  { key: 'kind', label: 'Type', initial: false, td: (i) => <>{INV_TITLE[i.kind] ?? i.kind}</> },
  { key: 'gstin', label: 'Party GSTIN', initial: false, td: (i) => <>{i.gstin ?? INV_DASH}</> },
  { key: 'order', label: 'Sales order', initial: false, td: (i) => <>{i.order_number ?? INV_DASH}</> },
  { key: 'po', label: 'Party Order', initial: false, td: (i) => <>{i.customer_po_number ?? INV_DASH}</> },
  { key: 'salesperson', label: 'Salesperson', initial: false, td: (i) => <>{i.salesperson_name ?? INV_DASH}</> },
  { key: 'place', label: 'Place of supply', initial: false, td: (i) => <>{i.place_of_supply ?? INV_DASH}</> },
  { key: 'created_by', label: 'Created by', initial: false, td: (i) => <>{i.created_by_name ?? INV_DASH}</> },
  { key: 'original', label: 'Credit against', initial: false, td: (i) => <>{i.original_number ?? INV_DASH}</> },
]

type ReceiptRow = InvoiceReceipt & { invoiceId: string; invoice: string | null; customer: string }
type ReceiptColumn = ColumnDef & { td: (r: ReceiptRow) => ReactNode; className?: string; thClass?: string }
const RECEIPT_COLUMNS: ReceiptColumn[] = [
  { key: 'number', label: 'Receipt', locked: true,
    td: (r) => <><span className="ivl-no">{r.number}</span>{r.created_by_name ? <small className="ivl-kind">by {r.created_by_name}</small> : null}</> },
  { key: 'invoice', label: 'Invoice', className: 'ivl-date-cell', td: (r) => <>{r.invoice}</> },
  { key: 'customer', label: 'Customer', td: (r) => <span className="ivl-cust" title={r.customer}>{r.customer}</span> },
  { key: 'date', label: 'Date', className: 'ivl-date-cell', td: (r) => <DateText iso={r.received_on} /> },
  { key: 'mode', label: 'Mode', td: (r) => <>{r.mode.toUpperCase()}{r.reference ? <small className="ivl-kind">{r.reference}</small> : null}</> },
  { key: 'amount', label: 'Amount', thClass: 'crm-num', className: 'crm-num ivl-amt rcl-amt', td: (r) => <>{rupees(r.amount)}</> },
  { key: 'tds', label: 'TDS', thClass: 'crm-num', className: 'crm-num rcl-amt', td: (r) => <>{rupees(r.tds_amount)}</> },
  { key: 'status', label: 'Status', td: (r) => <ErpState value={r.status} /> },
  { key: 'reversal', label: 'Reversal', className: 'rcl-why', td: (r) => r.status === 'reversed' ? (
    <>{r.reverse_reason ?? '—'}<small className="ivl-kind">{r.reversed_at ? <DateText iso={r.reversed_at} /> : null}{r.reversed_by_name ? ` · ${r.reversed_by_name}` : ''}</small></>
  ) : <>—</> },
  { key: 'deposit', label: 'Deposited into', initial: false, td: (r) => <>{r.deposit_account ?? '—'}</> },
  { key: 'notes', label: 'Notes', initial: false, td: (r) => <>{r.notes || '—'}</> },
]

function InvoiceList({ kind, onOpen, onNew }: {
  kind: 'invoice' | 'credit_note'
  onOpen: (id: string) => void
  /** On the Invoices page: New invoice goes back to the full-page form
   *  instead of opening the dialog. */
  onNew?: () => void
}) {
  const { can } = useAccess()
  const biller = can('can_manage_billing')
  const columns = useColumns(kind === 'invoice' ? 'invoices' : 'credit-notes', INVOICE_COLUMNS)
  const [q, setQ] = useState('')
  const [docStatus, setDocStatus] = useState<'' | Invoice['status']>('')
  const [state, setState] = useState<'' | PayState>('')
  const [customer, setCustomer] = useState('')
  const [type, setType] = useState('')
  const [range, setRange] = useState<DateRange>('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  // All sales documents at once — tax invoices and proformas — and every
  // filter, the search included, works on what is loaded.
  const list = useQuery(`erp-inv-${kind}`, () => kind === 'invoice'
    ? erp.invoices({}).then((xs) => xs.filter((i) => i.kind !== 'credit_note'))
    : erp.invoices({ kind }))
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<{ inv: Invoice; copy: boolean } | null>(null)
  const [printId, setPrintId] = useState<string | null>(null)
  const [downloading, setDownloading] = useState<string | null>(null)
  const [downloadError, setDownloadError] = useState<string | null>(null)
  const removing = useRun(() => list.reload())

  /** Straight to a PDF file, without opening the print view. */
  async function download(i: Invoice) {
    setDownloading(i.id)
    setDownloadError(null)
    try {
      await downloadInvoicePdf(i)
    } catch {
      setDownloadError(`${i.number ?? 'The draft'} could not be downloaded. Open Print and use Save as PDF instead.`)
    } finally {
      setDownloading(null)
    }
  }
  const approver = can('can_approve_billing')
  const admin = canAdminister(useAuth().user)
  const [cancelling, setCancelling] = useState<Invoice | null>(null)
  const all = list.data ?? []
  const needle = q.trim().toLowerCase()
  const rows = all.filter((i) => (!state || payState(i) === state)
    && (!docStatus || i.status === docStatus)
    && (!customer || i.customer_id === customer)
    && (!type || i.kind === type)
    && (!from || i.invoice_date >= from) && (!to || i.invoice_date <= to)
    && (!needle || [i.number, i.customer_name, i.gstin, i.customer_po_number, i.order_number, i.salesperson_name,
      i.eway_bill_number, i.vehicle_number, i.payment_reference, i.grand_total]
      .some((v) => v && String(v).toLowerCase().includes(needle))))
  const customers = [...new Map(all.map((i) => [i.customer_id, i.customer_name])).entries()]
    .sort((a, b) => a[1].localeCompare(b[1]))
  const kinds = [...new Set(all.map((i) => i.kind))]
  const pickRange = (r: DateRange) => {
    setRange(r)
    if (r && r !== 'custom') {
      const [f, t] = rangeDates(r)
      setFrom(f)
      setTo(t)
    } else if (!r) {
      setFrom('')
      setTo('')
    }
  }
  const [exporting, setExporting] = useState(false)
  function exportRows(as: 'csv' | 'xlsx') {
    const name = `${kind === 'invoice' ? 'invoices' : 'credit-notes'}-${todayISO()}`
    const { header, data, money } = invoiceSheet(rows)
    if (as === 'csv') downloadCsv(`${name}.csv`, header, data)
    else downloadXlsx(`${name}.xlsx`, kind === 'invoice' ? 'Invoices' : 'Credit notes', header, data, money)
    setExporting(false)
  }
  const live = all.filter((i) => i.status === 'posted' && i.kind !== 'proforma')
  const sum = (xs: Invoice[], f: (i: Invoice) => string | number) => xs.reduce((n, i) => n + Number(f(i) || 0), 0)
  const overdue = live.filter((i) => payState(i) === 'overdue')
  const drafts = all.filter((i) => i.status === 'draft')
  const filtered = Boolean(q || state || docStatus || customer || type || from || to)
  const activeFilters = [docStatus, state, customer, type, from || to].filter(Boolean).length
  const [filtering, setFiltering] = useState(false)
  const clearAll = () => { setQ(''); setState(''); setDocStatus(''); setCustomer(''); setType(''); setRange(''); setFrom(''); setTo('') }

  function remove(i: Invoice) {
    if (i.status === 'draft') {
      if (!window.confirm(`Delete this draft${i.customer_name ? ` for ${i.customer_name}` : ''}? It has no number yet and cannot be recovered.`)) return
    } else if (!confirmDeleteIssued(i, isLatestNumber(i, all))) return
    void removing.run(() => erp.deleteInvoice(i.id), 'That invoice could not be deleted')
  }

  return (
    <>
      {kind === 'invoice' && (
        <div className="ivl-kpis">
          <button type="button" className="ivl-kpi" onClick={() => { setState(''); setDocStatus('posted') }}>
            <span>Invoiced</span><b>{rupees(sum(live, (i) => i.grand_total))}</b><small>{live.length} posted invoices</small>
          </button>
          <button type="button" className="ivl-kpi is-good" onClick={() => { setDocStatus(''); setState('paid') }}>
            <span>Received</span><b>{rupees(sum(live, (i) => i.amount_received))}</b><small>{live.filter((i) => payState(i) === 'paid').length} paid in full</small>
          </button>
          <button type="button" className="ivl-kpi is-warn" onClick={() => { setDocStatus(''); setState('unpaid') }}>
            <span>Outstanding</span><b>{rupees(sum(live, (i) => i.outstanding))}</b><small>{live.filter((i) => Number(i.outstanding) > 0).length} awaiting payment</small>
          </button>
          <button type="button" className="ivl-kpi is-bad" onClick={() => { setDocStatus(''); setState('overdue') }}>
            <span>Overdue</span><b>{rupees(sum(overdue, (i) => i.outstanding))}</b><small>{overdue.length} past due date</small>
          </button>
          <button type="button" className="ivl-kpi is-idle" onClick={() => { setState(''); setDocStatus('draft') }}>
            <span>Drafts</span><b>{drafts.length}</b><small>{rupees(sum(drafts, (i) => i.grand_total))} not yet posted</small>
          </button>
        </div>
      )}
      {kind === 'credit_note' && (
        <div className="ivl-kpis bil-kpis-4">
          <button type="button" className="ivl-kpi is-good" onClick={() => setDocStatus('posted')}>
            <span>Credited</span><b>{rupees(sum(live, (i) => i.grand_total))}</b><small>{live.length} posted</small>
          </button>
          {([['submitted', 'Awaiting approval', 'is-warn'], ['draft', 'Drafts', 'is-idle'], ['rejected', 'Rejected', 'is-bad']] as const).map(([st, label, tone]) => {
            const these = all.filter((i) => i.status === st)
            return (
              <button key={st} type="button" className={`ivl-kpi ${tone}`} onClick={() => setDocStatus(st)}>
                <span>{label}</span><b>{these.length}</b><small>{rupees(sum(these, (i) => i.grand_total))}</small>
              </button>
            )
          })}
        </div>
      )}

      <div className="crm-bar ivl-bar">
        <div className="crm-search"><IconSearch size={15} />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)}
            placeholder={kind === 'invoice' ? 'Search number, customer, GSTIN, PO, e-way bill…' : 'Search number, customer'} /></div>
        <div className="ivl-tools">
        {filtered && <button type="button" className="btn btn-sm ivl-clear" onClick={clearAll}>Clear</button>}
        {list.data && <span className="ivl-count">{rows.length} of {all.length}</span>}
        <div className="ivl-filter">
          <button type="button" className={`btn ivl-filter-btn${activeFilters ? ' is-on' : ''}`} aria-haspopup="dialog" aria-expanded={filtering}
            onClick={() => setFiltering((v) => !v)}>
            <IconFilter size={15} /> Filters{activeFilters > 0 && <span className="ivl-filter-n">{activeFilters}</span>}
          </button>
          {filtering && (
            <>
              <div className="ivl-filter-scrim" onClick={() => setFiltering(false)} />
              <div className="ivl-filter-pop" role="dialog" aria-label="Filters">
                <div className="ivl-filter-grid">
                  <label><span>Status</span>
                    <select value={docStatus} onChange={(e) => setDocStatus(e.target.value as typeof docStatus)} aria-label="Status">
                      <option value="">All statuses</option>
                      {(kind === 'invoice' ? DOC_STATUSES.filter(([k]) => k !== 'submitted' && k !== 'rejected') : DOC_STATUSES)
                        .map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                    </select></label>
                  {kind === 'invoice' && (
                    <label><span>Payment status</span>
                      <select value={state} onChange={(e) => setState(e.target.value as typeof state)} aria-label="Payment status">
                        <option value="">Any payment</option>
                        {(['unpaid', 'partial', 'overdue', 'paid'] as PayState[]).map((st) => <option key={st} value={st}>{PAY_LABEL[st]}</option>)}
                      </select></label>
                  )}
                  <label><span>Customer</span>
                    <select value={customer} onChange={(e) => setCustomer(e.target.value)} aria-label="Customer">
                      <option value="">All customers</option>
                      {customers.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                    </select></label>
                  {kind === 'invoice' && (
                    <label><span>Invoice type</span>
                      <select value={type} onChange={(e) => setType(e.target.value)} aria-label="Invoice type">
                        <option value="">All types</option>
                        {(['service', 'product', 'milestone', 'proforma'] as const).filter((k) => kinds.includes(k) || type === k)
                          .map((k) => <option key={k} value={k}>{INV_TITLE[k]}</option>)}
                      </select></label>
                  )}
                  <label className="is-wide"><span>Invoice date</span>
                    <select value={range} onChange={(e) => pickRange(e.target.value as DateRange)} aria-label="Date range">
                      <option value="">Any date</option>
                      {DATE_RANGES.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                    </select></label>
                  <label><span>From</span><input type="date" value={from} onChange={(e) => { setFrom(e.target.value); setRange('custom') }} /></label>
                  <label><span>To</span><input type="date" value={to} min={from || undefined} onChange={(e) => { setTo(e.target.value); setRange('custom') }} /></label>
                </div>
                <div className="ivl-filter-foot">
                  <span>{rows.length} of {all.length} match</span>
                  <button type="button" className="btn btn-sm" disabled={!activeFilters} onClick={clearAll}>Clear all</button>
                  <button type="button" className="btn btn-sm btn-primary" onClick={() => setFiltering(false)}>Done</button>
                </div>
              </div>
            </>
          )}
        </div>
        <div className="ivl-export">
          <button aria-label="Export" type="button" className="btn" disabled={!rows.length} aria-haspopup="menu" aria-expanded={exporting}
            title={rows.length ? `Export the ${rows.length} shown` : 'Nothing to export'} onClick={() => setExporting((v) => !v)}>
            <IconDownload size={15} />
          </button>
          {exporting && (
            <div className="ivl-export-menu" role="menu" onMouseLeave={() => setExporting(false)}>
              <button type="button" role="menuitem" onClick={() => exportRows('xlsx')}><b>Excel</b><small>.xlsx · {rows.length} rows</small></button>
              <button type="button" role="menuitem" onClick={() => exportRows('csv')}><b>CSV</b><small>.csv · {rows.length} rows</small></button>
            </div>
          )}
        </div>
        <ColumnSettings defs={INVOICE_COLUMNS} order={columns.pref.order} hidden={columns.pref.hidden} onSave={columns.save} onReset={columns.reset} />
        {kind === 'invoice' && biller && <button className="btn btn-primary" onClick={() => (onNew ? onNew() : setCreating(true))}><IconPlus size={15} /> {onNew ? 'New invoice' : 'Service / proforma invoice'}</button>}
        </div>
      </div>
      {list.error && <ErrorNote>{erpError(list.cause, 'Could not load invoices')}</ErrorNote>}
      {removing.error && <div style={{ marginBottom: 10 }}><ErrorNote>{removing.error}</ErrorNote></div>}
      {downloadError && <div style={{ marginBottom: 10 }}><ErrorNote>{downloadError}</ErrorNote></div>}
      <section className="card ivl-card">
        {list.error ? null : !list.data ? <Loading /> : all.length === 0 ? (
          <EmptyState icon={<IconCard size={22} />} title={kind === 'invoice' ? 'No invoices yet' : 'No credit notes'}
            body={kind === 'invoice' ? 'Create a sale bill, or raise a product invoice from a dispatch.' : 'Raise one from a posted invoice.'} />
        ) : rows.length === 0 ? (
          <EmptyState icon={<IconSearch size={22} />} title="Nothing matches" body="Change the search or the filters." />
        ) : (
          <div className="table-wrap"><table className="ivl">
            <thead><tr>
              {columns.visible.map((c) => {
                const col = c as InvoiceColumn
                return <th key={col.key} className={col.thClass}>{col.key === 'number' ? (kind === 'invoice' ? 'Invoice' : 'Credit note') : col.label}</th>
              })}
              <th className="ivl-c-act">Actions</th>
            </tr></thead>
            <tbody>{rows.map((i) => {
              const st = payState(i)
              const canEdit = biller && (i.status === 'draft' || (i.status === 'posted' && Number(i.amount_received) + Number(i.amount_credited) === 0)) && editableKinds.includes(i.kind)
              return (
                <tr key={i.id} onClick={() => onOpen(i.id)} className={`is-${st}`}>
                  {columns.visible.map((c) => {
                    const col = c as InvoiceColumn
                    return <td key={col.key} className={typeof col.className === 'function' ? col.className(i) : col.className}>{col.td(i)}</td>
                  })}
                  <td className="ivl-c-act" onClick={(e) => e.stopPropagation()}>
                    <div className="ivl-actions">
                      <button className="crm-icon-btn" title="Open" aria-label={`Open ${i.number ?? 'draft'}`} onClick={() => onOpen(i.id)}><IconSheet size={14} /></button>
                      <RowShare name="invoice" title={i.number ?? 'Draft invoice'} row={i} columns={SHARE_COLUMNS} />
                      <button className="crm-icon-btn" disabled={!canEdit}
                        title={canEdit ? 'Edit draft' : 'Only a draft can be edited'} aria-label="Edit draft"
                        onClick={() => setEditing({ inv: i, copy: false })}><IconEdit size={14} /></button>
                      {(() => {
                        const paid = Number(i.amount_received) + Number(i.amount_credited) > 0
                        const cancellable = approver && i.status === 'posted' && i.kind !== 'credit_note' && i.kind !== 'proforma'
                        const block = deleteBlock(i, biller, admin)
                        return (
                          <RowMenu label={`More actions for ${i.number ?? 'draft'}`} items={[
                            { label: 'Print', icon: <IconPrinter size={14} />, onClick: () => setPrintId(i.id) },
                            { label: downloading === i.id ? 'Downloading…' : 'Download PDF', icon: <IconDownload size={14} />,
                              disabled: downloading === i.id, onClick: () => void download(i) },
                            ...(cancellable ? [{
                              label: 'Cancel invoice', icon: <IconClose size={14} />, danger: true, disabled: paid,
                              hint: paid ? 'Money is received against it — raise a credit note instead' : undefined,
                              onClick: () => setCancelling(i),
                            }] : []),
                            { label: i.status === 'draft' ? 'Delete draft' : 'Delete invoice', icon: <IconTrash size={14} />, danger: true,
                              disabled: Boolean(block) || removing.busy, hint: block ?? undefined, onClick: () => remove(i) },
                          ]} />
                        )
                      })()}
                    </div>
                  </td>
                </tr>
              )
            })}</tbody>
          </table></div>
        )}
      </section>
      {printId && <PrintById id={printId} onClose={() => setPrintId(null)} />}
      {cancelling && (
        <ReasonDialog title={`Cancel ${cancelling.number}`} danger confirm="Cancel invoice"
          hint="A posted invoice is never deleted — GST needs its number kept. It stays on record marked Cancelled and stops counting as owed."
          onClose={() => setCancelling(null)}
          onSubmit={async (r) => { await erp.cancelInvoice(cancelling.id, r); setCancelling(null); list.reload() }} />
      )}
      {creating && <ManualInvoice onClose={() => setCreating(false)} onSaved={(inv) => { setCreating(false); list.reload(); onOpen(inv.id) }} />}
      {editing && (
        <ManualInvoice invoice={editing.inv} copy={editing.copy} onClose={() => setEditing(null)}
          onSaved={(inv) => { setEditing(null); list.reload(); onOpen(inv.id) }} />
      )}
    </>
  )
}

function ToBill({ onOpen }: { onOpen: (id: string) => void }) {
  const { can } = useAccess()
  const list = useQuery('erp-uninvoiced', () => erp.dispatches({ uninvoiced: true }))
  const { busy, error, run } = useRun()
  const [q, setQ] = useState('')
  const all = list.data ?? []
  const needle = q.trim().toLowerCase()
  const rows = all.filter((d) => !needle || [d.number, d.order_number, d.customer_name].some((v) => v && v.toLowerCase().includes(needle)))
  const oldest = all.reduce<string | null>((o, d) => (!o || d.dispatch_date < o ? d.dispatch_date : o), null)
  return (
    <>
      {list.data && (
        <div className="ivl-kpis bil-kpis-3">
          <div className="ivl-kpi is-static is-warn"><span>Still to bill</span><b>{rupees(all.reduce((n, d) => n + Number(d.value || 0), 0))}</b><small>{all.length} dispatches</small></div>
          <div className="ivl-kpi is-static"><span>Customers</span><b>{new Set(all.map((d) => d.customer_name)).size}</b><small>waiting for an invoice</small></div>
          <div className="ivl-kpi is-static is-idle"><span>Oldest dispatch</span><b>{oldest ? <DateText iso={oldest} /> : '—'}</b><small>not billed yet</small></div>
        </div>
      )}
      <div className="crm-bar ivl-bar">
        <div className="crm-search"><IconSearch size={15} />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search dispatch, order, customer…" /></div>
        <div className="ivl-tools">{list.data && <span className="ivl-count">{rows.length} of {all.length}</span>}</div>
      </div>
      {list.error && <ErrorNote>{erpError(list.cause, 'Could not load the dispatches')}</ErrorNote>}
      {error && <div style={{ marginBottom: 10 }}><ErrorNote>{error}</ErrorNote></div>}
      <section className="card ivl-card">
        {list.error ? null : list.error ? null : !list.data ? <Loading /> : all.length === 0 ? (
          <EmptyState icon={<IconCard size={22} />} title="Nothing left to bill" body="Every dispatch is invoiced." />
        ) : rows.length === 0 ? (
          <EmptyState icon={<IconSearch size={22} />} title="Nothing matches" body="Change the search." />
        ) : (
          <div className="table-wrap"><table className="ivl is-plain">
            <thead><tr><th>Dispatch</th><th>Order</th><th>Customer</th><th>Date</th><th>Status</th><th className="crm-num">Value</th><th className="ivl-c-act" /></tr></thead>
            <tbody>{rows.map((d) => (
              <tr key={d.id}>
                <td><span className="ivl-no">{d.number}</span></td><td>{d.order_number}</td>
                <td><span className="ivl-cust" title={d.customer_name ?? undefined}>{d.customer_name}</span></td>
                <td className="ivl-date-cell"><DateText iso={d.dispatch_date} /></td><td><ErpState value={d.status} /></td>
                <td className="crm-num ivl-amt">{rupees(d.value)}</td>
                <td className="ivl-c-act">{can('can_manage_billing') && <button className="btn btn-sm btn-primary" disabled={busy}
                  onClick={() => void run(async () => { const inv = await erp.invoiceFromDispatch(d.id); list.reload(); onOpen(inv.id) })}>Invoice</button>}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </section>
    </>
  )
}

/* ---------------------------------------------------------- invoice editor --- */

const INV_TITLE: Record<string, string> = {
  product: 'Tax invoice', service: 'Tax invoice', milestone: 'Tax invoice',
  proforma: 'Proforma invoice', credit_note: 'Credit note',
}

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00`)
  d.setDate(d.getDate() + days)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** A service or proforma invoice, laid out as the invoice it becomes: title and
 *  number on top, who it is billed to beside its dates, the lines, then notes
 *  and terms beside the totals. The number is issued on posting, so a draft
 *  shows where it will go rather than a number it may not get. */
/** A party as My Customers lists it: the customer's own name, their code,
 *  and the company when there is one — two customers of one company stay
 *  two names, not the same company twice. */
const partyLabel = (c: CustomerAccount) =>
  [c.contact_name || c.customer_name, c.customer_name !== c.contact_name ? c.customer_name : null]
    .filter(Boolean).join(' · ')

const GST_RATES = ['0', '5', '12', '18', '28']
const MIN_ROWS = 5

/** The server's checks, so a wrong value is caught as it is typed. */
const plate = (v: string) => v.replace(/[\s-]/g, '').toUpperCase()
const vehicleOk = (v: string) => !v.trim() || /^([A-Z]{2}\d{1,2}[A-Z]{0,3}\d{4}|\d{2}BH\d{4}[A-Z]{1,2})$/.test(plate(v))
const ewayOk = (v: string) => !v.trim() || /^\d{12}$/.test(v.replace(/\s/g, ''))

interface Transport {
  customer_po_number: string
  reverse_charge: boolean
  dispatch_doc_number: string
  transporter_name: string
  vehicle_number: string
  eway_bill_number: string
  lr_number: string
}
const NO_TRANSPORT: Transport = {
  customer_po_number: '', reverse_charge: false, dispatch_doc_number: '', transporter_name: '',
  vehicle_number: '', eway_bill_number: '', lr_number: '',
}

interface BillLine {
  key: string
  item_id: string
  name: string
  hsn_sac: string
  uom: string
  quantity: string
  free: string
  rate: string
  discount: string
  discount2: string
  gst_percent: string
  /** GST compensation cess %, where the line attracts it. */
  cess: string
  /** The sales order line this one was brought in from. */
  orderLine?: string
}

const blankBillLine = (): BillLine => ({
  key: Math.random().toString(36).slice(2), item_id: '', name: '', hsn_sac: '', uom: 'Nos',
  quantity: '1', free: '', rate: '', discount: '', discount2: '', gst_percent: '18', cess: '',
})

/** Round off as it reads on a bill: +0.20 or −0.30. */
const signed = (n: number) => (n > 0 ? '+ ' : n < 0 ? '− ' : '') + Math.abs(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const isFilled = (l: BillLine) => Boolean(l.item_id || l.name.trim())
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
const fmt = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

type DiscMode = 'pct' | 'amt'

/** The rate the server is sent: with "rates include GST" on, the typed rate
 *  is GST-inclusive and the taxable rate is backed out of it. */
const exclusiveRate = (l: BillLine, incl: boolean) =>
  incl ? r2(Number(l.rate || 0) / (1 + Number(l.gst_percent || 0) / 100)) : Number(l.rate || 0)

/** One line's arithmetic, the same as the server's price_line: the first
 *  discount (% or ₹), the second off what that left, then the bill discount,
 *  then GST on what is left. Free units are not charged. */
function billMath(l: BillLine, mode: DiscMode, billPct: number, charge = false, mode2: DiscMode = 'pct', incl = false) {
  const gross = Number(l.quantity || 0) * exclusiveRate(l, incl)
  const d = mode === 'pct' ? Math.min(100, Number(l.discount || 0)) : Number(l.discount || 0)
  const d2 = mode2 === 'pct' ? Math.min(100, Number(l.discount2 || 0)) : Number(l.discount2 || 0)
  const afterFirst = Math.max(0, gross - (mode === 'pct' ? gross * d / 100 : d))
  const afterLine = Math.max(0, afterFirst - (mode2 === 'pct' ? afterFirst * d2 / 100 : d2))
  const after = charge ? afterLine : afterLine - afterLine * billPct / 100
  const taxable = r2(after)
  const tax = r2(taxable * Number(l.gst_percent || 0) / 100)
  return { gross, after, lineDisc: gross - afterLine, billDisc: afterLine - after, taxable, tax, amount: r2(taxable + tax) }
}

/** The bill's rupee discounts shared over the item lines by value — the
 *  server's _bill_shares: rounded to the paisa, the last line taking what
 *  rounding left so the shares add up exactly. */
function shareOut(total: number, values: number[]): number[] {
  const worth = values.reduce((n, v) => n + v, 0)
  if (total <= 0 || worth <= 0) return values.map(() => 0)
  const live = values.map((v, i) => (v > 0 ? i : -1)).filter((i) => i >= 0)
  const out = values.map(() => 0)
  let given = 0
  live.forEach((i, n) => {
    const share = n === live.length - 1 ? r2(total - given) : r2(total * values[i] / worth)
    out[i] = share
    given = r2(given + share)
  })
  return out
}

/** Keep a typed amount to a number with at most two decimals (and under a
 *  ceiling, for percentages). Anything else typed is dropped. */
/** Digits and one decimal point only, with at most `places` decimals; clamped to `max` when given. */
function decimal(raw: string, places: number, max?: number): string {
  let v = raw.replace(/[^\d.]/g, '')
  const dot = v.indexOf('.')
  if (dot >= 0) v = v.slice(0, dot + 1) + v.slice(dot + 1).replace(/\./g, '').slice(0, places)
  if (max !== undefined && Number(v) > max) v = String(max)
  return v
}

function money2(raw: string, max?: number): string {
  let v = raw.replace(/[^\d.]/g, '')
  const dot = v.indexOf('.')
  if (dot >= 0) v = v.slice(0, dot + 1) + v.slice(dot + 1).replace(/\./g, '').slice(0, 2)
  if (max !== undefined && Number(v) > max) v = String(max)
  return v
}

/** Charges a bill can carry. Each is optional and taxed on its own. */
interface Charge { key: string; name: string; amount: string; gst: string }

/** The sale bill — a dense, keyboard-first invoice screen. A header strip
 *  (party, date, bill no., type, salesman, place of supply), the items grid,
 *  and four panels under it: the row's item, discount and charges, the party,
 *  and the totals with Save. Everything else an invoice carries — addresses,
 *  bank, payment reference, delivery date, notes, terms — is one click away
 *  in More details. F3 = party, F2 = item, Ctrl+S = save bill. */
/** A saved invoice back into the bill's fields — for editing a draft, or for
 *  starting a new bill as a copy of any invoice. */
function seedFrom(inv: Invoice, copy: boolean) {
  const n = (v: string | null | undefined) => Number(v ?? 0)
  const items = inv.lines.filter((l) => !l.is_charge)
  const charges: Charge[] = inv.lines.filter((l) => l.is_charge).map((c) => ({
    key: Math.random().toString(36).slice(2), name: c.description,
    amount: String(r2(n(c.rate) * n(c.quantity))), gst: n(c.gst_percent) > 0 ? String(n(c.gst_percent)) : 'none',
  }))
  const discMode: DiscMode = items.some((l) => n(l.discount_amount) > 0) ? 'amt'
    : items.some((l) => n(l.discount_percent) > 0) ? 'pct' : 'amt'
  const discMode2: DiscMode = items.some((l) => n(l.discount2_amount) > 0) ? 'amt' : 'pct'
  const show = (v: number) => (v ? String(v) : '')
  return {
    kind: (inv.kind === 'proforma' ? 'proforma' : 'service') as 'service' | 'proforma',
    customerId: inv.customer_id,
    invoiceDate: copy ? todayISO() : inv.invoice_date,
    billType: (inv.due_date && inv.due_date === inv.invoice_date ? 'cash' : 'credit') as 'credit' | 'cash',
    salespersonId: inv.salesperson_id ?? '',
    place: inv.place_of_supply ?? '',
    dueOverride: copy ? '' : inv.due_date ?? '',
    billing: inv.billing_address ?? '',
    shipTo: inv.shipping_address ? 'other' : 'same',
    shipOther: inv.shipping_address ?? '',
    deliveryDate: copy ? '' : inv.delivery_date ?? '',
    bankId: inv.recipient_bank?.id ?? '',
    storeId: inv.warehouse_id ?? '',
    payRef: inv.payment_ref_standard ? '' : inv.payment_reference ?? '',
    payRefStandard: inv.payment_ref_standard,
    notes: inv.notes ?? '',
    terms: inv.terms ?? '',
    discMode, discMode2,
    billDisc: show(n(inv.bill_discount_percent)),
    billDiscAmt: show(n(inv.bill_discount_amount)),
    addlDisc: show(n(inv.additional_discount)),
    discReason: inv.discount_reason ?? '',
    charges,
    roundOff: n(inv.round_off) !== 0,
    transport: {
      customer_po_number: inv.customer_po_number ?? '', reverse_charge: Boolean(inv.reverse_charge),
      dispatch_doc_number: copy ? '' : inv.dispatch_doc_number ?? '', transporter_name: inv.transporter_name ?? '',
      vehicle_number: copy ? '' : inv.vehicle_number ?? '', eway_bill_number: copy ? '' : inv.eway_bill_number ?? '',
      lr_number: copy ? '' : inv.lr_number ?? '',
    } as Transport,
    lines: [...items.map((l): BillLine => ({
      key: Math.random().toString(36).slice(2), item_id: l.item_id ?? '', name: l.description,
      hsn_sac: l.hsn_sac ?? '', uom: l.uom ?? 'Nos', quantity: String(n(l.quantity)), free: show(n(l.free_qty)),
      rate: String(n(l.rate)),
      discount: show(discMode === 'amt' ? n(l.discount_amount) : n(l.discount_percent)),
      discount2: show(discMode2 === 'amt' ? n(l.discount2_amount) : n(l.discount2_percent)),
      gst_percent: String(n(l.gst_percent)), cess: show(n(l.cess_percent)),
    })), blankBillLine()],
    cessOn: items.some((l) => n(l.cess_percent) > 0),
  }
}

export function ManualInvoice({ onClose, onSaved, inline, onShowAll, invoice, copy }: {
  onClose: () => void
  onSaved: (inv: Invoice) => void
  /** On the Invoices page itself rather than in a dialog. */
  inline?: boolean
  /** The way to the invoice list, in the bill's top bar. */
  onShowAll?: () => void
  /** A draft to edit — or, with ``copy``, any invoice to start a new bill from. */
  invoice?: Invoice | null
  copy?: boolean
}) {
  const items = useItems()
  const customers = useQuery('erp-customers-all', () => erp.customers())
  const settings = useQuery('erp-settings', () => erp.settings())
  const { user } = useAuth()
  const [seed] = useState(() => (invoice ? seedFrom(invoice, Boolean(copy)) : null))
  const editing = Boolean(invoice && !copy)
  const [kind] = useState<'service' | 'proforma'>(seed?.kind ?? 'service')
  const [customerId, setCustomerId] = useState(seed?.customerId ?? '')
  // A walk-in sale has no customer record: the party is "walk-in", with details taken at the counter.
  const [walkinMode, setWalkinMode] = useState(false)
  const [walkin, setWalkin] = useState<Walkin | null>(null)
  const [askWalkin, setAskWalkin] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [invoiceDate, setInvoiceDate] = useState(seed?.invoiceDate ?? todayISO())
  const [billType, setBillType] = useState<'credit' | 'cash'>(seed?.billType ?? 'credit')
  /* The store the stock comes out of. It starts on the store called Main Store, else the default store, else the first. */
  const stores = useQuery('erp-bill-stores', () => erp.warehouses(true))
  const [storeChoice, setStoreChoice] = useState(seed?.storeId ?? '')
  const storeList = stores.data ?? []
  const storeId = storeChoice || (storeList.find((w) => w.name.trim().toLowerCase() === 'main store') ?? storeList.find((w) => w.is_default) ?? storeList[0])?.id || ''
  const storeStock = useQuery(`erp-bill-stock-${storeId}`, () => erp.stock({ warehouse_id: storeId }), { enabled: Boolean(storeId) })
  const [salespersonId, setSalespersonId] = useState(seed ? seed.salespersonId : user?.id ?? '')
  const [place, setPlace] = useState<string | null>(seed ? seed.place : null)
  const [dueOverride, setDueOverride] = useState(seed?.dueOverride ?? '')
  const [more, setMore] = useState(false)
  const [billing, setBilling] = useState<string | null>(seed ? seed.billing : null)
  const [shipTo, setShipTo] = useState(seed?.shipTo ?? 'same')
  const [shipOther, setShipOther] = useState(seed?.shipOther ?? '')
  const [deliveryDate, setDeliveryDate] = useState(seed?.deliveryDate ?? '')
  const [bankId, setBankId] = useState<string | null>(seed ? seed.bankId : null)
  const [payRef, setPayRef] = useState(seed?.payRef ?? '')
  const [payRefStandard, setPayRefStandard] = useState(seed?.payRefStandard ?? true)
  const [notes, setNotes] = useState(seed?.notes ?? '')
  const [terms, setTerms] = useState<string | null>(seed ? seed.terms : null)
  const [lines, setLines] = useState<BillLine[]>(seed?.lines ?? [blankBillLine()])
  /** The customer's sales orders still waiting to be billed, offered once the customer is chosen. */
  const [pendingOrders, setPendingOrders] = useState<SalesOrder[] | null>(null)
  const [againstOrders, setAgainstOrders] = useState<string[]>([])
  const [discMode, setDiscMode] = useState<DiscMode>(seed?.discMode ?? 'amt')
  const [discMode2, setDiscMode2] = useState<DiscMode>(seed?.discMode2 ?? 'pct')
  const [ratesIncl] = useState(false)
  const [cessOn] = useState(seed?.cessOn ?? false)
  // Item list: the name searches the item master and a pick fills HSN, unit,
  // rate and GST. Manual: whatever is typed is the line, filled by hand.
  const [itemMode, setItemMode] = useState<'list' | 'manual'>('list')
  const [billDisc] = useState(seed?.billDisc ?? '')
  const [billDiscAmt] = useState(seed?.billDiscAmt ?? '')
  const [addlDisc] = useState(seed?.addlDisc ?? '')
  const [discReason] = useState(seed?.discReason ?? '')
  const [chargeList] = useState<Charge[]>(seed?.charges ?? [])
  const [roundOff, setRoundOff] = useState(seed?.roundOff ?? true)
  const [transport, setTransport] = useState<Transport>(seed?.transport ?? NO_TRANSPORT)
  const fields = useFieldModes('sale-bill-form', BILL_FIELDS)
  const fm = fields.mode
  const rq = (key: string) => fm(key) === 'mandatory'
  const star = (key: string) => rq(key) ? <b className="pof-req"> *</b> : null
  const setT = <K extends keyof Transport>(k: K, v: Transport[K]) => setTransport((t) => ({ ...t, [k]: v }))
  const transportOk = (fm('vehicle_number') === 'hide' || vehicleOk(transport.vehicle_number)) && (fm('eway_bill_number') === 'hide' || ewayOk(transport.eway_bill_number))
  const [activeKey, setActiveKey] = useState<string | null>(null)
  const [previewing, setPreviewing] = useState(false)
  const customerRef = useRef<HTMLButtonElement>(null)
  const itemRefs = useRef<Record<string, HTMLInputElement | null>>({})
  const { busy, error, run } = useRun()
  const nextNo = useQuery(`erp-inv-next-${kind}-${invoiceDate}`, () => erp.nextInvoiceNumber(kind, invoiceDate))

  // A customer account made from a ledger a moment ago is not in the loaded list yet.
  const [fresh, setFresh] = useState<CustomerAccount[]>([])
  const customer = [...(customers.data ?? []), ...fresh].find((c) => c.customer_id === customerId) ?? null
  const account = customer?.account ?? null
  const sites = (account?.sites ?? []).filter((s) => s.is_active)
  const creditDays = account?.credit_days ?? settings.data?.default_credit_days ?? 30
  const due = dueOverride || (billType === 'cash' ? invoiceDate : addDays(invoiceDate, creditDays))
  const placeOfSupply = place ?? account?.billing_state ?? ''
  const companyState = nextNo.data?.company_state ?? null
  const interstate = Boolean(companyState && placeOfSupply.trim() && placeOfSupply.trim().toLowerCase() !== companyState)
  const billingAddress = billing ?? account?.billing_address ?? ''
  const shippingAddress = shipTo === 'same' ? null
    : shipTo === 'other' ? shipOther || null
      : sites.find((s) => s.id === shipTo)?.address ?? null
  const termsText = terms ?? settings.data?.invoice_terms ?? ''
  const banks = settings.data?.bank_accounts ?? []
  const chosenBankId = bankId ?? banks.find((b) => b.is_default)?.id ?? ''
  const bank = banks.find((b) => b.id === chosenBankId) ?? null
  // Only what the chosen store holds: a stocked item with none there is not offered. Services are not stocked, so stay.
  const heldHere = new Map<string, number>()
  ;(storeStock.data ?? []).filter((r) => r.condition === 'good').forEach((r) => heldHere.set(r.item_id, (heldHere.get(r.item_id) ?? 0) + Number(r.available_qty || 0)))
  const sellable = (items.data ?? []).filter((i) => i.can_be_sold !== false)
    .filter((i) => !storeStock.data || !i.is_stocked || (heldHere.get(i.id) ?? 0) > 0)
    .map((i) => (storeStock.data && i.is_stocked ? { ...i, available_qty: String(heldHere.get(i.id) ?? 0) } : i))
  const codeOf = new Map((items.data ?? []).map((i) => [i.id, i.code]))

  // The grid always ends in one empty row to type into. It lives in state
  // (see withBlank) so its key — and the input in it — survive each keystroke.
  const rows = lines
  const filled = lines.filter(isFilled)
  const billPct = Number(billDisc || 0)
  const preShare = filled.map((l) => billMath(l, discMode, billPct, false, discMode2, ratesIncl))
  // Rupee discounts on the whole bill, shared over the item lines before GST.
  const billAmt = r2(Number(billDiscAmt || 0))
  const addlAmt = r2(Number(addlDisc || 0))
  const itemWorth = r2(preShare.reduce((n, m) => n + m.after, 0))
  const discTooBig = billAmt + addlAmt > itemWorth + 0.001
  const shares = discTooBig ? preShare.map(() => 0) : shareOut(r2(billAmt + addlAmt), preShare.map((m) => m.after))
  const itemMath = preShare.map((m, i) => {
    const taxableLine = r2(Math.max(0, m.after - shares[i]))
    const taxLine = r2(taxableLine * Number(filled[i].gst_percent || 0) / 100)
    const cessLine = cessOn ? r2(taxableLine * Number(filled[i].cess || 0) / 100) : 0
    return { ...m, billDisc: m.billDisc + shares[i], taxable: taxableLine, tax: taxLine, cess: cessLine, amount: r2(taxableLine + taxLine + cessLine) }
  })
  const mathByKey = new Map(filled.map((l, i) => [l.key, itemMath[i]]))
  const charges = chargeList.filter((c) => Number(c.amount || 0) > 0).map((c) => ({
    ...blankBillLine(), key: c.key, name: c.name, rate: String(r2(Number(c.amount))),
    gst_percent: c.gst === 'none' ? '0' : c.gst,
  }))
  const chargeMath = charges.map((c) => billMath(c, 'pct', 0, true))
  const all = [...itemMath, ...chargeMath]
  const gross = itemMath.reduce((n, m) => n + m.gross, 0)
  const discount = itemMath.reduce((n, m) => n + m.lineDisc + m.billDisc, 0)
  const chargesTotal = chargeMath.reduce((n, m) => n + m.taxable, 0)
  const reasonMissing = addlAmt > 0 && !discReason.trim()
  const discOk = !discTooBig && !reasonMissing && billPct <= 100
  const posMissing = fm('place_of_supply') !== 'hide' && (kind === 'service' || rq('place_of_supply')) && !placeOfSupply.trim()
  const cessBad = cessOn && filled.some((l) => Number(l.cess || 0) > 300)
  const taxable = all.reduce((n, m) => n + m.taxable, 0)
  const tax = all.reduce((n, m) => n + m.tax, 0)
  // Cess is charged on item lines only, on the same taxable value as GST.
  const cessTotal = r2(itemMath.reduce((n, m) => n + m.cess, 0))
  const exact = r2(taxable + tax + cessTotal)
  const net = roundOff ? Math.round(exact) : exact
  const rounding = r2(net - exact)
  const qtyTotal = filled.reduce((n, l) => n + Number(l.quantity || 0) + Number(l.free || 0), 0)
  // A field the person made mandatory must be filled in, unless they hid it. The place
  // of supply has its own rule above.
  const emptyField: Record<string, boolean> = {
    invoice_date: !invoiceDate, salesperson_id: !salespersonId, due_date: !due, billing_address: !billingAddress.trim(),
    delivery_date: !deliveryDate, recipient_bank: !chosenBankId, payment_reference: !payRefStandard && !payRef.trim(),
    customer_po_number: !transport.customer_po_number.trim(), dispatch_doc_number: !transport.dispatch_doc_number.trim(),
    transporter_name: !transport.transporter_name.trim(), vehicle_number: !transport.vehicle_number.trim(),
    eway_bill_number: !transport.eway_bill_number.trim(), lr_number: !transport.lr_number.trim(),
    notes: !notes.trim(), terms: !termsText.trim(),
  }
  const missing = Object.keys(emptyField).some((k) => fm(k) === 'mandatory' && emptyField[k])
  const dueBad = fm('due_date') !== 'hide' && due < invoiceDate
  const ready = (Boolean(customerId) || walkinMode) && filled.length > 0 && !dueBad && transportOk && discOk && !posMissing && !cessBad && !missing


  const withBlank = (ls: BillLine[]) => (ls.length && !isFilled(ls[ls.length - 1]) ? ls : [...ls, blankBillLine()])
  function setLine(key: string, patch: Partial<BillLine>) {
    setLines((ls) => withBlank(ls.map((l) => (l.key === key ? { ...l, ...patch } : l))))
  }
  /** Orders of this customer not yet sent or billed. A line already billed or sent is left out of what is pending. */
  async function offerPending(customerId: string, name = '') {
    try {
      // An order made before this customer had a ledger carries the same name on another customer record, so match both.
      const [own, named] = await Promise.all([
        erp.salesOrders({ status: 'pending', customer_id: customerId }),
        name ? erp.salesOrders({ status: 'pending', q: name }) : Promise.resolve([] as SalesOrder[]),
      ])
      const byId = new Map([...own, ...named.filter((o) => o.customer_name.trim().toLowerCase() === name.trim().toLowerCase())].map((o) => [o.id, o]))
      const open = [...byId.values()]
        .map((o) => ({ ...o, lines: o.lines.map((l) => ({ ...l, pending_qty: String((l as { bill_pending_qty?: string }).bill_pending_qty ?? 0) })) }))
        .filter((o) => o.lines.some((l) => Number(l.pending_qty) > 0))
      if (open.length) setPendingOrders(open as unknown as SalesOrder[])
    } catch { /* the bill can be made without them */ }
  }

  /** The loaded lines come in ready to change; the orders they bill show above the items. */
  function bringOrders(picked: PendingLine<SalesOrder & { company?: string | null }>[]) {
    if (!picked.length) return
    const made = picked.map(({ line: l }): BillLine => ({
      ...blankBillLine(), orderLine: l.id, item_id: l.item_id ?? '', name: l.description, hsn_sac: l.hsn_sac ?? '', uom: l.uom ?? 'Nos',
      quantity: String(Number(l.pending_qty)), rate: String(Number(l.rate ?? 0)), discount: discMode === 'pct' && Number(l.discount_percent ?? 0) ? String(Number(l.discount_percent)) : '',
      gst_percent: String(Number(l.gst_percent ?? 0)),
    }))
    setLines((ls) => withBlank([...ls.filter(isFilled), ...made]))
    setAgainstOrders((cur) => [...new Set([...cur, ...picked.map((x) => x.order.number)])])
  }
  const removeLine = (key: string) => setLines((ls) => withBlank(ls.filter((l) => l.key !== key)))

  function payload() {
    const toLine = (l: BillLine, charge = false) => ({
      item_id: l.item_id || null, description: l.name.trim() || '—', hsn_sac: l.hsn_sac || null,
      uom: l.uom || null, quantity: l.quantity || '1', free_qty: charge ? '0' : l.free || '0',
      rate: charge ? l.rate || '0' : String(exclusiveRate(l, ratesIncl)),
      discount_percent: !charge && discMode === 'pct' ? l.discount || '0' : '0',
      discount_amount: !charge && discMode === 'amt' ? l.discount || '0' : '0',
      discount2_percent: !charge && discMode2 === 'pct' ? l.discount2 || '0' : '0',
      discount2_amount: !charge && discMode2 === 'amt' ? l.discount2 || '0' : '0',
      gst_percent: l.gst_percent || '0', is_charge: charge,
      cess_percent: !charge && cessOn ? l.cess || '0' : '0',
      order_line_id: !charge && l.orderLine ? l.orderLine : undefined,
    })
    return {
      kind, customer_id: walkinMode ? null : customerId, walkin_id: walkinMode ? walkin?.id ?? null : null, walkin_bill: walkinMode,
      invoice_date: invoiceDate, due_date: due,
      place_of_supply: placeOfSupply || null, billing_address: billingAddress || null,
      shipping_address: shippingAddress, notes: notes || null, terms: termsText || null,
      salesperson_id: salespersonId || null, delivery_date: deliveryDate || null, warehouse_id: storeId || null,
      recipient_bank_id: chosenBankId || null, payment_ref_standard: payRefStandard,
      payment_reference: payRefStandard ? null : payRef || null,
      bill_discount_percent: billDisc || '0', round_off: roundOff,
      bill_discount_amount: billAmt ? String(billAmt) : '0', additional_discount: addlAmt ? String(addlAmt) : '0',
      discount_reason: addlAmt > 0 ? discReason.trim() : null,
      customer_po_number: transport.customer_po_number.trim() || null, reverse_charge: transport.reverse_charge,
      dispatch_doc_number: transport.dispatch_doc_number.trim() || null,
      transporter_name: transport.transporter_name.trim() || null,
      vehicle_number: transport.vehicle_number.trim() ? plate(transport.vehicle_number) : null,
      eway_bill_number: transport.eway_bill_number.trim() ? transport.eway_bill_number.replace(/\s/g, '') : null,
      lr_number: transport.lr_number.trim() || null,
      lines: [...filled.map((l) => toLine(l)), ...charges.map((c) => toLine(c, true))],
    }
  }
  // Editing a draft saves over it; anything else is a new bill.
  const target = editing ? invoice!.id : undefined
  const saveDraft = () => void run(async () => onSaved(await erp.saveInvoice(payload(), target)))
  // Save bill asks first ("Save the Bill?" with the net amount and profit), saves, then
  // asks whether to print before the form closes.
  const [confirming, setConfirming] = useState(false)
  const [savedBill, setSavedBill] = useState<Invoice | null>(null)
  const [printing, setPrinting] = useState(false)
  // Stock is checked before anything is saved: the bill would be refused at posting anyway, and a draft left
  // behind by a refused bill is clutter.
  const [stockMsg, setStockMsg] = useState<string | null>(null)
  function shortage(): string | null {
    const asked = new Map<string, number>()
    for (const l of filled) if (l.item_id) asked.set(l.item_id, (asked.get(l.item_id) ?? 0) + Number(l.quantity || 0) + Number(l.free || 0))
    const storeName = storeList.find((w) => w.id === storeId)?.name ?? 'the store'
    for (const [id, want] of asked) {
      const it = (items.data ?? []).find((i) => i.id === id)
      if (!it || !it.is_stocked) continue
      // Only what the chosen store holds counts, in good condition.
      const have = (storeStock.data ?? []).filter((r) => r.item_id === id && r.condition === 'good').reduce((t, r) => t + Number(r.available_qty || 0), 0)
      if (storeStock.data && want > have) {
        return `Only ${qtyText(String(have))} ${it.uom} of ${it.name} in ${storeName}, and the bill asks for ${qtyText(String(want))}. Choose another store, lower the quantity, or receive more stock first.`
      }
    }
    return null
  }
  const saveBill = () => {
    const short = shortage()
    setStockMsg(short)
    if (!short) setConfirming(true)
  }
  const doSave = () => void run(async () => {
    const saved = await erp.saveInvoice(payload(), target)
    setConfirming(false)
    try {
      // An already-posted invoice keeps its number and stays posted when it is edited.
      setSavedBill(saved.status === 'posted' ? saved : await erp.postInvoice(saved.id))
    } catch (err) {
      // Refused at posting (stock, credit hold…): do not leave a draft behind that nobody asked for.
      if (!editing) await erp.deleteInvoice(saved.id).catch(() => undefined)
      throw err
    }
  })
  // Profit: what the lines sell for after discount, less the items' standard cost.
  const costOf = new Map((items.data ?? []).map((i) => [i.id, Number(i.standard_cost || 0)]))
  const profit = r2(filled.reduce((n, l, i) => n + itemMath[i].taxable - (costOf.get(l.item_id) ?? 0) * (Number(l.quantity || 0) + Number(l.free || 0)), 0))

  // F3 → party, F2 → item of the current row, Ctrl+S / F10 → save bill,
  // Alt+D → delete the current row.
  const keys = useRef({ ready, busy, saveBill, activeKey, rows, removeLine })
  keys.current = { ready, busy, saveBill, activeKey, rows, removeLine }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = keys.current
      if (((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') || e.key === 'F10') {
        e.preventDefault()
        if (k.ready && !k.busy) k.saveBill()
      } else if (e.altKey && e.key.toLowerCase() === 'd') {
        e.preventDefault()
        const row = k.rows.find((r) => r.key === k.activeKey)
        if (row && isFilled(row)) k.removeLine(row.key)
      } else if (e.key === 'F3') {
        e.preventDefault(); customerRef.current?.click()
      } else if (e.key === 'F2') {
        e.preventDefault()
        const key = k.activeKey ?? k.rows[k.rows.length - 1].key
        itemRefs.current[key]?.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const draft: Invoice = {
    id: 'preview', number: nextNo.data?.number ?? null, kind, customer_id: customerId,
    customer_name: account?.legal_name || customer?.customer_name || 'Select a party',
    gstin: account?.gstin || customer?.crm_gstin || null, billing_address: billingAddress || null,
    shipping_address: shippingAddress, place_of_supply: placeOfSupply || null, sales_order_id: null,
    salesperson_id: salespersonId || null, salesperson_name: null, recipient_bank: bank,
    payment_reference: payRefStandard ? nextNo.data?.number ?? null : payRef || null,
    payment_ref_standard: payRefStandard, delivery_date: deliveryDate || null,
    bill_discount_percent: String(billPct), round_off: String(rounding),
    bill_discount_amount: String(billAmt), additional_discount: String(addlAmt), discount_reason: discReason || null,
    customer_po_number: transport.customer_po_number || null, reverse_charge: transport.reverse_charge,
    dispatch_doc_number: transport.dispatch_doc_number || null, transporter_name: transport.transporter_name || null,
    vehicle_number: transport.vehicle_number ? plate(transport.vehicle_number) : null,
    eway_bill_number: transport.eway_bill_number || null, lr_number: transport.lr_number || null,
    order_number: null, original_invoice_id: null, original_number: null, invoice_date: invoiceDate,
    due_date: due, is_interstate: interstate, sub_total: String(taxable),
    cgst: String(interstate ? 0 : tax / 2), sgst: String(interstate ? 0 : tax / 2), igst: String(interstate ? tax : 0),
    tax_total: String(tax), cess_total: String(cessTotal), grand_total: String(net), amount_received: '0', amount_credited: '0',
    outstanding: String(net), days_overdue: 0, reason: null, notes: notes || null, terms: termsText || null,
    status: 'draft', created_by: '', created_by_name: null, posted_by_name: null, reviewed_by_name: null,
    review_note: null, cancel_reason: null, chain: [], receipts: [], credit_notes: [],
    lines: [...filled, ...charges].map((l, i) => {
      const m = all[i]
      const isCharge = i >= filled.length
      return {
        id: String(i), item_id: l.item_id || null, description: l.name, hsn_sac: l.hsn_sac, uom: l.uom,
        quantity: l.quantity, rate: isCharge ? l.rate : String(exclusiveRate(l, ratesIncl)), gst_percent: l.gst_percent,
        free_qty: isCharge ? '0' : l.free || '0', is_charge: isCharge,
        discount_percent: !isCharge && discMode === 'pct' ? l.discount || '0' : '0',
        discount_amount: !isCharge && discMode === 'amt' ? l.discount || '0' : '0',
        taxable_value: String(m.taxable), tax_amount: String(m.tax), amount: String(m.amount),
        cess_percent: !isCharge && cessOn ? l.cess || '0' : '0', cess_amount: String((m as { cess?: number }).cess ?? 0),
      }
    }),
  }

  /** Enter → next field, Esc → back, through the header and the grid in
   *  reading order (Tab and Shift+Tab do the same natively). A key a field
   *  already used — the item search picking with Enter — is left alone. */
  function onNavKey(e: React.KeyboardEvent<HTMLDivElement>) {
    if (e.defaultPrevented || (e.key !== 'Enter' && e.key !== 'Escape')) return
    const target = e.target as HTMLElement
    if (target.tagName === 'TEXTAREA' || target.tagName === 'BUTTON') return
    const fields = Array.from(e.currentTarget.querySelectorAll<HTMLElement>(
      '.sb-head input, .sb-head select, .sb-grid td input, .sb-grid td select',
    )).filter((el) => !(el as HTMLInputElement).disabled)
    const at = fields.indexOf(target)
    if (at < 0) return
    e.preventDefault()
    fields[e.key === 'Enter' ? Math.min(at + 1, fields.length - 1) : Math.max(at - 1, 0)]?.focus()
  }

  const headNodes: Record<string, ReactNode> = {
    customer: (
      <>
        <label className="sb-f sb-f-name">
          <span>Name</span>
          <button type="button" ref={customerRef} className="sb-party" aria-label="Party" onClick={() => setPickerOpen(true)}
            style={{ textAlign: 'left', width: '100%', font: 'inherit', background: 'transparent', border: 0, padding: 0, cursor: 'pointer' }}>
            {walkinMode ? (walkin ? `Walk-in · ${walkin.name}${walkin.mobile ? ` · ${walkin.mobile}` : ''}` : 'Walk-in Customer')
            : customer ? partyLabel(customer) : <span className="muted-sm">Select party…</span>}
          </button>
        </label>
        {pickerOpen && <PartyPicker customers={customers.data ?? []} onClose={() => setPickerOpen(false)} onPick={(p) => {
          setPickerOpen(false); setPlace(null); setBilling(null); setShipTo('same')
          setTimeout(() => document.querySelector<HTMLInputElement>('.sb-head .sb-f-date input')?.focus(), 60)
          if (p.kind === 'walkin') { setCustomerId(''); setWalkinMode(true); setAskWalkin(true) }
          else if (p.kind === 'customer') { setFresh((f) => [...f, p.customer]); setWalkinMode(false); setWalkin(null); setCustomerId(p.customer.customer_id); void offerPending(p.customer.customer_id, p.customer.customer_name) }
        }} />}
        {pendingOrders && <PendingOrders party={customer?.customer_name ?? ''} orders={pendingOrders} onClose={() => setPendingOrders(null)} onBring={(picked) => { setPendingOrders(null); bringOrders(picked) }} />}
        {askWalkin && <WalkinDetails current={walkin} onClose={() => { setAskWalkin(false); if (!walkin) setWalkinMode(false) }}
          onDone={(w) => { setWalkin(w); setAskWalkin(false) }} />}
      </>
    ),
    invoice_date: fm('invoice_date') !== 'hide' && (
        <label className="sb-f sb-f-date">
          <span>Date{star('invoice_date')}</span>
          <input type="date" value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} onBlur={() => { if (!invoiceDate) setInvoiceDate(todayISO()) }} />
        </label>
    ),
    store: fm('store') !== 'hide' && (
        <label className="sb-f">
          <span>Store{star('store')}</span>
          <select value={storeId} onChange={(e) => setStoreChoice(e.target.value)} aria-label="Store">
            {storeList.length === 0 && <option value="">{stores.loading ? 'Loading…' : 'No store yet'}</option>}
            {storeList.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
        </label>
    ),
    bill_no: fm('bill_no') !== 'hide' && (
        <div className="sb-f sb-f-billno">
          <span>Bill no.</span>
          <em title="The next number in the series — issued when the bill is saved">{nextNo.data?.number ?? '—'}</em>
        </div>
    ),
    bill_type: fm('bill_type') !== 'hide' && (
        <label className="sb-f">
          <span>Type{star('bill_type')}</span>
          <select value={billType} onChange={(e) => { setBillType(e.target.value as 'credit' | 'cash'); setDueOverride('') }}>
            <option value="credit">Credit</option>
            <option value="cash">Cash</option>
          </select>
        </label>
    ),
    salesperson_id: fm('salesperson_id') !== 'hide' && (
        <label className="sb-f">
          <span>Salesman{star('salesperson_id')}</span>
          <OwnerSelect value={salespersonId} onChange={setSalespersonId} placeholder="— None —" />
        </label>
    ),
    place_of_supply: fm('place_of_supply') !== 'hide' && (
        <label className="sb-f">
          <span>Supply{(kind === 'service' || rq('place_of_supply')) && <b className="pof-req"> *</b>}</span>
          <input value={placeOfSupply} onChange={(e) => setPlace(e.target.value)} placeholder="Place of supply (state)" />
        </label>
    ),
    due_date: fm('due_date') !== 'hide' && (
        <label className="sb-f">
          <span>Due{star('due_date')}</span>
          <input type="date" value={due} min={invoiceDate} onChange={(e) => setDueOverride(e.target.value)} />
        </label>
    ),
  }
  const showOrder = ['customer_po_number', 'reverse_charge'].some((k) => fm(k) !== 'hide')
  const moreNodes: Record<string, ReactNode> = {
    billing_address: fm('billing_address') !== 'hide' && (
          <label><span>Billing address{star('billing_address')}</span>
            <textarea rows={2} value={billingAddress} onChange={(e) => setBilling(e.target.value)} placeholder={customer ? 'Billing address' : 'Select a party'} /></label>
    ),
    shipping_address: fm('shipping_address') !== 'hide' && (
          <label><span>Shipping address</span>
            <select value={shipTo} onChange={(e) => setShipTo(e.target.value)}>
              <option value="same">Same as billing address</option>
              {sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              <option value="other">Other address…</option>
            </select>
            {shipTo === 'other' && <textarea rows={1} value={shipOther} onChange={(e) => setShipOther(e.target.value)} placeholder="Delivery address" />}
          </label>
    ),
    delivery_date: fm('delivery_date') !== 'hide' && (
          <label><span>Delivery date{star('delivery_date')}</span>
            <input type="date" value={deliveryDate} onChange={(e) => setDeliveryDate(e.target.value)} /></label>
    ),
    recipient_bank: fm('recipient_bank') !== 'hide' && (
          <label><span>Recipient bank{star('recipient_bank')}</span>
            <select value={chosenBankId} onChange={(e) => setBankId(e.target.value)}>
              <option value="">{banks.length ? 'None' : 'None — add in ERP settings'}</option>
              {banks.map((b) => <option key={b.id} value={b.id}>{b.label || b.bank_name} · ••{b.account_number.slice(-4)}</option>)}
            </select></label>
    ),
    payment_reference: fm('payment_reference') !== 'hide' && (
          <label><span>Payment reference{star('payment_reference')}</span>
            <input value={payRefStandard ? (nextNo.data?.number ?? '') : payRef} disabled={payRefStandard}
              onChange={(e) => setPayRef(e.target.value)} placeholder="e.g. customer PO number" maxLength={60} />
            <span className="sb-check"><input type="checkbox" checked={payRefStandard} onChange={(e) => setPayRefStandard(e.target.checked)} /> Standard communication</span>
          </label>
    ),
    customer_po_number: fm('customer_po_number') !== 'hide' && (
              <label><span>Party Order number{star('customer_po_number')}</span>
                <input value={transport.customer_po_number} maxLength={60} placeholder="e.g. PO-4501-778"
                  onChange={(e) => setT('customer_po_number', e.target.value)} /></label>
    ),
    reverse_charge: fm('reverse_charge') !== 'hide' && (
              <div className="sb-more-field">
                <span>Reverse charge</span>
                <div className="sb-yn" role="radiogroup" aria-label="Reverse charge">
                  {([[false, 'No'], [true, 'Yes']] as const).map(([v, label]) => (
                    <button key={label} type="button" role="radio" aria-checked={transport.reverse_charge === v}
                      className={transport.reverse_charge === v ? 'is-on' : ''} onClick={() => setT('reverse_charge', v)}>{label}</button>
                  ))}
                </div>
              </div>
    ),
    dispatch_doc_number: fm('dispatch_doc_number') !== 'hide' && (
              <label><span>Dispatch doc. no.{star('dispatch_doc_number')}</span>
                <input value={transport.dispatch_doc_number} maxLength={40} placeholder="Delivery challan no."
                  onChange={(e) => setT('dispatch_doc_number', e.target.value)} /></label>
    ),
    transporter_name: fm('transporter_name') !== 'hide' && (
              <label><span>Transporter name{star('transporter_name')}</span>
                <input value={transport.transporter_name} maxLength={120} placeholder="e.g. VRL Logistics"
                  onChange={(e) => setT('transporter_name', e.target.value)} /></label>
    ),
    vehicle_number: fm('vehicle_number') !== 'hide' && (
              <label className={vehicleOk(transport.vehicle_number) ? '' : 'is-bad'}><span>Vehicle no.{star('vehicle_number')}</span>
                <input value={transport.vehicle_number} maxLength={20} placeholder="MH12AB1234" className="sb-mono-in"
                  onChange={(e) => setT('vehicle_number', e.target.value.toUpperCase())} />
                {!vehicleOk(transport.vehicle_number) && <small>Like MH12AB1234</small>}</label>
    ),
    eway_bill_number: fm('eway_bill_number') !== 'hide' && (
              <label className={ewayOk(transport.eway_bill_number) ? '' : 'is-bad'}><span>E-way bill no.{star('eway_bill_number')}</span>
                <input value={transport.eway_bill_number} maxLength={14} placeholder="12 digits" inputMode="numeric" className="sb-mono-in"
                  onChange={(e) => setT('eway_bill_number', e.target.value.replace(/[^\d\s]/g, ''))} />
                {!ewayOk(transport.eway_bill_number) && <small>Must be 12 digits</small>}</label>
    ),
    lr_number: fm('lr_number') !== 'hide' && (
              <label title="LR / transport receipt number"><span>LR / receipt no.{star('lr_number')}</span>
                <input value={transport.lr_number} maxLength={40} placeholder="LR / docket no."
                  onChange={(e) => setT('lr_number', e.target.value)} /></label>
    ),
    notes: fm('notes') !== 'hide' && (
          <label className="sb-more-wide"><span>Notes{star('notes')}</span>
            <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Shown on the invoice — PO reference, delivery note…" /></label>
    ),
    terms: fm('terms') !== 'hide' && (
          <label className="sb-more-wide"><span>Terms &amp; conditions{star('terms')}</span>
            <textarea rows={2} value={termsText} onChange={(e) => setTerms(e.target.value)} placeholder="Payment terms, jurisdiction…" /></label>
    ),
  }

  const bill = (
    <div className={`sb sb-themed${inline ? ' sb-page' : ''}`} onKeyDown={onNavKey}>
      <div className="sb-bar">
        <span className="sb-bar-icon" aria-hidden><IconSheet size={17} /></span>
        <div className="sb-bar-text">
          <h2 className="sb-title">
            {editing ? (invoice?.status === 'posted' ? 'Edit bill' : 'Edit draft bill') : copy ? 'New bill (copy)' : kind === 'proforma' ? 'Proforma bill' : 'Sale bill'}
          </h2>
          <span className="sb-bar-status">
            <i className={editing ? 'is-draft' : 'is-new'} />
            {editing ? (invoice?.status === 'posted' ? `Posted · ${invoice.number}` : 'Draft · not posted') : copy && invoice?.number ? `Copy of ${invoice.number}` : 'New · not saved yet'}
            {filled.length > 0 && <> · {filled.length} line{filled.length === 1 ? '' : 's'}</>}
          </span>
        </div>
        <span className="sb-bar-gap" />
        <FieldSettings defs={BILL_FIELDS} sections={BILL_SECTIONS} modes={fields.modes} order={fields.order}
          onSave={fields.save} onReset={fields.reset} />
        <button type="button" className={`btn btn-sm${more ? ' is-on' : ''}`} onClick={() => setMore((m) => !m)}>
          <IconSliders size={14} /> More details
        </button>
        <button type="button" className="btn btn-sm" disabled={!filled.length} onClick={() => setPreviewing(true)}>
          <IconSheet size={14} /> Preview
        </button>
        {onShowAll && <button type="button" className="btn btn-sm" onClick={onShowAll}><IconFolder size={14} /> All invoices</button>}
      </div>

      <div className="sb-head">
        {fields.orderOf('head').map((key) => <Fragment key={key}>{headNodes[key]}</Fragment>)}
      </div>

      {more && (
        <div className="sb-more">
          {fields.orderOf('more').map((key) => <Fragment key={key}>{moreNodes[key]}</Fragment>)}
          <div className={`sb-more-row sb-more-row-notes${showOrder ? '' : ' no-order'}`}>
            {showOrder && (
              <fieldset className="sb-more-set sb-more-order">
                <legend>Order &amp; tax</legend>
                {fields.orderOf('order').map((key) => <Fragment key={key}>{moreNodes[key]}</Fragment>)}
              </fieldset>
            )}
            {fields.orderOf('notes').map((key) => <Fragment key={key}>{moreNodes[key]}</Fragment>)}
          </div>
        </div>
      )}

      {againstOrders.length > 0 && (
        <div style={{ padding: '4px 0 8px' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '5px 12px', borderRadius: 999, border: '1px solid var(--brand)', background: 'var(--brand-soft)', fontSize: 13 }}>
            Against <b>{againstOrders.join(', ')}</b>
            <button type="button" className="crm-icon-btn" aria-label="Not against these orders" title="Not against these orders"
              onClick={() => { setAgainstOrders([]); setLines((ls) => ls.map((l) => ({ ...l, orderLine: undefined }))) }}>×</button>
          </span>
        </div>
      )}
      {stockMsg && <div style={{ margin: '0 0 10px' }}><ErrorNote>{stockMsg}</ErrorNote></div>}
      <div className="sb-lines-bar">
        <h3>Items</h3>
        <span className="sb-lines-tools">
          <span className="sb-mini-seg" role="radiogroup" aria-label="Item entry">
            {([['list', 'Item list'], ['manual', 'Manual']] as const).map(([m, label]) => (
              <button key={m} type="button" role="radio" aria-checked={itemMode === m}
                className={itemMode === m ? 'is-on' : ''} onClick={() => setItemMode(m)}
                title={m === 'list' ? 'Pick from the item master: HSN, unit, rate and GST come from the item' : 'Type the line yourself, with no item lookup'}>
                {label}
              </button>
            ))}
          </span>
          <label>Discount <span className="sb-mini-seg">
            {(['pct', 'amt'] as const).map((m) => (
              <button key={m} type="button" className={discMode === m ? 'is-on' : ''} onClick={() => setDiscMode(m)}>{m === 'pct' ? '%' : '₹'}</button>
            ))}
          </span></label>
          <label>Discount 2 <span className="sb-mini-seg">
            {(['pct', 'amt'] as const).map((m) => (
              <button key={m} type="button" className={discMode2 === m ? 'is-on' : ''} onClick={() => setDiscMode2(m)}>{m === 'pct' ? '%' : '₹'}</button>
            ))}
          </span></label>
        </span>
      </div>

      <div className="sb-grid">
        <table>
          <thead>
            <tr>
              <th className="sb-c-sr">Sr</th>
              <th className="sb-c-item">
                Item name
                <span className="sb-mini-seg" role="radiogroup" aria-label="Item entry">
                  {([['list', 'Item list'], ['manual', 'Manual']] as const).map(([m, label]) => (
                    <button key={m} type="button" role="radio" aria-checked={itemMode === m}
                      className={itemMode === m ? 'is-on' : ''} onClick={() => setItemMode(m)}
                      title={m === 'list' ? 'Pick from the item master — HSN, unit, rate and GST come from the item' : 'Type the line yourself — no item lookup'}>
                      {label}
                    </button>
                  ))}
                </span>
              </th>
              <th className="sb-c-hsn">HSN/SAC</th>
              <th className="sb-c-qty">Qty</th>
              <th className="sb-c-free">Free</th>
              <th className="sb-c-unit">Unit</th>
              <th className="sb-c-rate">Rate</th>
              <th className="sb-c-dis">
                Dis
                <span className="sb-mini-seg">
                  {(['pct', 'amt'] as const).map((m) => (
                    <button key={m} type="button" className={discMode === m ? 'is-on' : ''} onClick={() => setDiscMode(m)}>{m === 'pct' ? '%' : '₹'}</button>
                  ))}
                </span>
              </th>
              <th className="sb-c-dis">
                Dis 2
                <span className="sb-mini-seg">
                  {(['pct', 'amt'] as const).map((m) => (
                    <button key={m} type="button" className={discMode2 === m ? 'is-on' : ''} onClick={() => setDiscMode2(m)}>{m === 'pct' ? '%' : '₹'}</button>
                  ))}
                </span>
              </th>
              <th className="sb-c-gst">GST %</th>
              {cessOn && <th className="sb-c-cess">Cess %</th>}
              <th className="sb-c-amt">Amount</th>
              <th className="sb-c-x" aria-label="Remove" />
            </tr>
          </thead>
          <tbody>
            {rows.map((l, i) => {
              const m = isFilled(l) ? mathByKey.get(l.key) ?? billMath(l, discMode, billPct, false, discMode2, ratesIncl) : null
              return (
                <tr key={l.key} className={l.key === activeKey ? 'is-active' : ''} onFocusCapture={() => setActiveKey(l.key)}>
                  <td className="sb-c-sr" data-label="Sr">{i + 1}</td>
                  <td className="sb-c-item" data-label="Item name">
                    <ItemPicker value={l.name} items={sellable} manual={itemMode === 'manual'}
                      inputRef={(el) => { itemRefs.current[l.key] = el }}
                      onText={(name) => setLine(l.key, { name, item_id: '' })}
                      onPick={(it) => setLine(l.key, {
                        item_id: it.id, name: it.name, hsn_sac: it.hsn_sac ?? '', uom: it.uom,
                        rate: String(Number(it.sale_price)), gst_percent: String(Number(it.gst_percent)),
                      })} />
                    {l.item_id && codeOf.get(l.item_id) && <span className="sb-code">{codeOf.get(l.item_id)}</span>}
                  </td>
                  <td className="sb-c-hsn" data-label="HSN / SAC"><input placeholder="8471" value={l.hsn_sac} inputMode="numeric" maxLength={8} onChange={(e) => setLine(l.key, { hsn_sac: e.target.value.replace(/\D/g, '').slice(0, 8) })} /></td>
                  <td className="sb-c-qty" data-label="Qty"><input placeholder="1" inputMode="decimal" value={isFilled(l) ? l.quantity : ''} onChange={(e) => setLine(l.key, { quantity: decimal(e.target.value, 3) })} /></td>
                  <td className="sb-c-free" data-label="Free"><input placeholder="0" inputMode="decimal" value={l.free} onChange={(e) => setLine(l.key, { free: decimal(e.target.value, 3) })} /></td>
                  <td className="sb-c-unit" data-label="Unit"><input placeholder="e.g. Nos" value={isFilled(l) ? l.uom : ''} onChange={(e) => setLine(l.key, { uom: e.target.value })} /></td>
                  <td className="sb-c-rate" data-label="Rate"><input inputMode="decimal" value={l.rate} placeholder={isFilled(l) ? '0' : ''} onChange={(e) => setLine(l.key, { rate: decimal(e.target.value, 2) })} /></td>
                  <td className="sb-c-dis sb-c-dis1" data-label={`Discount ${discMode === "pct" ? "%" : "₹"}`}><input inputMode="decimal" value={l.discount} placeholder={isFilled(l) ? '0' : ''} onChange={(e) => setLine(l.key, { discount: decimal(e.target.value, 2, discMode === 'pct' ? 100 : (Number(l.quantity || 0) * Number(l.rate || 0) || undefined)) })} /></td>
                  <td className="sb-c-dis" data-label={`Discount 2 ${discMode2 === "pct" ? "%" : "₹"}`}><input inputMode="decimal" value={l.discount2} placeholder={isFilled(l) ? '0' : ''} onChange={(e) => setLine(l.key, { discount2: decimal(e.target.value, 2, discMode2 === 'pct' ? 100 : (Number(l.quantity || 0) * Number(l.rate || 0) || undefined)) })} /></td>
                  <td className="sb-c-gst" data-label="GST %">
                    {isFilled(l) ? (
                      <select value={l.gst_percent} onChange={(e) => setLine(l.key, { gst_percent: e.target.value })}>
                        {!GST_RATES.includes(l.gst_percent) && <option value={l.gst_percent}>{l.gst_percent}%</option>}
                        {GST_RATES.map((r) => <option key={r} value={r}>{r}%</option>)}
                      </select>
                    ) : null}
                  </td>
                  {cessOn && (
                    <td className="sb-c-cess" data-label="Cess %">
                      <input type="number" data-spin min={0} step="any" value={l.cess} placeholder={isFilled(l) ? '0' : ''} aria-label="Cess %"
                        onChange={(e) => setLine(l.key, { cess: money2(e.target.value, 300) })} />
                    </td>
                  )}
                  <td className="sb-c-amt" data-label="Amount">{m ? fmt(m.amount) : ''}</td>
                  <td className="sb-c-x">
                    {isFilled(l) && <button type="button" className="sb-del" title="Remove line" aria-label="Remove line" onClick={() => removeLine(l.key)}><IconTrash size={17} /></button>}
                  </td>
                </tr>
              )
            })}
            {filled.length === 0 && (
              <tr className="sb-hint"><td className="sb-c-sr" /><td colSpan={cessOn ? 12 : 11}>
                <b>Start the bill:</b> type an item name or code in row 1 and pick it — HSN, unit, rate and GST fill in.
                Switch to <b>Manual</b> for a line that is not in the item list.
              </td></tr>
            )}
            {Array.from({ length: Math.max(0, MIN_ROWS - rows.length - (filled.length === 0 ? 1 : 0)) }, (_, i) => (
              <tr key={`pad-${i}`} className="sb-pad"><td className="sb-c-sr" /><td colSpan={cessOn ? 12 : 11} /></tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="sb-foot">
        <section className="sb-panel">
          <h4><IconUser size={12} /> Party</h4>
          <dl>
            <dt>Name</dt><dd>{customer ? <>{customer.contact_name || customer.customer_name}{customer.customer_name !== customer.contact_name && <small> · {account?.legal_name || customer.customer_name}</small>}</> : '—'}</dd>
            <dt>GSTIN</dt><dd className="sb-mono">{customer ? account?.gstin || customer.crm_gstin || 'Unregistered' : '—'}</dd>
            <dt>Outstanding</dt>
            <dd className={customer && Number(customer.overdue) > 0 ? 'is-bad' : ''}>
              {customer ? <>{rupees(customer.outstanding)}{Number(customer.overdue) > 0 && <small> · {rupees(customer.overdue)} overdue</small>}</> : '—'}
            </dd>
            <dt>Credit</dt><dd>{customer ? `${Number(account?.credit_limit ?? 0) > 0 ? rupees(account!.credit_limit) : 'No limit'} · ${creditDays} days` : '—'}</dd>
            <dt>Supply</dt><dd>{placeOfSupply ? (interstate ? 'Inter-state (IGST)' : 'Intra-state (CGST + SGST)') : '—'}</dd>
          </dl>
          {account?.credit_hold && <p className="sb-warn">On credit hold{account.hold_reason ? ` — ${account.hold_reason}` : ''}</p>}
        </section>

        <section className="sb-panel sb-totals">
          <div className="sb-tot">
            <dl>
              <dt>Items / Qty</dt><dd>{filled.length} / {qtyText(String(qtyTotal))}</dd>
              <dt>Gross</dt><dd>{fmt(gross)}</dd>
              <dt>Discount</dt><dd className={discount > 0 ? 'is-minus' : ''}>{discount > 0 ? `− ${fmt(discount)}` : fmt(0)}</dd>
              <dt>Charges</dt><dd>{fmt(chargesTotal)}</dd>
            </dl>
            <dl>
              <dt>Taxable</dt><dd>{fmt(taxable)}</dd>
              {interstate
                ? <><dt>IGST</dt><dd>{fmt(tax)}</dd></>
                : <><dt>CGST</dt><dd>{fmt(r2(tax / 2))}</dd><dt>SGST</dt><dd>{fmt(r2(tax - r2(tax / 2)))}</dd></>}
              {(cessOn || cessTotal > 0) && <><dt>Cess</dt><dd>{fmt(cessTotal)}</dd></>}
              <dt className="sb-tot-strong">Total GST</dt><dd className="sb-tot-strong">{fmt(r2(tax + cessTotal))}</dd>
              <dt><label className="sb-check"><input type="checkbox" checked={roundOff} onChange={(e) => setRoundOff(e.target.checked)} /> Round off</label></dt>
              <dd className={rounding ? 'sb-tot-round' : ''}>{signed(rounding)}</dd>
            </dl>
          </div>
          <div className="sb-net"><span>Net amount</span><b>{rupees(net)}</b></div>
          <p className="sb-words" title={amountInWords(net)}>{amountInWords(net)}</p>
          <p className="sb-taxnote">
            {interstate ? 'Inter-state supply — IGST' : 'Intra-state supply — CGST + SGST'}
            {companyState && placeOfSupply ? ` (${placeOfSupply} ${interstate ? '≠' : '='} company state)` : ''}
          </p>
          {!companyState && <p className="sb-warn">Company state is not set — GST is treated as intra-state. Set it in Settings → Company.</p>}
          {posMissing && <p className="error sb-error">Enter the place of supply — GST depends on it.</p>}
          {missing && <p className="error sb-error">Fill in the fields marked <b className="lf-req">*</b></p>}
          {cessBad && <p className="error sb-error">A cess rate cannot be above 300%.</p>}
          {error && <p className="error sb-error">{error}</p>}
          {!transportOk && <p className="error sb-error">Check the vehicle / e-way bill number in More details.</p>}
          {/* Why the buttons are greyed out, so a disabled Save bill is never a mystery. */}
          {!(customerId || walkinMode) ? <p className="sb-warn">Choose the party first (F3) to save the bill.</p>
            : filled.length === 0 ? <p className="sb-warn">Add at least one item to save the bill.</p>
            : dueBad ? <p className="sb-warn">The due date cannot be before the bill date.</p>
            : !discOk ? <p className="sb-warn">Check the discounts: one is above its limit, or its reason is missing.</p> : null}
          <div className="sb-save">
            <button type="button" className="btn" disabled={busy || !ready} onClick={saveDraft}>Save draft</button>
            {!inline && <button type="button" className="btn" onClick={onClose}>Cancel</button>}
            <button type="button" className="btn sb-save-btn" disabled={busy || !ready} onClick={saveBill}
              title="Save and post — the bill gets its number now">
              {busy ? 'Saving…' : 'Save bill'} <kbd>Ctrl+S</kbd>
            </button>
          </div>
        </section>
      </div>

      {/* Preview is the print layout itself — what the customer will get —
          marked DRAFT until the bill is saved. */}
      {previewing && <InvoicePrint inv={draft} onClose={() => setPreviewing(false)} />}
      {confirming && (
        <AskBox title="Save the Bill?" busy={busy} error={error} yes="Yes, Save" onYes={doSave} onNo={() => setConfirming(false)}>
          <div className="sb-ask-row"><span>Net Amount</span><b>{rupees(net)}</b></div>
          <div className="sb-ask-row"><span>Profit</span><b>{rupees(profit)}</b></div>
        </AskBox>
      )}
      {savedBill && !printing && (
        <AskBox title={`Bill ${savedBill.number ?? ''} saved`} sub={`${rupees(savedBill.grand_total)} · Print it now?`} yes="Yes" onYes={() => setPrinting(true)} onNo={() => onSaved(savedBill)} />
      )}
      {savedBill && printing && <InvoicePrint inv={savedBill} onClose={() => onSaved(savedBill)} />}
    </div>
  )

  if (inline) return bill
  return (
    <Dialog wide title={editing ? 'Edit draft bill' : copy ? 'New bill (copy)' : kind === 'proforma' ? 'New proforma bill' : 'New sale bill'} onClose={onClose}>
      {bill}
    </Dialog>
  )
}

/** Item name cell: type to search items by code or name, arrows and Enter to
 *  pick; anything typed that is not an item stays as free text. */
function ItemPicker({ value, items, onText, onPick, inputRef, manual }: {
  value: string
  items: Item[]
  onText: (text: string) => void
  onPick: (item: Item) => void
  inputRef: (el: HTMLInputElement | null) => void
  /** Manual entry: plain text, no lookup. */
  manual?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [hi, setHi] = useState(0)
  const q = value.trim().toLowerCase()
  const matches = manual ? [] : (q ? items.filter((i) => i.name.toLowerCase().includes(q) || i.code.toLowerCase().includes(q)) : items).slice(0, 8)
  function pick(item: Item) { onPick(item); setOpen(false) }
  return (
    <div className="sb-pick">
      <input ref={inputRef} value={value} placeholder={manual ? 'Type item / service description…' : 'Type item name or code…'}
        onChange={(e) => { onText(e.target.value); setOpen(true); setHi(0) }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 120)}
        onKeyDown={(e) => {
          if (!open || matches.length === 0) return
          if (e.key === 'ArrowDown') { e.preventDefault(); setHi((h) => Math.min(h + 1, matches.length - 1)) }
          if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)) }
          if (e.key === 'Enter') { e.preventDefault(); pick(matches[hi]) }
          if (e.key === 'Escape') setOpen(false)
        }} />
      {open && matches.length > 0 && (
        <ul className="sb-pick-list" role="listbox">
          {matches.map((it, i) => (
            <li key={it.id} role="option" aria-selected={i === hi} className={i === hi ? 'is-hi' : ''}
              onMouseDown={(e) => { e.preventDefault(); pick(it) }} onMouseEnter={() => setHi(i)}>
              <span><b>{it.name}</b><small>{it.code}{it.hsn_sac ? ` · HSN ${it.hsn_sac}` : ''}</small></span>
              <span className="sb-pick-meta">
                {rupees(it.sale_price)}
                <small>{it.is_stocked ? `${qtyText(it.available_qty)} ${it.uom}` : it.item_type}</small>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** Print straight from the list: load the full invoice, then the sheet. */
export function PrintById({ id, onClose }: { id: string; onClose: () => void }) {
  const q = useQuery(`erp-invoice-${id}`, () => erp.invoice(id))
  if (q.error) return <Dialog title="Print" onClose={onClose}><div style={{ padding: 20 }}><ErrorNote>{erpError(q.cause, 'Could not load the invoice')}</ErrorNote></div></Dialog>
  if (!q.data) return null
  return <InvoicePrint inv={q.data} onClose={onClose} />
}

/** "10% + ₹100.00" — the bill discount as it was given, or null. */
function billDiscText(inv: Invoice): string | null {
  const pct = Number(inv.bill_discount_percent ?? 0)
  const amt = Number(inv.bill_discount_amount ?? 0)
  if (!pct && !amt) return null
  return [pct ? `${pct}%` : '', amt ? `− ${rupees(amt)}` : ''].filter(Boolean).join(' · ')
}

/** The invoice as a document — what the customer receives. */
function InvoiceDocument({ inv }: { inv: Invoice }) {
  const isTax = ['product', 'service', 'milestone'].includes(inv.kind)
  const discounted = inv.lines.some((l) => Number(l.discount_percent ?? 0) > 0 || Number(l.discount_amount ?? 0) > 0)
  return (
    <article className="inv-sheet inv-doc">
      <header className="inv-top">
        <div>
          <h2 className="inv-title">{INV_TITLE[inv.kind] ?? 'Invoice'}</h2>
          <ErpState value={inv.status} />
        </div>
        <dl className="inv-number">
          <dt>{inv.kind === 'credit_note' ? 'Credit note no.' : 'Invoice no.'}</dt>
          <dd>{inv.number ? <span className="inv-no">{inv.number}</span> : <span className="inv-pending">Assigned on posting</span>}</dd>
        </dl>
      </header>

      <div className="inv-parties">
        <div className="inv-billto">
          <span className="inv-cap">Bill to</span>
          <div className="inv-party">
            <b>{inv.customer_name}</b>
            {inv.billing_address && <span>{inv.billing_address}</span>}
            <span>GSTIN <span className="inv-mono">{inv.gstin || 'Unregistered'}</span></span>
          </div>
          {inv.shipping_address && (
            <div className="inv-party inv-shipto">
              <span className="inv-cap">Ship to</span>
              <span>{inv.shipping_address}</span>
            </div>
          )}
        </div>
        <dl className="inv-facts">
          <div><dt>Invoice date</dt><dd><DateText iso={inv.invoice_date} /></dd></div>
          <div><dt>Due date</dt><dd className={inv.days_overdue > 0 ? 'is-late' : ''}><DateText iso={inv.due_date} />{inv.days_overdue > 0 ? ` · ${inv.days_overdue}d overdue` : ''}</dd></div>
          <div><dt>Place of supply</dt><dd>{inv.place_of_supply || '—'}</dd></div>
          {inv.order_number && <div><dt>Sales order</dt><dd>{inv.order_number}</dd></div>}
          {inv.delivery_date && <div><dt>Delivery date</dt><dd><DateText iso={inv.delivery_date} /></dd></div>}
          {inv.customer_po_number && <div><dt>Party Order</dt><dd>{inv.customer_po_number}</dd></div>}
          {inv.reverse_charge && <div><dt>Reverse charge</dt><dd>Yes</dd></div>}
          {inv.salesperson_name && <div><dt>Salesperson</dt><dd>{inv.salesperson_name}</dd></div>}
        </dl>
      </div>

      {(inv.dispatch_doc_number || inv.transporter_name || inv.vehicle_number || inv.eway_bill_number || inv.lr_number) && (
        <dl className="inv-transport">
          {inv.dispatch_doc_number && <div><dt>Dispatch doc.</dt><dd>{inv.dispatch_doc_number}</dd></div>}
          {inv.transporter_name && <div><dt>Transporter</dt><dd>{inv.transporter_name}</dd></div>}
          {inv.vehicle_number && <div><dt>Vehicle</dt><dd className="inv-mono">{inv.vehicle_number}</dd></div>}
          {inv.eway_bill_number && <div><dt>E-way bill</dt><dd className="inv-mono">{inv.eway_bill_number}</dd></div>}
          {inv.lr_number && <div><dt>LR no.</dt><dd>{inv.lr_number}</dd></div>}
        </dl>
      )}
      <div className="table-wrap inv-table">
        <table>
          <thead>
            <tr><th>#</th><th>Item &amp; description</th><th>HSN/SAC</th><th className="crm-num">Qty</th><th className="crm-num">Rate</th>
              {discounted && <th className="crm-num">Disc.</th>}
              <th className="crm-num">Taxable</th><th className="crm-num">GST</th><th className="crm-num">Amount</th></tr>
          </thead>
          <tbody>
            {inv.lines.map((l, i) => (
              <tr key={l.id}>
                <td className="inv-idx">{i + 1}</td>
                <td>{l.item_code && <span className="crm-code">{l.item_code}</span>} {l.description}</td>
                <td className="inv-mono">{l.hsn_sac || '—'}</td>
                <td className="crm-num">{qtyText(l.quantity)} {l.uom}{Number(l.free_qty ?? 0) > 0 && <small className="inv-free"> + {qtyText(l.free_qty!)} free</small>}</td>
                <td className="crm-num">{rupees(l.rate)}</td>
                {discounted && <td className="crm-num">{Number(l.discount_percent ?? 0) ? `${Number(l.discount_percent)}%` : Number(l.discount_amount ?? 0) ? rupees(l.discount_amount) : '—'}</td>}
                <td className="crm-num">{rupees(l.taxable_value)}</td>
                <td className="crm-num">{Number(l.gst_percent ?? 0)}%</td>
                <td className="crm-num">{rupees(l.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="inv-bottom">
        <div className="inv-notes">
          {(inv.recipient_bank || inv.payment_reference) && (
            <div className="inv-pay">
              <span className="inv-cap">Payment details</span>
              {inv.recipient_bank && (
                <dl>
                  <dt>Bank</dt><dd>{inv.recipient_bank.bank_name}{inv.recipient_bank.branch ? `, ${inv.recipient_bank.branch}` : ''}</dd>
                  {inv.recipient_bank.account_name && <><dt>A/c name</dt><dd>{inv.recipient_bank.account_name}</dd></>}
                  <dt>A/c no.</dt><dd className="inv-mono">{inv.recipient_bank.account_number}</dd>
                  {inv.recipient_bank.ifsc && <><dt>IFSC</dt><dd className="inv-mono">{inv.recipient_bank.ifsc}</dd></>}
                  {inv.recipient_bank.upi_id && <><dt>UPI</dt><dd>{inv.recipient_bank.upi_id}</dd></>}
                </dl>
              )}
              {inv.payment_reference && <p>Please quote <b className="inv-mono">{inv.payment_reference}</b> as the payment reference.</p>}
            </div>
          )}
          {inv.notes && <div><span className="inv-cap">Notes</span><p>{inv.notes}</p></div>}
          {inv.terms && <div><span className="inv-cap">Terms &amp; conditions</span><p>{inv.terms}</p></div>}
          <p className="inv-words"><span className="inv-cap">Amount in words</span>{amountInWords(Number(inv.grand_total))}</p>
        </div>
        <div className="inv-totals">
          {billDiscText(inv) && <div className="inv-disc"><span>Bill discount</span><span>{billDiscText(inv)}</span></div>}
          {Number(inv.additional_discount ?? 0) > 0 && (
            <div className="inv-disc"><span>Additional discount{inv.discount_reason ? ` (${inv.discount_reason})` : ''}</span><span>− {rupees(inv.additional_discount)}</span></div>
          )}
          <div><span>Taxable amount</span><span>{rupees(inv.sub_total)}</span></div>
          {inv.is_interstate
            ? <div><span>IGST</span><span>{rupees(inv.igst)}</span></div>
            : <><div><span>CGST</span><span>{rupees(inv.cgst)}</span></div><div><span>SGST</span><span>{rupees(inv.sgst)}</span></div></>}
          {Number(inv.round_off ?? 0) !== 0 && <div><span>Round off</span><span>{rupees(inv.round_off)}</span></div>}
          {Number(inv.cess_total ?? 0) > 0 && <div><span>Cess</span><span>{rupees(inv.cess_total)}</span></div>}
          <div><span>Total GST</span><span>{rupees(Number(inv.tax_total) + Number(inv.cess_total ?? 0))}</span></div>
          <div className="inv-grand"><span>Total</span><span>{rupees(inv.grand_total)}</span></div>
          {isTax && inv.status === 'posted' && <>
            {Number(inv.amount_received) > 0 && <div><span>Received</span><span>− {rupees(inv.amount_received)}</span></div>}
            {Number(inv.amount_credited) > 0 && <div><span>Credited</span><span>− {rupees(inv.amount_credited)}</span></div>}
            <div className={`inv-due${Number(inv.outstanding) > 0 ? '' : ' is-paid'}`}>
              <span>{Number(inv.outstanding) > 0 ? 'Balance due' : 'Paid in full'}</span><span>{rupees(inv.outstanding)}</span>
            </div>
          </>}
        </div>
      </div>
      {inv.created_by_name && (
        <footer className="inv-sign">
          Drafted by {inv.created_by_name}{(inv.posted_by_name ?? inv.reviewed_by_name) ? ` · Posted by ${inv.posted_by_name ?? inv.reviewed_by_name}` : ''}
        </footer>
      )}
    </article>
  )
}

/** "Rupees Twelve Thousand Three Hundred Only" — the Indian system, lakh and crore. */
function amountInWords(amount: number): string {
  const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve',
    'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen']
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety']
  const two = (n: number) => (n < 20 ? ones[n] : `${tens[Math.floor(n / 10)]}${n % 10 ? ` ${ones[n % 10]}` : ''}`)
  const three = (n: number) => [n >= 100 ? `${ones[Math.floor(n / 100)]} Hundred` : '', n % 100 ? two(n % 100) : ''].filter(Boolean).join(' ')
  const words = (n: number): string => {
    if (n === 0) return 'Zero'
    const parts: string[] = []
    const crore = Math.floor(n / 1e7)
    if (crore) parts.push(`${words(crore)} Crore`)
    const lakh = Math.floor((n % 1e7) / 1e5)
    if (lakh) parts.push(`${two(lakh)} Lakh`)
    const thousand = Math.floor((n % 1e5) / 1e3)
    if (thousand) parts.push(`${two(thousand)} Thousand`)
    if (n % 1e3) parts.push(three(n % 1e3))
    return parts.join(' ')
  }
  const safe = Math.max(0, Math.round((Number.isFinite(amount) ? amount : 0) * 100))
  const rupeesPart = Math.floor(safe / 100)
  const paise = safe % 100
  return `Rupees ${words(rupeesPart)}${paise ? ` and ${two(paise)} Paise` : ''} Only`
}

/** One invoice, opened over the page in the centre: a toolbar with every
 *  action across the top, the invoice itself on the left, and its money —
 *  balance, payments, credit notes, who did what — down the right. */
export function InvoiceDrawer({ id, onOpen, onClose, onChanged }: { id: string; onOpen: (id: string) => void; onClose: () => void; onChanged: () => void }) {
  const { can } = useAccess()
  const { user } = useAuth()
  const q = useQuery(`erp-invoice-${id}`, () => erp.invoice(id))
  const { busy, error, run } = useRun(() => { q.reload(); onChanged() })
  const [prompt, setPrompt] = useState<null | { title: string; hint?: string; act: (r: string) => Promise<unknown> }>(null)
  const [reversing, setReversing] = useState<InvoiceReceipt | null>(null)
  const [correcting, setCorrecting] = useState<InvoiceReceipt | null>(null)
  const [trail, setTrail] = useState<string | null>(null)
  const [paying, setPaying] = useState(false)
  const [crediting, setCrediting] = useState(false)
  const [printing, setPrinting] = useState(false)
  const [editing, setEditing] = useState<'edit' | 'copy' | null>(null)
  const nested = Boolean(prompt || paying || crediting || printing || editing)

  // Esc closes the view — unless a dialog opened from it is on top.
  const nestedRef = useRef(nested)
  nestedRef.current = nested
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !nestedRef.current) onClose() }
    window.addEventListener('keydown', onKey)
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = previous }
  }, [onClose])

  const inv = q.data
  const biller = can('can_manage_billing')
  const approver = can('can_approve_billing')
  const admin = canAdminister(user)
  const siblings = useQuery('erp-inv-invoice-', () => erp.invoices({ kind: 'invoice' }))

  let body: ReactNode = <Loading />
  let tools: ReactNode = null
  let ident: ReactNode = <h2 className="ivv-no">Invoice</h2>
  if (inv) {
    const isTax = ['product', 'service', 'milestone'].includes(inv.kind)
    const draft = inv.status === 'draft'
    const st = payState(inv)
    const paidIn = Number(inv.amount_received) + Number(inv.amount_credited)
    const cancellable = inv.status === 'posted' && isTax && approver
    ident = (
      <>
        <span className="ivv-kind">{INV_TITLE[inv.kind] ?? 'Invoice'}</span>
        <h2 className="ivv-no">
          {inv.number ?? 'Draft'}
          <span className={`ivl-state is-${st}`}><i aria-hidden />{PAY_LABEL[st]}</span>
        </h2>
        <span className="ivv-sub">{inv.customer_name} · <DateText iso={inv.invoice_date} /> · {rupees(inv.grand_total)}</span>
      </>
    )
    tools = (
      <>
        <button className="btn btn-sm" onClick={() => setPrinting(true)}><IconPrinter size={14} /> Print</button>
        <button className="btn btn-sm" disabled={busy} onClick={() => void run(() => downloadInvoicePdf(inv), 'The PDF could not be made')}>
          <IconDownload size={14} /> PDF
        </button>
        {biller && inv.kind !== 'credit_note' && <button className="btn btn-sm" onClick={() => setEditing('copy')}><IconPlus size={14} /> Duplicate</button>}
        {biller && editableKinds.includes(inv.kind) && (draft || (inv.status === 'posted' && paidIn === 0)) && <button className="btn btn-sm" onClick={() => setEditing('edit')}><IconEdit size={14} /> Edit</button>}

        {cancellable && (
          <button className="btn btn-sm ivv-danger" disabled={paidIn > 0}
            title={paidIn > 0 ? 'Money is received against it — raise a credit note instead' : 'A posted invoice is cancelled, not deleted — its number stays in the series'}
            onClick={() => setPrompt({ title: `Cancel ${inv.number}`, hint: 'The invoice stays on record marked Cancelled, and stops counting as owed.', act: (r) => erp.cancelInvoice(inv.id, r) })}>
            <IconClose size={14} /> Cancel invoice
          </button>
        )}
        {inv.status === 'cancelled' && isTax && approver && (
          <button className="btn btn-sm" disabled={busy} title="Put this invoice back as posted, with its number"
            onClick={() => void run(async () => { await erp.uncancelInvoice(inv.id); q.reload(); onChanged() }, 'The invoice could not be brought back')}>
            <IconReturn size={14} /> Uncancel
          </button>
        )}
        {inv.kind !== 'credit_note' && (() => {
          const block = deleteBlock(inv, biller, admin)
          return (
            <button className="btn btn-sm ivv-danger" disabled={Boolean(block) || busy} title={block ?? 'Delete'}
              onClick={() => {
                const sure = draft
                  ? window.confirm('Delete this draft? It has no number yet and cannot be recovered.')
                  : confirmDeleteIssued(inv, isLatestNumber(inv, siblings.data ?? []))
                if (sure) void run(async () => { await erp.deleteInvoice(inv.id); onClose() })
              }}>
              <IconTrash size={14} /> Delete
            </button>
          )
        })()}
        <span className="ivv-sep" />
        {inv.status === 'submitted' && inv.kind === 'credit_note' && inv.created_by !== user?.id && (
          <DecideBar onDecide={async (a, n) => { await erp.decideCreditNote(inv.id, a, n); q.reload(); onChanged() }} />
        )}
        {draft && biller && (
          <button className="btn btn-sm btn-primary" disabled={busy} onClick={() => void run(() => erp.postInvoice(inv.id))}><IconCheck size={14} /> Post &amp; number</button>
        )}
      </>
    )
    body = (
      <>
        {error && <div className="ivv-note"><ErrorNote>{error}</ErrorNote></div>}
        {inv.cancel_reason && <div className="ivv-note"><Note>Cancelled: {inv.cancel_reason}</Note></div>}
        {inv.review_note && <div className="ivv-note"><Note>{inv.review_note}</Note></div>}
        {inv.original_invoice_id && <div className="ivv-note"><Note tone="ok">Credit against <a href="#" onClick={(e) => { e.preventDefault(); onOpen(inv.original_invoice_id!) }}>{inv.original_number}</a>{inv.reason ? ` — ${inv.reason}` : ''}</Note></div>}
        {draft && <div className="ivv-note"><Note>This is a draft — it has no number and is not owed yet. Post it to issue the invoice.</Note></div>}
        <div className="ivv-grid">
          <div className="ivv-doc">
            <ChainView steps={inv.chain} />
            <InvoiceDocument inv={inv} />
          </div>
          <aside className="ivv-side">
            {isTax && inv.status === 'posted' && (
              <section className="ivv-card">
                <h4>Payment</h4>
                <div className="ivv-due">
                  <span>Balance due</span>
                  <b className={Number(inv.outstanding) > 0 ? (inv.days_overdue > 0 ? 'is-bad' : 'is-warn') : 'is-good'}>{rupees(inv.outstanding)}</b>
                  {inv.days_overdue > 0 && <small className="is-bad">{inv.days_overdue} days overdue</small>}
                  {Number(inv.outstanding) <= 0 && <small className="is-good">Paid in full</small>}
                </div>
                <div className="ivd-meter" aria-hidden>
                  <span style={{ width: `${Math.min(100, paidIn / Math.max(1, Number(inv.grand_total)) * 100)}%` }} />
                </div>
                <dl className="ivv-dl">
                  <dt>Invoice total</dt><dd>{rupees(inv.grand_total)}</dd>
                  <dt>Received</dt><dd className="is-good">{rupees(inv.amount_received)}</dd>
                  {Number(inv.amount_credited) > 0 && <><dt>Credited</dt><dd>{rupees(inv.amount_credited)}</dd></>}
                  <dt>Due date</dt><dd><DateText iso={inv.due_date} /></dd>
                </dl>
              </section>
            )}
            <section className="ivv-card">
              <h4>Payments received</h4>
              {inv.receipts.length === 0 ? <p className="ivv-empty">No payments yet.</p> : (
                <ul className="ivv-list">
                  {inv.receipts.map((r) => (
                    <li key={r.id} className={r.status !== 'posted' ? 'is-rev' : ''}>
                      <div>
                        <b>{rupees(r.amount)}</b>
                        <small>{r.mode.toUpperCase()} · <DateText iso={r.received_on} />{Number(r.tds_amount) > 0 ? ` · TDS ${rupees(r.tds_amount)}` : ''}</small>
                        <small className="ivv-mono">{r.number}{r.reference ? ` · ${r.reference}` : ''}</small>
                        {r.deposit_account && <small>Into {r.deposit_account}</small>}
                        {r.notes && <small className="ivv-note">{r.notes}</small>}
                        <small className="ivv-by">Received by {r.created_by_name ?? '—'}{r.created_at ? ` · ${new Date(r.created_at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}` : ''}</small>
                        {(r.has_proof || (r.corrections?.length ?? 0) > 0 || (r.status === 'posted' && biller)) && (
                          <span className="ivv-rc-links">
                            {r.has_proof && <button type="button" onClick={() => void openProof(r.id)}>View proof</button>}
                            {r.status === 'posted' && biller && <button type="button" onClick={() => setCorrecting(r)}>Correct</button>}
                            {(r.corrections?.length ?? 0) > 0 && (
                              <button type="button" onClick={() => setTrail((t) => (t === r.id ? null : r.id))}>
                                {trail === r.id ? 'Hide' : 'Corrected'} ×{r.corrections!.length}
                              </button>
                            )}
                          </span>
                        )}
                        {trail === r.id && (
                          <ol className="ivv-trail">
                            {r.corrections!.map((c, k) => (
                              <li key={k}>
                                <b>{c.by_name}</b> · {new Date(c.at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}
                                <em>“{c.reason}”</em>
                                {Object.entries(c.changes).map(([f, [o, n]]) => (
                                  <span key={f}>{FIELD_LABEL[f] ?? f}: <s>{showVal(o)}</s> → {showVal(n)}</span>
                                ))}
                              </li>
                            ))}
                          </ol>
                        )}
                        {r.status === 'reversed' && (
                          <small className="ivv-rev">
                            <span>Reversed{r.reversed_by_name ? ` by ${r.reversed_by_name}` : ''}{r.reversed_at ? <> on <DateText iso={r.reversed_at} /></> : ''}</span>
                            {r.reverse_reason ? <em>“{r.reverse_reason}”</em> : null}
                          </small>
                        )}
                      </div>
                      {r.status === 'posted' && approver
                        ? <button className="btn btn-sm" title="Reverse a payment recorded by mistake" onClick={() => setReversing(r)}>Reverse</button>
                        : <ErpState value={r.status} />}
                    </li>
                  ))}
                </ul>
              )}
            </section>
            {inv.credit_notes.length > 0 && (
              <section className="ivv-card">
                <h4>Credit notes</h4>
                <ul className="ivv-list">
                  {inv.credit_notes.map((c) => (
                    <li key={c.id} className={c.status === 'rejected' ? 'is-off' : ''}>
                      <div>
                        <a href="#" onClick={(e) => { e.preventDefault(); onOpen(c.id) }}>{c.number ?? 'Awaiting approval'}</a>
                        <small>{rupees(c.grand_total)}{c.invoice_date ? <> · <DateText iso={c.invoice_date} /></> : null}</small>
                        {c.reason && <small className="ivv-cn-why">{c.reason}{c.created_by_name ? ` · ${c.created_by_name}` : ''}</small>}
                      </div>
                      <ErpState value={c.status} />
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <section className="ivv-card">
              <h4>Activity</h4>
              <ul className="ivv-steps">
                <li><i className="is-done" />Drafted{inv.created_by_name ? ` by ${inv.created_by_name}` : ''}</li>
                <li><i className={inv.status === 'draft' ? '' : 'is-done'} />{inv.status === 'draft' ? 'Not posted yet' : `Posted${(inv.posted_by_name ?? inv.reviewed_by_name) ? ` by ${inv.posted_by_name ?? inv.reviewed_by_name}` : ''}`}</li>
                {inv.receipts.map((r) => (
                  <Fragment key={r.id}>
                    <li><i className="is-done" /><span>{r.number}: received {rupees(r.amount)} on <DateText iso={r.received_on} />{r.created_by_name ? ` · ${r.created_by_name}` : ''}</span></li>
                    {r.status === 'reversed' && (
                      <li><i className="is-bad" /><span>{r.number} reversed{r.reversed_at ? <> on <DateText iso={r.reversed_at} /></> : ''}{r.reversed_by_name ? ` by ${r.reversed_by_name}` : ''}</span></li>
                    )}
                  </Fragment>
                ))}
                {inv.status === 'cancelled' && <li><i className="is-bad" />Cancelled</li>}
              </ul>
            </section>
          </aside>
        </div>
      </>
    )
  }

  return (
    <div className="ivv-backdrop" onMouseDown={(e) => e.target === e.currentTarget && !nested && onClose()}>
      <div className="ivv" role="dialog" aria-modal="true" aria-label="Invoice">
        <header className="ivv-head">
          <div className="ivv-ident">{ident}</div>
          <div className="ivv-tools">{tools}</div>
          <button className="crm-icon-btn ivv-close" onClick={onClose} aria-label="Close"><IconClose size={16} /></button>
        </header>
        <div className="ivv-body">{body}</div>
      </div>
      {inv && correcting && <ReceiptCorrectForm receipt={correcting} onClose={() => setCorrecting(null)}
        onDone={() => { setCorrecting(null); q.reload(); onChanged() }} />}
      {inv && reversing && <ReversePaymentForm inv={inv} receipt={reversing} onClose={() => setReversing(null)}
        onDone={() => { setReversing(null); q.reload(); onChanged() }} />}
      {inv && paying && <ReceiptForm inv={inv} onClose={() => setPaying(false)} onDone={() => { setPaying(false); q.reload(); onChanged() }} />}
      {inv && printing && <InvoicePrint inv={inv} onClose={() => setPrinting(false)} />}
      {inv && crediting && <CreditNoteForm inv={inv} onClose={() => setCrediting(false)} onDone={(cn) => { setCrediting(false); onChanged(); onOpen(cn.id) }} />}
      {inv && editing && (
        <ManualInvoice invoice={inv} copy={editing === 'copy'} onClose={() => setEditing(null)}
          onSaved={(next) => { setEditing(null); onChanged(); onOpen(next.id) }} />
      )}
      {prompt && <ReasonDialog title={prompt.title} hint={prompt.hint} danger onClose={() => setPrompt(null)} onSubmit={async (r) => { await prompt.act(r); q.reload(); onChanged() }} />}
    </div>
  )
}

const PAY_MODES: Array<[string, string]> = [['neft', 'NEFT'], ['rtgs', 'RTGS'], ['upi', 'UPI'], ['cheque', 'Cheque'], ['cash', 'Cash'], ['other', 'Other']]

function ReceiptForm({ inv, onClose, onDone }: { inv: Invoice; onClose: () => void; onDone: () => void }) {
  const { user } = useAuth()
  const settings = useQuery('erp-settings', () => erp.settings())
  const banks = settings.data?.bank_accounts ?? []
  const [form, setForm] = useState({ amount: String(Number(inv.outstanding)), tds_amount: '', mode: 'neft', reference: '', received_on: todayISO(), notes: '', account: '' })
  const [proof, setProof] = useState<{ name: string; data: string } | null>(null)
  const [proofError, setProofError] = useState<string | null>(null)
  const { busy, error, run } = useRun()
  const set = (k: keyof typeof form, v: string) => setForm((f) => ({ ...f, [k]: v }))
  // The default bank account, or cash in hand for a cash receipt — until the user picks one.
  const [touchedAccount, setTouchedAccount] = useState(false)
  const defaultBank = banks.find((a) => a.is_default) ?? banks[0]
  const account = touchedAccount ? form.account : form.mode === 'cash' ? 'cash' : (defaultBank?.id ?? '')
  const settled = Number(form.amount || 0) + Number(form.tds_amount || 0)
  const after = Number(inv.outstanding) - settled
  const ready = settled > 0 && after >= -0.005 && !proofError
  const now = new Date().toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })
  return (
    <Dialog title="Record payment" subtitle={<>{inv.number} · {inv.customer_name}</>} onClose={onClose} footer={
      <>
        {error && <span className="error">{error}</span>}
        <span className="crm-push" />
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" disabled={busy || !ready} onClick={() => void run(async () => {
          await erp.recordReceipt({
            invoice_id: inv.id, amount: form.amount, tds_amount: form.tds_amount || '0', mode: form.mode, reference: form.reference || null,
            received_on: form.received_on || null, notes: form.notes || null, deposit_account_id: account || null,
            proof: proof?.data ?? null, proof_name: proof?.name ?? null,
          }); onDone()
        })}><IconCheck size={14} /> {busy ? 'Saving…' : 'Record payment'}</button>
      </>
    }>
      <div className="rcp">
        <div className="rcp-sum">
          <div><span>Invoice total</span><b>{rupees(inv.grand_total)}</b></div>
          <div><span>Already received</span><b>{rupees(Number(inv.amount_received) + Number(inv.amount_credited))}</b></div>
          <div><span>Balance due</span><b className="is-warn">{rupees(inv.outstanding)}</b></div>
        </div>
        <div className="rcp-grid">
          <label><span>Amount received <b className="rcp-req">*</b></span>
            <span className="itf-affix"><i>₹</i><input placeholder="e.g. 25000" type="number" data-spin min={0} step="any" value={form.amount} onChange={(e) => set('amount', e.target.value)} autoFocus /></span></label>
          <label><span>TDS deducted</span>
            <span className="itf-affix"><i>₹</i><input type="number" data-spin min={0} step="any" value={form.tds_amount} placeholder="0" onChange={(e) => set('tds_amount', e.target.value)} /></span></label>
          <label><span>Received on</span>
            <input type="date" value={form.received_on} max={todayISO()} onChange={(e) => set('received_on', e.target.value)} /></label>
          <label><span>Reference / UTR / cheque no.</span>
            <input value={form.reference} onChange={(e) => set('reference', e.target.value)} placeholder="e.g. UTR 4126 8813 2201" /></label>
          <div className="rcp-modes">
            <span>Mode</span>
            <div>
              {PAY_MODES.map(([key, label]) => (
                <button key={key} type="button" className={form.mode === key ? 'is-on' : ''} onClick={() => set('mode', key)}>{label}</button>
              ))}
            </div>
          </div>
          <label><span>Deposited to (payment account)</span>
            <select value={account} onChange={(e) => { setTouchedAccount(true); set('account', e.target.value) }}>
              <option value="">— Not specified —</option>
              {banks.map((a) => <option key={a.id} value={a.id}>{a.label || a.bank_name} · {a.bank_name} ••{a.account_number.slice(-4)}</option>)}
              <option value="cash">Cash in hand</option>
            </select>
            {settings.data && banks.length === 0 && <small className="rcp-hint">Add bank accounts in ERP Settings to pick them here.</small>}
          </label>
          <ProofPicker value={proof} error={proofError} onChange={(p, err) => { setProof(p); setProofError(err) }} />
          <label className="rcp-wide"><span>Notes</span>
            <textarea rows={2} value={form.notes} maxLength={1000} onChange={(e) => set('notes', e.target.value)}
              placeholder="e.g. Part payment against first milestone; balance promised by 15th" /></label>
        </div>
        <div className={`rcp-after${after < -0.005 ? ' is-bad' : after <= 0.005 ? ' is-good' : ''}`}>
          {after < -0.005 ? `That is ${rupees(-after)} more than is due.`
            : after <= 0.005 ? 'This settles the invoice in full — it will be marked Paid.'
              : `Invoice will be marked Partly paid · balance after this payment ${rupees(after)}`}
        </div>
        <div className="rcp-meta">Received by <b>{user?.full_name ?? 'you'}</b> · recorded {now} — captured automatically</div>
      </div>
    </Dialog>
  )
}

const REVERSE_REASONS = ['Recorded by mistake', 'Recorded against the wrong invoice', 'Wrong amount entered', 'Duplicate entry', 'Cheque bounced']

/** Take back a payment recorded by mistake. The receipt is not deleted: it is
 *  marked reversed with the reason, and the invoice owes that money again. */
function ReversePaymentForm({ inv, receipt: r, onClose, onDone }: {
  inv: Invoice; receipt: InvoiceReceipt; onClose: () => void; onDone: () => void
}) {
  const [reason, setReason] = useState('')
  const { busy, error, run } = useRun()
  const settled = Number(r.amount) + Number(r.tds_amount)
  const after = Number(inv.outstanding) + settled
  const received = Number(inv.amount_received) + Number(inv.amount_credited) - settled
  const status = after <= 0.005 ? 'Paid' : received > 0.005 ? 'Partly paid' : inv.days_overdue > 0 ? 'Overdue' : 'Unpaid'
  return (
    <Dialog title={`Reverse payment ${r.number}`} subtitle={<>{inv.number} · {inv.customer_name}</>} onClose={onClose} footer={
      <>
        {error && <span className="error">{error}</span>}
        <span className="crm-push" />
        <button className="btn" onClick={onClose}>Back</button>
        <button className="btn btn-danger rcp-danger" disabled={busy || !reason.trim()} onClick={() => void run(async () => {
          await erp.reverseReceipt(r.id, reason.trim()); onDone()
        }, 'The payment could not be reversed')}>{busy ? 'Reversing…' : 'Reverse payment'}</button>
      </>
    }>
      <div className="rcp">
        <div className="rcp-rev">
          <div><span>Receipt</span><b className="ivv-mono">{r.number}</b></div>
          <div><span>Received on</span><b><DateText iso={r.received_on} /></b></div>
          <div><span>Mode</span><b>{r.mode.toUpperCase()}</b></div>
          <div><span>Amount</span><b>{rupees(r.amount)}</b></div>
          {Number(r.tds_amount) > 0 && <div><span>TDS</span><b>{rupees(r.tds_amount)}</b></div>}
          {r.reference && <div className="is-wide"><span>Reference</span><b>{r.reference}</b></div>}
        </div>
        <div className="rcp-sum">
          <div><span>Balance due now</span><b>{rupees(inv.outstanding)}</b></div>
          <div><span>Restored</span><b className="is-warn">+ {rupees(settled)}</b></div>
          <div><span>Balance after</span><b className="is-warn">{rupees(after)}</b></div>
        </div>
        <div className="rcp-grid">
          <label style={{ gridColumn: '1 / -1' }}><span>Reason for reversal <b className="rcp-req">*</b></span>
            <textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus
              placeholder="Why is this payment being taken back?" /></label>
          <div className="rcp-modes">
            <div>
              {REVERSE_REASONS.map((x) => (
                <button key={x} type="button" className={reason === x ? 'is-on' : ''} onClick={() => setReason(x)}>{x}</button>
              ))}
            </div>
          </div>
        </div>
        <div className="rcp-after is-bad">
          The invoice will show {status} again. {r.number} stays in the payment history marked Reversed, with your name, the date and this reason — it is not deleted.
        </div>
      </div>
    </Dialog>
  )
}

interface AdjLine { key: string; item_id: string; description: string; hsn_sac: string; uom: string; quantity: string; rate: string; gst_percent: string }
const blankAdj = (): AdjLine => ({ key: Math.random().toString(36).slice(2), item_id: '', description: '', hsn_sac: '', uom: 'Nos', quantity: '1', rate: '', gst_percent: '18' })

const RETURN_REASONS = ['Damaged goods', 'Wrong item supplied', 'Quality issue', 'Short supply', 'Customer returned', 'Order cancelled']

/** A credit note against a posted invoice. Usually goods come back: pick the
 *  lines, say how many, and the credit is priced from the invoice itself —
 *  same rate, discounts and GST. Anything else (a rate difference, an
 *  allowance) goes in as an adjustment line. An approver posts it, and only
 *  then does it get its CN number. */
const PROOF_MAX = 2 * 1024 * 1024

/** Payment proof: a screenshot, a photo of the cheque, a bank advice PDF. */
function ProofPicker({ value, error, onChange, label = 'Payment proof' }: {
  value: { name: string; data: string } | null; error: string | null
  onChange: (v: { name: string; data: string } | null, error: string | null) => void; label?: string
}) {
  const input = useRef<HTMLInputElement>(null)
  function pick(file?: File) {
    if (!file) return
    if (!/^image\/|^application\/pdf$/.test(file.type)) { onChange(null, 'Choose a picture or a PDF.'); return }
    if (file.size > PROOF_MAX) { onChange(null, 'The file is larger than 2 MB.'); return }
    const reader = new FileReader()
    reader.onload = () => onChange({ name: file.name, data: String(reader.result) }, null)
    reader.readAsDataURL(file)
  }
  return (
    <div className="rcp-proof">
      <span>{label}</span>
      {value ? (
        <div className="rcp-file">
          <span className="rcp-file-ic" aria-hidden><IconSheet size={14} /></span>
          <b title={value.name}>{value.name}</b>
          <button type="button" className="crm-icon-btn" aria-label="Remove proof" onClick={() => onChange(null, null)}><IconClose size={12} /></button>
        </div>
      ) : (
        <button type="button" className={`rcp-drop${error ? ' is-bad' : ''}`} onClick={() => input.current?.click()}
          onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); pick(e.dataTransfer.files[0]) }}>
          <IconPlus size={13} /> Upload screenshot / PDF <small>max 2 MB</small>
        </button>
      )}
      {error && <small className="rcp-err">{error}</small>}
      <input ref={input} type="file" accept="image/*,application/pdf" hidden onChange={(e) => { pick(e.target.files?.[0]); e.target.value = '' }} />
    </div>
  )
}

/** Open a receipt's proof in a new tab (a blob URL — browsers refuse data: URLs there). */
async function openProof(id: string) {
  const { data } = await erp.receiptProof(id)
  const blob = await (await fetch(data)).blob()
  const url = URL.createObjectURL(blob)
  window.open(url, '_blank', 'noopener')
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

const FIELD_LABEL: Record<string, string> = {
  mode: 'Mode', reference: 'Reference', notes: 'Notes', deposit_account: 'Account', proof: 'Proof',
}
const showVal = (v: unknown) => (v == null || v === '' ? '—' : String(v))

/** Correct a receipt's details. The money is not editable here — a wrong
 *  amount is reversed and recorded again. A reason is required and kept. */
function ReceiptCorrectForm({ receipt: r, onClose, onDone }: { receipt: InvoiceReceipt; onClose: () => void; onDone: () => void }) {
  const settings = useQuery('erp-settings', () => erp.settings())
  const banks = settings.data?.bank_accounts ?? []
  const [form, setForm] = useState({ mode: r.mode, reference: r.reference ?? '', notes: r.notes ?? '', account: r.deposit_account_id ?? '', reason: '' })
  const [proof, setProof] = useState<{ name: string; data: string } | null>(null)
  const [proofError, setProofError] = useState<string | null>(null)
  const [removeProof, setRemoveProof] = useState(false)
  const { busy, error, run } = useRun()
  const set = (k: keyof typeof form, v: string) => setForm((f) => ({ ...f, [k]: v }))
  return (
    <Dialog title={`Correct ${r.number}`} subtitle={<>{rupees(r.amount)} · {r.mode.toUpperCase()} · <DateText iso={r.received_on} /></>} onClose={onClose} footer={
      <>
        {error && <span className="error">{error}</span>}
        <span className="crm-push" />
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" disabled={busy || form.reason.trim().length < 3 || Boolean(proofError)} onClick={() => void run(async () => {
          await erp.correctReceipt(r.id, {
            reason: form.reason.trim(), mode: form.mode, reference: form.reference, notes: form.notes,
            deposit_account_id: form.account || null, ...(proof ? { proof: proof.data, proof_name: proof.name } : {}),
            remove_proof: removeProof && !proof,
          }); onDone()
        }, 'The correction could not be saved')}><IconCheck size={14} /> {busy ? 'Saving…' : 'Save correction'}</button>
      </>
    }>
      <div className="rcp">
        <div className="rcp-after">The amount, TDS and date are not changed here. If the amount is wrong, reverse this payment and record it again.</div>
        <div className="rcp-grid">
          <div className="rcp-modes">
            <span>Mode</span>
            <div>{PAY_MODES.map(([key, label]) => (
              <button key={key} type="button" className={form.mode === key ? 'is-on' : ''} onClick={() => set('mode', key)}>{label}</button>
            ))}</div>
          </div>
          <label><span>Reference / UTR / cheque no.</span><input placeholder="e.g. UTR123456789012" value={form.reference} onChange={(e) => set('reference', e.target.value)} /></label>
          <label><span>Deposited to</span>
            <select value={form.account} onChange={(e) => set('account', e.target.value)}>
              <option value="">— Not specified —</option>
              {banks.map((a) => <option key={a.id} value={a.id}>{a.label || a.bank_name} · {a.bank_name} ••{a.account_number.slice(-4)}</option>)}
              <option value="cash">Cash in hand</option>
            </select></label>
          {r.has_proof && !proof ? (
            <div className="rcp-proof">
              <span>Payment proof</span>
              <div className="rcp-file">
                <span className="rcp-file-ic" aria-hidden><IconSheet size={14} /></span>
                <b className={removeProof ? 'is-gone' : ''}>{r.proof_name ?? 'Attached'}</b>
                <button type="button" className="btn btn-sm" onClick={() => setRemoveProof((x) => !x)}>{removeProof ? 'Keep' : 'Remove'}</button>
              </div>
              {!removeProof && <button type="button" className="rcp-link" onClick={() => setProof({ name: '', data: '' })}>Replace with another file</button>}
            </div>
          ) : (
            <ProofPicker label={r.has_proof ? 'Replace proof' : 'Payment proof'} value={proof?.data ? proof : null} error={proofError}
              onChange={(p, err) => { setProof(p); setProofError(err) }} />
          )}
          <label className="rcp-wide"><span>Notes</span><textarea placeholder="e.g. Received against advance" rows={2} value={form.notes} onChange={(e) => set('notes', e.target.value)} /></label>
          <label className="rcp-wide"><span>Reason for correction <b className="rcp-req">*</b></span>
            <input value={form.reason} maxLength={300} onChange={(e) => set('reason', e.target.value)} placeholder="e.g. Wrong UTR typed" autoFocus /></label>
        </div>
      </div>
    </Dialog>
  )
}

function CreditNoteForm({ inv, onClose, onDone }: { inv: Invoice; onClose: () => void; onDone: (cn: Invoice) => void }) {
  const items = useItems()
  const [mode, setMode] = useState<'return' | 'adjust'>('return')
  const [reason, setReason] = useState('')
  const [date, setDate] = useState(todayISO())
  const [picked, setPicked] = useState<Record<string, string>>({})
  const [adj, setAdj] = useState<AdjLine[]>([blankAdj()])
  const adjEnd = useRef<HTMLDivElement>(null)
  const next = useQuery(`cn-next-${date}`, () => erp.nextInvoiceNumber('credit_note', date))
  const { busy, error, run } = useRun()
  const pending = inv.credit_notes.filter((c) => c.status === 'submitted').reduce((t, c) => t + Number(c.grand_total), 0)
  const room = r2(Number(inv.outstanding) - pending)

  // Each invoice line: sold, already returned, still returnable, and what this return credits.
  const rows = inv.lines.map((l) => {
    const sold = Number(l.quantity)
    const back = inv.returned?.[l.id]
    const backQty = Number(back?.quantity ?? 0)
    const left = Math.max(0, Math.round((sold - backQty) * 1000) / 1000)
    const raw = picked[l.id]
    const on = raw !== undefined
    const q = on ? Number(raw || 0) : 0
    const bad = on && (!(q > 0) || q > left + 1e-9)
    const taxable = !on || bad || sold <= 0 ? 0
      : Math.abs(q - left) < 1e-9 ? r2(Number(l.taxable_value ?? 0) - Number(back?.taxable_value ?? 0))
        : r2(Number(l.taxable_value ?? 0) * q / sold)
    const gst = r2(taxable * Number(l.gst_percent ?? 0) / 100)
    const cess = r2(taxable * Number(l.cess_percent ?? 0) / 100)
    return { l, sold, backQty, left, on, q, bad, taxable, gst, cess, total: r2(taxable + gst + cess) }
  })
  const chosen = rows.filter((r) => r.on)
  // Adjustment lines: quantity × rate, GST on top — the same per-line rounding as the server.
  const adjRows = adj.map((a) => {
    const taxable = r2(Number(a.quantity || 0) * Number(a.rate || 0))
    const gst = r2(taxable * Number(a.gst_percent || 0) / 100)
    return { a, taxable, gst, total: r2(taxable + gst), filled: Boolean(a.description.trim()) && taxable > 0 }
  })
  const adjFilled = adjRows.filter((r) => r.filled)
  const live = mode === 'return' ? chosen : adjFilled
  const taxable = r2(live.reduce((t, r) => t + r.taxable, 0))
  const gst = r2(live.reduce((t, r) => t + r.gst, 0))
  const cess = mode === 'return' ? r2(chosen.reduce((t, r) => t + r.cess, 0)) : 0
  const total = r2(taxable + gst + cess)
  const half = r2(gst / 2)
  const anyBad = mode === 'return' && chosen.some((r) => r.bad)
  const setA = (key: string, patch: Partial<AdjLine>) => setAdj((xs) => xs.map((x) => (x.key === key ? { ...x, ...patch } : x)))
  const addA = () => {
    setAdj((xs) => [...xs, blankAdj()])
    setTimeout(() => adjEnd.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 30)
  }
  const pickItem = (key: string, id: string) => {
    const it = (items.data ?? []).find((x) => x.id === id)
    setA(key, it ? { item_id: id, description: it.name, hsn_sac: it.hsn_sac ?? '', uom: it.uom, rate: String(Number(it.sale_price)), gst_percent: String(Number(it.gst_percent)) }
      : { item_id: '' })
  }
  const over = total > room + 0.005
  const toggle = (id: string, left: number) => setPicked((p) => {
    const n = { ...p }
    if (id in n) delete n[id]
    else n[id] = String(left)
    return n
  })
  const ready = Boolean(reason.trim()) && !busy && !anyBad && !over && total > 0
    && (mode === 'adjust' ? adjFilled.length > 0 : chosen.length > 0)

  function submit() {
    void run(async () => onDone(await erp.createCreditNote({
      original_invoice_id: inv.id, reason: reason.trim(), invoice_date: date || null,
      ...(mode === 'return'
        ? { returns: chosen.map((r) => ({ source_line_id: r.l.id, quantity: String(r.q) })) }
        : { lines: adjFilled.map(({ a }) => ({
          item_id: a.item_id || null, description: a.description.trim(), hsn_sac: a.hsn_sac.trim() || null, uom: a.uom || 'Nos',
          quantity: a.quantity, rate: a.rate, gst_percent: a.gst_percent,
        })) }),
    })), 'The credit note could not be raised')
  }

  return (
    <Dialog wide title={`Credit note against ${inv.number}`}
      subtitle={<>{inv.customer_name} · invoice total {rupees(inv.grand_total)} · open {rupees(inv.outstanding)}</>} onClose={onClose} footer={
        <>
          {error && <span className="error">{error}</span>}
          <span className="crm-push" />
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={!ready} onClick={submit}>
            <IconCheck size={14} /> {busy ? 'Submitting…' : 'Submit for approval'}
          </button>
        </>
      }>
      <div className="cnf">
        <div className="cnf-head">
          <div className="cnf-modes" role="tablist">
            <button type="button" role="tab" aria-selected={mode === 'return'} className={mode === 'return' ? 'is-on' : ''} onClick={() => setMode('return')}>Returned items</button>
            <button type="button" role="tab" aria-selected={mode === 'adjust'} className={mode === 'adjust' ? 'is-on' : ''} onClick={() => setMode('adjust')}>Other adjustment</button>
          </div>
          <label className="cnf-date"><span>Credit note date</span>
            <input type="date" value={date} min={inv.invoice_date} max={todayISO()} onChange={(e) => setDate(e.target.value)} /></label>
          <div className="cnf-no">
            <span>Credit note no.</span>
            <b>{next.data?.number ?? '…'}</b>
            <small>given on approval</small>
          </div>
        </div>

        {mode === 'return' ? (
          <div className="cnf-table">
            <table>
              <thead>
                <tr>
                  <th className="cnf-c-pick" /><th>Item</th><th className="crm-num">Sold</th><th className="crm-num">Returned</th>
                  <th className="cnf-c-qty">Return qty</th><th className="crm-num">Rate</th><th className="crm-num">GST</th>
                  <th className="crm-num">Taxable</th><th className="crm-num">GST amt</th><th className="crm-num">Credit</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.l.id} className={`${r.on ? 'is-on' : ''}${r.left <= 0 ? ' is-done' : ''}`}>
                    <td className="cnf-c-pick">
                      <input type="checkbox" checked={r.on} disabled={r.left <= 0} aria-label={`Return ${r.l.description}`}
                        onChange={() => toggle(r.l.id, r.left)} />
                    </td>
                    <td>
                      <div className="cnf-item">{r.l.description}</div>
                      <small className="crm-sub">{r.l.hsn_sac ? `HSN ${r.l.hsn_sac}` : ''}{r.left <= 0 ? (r.l.hsn_sac ? ' · ' : '') + 'Fully returned' : ''}</small>
                    </td>
                    <td className="crm-num">{qtyText(r.l.quantity)} <small className="crm-sub">{r.l.uom}</small></td>
                    <td className="crm-num">{r.backQty > 0 ? qtyText(String(r.backQty)) : '—'}</td>
                    <td className="cnf-c-qty">
                      {r.on ? (
                        <span className={`cnf-qty${r.bad ? ' is-bad' : ''}`}>
                          <input placeholder="0" inputMode="decimal" value={picked[r.l.id]} aria-label={`Return quantity for ${r.l.description}`}
                            onChange={(e) => setPicked((p) => ({ ...p, [r.l.id]: e.target.value }))} />
                          <small>of {qtyText(String(r.left))}</small>
                        </span>
                      ) : <small className="crm-sub">{r.left > 0 ? `up to ${qtyText(String(r.left))}` : '—'}</small>}
                    </td>
                    <td className="crm-num">{rupees(r.l.rate ?? '0')}</td>
                    <td className="crm-num">{Number(r.l.gst_percent ?? 0)}%</td>
                    <td className="crm-num">{r.on ? rupees(r.taxable) : '—'}</td>
                    <td className="crm-num">{r.on ? rupees(r2(r.gst + r.cess)) : '—'}</td>
                    <td className="crm-num crm-strong">{r.on ? rupees(r.total) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="cnf-adjust">
            <div className="cnf-table cnf-adj">
              <table>
                <thead>
                  <tr>
                    <th className="cnf-c-no">#</th><th className="cnf-c-item">Item (optional)</th><th>Description</th><th className="cnf-c-hsn">HSN/SAC</th>
                    <th className="cnf-c-n">Qty</th><th className="cnf-c-r">Rate</th><th className="cnf-c-g">GST</th>
                    <th className="crm-num">Taxable</th><th className="crm-num">Amount</th><th className="cnf-c-x" />
                  </tr>
                </thead>
                <tbody>
                  {adjRows.map(({ a, taxable: tv, total: tt }, n) => (
                    <tr key={a.key}>
                      <td className="cnf-c-no">{n + 1}</td>
                      <td className="cnf-c-item">
                        <select value={a.item_id} onChange={(e) => pickItem(a.key, e.target.value)} aria-label={`Item, line ${n + 1}`}>
                          <option value="">— None —</option>
                          {(items.data ?? []).filter((it) => it.can_be_sold !== false).map((it) => <option key={it.id} value={it.id}>{it.code} · {it.name}</option>)}
                        </select>
                      </td>
                      <td><input value={a.description} onChange={(e) => setA(a.key, { description: e.target.value })}
                        placeholder="e.g. Rate difference on CAM-2MP-BL" aria-label={`Description, line ${n + 1}`} /></td>
                      <td className="cnf-c-hsn"><input placeholder="8471" value={a.hsn_sac} onChange={(e) => setA(a.key, { hsn_sac: e.target.value })} aria-label={`HSN, line ${n + 1}`} /></td>
                      <td className="cnf-c-n"><input placeholder="1" inputMode="decimal" value={a.quantity} onChange={(e) => setA(a.key, { quantity: e.target.value })} aria-label={`Quantity, line ${n + 1}`} /></td>
                      <td className="cnf-c-r"><input placeholder="0" inputMode="decimal" value={a.rate} onChange={(e) => setA(a.key, { rate: e.target.value })} aria-label={`Rate, line ${n + 1}`} /></td>
                      <td className="cnf-c-g">
                        <select value={String(Number(a.gst_percent))} onChange={(e) => setA(a.key, { gst_percent: e.target.value })} aria-label={`GST, line ${n + 1}`}>
                          {['0', '5', '12', '18', '28'].map((g) => <option key={g} value={g}>{g}%</option>)}
                        </select>
                      </td>
                      <td className="crm-num">{tv > 0 ? rupees(tv) : '—'}</td>
                      <td className="crm-num crm-strong">{tt > 0 ? rupees(tt) : '—'}</td>
                      <td className="cnf-c-x">
                        <button type="button" className="crm-icon-btn crm-icon-danger" disabled={adj.length === 1} title="Remove line"
                          aria-label={`Remove line ${n + 1}`} onClick={() => setAdj((xs) => xs.filter((x) => x.key !== a.key))}><IconTrash size={13} /></button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div ref={adjEnd} />
            </div>
            <div className="cnf-adj-bar">
              <button type="button" className="btn btn-sm" onClick={addA}><IconPlus size={13} /> Add line</button>
              <span className="cnf-hint">For a rate difference or an allowance — not goods coming back. Use Returned items for those.</span>
            </div>
          </div>
        )}

        <div className="cnf-foot">
          <div className="cnf-reason">
            <label><span>Reason for credit note <b className="rcp-req">*</b></span>
              <input value={reason} maxLength={120} onChange={(e) => setReason(e.target.value)} placeholder="Why is the customer being credited?" /></label>
            <div className="rcp-modes"><div>
              {RETURN_REASONS.map((x) => (
                <button key={x} type="button" className={reason === x ? 'is-on' : ''} onClick={() => setReason(x)}>{x}</button>
              ))}
            </div></div>
          </div>
          {(
            <dl className="cnf-sum">
              <dt>Taxable value</dt><dd>{rupees(taxable)}</dd>
              {inv.is_interstate
                ? <><dt>IGST</dt><dd>{rupees(gst)}</dd></>
                : <><dt>CGST</dt><dd>{rupees(half)}</dd><dt>SGST</dt><dd>{rupees(r2(gst - half))}</dd></>}
              {cess > 0 && <><dt>Cess</dt><dd>{rupees(cess)}</dd></>}
              <dt className="cnf-total">Credit note total</dt><dd className="cnf-total">{rupees(total)}</dd>
              <dt>Invoice balance after</dt><dd className={over ? 'is-bad' : ''}>{rupees(r2(Number(inv.outstanding) - total))}</dd>
            </dl>
          )}
        </div>
        {mode === 'return' && anyBad && <p className="cnf-warn">A return quantity must be more than 0 and no more than what is left to return.</p>}
        {over && (
          <p className="cnf-warn">
            The credit is more than the {rupees(room)} still open on {inv.number}
            {pending > 0 ? ` (${rupees(pending)} is on credit notes awaiting approval)` : ''}.
          </p>
        )}
      </div>
    </Dialog>
  )
}

function Receipts({ onOpen }: { onOpen: (id: string) => void }) {
  const columns = useColumns('receipts', RECEIPT_COLUMNS)
  const list = useQuery('erp-receipts', () => erp.invoices({ kind: 'invoice' }))
  const [q, setQ] = useState('')
  const [status, setStatus] = useState('')
  const [mode, setMode] = useState('')
  const all: ReceiptRow[] = (list.data ?? []).flatMap((i) => i.receipts.map((r) => ({ ...r, invoiceId: i.id, invoice: i.number, customer: i.customer_name })))
  const needle = q.trim().toLowerCase()
  const rows = all.filter((r) => (!status || r.status === status) && (!mode || r.mode === mode)
    && (!needle || [r.number, r.invoice, r.customer, r.reference].some((v) => v && v.toLowerCase().includes(needle))))
  const posted = all.filter((r) => r.status === 'posted')
  const reversed = all.filter((r) => r.status === 'reversed')
  const sum = (xs: typeof all, f: (r: (typeof all)[number]) => string) => xs.reduce((n, r) => n + Number(f(r) || 0), 0)
  const modes = [...new Set(all.map((r) => r.mode))]
  return (
    <>
      {list.data && (
        <div className="ivl-kpis bil-kpis-3">
          <button type="button" className="ivl-kpi is-good" onClick={() => setStatus('posted')}>
            <span>Received</span><b>{rupees(sum(posted, (r) => r.amount))}</b><small>{posted.length} receipts</small>
          </button>
          <div className="ivl-kpi is-static"><span>TDS deducted</span><b>{rupees(sum(posted, (r) => r.tds_amount))}</b><small>on those receipts</small></div>
          <button type="button" className="ivl-kpi is-bad" onClick={() => setStatus('reversed')}>
            <span>Reversed</span><b>{rupees(sum(reversed, (r) => r.amount))}</b><small>{reversed.length} receipts</small>
          </button>
        </div>
      )}
      <div className="crm-bar ivl-bar">
        <div className="crm-search"><IconSearch size={15} />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search receipt, invoice, customer, reference…" /></div>
        <div className="ivl-tools">
          {(q || status || mode) && <button type="button" className="btn btn-sm ivl-clear" onClick={() => { setQ(''); setStatus(''); setMode('') }}>Clear</button>}
          {list.data && <span className="ivl-count">{rows.length} of {all.length}</span>}
          <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
            <option value="">All statuses</option><option value="posted">Posted</option><option value="reversed">Reversed</option>
          </select>
          <ColumnSettings defs={RECEIPT_COLUMNS} order={columns.pref.order} hidden={columns.pref.hidden} onSave={columns.save} onReset={columns.reset} />
          <select value={mode} onChange={(e) => setMode(e.target.value)} aria-label="Payment mode">
            <option value="">All modes</option>
            {modes.map((m) => <option key={m} value={m}>{m.toUpperCase()}</option>)}
          </select>
        </div>
      </div>
      {list.error && <ErrorNote>{erpError(list.cause, 'Could not load the receipts')}</ErrorNote>}
      <section className="card ivl-card">
        {list.error ? null : list.error ? null : !list.data ? <Loading /> : all.length === 0 ? (
          <EmptyState icon={<IconCard size={22} />} title="No receipts yet" body="Record money received from an invoice." />
        ) : rows.length === 0 ? (
          <EmptyState icon={<IconSearch size={22} />} title="Nothing matches" body="Change the search or the filters." />
        ) : (
          <div className="table-wrap"><table className="ivl">
            <thead><tr>{columns.visible.map((c) => <th key={c.key} className={(c as ReceiptColumn).thClass}>{c.label}</th>)}</tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.id} className={r.status === 'reversed' ? 'rcl-rev' : undefined} onClick={() => onOpen(r.invoiceId)} title="Open the invoice">
                {columns.visible.map((c) => { const col = c as ReceiptColumn; return <td key={col.key} className={col.className}>{col.td(r)}</td> })}
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </section>
    </>
  )
}

function AgeingTab() {
  const q = useQuery('erp-ageing', () => erp.ageing())
  const [search, setSearch] = useState('')
  if (q.error) return <ErrorNote>{erpError(q.cause, 'Could not load the ageing')}</ErrorNote>
  if (!q.data) return <Loading />
  const a = q.data
  const needle = search.trim().toLowerCase()
  const rows = a.rows.filter((r) => !needle || r.customer_name.toLowerCase().includes(needle))
  const name = (b: string) => (b === 'current' ? 'Not due' : `${b} days`)
  const share = (v: string) => (Number(a.total) > 0 ? `${Math.round((Number(v || 0) / Number(a.total)) * 100)}% of the total` : 'Nothing owed')
  return (
    <>
      <div className="ivl-kpis bil-kpis-age" style={{ gridTemplateColumns: `repeat(${a.buckets.length + 1}, minmax(0, 1fr))` }}>
        <div className="ivl-kpi is-static"><span>Outstanding</span><b>{rupees(a.total)}</b><small>{a.rows.length} customers</small></div>
        {a.buckets.map((b) => (
          <div key={b} className={`ivl-kpi is-static ${b === 'current' ? 'is-good' : Number(a.totals[b]) > 0 ? 'is-bad' : 'is-idle'}`}>
            <span>{name(b)}</span><b>{rupees(a.totals[b])}</b><small>{share(a.totals[b])}</small>
          </div>
        ))}
      </div>
      <div className="crm-bar ivl-bar">
        <div className="crm-search"><IconSearch size={15} />
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search customer…" /></div>
        <div className="ivl-tools"><span className="ivl-count">{rows.length} of {a.rows.length}</span></div>
      </div>
      <section className="card ivl-card">
        {a.rows.length === 0 ? <EmptyState icon={<IconCard size={22} />} title="Nothing outstanding" body="Every posted invoice is settled." />
          : rows.length === 0 ? <EmptyState icon={<IconSearch size={22} />} title="Nothing matches" body="Change the search." /> : (
          <div className="table-wrap"><table className="ivl is-plain">
            <thead><tr><th>Customer</th><th className="crm-num">Invoices</th>{a.buckets.map((b) => <th key={b} className="crm-num">{name(b)}</th>)}<th className="crm-num">Total</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.customer_id}><td><span className="ivl-cust" title={r.customer_name}>{r.customer_name}</span></td><td className="crm-num">{qtyText(r.invoices)}</td>
                  {a.buckets.map((b) => <td key={b} className={`crm-num${Number(r[b]) <= 0 ? ' ivl-zero' : b !== 'current' ? ' bil-late' : ''}`}>{rupees(r[b] as string)}</td>)}
                  <td className="crm-num ivl-amt">{rupees(r.total)}</td></tr>
              ))}
              {/* The whole book, so it stays put while searching a customer. */}
              <tr className="bil-total"><td>All customers</td><td />{a.buckets.map((b) => <td key={b} className="crm-num">{rupees(a.totals[b])}</td>)}<td className="crm-num">{rupees(a.total)}</td></tr>
            </tbody>
          </table></div>
        )}
      </section>
    </>
  )
}


export type RowAction = { label: string; icon: ReactNode; onClick: () => void; disabled?: boolean; danger?: boolean; hint?: string }

/** The ⋯ button on a list row and the menu it opens. Placed with fixed
 *  coordinates so a table that scrolls or clips cannot cut it off. */
export function RowMenu({ label, items, vertical }: { label: string; items: RowAction[]; vertical?: boolean }) {
  const [at, setAt] = useState<{ top: number; right: number; up: boolean } | null>(null)
  const btn = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!at) return
    const close = () => setAt(null)
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    document.addEventListener('mousedown', close)
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', close)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
      document.removeEventListener('keydown', onKey)
    }
  }, [at])
  function toggle() {
    if (at) { setAt(null); return }
    const r = btn.current!.getBoundingClientRect()
    const up = window.innerHeight - r.bottom < 220
    setAt({ top: up ? r.top - 6 : r.bottom + 6, right: window.innerWidth - r.right, up })
  }
  return (
    <>
      <button ref={btn} className={`crm-icon-btn${at ? ' is-open' : ''}`} title="More" aria-label={label}
        aria-haspopup="menu" aria-expanded={Boolean(at)} onClick={toggle}>
        {vertical ? (
          <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden>
            <circle cx="8" cy="3" r="1.6" /><circle cx="8" cy="8" r="1.6" /><circle cx="8" cy="13" r="1.6" />
          </svg>
        ) : <span className="ivl-dots" aria-hidden>⋯</span>}
      </button>
      {at && (
        <div className={`ivl-menu${at.up ? ' is-up' : ''}`} role="menu" style={{ top: at.top, right: at.right }}
          onMouseDown={(e) => e.stopPropagation()}>
          {items.map((it) => (
            <button key={it.label} role="menuitem" className={it.danger ? 'is-danger' : ''} disabled={it.disabled}
              title={it.hint} onClick={() => { setAt(null); it.onClick() }}>
              {it.icon}<span>{it.label}</span>
            </button>
          ))}
        </div>
      )}
    </>
  )
}

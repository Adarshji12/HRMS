/* Purchase orders and goods receipts.
 *
 * A draft is edited freely; a submitted order waits on somebody other than its
 * buyer; an approved one is frozen — a change is an amendment, which bumps the
 * revision and goes back for approval. Goods are received from the order
 * itself, so a GRN can only ever be against what was ordered. */

import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useQuery } from '../../lib/useQuery'
import { useAuth } from '../../lib/auth'
import { EmptyState, ErrorNote, Loading } from '../../components/ui'
import { IconCard, IconCheck, IconClose, IconDownload, IconFilter, IconEdit, IconMail, IconPlus, IconPrinter, IconSearch, IconSheet, IconTrash } from '../../components/Icons'
import { CONDITIONS, erp, erpError, qtyText, rupees, type Item, type Ledger, type PurchaseOrder } from './api'
import {
  DateText, DecideBar, Dialog, ErpPage, ErpState, Field,
  Note, ReasonDialog, SearchSelect, useAccess, useItems, useRun,
  type PickOption,
} from './parts'
import { crm, todayISO } from '../crm/api'
import { amountInWords } from './InvoicePrint'
import { downloadCsv, downloadXlsx } from '../../lib/sheet'
import { CrmPage } from '../crm/parts'
import { RowMenu } from './ErpBilling'
import { PartyPicker } from './ErpSaleBill'
import ErpFormPage from './ErpFormPage'
import { ColumnSettings, FieldSettings, useColumns, useFieldModes, type FieldDef, type FieldSection } from '../../components/ViewSettings'
import { cells, heads, type Col } from './listColumns'
import PurchaseOrderPrint, { downloadPurchaseOrderPdf, purchaseOrderPdfBase64 } from './PurchaseOrderPrint'
import '../../styles/invoice.css'
import '../../styles/salebill.css'
import '../../styles/so-form.css'
import '../../styles/salebill-theme.css'


type PoView = '' | 'pending' | 'open' | 'overdue' | 'attention'
const OPEN_STATES = ['approved', 'acknowledged', 'partially_received']
const SENDABLE = [...OPEN_STATES, 'received', 'closed']
const PO_STATUS: [string, string][] = [
  ['draft', 'Draft'], ['submitted', 'Pending approval'], ['rejected', 'Rejected'], ['approved', 'Approved'],
  ['acknowledged', 'Acknowledged'], ['partially_received', 'Partly received'], ['received', 'Received'],
  ['closed', 'Closed'], ['cancelled', 'Cancelled'],
]
const poInitials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase()

/** Ordered vs received across the lines, as a share. */
/** Why an order cannot be edited, or null when it can: a sent order is edited by reopening it,
 *  which sends it for approval again; once goods are received against it, it is not. */
function editBlock(po: PurchaseOrder, buyer: boolean): string | null {
  if (!buyer) return 'You cannot edit orders'
  if (!['draft', 'submitted', 'approved', 'acknowledged', 'rejected'].includes(po.status)) return `A ${po.status.replace(/_/g, ' ')} order is not edited`
  if (po.lines.some((l) => Number(l.received_qty) > 0)) return 'Goods are already received against it — short-close it and raise another'
  return null
}

function receivedShare(po: PurchaseOrder) {
  const ordered = po.lines.reduce((t, l) => t + Number(l.quantity || 0), 0)
  const got = po.lines.reduce((t, l) => t + Number(l.received_qty || 0), 0)
  return ordered > 0 ? Math.min(100, Math.round((got / ordered) * 100)) : 0
}

type PoColumn = Col<PurchaseOrder>
const PO_COLUMNS: PoColumn[] = [
  { key: 'po', label: 'Purchase order', locked: true, td: (po) => (
    <>
      <span className="pol-no">{po.number}{po.revision > 0 && <em>rev {po.revision}</em>}</span>
      <small className="pol-sub">{po.lines.length} {po.lines.length === 1 ? 'item' : 'items'}{po.company ? ` · ${po.company}` : ''}</small>
    </>
  ) },
  { key: 'vendor', label: 'Supplier', thClass: 'pol-c-vendor', className: 'pol-c-vendor', td: (po) => (
    <span className="itl-item">
      <span className="vdl-avatar pol-avatar" aria-hidden>{poInitials(po.vendor_name ?? '?')}</span>
      <span className="itl-name"><b title={po.vendor_name ?? ''}>{po.vendor_name}</b><small>{po.vendor_code}{po.warehouse_name ? ` · to ${po.warehouse_name}` : ''}</small></span>
    </span>
  ) },
  { key: 'ordered', label: 'Ordered', td: (po) => <DateText iso={po.order_date} /> },
  { key: 'expected', label: 'Expected', className: (po) => (po.is_overdue ? 'pol-late' : ''), td: (po) => {
    const due = po.committed_date ?? po.expected_date
    return (
      <>
        {due ? <DateText iso={due} /> : <span className="itl-muted">—</span>}
        {po.is_overdue && <small>Overdue</small>}
        {po.committed_date && !po.is_overdue && <small className="pol-sub">Committed</small>}
      </>
    )
  } },
  { key: 'received', label: 'Received', thClass: 'pol-c-recv', className: 'pol-c-recv', td: (po) => {
    const share = receivedShare(po)
    return OPEN_STATES.includes(po.status) || po.status === 'received' || po.status === 'closed' ? (
      <span className="pol-recv"><span className="pol-bar"><i style={{ width: `${share}%` }} /></span><small>{share}%</small></span>
    ) : <span className="itl-muted">—</span>
  } },
  { key: 'value', label: 'Value', thClass: 'crm-num', className: 'crm-num',
    td: (po) => <><b className="pol-amt">{rupees(po.grand_total)}</b><small className="pol-sub">Taxable {rupees(po.sub_total)}</small></> },
  { key: 'status', label: 'Status', td: (po) => <ErpState value={po.status} /> },
  { key: 'company', label: 'Company', initial: false, td: (po) => po.company || '—' },
  { key: 'warehouse', label: 'Deliver to', initial: false, td: (po) => po.warehouse_name || '—' },
  { key: 'vendor_quote', label: 'Supplier quote', initial: false, td: (po) => po.vendor_quote_ref || '—' },
  { key: 'payment_terms', label: 'Payment terms', initial: false, td: (po) => po.payment_terms || '—' },
  { key: 'delivery_terms', label: 'Delivery terms', initial: false, td: (po) => po.delivery_terms || '—' },
  { key: 'taxable', label: 'Taxable', initial: false, thClass: 'crm-num', className: 'crm-num', td: (po) => rupees(po.sub_total) },
  { key: 'tax', label: 'Tax', initial: false, thClass: 'crm-num', className: 'crm-num', td: (po) => rupees(po.tax_total) },
  { key: 'created_by', label: 'Created by', initial: false, td: (po) => po.created_by_name || '—' },
  { key: 'reviewed_by', label: 'Reviewed by', initial: false, td: (po) => po.reviewed_by_name || '—' },
]

export default function ErpPurchaseOrders() {
  const columns = useColumns('erp-purchase-orders', PO_COLUMNS)
  const { can, loaded } = useAccess()
  const [status, setStatus] = useState('')
  const [q, setQ] = useState('')
  const [vendorId, setVendorId] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [card, setCard] = useState<PoView>('')
  // One load; the cards, the search and every filter work on it.
  const list = useQuery('erp-pos-all', () => erp.purchaseOrders({}))
  const [params, setParams] = useSearchParams()
  const [openId, setOpenId] = useState<string | null>(params.get('open'))
  const [editing, setEditing] = useState<PurchaseOrder | 'new' | null>(null)
  const [viewing, setViewing] = useState<PurchaseOrder | null>(null)
  const [exporting, setExporting] = useState(false)
  const [filtering, setFiltering] = useState(false)
  const submitting = useRun(() => list.reload())
  const [printing, setPrinting] = useState<PurchaseOrder | null>(null)
  const [sending, setSending] = useState<PurchaseOrder | null>(null)
  const [cancelling, setCancelling] = useState<PurchaseOrder | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [pdfError, setPdfError] = useState<string | null>(null)
  useEffect(() => { if (params.get('open')) { setOpenId(params.get('open')); setParams({}, { replace: true }) } }, [params, setParams])
  // Opening Purchase orders starts a new PO, as Invoices does; somebody who
  // cannot raise one, or who came to open a specific PO, sees the list.
  const buyer = can('can_manage_procurement')
  const [view, setView] = useState<'new' | 'list' | null>(params.get('open') ? 'list' : null)
  const [fresh, setFresh] = useState(0)
  const shown = editing || viewing ? 'edit' : view ?? 'list'

  if (!loaded) return <CrmPage><Loading /></CrmPage>
  const orderForm = (shown === 'new' || shown === 'edit') && (buyer || viewing) ? (
    <ErpFormPage>
      <PoForm key={`${viewing ? 'v-' : ''}${viewing ? viewing.id : editing && editing !== 'new' ? editing.id : `new-${fresh}`}`} po={viewing ?? (editing && editing !== 'new' ? editing : null)}
        readOnly={Boolean(viewing)} onEdit={viewing && !editBlock(viewing, buyer) ? () => { setEditing(viewing); setViewing(null) } : undefined}
        onClose={() => { setViewing(null); setEditing(null); setView('list') }}
        onShowAll={() => { setViewing(null); setEditing(null); setView('list') }}
        onSaved={(saved) => { setEditing(null); setView('list'); list.reload(); setNotice(saved.status === 'submitted' ? `${saved.number} was saved and sent for approval.` : `${saved.number} was saved as a draft.`) }} />
    </ErpFormPage>
  ) : null
  if (orderForm) return <CrmPage>{orderForm}</CrmPage>

  const all = list.data ?? []
  const live = all.filter((po) => po.status !== 'cancelled')
  const inCard = (po: PurchaseOrder, c: PoView) => !c
    || (c === 'pending' && po.status === 'submitted')
    || (c === 'open' && OPEN_STATES.includes(po.status))
    || (c === 'overdue' && po.is_overdue)
    || (c === 'attention' && (po.status === 'draft' || po.status === 'rejected'))
  const needle = q.trim().toLowerCase()
  const rows = all.filter((po) => inCard(po, card) && (!status || po.status === status) && (!vendorId || po.vendor_id === vendorId)
    && (!from || po.order_date >= from) && (!to || po.order_date <= to)
    && (!needle || [po.number, po.vendor_name, po.vendor_code, po.company, po.warehouse_name, ...po.lines.map((l) => l.description)]
      .some((x) => x && String(x).toLowerCase().includes(needle))))
  const vendors = [...new Map(all.map((po) => [po.vendor_id, po.vendor_name ?? '—'])).entries()].sort((x, y) => x[1].localeCompare(y[1]))
  const sum = (xs: PurchaseOrder[]) => xs.reduce((t, po) => t + Number(po.grand_total || 0), 0)
  const pending = all.filter((po) => po.status === 'submitted')
  const open = all.filter((po) => OPEN_STATES.includes(po.status))
  const overdue = all.filter((po) => po.is_overdue)
  const attention = all.filter((po) => po.status === 'draft' || po.status === 'rejected')
  const activeFilters = [status, vendorId, from, to].filter(Boolean).length
  const filtered = Boolean(q || status || vendorId || from || to || card)
  const clear = () => { setQ(''); setStatus(''); setVendorId(''); setFrom(''); setTo(''); setCard('') }
  const cards: [PoView, string, string, string][] = [
    ['', 'Total ordered', rupees(sum(live)), `${live.length} purchase orders`],
    ['pending', 'Pending approval', String(pending.length), rupees(sum(pending))],
    ['open', 'Open to receive', String(open.length), rupees(sum(open))],
    ['overdue', 'Overdue delivery', String(overdue.length), overdue.length ? 'Past expected date' : 'All on time'],
    ['attention', 'Drafts & rejected', String(attention.length), 'Need your action'],
  ]

  function exportRows(as: 'csv' | 'xlsx') {
    const header = ['PO number', 'Revision', 'Supplier', 'Supplier code', 'Company', 'Order date', 'Expected', 'Deliver to', 'Status',
      'Approval', 'Approved / reviewed by', 'Taxable', 'CGST', 'SGST', 'IGST', 'Freight', 'Other charges', 'Grand total', 'Received %']
    const data = rows.map((po) => [po.number, po.revision, po.vendor_name ?? '', po.vendor_code ?? '', po.company ?? '', po.order_date,
      po.committed_date ?? po.expected_date ?? '', po.warehouse_name ?? '', PO_STATUS.find(([k]) => k === po.status)?.[1] ?? po.status,
      po.status === 'submitted' ? `Waiting on ${(po.waiting_on ?? []).join(', ')}` : '', po.reviewed_by_name ?? '',
      Number(po.sub_total), Number(po.cgst ?? 0), Number(po.sgst ?? 0), Number(po.igst ?? 0), Number(po.freight), Number(po.other_charges ?? 0),
      Number(po.grand_total), receivedShare(po)])
    const name = `purchase-orders-${todayISO()}`
    if (as === 'csv') downloadCsv(`${name}.csv`, header, data)
    else downloadXlsx(`${name}.xlsx`, 'Purchase orders', header, data, [11, 12, 13, 14, 15, 16, 17])
    setExporting(false)
  }

  return (
    <ErpPage>
      <div className="vdl-kpis pol-kpis">
        {cards.map(([key, label, value, sub]) => (
          <button key={label} type="button" className={`vdl-kpi pol-kpi is-${key || 'all'}${card === key && (key || !filtered) ? ' is-on' : ''}`}
            onClick={() => { setCard((cur) => (cur === key ? '' : key)); setStatus('') }}>
            <span>{label}</span><b>{list.data ? value : '—'}</b><small>{sub}</small>
          </button>
        ))}
      </div>

      <div className="crm-bar itl-bar pol-bar">
        <div className="crm-search"><IconSearch size={15} />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search PO, supplier, item, store" /></div>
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
                    <select value={status} onChange={(e) => { setStatus(e.target.value); setCard('') }} aria-label="Status">
                      <option value="">All statuses</option>
                      {PO_STATUS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                    </select></label>
                  <label><span>Supplier</span>
                    <select value={vendorId} onChange={(e) => setVendorId(e.target.value)} aria-label="Supplier">
                      <option value="">All suppliers</option>
                      {vendors.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                    </select></label>
                  <label><span>From</span><input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} /></label>
                  <label><span>To</span><input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} /></label>
                </div>
                <div className="ivl-filter-foot">
                  <span>{rows.length} of {all.length} match</span>
                  <button type="button" className="btn btn-sm" disabled={!activeFilters} onClick={() => { setStatus(''); setVendorId(''); setFrom(''); setTo('') }}>Clear all</button>
                  <button type="button" className="btn btn-sm btn-primary" onClick={() => setFiltering(false)}>Done</button>
                </div>
              </div>
            </>
          )}
        </div>
        {filtered && <button type="button" className="btn btn-sm" onClick={clear}>Clear</button>}
        {list.data && <span className="itl-count">{rows.length} of {all.length}</span>}
        <div className="crm-push" style={{ display: 'flex', alignItems: 'center' }}>
          <ColumnSettings defs={PO_COLUMNS} order={columns.pref.order} hidden={columns.pref.hidden}
            onSave={columns.save} onReset={columns.reset} />
        </div>
        <div className="pol-export">
          <button aria-label="Export" title="Export" type="button" className="btn" disabled={!rows.length} onClick={() => setExporting((x) => !x)}><IconDownload size={15} /></button>
          {exporting && (
            <div className="pol-export-menu" role="menu" onMouseLeave={() => setExporting(false)}>
              <button type="button" role="menuitem" onClick={() => exportRows('xlsx')}><b>Excel</b><small>.xlsx · {rows.length} rows</small></button>
              <button type="button" role="menuitem" onClick={() => exportRows('csv')}><b>CSV</b><small>.csv · {rows.length} rows</small></button>
            </div>
          )}
        </div>
        {buyer && <button type="button" className="btn btn-primary" onClick={() => { setFresh((n) => n + 1); setView('new') }}><IconPlus size={15} /> Create</button>}
      </div>
      {list.error && <ErrorNote>{erpError(list.cause, 'Could not load purchase orders')}</ErrorNote>}
      {notice && <div className="notice notice-ok" role="status" style={{ marginBottom: 10 }}>{notice}</div>}
      {pdfError && <div style={{ marginBottom: 10 }}><ErrorNote>{pdfError}</ErrorNote></div>}
      {submitting.error && <div style={{ marginBottom: 10 }}><ErrorNote>{submitting.error}</ErrorNote></div>}

      <section className="card itl-card">
        {list.error ? null : !list.data ? <Loading /> : all.length === 0 ? (
          <EmptyState icon={<IconCard size={22} />} title="No purchase orders yet" body="Raise one from scratch, an approved requisition or an awarded RFQ." />
        ) : rows.length === 0 ? (
          <EmptyState icon={<IconSearch size={22} />} title="Nothing matches" body="Change the search or the filters." />
        ) : (
          <div className="table-wrap"><table className="itl pol">
            <thead><tr>
              {heads<PurchaseOrder>(columns.visible)}
              <th className="itl-c-act">Actions</th>
            </tr></thead>
            <tbody>{rows.map((po) => {
              return (
                <tr key={po.id} onClick={() => setPrinting(po)} className={`pol-row${po.status === 'cancelled' ? ' is-off' : ''}`}>
                  {cells<PurchaseOrder>(columns.visible, po)}
                  <td className="itl-c-act" onClick={(e) => e.stopPropagation()}>
                    <div className="crm-row-actions itl-actions">
                      {po.status === 'draft' && buyer && <>
                        <button className="crm-icon-btn pol-send" title="Submit for approval" aria-label={`Submit ${po.number}`} disabled={submitting.busy}
                          onClick={() => void submitting.run(() => erp.submitPurchaseOrder(po.id), 'Could not submit')}><IconCheck size={14} /></button>
                      </>}
                      <RowMenu label={`More actions for ${po.number}`} items={[
                        { label: 'Edit', icon: <IconEdit size={14} />, disabled: Boolean(editBlock(po, buyer)),
                          hint: editBlock(po, buyer) ?? undefined,
                          onClick: () => setEditing(po) },
                        { label: 'Print', icon: <IconPrinter size={14} />, onClick: () => setPrinting(po) },
                        { label: 'Download PDF', icon: <IconDownload size={14} />, onClick: () => {
                          setPdfError(null)
                          downloadPurchaseOrderPdf(po).catch(() => setPdfError(`${po.number} could not be downloaded. Open Print and use Save as PDF instead.`))
                        } },
                        { label: 'Send to supplier', icon: <IconMail size={14} />, disabled: !buyer || !SENDABLE.includes(po.status),
                          hint: !buyer ? 'You cannot send orders' : SENDABLE.includes(po.status) ? undefined : 'Only an approved order is sent to the supplier',
                          onClick: () => setSending(po) },
                      ]} />
                    </div>
                  </td>
                </tr>
              )
            })}</tbody>
          </table></div>
        )}
      </section>
      {openId && <PoDrawer id={openId} onClose={() => setOpenId(null)} onEdit={(po) => { setOpenId(null); setEditing(po) }} onChanged={() => list.reload()} />}
      {printing && (() => {
        const po = printing
        const canCancel = buyer && !['cancelled', 'closed', 'received'].includes(po.status) && !po.lines.some((l) => Number(l.received_qty) > 0)
        const canDelete = buyer && po.status === 'draft' && !po.submitted_at
        const canSend = buyer && SENDABLE.includes(po.status)
        return (
          <PurchaseOrderPrint po={po} onClose={() => setPrinting(null)}
            before={<>
              <button className="btn" disabled={Boolean(editBlock(po, buyer))} title={editBlock(po, buyer) ?? undefined}
                onClick={() => { setPrinting(null); setEditing(po) }}><IconEdit size={15} /> Edit</button>
              <button className="btn" onClick={() => { setPrinting(null); setViewing(po) }}><IconSheet size={15} /> Details</button>
            </>}
            after={<>
              <button className="btn ip-danger" disabled={!canCancel} title={canCancel ? undefined : 'This order cannot be cancelled'}
                onClick={() => { setPrinting(null); setCancelling(po) }}>Cancel</button>
              <button className="btn" disabled={!canSend} title={canSend ? undefined : 'Only an approved order is sent to the supplier'}
                onClick={() => { setPrinting(null); setSending(po) }}><IconMail size={15} /> Email</button>
              <button className="btn ip-danger" disabled={!canDelete} title={canDelete ? undefined : 'Only a draft that was never submitted can be deleted'}
                onClick={() => {
                  if (!window.confirm(`Delete draft ${po.number} (${rupees(po.grand_total)})?

This cannot be undone.`)) return
                  setPrinting(null)
                  erp.deletePurchaseOrder(po.id).then(() => { setNotice(`${po.number} was deleted.`); list.reload() })
                    .catch((err) => setPdfError(erpError(err, `${po.number} could not be deleted`)))
                }}><IconTrash size={15} /> Delete</button>
            </>} />
        )
      })()}
      {cancelling && (
        <ReasonDialog title={`Cancel ${cancelling.number}`} danger onClose={() => setCancelling(null)}
          onSubmit={async (reason) => { await erp.purchaseOrderReason(cancelling.id, 'cancel', reason); setNotice(`${cancelling.number} was cancelled.`); list.reload() }} />
      )}
      {sending && <SendToVendor po={sending} onClose={() => setSending(null)} onSent={(to) => { setNotice(`${sending.number} was sent to ${to}.`); setSending(null) }} />}
    </ErpPage>
  )
}

export interface PoLine {
  key: string
  item_id: string
  description: string
  hsn_sac: string
  uom: string
  quantity: string
  rate: string
  discount_percent: string
  gst_percent: string
  requisition_line_id: string | null
  /** When this line is wanted, if not the order's expected date. */
  expected_date?: string
}
export const blankPoLine = (): PoLine => ({
  key: Math.random().toString(36).slice(2), item_id: '', description: '', hsn_sac: '', uom: 'Nos',
  quantity: '1', rate: '', discount_percent: '', gst_percent: '18', requisition_line_id: null,
})
export const PO_UNITS = ['Nos', 'Pcs', 'Box', 'Set', 'Roll', 'Mtr', 'Kg', 'Ltr', 'Pair', 'Lot', 'Hrs', 'Job']
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100

/** Quantity × rate, less the line's discount, then GST — rounded per line as
 *  the server does it. */
export function priceLine(l: PoLine) {
  const gross = r2(Number(l.quantity || 0) * Number(l.rate || 0))
  const disc = r2(gross * Number(l.discount_percent || 0) / 100)
  const taxable = r2(gross - disc)
  const gst = r2(taxable * Number(l.gst_percent || 0) / 100)
  return { gross, disc, taxable, gst, amount: r2(taxable + gst) }
}

/** The order's lines: pick from the Item Master (searchable) and the
 *  description, HSN/SAC, unit, purchase rate and GST fill themselves in;
 *  anything can still be typed over, or a line written by hand. */
export function PoItems({ lines, onChange, items, company, sell, minDate, grid }: {
  lines: PoLine[]; onChange: (lines: PoLine[]) => void; items: Item[]; company: string
  /** The invoice's spreadsheet look: flat cells, one grid. */
  grid?: boolean
  /** The order's date: no line is wanted before it. */
  minDate?: string
  /** A sales document: sale price and sales GST, sellable items only. */
  sell?: boolean
}) {
  const end = useRef<HTMLDivElement>(null)
  const set = (key: string, patch: Partial<PoLine>) => onChange(lines.map((l) => (l.key === key ? { ...l, ...patch } : l)))
  const add = () => {
    onChange([...lines, blankPoLine()])
    setTimeout(() => end.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 30)
  }
  const remove = (key: string) => onChange(lines.length === 1 ? [blankPoLine()] : lines.filter((l) => l.key !== key))
  const pick = (key: string, id: string) => {
    const it = items.find((i) => i.id === id)
    if (!it) { set(key, { item_id: '' }); return }
    set(key, {
      item_id: it.id, description: it.name, hsn_sac: it.hsn_sac ?? '', uom: it.uom || 'Nos',
      rate: String(Number((sell ? it.sale_price : it.standard_cost) || 0)),
      gst_percent: String(Number(sell ? it.gst_percent ?? 18 : it.purchase_gst_percent ?? it.gst_percent ?? 18)),
    })
  }
  const options: PickOption[] = items.filter((i) => (sell ? i.can_be_sold !== false : i.can_be_purchased !== false)).map((i) => ({
    value: i.id, label: `${i.code} · ${i.name}`,
    hint: [[i.make, i.model].filter(Boolean).join(' '), i.hsn_sac && `HSN ${i.hsn_sac}`, `₹${Number((sell ? i.sale_price : i.standard_cost) || 0).toLocaleString('en-IN')} / ${i.uom}`]
      .filter(Boolean).join(' · '),
    tag: i.item_type === 'service' ? 'Service' : undefined,
  }))
  const priced = lines.map(priceLine)
  const count = lines.filter((l) => l.item_id || l.description.trim()).length

  if (grid) return <PoSheet lines={lines} onChange={onChange} options={options} items={items} sell={sell} company={company} minDate={minDate} />

  return (
    <section className="pof-sec poi">
      <header className="pof-sec-head">
        <h3>Item details</h3>
        <span>{company ? `${company} items · ` : ''}{count} {count === 1 ? 'line' : 'lines'}</span>
      </header>
      <div className="poi-wrap">
        <table className="poi-table">
          <thead>
            <tr>
              <th className="poi-c-no">#</th><th className="poi-c-item">Item &amp; description</th><th className="poi-c-hsn">HSN/SAC</th>
              <th className="poi-c-uom">Unit</th><th className="poi-c-num">Qty</th><th className="poi-c-rate">Rate (₹)</th>
              <th className="poi-c-disc">Disc %</th><th className="poi-c-gst">GST %</th><th className="poi-c-date">Delivery</th><th className="poi-c-amt">Amount (₹)</th><th className="poi-c-x" />
            </tr>
          </thead>
          <tbody>
            {lines.map((l, n) => {
              const p = priced[n]
              const qtyBad = (l.item_id || l.description.trim()) && !(Number(l.quantity) > 0)
              const discBad = Number(l.discount_percent || 0) > 100
              return (
                <tr key={l.key}>
                  <td className="poi-c-no">{n + 1}</td>
                  <td className="poi-c-item">
                    <SearchSelect label={`Item, line ${n + 1}`} value={l.item_id} onChange={(v) => pick(l.key, v)} options={options} clearable
                      placeholder="Search item…" empty={company ? `No ${company} items in the Item Master` : 'No item matches'} />
                    <input className="poi-desc" value={l.description} onChange={(e) => set(l.key, { description: e.target.value })}
                      placeholder={l.item_id ? 'Description' : 'Or type a description for a free-text line'} aria-label={`Description, line ${n + 1}`} />
                  </td>
                  <td className="poi-c-hsn"><input value={l.hsn_sac} onChange={(e) => set(l.key, { hsn_sac: e.target.value })} placeholder="—" aria-label={`HSN/SAC, line ${n + 1}`} /></td>
                  <td className="poi-c-uom">
                    <input placeholder="Nos" list="poi-units" value={l.uom} onChange={(e) => set(l.key, { uom: e.target.value })} aria-label={`Unit, line ${n + 1}`} />
                  </td>
                  <td className="poi-c-num"><input placeholder="1" inputMode="decimal" className={qtyBad ? 'is-bad' : ''} value={l.quantity}
                    onChange={(e) => set(l.key, { quantity: e.target.value })} aria-label={`Quantity, line ${n + 1}`} /></td>
                  <td className="poi-c-rate"><input inputMode="decimal" value={l.rate} placeholder="0.00"
                    onChange={(e) => set(l.key, { rate: e.target.value })} aria-label={`Rate, line ${n + 1}`} /></td>
                  <td className="poi-c-disc"><input inputMode="decimal" className={discBad ? 'is-bad' : ''} value={l.discount_percent} placeholder="0"
                    onChange={(e) => set(l.key, { discount_percent: e.target.value })} aria-label={`Discount percent, line ${n + 1}`} /></td>
                  <td className="poi-c-gst">
                    <select value={String(Number(l.gst_percent))} onChange={(e) => set(l.key, { gst_percent: e.target.value })} aria-label={`GST, line ${n + 1}`}>
                      {['0', '5', '12', '18', '28'].map((g) => <option key={g} value={g}>{g}%</option>)}
                    </select>
                  </td>
                  <td className="poi-c-date"><input type="date" value={l.expected_date ?? ''} min={minDate} className={l.expected_date && minDate && l.expected_date < minDate ? 'is-bad' : ''}
                    title="When this line is wanted, if not the order's expected date" onChange={(e) => set(l.key, { expected_date: e.target.value })} aria-label={`Delivery date, line ${n + 1}`} /></td>
                  <td className="poi-c-amt">
                    <b>{p.amount > 0 ? rupees(p.amount) : '—'}</b>
                    {p.amount > 0 && <small>{p.disc > 0 ? `−${rupees(p.disc)} disc · ` : ''}GST {rupees(p.gst)}</small>}
                  </td>
                  <td className="poi-c-x">
                    <button type="button" className="crm-icon-btn crm-icon-danger" title="Remove item" aria-label={`Remove line ${n + 1}`}
                      onClick={() => remove(l.key)}><IconTrash size={13} /></button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
        <datalist id="poi-units">{PO_UNITS.map((u) => <option key={u} value={u} />)}</datalist>
        <div ref={end} />
      </div>
      <div className="poi-foot">
        <button type="button" className="btn btn-sm poi-add" onClick={add}><IconPlus size={14} /> Add item</button>
      </div>
    </section>
  )
}

const unitOptions = (cur: string): PickOption[] => [...(cur && !PO_UNITS.includes(cur) ? [cur] : []), ...PO_UNITS].map((u) => ({ value: u, label: u }))
const PO_MIN_ROWS = 4
const PO_GST = ['0', '5', '12', '18', '28']

/** The order's items as a sheet, in the family of the sale bill and the sales
 *  order: one row a line, and a fresh row appears once the last one is used. */
function PoSheet({ lines, onChange, options, items, sell, company, minDate }: {
  lines: PoLine[]; onChange: (lines: PoLine[]) => void; options: PickOption[]; items: Item[]
  sell?: boolean; company: string; minDate?: string
}) {
  const used = (l: PoLine) => Boolean(l.item_id || l.description.trim())
  const tail = useRef(blankPoLine())
  // Once the spare row is typed in it is a line of the order; the next spare is new.
  if (lines.some((l) => l.key === tail.current.key)) tail.current = blankPoLine()
  const rows = lines.length > 0 && !used(lines[lines.length - 1]) ? lines : [...lines, tail.current]
  const [activeKey, setActiveKey] = useState<string | null>(null)
  const set = (key: string, patch: Partial<PoLine>) => onChange((key === tail.current.key ? rows : lines).map((l) => (l.key === key ? { ...l, ...patch } : l)))
  const pick = (key: string, id: string) => {
    const it = items.find((i) => i.id === id)
    if (!it) { set(key, { item_id: '' }); return }
    set(key, {
      item_id: it.id, description: it.name, hsn_sac: it.hsn_sac ?? '', uom: it.uom || 'Nos',
      rate: String(Number((sell ? it.sale_price : it.standard_cost) || 0)),
      gst_percent: String(Number(sell ? it.gst_percent ?? 18 : it.purchase_gst_percent ?? it.gst_percent ?? 18)),
    })
  }
  const remove = (key: string) => {
    const left = lines.filter((l) => l.key !== key)
    onChange(left.length > 0 ? left : [blankPoLine()])
  }
  const count = lines.filter(used).length
  /** Enter moves along the row, as on the sale bill. */
  function nextCell(e: React.KeyboardEvent<HTMLTableElement>) {
    const target = e.target as HTMLElement
    if (e.defaultPrevented || e.key !== 'Enter' || !target.matches('td > input, td > select')) return
    e.preventDefault()
    const cells = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('td > input, td > select, td .ss-btn'))
    cells[cells.indexOf(target) + 1]?.focus()
  }

  return (
    <section className="pof-sec sof-items pos-items">
      <header className="pof-sec-head">
        <h3 className="pof-tab"><IconSheet size={15} /> Item details</h3>
        <span>{company ? `${company} items · ` : ''}{count} {count === 1 ? 'line' : 'lines'}</span>
      </header>
      <div className="sb-grid">
        <table onKeyDown={nextCell}>
          <thead>
            <tr>
              <th className="sb-c-sr">Sr</th><th className="sb-c-item">Item name</th><th className="sof-c-desc">Description</th>
              <th className="sb-c-hsn">HSN/SAC</th><th className="sb-c-qty">Qty</th><th className="sb-c-unit">Unit</th>
              <th className="sb-c-rate">Rate (₹)</th><th className="sof-c-disc">Disc %</th><th className="sb-c-gst">GST %</th>
              <th className="pos-c-date">Delivery</th><th className="sb-c-amt">Amount (₹)</th><th className="sb-c-x" aria-label="Remove" />
            </tr>
          </thead>
          <tbody>
            {rows.map((l, n) => {
              const on = used(l)
              const p = priceLine(l)
              const qtyBad = on && !(Number(l.quantity) > 0)
              const discBad = Number(l.discount_percent || 0) > 100
              const dateBad = Boolean(l.expected_date && minDate && l.expected_date < minDate)
              const gst = String(Number(l.gst_percent))
              return (
                <tr key={l.key} className={l.key === activeKey ? 'is-active' : undefined} onFocusCapture={() => setActiveKey(l.key)}>
                  <td className="sb-c-sr" data-label="Sr">{n + 1}</td>
                  <td className="sb-c-item" data-label="Item name">
                    <SearchSelect label={`Item, line ${n + 1}`} value={l.item_id} onChange={(v) => pick(l.key, v)} options={options} clearable
                      placeholder="Search item name or code…" empty={company ? `No ${company} items in the Item Master` : 'No item matches'} />
                  </td>
                  <td className="sof-c-desc" data-label="Description"><input value={l.description} onChange={(e) => set(l.key, { description: e.target.value })}
                    placeholder={l.item_id ? 'Description' : 'Or type a line by hand'} aria-label={`Description, line ${n + 1}`} /></td>
                  <td className="sb-c-hsn" data-label="HSN / SAC"><input value={l.hsn_sac} placeholder="8471" onChange={(e) => set(l.key, { hsn_sac: e.target.value })} aria-label={`HSN/SAC, line ${n + 1}`} /></td>
                  <td className="sb-c-qty" data-label="Qty"><input placeholder="1" inputMode="decimal" className={qtyBad ? 'is-bad' : undefined} value={on || l.quantity !== '1' ? l.quantity : ''}
                    onChange={(e) => set(l.key, { quantity: e.target.value })} aria-label={`Quantity, line ${n + 1}`} /></td>
                  <td className="sb-c-unit" data-label="Unit"><SearchSelect label={`Unit, line ${n + 1}`} value={l.uom} onChange={(v) => set(l.key, { uom: v || 'Nos' })} options={unitOptions(l.uom)} placeholder="Nos" empty="No match" /></td>
                  <td className="sb-c-rate" data-label="Rate"><input inputMode="decimal" value={l.rate} placeholder="Enter rate"
                    onChange={(e) => set(l.key, { rate: e.target.value })} aria-label={`Rate, line ${n + 1}`} /></td>
                  <td className="sof-c-disc" data-label="Disc %"><input inputMode="decimal" className={discBad ? 'is-bad' : undefined} value={l.discount_percent} placeholder="Enter discount %"
                    onChange={(e) => set(l.key, { discount_percent: e.target.value })} aria-label={`Discount percent, line ${n + 1}`} /></td>
                  <td className="sb-c-gst" data-label="GST %">
                    {(
                      <select value={gst} onChange={(e) => set(l.key, { gst_percent: e.target.value })} aria-label={`GST, line ${n + 1}`}>
                        {!PO_GST.includes(gst) && <option value={gst}>{gst}%</option>}
                        {PO_GST.map((g) => <option key={g} value={g}>{g}%</option>)}
                      </select>
                    )}
                  </td>
                  <td className="pos-c-date" data-label="Delivery">
                    {<input type="date" value={l.expected_date ?? ''} min={minDate} className={dateBad ? 'is-bad' : undefined}
                      title="When this line is wanted, if not the order's expected date" onChange={(e) => set(l.key, { expected_date: e.target.value })} aria-label={`Delivery date, line ${n + 1}`} />}
                  </td>
                  <td className="sb-c-amt" data-label="Amount" title={p.amount > 0 ? `Taxable ${rupees(p.taxable)}${p.disc > 0 ? ` after ${rupees(p.disc)} discount` : ''} + GST ${rupees(p.gst)}` : undefined}>
                    {rupees(p.amount)}
                  </td>
                  <td className="sb-c-x">
                    {on && <button type="button" className="sb-del" title="Remove line" aria-label={`Remove line ${n + 1}`} onClick={() => remove(l.key)}><IconTrash size={13} /></button>}
                  </td>
                </tr>
              )
            })}
            {count === 0 && (
              <tr className="sb-hint"><td className="sb-c-sr" /><td colSpan={11}>
                <b>Start the order:</b> search an item in row 1 and pick it — description, HSN, unit, rate and GST fill in.
                For a line that is not in the item list, type it under <b>Description</b>.
              </td></tr>
            )}
            {Array.from({ length: Math.max(0, PO_MIN_ROWS - rows.length - (count === 0 ? 1 : 0)) }, (_, i) => (
              <tr key={`pad-${i}`} className="sb-pad"><td className="sb-c-sr" /><td colSpan={11} /></tr>
            ))}
          </tbody>
        </table>
        <datalist id="poi-units">{PO_UNITS.map((u) => <option key={u} value={u} />)}</datalist>
      </div>
    </section>
  )
}

/** Charges & tax summary: what the server will total, worked out as you type.
 *  GST is CGST + SGST when the supplier is in the company's state, IGST when not
 *  (an unknown state counts as the same state — the server's rule). Freight and
 *  other charges go on after tax. */
export function PoSummary({ lines, freight, other, companyState, vendorState, vendorChosen, party = 'vendor', chargesGst }: {
  lines: PoLine[]; freight: number; other: number; companyState: string | null; vendorState: string | null; vendorChosen: boolean
  party?: string
  /** When given, freight and other charges are taxable at this rate (a sales
   *  order); when not, they go on after tax (a purchase order). */
  chargesGst?: number
}) {
  const priced = lines.map(priceLine)
  const sum = (k: 'gross' | 'disc' | 'taxable' | 'gst') => r2(priced.reduce((t, p) => t + p[k], 0))
  const taxedCharges = chargesGst !== undefined
  const charges = r2((freight || 0) + (other || 0))
  const chargesTax = taxedCharges ? r2(charges * chargesGst / 100) : 0
  const gross = sum('gross')
  const disc = sum('disc')
  const taxable = r2(sum('taxable') + (taxedCharges ? charges : 0))
  const gst = r2(sum('gst') + chargesTax)
  const home = (companyState ?? '').trim().toLowerCase()
  const away = (vendorState ?? '').trim().toLowerCase()
  const inter = Boolean(home && away && home !== away)
  const cgst = inter ? 0 : r2(gst / 2)
  const sgst = inter ? 0 : r2(gst - cgst)
  const igst = inter ? gst : 0
  const grand = r2(taxable + gst + (taxedCharges ? 0 : charges))
  const words = amountInWords(grand)
  const basis = !vendorChosen ? `Choose a ${party} to fix the tax type`
    : inter ? `Inter-state · ${titleCase(away)} → ${titleCase(home)}`
      : `Intra-state · ${home ? titleCase(home) : 'same state'}`

  return (
    <section className="pof-sec pos">
      <header className="pof-sec-head">
        <h3>Charges &amp; tax summary</h3>
        <span className={`pos-basis${inter ? ' is-inter' : ''}`}>{inter ? 'IGST' : 'CGST + SGST'} · {basis}</span>
      </header>
      <div className="pos-body">
        <div className="pos-left">
          <div className="pos-words">
            <span>Amount in words</span>
            <p>{grand > 0 ? words : '—'}</p>
          </div>
          <div className="pos-tax">
            <table>
              <thead><tr><th>Tax</th><th className="crm-num">Rate</th><th className="crm-num">Taxable</th><th className="crm-num">Amount</th></tr></thead>
              <tbody>
                {taxRows(lines, priced, inter, taxedCharges && charges > 0 ? { rate: chargesGst, taxable: charges, gst: chargesTax } : undefined).map((r) => (
                  <tr key={r.key}><td>{r.label}</td><td className="crm-num">{r.rate}%</td><td className="crm-num">{rupees(r.taxable)}</td><td className="crm-num">{rupees(r.amount)}</td></tr>
                ))}
                {gst === 0 && <tr><td colSpan={4} className="pos-none">No GST on this order yet</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
        <dl className="pos-sum">
          <dt>Subtotal</dt><dd>{rupees(gross)}</dd>
          <dt>Total discount</dt><dd className={disc > 0 ? 'is-neg' : ''}>{disc > 0 ? `− ${rupees(disc)}` : rupees(0)}</dd>
          {taxedCharges && <>
            <dt>Freight charges</dt><dd>{rupees(freight || 0)}</dd>
            <dt>Other charges</dt><dd>{rupees(other || 0)}</dd>
          </>}
          <dt className="pos-strong">Taxable amount</dt><dd className="pos-strong">{rupees(taxable)}</dd>
          <dt className={inter ? 'is-off' : ''}>CGST</dt><dd className={inter ? 'is-off' : ''}>{rupees(cgst)}</dd>
          <dt className={inter ? 'is-off' : ''}>SGST</dt><dd className={inter ? 'is-off' : ''}>{rupees(sgst)}</dd>
          <dt className={inter ? '' : 'is-off'}>IGST</dt><dd className={inter ? '' : 'is-off'}>{rupees(igst)}</dd>
          {!taxedCharges && <>
            <dt>Freight charges</dt><dd>{rupees(freight || 0)}</dd>
            <dt>Other charges</dt><dd>{rupees(other || 0)}</dd>
          </>}
          <dt className="pos-grand">Grand total</dt><dd className="pos-grand">{rupees(grand)}</dd>
        </dl>
      </div>
    </section>
  )
}

/** GST by rate — one row per rate, split CGST/SGST or IGST. */
function taxRows(lines: PoLine[], priced: ReturnType<typeof priceLine>[], inter: boolean,
  extra?: { rate: number; taxable: number; gst: number }) {
  const by = new Map<number, { taxable: number; gst: number }>()
  if (extra && extra.gst > 0) by.set(extra.rate, { taxable: extra.taxable, gst: extra.gst })
  lines.forEach((l, n) => {
    const p = priced[n]
    if (p.gst <= 0) return
    const rate = Number(l.gst_percent || 0)
    const cur = by.get(rate) ?? { taxable: 0, gst: 0 }
    by.set(rate, { taxable: r2(cur.taxable + p.taxable), gst: r2(cur.gst + p.gst) })
  })
  return [...by.entries()].sort((a, b) => a[0] - b[0]).flatMap(([rate, v]) => {
    if (inter) return [{ key: `i${rate}`, label: 'IGST', rate: String(rate), taxable: v.taxable, amount: v.gst }]
    const half = r2(v.gst / 2)
    return [
      { key: `c${rate}`, label: 'CGST', rate: String(rate / 2), taxable: v.taxable, amount: half },
      { key: `s${rate}`, label: 'SGST', rate: String(rate / 2), taxable: v.taxable, amount: r2(v.gst - half) },
    ]
  })
}

const titleCase = (s: string) => s.replace(/\b\w/g, (c) => c.toUpperCase())
const DELIVERY_TERMS = ['Door delivery', 'FOR destination', 'Ex-works', 'Freight extra', 'Courier', 'Pickup by us']
/** The usual terms as picker options; a value saved earlier that is not one of them stays selectable. */
const termOptions = (list: string[], current: string): PickOption[] =>
  [...(current && !list.includes(current) ? [current] : []), ...list].map((t) => ({ value: t, label: t }))
const PAY_TERMS = ['Advance', '15 days', '30 days', '45 days', '60 days', 'Against delivery']

const PO_SECTIONS: FieldSection[] = [
  { id: 'header', label: 'Order details' },
  { id: 'charges', label: 'Charges & late-delivery penalty' },
  { id: 'notes', label: 'Notes & terms' },
  { id: 'bill', label: 'Bill to' },
]
// The vendor is what the server requires of an order, and the number is assigned,
// so both stay. The charges and penalty always hold a value (0), so they can be
// moved or hidden but not made "mandatory". The date starts mandatory because the
// form already marks it required. The lines and the totals are not configurable.
const PO_FIELDS: FieldDef[] = [
  { key: 'vendor_id', label: 'Party (ledger)', section: 'header', fixed: true },
  { key: 'po_number', label: 'PO no. (assigned)', section: 'header', fixed: true },
  { key: 'order_date', label: 'Date', section: 'header', initial: 'mandatory' },
  { key: 'company', label: 'Company', section: 'header' },
  { key: 'warehouse_id', label: 'Deliver to', section: 'header' },
  { key: 'expected_date', label: 'Expected', section: 'header' },
  { key: 'payment_terms', label: 'Payment', section: 'header' },
  { key: 'delivery_terms', label: 'Delivery', section: 'header' },
  { key: 'vendor_quote_date', label: 'Quote date', section: 'header' },
  { key: 'contact_person', label: 'Contact', section: 'header' },
  { key: 'freight', label: 'Freight charges', section: 'charges', optionalOnly: true },
  { key: 'other_charges', label: 'Other charges', section: 'charges', optionalOnly: true },
  { key: 'ld_percent_per_week', label: 'LD % per week late', section: 'charges', optionalOnly: true },
  { key: 'ld_cap_percent', label: 'LD cap', section: 'charges', optionalOnly: true },
  { key: 'notes', label: 'Notes to supplier', section: 'notes' },
  { key: 'terms', label: 'Terms & conditions', section: 'notes' },
  { key: 'billing_address', label: 'Billing address', section: 'bill' },
]

/** A purchase order: who from, where to, when, on what terms — then the lines.
 *  The number is the series' next one, taken when the draft is first saved. */
/** The purchase order, as a full page in the family of the sale bill and the
 *  sales order: a top bar, boxed header fields, the items, then panels. Editing
 *  a draft opens the same page. */
function PoForm({ po, onClose, onSaved, onShowAll, readOnly, onEdit }: {
  po: PurchaseOrder | null; onClose: () => void; onSaved: (po: PurchaseOrder) => void; onShowAll: () => void
  /** Details: the same page, nothing editable; Edit (drafts) opens it for changes. */
  readOnly?: boolean; onEdit?: () => void
}) {
  const { user } = useAuth()
  const defaults = useQuery('crm-quotation-defaults', () => crm.quotationDefaults())
  const items = useItems()
  // Orders are raised against ledgers, the same list the sale bill picks its party from.
  const ledgers = useQuery<Ledger[]>('erp-po-ledgers', () => erp.ledgers())
  const warehouses = useQuery('erp-wh-active', () => erp.warehouses(true))
  const companies = useQuery<Array<{ id: string; name: string; is_active: boolean }>>(
    'crm-master-item-companies', () => crm.masters('item-companies'))
  const [head, setHead] = useState({
    ledger_id: po?.ledger_id ?? '', vendor_id: po?.ledger_id ? '' : po?.vendor_id ?? '', warehouse_id: po?.warehouse_id ?? '', expected_date: po?.expected_date ?? '',
    order_date: po?.order_date ?? todayISO(), company: po?.company ?? '',
    payment_terms: po?.payment_terms ?? '', delivery_terms: po?.delivery_terms ?? '', freight: po?.freight ?? '0',
    other_charges: po?.other_charges && Number(po.other_charges) ? String(Number(po.other_charges)) : '',
    ld_percent_per_week: po?.ld_percent_per_week ?? '0', ld_cap_percent: po?.ld_cap_percent ?? '0', notes: po?.notes ?? '',
    terms: po?.terms ?? '',
    vendor_quote_ref: po?.vendor_quote_ref ?? '', vendor_quote_date: po?.vendor_quote_date ?? '',
    contact_person: po ? po.contact_person ?? '' : user?.full_name ?? '', billing_address: po?.billing_address ?? '',
  })
  const [lines, setLines] = useState<PoLine[]>(po ? po.lines.map((l) => ({
    key: l.id, item_id: l.item_id ?? '', description: l.description, hsn_sac: l.hsn_sac ?? '', uom: l.uom ?? 'Nos',
    quantity: String(Number(l.quantity)), rate: String(Number(l.rate ?? 0)), discount_percent: String(Number(l.discount_percent ?? 0)),
    gst_percent: String(Number(l.gst_percent ?? 18)),
    requisition_line_id: (l as { requisition_line_id?: string | null }).requisition_line_id ?? null,
    expected_date: l.expected_date ?? '',
  })) : [blankPoLine()])
  const [pending, setPending] = useState<{ name: string; data: string }[]>([])
  const [pickerOpen, setPickerOpen] = useState(false)
  const [kept, setKept] = useState(po?.attachments ?? [])
  const [fileError, setFileError] = useState<string | null>(null)
  /* Set once the server has the order. A later step failing (an attachment, the
     submit) must not make the next click create a second order. */
  const [stored, setStored] = useState<PurchaseOrder | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const orderId = po?.id ?? stored?.id
  // A new order is billed to the company's own address, until somebody changes it.
  const companyAddress = defaults.data?.setup?.address ?? ''
  useEffect(() => {
    if (!po && companyAddress) setHead((h) => (h.billing_address ? h : { ...h, billing_address: companyAddress }))
  }, [po, companyAddress])
  const next = useQuery(`erp-po-next-${head.order_date}`, () => erp.nextPoNumber(head.order_date || todayISO()))
  const { busy, error, run } = useRun()
  const set = (k: keyof typeof head, v: string) => setHead((h) => ({ ...h, [k]: v }))

  const ledger = (ledgers.data ?? []).find((l) => l.id === head.ledger_id)
  const vendor = ledger ? {
    gstin: ledger.gstin, state: ledger.state, contact_name: ledger.contact_person, phone: ledger.mobile,
    payment_terms_days: ledger.credit_days || 30, advance_allowed: false, is_msme: false,
  } : undefined
  const wh = (warehouses.data ?? []).find((w) => w.id === head.warehouse_id)
  const whOptions: PickOption[] = (warehouses.data ?? []).map((w) => ({
    value: w.id, label: w.name, hint: [w.code, w.state && titleCase(w.state)].filter(Boolean).join(' · '), tag: titleCase(w.kind),
  }))
  const companyOptions: PickOption[] = (companies.data ?? []).filter((c) => c.is_active || c.name === head.company)
    .map((c) => ({ value: c.name, label: c.name }))
  // With a company chosen, the lines offer that company's items first-class.
  const itemList = (items.data ?? []).filter((i) => !head.company || (i.make ?? '').toLowerCase() === head.company.toLowerCase())
  const chargesBad = Number(head.freight || 0) < 0 || Number(head.other_charges || 0) < 0
    || Number.isNaN(Number(head.freight || 0)) || Number.isNaN(Number(head.other_charges || 0))
  const datesBad = Boolean(head.expected_date && head.order_date && head.expected_date < head.order_date)
  const quoteBad = Boolean(head.vendor_quote_date && head.vendor_quote_date > todayISO())
  const filled = lines.filter((l) => l.item_id || l.description.trim())
  const lineDatesBad = filled.some((l) => l.expected_date && head.order_date && l.expected_date < head.order_date)
  const linesBad = filled.some((l) => !(Number(l.quantity) > 0) || Number(l.rate) < 0 || !(Number(l.discount_percent || 0) <= 100))
  const fields = useFieldModes('erp-po-form', PO_FIELDS)
  const fm = fields.mode
  const rq = (key: string) => fm(key) === 'mandatory'
  const star = (key: string) => rq(key) && <> <b className="pof-req">*</b></>
  const emptyField: Record<string, boolean> = {
    order_date: !head.order_date, company: !head.company, warehouse_id: !head.warehouse_id, expected_date: !head.expected_date,
    payment_terms: !head.payment_terms.trim(), delivery_terms: !head.delivery_terms.trim(),
    vendor_quote_ref: !head.vendor_quote_ref.trim(), vendor_quote_date: !head.vendor_quote_date,
    contact_person: !head.contact_person.trim(), notes: !head.notes.trim(), terms: !head.terms.trim(),
    billing_address: !head.billing_address.trim(),
  }
  const missing = Object.keys(emptyField).some((k) => fm(k) === 'mandatory' && emptyField[k])
  const fieldNodes: Record<string, ReactNode> = {
    vendor_id: (
      <div className="sb-f c5 sof-cust">
        <span>Party <b className="pof-req">*</b></span>
        <input readOnly aria-label="Party" value={ledger?.name ?? (head.vendor_id ? po?.vendor_name ?? '' : '')} placeholder="Select supplier…" style={{ cursor: 'pointer' }}
          onClick={() => setPickerOpen(true)} onFocus={() => !head.ledger_id && !head.vendor_id && setPickerOpen(true)}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'F3') { e.preventDefault(); setPickerOpen(true) } }} />
      </div>
    ),
    po_number: (
      <div className="sb-f sb-f-billno c2">
        <span>PO no.</span>
        <em title={po || stored ? 'Assigned' : 'Auto-generated'}>{po?.number ?? stored?.number ?? next.data?.number ?? '…'}</em>
      </div>
    ),
    order_date: fm('order_date') !== 'hide' && (
      <label className="sb-f c2">
        <span>Date{star('order_date')}</span>
        <input type="date" value={head.order_date} max={todayISO()} aria-label="PO date" onChange={(e) => set('order_date', e.target.value)} />
      </label>
    ),
    company: fm('company') !== 'hide' && (
      <div className="sb-f c3 sof-cust sof-pop-end">
        <span>Company{star('company')}</span>
        <SearchSelect label="Company" value={head.company} onChange={(v) => set('company', v)} options={companyOptions} clearable
          placeholder="Any company / make" empty="No companies — add them in Master › ERP Master › Company Master" />
      </div>
    ),
    warehouse_id: fm('warehouse_id') !== 'hide' && (
      <div className="sb-f c3 sof-cust">
        <span>Deliver to{star('warehouse_id')}</span>
        <SearchSelect label="Deliver to" value={head.warehouse_id} onChange={(v) => set('warehouse_id', v)} options={whOptions} clearable
          placeholder="Choose a store" empty="No active store" />
      </div>
    ),
    expected_date: fm('expected_date') !== 'hide' && (
      <label className={`sb-f c3${datesBad ? ' is-bad' : ''}`} title={datesBad ? 'Cannot be before the PO date' : undefined}>
        <span>Expected{star('expected_date')}</span>
        <input type="date" value={head.expected_date} min={head.order_date || undefined} aria-label="Expected delivery date"
          onChange={(e) => set('expected_date', e.target.value)} />
      </label>
    ),
    payment_terms: fm('payment_terms') !== 'hide' && (
      <div className="sb-f c3">
        <span>Payment{star('payment_terms')}</span>
        <SearchSelect label="Payment terms" value={head.payment_terms} onChange={(v) => set('payment_terms', v)} clearable options={termOptions(PAY_TERMS, head.payment_terms)}
          placeholder={vendor ? `${vendor.payment_terms_days} days (supplier default)` : 'From the supplier if blank'} empty="No match" />
      </div>
    ),
    delivery_terms: fm('delivery_terms') !== 'hide' && (
      <div className="sb-f c3">
        <span>Delivery{star('delivery_terms')}</span>
        <SearchSelect label="Delivery terms" value={head.delivery_terms} onChange={(v) => set('delivery_terms', v)} clearable options={termOptions(DELIVERY_TERMS, head.delivery_terms)}
          placeholder="e.g. Door delivery" empty="No match" />
      </div>
    ),
    vendor_quote_date: fm('vendor_quote_date') !== 'hide' && (
      <label className={`sb-f c3${quoteBad ? ' is-bad' : ''}`} title={quoteBad ? 'Cannot be in the future' : undefined}>
        <span>Quote date{star('vendor_quote_date')}</span>
        <input type="date" value={head.vendor_quote_date} max={todayISO()} aria-label="Supplier quotation date" onChange={(e) => set('vendor_quote_date', e.target.value)} />
      </label>
    ),
    contact_person: fm('contact_person') !== 'hide' && (
      <label className="sb-f c5">
        <span>Contact{star('contact_person')}</span>
        <input value={head.contact_person} maxLength={120} aria-label="Contact person" onChange={(e) => set('contact_person', e.target.value)} placeholder="Who the supplier should talk to" />
      </label>
    ),
    freight: fm('freight') !== 'hide' && (
      <label className="pof-f"><span className="pof-l">Freight charges</span>
        <span className="pof-affix"><i>₹</i><input placeholder="0" type="number" data-spin min={0} step="any" value={head.freight} onChange={(e) => set('freight', e.target.value)} /></span></label>
    ),
    other_charges: fm('other_charges') !== 'hide' && (
      <label className="pof-f"><span className="pof-l">Other charges</span>
        <span className="pof-affix"><i>₹</i><input type="number" data-spin min={0} step="any" value={head.other_charges} placeholder="Packing, loading…"
          onChange={(e) => set('other_charges', e.target.value)} /></span></label>
    ),
    ld_percent_per_week: fm('ld_percent_per_week') !== 'hide' && (
      <label className="pof-f"><span className="pof-l">LD % per week late</span>
        <span className="pof-affix"><input placeholder="0.5" type="number" data-spin min={0} step="any" value={head.ld_percent_per_week} onChange={(e) => set('ld_percent_per_week', e.target.value)} /><i>%</i></span></label>
    ),
    ld_cap_percent: fm('ld_cap_percent') !== 'hide' && (
      <label className="pof-f"><span className="pof-l">LD cap</span>
        <span className="pof-affix"><input placeholder="5" type="number" data-spin min={0} step="any" value={head.ld_cap_percent} onChange={(e) => set('ld_cap_percent', e.target.value)} /><i>%</i></span></label>
    ),
    notes: fm('notes') !== 'hide' && (
      <label className="pof-f"><span className="pof-l">Notes to supplier{star('notes')}</span>
        <textarea rows={2} value={head.notes} onChange={(e) => set('notes', e.target.value)} placeholder="Anything the supplier should know" /></label>
    ),
    terms: fm('terms') !== 'hide' && (
      <label className="pof-f"><span className="pof-l">Terms &amp; conditions{star('terms')}</span>
        <textarea rows={2} value={head.terms} onChange={(e) => set('terms', e.target.value)} placeholder="Left blank, the terms from ERP settings are used" /></label>
    ),
    billing_address: fm('billing_address') !== 'hide' && (
      <label className="pof-f"><span className="pof-l">Billing address{star('billing_address')}</span>
        <textarea rows={3} maxLength={1000} value={head.billing_address} onChange={(e) => set('billing_address', e.target.value)}
          placeholder="Where the supplier sends the invoice. Left blank, the address in Quotation setup is used." /></label>
    ),
  }
  const fieldsOf = (section: string) =>
    fields.orderOf(section).map((key) => <Fragment key={key}>{fieldNodes[key]}</Fragment>)
  const problem = !head.ledger_id && !head.vendor_id ? 'Choose a party to begin'
    : !filled.length ? 'Add at least one item'
      : linesBad ? 'Each item needs a quantity above 0, a rate and a discount of 100 % or less'
        : datesBad || lineDatesBad ? 'A delivery date cannot be before the PO date'
          : quoteBad ? 'The supplier quotation cannot be dated in the future'
          : chargesBad ? 'Check the freight and other charges'
            : missing ? <>Fill in the fields marked <b className="lf-req">*</b></>
              : null
  const ready = !problem && !busy

  function save(submit = false) {
    void run(async () => {
      let saved = await erp.savePurchaseOrder({
      ...head, ledger_id: head.ledger_id || null, vendor_id: head.ledger_id ? null : head.vendor_id || null, vendor_quote_date: head.vendor_quote_date || null, company: head.company || null, other_charges: head.other_charges || '0', warehouse_id: head.warehouse_id || null, expected_date: head.expected_date || null,
      order_date: head.order_date || null, payment_terms: head.payment_terms || null, delivery_terms: head.delivery_terms || null,
      requisition_id: po?.requisition_id ?? null, sales_order_id: po?.sales_order_id ?? null,
      lines: filled.map((l) => ({
        item_id: l.item_id || null, description: l.description.trim() || null, hsn_sac: l.hsn_sac.trim() || null,
        uom: l.uom.trim() || null, quantity: l.quantity, rate: l.rate || '0', discount_percent: l.discount_percent || '0',
        gst_percent: l.gst_percent, requisition_line_id: l.requisition_line_id, expected_date: l.expected_date || null,
      })),
      }, orderId)
      setStored(saved)
      // One at a time, so a file that fails leaves the ones before it uploaded.
      for (const f of pending) {
        saved = await erp.addPoAttachment(saved.id, f)
        setStored(saved)
        setKept(saved.attachments ?? [])
        setPending((p) => p.filter((x) => x !== f))
      }
      if (submit) {
        const draft = saved
        try {
          saved = await erp.submitPurchaseOrder(draft.id)
        } catch (err) {
          // The order is safe as a draft; say so, and why it did not go further.
          throw new Error(`${draft.number} is saved as a draft but was not submitted: ${erpError(err, 'the submit failed')}`)
        }
      }
      onSaved(saved)
    }, submit ? 'The order could not be submitted' : 'The order could not be saved')
  }

  function addFiles(files: FileList | null) {
    setFileError(null)
    for (const f of Array.from(files ?? [])) {
      if (!/^image\/(?!svg)|^application\/pdf$/.test(f.type)) { setFileError('Attach pictures or PDFs only.'); continue }
      if (f.size > 5 * 1024 * 1024) { setFileError(`${f.name} is larger than 5 MB.`); continue }
      const reader = new FileReader()
      reader.onload = () => setPending((p) => [...p, { name: f.name, data: String(reader.result) }])
      reader.readAsDataURL(f)
    }
  }

  const total = lines.reduce((t, l) => t + priceLine(l).amount, 0) + Number(head.freight || 0) + Number(head.other_charges || 0)
  return (
    <div className={`sb sb-themed sof${readOnly ? ' sb-viewonly' : ''}`}>
      <div className="sb-bar">
        <span className="sb-bar-icon" aria-hidden><IconSheet size={17} /></span>
        <div className="sb-bar-text">
          <h2 className="sb-title">{po && readOnly ? po.number : po ? `Edit ${po.number}` : stored ? `Edit ${stored.number}` : 'New purchase order'}</h2>
          <span className="sb-bar-status">
            <i className={po || stored ? 'is-draft' : 'is-new'} />
            {po && readOnly ? `${po.status.charAt(0).toUpperCase()}${po.status.slice(1).replace(/_/g, ' ')} · revision ${po.revision}` : po ? `Draft · revision ${po.revision}` : stored ? 'Draft' : 'New · not saved yet'}
            {filled.length > 0 && <> · {filled.length} line{filled.length === 1 ? '' : 's'}</>}
          </span>
        </div>
        <span className="sb-bar-gap" />
        {!readOnly && <small className="sof-req-note">Fields marked <b className="pof-req">*</b> are required</small>}
        {!readOnly && <FieldSettings defs={PO_FIELDS} sections={PO_SECTIONS} modes={fields.modes} order={fields.order}
          onSave={fields.save} onReset={fields.reset} />}
        <button type="button" className="btn btn-sm" onClick={onShowAll}><IconSheet size={14} /> All purchase orders</button>
      </div>

      <div className="pof-tab"><IconSheet size={15} /> Order information</div>
      <div className="sb-head sof-head pof-head4">
        {fieldsOf('header')}
        <datalist id="pof-pay">{PAY_TERMS.map((t) => <option key={t} value={t} />)}</datalist>
        <datalist id="pof-del">{DELIVERY_TERMS.map((t) => <option key={t} value={t} />)}</datalist>
      </div>
      {vendor && (
        <div className="pof-vendor">
          <span><em>GSTIN</em>{vendor.gstin ?? '—'}</span>
          <span><em>State</em>{vendor.state ? titleCase(vendor.state) : '—'}</span>
          <span><em>Contact</em>{vendor.contact_name ?? '—'}{vendor.phone ? ` · ${vendor.phone}` : ''}</span>
          <span><em>Credit</em>{vendor.payment_terms_days} days{vendor.advance_allowed ? ' · advance OK' : ''}</span>
          {vendor.is_msme && <span className="pof-msme">MSME — pay within 45 days</span>}
          {wh && <span><em>Ship to</em>{wh.name}{wh.state ? `, ${titleCase(wh.state)}` : ''}</span>}
        </div>
      )}

      <PoItems grid lines={lines} onChange={setLines} items={itemList} company={head.company} minDate={head.order_date} />

      <div className="sof-panels is-po">
        <section className="pof-sec sof-p-a">
          <header className="pof-sec-head"><h3>Charges &amp; late-delivery penalty</h3></header>
          <div className="sof-fields">
            {fieldsOf('charges')}
          </div>
          <p className="pof-note">Liquidated damages are charged on the value received late, up to the cap.</p>
        </section>

        <section className="pof-sec sof-p-b">
          <header className="pof-sec-head"><h3>Notes &amp; terms</h3></header>
          <div className="sof-stack">
            {fieldsOf('notes')}
          </div>
        </section>

        <section className="pof-sec sof-p-notes">
          <header className="pof-sec-head"><h3>Bill to</h3></header>
          {fieldsOf('bill')}
          <small className="sdt-note">The goods ship to the store chosen above.</small>
        </section>

        <section className="pof-sec sof-p-files">
          <header className="pof-sec-head"><h3>Attachments</h3><span>{kept.length + pending.length} / 10</span></header>
          <button type="button" className="sof-drop" onClick={() => fileInput.current?.click()}
            onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); addFiles(e.dataTransfer.files) }}>
            <IconPlus size={16} />
            <b>Drag &amp; drop files here, or click to upload</b>
            <small>Supplier quotation, drawings, specs — PDF, JPG, PNG · max 5 MB each</small>
          </button>
          <input ref={fileInput} type="file" multiple accept="image/png,image/jpeg,image/webp,application/pdf" hidden onChange={(e) => { addFiles(e.target.files); e.target.value = '' }} />
          {fileError && <small className="pof-err">{fileError}</small>}
          {(kept.length > 0 || pending.length > 0) && (
            <ul className="sof-files">
              {kept.map((f) => (
                <li key={f.id}>
                  <span className="sof-file-ic"><IconSheet size={13} /></span>
                  <button type="button" className="sof-file-name" onClick={() => orderId && void erp.poAttachment(orderId, f.id).then((x) => openData(x.data))}>{f.name}</button>
                  <small>{f.by_name}</small>
                  <button type="button" className="crm-icon-btn crm-icon-danger" aria-label={`Remove ${f.name}`}
                    onClick={() => orderId && void run(async () => { const out = await erp.removePoAttachment(orderId, f.id); setKept(out.attachments ?? []) })}><IconTrash size={12} /></button>
                </li>
              ))}
              {pending.map((f, i) => (
                <li key={`p${i}`} className="is-new">
                  <span className="sof-file-ic"><IconSheet size={13} /></span>
                  <button type="button" className="sof-file-name" onClick={() => void openData(f.data)}>{f.name}</button>
                  <small>Uploads on save</small>
                  <button type="button" className="crm-icon-btn crm-icon-danger" aria-label={`Remove ${f.name}`}
                    onClick={() => setPending((p) => p.filter((_, j) => j !== i))}><IconTrash size={12} /></button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <div className="sof-p-sum">
          <PoSummary lines={lines} freight={Number(head.freight || 0)} other={Number(head.other_charges || 0)}
            companyState={next.data?.company_state ?? null} vendorState={vendor?.state ?? null} vendorChosen={Boolean(vendor)} party="party" />
        </div>
      </div>

      <footer className="pof-page-foot">
        <span className="pof-page-total">PO total <b>{rupees(r2(total))}</b></span>
        {!readOnly && error && <span className="error">{error}</span>}
        {!readOnly && (problem ? <span className="sof-hint">{problem}</span> : <span className="sof-ok">Ready to save</span>)}
        <span className="crm-push" />
        {readOnly ? <>
          <button className="btn" onClick={onClose}>Close</button>
          {onEdit && <button className="btn btn-primary" onClick={onEdit}><IconEdit size={14} /> Edit</button>}
        </> : <>
          <button className="btn" disabled={busy} onClick={onClose}>{po ? 'Cancel' : 'Clear'}</button>
          <button className="btn" disabled={!ready} onClick={() => save()}>{busy ? 'Saving…' : 'Save as draft'}</button>
          <button className="btn btn-primary" disabled={!ready} onClick={() => save(true)} title="Saves the order and sends it to an approver">
            <IconCheck size={14} /> Save Purchase Order
          </button>
        </>}
      </footer>
      {pickerOpen && <PartyPicker supplier onClose={() => setPickerOpen(false)}
        onPick={(p) => { setPickerOpen(false); if (p.kind === 'ledger') setHead((h) => ({ ...h, ledger_id: p.ledger.id, vendor_id: '' })) }} />}
    </div>
  )
}

/** Open an attachment in a new tab — a blob URL; browsers refuse data: there. */
async function openData(data: string) {
  const blob = await (await fetch(data)).blob()
  const url = URL.createObjectURL(blob)
  window.open(url, '_blank', 'noopener')
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

/** Mail the order's PDF to the supplier. The address starts as the one on the
 *  vendor master, and can be changed for this mail. */
function SendToVendor({ po, onClose, onSent }: { po: PurchaseOrder; onClose: () => void; onSent: (to: string) => void }) {
  const { user } = useAuth()
  const [to, setTo] = useState(po.vendor_email ?? '')
  const [subject, setSubject] = useState(`Purchase order ${po.number}`)
  const [message, setMessage] = useState([
    `Dear ${po.vendor_contact || po.vendor_name},`, '',
    `Please find attached our purchase order ${po.number}${po.vendor_quote_ref ? ` against your quotation ${po.vendor_quote_ref}` : ''}, for ${rupees(po.grand_total)}.`,
    'Please acknowledge it and confirm the delivery date.',
    '', 'Regards,', po.contact_person || user?.full_name || '',
  ].join('\n'))
  const { busy, error, run } = useRun()
  const ok = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to.trim()) && subject.trim() && message.trim()
  return (
    <Dialog title={`Send ${po.number} to the supplier`} subtitle="The order goes as a PDF attachment." onClose={onClose} footer={
      <>
        {error && <span className="error">{error}</span>}
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" disabled={busy || !ok} onClick={() => void run(async () => {
          const pdf = await purchaseOrderPdfBase64(po)
          await erp.sendPurchaseOrder(po.id, { to: to.trim(), subject: subject.trim(), message, pdf })
          onSent(to.trim())
        }, 'The order could not be sent')}><IconMail size={14} /> {busy ? 'Sending…' : 'Send'}</button>
      </>
    }>
      <div className="crm-form" style={{ padding: '0 20px 12px', gridTemplateColumns: '1fr' }}>
        <Field label="To"><input type="email" value={to} autoFocus placeholder="supplier@company.com" onChange={(e) => setTo(e.target.value)} /></Field>
        {!po.vendor_email && <small className="crm-muted">No email on this supplier. Type one here, or add it in Master › ERP Master › Vendors.</small>}
        <Field label="Subject"><input value={subject} maxLength={200} onChange={(e) => setSubject(e.target.value)} /></Field>
        <Field label="Message"><textarea rows={7} value={message} maxLength={4000} onChange={(e) => setMessage(e.target.value)} /></Field>
      </div>
    </Dialog>
  )
}

const when = (iso?: string | null) => (iso ? new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : null)

/** Where the order stands in approval: a status banner, who it waits on or
 *  who decided, and the timeline from raised to decided — chain rungs too. */
function PoApproval({ po, canRevise, busy, onRevise }: { po: PurchaseOrder; canRevise: boolean; busy: boolean; onRevise: () => void }) {
  const st = po.status
  const decided = !['draft', 'submitted'].includes(st) && st !== 'cancelled'
  const rejected = st === 'rejected'
  type Step = { key: string; tone: 'done' | 'now' | 'bad' | 'todo'; title: string; sub?: string | null; note?: string | null }
  const steps: Step[] = [
    { key: 'raised', tone: 'done', title: `Raised${po.created_by_name ? ` by ${po.created_by_name}` : ''}`, sub: when(po.created_at) },
    st === 'draft'
      ? { key: 'sub', tone: 'todo', title: 'Not submitted yet', sub: 'Submit it to send it for approval' }
      : { key: 'sub', tone: 'done', title: 'Submitted for approval', sub: when(po.submitted_at) },
  ]
  if (po.chain.length) {
    for (const s of po.chain) {
      steps.push({
        key: s.id,
        tone: s.status === 'approved' ? 'done' : s.status === 'rejected' ? 'bad' : s.status === 'pending' ? 'now' : 'todo',
        title: `Level ${s.level} · ${s.status === 'pending' ? 'waiting on' : s.status} ${s.acted_by_name ?? s.reviewer_name ?? s.reviewer_rule.replace(/_/g, ' ')}`,
        sub: when(s.acted_at), note: s.note,
      })
    }
  } else if (st === 'submitted') {
    steps.push({ key: 'wait', tone: 'now', title: 'Awaiting approval', sub: (po.waiting_on ?? []).length ? `Any of: ${(po.waiting_on ?? []).join(', ')}` : 'Anyone with approve-purchases permission' })
  } else if (decided) {
    steps.push({ key: 'dec', tone: rejected ? 'bad' : 'done', title: `${rejected ? 'Rejected' : 'Approved'}${po.reviewed_by_name ? ` by ${po.reviewed_by_name}` : ''}`, sub: when(po.reviewed_at), note: po.review_note })
  }
  if (st === 'cancelled') steps.push({ key: 'cx', tone: 'bad', title: 'Cancelled', note: po.closed_reason })

  const banner = st === 'draft' ? { tone: 'idle', label: 'Draft', text: 'Not yet sent for approval.' }
    : st === 'submitted' ? { tone: 'wait', label: 'Pending approval', text: (po.waiting_on ?? []).length ? `Waiting on ${(po.waiting_on ?? []).join(', ')}` : 'Waiting on an approver' }
      : rejected ? { tone: 'bad', label: 'Rejected', text: `${po.reviewed_by_name ? `${po.reviewed_by_name}: ` : ''}${po.review_note ?? 'No reason given'}` }
        : st === 'cancelled' ? { tone: 'idle', label: 'Cancelled', text: po.closed_reason ?? '' }
          : { tone: 'ok', label: 'Approved', text: `${po.reviewed_by_name ? `by ${po.reviewed_by_name}` : ''}${po.reviewed_at ? ` · ${when(po.reviewed_at)}` : ''}` }

  return (
    <section className="poa">
      <div className={`poa-banner is-${banner.tone}`}>
        <b>{banner.label}</b>
        <span>{banner.text}</span>
        {rejected && canRevise && <button className="btn btn-sm" disabled={busy} onClick={onRevise}>Revise &amp; resubmit</button>}
      </div>
      <ol className="poa-steps">
        {steps.map((s) => (
          <li key={s.key} className={`is-${s.tone}`}>
            <i aria-hidden />
            <div><b>{s.title}</b>{s.sub && <small>{s.sub}</small>}{s.note && <em>“{s.note}”</em>}</div>
          </li>
        ))}
      </ol>
    </section>
  )
}

/** A purchase order, opened: a centred view. The order itself — approval,
 *  lines, tax — on the left; terms, vendor and receipts on the right; every
 *  action in the header. */
function PoDrawer({ id, onClose, onEdit, onChanged }: { id: string; onClose: () => void; onEdit: (po: PurchaseOrder) => void; onChanged: () => void }) {
  const { can } = useAccess()
  const { user } = useAuth()
  const q = useQuery(`erp-po-${id}`, () => erp.purchaseOrder(id))
  const { busy, error, run } = useRun(() => { q.reload(); onChanged() })
  const [prompt, setPrompt] = useState<null | { title: string; action: 'amend' | 'cancel' | 'short-close' | 'waive-ld' }>(null)
  const [receiving, setReceiving] = useState(false)
  const [committed, setCommitted] = useState('')
  const [printing, setPrinting] = useState(false)
  const [sending, setSending] = useState(false)
  const [sentTo, setSentTo] = useState<string | null>(null)
  const nested = Boolean(prompt || receiving || printing || sending)
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && !nested) onClose() }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [nested, onClose])
  const po = q.data
  const buyer = can('can_manage_procurement')

  let head: ReactNode = <div className="pov-ident"><h2>Purchase order</h2></div>
  let tools: ReactNode = null
  let body: ReactNode = <div className="pov-loading"><Loading /></div>
  if (po) {
    const receivable = ['approved', 'acknowledged', 'partially_received'].includes(po.status)
    const share = receivedShare(po)
    const gross = po.lines.reduce((t, l) => t + Number(l.quantity || 0) * Number(l.rate || 0), 0)
    const taxable = Number(po.sub_total)
    const disc = Math.max(0, Math.round((gross - taxable) * 100) / 100)
    const inter = po.is_interstate
    head = (
      <div className="pov-ident">
        <span className="pov-kicker">Purchase order{po.company ? ` · ${po.company}` : ''}</span>
        <h2>{po.number}{po.revision > 0 && <em>rev {po.revision}</em>}<ErpState value={po.status} /></h2>
        <span className="pov-sub">{po.vendor_name} · {rupees(po.grand_total)} · <DateText iso={po.order_date} /></span>
      </div>
    )
    tools = (
      <>
        <button className="btn btn-sm" onClick={() => setPrinting(true)}><IconPrinter size={14} /> Print</button>
        {buyer && (
          <button className="btn btn-sm" disabled={!SENDABLE.includes(po.status)} title={SENDABLE.includes(po.status) ? undefined : 'Only an approved order is sent to the supplier'}
            onClick={() => setSending(true)}><IconMail size={14} /> Send to supplier</button>
        )}
        {po.status === 'draft' && buyer && <>
          <button className="btn btn-sm" onClick={() => onEdit(po)}><IconEdit size={14} /> Edit</button>
          <button className="btn btn-sm btn-primary" disabled={busy} onClick={() => void run(() => erp.submitPurchaseOrder(po.id))}><IconCheck size={14} /> Submit for approval</button>
        </>}
        {po.status === 'submitted' && po.created_by !== user?.id && (
          <DecideBar onDecide={async (a, n) => { await erp.decidePurchaseOrder(po.id, a, n); q.reload(); onChanged() }} />
        )}
        {po.status === 'approved' && buyer && (
          <span className="pov-ack">
            <input type="date" value={committed} onChange={(e) => setCommitted(e.target.value)} title="Supplier's committed delivery date" aria-label="Committed date" />
            <button className="btn btn-sm" disabled={busy} onClick={() => void run(() => erp.acknowledgePurchaseOrder(po.id, committed || undefined))}>Supplier acknowledged</button>
          </span>
        )}
        {receivable && can('can_manage_inventory') && <button className="btn btn-sm btn-primary" onClick={() => setReceiving(true)}>Receive goods</button>}
        {['approved', 'acknowledged'].includes(po.status) && buyer && <button className="btn btn-sm" onClick={() => setPrompt({ title: 'Amend order', action: 'amend' })}>Amend</button>}
        {po.status === 'partially_received' && buyer && <button className="btn btn-sm" onClick={() => setPrompt({ title: 'Short-close order', action: 'short-close' })}>Short-close</button>}
        {Number(po.ld_amount) > 0 && !po.ld_waived && can('can_approve_purchases') && po.created_by !== user?.id && (
          <button className="btn btn-sm" onClick={() => setPrompt({ title: 'Waive liquidated damages', action: 'waive-ld' })}>Waive LD</button>
        )}
        {['draft', 'submitted', 'approved', 'acknowledged', 'rejected'].includes(po.status) && buyer && (
          <button className="btn btn-sm pov-danger" onClick={() => setPrompt({ title: `Cancel ${po.number}`, action: 'cancel' })}>Cancel PO</button>
        )}
      </>
    )
    body = (
      <div className="pov-body">
        <main className="pov-main">
          {sentTo && <Note tone="ok">{po.number} was sent to {sentTo}.</Note>}
          {po.closed_reason && <Note>{po.closed_reason}</Note>}
          {po.is_overdue && <Note>Delivery is overdue.</Note>}
          <section className="pov-card"><PoApproval po={po} canRevise={buyer} busy={busy} onRevise={() => setPrompt({ title: 'Revise & resubmit', action: 'amend' })} /></section>

          <section className="pov-card pov-pad0">
            <header className="pov-card-head"><h3>Items</h3><span>{po.lines.length} {po.lines.length === 1 ? 'line' : 'lines'}{share > 0 ? ` · ${share}% received` : ''}</span></header>
            <div className="table-wrap"><table className="pov-lines">
              <thead><tr>
                <th>#</th><th>Item</th><th>HSN/SAC</th><th>Delivery</th><th className="crm-num">Qty</th><th className="crm-num">Received</th>
                <th className="crm-num">Rate</th><th className="crm-num">Disc</th><th className="crm-num">GST</th><th className="crm-num">Amount</th>
              </tr></thead>
              <tbody>{po.lines.map((l, n) => {
                const got = Number(l.received_qty || 0)
                const full = got >= Number(l.quantity || 0) && got > 0
                return (
                  <tr key={l.id}>
                    <td className="pov-n">{n + 1}</td>
                    <td><b className="pov-item">{l.description}</b>{l.item_code && <small className="pov-code">{l.item_code}</small>}</td>
                    <td className="pov-mono">{l.hsn_sac ?? '—'}</td>
                    <td><DateText iso={l.expected_date} /></td>
                    <td className="crm-num">{qtyText(l.quantity)} <small>{l.uom}</small></td>
                    <td className={`crm-num${full ? ' pov-full' : ''}`}>{got > 0 ? qtyText(l.received_qty) : '—'}</td>
                    <td className="crm-num">{rupees(l.rate ?? '0')}</td>
                    <td className="crm-num">{Number(l.discount_percent ?? 0) > 0 ? `${Number(l.discount_percent)}%` : '—'}</td>
                    <td className="crm-num">{Number(l.gst_percent ?? 0)}%</td>
                    <td className="crm-num pov-amt">{rupees(l.amount ?? '0')}</td>
                  </tr>
                )
              })}</tbody>
            </table></div>
            <div className="pov-totals">
              <div className="pov-words"><span>Amount in words</span><p>{amountInWords(Number(po.grand_total))}</p></div>
              <dl>
                <dt>Subtotal</dt><dd>{rupees(gross)}</dd>
                {disc > 0 && <><dt>Discount</dt><dd className="is-neg">− {rupees(disc)}</dd></>}
                <dt className="is-strong">Taxable amount</dt><dd className="is-strong">{rupees(po.sub_total)}</dd>
                {inter ? <><dt>IGST</dt><dd>{rupees(po.igst ?? po.tax_total)}</dd></>
                  : <><dt>CGST</dt><dd>{rupees(po.cgst ?? 0)}</dd><dt>SGST</dt><dd>{rupees(po.sgst ?? 0)}</dd></>}
                {Number(po.freight) > 0 && <><dt>Freight</dt><dd>{rupees(po.freight)}</dd></>}
                {Number(po.other_charges ?? 0) > 0 && <><dt>Other charges</dt><dd>{rupees(po.other_charges ?? 0)}</dd></>}
                <dt className="is-grand">Grand total</dt><dd className="is-grand">{rupees(po.grand_total)}</dd>
              </dl>
            </div>
          </section>

          {po.receipts.length > 0 && (
            <section className="pov-card">
              <h3 className="pov-h3">Goods receipts</h3>
              {po.receipts.map((g) => (
                <GrnRow key={g.id} grn={g} canReverse={can('can_manage_inventory')} onReversed={() => { q.reload(); onChanged() }} />
              ))}
            </section>
          )}
        </main>

        <aside className="pov-side">
          <section className="pov-card">
            <h3 className="pov-h3">Supplier</h3>
            <div className="pov-vendor">
              <span className="vdl-avatar" aria-hidden>{poInitials(po.vendor_name ?? '?')}</span>
              <div><b>{po.vendor_name}</b><small>{po.vendor_code}</small></div>
            </div>
            {(po.vendor_contact || po.vendor_phone || po.vendor_email) && (
              <p className="pov-notes">{[po.vendor_contact, po.vendor_phone, po.vendor_email].filter(Boolean).join(' · ')}</p>
            )}
            <span className={`pov-tax${inter ? ' is-inter' : ''}`}>{inter ? 'Inter-state · IGST' : 'Intra-state · CGST + SGST'}</span>
          </section>
          <section className="pov-card">
            <h3 className="pov-h3">Order details</h3>
            <dl className="pov-kv">
              <dt>PO date</dt><dd><DateText iso={po.order_date} /></dd>
              <dt>Expected</dt><dd className={po.is_overdue ? 'is-bad' : ''}>{po.expected_date ? <DateText iso={po.expected_date} /> : '—'}</dd>
              <dt>Supplier committed</dt><dd>{po.committed_date ? <DateText iso={po.committed_date} /> : '—'}</dd>
              <dt>Deliver to</dt><dd>{po.warehouse_name ?? '—'}</dd>
              <dt>Payment terms</dt><dd>{po.payment_terms ?? '—'}</dd>
              <dt>Delivery terms</dt><dd>{po.delivery_terms ?? '—'}</dd>
              <dt>Supplier quote</dt><dd>{po.vendor_quote_ref ?? '—'}{po.vendor_quote_date && <> · <DateText iso={po.vendor_quote_date} /></>}</dd>
              <dt>Contact person</dt><dd>{po.contact_person ?? '—'}</dd>
              <dt>Raised by</dt><dd>{po.created_by_name ?? '—'}</dd>
            </dl>
          </section>
          {(Number(po.ld_percent_per_week) > 0 || Number(po.ld_amount) > 0) && (
            <section className="pov-card">
              <h3 className="pov-h3">Late-delivery penalty</h3>
              <dl className="pov-kv">
                <dt>LD rate</dt><dd>{Number(po.ld_percent_per_week)}% / week</dd>
                <dt>LD cap</dt><dd>{Number(po.ld_cap_percent)}%</dd>
                <dt>Accrued</dt><dd className={Number(po.ld_amount) > 0 ? 'is-bad' : ''}>{rupees(po.ld_amount)}{po.ld_waived ? ' (waived)' : ''}</dd>
              </dl>
            </section>
          )}
          {po.notes && <section className="pov-card"><h3 className="pov-h3">Notes</h3><p className="pov-notes">{po.notes}</p></section>}
          {po.terms && <section className="pov-card"><h3 className="pov-h3">Terms &amp; conditions</h3><p className="pov-notes">{po.terms}</p></section>}
          {po.billing_address && <section className="pov-card"><h3 className="pov-h3">Bill to</h3><p className="pov-notes">{po.billing_address}</p></section>}
          {(po.attachments ?? []).length > 0 && (
            <section className="pov-card">
              <h3 className="pov-h3">Attachments</h3>
              <ul className="sof-files">
                {(po.attachments ?? []).map((f) => (
                  <li key={f.id}>
                    <span className="sof-file-ic"><IconSheet size={13} /></span>
                    <button type="button" className="sof-file-name" onClick={() => void erp.poAttachment(po.id, f.id).then((x) => openData(x.data))}>{f.name}</button>
                    <small>{f.by_name}</small>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </aside>
      </div>
    )
  }

  return (
    <div className="pov-backdrop" onMouseDown={(e) => e.target === e.currentTarget && !nested && onClose()}>
      <div className="pov" role="dialog" aria-modal="true" aria-label={po?.number ?? 'Purchase order'}>
        <header className="pov-head">
          {head}
          <div className="pov-tools">{tools}</div>
          <button className="crm-icon-btn pov-close" onClick={onClose} aria-label="Close"><IconClose size={16} /></button>
        </header>
        {error && <div className="pov-error"><ErrorNote>{error}</ErrorNote></div>}
        {body}
      </div>
      {po && printing && <PurchaseOrderPrint po={po} onClose={() => setPrinting(false)} />}
      {po && sending && <SendToVendor po={po} onClose={() => setSending(false)} onSent={(to) => { setSentTo(to); setSending(false) }} />}
      {po && receiving && <ReceiveForm po={po} onClose={() => setReceiving(false)} onDone={() => { setReceiving(false); q.reload(); onChanged() }} />}
      {po && prompt && <ReasonDialog title={prompt.title} danger={prompt.action === 'cancel'} onClose={() => setPrompt(null)}
        onSubmit={async (reason) => { await erp.purchaseOrderReason(po.id, prompt.action, reason); q.reload(); onChanged() }} />}
    </div>
  )
}

/** One goods receipt against the order. */
function GrnRow({ grn, canReverse, onReversed }: { grn: PurchaseOrder['receipts'][number]; canReverse: boolean; onReversed: () => void }) {
  const [reversing, setReversing] = useState(false)
  return (
    <div className="pov-grn">
      <span className="crm-strong pov-mono">{grn.number}</span>
      <DateText iso={grn.received_on} />
      {grn.days_late > 0 && <span className="crm-sub">{grn.days_late} days late · LD {rupees(grn.ld_amount)}</span>}
      <span className="crm-push"><ErpState value={grn.status} /></span>
      {canReverse && grn.status === 'posted' && <button className="btn btn-sm" onClick={() => setReversing(true)}>Reverse</button>}
      {reversing && <ReasonDialog title={`Reverse ${grn.number}`} danger hint="The stock leaves the store again. Refused if it has already moved on."
        onClose={() => setReversing(false)} onSubmit={async (r) => { await erp.reverseGoodsReceipt(grn.id, r); onReversed() }} />}
    </div>
  )
}

function ReceiveForm({ po, onClose, onDone }: { po: PurchaseOrder; onClose: () => void; onDone: () => void }) {
  const warehouses = useQuery('erp-wh-active', () => erp.warehouses(true))
  const [warehouseId, setWarehouseId] = useState(po.warehouse_id ?? '')
  const [challan, setChallan] = useState('')
  const [invoiceRef, setInvoiceRef] = useState('')
  const pending = po.lines.filter((l) => Number(l.pending_qty) > 0)
  const [rows, setRows] = useState(pending.map((l) => ({ id: l.id, received: l.pending_qty, rejected: '0', condition: 'good', serials: '' })))
  const { busy, error, run } = useRun()
  const set = (id: string, patch: Partial<(typeof rows)[number]>) => setRows(rows.map((r) => (r.id === id ? { ...r, ...patch } : r)))
  return (
    <Dialog wide title={`Receive against ${po.number}`} subtitle="Rejected units are recorded, not stocked. Serialised items need one serial per accepted unit." onClose={onClose} footer={
      <>
        {error && <span className="error">{error}</span>}
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" disabled={busy || !warehouseId} onClick={() => void run(async () => {
          await erp.postGoodsReceipt({
            purchase_order_id: po.id, warehouse_id: warehouseId, challan_ref: challan, invoice_ref: invoiceRef,
            lines: rows.filter((r) => Number(r.received) > 0).map((r) => ({
              po_line_id: r.id, received_qty: r.received, rejected_qty: r.rejected || '0', condition: r.condition,
              serials: r.serials.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean),
            })),
          })
          onDone()
        })}>Post GRN</button>
      </>
    }>
      <div style={{ padding: '0 20px 12px' }}>
        <div className="crm-form" style={{ marginBottom: 12 }}>
          <Field label="Into store">
            <select value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
              <option value="">Choose</option>{(warehouses.data ?? []).map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          </Field>
          <Field label="Delivery challan"><input placeholder="e.g. DC-1042" value={challan} onChange={(e) => setChallan(e.target.value)} /></Field>
          <Field label="Supplier invoice"><input placeholder="e.g. INV/24-25/0731" value={invoiceRef} onChange={(e) => setInvoiceRef(e.target.value)} /></Field>
        </div>
        <div className="table-wrap"><table className="crm-lines">
          <thead><tr><th>Line</th><th className="crm-num">Due</th><th className="crm-num">Received</th><th className="crm-num">Rejected</th><th>Condition</th><th>Serials</th></tr></thead>
          <tbody>{pending.map((l) => {
            const r = rows.find((x) => x.id === l.id)!
            return (
              <tr key={l.id}>
                <td>{l.description}</td><td className="crm-num">{qtyText(l.pending_qty)}</td>
                <td className="crm-line-qty"><input placeholder="0" inputMode="decimal" value={r.received} onChange={(e) => set(l.id, { received: e.target.value })} /></td>
                <td className="crm-line-qty"><input placeholder="0" inputMode="decimal" value={r.rejected} onChange={(e) => set(l.id, { rejected: e.target.value })} /></td>
                <td><select value={r.condition} onChange={(e) => set(l.id, { condition: e.target.value })}>{CONDITIONS.map((c) => <option key={c} value={c}>{c}</option>)}</select></td>
                <td>{l.is_serialized ? <textarea rows={2} value={r.serials} placeholder="One per line or comma-separated" onChange={(e) => set(l.id, { serials: e.target.value })} /> : <span className="crm-muted">—</span>}</td>
              </tr>
            )
          })}</tbody>
        </table></div>
      </div>
    </Dialog>
  )
}

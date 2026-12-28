/* Sale Bill — raised against a ledger picked from the party list, or a walk-in customer.
 *
 * Keys: F3 party list · ↑ ↓ move · Enter select · Esc back · F4 customers / suppliers · Ctrl+S save.
 * A bill is saved with its lines and totals; it does not yet move stock or post to the ledger.
 */

import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import QuotationSwitch from '../../components/QuotationSwitch'
import { useQuery } from '../../lib/useQuery'
import { EmptyState, ErrorNote, Loading } from '../../components/ui'
import { IconArrowLeft, IconClose, IconSheet, IconTrash, IconEdit } from '../../components/Icons'
import { FieldSettings, useFieldModes, type FieldDef } from '../../components/ViewSettings'
import { daysFromTodayISO, todayISO } from '../crm/api'
import AskBox from './AskBox'
import ErpDocList from './ErpDocList'
import ErpFormPage from './ErpFormPage'
import PurchaseBillView from './ErpPurchaseView'
import { SaveMenu } from '../crm/QuotationEditor'
import '../../styles/so-form.css'
import { Dialog as CrmDialog } from '../crm/parts'
import { CrmPage } from '../crm/parts'
import { ErpPage, Field, DateText, SearchSelect, useAccess, useRun, type PickOption } from './parts'
import { erp, erpError, rupees, type CustomerAccount, type Item, type Ledger, type OpeningLot, type PurchaseOrder, type SaleBill, type Walkin, type Warehouse } from './api'

const num = (s: string) => Number(s || 0)
/** Saved documents that open as their own form, filled in and read-only, rather than a summary popup.
 *  Edit unlocks the form; saving takes back the stock the document moved and moves the new lines instead. */
const VIEW_AS_FORM: string[] = ['return', 'issue', 'receive', 'purchase_return']

/* ================================================================ the register */

export function ErpQuotation() {
  return <ErpSaleBill kind="quotation" />
}

export function ErpStockIssue() {
  return <ErpSaleBill kind="issue" />
}

export function ErpPurchase() {
  return <ErpSaleBill kind="purchase" />
}

export function ErpStockReceive() {
  return <ErpSaleBill kind="receive" />
}

export function ErpPurchaseReturn() {
  return <ErpSaleBill kind="purchase_return" />
}

export function ErpSaleReturn() {
  return <ErpSaleBill kind="return" />
}

export default function ErpSaleBill({ kind = 'bill' }: { kind?: 'bill' | 'quotation' | 'return' | 'issue' | 'purchase' | 'purchase_return' | 'receive' }) {
  const quote = kind === 'quotation'
  const ret = kind === 'return'
  const issue = kind === 'issue' || kind === 'receive'
  const slim = quote || ret || issue || kind === 'purchase' || kind === 'purchase_return'
  const word = quote ? 'Quotation' : ret ? 'Sale Return' : kind === 'receive' ? 'Stock Receive' : issue ? 'Stock Issue' : kind === 'purchase' ? 'Purchase' : kind === 'purchase_return' ? 'Purchase Return' : 'Sale Bill'
  const { can, loaded } = useAccess()
  const [entryKey, setEntryKey] = useState(0)
  const [view, setView] = useState<'new' | 'list' | null>(null)
  const [q, setQ] = useState('')
  const [shown, setShown] = useState<SaleBill | null>(null)
  const [editBill, setEditBill] = useState<SaleBill | null>(null)
  const list = useQuery<SaleBill[]>(`erp-sale-bills-${kind}-${q}`, () => erp.saleBills({ q: q.trim() || undefined, doc_type: kind }))
  const rows = list.data ?? []
  const shownView = view ?? (!slim && loaded && can('can_manage_billing') ? 'new' : 'list')
  if (!loaded) return <CrmPage><Loading /></CrmPage>
  if (shownView === 'new' && can('can_manage_billing') && !slim) {
    return (
      <CrmPage>
        <SaleBillEntry key={entryKey} inline kind={kind} onClose={() => { setView('list'); list.reload() }}
          onSaved={(again) => { list.reload(); if (again) setEntryKey((n) => n + 1); else setView('list') }} />
      </CrmPage>
    )
  }
  if (slim && shownView === 'new' && can('can_manage_billing')) {
    const back = () => { setView('list'); list.reload() }
    return (
      <CrmPage>
        <ErpFormPage>
          <SaleBillEntry key={entryKey} popup kind={kind} backLabel={`All ${word.toLowerCase()}s`} onClose={back}
            onSaved={(again) => { list.reload(); if (again) setEntryKey((n) => n + 1); else setView('list') }} />
        </ErpFormPage>
      </CrmPage>
    )
  }
  if (kind === 'purchase' && editBill) {
    const done = () => { setEditBill(null); list.reload() }
    return <CrmPage><ErpFormPage><SaleBillEntry popup kind="purchase" viewBill={editBill} editNow backLabel="All purchase bills" onClose={() => setEditBill(null)} onSaved={done} /></ErpFormPage></CrmPage>
  }
  if (quote && shown) {
    return <CrmPage><ErpFormPage><SaleBillEntry popup kind="quotation" viewBill={shown} backLabel="All quotations" onClose={() => setShown(null)} onSaved={() => setShown(null)} /></ErpFormPage></CrmPage>
  }
  // A saved sale return opens as the same form it was made in, filled in and read-only.
  // The same goes for a stock issue, a stock receive and a purchase return.
  if (shown && VIEW_AS_FORM.includes(kind)) {
    return <CrmPage><ErpFormPage><SaleBillEntry popup kind={kind} viewBill={shown} backLabel={kind === 'receive' ? 'All stock receipts' : `All ${word.toLowerCase()}s`} onClose={() => setShown(null)} onSaved={() => { setShown(null); list.reload() }} /></ErpFormPage></CrmPage>
  }
  if (slim) {
    return (
      <CrmPage>
        {quote && <QuotationSwitch active="erp" />}
        <ErpDocList kind={kind as 'quotation' | 'return' | 'issue' | 'purchase' | 'purchase_return' | 'receive'} word={word} rows={rows} loading={!list.data} error={list.error}
          canNew={can('can_manage_billing')} onNew={() => setView('new')} onOpen={(b) => erp.saleBill(b.id).then(setShown)} onEdit={can('can_manage_billing') ? (b) => void erp.saleBill(b.id).then(setEditBill) : undefined} />
        {/* A purchase bill opens the way a sale invoice does; the rest keep the summary popup. */}
        {shown && (kind === 'purchase'
          ? <PurchaseBillView bill={shown} onClose={() => setShown(null)} onEdit={() => { setEditBill(shown); setShown(null) }} />
          : <BillView bill={shown} word={word} onClose={() => setShown(null)} />)}
      </CrmPage>
    )
  }
  return (
    <ErpPage title={word} subtitle={ret ? 'Goods a customer sent back, against a bill or on their own.' : quote ? 'Estimates for a ledger or a walk-in customer. Nothing moves from a quotation.' : 'Bills raised against a ledger or a walk-in customer.'}
             actions={can('can_manage_billing') && <button className="btn btn-primary" onClick={() => setView('new')}>+ New</button>}>
      <section className="card" style={{ padding: 0, overflow: 'hidden' }}>
        <div className="crm-bar itl-bar">
          <div className="crm-search"><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="No. or party" aria-label={`Search ${word}`} /></div>
          <span className="itl-count crm-push">{quote ? 'Quotations' : ret ? 'Returns' : 'Bills'}: <b>{rows.length}</b></span>
        </div>
        {list.error && <ErrorNote>{list.error}</ErrorNote>}
        {list.error ? null : !list.data ? <Loading /> : rows.length === 0 ? (
          <EmptyState icon={<IconSheet size={22} />} title={q ? 'Nothing matches' : quote ? 'No quotations yet' : ret ? 'No sale returns yet' : 'No sale bills yet'} body={q ? 'Change the search.' : 'Add the first one with the Add button.'} />
        ) : (
          <div className="table-wrap"><table className="itl">
            <thead><tr><th>{slim ? 'No.' : 'Bill no.'}</th><th>Date</th><th>Party</th>{slim ? <><th>Station</th><th>Mobile</th><th>{ret ? 'Against bill' : 'Valid till'}</th></> : <><th>Type</th><th>Store</th></>}<th style={{ textAlign: 'right' }}>Taxable</th><th style={{ textAlign: 'right' }}>GST</th><th style={{ textAlign: 'right' }}>Net amount</th>{slim && <th>Status</th>}</tr></thead>
            <tbody>
              {rows.map((b) => (
                <tr key={b.id} style={{ cursor: 'pointer' }} onClick={() => erp.saleBill(b.id).then(setShown)}>
                  <td className="crm-code">{b.number}</td><td><DateText iso={b.bill_date} /></td><td><b>{b.party_name}</b></td>
                  {slim ? <><td>{b.station ?? '—'}</td><td>{b.mobile ?? '—'}</td><td>{ret ? (b.against_number ?? '—') : b.valid_till ? <DateText iso={b.valid_till} /> : '—'}</td></>
                    : <><td>{b.bill_type === 'cash' ? 'Cash' : 'Credit'}</td><td>{b.warehouse_name ?? '—'}</td></>}
                  <td style={{ textAlign: 'right' }}>{rupees(b.sub_total)}</td><td style={{ textAlign: 'right' }}>{rupees(b.tax_total)}</td><td style={{ textAlign: 'right' }}><b>{rupees(b.grand_total)}</b></td>
                  {slim && <td><span className="mh-card-badge">{b.status === 'open' ? 'Open' : b.status}</span></td>}
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </section>
      {shown && <BillView bill={shown} word={word} onClose={() => setShown(null)} />}
    </ErpPage>
  )
}

/** A saved quotation as a printable page, in a window of its own. */
function printQuotation(b: SaleBill) {
  const esc = (v: unknown) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const w = window.open('', '_blank', 'width=900,height=700')
  if (!w) return
  const rows = (b.lines ?? []).map((l) => `<tr><td>${l.line_no}</td><td>${esc(l.description)}</td><td class="r">${num(l.quantity)} ${esc(l.uom ?? '')}</td><td class="r">${esc(rupees(l.rate))}</td><td class="r">${num(l.gst_percent)}%</td><td class="r">${esc(rupees(l.amount))}</td></tr>`).join('')
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(b.number)}</title><style>body{font:13px 'Segoe UI',Arial,sans-serif;margin:32px;color:#111}h1{font-size:22px;margin:0 0 4px}table{border-collapse:collapse;width:100%;margin-top:18px}th,td{padding:8px 10px;border-bottom:1px solid #ddd;text-align:left}th{background:#f3f5f8;font-size:11px;text-transform:uppercase;letter-spacing:.05em}.r{text-align:right}.meta{color:#556;margin:2px 0}.tot{margin-top:14px;text-align:right;font-size:14px}</style></head><body><h1>Quotation ${esc(b.number)}</h1><div class="meta">${esc(b.party_name)}${b.station ? ' · ' + esc(b.station) : ''}${b.mobile ? ' · ' + esc(b.mobile) : ''}</div><div class="meta">Date ${esc(b.bill_date)}${b.valid_till ? ' · Valid till ' + esc(b.valid_till) : ''}</div><table><thead><tr><th>Sr</th><th>Item</th><th class="r">Qty</th><th class="r">Rate</th><th class="r">GST</th><th class="r">Amount</th></tr></thead><tbody>${rows}</tbody></table><div class="tot">Taxable ${esc(rupees(b.sub_total))} · GST ${esc(rupees(b.tax_total))} · <b>Net ${esc(rupees(b.grand_total))}</b></div></body></html>`)
  w.document.close()
  w.focus()
  setTimeout(() => w.print(), 250)
}

function BillView({ bill, word, onClose }: { bill: SaleBill; word: string; onClose: () => void }) {
  return (
    <CrmDialog wide title={`${word} ${bill.number}`} subtitle={`${bill.party_name} · ${bill.bill_type === 'cash' ? 'Cash' : 'Credit'}${bill.warehouse_name ? ` · ${bill.warehouse_name}` : ''}`} onClose={onClose}
               footer={<button className="btn btn-primary crm-push" onClick={onClose}>Close</button>}>
      <div style={{ overflowY: 'auto', minHeight: 0, flex: 1 }}>
        <div className="table-wrap"><table className="itl">
          <thead><tr><th>Sr</th><th>Item</th><th>S.Stock</th><th style={{ textAlign: 'right' }}>Qty</th><th style={{ textAlign: 'right' }}>Free</th><th style={{ textAlign: 'right' }}>Rate</th><th style={{ textAlign: 'right' }}>GST %</th><th style={{ textAlign: 'right' }}>Amount</th></tr></thead>
          <tbody>{(bill.lines ?? []).map((l) => (
            <tr key={l.id}><td>{l.line_no}</td><td>{l.description}</td><td>{l.lot_no ?? '—'}</td><td style={{ textAlign: 'right' }}>{num(l.quantity)} {l.uom ?? ''}</td><td style={{ textAlign: 'right' }}>{num(l.free_qty) || '—'}</td>
              <td style={{ textAlign: 'right' }}>{rupees(l.rate)}</td><td style={{ textAlign: 'right' }}>{num(l.gst_percent)}</td><td style={{ textAlign: 'right' }}>{rupees(l.amount)}</td></tr>
          ))}</tbody>
        </table></div>
        <p style={{ textAlign: 'right', margin: '12px 4px' }}>Taxable {rupees(bill.sub_total)} · GST {rupees(bill.tax_total)} · <b>Net {rupees(bill.grand_total)}</b></p>
      </div>
    </CrmDialog>
  )
}

/* ================================================================ the entry screen */

type Party = { kind: 'ledger'; ledger: Ledger } | { kind: 'walkin'; walkin: Walkin | null }
interface Row { /** The pending order line this one was brought in from. */ poLine?: string; item: Item | null; text: string; lot: string; qty: string; free: string; uom: string; mrp: string; rate: string; dis: string; gst: string }
const blankRow = (): Row => ({ item: null, text: '', lot: '', qty: '', free: '', uom: '', mrp: '', rate: '', dis: '', gst: '' })
const MIN_ROWS = 8

/** The header fields of each document, for Form Fields: what can be hidden, made mandatory or moved. */
export function headerFields(kind: string): FieldDef[] {
  const h = (key: string, label: string, extra: Partial<FieldDef> = {}): FieldDef => ({ key, label, section: 'header', ...extra })
  const date = h('date', 'Date', { initial: 'mandatory' })
  const number = h('number', 'Number (assigned)', { fixed: true })
  const narration = h('narration', 'Narration')
  switch (kind) {
    case 'receive': return [h('party', 'Received from', { fixed: true }), number, date, h('store', 'Store'), narration, h('value', 'Value (shown only)', { optionalOnly: true })]
    case 'issue': return [h('party', 'Issued to', { fixed: true }), number, date, h('store', 'Store'), narration, h('value', 'Value (shown only)', { optionalOnly: true })]
    case 'return': case 'purchase_return': return [h('party', kind === 'return' ? 'Party' : 'Supplier', { fixed: true }), number, date, h('store', 'Store'), h('against', 'Against bill'), h('outstanding', 'Outstanding'), narration]
    case 'purchase': return [h('party', 'Supplier', { fixed: true }), number, date, h('store', 'Store'), h('supinv', 'Supplier invoice no.'), h('supdate', 'Invoice date'), h('type', 'Type (Credit / Cash)'), narration]
    case 'quotation': return [h('party', 'Party', { fixed: true }), number, date, h('validtill', 'Valid till'), narration]
    default: return [h('party', 'Party', { fixed: true }), number, date, h('type', 'Type (Credit / Cash)'), h('store', 'Store')]
  }
}
const UNITS = ['Nos', 'Pcs', 'Box', 'Set', 'Roll', 'Mtr', 'Kg', 'Ltr', 'Pair', 'Lot', 'Hrs', 'Job']
const GST_RATES = ['0', '5', '12', '18', '28']

function rowAmount(r: Row, mode: '%' | '₹') {
  const gross = num(r.qty) * num(r.rate)
  const after = Math.max(mode === '%' ? gross - (gross * num(r.dis)) / 100 : gross - num(r.dis), 0)
  return { gross, taxable: after, tax: (after * num(r.gst)) / 100, amount: after + (after * num(r.gst)) / 100 }
}

const cell: React.CSSProperties = { border: 0, background: 'transparent', width: '100%', padding: '6px 8px', font: 'inherit', outline: 'none' }
const right: React.CSSProperties = { ...cell, textAlign: 'right' }

export function SaleBillEntry({ onClose, onSaved, kind = 'bill', inline = false, popup = false, backLabel, viewBill, editNow }: { /** A saved document shown as the form, filled in and read-only. */ viewBill?: SaleBill; /** Open it ready for changes. */ editNow?: boolean; onClose: () => void; /** On a page of its own: the way back to the list, in the top bar. */ backLabel?: string; onSaved: (again: boolean) => void; kind?: 'bill' | 'quotation' | 'return' | 'issue' | 'purchase' | 'purchase_return' | 'receive'; inline?: boolean; /** In a popup: no page chrome, themed cards. */ popup?: boolean }) {
  const quote = kind === 'quotation'
  const ret = kind === 'return' || kind === 'purchase_return'
  const recv = kind === 'receive'
  const issue = kind === 'issue' || recv
  const pret = kind === 'purchase_return'
  const pur = kind === 'purchase' || pret
  const rp = ret || pur
  const slim = quote || ret || issue || pur
  const word = quote ? 'Quotation' : pret ? 'Purchase Return' : ret ? 'Sale Return' : recv ? 'Stock Receive' : issue ? 'Stock Issue' : pur ? 'Purchase Bill' : 'Sale Bill'
  const [supInv, setSupInv] = useState(viewBill?.supplier_inv_no ?? '')
  const [recvFrom, setRecvFrom] = useState(viewBill && (kind === 'issue' || kind === 'receive') ? viewBill.party_name : '')
  const pl = pur || issue
  const defs = useMemo(() => headerFields(kind), [kind])
  const fields = useFieldModes(`erp-doc-${kind}`, defs)
  const cardy = rp || (issue && popup)
  const [supInvDate, setSupInvDate] = useState(viewBill?.supplier_inv_date ?? todayISO())
  const [against, setAgainst] = useState(viewBill?.against_number ?? '')
  const [cur, setCur] = useState(0)
  // The number this document will be given when it is saved: generated, not typed.
  const nextNoQ = useQuery<{ number: string | null }>(`erp-next-no-${kind}`, () => erp.nextSaleBillNumber(kind ?? 'bill', new Date().toISOString().slice(0, 10)))
  const nextNo = viewBill?.number ?? nextNoQ.data?.number ?? null
  const [billPick, setBillPick] = useState(false)
  type PickBill = { id: string; number: string | null; customer_name: string; kind: string; invoice_date: string; grand_total: string; src: 'invoice' | 'bill' }
  const billsList = useQuery<PickBill[]>('erp-return-bills', async () => {
    const [inv, sb] = await Promise.all([pret ? Promise.resolve([]) : erp.invoices({}), erp.saleBills({ doc_type: pret ? 'purchase' : 'bill' })])
    return [
      ...inv.map((i) => ({ id: i.id, number: i.number, customer_name: i.customer_name, kind: i.kind, invoice_date: i.invoice_date, grand_total: i.grand_total, src: 'invoice' as const })),
      ...sb.map((x) => ({ id: x.id, number: x.number, customer_name: x.party_name, kind: 'bill', invoice_date: x.bill_date, grand_total: x.grand_total, src: 'bill' as const })),
    ].sort((p, q) => q.invoice_date.localeCompare(p.invoice_date))
  }, { enabled: ret })
  const [validTill, setValidTill] = useState(() => viewBill?.valid_till ?? daysFromTodayISO(15))
  const [confirming, setConfirming] = useState(false)
  /** A saved quotation opens read-only; Edit unlocks it. */
  const [editing, setEditing] = useState(Boolean(editNow))
  const [viewStatus, setViewStatus] = useState(viewBill?.status ?? 'open')
  const readOnly = Boolean(viewBill) && !editing
  const stores = useQuery<Warehouse[]>('erp-sb-stores', () => erp.warehouses(true))
  const itemsQ = useQuery<Item[]>('erp-sb-items', () => erp.items({ active_only: true }))
  const [party, setParty] = useState<Party | null>(null)
  // A saved document shows its party's details too, not only the name.
  useEffect(() => {
    if (!viewBill?.ledger_id) return
    let live = true
    erp.ledger(viewBill.ledger_id).then((ledger) => { if (live) setParty({ kind: 'ledger', ledger }) }).catch(() => {})
    return () => { live = false }
  }, [viewBill?.ledger_id])
  const [pickerOpen, setPickerOpen] = useState(false)
  /** A purchase: the supplier's orders still waiting for stock, offered once the supplier is chosen. */
  const [pending, setPending] = useState<PurchaseOrder[] | null>(null)
  /** The orders this purchase bill was loaded from. */
  const [againstOrders, setAgainstOrders] = useState<string[]>([])
  const [walkinOpen, setWalkinOpen] = useState(false)
  const [date, setDate] = useState(viewBill?.bill_date ?? todayISO())
  const [type, setType] = useState<'credit' | 'cash'>(viewBill?.bill_type ?? 'credit')
  const [store, setStore] = useState(viewBill?.warehouse_id ?? '')
  const [mode, setMode] = useState<'%' | '₹'>('%')
  const [rows, setRows] = useState<Row[]>(() => viewBill
    ? (viewBill.lines ?? []).map((l) => ({ ...blankRow(), poLine: l.po_line_id ?? undefined, lot: l.lot_no ?? '', text: l.description, qty: String(num(l.quantity)), free: num(l.free_qty) ? String(num(l.free_qty)) : '', uom: l.uom ?? '', mrp: l.mrp, rate: String(num(l.rate)), dis: num(l.discount_percent) ? String(num(l.discount_percent)) : '', gst: String(num(l.gst_percent)) }))
    : Array.from({ length: rp ? 5 : MIN_ROWS }, blankRow))
  const [focus, setFocus] = useState<number | null>(null)       // the row whose item box is open
  const [hot, setHot] = useState(0)
  const [lots, setLots] = useState<Record<string, OpeningLot[]>>({})
  const [notes, setNotes] = useState(viewBill?.notes ?? '')
  const { busy, error, run } = useRun()
  const { can } = useAccess()
  const storeList = stores.data ?? []
  const storeId = store || storeList.find((w) => w.is_default)?.id || storeList[0]?.id || ''
  // A sale, a purchase return or a stock issue takes stock out of the chosen store, so only what that store holds is offered.
  const outflow = Boolean(kind) && (kind === 'bill' || kind === 'purchase_return' || kind === 'issue')
  const stockHere = useQuery(`erp-sb-stock-${storeId}`, () => erp.stock({ warehouse_id: storeId }), { enabled: outflow && Boolean(storeId) })
  const heldHere = useMemo(() => {
    const m = new Map<string, number>()
    ;(stockHere.data ?? []).filter((r) => r.condition === 'good').forEach((r) => m.set(r.item_id, (m.get(r.item_id) ?? 0) + Number(r.available_qty || 0)))
    return m
  }, [stockHere.data])
  const goods = useMemo(() => (itemsQ.data ?? []).filter((i) => i.is_active && (pur || recv ? i.can_be_purchased !== false : i.can_be_sold !== false)
    && (!outflow || !stockHere.data || !i.is_stocked || (heldHere.get(i.id) ?? 0) > 0)), [itemsQ.data, pur, recv, outflow, stockHere.data, heldHere])
  // A saved document's lines carry the item's id; once the item list is in, the item picker shows each one.
  useEffect(() => {
    if (!viewBill || !itemsQ.data) return
    const byId = new Map(itemsQ.data.map((i) => [i.id, i]))
    setRows((cur) => cur.some((r, i) => !r.item && viewBill.lines?.[i]?.item_id && byId.has(viewBill.lines[i].item_id!))
      ? cur.map((r, i) => { const it = r.item ? null : byId.get(viewBill.lines?.[i]?.item_id ?? ''); return it ? { ...r, item: it } : r })
      : cur)
  }, [viewBill, itemsQ.data])
  const itemOptions: PickOption[] = useMemo(() => goods.map((g) => ({ value: g.id, label: `${g.code} · ${g.name}`,
    hint: [g.hsn_sac && `HSN ${g.hsn_sac}`, `₹${num(g.standard_cost || g.sale_price).toLocaleString('en-IN')} / ${g.uom}`].filter(Boolean).join(' · ') })), [goods])
  // Sale return: the same item dropdown as the sales order (sale rate and stock in the hint).
  const saleOptions: PickOption[] = useMemo(() => goods.map((g) => ({ value: g.id, label: `${g.code} · ${g.name}`,
    hint: [[g.make, g.model].filter(Boolean).join(' '), g.hsn_sac && `HSN ${g.hsn_sac}`, `₹${num(g.sale_price).toLocaleString('en-IN')} / ${g.uom}`,
      g.is_stocked && `${num(g.available_qty)} in stock`].filter(Boolean).join(' · '),
    tag: g.item_type === 'service' ? 'Service' : undefined })), [goods])
  const partyName = viewBill ? viewBill.party_name : !party ? '' : party.kind === 'ledger' ? party.ledger.name : party.walkin?.name ?? 'Walk-in Customer'

  const update = (i: number, patch: Partial<Row>) => setRows((c) => {
    const next = c.map((r, j) => (j === i ? { ...r, ...patch } : r))
    return next.slice(0, next.length).concat(next.every((r) => r.text || r.item) ? [blankRow()] : [])
  })

  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (pickerOpen || walkinOpen || confirming) return
      if (e.key === 'F3') { e.preventDefault(); setPickerOpen(true) }
      else if ((e.key === 's' && (e.ctrlKey || e.metaKey)) || e.key === 'F10') { e.preventDefault(); ask() }
      else if (e.key === 'Escape' && focus === null) onClose()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })

  async function loadLots(item: Item) {
    if (!storeId || lots[item.id]) return
    try { const l = await erp.openingLots(item.id, storeId); setLots((c) => ({ ...c, [item.id]: l.filter((x) => num(x.quantity) > 0) })) } catch { setLots((c) => ({ ...c, [item.id]: [] })) }
  }

  const [note, setNote] = useState<string | null>(null)
  useEffect(() => { if (!note) return; const id = setTimeout(() => setNote(null), 5000); return () => clearTimeout(id) }, [note])

  /** Choosing a bill brings its items in, ready to change to what came back. */
  async function bringIn(b: { id: string; number: string | null; customer_name: string; src: 'invoice' | 'bill' }) {
    setAgainst(b.number ?? '')
    try {
      let got: Array<{ item_id: string | null; description: string; quantity: string; uom?: string | null; rate?: string; discount_percent?: string; gst_percent?: string }>
      if (b.src === 'invoice') {
        const inv = await erp.invoice(b.id)
        got = (inv.lines ?? []).filter((l) => !(l as { is_charge?: boolean }).is_charge)
      } else {
        got = (await erp.saleBill(b.id)).lines ?? []
      }
      const made: Row[] = got.map((l) => {
        const item = (itemsQ.data ?? []).find((x) => x.id === l.item_id) ?? null
        return { item, text: l.description, lot: '', qty: String(num(l.quantity)), free: '', uom: l.uom ?? item?.uom ?? '', mrp: '', rate: String(num(l.rate ?? '0') || ''), dis: num(l.discount_percent ?? '0') ? String(num(l.discount_percent ?? '0')) : '', gst: String(num(l.gst_percent ?? '0')) }
      })
      if (made.length) {
        setMode('%')
        setRows([...made, ...Array.from({ length: Math.max(1, (rp ? 5 : MIN_ROWS) - made.length) }, blankRow)])
        setNote(`${made.length} item${made.length === 1 ? '' : 's'} brought in from ${b.number ?? 'the bill'}`)
      }
      if (!party) {
        const ls = await erp.ledgers()
        const match = ls.find((l) => l.name === b.customer_name)
        if (match) setParty({ kind: 'ledger', ledger: match })
      }
    } catch { setNote('The bill’s items could not be loaded') }
  }

  /** Orders of this supplier that are approved and not yet fully received. */
  async function offerPending(ledgerId: string) {
    try {
      const open = (await erp.purchaseOrders({ status: 'pending', ledger_id: ledgerId })).filter((o) => o.lines.some((l) => num(l.pending_qty) > 0))
      if (open.length) setPending(open)
    } catch { /* the bill can be made without them */ }
  }

  /** The loaded lines come in ready to change to what actually came; the orders they are against show above the items. */
  function bringOrders(picked: PendingLine[]) {
    const made: Row[] = picked.map(({ line: l }): Row => {
      const item = (itemsQ.data ?? []).find((x) => x.id === l.item_id) ?? null
      return { poLine: l.id, item, text: l.description, lot: '', qty: String(num(l.pending_qty)), free: '', uom: l.uom ?? item?.uom ?? '', mrp: '', rate: String(num(l.rate ?? '0') || ''), dis: num(l.discount_percent ?? '0') ? String(num(l.discount_percent ?? '0')) : '', gst: String(num(l.gst_percent ?? '0')) }
    })
    if (!made.length) return
    setRows((cur) => [...cur.filter((r) => r.item || r.text.trim()), ...made, blankRow()])
    const numbers = [...new Set(picked.map((x) => x.order.number))]
    setAgainstOrders((cur) => [...new Set([...cur, ...numbers])])
    setNote(`${made.length} item${made.length === 1 ? '' : 's'} brought in from ${numbers.join(', ')}`)
  }

  function pickItem(i: number, item: Item) {
    update(i, { item, text: item.name, uom: item.uom, rate: String((issue || pur ? num(item.standard_cost) || num(item.sale_price) : num(item.sale_price)) || ''), mrp: '', gst: issue ? '0' : String(num(pur ? item.purchase_gst_percent ?? item.gst_percent : item.gst_percent)), qty: rows[i].qty || '1', lot: '' })
    setFocus(null)
    void loadLots(item)
  }

  function pickLot(i: number, lotNo: string) {
    const lot = (lots[rows[i].item?.id ?? ''] ?? []).find((l) => l.lot_no === lotNo)
    update(i, lot ? { lot: lotNo, mrp: num(lot.mrp) ? String(num(lot.mrp)) : '', rate: num(lot.rate_a) ? String(num(lot.rate_a)) : rows[i].rate } : { lot: '' })
  }

  const used = rows.filter((r) => r.item || r.text.trim())
  const totals = used.reduce((t, r) => { const a = rowAmount(r, mode); return { gross: t.gross + a.gross, taxable: t.taxable + a.taxable, tax: t.tax + a.tax, amount: t.amount + a.amount, qty: t.qty + num(r.qty) } }, { gross: 0, taxable: 0, tax: 0, amount: 0, qty: 0 })
  const bad = used.some((r) => !(num(r.qty) > 0))
  const emptyField: Record<string, boolean> = { narration: !notes.trim(), against: !against.trim(), supinv: !supInv.trim(), supdate: !supInvDate, validtill: !validTill, store: !storeId, date: !date }
  const missing = Object.keys(emptyField).some((k) => fields.mode(k) === 'mandatory' && emptyField[k] && defs.some((d) => d.key === k))
  const blockedBase = issue ? (!recvFrom.trim() ? (recv ? 'Say who it is received from' : 'Choose who it is issued to (F3)') : null) ?? (!storeId ? (recv ? 'Choose the store it is received into' : 'Choose the store the stock comes from') : null) ?? (used.length === 0 ? 'Add at least one item' : bad ? 'Enter the quantity on every line' : null) : !party && !viewBill ? (pur ? 'Choose the supplier (F3)' : 'Choose the party (F3)') : used.length === 0 ? 'Add at least one item' : bad ? 'Enter the quantity on every line' : null

  const blocked = blockedBase ?? (missing ? 'Fill in the fields marked *' : null)

  function ask() { if (!blocked && !readOnly) setConfirming(true) }

  function save(after?: 'send' | 'preview', draft = false) {
    if (blocked) return
    setConfirming(false)
    void run(async () => {
      const lineItemIds = new Map((viewBill?.lines ?? []).map((l) => [l.description, l.item_id]))
      const made = await (viewBill ? (b: Record<string, unknown>) => erp.updateQuotation(viewBill.id, b) : erp.createSaleBill)({
        doc_type: kind, ...(draft ? { draft: true } : {}), valid_till: quote ? validTill || undefined : undefined,
        bill_date: date, bill_type: type, against_number: ret ? against || undefined : undefined,
        ...(kind === 'purchase' ? { supplier_inv_no: supInv.trim() || undefined, supplier_inv_date: supInvDate || undefined } : {}),
        warehouse_id: storeId || undefined, notes: notes || undefined,
        ...(issue ? { issued_to: recvFrom.trim() } : viewBill ? { ledger_id: viewBill.ledger_id ?? undefined, walkin_id: viewBill.walkin_id ?? undefined } : party!.kind === 'ledger' ? { ledger_id: party!.ledger.id } : party!.walkin ? { walkin_id: party!.walkin.id } : { walkin_bill: true }),
        lines: used.map((r) => ({
          item_id: r.item?.id ?? lineItemIds.get(r.text.trim()) ?? undefined, description: r.item?.name ?? r.text.trim(), lot_no: r.lot || undefined, quantity: r.qty, free_qty: r.free || '0', uom: r.uom || undefined,
          mrp: r.mrp || '0', rate: r.rate || '0', gst_percent: r.gst || '0', po_line_id: r.poLine,
          ...(mode === '%' ? { discount_percent: r.dis || '0' } : { discount_amount: r.dis || '0' }),
        })),
      })
      if (viewBill) {
        if (after === 'send') {
          await erp.setQuotationStatus(viewBill.id, 'sent')
          globalThis.location.href = `mailto:?subject=${encodeURIComponent(`Quotation ${made.number}`)}&body=${encodeURIComponent(`Please find quotation ${made.number} for ${made.party_name}. Net amount ${rupees(made.grand_total)}.`)}`
        } else if (after === 'preview') printQuotation(made)
        onSaved(false)
        return
      }
      // A stock issue or receipt goes straight back to its list; bills ask whether to enter the next one.
      onSaved(false)
    }, quote ? 'The quotation could not be saved' : ret ? 'The sale return could not be saved' : pret ? 'The purchase return could not be saved' : pur ? 'The purchase bill could not be saved' : 'The bill could not be saved')
  }

  const star = (k: string) => (fields.mode(k) === 'mandatory' && !defs.find((d) => d.key === k)?.fixed ? <b style={{ color: 'var(--danger-text, #c0392b)' }}> *</b> : null)
  const headNodes: Record<string, ReactNode> = {
    party: recv ? (
      <label className="sb-f sb-f-name" style={{ gridColumn: 'span 6', cursor: 'pointer' }} onClick={() => setPickerOpen(true)}><span>Received from <b style={{ color: 'var(--danger-text, #c0392b)' }}>*</b></span>
        <input readOnly value={recvFrom} placeholder="Select party… (F3)" style={{ cursor: 'pointer' }} onFocus={() => !recvFrom && setPickerOpen(true)} aria-label="Received from" /></label>
    ) : issue ? (
      <label className="sb-f sb-f-name" style={{ gridColumn: 'span 4', cursor: 'pointer' }} onClick={() => setPickerOpen(true)}><span>Issued to <b style={{ color: 'var(--danger-text, #c0392b)' }}>*</b></span>
        <input readOnly value={recvFrom} placeholder="Select ledger… (F3)" style={{ cursor: 'pointer' }} onFocus={() => !recvFrom && setPickerOpen(true)} aria-label="Issued to" /></label>
    ) : (
      <label className="sb-f sb-f-name" style={{ gridColumn: 'span 6', cursor: 'pointer' }} onClick={() => setPickerOpen(true)}>
        <span>{pur ? 'Supplier' : 'Name'} <b style={{ color: 'var(--danger-text, #c0392b)' }}>*</b></span>
        <input readOnly value={partyName} placeholder={pur ? 'Select supplier…' : 'Select party…'} style={{ cursor: 'pointer' }} onFocus={() => !party && setPickerOpen(true)} aria-label="Party" />
      </label>
    ),
    number: <label className="sb-f sb-f-no" style={{ gridColumn: 'span 2', opacity: 0.85 }}><span>{slim && (!pur || pret) ? 'No.' : 'Bill no.'}</span><input readOnly value={nextNo ?? '…'} title="The number this will be saved under" aria-label="Number" /></label>,
    date: <label className="sb-f sb-f-date" style={{ gridColumn: 'span 2' }}><span>Date{star('date')}</span><input type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label="Date" /></label>,
    store: <label className="sb-f sb-f-store" style={{ gridColumn: 'span 3' }}><span>Store{star('store')}</span>
      <select value={storeId} onChange={(e) => { setStore(e.target.value); setLots({}) }} aria-label="Store">{storeList.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select></label>,
    outstanding: (() => {
      const l = party?.kind === 'ledger' ? party.ledger : null
      const shown = l ? `${rupees(Number(l.balance || 0))}${Number(l.balance || 0) ? (l.balance_type === 'cr' ? ' Cr' : ' Dr') : ''}` : ''
      return <label className="sb-f sb-f-out" style={{ gridColumn: 'span 2' }}><span>Outstanding</span><input readOnly value={shown} placeholder="—" style={{ textAlign: 'right' }} aria-label="Outstanding" title="The party's balance on the ledger" /></label>
    })(),
    narration: <label className="sb-f" style={{ gridColumn: 'span 5' }}><span>Narration{star('narration')}</span><input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={readOnly ? '—' : 'Optional'} aria-label="Narration" /></label>,
    value: <label className="sb-f sb-f-out" style={{ gridColumn: 'span 4' }}><span>Value</span><input readOnly value={rupees(totals.amount)} style={{ textAlign: 'right' }} aria-label="Value" /></label>,
    against: (
      <label className="sb-f sb-f-against" style={{ gridColumn: 'span 5', cursor: readOnly ? 'default' : 'pointer' }} onClick={() => { if (!readOnly) setBillPick(true) }}>
        <span style={{ whiteSpace: 'nowrap', display: 'inline-flex', alignItems: 'center', marginRight: 14 }}>Against bill{star('against')}</span>
        <input readOnly value={against} placeholder={readOnly ? '—' : 'Pick the bill'} style={{ cursor: 'pointer' }} aria-label="Against bill"
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); setBillPick(true) } }} />
        {against && !readOnly && <button type="button" className="crm-icon-btn" aria-label="Clear the bill" onClick={(e) => { e.stopPropagation(); setAgainst('') }}>×</button>}</label>
    ),
    supinv: <label className="sb-f" style={{ gridColumn: 'span 3' }}><span>Supplier inv.{star('supinv')}</span><input value={supInv} maxLength={40} onChange={(e) => setSupInv(e.target.value)} placeholder="As on their bill" aria-label="Supplier invoice number" /></label>,
    supdate: <label className="sb-f" style={{ gridColumn: 'span 3' }}><span>Inv. date{star('supdate')}</span><input type="date" value={supInvDate} max={todayISO()} onChange={(e) => setSupInvDate(e.target.value)} aria-label="Supplier invoice date" /></label>,
    type: <label className="sb-f" style={{ gridColumn: 'span 3' }}><span>Type</span>
      <select value={type} onChange={(e) => setType(e.target.value as 'credit' | 'cash')} aria-label="Bill type"><option value="credit">Credit</option><option value="cash">Cash</option></select></label>,
    validtill: <label className="sb-f" style={{ gridColumn: 'span 3' }}><span>Valid till{star('validtill')}</span><input type="date" value={validTill} min={date} onChange={(e) => setValidTill(e.target.value)} aria-label="Valid till" /></label>,
  }

  return (
    <div style={inline || popup ? undefined : { position: 'fixed', inset: 0, zIndex: 70, background: 'var(--bg, #f5f6fa)', display: 'flex', flexDirection: 'column', padding: '16px 28px' }}>
    <div className={popup ? (kind === 'return' || issue || kind === 'purchase' || kind === 'purchase_return' ? `sb sb-classic sret${issue ? ' sstk' : ''}${kind === 'purchase' ? ' spur' : ''}${pret ? ' sprt' : ''}${readOnly ? ' sb-viewonly' : ''}` : `sb sb-themed sbe${pl ? ' pur' : ''}${issue ? ' stk' : ''}${readOnly ? ' sb-viewonly' : ''}`) : 'sb sb-page'} style={popup ? undefined : { flex: 1, minHeight: inline ? 'calc(100vh - 150px)' : 0, display: 'flex', flexDirection: 'column' }}>
      <div className="sb-bar">
        <span className="sb-bar-icon" aria-hidden><IconSheet size={17} /></span>
        <div className="sb-bar-text">
          <h2 className="sb-title">{word}</h2>
          <span className="sb-bar-status">{viewBill ? <><i />{viewBill.number} · {!quote ? (viewBill.status === 'draft' ? 'Draft' : 'Saved') : (({ sent: 'Sent', accepted: 'Accepted', rejected: 'Rejected', expired: 'Expired', failed: 'Failed to send' } as Record<string, string>)[viewStatus] ?? 'Open')}{editing ? ' · editing' : ''}</> : <><i className="is-new" />New · not saved yet</>}</span>
        </div>
        <span className="sb-bar-gap" />
        <FieldSettings defs={defs} sections={[{ id: 'header', label: 'Details' }]} modes={fields.modes} order={fields.order} onSave={fields.save} onReset={fields.reset} />
        {popup && backLabel && <button type="button" className="btn btn-sm" onClick={onClose}><IconArrowLeft size={14} /> {backLabel}</button>}
        {viewBill && can('can_manage_billing') && (editing
          ? !quote ? <button type="button" className="btn btn-sm btn-primary" disabled={busy || !!blocked} onClick={ask}>{busy ? 'Saving…' : 'Save changes'}</button> : <SaveMenu busy={busy || !!blocked} decided={false} label="Save changes" onSave={ask} onSend={() => save('send')} onPreview={() => save('preview')} />
          : <button type="button" className="btn btn-sm" onClick={() => setEditing(true)}><IconEdit size={14} /> Edit</button>)}
        {viewBill && quote && can('can_manage_billing') && (
          <select className="btn btn-sm" aria-label="Mark as" value="" disabled={busy}
                  onChange={(e) => { const v = e.target.value; if (v) void run(async () => { await erp.setQuotationStatus(viewBill.id, v); setViewStatus(v) }, 'The status could not be changed') }}>
            <option value="">Mark as…</option><option value="sent">Sent</option><option value="accepted">Accepted</option><option value="rejected">Rejected</option>
            <option value="expired">Expired</option><option value="failed">Failed to send</option>
          </select>
        )}
        {!popup && <button type="button" className="btn btn-sm" onClick={onClose}>{inline ? `All ${quote ? 'quotations' : ret ? 'returns' : 'bills'}` : 'Close'} <kbd>Esc</kbd></button>}
      </div>
      {popup && pl && <div className="pof-tab"><IconSheet size={15} /> {pret ? 'Return information' : recv ? 'Receive information' : issue ? 'Issue information' : 'Bill information'}</div>}
      <div className="sb-head">
        {fields.orderOf('header').map((k) => <Fragment key={k}>{fields.mode(k) === 'hide' ? null : headNodes[k]}</Fragment>)}
      </div>
      {party?.kind === 'walkin' && (
        <div className="muted-sm" style={{ padding: '6px 14px' }}>
          {party.walkin ? `${party.walkin.name}${party.walkin.mobile ? ` · ${party.walkin.mobile}` : ''}` : 'No customer details taken.'}{' '}
          <button type="button" className="link-btn" onClick={() => setWalkinOpen(true)}>{party.walkin ? 'Change' : 'Add details'}</button>
        </div>
      )}
      {pur && kind !== 'purchase' && againstOrders.length > 0 && (
        <div style={{ padding: '4px 14px' }}>
          <span className="sb-chip" style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '5px 12px', borderRadius: 999, border: '1px solid var(--brand)', background: 'var(--brand-soft)', fontSize: 13 }}>
            Against <b>{againstOrders.join(', ')}</b>
            <button type="button" className="crm-icon-btn" aria-label="Not against these orders" title="Not against these orders" onClick={() => { setAgainstOrders([]); setRows((cur) => cur.map((r) => ({ ...r, poLine: undefined }))) }}>×</button>
          </span>
        </div>
      )}
      <section style={{ display: 'contents' }}>
      {popup && (
        <div className="sb-lines-bar">
          {pl ? <h3 className="pof-tab"><IconSheet size={15} /> Item details</h3> : <h3>Items</h3>}
          {!issue && (
            <span className="sb-lines-tools"><label>Discount <span className="sb-mini-seg">
              {(['%', '₹'] as const).map((m) => <button key={m} type="button" className={mode === m ? 'is-on' : ''} onClick={() => setMode(m)}>{m}</button>)}
            </span></label></span>
          )}
        </div>
      )}
      <div className="sb-grid" style={{ flex: 1, minHeight: 0, overflow: 'auto' }}>
        <table style={{ width: '100%', tableLayout: 'fixed' }}>
          <thead style={{ position: 'sticky', top: 0, zIndex: 2 }}><tr>
            <th className="sb-c-sr" style={{ width: 44 }}>Sr</th><th>Item name <kbd>F2</kbd></th>{rp && <th style={{ width: 100 }}>HSN/SAC</th>}{!slim && <th style={{ width: 130 }}>S.Stock</th>}<th style={{ width: 80, textAlign: 'right' }}>Qty</th>{!issue && <th style={{ width: 70, textAlign: 'right' }}>Free</th>}
            <th style={{ width: 70 }}>Unit</th>{!slim && <th style={{ width: 90, textAlign: 'right' }}>M.R.P.</th>}<th style={{ width: 100, textAlign: 'right' }}>{issue ? 'Cost' : 'Rate'}</th>
            {!issue && <th style={{ width: 120 }}>Dis
              <span className="sb-mini-seg">{(['%', '₹'] as const).map((m) => <button key={m} type="button" className={mode === m ? 'is-on' : ''} onClick={() => setMode(m)}>{m}</button>)}</span></th>}
            {!issue && <th style={{ width: 80, textAlign: 'right' }}>GST %</th>}<th style={{ width: 120, textAlign: 'right' }}>{issue ? 'Value' : 'Amount'}</th>{(pl || quote) && <th style={{ width: 36 }} />}
          </tr></thead>
          <tbody>
            {(popup ? rows.slice(0, Math.max(2, rows.reduce((n, x, k) => (x.text.trim() || x.item ? k + 2 : n), 0))) : rows).map((r, i) => {
              const amt = rowAmount(r, mode).amount
              const rowLots = r.item ? lots[r.item.id] ?? [] : []
              const needle = r.text.trim().toLowerCase()
              const hits = focus === i && !r.item ? goods.filter((g) => !needle || [g.code, g.name, g.barcode].some((x) => x && x.toLowerCase().includes(needle))).slice(0, 8) : []
              return (
                <tr key={i}>
                  <td className="sb-c-sr" data-label="Sr">{i + 1}</td>
                  <td style={{ position: 'relative' }} data-label="Item name" onFocusCapture={kind === 'return' || issue || kind === 'purchase' || pret ? () => setCur(i) : undefined}>
                    {kind === 'return' && (r.item || !r.text.trim()) ? (
                      <SearchSelect label={`Item, line ${i + 1}`} value={r.item?.id ?? ''} clearable placeholder="Search item name or code…" empty="No item matches"
                        options={saleOptions} onChange={(id) => { const it = goods.find((g) => g.id === id); if (it) pickItem(i, it); else update(i, { item: null, text: '', rate: '', gst: '', uom: '', qty: '' }) }} />
                    ) : pl ? (
                      <SearchSelect label={`Item, line ${i + 1}`} value={r.item?.id ?? ''} clearable placeholder="Search item name or code…" empty="No item matches"
                        options={itemOptions} onChange={(id) => { const it = goods.find((g) => g.id === id); if (it) pickItem(i, it); else update(i, { item: null, text: '', rate: '', gst: '', uom: '', qty: '' }) }} />
                    ) : <input value={r.text} style={cell} aria-label={`Item, line ${i + 1}`} placeholder={i === 0 ? 'Type the item name or code' : ''}
                           onFocus={() => { setFocus(i); setHot(0); setCur(i) }} onBlur={() => setTimeout(() => setFocus((f) => (f === i ? null : f)), 150)}
                           onChange={(e) => update(i, { text: e.target.value, item: null })}
                           onKeyDown={(e) => {
                             if (e.key === 'ArrowDown') { e.preventDefault(); setHot((h) => Math.min(h + 1, hits.length - 1)) }
                             else if (e.key === 'ArrowUp') { e.preventDefault(); setHot((h) => Math.max(h - 1, 0)) }
                             else if (e.key === 'Enter' && hits[hot]) { e.preventDefault(); pickItem(i, hits[hot]) }
                             else if (e.key === 'Escape') { e.stopPropagation(); setFocus(null) }
                           }} />}
                    {hits.length > 0 && (
                      <div style={{ position: 'absolute', left: 0, top: '100%', zIndex: 5, minWidth: 340, background: 'var(--surface, #fff)', border: '1px solid var(--border)', borderRadius: 8, boxShadow: '0 8px 24px rgba(0,0,0,.15)' }}>
                        {hits.map((g, n) => (
                          <div key={g.id} onMouseDown={(e) => { e.preventDefault(); pickItem(i, g) }} onMouseEnter={() => setHot(n)}
                               style={{ padding: '6px 10px', cursor: 'pointer', background: n === hot ? 'var(--brand-soft)' : undefined, display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                            <span><b>{g.name}</b> <span className="muted-sm">{g.code}</span></span><span className="muted-sm">{num(g.sale_price) ? rupees(g.sale_price) : ''}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </td>
                  {rp && <td data-label="HSN / SAC"><input readOnly tabIndex={-1} value={(r.item as { hsn_sac?: string | null } | null)?.hsn_sac ?? ''} style={cell} aria-label={`HSN/SAC, line ${i + 1}`} /></td>}
                  {!slim && (<td data-label="S.Stock">{rowLots.length > 0
                    ? <select value={r.lot} style={cell} aria-label={`S.Stock, line ${i + 1}`} onChange={(e) => pickLot(i, e.target.value)}><option value="">—</option>{rowLots.map((l) => <option key={l.id} value={l.lot_no}>{l.lot_no} ({num(l.quantity)})</option>)}</select>
                    : <input value={r.lot} style={cell} disabled={!r.item} aria-label={`S.Stock, line ${i + 1}`} onChange={(e) => update(i, { lot: e.target.value })} />}</td>)}
                  <td data-label="Qty"><input value={r.qty} inputMode="decimal" style={right} aria-label={`Quantity, line ${i + 1}`} onChange={(e) => update(i, { qty: e.target.value.replace(/[^\d.]/g, '') })} /></td>
                  {!issue && <td data-label="Free"><input value={r.free} inputMode="decimal" style={right} aria-label={`Free, line ${i + 1}`} onChange={(e) => update(i, { free: e.target.value.replace(/[^\d.]/g, '') })} /></td>}
                  <td data-label="Unit">{pl
                    ? <SearchSelect label={`Unit, line ${i + 1}`} value={r.uom} onChange={(v) => update(i, { uom: v })} options={[...(r.uom && !UNITS.includes(r.uom) ? [r.uom] : []), ...UNITS].map((u) => ({ value: u, label: u }))} placeholder="Nos" empty="No match" />
                    : <input value={r.uom} style={cell} aria-label={`Unit, line ${i + 1}`} onChange={(e) => update(i, { uom: e.target.value })} />}</td>
                  {!slim && <td data-label="M.R.P."><input value={r.mrp} inputMode="decimal" style={right} aria-label={`MRP, line ${i + 1}`} onChange={(e) => update(i, { mrp: e.target.value.replace(/[^\d.]/g, '') })} /></td>}
                  <td data-label={issue ? 'Cost' : 'Rate'}><input value={r.rate} inputMode="decimal" style={right} aria-label={`Rate, line ${i + 1}`} onChange={(e) => update(i, { rate: e.target.value.replace(/[^\d.]/g, '') })} /></td>
                  {!issue && <td data-label={`Discount ${mode}`}><input value={r.dis} inputMode="decimal" style={right} aria-label={`Discount, line ${i + 1}`} onChange={(e) => update(i, { dis: e.target.value.replace(/[^\d.]/g, '') })} /></td>}
                  {!issue && <td data-label="GST %">{pur
                    ? <select value={r.gst} style={cell} aria-label={`GST %, line ${i + 1}`} onChange={(e) => update(i, { gst: e.target.value })}>{[...(r.gst && !GST_RATES.includes(r.gst) ? [r.gst] : []), ...GST_RATES].map((g) => <option key={g} value={g}>{g}%</option>)}</select>
                    : <input value={r.gst} inputMode="decimal" style={right} aria-label={`GST %, line ${i + 1}`} onChange={(e) => update(i, { gst: e.target.value.replace(/[^\d.]/g, '') })} />}</td>}
                  <td className="sb-c-amt" data-label={issue ? 'Value' : 'Amount'}>{pur ? rupees(amt) : amt ? rupees(amt) : ''}</td>
                  {(pl || quote) && <td className="sb-c-x" data-label="">{(r.item || r.text.trim()) && <button type="button" className="sb-del" title="Remove line" aria-label={`Remove line ${i + 1}`} onClick={() => setRows((c) => (c.length > 1 ? c.filter((_, j) => j !== i) : [blankRow()]))}><IconTrash size={13} /></button>}</td>}
                </tr>
              )
            })}
            {(kind === 'return' || issue || kind === 'purchase' || pret) && popup && Array.from({ length: Math.max(0, 8 - Math.max(2, rows.reduce((n, x, k) => (x.text.trim() || x.item ? k + 2 : n), 0))) }, (_, p) => (
              <tr key={`pad-${p}`} className="sb-pad">{Array.from({ length: 2 + (rp ? 1 : 0) + (!slim ? 2 : 0) + 4 + (!issue ? 3 : 0) + ((pl || quote) ? 1 : 0) }, (_, c) => <td key={c} />)}</tr>
            ))}
          </tbody>
        </table>
      </div>
      </section>
      {cardy && (
        <div className="sof-panels" style={{ gridTemplateAreas: "'a sum'", gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 360px)', padding: '16px 16px 12px' }}>
          {(issue || kind === 'purchase' || pret) && (
            <section className="pof-sec sdt sof-p-it">
              <header className="pof-sec-head"><h3>Item details</h3></header>
              {(() => {
                const it = rows[cur]?.item ?? null
                const x = it as unknown as { code?: string; hsn_sac?: string | null; gst_percent?: string; available_qty?: string; is_stocked?: boolean; uom?: string; sale_price?: string; standard_cost?: string } | null
                return it && x ? (
                  <dl className="sdt-dl">
                    <dt>Item</dt><dd title={it.name}>{it.name}{x.code && <small> ({x.code})</small>}</dd>
                    <dt>HSN / GST</dt><dd>{x.hsn_sac || '—'} · {Number(x.gst_percent || 0)}%</dd>
                    <dt>Stock</dt><dd>{x.is_stocked ? `${Number(x.available_qty || 0)} ${x.uom ?? ''}` : 'Not stocked'}</dd>
                    <dt>Rates</dt><dd>Sale {rupees(Number(x.sale_price || 0))} · Purchase {rupees(Number(x.standard_cost || 0))}</dd>
                  </dl>
                ) : <p className="muted-sm" style={{ margin: 0 }}>Move to an item row to see its stock and rates.</p>
              })()}
            </section>
          )}
          {kind !== 'purchase' && !pret && <section className="pof-sec sdt sof-p-a">
            <header className="pof-sec-head"><h3>{ret ? 'Item details' : pur && !pret ? 'Bill details' : issue ? (recv ? 'Receive details' : 'Issue details') : 'Return details'}</h3></header>
            {ret ? (() => {
              const it = rows[cur]?.item ?? null
              const x = it as unknown as { code?: string; hsn_sac?: string | null; gst_percent?: string; available_qty?: string; is_stocked?: boolean; uom?: string; sale_price?: string; standard_cost?: string } | null
              return it && x ? (
                <dl className="sdt-dl">
                  <dt>Item</dt><dd title={it.name}>{it.name}{x.code && <small> ({x.code})</small>}</dd>
                  <dt>HSN / GST</dt><dd>{x.hsn_sac || '—'} · {Number(x.gst_percent || 0)}%</dd>
                  <dt>Stock</dt><dd>{x.is_stocked ? `${Number(x.available_qty || 0)} ${x.uom ?? ''}` : 'Not stocked'}</dd>
                  <dt>Rates</dt><dd>Sale {rupees(Number(x.sale_price || 0))} · Purchase {rupees(Number(x.standard_cost || 0))}</dd>
                </dl>
              ) : <p className="muted-sm" style={{ margin: 0 }}>Move to an item row to see its stock and rates.</p>
            })() : null}
            {!ret && (<>
            {issue
              ? <p className="muted-sm" style={{ margin: 0 }}>{recv ? `Received from ${recvFrom.trim() || '—'}` : `Issued to ${recvFrom.trim() || '—'}`}. Items are valued at their cost, with no GST. This records the {recv ? 'receipt' : 'issue'}; stock levels and ledgers are not changed by it yet.</p>
              : pur && !pret
              ? <p className="muted-sm" style={{ margin: 0 }}>{supInv ? `Supplier invoice ${supInv}.` : 'Add the supplier\u2019s own invoice number when you have it.'} {type === 'credit' ? 'A credit bill falls due after the supplier\u2019s credit days.' : 'A cash bill has no due date.'} Stock and the supplier's balance are not changed by a purchase bill yet.</p>
              : <p className="muted-sm" style={{ margin: 0 }}>{against ? `Against bill ${against}.` : 'Not linked to a bill — pick one with Against bill when you can.'} {pret ? 'Saving takes the returned quantity out of the chosen store, so it cannot be more than the good stock there.' : `Stock and the party's balance are not changed by a sale return yet.`}</p>}
            </>)}
          </section>}
          {(kind === 'purchase' || pret) && (
            <section className="pof-sec sdt sof-p-pa">
              <header className="pof-sec-head"><h3>Supplier</h3></header>
              {party?.kind === 'ledger' ? (
                <dl className="sdt-dl">
                  <dt>Name</dt><dd title={party.ledger.name}>{party.ledger.name}</dd>
                  <dt>GSTIN</dt><dd>{party.ledger.gstin || 'Unregistered'}</dd>
                  <dt>Mobile</dt><dd>{party.ledger.mobile || party.ledger.mobile1 || '—'}</dd>
                  <dt>Balance</dt><dd>{rupees(Number(party.ledger.balance || 0))}{Number(party.ledger.balance || 0) ? (party.ledger.balance_type === 'cr' ? ' Cr' : ' Dr') : ''}</dd>
                  {pret ? <><dt>Against bill</dt><dd>{against || '—'}</dd></> : <><dt>Supplier inv.</dt><dd>{supInv.trim() || '—'}</dd></>}
                </dl>
              ) : <p className="muted-sm" style={{ margin: 0 }}>No supplier chosen.</p>}
            </section>
          )}
          {kind === 'return' && (
            <section className="pof-sec sdt sof-p-pa">
              <header className="pof-sec-head"><h3>Party</h3></header>
              {party?.kind === 'ledger' ? (
                <dl className="sdt-dl">
                  <dt>Name</dt><dd title={party.ledger.name}>{party.ledger.name}</dd>
                  <dt>GSTIN</dt><dd>{party.ledger.gstin || 'Unregistered'}</dd>
                  <dt>Mobile</dt><dd>{party.ledger.mobile || party.ledger.mobile1 || '—'}</dd>
                  <dt>Outstanding</dt><dd>{rupees(Number(party.ledger.balance || 0))}{Number(party.ledger.balance || 0) ? (party.ledger.balance_type === 'cr' ? ' Cr' : ' Dr') : ''}</dd>
                  <dt>Against bill</dt><dd>{against || '—'}</dd>
                </dl>
              ) : party?.kind === 'walkin' ? (
                <dl className="sdt-dl">
                  <dt>Name</dt><dd>{party.walkin?.name ?? 'Walk-in Customer'}</dd>
                  <dt>Mobile</dt><dd>{party.walkin?.mobile || '—'}</dd>
                  <dt>Against bill</dt><dd>{against || '—'}</dd>
                </dl>
              ) : <p className="muted-sm" style={{ margin: 0 }}>No party chosen.</p>}
            </section>
          )}
          <section className="pof-sec sof-p-sum">
            <header className="pof-sec-head"><h3>Charges &amp; tax summary</h3></header>
            <div style={{ display: 'grid', gap: 4, fontSize: 12.5 }}>
              {([['Subtotal', totals.gross], ['Total discount', totals.gross - totals.taxable], ['Taxable amount', totals.taxable], ['GST', totals.tax]] as const).map(([k, v]) => (
                <div key={k} style={{ display: 'flex', justifyContent: 'space-between' }}><span>{k}</span><span>{rupees(v)}</span></div>
              ))}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 6, padding: '10px 14px', borderRadius: 10, background: 'var(--brand)', color: '#fff', fontSize: 16, fontWeight: 700 }}>
                <span style={{ fontSize: 12, letterSpacing: '.06em', textTransform: 'uppercase' }}>Net amount</span><span>{rupees(totals.amount)}</span></div>
            </div>
          </section>
        </div>
      )}
      {(!issue || popup) && (
      <div className={cardy ? 'pof-page-foot' : undefined} style={cardy ? undefined : { display: 'flex', alignItems: 'center', gap: 20, flexWrap: 'wrap', padding: '10px 14px', borderTop: '1px solid var(--border)', background: 'var(--surface, #fff)' }}>
          {!slim && <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Narration (optional)" aria-label="Narration" style={{ maxWidth: 280 }} />}
          {cardy ? <span className="pof-page-total">{recv ? 'Receive' : issue ? 'Issue' : pur && !pret ? 'Bill' : 'Return'} total <b>{rupees(totals.amount)}</b></span> : <>
            <span className="muted-sm">Items <b>{used.length}</b> · Qty <b>{totals.qty}</b></span>
            <span className="muted-sm">Taxable <b>{rupees(totals.taxable)}</b></span>
            <span className="muted-sm">GST <b>{rupees(totals.tax)}</b></span>
            <span style={{ fontSize: 16 }}>Net <b>{rupees(totals.amount)}</b></span></>}
          {error ? <span className="error">{error}</span> : blocked ? <span className={cardy ? 'sof-hint' : 'lf-foot-note lf-foot-link'}>{blocked}</span> : cardy && !viewBill && <span className="sof-ok">Ready to save</span>}
          <span className="crm-push" style={{ marginLeft: 'auto' }} />
          {cardy && !viewBill
            ? <button className="btn" onClick={() => { setRows(Array.from({ length: MIN_ROWS }, blankRow)); setParty(null); setAgainst(''); setAgainstOrders([]); setNotes(''); setSupInv(''); setRecvFrom('') }}>Clear</button>
            : <button className="btn" onClick={onClose}>{viewBill ? 'Close' : 'Cancel'}</button>}
          {(!viewBill || editing) && <button className="btn btn-primary" disabled={busy || !!blocked} onClick={ask}>{busy ? 'Saving…' : viewBill ? 'Save changes' : `Save ${word} (Ctrl+S)`}</button>}
        </div>
      )}
      {issue && !popup && (
        <>
          <div className="sb-foot">
            <section className="sb-panel">
              <h4>Item details</h4>
              {(() => {
                const it = rows[cur]?.item ?? null
                const x = it as unknown as { code?: string; hsn_sac?: string | null; gst_percent?: string; available_qty?: string; is_stocked?: boolean; uom?: string; sale_price?: string; standard_cost?: string } | null
                return it && x ? (
                  <dl>
                    <dt>Item</dt><dd title={it.name}>{it.name}{x.code && <small> ({x.code})</small>}</dd>
                    <dt>HSN / GST</dt><dd>{x.hsn_sac || '—'} · {Number(x.gst_percent || 0)}%</dd>
                    <dt>Stock</dt><dd>{x.is_stocked ? `${Number(x.available_qty || 0)} ${x.uom ?? ''}` : 'Not stocked'}</dd>
                    <dt>Rates</dt><dd>Sale {rupees(Number(x.sale_price || 0))} · Purchase {rupees(Number(x.standard_cost || 0))}</dd>
                  </dl>
                ) : <p className="muted-sm" style={{ margin: 0 }}>Move to an item row to see its stock and rates.</p>
              })()}
            </section>
            <section className="sb-panel">
              <h4>Stock issue</h4>
              <dl>
                <dt>Effect</dt><dd style={{ whiteSpace: 'normal' }}>Stock goes out (qty −) at running cost: Stock Variance Dr, Stock in Hand Cr.</dd>
                <dt>Issued To</dt><dd>{recvFrom.trim() || '—'}</dd>
              </dl>
            </section>
            <section className="sb-panel">
              <dl><dt>Items / Qty</dt><dd>{used.length} / {totals.qty}</dd></dl>
              <div className="sb-net" style={{ margin: '8px 0' }}><span>Total Value</span><b>{rupees(totals.amount)}</b></div>
              {error && <p className="error sb-error">{error}</p>}
              <div className="sb-save">
                <button type="button" className="btn sb-save-btn" disabled={busy || !!blocked} onClick={ask}>{busy ? 'Saving…' : 'Save Stock Issue'} <kbd>Ctrl+S</kbd></button>
              </div>
            </section>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 18, padding: '8px 16px', background: 'var(--brand, #0b3d6e)', color: '#fff', fontSize: 12.5, borderRadius: '0 0 12px 12px' }}>
            <span><kbd>Esc</kbd> Back</span>
            <span><kbd>F10</kbd> Save</span>
            <span style={{ marginLeft: 'auto', opacity: 0.85 }}>No GST — stock at cost</span>
          </div>
        </>
      )}
      {note && (
        <div role="status" style={{ position: 'fixed', top: 70, right: 24, zIndex: 90, maxWidth: 360, padding: '12px 16px', borderRadius: 12, background: '#fff', border: '1px solid var(--border)', borderLeft: '4px solid var(--brand)', boxShadow: '0 16px 40px rgba(15,23,42,.22)' }}>
          <b>{note}</b>
          {!note.includes('could not') && <div className="muted-sm">Change the quantities to what came back; delete rows you do not need.</div>}
        </div>
      )}
      {billPick && !readOnly && <BillPicker title={party ? `${partyName} — ${pret ? 'purchase' : 'sale'} bills` : pret ? 'Purchase bills' : 'Sale bills'} bills={(billsList.data ?? []).filter((b) => b.kind !== 'credit_note' && b.number && (!party || b.customer_name === partyName))}
        onClose={() => setBillPick(false)} onPick={(b) => { setBillPick(false); void bringIn(b) }} />}
      {confirming && <AskBox title={`Save this ${quote ? 'quotation' : pret ? 'purchase return' : ret ? 'sale return' : pur ? 'purchase bill' : 'bill'}?`} sub={`Total ${rupees(totals.amount)}`} yes="Yes" onYes={() => save()} onNo={() => setConfirming(false)} />}
      {pickerOpen && !readOnly && (!viewBill || issue) && <PartyPicker supplier={pur} firstTab={issue ? 'all' : undefined} accounts={issue && !recv} onClose={() => setPickerOpen(false)} onPick={(p) => { setPickerOpen(false); if (p.kind === 'customer' || p.kind === 'row') return; if (recv || issue) { if (p.kind === 'ledger') setRecvFrom(p.ledger.name); else if (p.kind === 'walkin') setRecvFrom(p.walkin?.name ?? 'Walk-in Customer'); return } setParty(p); if (p.kind === 'walkin') setWalkinOpen(true); if (pur && p.kind === 'ledger') void offerPending(p.ledger.id) }} />}
      {pending && <PendingOrders party={party?.kind === 'ledger' ? party.ledger.name : ''} orders={pending} onClose={() => setPending(null)} onBring={(os) => { setPending(null); bringOrders(os) }} />}
      {walkinOpen && <WalkinDetails current={party?.kind === 'walkin' ? party.walkin : null} onClose={() => setWalkinOpen(false)} onDone={(w) => { setWalkinOpen(false); setParty({ kind: 'walkin', walkin: w }) }} />}
    </div>
    </div>
  )
}

/* ================================================================ party list */

type Tab = 'all' | 'customers' | 'suppliers'
const WALKIN_ROW = Symbol('walkin')

/** One line of the party list, whether it comes from a ledger or from a customer record. */
interface PickRow {
  id: string; name: string; city: string; gstin: string; balance: string; address: string[]; phone: string; tags: string[]
  source: { kind: 'ledger'; ledger: Ledger } | { kind: 'customer'; customer: CustomerAccount } | { kind: 'row'; id: string }
}
export type { PickRow }
export type PickResult = Party | { kind: 'customer'; customer: CustomerAccount } | { kind: 'row'; id: string }

const fromLedger = (l: Ledger): PickRow => ({
  id: l.id, name: l.name, city: l.city ?? '', gstin: l.gstin ?? '',
  balance: `${rupees(l.balance)}${num(l.balance) ? ` ${l.balance_type === 'dr' ? 'Dr' : 'Cr'}` : ''}`,
  address: [[l.address1, l.address2, l.address3].filter(Boolean).join(', '), [l.city, l.pincode].filter(Boolean).join(' – ')],
  phone: l.mobile ?? '', tags: [l.account_group, l.gstin ? 'Registered' : 'Unregistered', l.state].filter(Boolean) as string[],
  source: { kind: 'ledger', ledger: l },
})
/** The Select Party list. With `customers` it lists those (the invoice form bills customer
 *  records); without, it lists ledgers. Either way a walk-in row sits on top. */
export function PartyPicker({ onClose, onPick, customers, rows: given, noWalkin = true, supplier = false, firstTab, accounts = false, title, lastCol = 'Outstanding' }: { onClose: () => void; onPick: (p: PickResult) => void; customers?: CustomerAccount[]; rows?: PickRow[]; noWalkin?: boolean; /** A purchase: suppliers first, titled Select Supplier. */ supplier?: boolean; /** The tab it opens on (a voucher's cash line starts on All Ledgers). */ firstTab?: Tab; /** Every account, with its group and balance: a stock issue goes to any ledger, not just a party. */ accounts?: boolean; /** The heading, when not Select Party / Select Supplier. */ title?: string; /** What the right-hand column (a row's `balance`) holds, e.g. Mobile for CRM customers. */ lastCol?: string }) {
  const fixed = Boolean(given)
  const ledgers = useQuery<Ledger[]>('erp-sb-ledgers', () => erp.ledgers(), { enabled: !fixed })
  const [tab, setTab] = useState<Tab>(accounts ? 'all' : firstTab ?? (supplier ? 'suppliers' : 'customers'))
  const [msg, setMsg] = useState('')
  const [q, setQ] = useState('')
  const [hot, setHot] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => inputRef.current?.focus(), [])
  // While the list is open the page behind it stays put, as under every Dialog.
  useEffect(() => {
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = previous }
  }, [])
  const needle = q.trim().toLowerCase()
  const loaded = given ?? ledgers.data
  const list: Array<PickRow | typeof WALKIN_ROW> = useMemo(() => {
    const match = (r: PickRow) => !needle || [r.name, r.city, r.phone, r.gstin, accounts ? r.tags[0] : ''].some((x) => x && x.toLowerCase().includes(needle))
    const rows = given
      ? given.filter(match)
      : (ledgers.data ?? []).filter((l) => l.is_active && (tab === 'all' || (tab === 'customers' ? /debtor/i.test(l.account_group) : /creditor/i.test(l.account_group)))).map(fromLedger).filter(match)
    const walkin = !noWalkin && (fixed || tab !== 'suppliers') && (!needle || 'walk-in customer'.includes(needle))
    return walkin ? [WALKIN_ROW, ...rows] : rows
  }, [given, ledgers.data, tab, needle])
  const at = Math.min(hot, Math.max(list.length - 1, 0))
  const current = list[at]
  /* A sale is raised against a customer account. A ledger picked here gets its account made (or refreshed) first. */
  const pick = async (row: PickRow | typeof WALKIN_ROW | undefined) => {
    if (!row) return
    if (row === WALKIN_ROW) { onPick({ kind: 'walkin', walkin: null }); return }
    setMsg('')
    if (customers && row.source.kind === 'ledger') {
      try { onPick({ kind: 'customer', customer: await erp.customerFromLedger(row.source.ledger.id) }) }
      catch (err) { setMsg(erpError(err, `${row.source.ledger.name} could not be used for a sale.`)) }
      return
    }
    onPick(row.source)
  }
  const next = (t: Tab): Tab => (t === 'customers' ? 'suppliers' : 'customers')

  function key(e: React.KeyboardEvent) {
    if (e.key === 'ArrowDown') { e.preventDefault(); setHot(Math.min(at + 1, list.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHot(Math.max(at - 1, 0)) }
    else if (e.key === 'Enter') { e.preventDefault(); pick(current) }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose() }
    else if (e.key === 'F4' && !fixed && !accounts) { e.preventDefault(); setTab(next(tab)); setHot(0) }
  }
  const led = current && current !== WALKIN_ROW ? current : null
  const tabBtn = (t: Tab, label: string) => <button type="button" className={`btn btn-sm${tab === t ? ' btn-primary' : ''}`} onClick={() => { setTab(t); setHot(0); setMsg(''); inputRef.current?.focus() }}>{label}</button>
  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 80, background: 'rgba(15,23,42,.45)', display: 'grid', placeItems: 'center' }} onKeyDown={key} onClick={onClose}>
      <div className={`card${accounts ? ' pp-ledgers' : ''}`} style={{ width: accounts ? 'min(900px, 94vw)' : 'min(900px, 94vw)', height: accounts ? 'min(520px, 84vh)' : 'min(560px, 90vh)', padding: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 16px', borderBottom: '1px solid var(--border)' }}>
          <b>{title ?? (accounts ? 'Ledgers' : supplier ? 'Select Supplier' : 'Select Party')}</b>{!fixed && !accounts && <>{tabBtn('all', 'All Ledgers')}{tabBtn('customers', 'Customers')}{tabBtn('suppliers', 'Suppliers')}</>}
          <span className="crm-push muted-sm">{list.length} found</span>
          <button type="button" className="crm-icon-btn" style={{ marginLeft: 'auto' }} aria-label="Close" title="Close (Esc)" onClick={onClose}><IconClose size={16} /></button>
        </div>
        <div style={{ padding: '8px 16px' }}><input ref={inputRef} value={q} onChange={(e) => { setQ(e.target.value); setHot(0) }} placeholder={accounts ? 'Type to search' : 'Search by name, city or mobile'} aria-label="Search the party list" style={{ width: '100%' }} /></div>
        {msg && <div className="note-warn" role="status" style={{ margin: '0 16px 8px', padding: '8px 12px', borderRadius: 8, background: 'var(--warn-soft, #fbf0d6)', fontSize: 13 }}>{msg}</div>}
        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', overscrollBehavior: 'contain' }}>
          {!loaded ? <Loading /> : (
            <table className="itl"><thead style={{ position: 'sticky', top: 0 }}>{accounts ? <tr><th>Ledger name</th><th>Group</th><th style={{ textAlign: 'right' }}>Balance</th></tr> : <tr><th>Party name</th><th>City</th><th>GSTIN</th><th style={{ textAlign: 'right' }}>{lastCol}</th></tr>}</thead>
              <tbody>
                {list.map((row, n) => {
                  const r = row === WALKIN_ROW ? null : row
                  return (
                    <tr key={r?.id ?? 'walkin'} ref={(el) => { if (el && n === at) el.scrollIntoView({ block: 'nearest' }) }} onClick={() => pick(row)} onMouseEnter={() => setHot(n)}
                        style={{ cursor: 'pointer', background: n === at ? 'var(--brand-soft)' : undefined }}>
                      <td><b>{r ? r.name : 'Walk-in Customer'}</b></td>{accounts ? <td>{r?.tags[0] ?? ''}</td> : <><td>{r?.city ?? ''}</td><td className="itl-mono">{r?.gstin ?? ''}</td></>}
                      <td style={{ textAlign: 'right' }}>{r ? r.balance : rupees(0)}</td>
                    </tr>
                  )
                })}
                {list.length === 0 && <tr><td colSpan={4} className="muted-sm" style={{ padding: 18 }}>{accounts ? 'No ledger matches.' : 'No party matches.'}</td></tr>}
              </tbody></table>
          )}
        </div>
        <div style={{ padding: '10px 16px', borderTop: '1px solid var(--border)', background: 'var(--surface-2, #fffbea)', minHeight: 84, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, fontSize: 13 }}>
          {led && accounts ? (<>
            <div style={{ display: 'grid', gridTemplateColumns: '90px 1fr', rowGap: 6 }}>
              <span className="muted-sm">Ledger :</span><span><b style={{ textTransform: 'uppercase', color: '#1b2a66' }}>{led.name}</b>{led.source.kind === 'ledger' && <div className="muted-sm">{led.source.ledger.code}</div>}</span>
              <span className="muted-sm">Group :</span><span>{led.tags[0] ?? '—'}</span>
            </div>
            <div><span className="mh-card-badge">{/debtor|creditor/i.test(led.tags[0] ?? '') ? 'Party ledger' : 'General ledger'}</span>
              <div style={{ marginTop: 10 }}><span className="muted-sm">Balance : </span><b>{led.balance || rupees(0)}</b></div></div>
          </>) : led ? (<>
            <div><div className="muted-sm">Address</div><b>{led.name}</b>{led.address.map((a, i) => a ? <div key={i}>{a}</div> : null)}<div className="muted-sm">Phone: {led.phone || '—'}</div></div>
            <div><div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>{led.tags.map((t) => <span key={t} className="mh-card-badge">{t}</span>)}</div>
              <div className="muted-sm" style={{ marginTop: 6 }}>{lastCol}: <b>{led.balance || '—'}</b></div></div>
          </>) : <div className="muted-sm">{current === WALKIN_ROW ? 'A cash sale to a customer who has no account. You can take their details on the next screen.' : ''}</div>}
        </div>
        <div className="muted-sm" style={{ display: 'flex', gap: 18, padding: '8px 16px', borderTop: '1px solid var(--border)' }}>
          <span><kbd>↑</kbd> <kbd>↓</kbd> Move</span><span><kbd>Enter</kbd> Select</span><span><kbd>Esc</kbd> Back</span>{!fixed && !accounts && <span><kbd>F4</kbd> Customers → Suppliers</span>}
        </div>
      </div>
    </div>
  )
}

/* ================================================================ walk-in details */

export function WalkinDetails({ current, onClose, onDone }: { current: Walkin | null; onClose: () => void; onDone: (w: Walkin | null) => void }) {
  const [f, setF] = useState({ mobile: current?.mobile ?? '', name: current?.name ?? '', whatsapp: current?.whatsapp ?? '', email: current?.email ?? '', dob: current?.dob ?? '', anniversary: current?.anniversary ?? '', remark: current?.remark ?? '' })
  const [existing, setExisting] = useState<Walkin | null>(current)
  const { busy, error, run } = useRun()
  const mobileRef = useRef<HTMLInputElement>(null)
  useEffect(() => mobileRef.current?.focus(), [])
  const set = (patch: Partial<typeof f>) => setF((c) => ({ ...c, ...patch }))

  // An existing customer comes up as the mobile number is typed.
  useEffect(() => {
    const digits = f.mobile.replace(/\D/g, '').slice(-10)
    if (digits.length < 10 || existing?.mobile === digits) return
    let live = true
    void erp.walkins({ q: digits }).then((r) => {
      const hit = r.find((w) => w.mobile === digits)
      if (live && hit) { setExisting(hit); setF((c) => ({ ...c, name: hit.name, whatsapp: hit.whatsapp ?? '', email: hit.email ?? '', dob: hit.dob ?? '', anniversary: hit.anniversary ?? '', remark: hit.remark ?? '' })) }
    }).catch(() => undefined)
    return () => { live = false }
  }, [f.mobile])  // eslint-disable-line react-hooks/exhaustive-deps

  const body = () => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v.trim() || null]).concat([['name', f.name.trim()]]))
  function save() {
    void run(async () => { onDone(existing ? await erp.saveWalkin(body(), existing.id) : await erp.saveWalkin(body())) }, 'The customer could not be saved')
  }
  const missing = !f.name.trim()
  const row = (label: string, el: React.ReactNode) => <div style={label === 'Remark' ? { gridColumn: '1 / -1' } : undefined}><Field label={label}>{el}</Field></div>
  return (
    <CrmDialog medium title="Walk-in Customer Details" subtitle="Type the mobile number. An existing customer comes up as you type." onClose={onClose}
               footer={<>
                 {error && <span className="error">{error}</span>}
                 {!error && missing && <span className="lf-foot-note lf-foot-link">Name required</span>}
                 <button className="btn crm-push" onClick={() => onDone(null)}>Skip</button>
                 <button className="btn btn-primary" disabled={busy || missing} onClick={save}>{busy ? 'Saving…' : existing ? 'Use customer' : 'Save Customer'}</button>
               </>}>
      <div style={{ overflowY: 'auto', minHeight: 0, flex: 1, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, alignContent: 'start', padding: '14px 30px 18px' }}
           onKeyDown={(e) => { if (e.key === 's' && e.ctrlKey) { e.preventDefault(); if (!missing) save() } }}>
        {row('Mobile', <input ref={mobileRef} value={f.mobile} inputMode="tel" placeholder="Type to find the customer" onChange={(e) => { setExisting(null); set({ mobile: e.target.value }) }} />)}
        {row('Name *', <input value={f.name} onChange={(e) => set({ name: e.target.value })} />)}
        {row('WhatsApp', <input value={f.whatsapp} placeholder="Same as mobile" onChange={(e) => set({ whatsapp: e.target.value })} />)}
        {row('Email', <input type="email" value={f.email} onChange={(e) => set({ email: e.target.value })} />)}
        {row('Date of Birth', <input type="date" value={f.dob} onChange={(e) => set({ dob: e.target.value })} />)}
        {row('Anniversary', <input type="date" value={f.anniversary} onChange={(e) => set({ anniversary: e.target.value })} />)}
        {row('Remark', <textarea rows={3} value={f.remark} onChange={(e) => set({ remark: e.target.value })} />)}
        {existing && <p className="muted-sm" style={{ margin: 0, gridColumn: '1 / -1' }}>Existing customer — their details are shown.</p>}
      </div>
    </CrmDialog>
  )
}

/* ================================================================ bill picker */

/** The bills a return can be made against: search, arrows to move, Enter to choose. */
/** "Pending Orders": the supplier's open orders. Tick some and press Selected to see their items, then load the items you want into the purchase bill. */
/** What the popup needs of an order, so a purchase order and a sales order can both be listed in it. */
export interface PendingDoc {
  id: string; number: string; order_date: string; grand_total: string; company?: string | null
  lines: Array<{ id: string; item_id?: string | null; description: string; quantity: string; pending_qty: string; rate?: string; discount_percent?: string; gst_percent?: string; uom?: string | null; hsn_sac?: string | null }>
}
export type PendingLine<D extends PendingDoc = PendingDoc> = { order: D; line: D['lines'][number] }
export function PendingOrders<D extends PendingDoc>({ party, orders, onClose, onBring }: { party: string; orders: D[]; onClose: () => void; onBring: (picked: PendingLine<D>[]) => void }) {
  const [ticked, setTicked] = useState<Set<string>>(new Set())
  const [stage, setStage] = useState<'orders' | 'items'>('orders')
  const [view, setView] = useState<'pending' | 'company'>('pending')
  const [chosen, setChosen] = useState<D[]>([])
  const [lineTicks, setLineTicks] = useState<Set<string>>(new Set())
  const [hot, setHot] = useState(0)
  const pend = (o: D) => o.lines.reduce((t, l) => t + Math.max(num(l.pending_qty), 0), 0)
  const ordersList = view === 'company' ? [...orders].sort((a, b) => (a.company ?? '').localeCompare(b.company ?? '')) : orders
  const itemLines: PendingLine<D>[] = chosen.flatMap((o) => o.lines.filter((l) => num(l.pending_qty) > 0).map((l) => ({ order: o, line: l })))
  const rowsN = stage === 'orders' ? ordersList.length : itemLines.length
  const at = Math.min(hot, Math.max(rowsN - 1, 0))
  const flip = (set: Set<string>, id: string) => { const n = new Set(set); if (n.has(id)) n.delete(id); else n.add(id); return n }
  /** Selected: the items of the ticked orders (the highlighted order when none is ticked). */
  function selected() {
    const picked = orders.filter((o) => ticked.has(o.id))
    const use = picked.length ? picked : ordersList[at] ? [ordersList[at]] : []
    if (!use.length) return
    setChosen(use); setLineTicks(new Set()); setHot(0); setStage('items')
  }
  function load() {
    const some = itemLines.filter((x) => lineTicks.has(x.line.id))
    onBring(some.length ? some : itemLines[at] ? [itemLines[at]] : [])
  }
  const back = () => { setStage('orders'); setHot(0) }
  function key(e: React.KeyboardEvent) {
    if (e.key === 'ArrowDown') { e.preventDefault(); setHot(Math.min(at + 1, rowsN - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHot(Math.max(at - 1, 0)) }
    else if (e.key === ' ') {
      e.preventDefault()
      if (stage === 'orders') { if (ordersList[at]) setTicked((t) => flip(t, ordersList[at].id)) } else if (itemLines[at]) setLineTicks((t) => flip(t, itemLines[at].line.id))
    }
    else if (e.key === 'Enter') { e.preventDefault(); if (stage === 'orders') selected(); else load() }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (stage === 'items') back(); else onClose() }
  }
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => box.current?.focus(), [])
  const btn = (label: string, run: () => void, on = false) => (
    <button type="button" className="btn" style={{ minWidth: 120, ...(on ? { background: 'var(--brand-soft)', borderColor: 'var(--brand-accent)' } : {}) }} onClick={run}>{label}</button>
  )
  const th = { padding: '8px 10px', fontWeight: 600 } as const
  const rowStyle = (n: number) => ({ cursor: 'pointer', background: n === at ? 'var(--brand-soft)' : undefined, borderLeft: n === at ? '3px solid var(--brand-accent)' : '3px solid transparent', borderBottom: '1px solid var(--border)' })
  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 85, background: 'rgba(15,23,42,.45)', display: 'grid', placeItems: 'center' }} onClick={onClose}>
      <div ref={box} tabIndex={-1} onKeyDown={key} onClick={(e) => e.stopPropagation()} role="dialog" aria-label={`Pending orders — ${party}`}
        style={{ width: 'min(820px, 94vw)', background: 'var(--surface-1)', color: 'var(--text-primary)', border: '1px solid var(--border)', borderRadius: 14, overflow: 'hidden', outline: 'none', boxShadow: '0 24px 70px rgba(15,23,42,.28)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', padding: '9px 14px', background: 'var(--brand)', color: 'var(--brand-on)', fontWeight: 600 }}>
          {stage === 'orders'
            ? <><span>Pending Orders — {party}</span><span style={{ fontWeight: 400 }}>{orders.length} order{orders.length === 1 ? '' : 's'}</span></>
            : <><span>Selected — {chosen.length} order{chosen.length === 1 ? '' : 's'}</span><span style={{ fontWeight: 400 }}>{itemLines.length} item{itemLines.length === 1 ? '' : 's'}</span></>}
        </div>
        <div style={{ minHeight: 190, maxHeight: '48vh', overflowY: 'auto' }}>
          {stage === 'orders' ? (
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead><tr style={{ color: 'var(--text-muted)', textAlign: 'left', background: 'var(--surface-2)', fontSize: 11, letterSpacing: '.04em' }}>
                <th style={{ ...th, width: 34 }} /><th style={th}>ORDER NO.</th><th style={th}>DATE</th><th style={{ ...th, textAlign: 'right' }}>QTY</th><th style={{ ...th, textAlign: 'right' }}>AMOUNT</th><th style={{ ...th, paddingLeft: 16 }}>COMPANY</th>
              </tr></thead>
              <tbody>
                {ordersList.map((o, n) => (
                  <tr key={o.id} onClick={() => { setHot(n); setTicked((t) => flip(t, o.id)) }} onDoubleClick={() => { setTicked(new Set([o.id])); setChosen([o]); setLineTicks(new Set()); setHot(0); setStage('items') }} style={rowStyle(n)}>
                    <td style={{ padding: '7px 10px' }}><input type="checkbox" checked={ticked.has(o.id)} onChange={() => setTicked((t) => flip(t, o.id))} onClick={(e) => e.stopPropagation()} aria-label={`Tick ${o.number}`} /></td>
                    <td style={{ padding: '7px 10px' }}>{o.number}</td><td><DateText iso={o.order_date} /></td>
                    <td style={{ textAlign: 'right', padding: '0 10px' }}>{pend(o)}</td><td style={{ textAlign: 'right', padding: '0 10px' }}>{Number(o.grand_total).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td>
                    <td style={{ paddingLeft: 16 }}>{o.company ?? ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead><tr style={{ color: 'var(--text-muted)', textAlign: 'left', background: 'var(--surface-2)', fontSize: 11, letterSpacing: '.04em' }}>
                <th style={{ ...th, width: 34 }} /><th style={th}>ORDER NO.</th><th style={th}>ITEM</th><th style={th}>COMPANY</th><th style={{ ...th, textAlign: 'right' }}>ORDERED</th><th style={{ ...th, textAlign: 'right' }}>PENDING</th><th style={{ ...th, textAlign: 'right' }}>RATE</th>
              </tr></thead>
              <tbody>
                {itemLines.map((x, n) => (
                  <tr key={x.line.id} onClick={() => { setHot(n); setLineTicks((t) => flip(t, x.line.id)) }} onDoubleClick={() => onBring([x])} style={rowStyle(n)}>
                    <td style={{ padding: '7px 10px' }}><input type="checkbox" checked={lineTicks.has(x.line.id)} onChange={() => setLineTicks((t) => flip(t, x.line.id))} onClick={(e) => e.stopPropagation()} aria-label={`Tick ${x.line.description}`} /></td>
                    <td style={{ padding: '7px 10px' }}>{x.order.number}</td><td>{x.line.description}</td><td>{x.order.company ?? ''}</td>
                    <td style={{ textAlign: 'right', padding: '0 10px' }}>{num(x.line.quantity)}</td><td style={{ textAlign: 'right', padding: '0 10px' }}>{num(x.line.pending_qty)}</td>
                    <td style={{ textAlign: 'right', padding: '0 10px' }}>{Number(x.line.rate ?? 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <div style={{ display: 'flex', gap: 10, justifyContent: 'center', padding: '12px 14px', borderTop: '1px solid var(--border)', flexWrap: 'wrap' }}>
          {stage === 'orders' ? (
            <>
              {btn('Pending', () => setView('pending'), view === 'pending')}
              {btn('Selected', selected)}
              {btn('All', () => setTicked(new Set(orders.map((o) => o.id))))}
              {btn('Company Wise', () => setView('company'), view === 'company')}
            </>
          ) : (
            <>
              {btn('Back', back)}
              {btn('Tick all', () => setLineTicks(new Set(itemLines.map((x) => x.line.id))))}
              <button type="button" className="btn btn-primary" onClick={load} disabled={!itemLines.length}>{lineTicks.size > 1 ? `Load ${lineTicks.size} ticked` : lineTicks.size === 1 ? 'Load ticked' : 'Load highlighted'}</button>
            </>
          )}
        </div>
        <div style={{ display: 'flex', gap: 16, padding: '8px 14px', fontSize: 12, color: 'var(--text-muted)', borderTop: '1px solid var(--border)', alignItems: 'center' }}>
          <span><kbd>↑</kbd><kbd>↓</kbd> Move</span><span><kbd>Space</kbd> Tick</span>
          <span><kbd>Enter</kbd> {stage === 'orders' ? 'Selected' : 'Load'}</span><span><kbd>Esc</kbd> {stage === 'orders' ? 'Skip' : 'Back'}</span>
          <span style={{ flex: 1 }} />{stage === 'orders' && <button type="button" className="link-btn" style={{ color: 'var(--brand)' }} onClick={onClose}>Skip, make a bill without an order</button>}
        </div>
      </div>
    </div>
  )
}

function BillPicker({ title, bills, onClose, onPick }: {
  title: string
  bills: Array<{ id: string; number: string | null; customer_name: string; invoice_date: string; grand_total: string; src: 'invoice' | 'bill' }>
  onClose: () => void
  onPick: (bill: { id: string; number: string | null; customer_name: string; src: 'invoice' | 'bill' }) => void
}) {
  const [q, setQ] = useState('')
  const [hot, setHot] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => input.current?.focus(), [])
  const needle = q.trim().toLowerCase()
  const list = bills.filter((b) => !needle || [b.number, b.customer_name].some((x) => x && x.toLowerCase().includes(needle)))
  const at = Math.min(hot, Math.max(list.length - 1, 0))
  function key(e: React.KeyboardEvent) {
    if (e.key === 'ArrowDown') { e.preventDefault(); setHot(Math.min(at + 1, list.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHot(Math.max(at - 1, 0)) }
    else if (e.key === 'Enter') { e.preventDefault(); if (list[at]?.number) onPick(list[at]) }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose() }
  }
  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 80, background: 'rgba(15,23,42,.45)', display: 'grid', placeItems: 'start center', paddingTop: 70 }} onKeyDown={key} onClick={onClose}>
      <div className="card" style={{ width: 'min(640px, 94vw)', maxHeight: '70vh', padding: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 16px', borderBottom: '1px solid var(--border)' }}>
          <b>{title}</b><span className="crm-push muted-sm">{list.length} found</span>
        </div>
        <div style={{ padding: '8px 16px' }}><input ref={input} value={q} onChange={(e) => { setQ(e.target.value); setHot(0) }} placeholder="Type to search" aria-label="Search the bills" style={{ width: '100%' }} /></div>
        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
          <table className="itl"><thead style={{ position: 'sticky', top: 0 }}><tr><th>Bill no.</th><th>Date</th><th style={{ textAlign: 'right' }}>Amount</th></tr></thead>
            <tbody>
              {list.map((b, n) => (
                <tr key={b.id} ref={(el) => { if (el && n === at) el.scrollIntoView({ block: 'nearest' }) }} onClick={() => b.number && onPick(b)} onMouseEnter={() => setHot(n)}
                  style={{ cursor: 'pointer', background: n === at ? 'var(--brand-soft)' : undefined }}>
                  <td><b>{b.number}</b>{!title.includes('—') && <div className="muted-sm">{b.customer_name}</div>}</td>
                  <td><DateText iso={b.invoice_date} /></td><td style={{ textAlign: 'right' }}>{rupees(b.grand_total)}</td>
                </tr>
              ))}
              {list.length === 0 && <tr><td colSpan={3} className="muted-sm" style={{ padding: 18 }}>No bill found.</td></tr>}
            </tbody></table>
        </div>
        <div className="muted-sm" style={{ padding: '8px 16px', borderTop: '1px solid var(--border)' }}><kbd>↑</kbd><kbd>↓</kbd> Move · <kbd>Enter</kbd> Select · <kbd>Esc</kbd> Back</div>
      </div>
    </div>
  )
}

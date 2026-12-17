/* A saved purchase bill, opened the way a sale invoice opens: the bill as a document in the middle,
 * what is still owed to the supplier beside it, and Print / Edit along the top. */

import { useEffect } from 'react'
import { useQuery } from '../../lib/useQuery'
import { Loading } from '../../components/ui'
import { IconClose, IconEdit, IconPrinter } from '../../components/Icons'
import { DateText, useAccess } from './parts'
import { erp, rupees, type Item, type Ledger, type SaleBill } from './api'
import { amountInWords } from './InvoicePrint'
import '../../styles/invoice.css'

const num = (s: string | null | undefined) => Number(s || 0)
const qtyText = (s: string) => String(num(s))

type PayState = 'draft' | 'paid' | 'partial' | 'unpaid'
const PAY_LABEL: Record<PayState, string> = { draft: 'Draft', paid: 'Paid', partial: 'Part paid', unpaid: 'Unpaid' }
/* The colours the sale invoice uses for the same states. */
const PAY_CLASS: Record<PayState, string> = { draft: 'draft', paid: 'paid', partial: 'partial', unpaid: 'unpaid' }

function payState(b: SaleBill): PayState {
  if (b.status === 'draft') return 'draft'
  const bal = num(b.balance ?? b.grand_total)
  if (bal <= 0) return 'paid'
  return bal < num(b.grand_total) ? 'partial' : 'unpaid'
}

/** The bill as a printable page, in a window of its own. */
function printPurchase(b: SaleBill, ledger: Ledger | undefined, items: Map<string, Item>) {
  const esc = (v: unknown) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const w = window.open('', '_blank', 'width=900,height=700')
  if (!w) return
  const rows = (b.lines ?? []).map((l) => {
    const it = l.item_id ? items.get(l.item_id) : undefined
    return `<tr><td>${l.line_no}</td><td>${esc(l.description)}</td><td>${esc((it as { hsn_sac?: string } | undefined)?.hsn_sac ?? '')}</td><td class="r">${num(l.quantity)} ${esc(l.uom ?? '')}</td><td class="r">${esc(rupees(l.rate))}</td><td class="r">${esc(rupees(l.taxable))}</td><td class="r">${num(l.gst_percent)}%</td><td class="r">${esc(rupees(l.amount))}</td></tr>`
  }).join('')
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(b.number)}</title><style>body{font:13px 'Segoe UI',Arial,sans-serif;margin:32px;color:#111}h1{font-size:22px;margin:0 0 4px}table{border-collapse:collapse;width:100%;margin-top:18px}th,td{padding:8px 10px;border-bottom:1px solid #ddd;text-align:left}th{background:#f3f5f8;font-size:11px;text-transform:uppercase;letter-spacing:.05em}.r{text-align:right}.meta{color:#556;margin:2px 0}.tot{margin-top:14px;text-align:right;font-size:14px}</style></head><body><h1>Purchase bill ${esc(b.number)}</h1><div class="meta"><b>${esc(b.party_name)}</b>${ledger?.gstin ? ' · GSTIN ' + esc(ledger.gstin) : ''}</div><div class="meta">Date ${esc(b.bill_date)}${b.supplier_inv_no ? ' · Supplier invoice ' + esc(b.supplier_inv_no) : ''}${b.supplier_inv_date ? ' dated ' + esc(b.supplier_inv_date) : ''}</div><table><thead><tr><th>#</th><th>Item</th><th>HSN/SAC</th><th class="r">Qty</th><th class="r">Rate</th><th class="r">Taxable</th><th class="r">GST</th><th class="r">Amount</th></tr></thead><tbody>${rows}</tbody></table><div class="tot">Taxable ${esc(rupees(b.sub_total))} · GST ${esc(rupees(b.tax_total))} · <b>Total ${esc(rupees(b.grand_total))}</b></div><p class="meta">${esc(amountInWords(num(b.grand_total)))}</p></body></html>`)
  w.document.close()
  w.focus()
  setTimeout(() => w.print(), 250)
}

export default function PurchaseBillView({ bill: b, onClose, onEdit }: { bill: SaleBill; onClose: () => void; onEdit?: () => void }) {
  const { can } = useAccess()
  const ledgerQ = useQuery<Ledger | null>(`erp-ledger-${b.ledger_id ?? 'none'}`, () => (b.ledger_id ? erp.ledger(b.ledger_id) : Promise.resolve(null)))
  const itemsQ = useQuery<Item[]>('erp-sb-items', () => erp.items({ active_only: true }))
  const ledger = ledgerQ.data ?? undefined
  const items = new Map((itemsQ.data ?? []).map((i) => [i.id, i]))

  // Esc closes, and the page behind does not scroll while the bill is open.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = previous }
  }, [onClose])

  const st = payState(b)
  const total = num(b.grand_total)
  const balance = st === 'draft' ? total : num(b.balance ?? b.grand_total)
  const paid = Math.max(0, total - balance)
  const lines = b.lines ?? []
  const discounted = lines.some((l) => num(l.discount_percent) > 0 || num(l.discount_amount) > 0)
  const address = ledger ? [ledger.address1, ledger.address2, ledger.address3, ledger.city, ledger.state].filter(Boolean).join(', ') : ''
  const overdue = st !== 'paid' && st !== 'draft' && b.due_date && b.due_date < new Date().toISOString().slice(0, 10)

  return (
    <div className="ivv-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="ivv" role="dialog" aria-modal="true" aria-label="Purchase bill">
        <header className="ivv-head">
          <div className="ivv-ident">
            <span className="ivv-kind">Purchase bill</span>
            <h2 className="ivv-no">
              {b.number}
              <span className={`ivl-state is-${PAY_CLASS[st]}`}><i aria-hidden />{PAY_LABEL[st]}</span>
            </h2>
            <span className="ivv-sub">{b.party_name} · <DateText iso={b.bill_date} /> · {rupees(b.grand_total)}</span>
          </div>
          <div className="ivv-tools">
            <button className="btn btn-sm" onClick={() => printPurchase(b, ledger, items)}><IconPrinter size={14} /> Print</button>
            {onEdit && can('can_manage_billing') && <button className="btn btn-sm" onClick={onEdit}><IconEdit size={14} /> Edit</button>}
          </div>
          <button className="crm-icon-btn ivv-close" onClick={onClose} aria-label="Close"><IconClose size={16} /></button>
        </header>
        <div className="ivv-body">
          {!itemsQ.data && !itemsQ.error ? <Loading /> : (
            <div className="ivv-grid">
              <div className="ivv-doc">
                <article className="inv-sheet inv-doc">
                  <header className="inv-top">
                    <div>
                      <h2 className="inv-title">Purchase bill</h2>
                    </div>
                    <dl className="inv-number">
                      <dt>Bill no.</dt>
                      <dd><span className="inv-no">{b.number}</span></dd>
                    </dl>
                  </header>

                  <div className="inv-parties">
                    <div className="inv-billto">
                      <span className="inv-cap">Supplier</span>
                      <div className="inv-party">
                        <b>{b.party_name}</b>
                        {address && <span>{address}</span>}
                        {(ledger?.mobile || b.mobile) && <span>Mobile {ledger?.mobile || b.mobile}</span>}
                        <span>GSTIN <span className="inv-mono">{ledger?.gstin || 'Unregistered'}</span></span>
                      </div>
                    </div>
                    <dl className="inv-facts">
                      <div><dt>Bill date</dt><dd><DateText iso={b.bill_date} /></dd></div>
                      <div><dt>Due date</dt><dd className={overdue ? 'is-late' : ''}>{b.due_date ? <DateText iso={b.due_date} /> : '—'}</dd></div>
                      <div><dt>Supplier invoice</dt><dd>{b.supplier_inv_no || '—'}</dd></div>
                      <div><dt>Invoice date</dt><dd>{b.supplier_inv_date ? <DateText iso={b.supplier_inv_date} /> : '—'}</dd></div>
                      <div><dt>Store</dt><dd>{b.warehouse_name || '—'}</dd></div>
                      <div><dt>Type</dt><dd>{b.bill_type === 'cash' ? 'Cash' : 'Credit'}</dd></div>
                    </dl>
                  </div>

                  <div className="table-wrap inv-table">
                    <table>
                      <thead>
                        <tr><th>#</th><th>Item &amp; description</th><th>HSN/SAC</th><th className="crm-num">Qty</th><th className="crm-num">Rate</th>
                          {discounted && <th className="crm-num">Disc.</th>}
                          <th className="crm-num">Taxable</th><th className="crm-num">GST</th><th className="crm-num">Amount</th></tr>
                      </thead>
                      <tbody>
                        {lines.map((l, i) => {
                          const it = l.item_id ? items.get(l.item_id) : undefined
                          return (
                            <tr key={l.id}>
                              <td className="inv-idx">{i + 1}</td>
                              <td>{it?.code && <span className="crm-code">{it.code}</span>} {l.description}{l.lot_no ? <small className="inv-free"> · Lot {l.lot_no}</small> : null}</td>
                              <td className="inv-mono">{(it as { hsn_sac?: string | null } | undefined)?.hsn_sac || '—'}</td>
                              <td className="crm-num">{qtyText(l.quantity)} {l.uom}{num(l.free_qty) > 0 && <small className="inv-free"> + {qtyText(l.free_qty)} free</small>}</td>
                              <td className="crm-num">{rupees(l.rate)}</td>
                              {discounted && <td className="crm-num">{num(l.discount_percent) ? `${num(l.discount_percent)}%` : num(l.discount_amount) ? rupees(l.discount_amount) : '—'}</td>}
                              <td className="crm-num">{rupees(l.taxable)}</td>
                              <td className="crm-num">{num(l.gst_percent)}%</td>
                              <td className="crm-num">{rupees(l.amount)}</td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>

                  <div className="inv-bottom">
                    <div className="inv-notes">
                      {b.notes && <div><span className="inv-cap">Narration</span><p>{b.notes}</p></div>}
                      <p className="inv-words"><span className="inv-cap">Amount in words</span>{amountInWords(total)}</p>
                    </div>
                    <div className="inv-totals">
                      {num(b.discount_total) > 0 && <div className="inv-disc"><span>Discount</span><span>− {rupees(b.discount_total)}</span></div>}
                      <div><span>Taxable amount</span><span>{rupees(b.sub_total)}</span></div>
                      <div><span>Total GST</span><span>{rupees(b.tax_total)}</span></div>
                      <div className="inv-grand"><span>Total</span><span>{rupees(b.grand_total)}</span></div>
                      {st !== 'draft' && <>
                        {paid > 0 && <div><span>Paid</span><span>− {rupees(paid)}</span></div>}
                        <div className={`inv-due${balance > 0 ? '' : ' is-paid'}`}>
                          <span>{balance > 0 ? 'Balance to pay' : 'Paid in full'}</span><span>{rupees(balance)}</span>
                        </div>
                      </>}
                    </div>
                  </div>
                </article>
              </div>

              <aside className="ivv-side">
                {st !== 'draft' && (
                  <section className="ivv-card">
                    <h4>Payment</h4>
                    <div className="ivv-due">
                      <span>Balance to pay</span>
                      <b className={balance > 0 ? (overdue ? 'is-bad' : 'is-warn') : 'is-good'}>{rupees(balance)}</b>
                      {overdue && <small className="is-bad">Overdue</small>}
                      {balance <= 0 && <small className="is-good">Paid in full</small>}
                    </div>
                    <div className="ivd-meter" aria-hidden>
                      <span style={{ width: `${Math.min(100, (paid / Math.max(1, total)) * 100)}%` }} />
                    </div>
                    <dl className="ivv-dl">
                      <dt>Bill total</dt><dd>{rupees(total)}</dd>
                      <dt>Paid</dt><dd className="is-good">{rupees(paid)}</dd>
                      <dt>Due date</dt><dd>{b.due_date ? <DateText iso={b.due_date} /> : '—'}</dd>
                    </dl>
                  </section>
                )}
                <section className="ivv-card">
                  <h4>Supplier</h4>
                  <dl className="ivv-dl">
                    <dt>Name</dt><dd>{b.party_name}</dd>
                    <dt>GSTIN</dt><dd>{ledger?.gstin || 'Unregistered'}</dd>
                    <dt>Mobile</dt><dd>{ledger?.mobile || b.mobile || '—'}</dd>
                    <dt>Station</dt><dd>{b.station || ledger?.city || '—'}</dd>
                  </dl>
                </section>
                <section className="ivv-card">
                  <h4>Activity</h4>
                  <ul className="ivv-steps">
                    <li><i className="is-done" />Entered on {new Date(b.created_at).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })}</li>
                    <li><i className={st === 'draft' ? '' : 'is-done'} />{st === 'draft' ? 'Saved as draft — stock not received yet' : `Stock received into ${b.warehouse_name ?? 'the store'}`}</li>
                    {paid > 0 && <li><i className="is-done" />Paid {rupees(paid)}</li>}
                  </ul>
                </section>
              </aside>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

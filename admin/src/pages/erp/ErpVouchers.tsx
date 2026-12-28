/* ERP → Account → Voucher Entry → Receipt / Payment.

   Laid out like the Ledger master: a toolbar card, a table card with row actions, and detail cards for the
   selected voucher. Create opens a popup with GENERAL INFO and POSTINGS sections. A voucher will not save until
   its debits and credits balance. A receipt credits the party and debits the cash or bank the money landed in; a
   payment is the reverse. The lines are free, so the same form records an expense, a transfer or an adjustment. */

import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import '../../styles/erp-voucher.css'
import { useQuery } from '../../lib/useQuery'
import { todayISO } from '../../lib/format'
import { downloadCsv } from '../../lib/sheet'
import { EmptyState, ErrorNote, Loading } from '../../components/ui'
import { Pager, usePaged } from '../../components/Pager'
import { IconDownload, IconPlus, IconSearch, IconTrash } from '../../components/Icons'
import { RowMenu } from '../../components/RowMenu'
import FilterPopup, { FilterField } from '../../components/FilterPopup'
import { CrmPage } from '../crm/parts'
import { DateText, Dialog, ReasonDialog, useAccess, useRun } from './parts'
import { PartyPicker } from './ErpSaleBill'
import { erp, rupees, type Ledger, type Voucher, type VoucherPending, type VoucherType } from './api'

const TITLE: Record<VoucherType, { noun: string; base: string }> = {
  receipt: { noun: 'Receipt', base: '/erp/receipt-voucher' },
  payment: { noun: 'Payment', base: '/erp/payment-voucher' },
}

const monthStart = () => `${todayISO().slice(0, 8)}01`
const money = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const sideText = (side: string) => (side === 'cr' ? 'Cr' : 'Dr')

/* ------------------------------------------------------------------- book --- */

export function VoucherBook({ type }: { type: VoucherType }) {
  const t = TITLE[type]
  const navigate = useNavigate()
  const { can } = useAccess()
  const manage = can('can_manage_billing')
  const [start, setStart] = useState(monthStart)
  const [end, setEnd] = useState(todayISO)
  const [q, setQ] = useState('')
  const list = useQuery(`vouchers-${type}-${start}-${end}`, () => erp.vouchers(type, { start, end }))
  const [picked, setPicked] = useState<string | null>(null)
  const [opened, setOpened] = useState<string | null>(null)
  const [cancelling, setCancelling] = useState<Voucher | null>(null)
  const act = useRun(() => list.reload())

  const needle = q.trim().toLowerCase()
  const rows = useMemo(
    () => (list.data ?? []).filter((r) => !needle || [r.number, r.party, r.narration].some((v) => v && v.toLowerCase().includes(needle))),
    [list.data, needle],
  )
  const { pageRows, pager } = usePaged(rows, `${needle}|${start}|${end}`)
  const current = rows.find((r) => r.id === picked) ?? rows[0] ?? null
  const viewing = rows.find((r) => r.id === opened) ?? null
  const posted = rows.filter((r) => r.status === 'posted')
  const debit = posted.reduce((n, r) => n + Number(r.debit), 0)
  const credit = posted.reduce((n, r) => n + Number(r.credit), 0)
  const filtered = start !== monthStart() || end !== todayISO() ? 1 : 0

  function exportRows() {
    downloadCsv(`${type}-book-${start}-to-${end}.csv`, ['Date', 'Number', 'Party', 'Remark', 'Debit', 'Credit', 'Status'],
      rows.map((r) => [r.voucher_date, r.number, r.party, r.narration ?? '', r.debit, r.credit, r.status]))
  }

  return (
    <CrmPage>
      <div className="vc">
        <div className="vc-bar">
          <label className="vc-search">
            <IconSearch size={15} />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search number, party, remark" aria-label={`Search ${type}s`} />
          </label>
          <FilterPopup count={filtered} onReset={() => { setStart(monthStart()); setEnd(todayISO()) }}>
            <FilterField label="From"><input type="date" value={start} max={end} onChange={(e) => setStart(e.target.value)} /></FilterField>
            <FilterField label="To"><input type="date" value={end} min={start} onChange={(e) => setEnd(e.target.value)} /></FilterField>
          </FilterPopup>
          <span className="vc-total">Total no. of {type}s: {rows.length}</span>
          <div className="vc-tools">
            <button type="button" className="vc-icon-btn" title="Export" aria-label="Export" disabled={rows.length === 0} onClick={exportRows}><IconDownload size={16} /></button>
            {manage && (
              <button type="button" className="btn btn-primary" onClick={() => navigate(`${t.base}/new`)}><IconPlus size={15} /> Create</button>
            )}
          </div>
        </div>

        {list.loading && !list.data && <Loading />}
        {list.error && <ErrorNote>{list.error}</ErrorNote>}
        {act.error && <ErrorNote>{act.error}</ErrorNote>}

        {!list.loading && !list.error && (
          <>
            <section className="card vc-card">
              {rows.length === 0 ? (
                <EmptyState title={`No ${type}s in this period`} body={manage ? 'Choose Create to record one.' : 'Nothing has been recorded yet.'} />
              ) : (
                <div className="table-wrap">
                  <table className="table vc-table">
                    <thead>
                      <tr>
                        <th>Date</th><th>Number</th><th>Party name</th><th>Remark</th>
                        <th className="num">Debit</th><th className="num">Credit</th><th className="vc-act">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pageRows.map((r) => (
                        <tr key={r.id} className={`${current?.id === r.id ? 'is-on' : ''}${r.status === 'cancelled' ? ' is-void' : ''}`}
                            onClick={() => { setPicked(r.id); if (manage && r.status === 'posted') navigate(`${t.base}/${r.id}`); else setOpened(r.id) }}>
                          <td><span className="crm-nowrap">{r.voucher_date.split('-').reverse().join('/')}</span></td>
                          <td className="vc-num">{r.number}</td>
                          <td><b>{r.party}</b>{r.status === 'cancelled' && <span className="vc-tag">Cancelled</span>}</td>
                          <td className="vc-remark">{r.narration ?? '—'}</td>
                          <td className="num">{Number(r.debit) ? money(Number(r.debit)) : ''}</td>
                          <td className="num">{Number(r.credit) ? money(Number(r.credit)) : ''}</td>
                          <td className="vc-act">
                            {r.status === 'posted' && manage && (
                              <span onClick={(e) => e.stopPropagation()}>
                                <RowMenu vertical label={`More actions for ${r.number}`} items={[
                                  { label: 'Cancel voucher', icon: <IconTrash size={14} />, danger: true, onClick: () => setCancelling(r) },
                                ]} />
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr>
                        <td colSpan={4}>Total · {rows.length} voucher{rows.length === 1 ? '' : 's'}</td>
                        <td className="num">{money(debit)}</td>
                        <td className="num">{money(credit)}</td>
                        <td />
                      </tr>
                    </tfoot>
                  </table>
                </div>
              )}
              <Pager pager={pager} noun="voucher" />
            </section>

            {viewing && (
              <Dialog wide title={`${t.noun} ${viewing.number}`} subtitle={viewing.party} onClose={() => setOpened(null)}
                footer={<button type="button" className="btn" onClick={() => setOpened(null)}>Close</button>}>
            <div className="vc-cards vc-cards-pop">
              <section className="card vc-info">
                <h2>{t.noun} details</h2>
                <dl>
                  <dt>Number</dt><dd>{viewing?.number ?? '—'}</dd>
                  <dt>Date</dt><dd>{viewing ? <span className="crm-nowrap">{viewing.voucher_date.split('-').reverse().join('/')}</span> : '—'}</dd>
                  <dt>Party</dt><dd>{viewing?.party ?? '—'}</dd>
                  <dt>Amount</dt><dd>{viewing ? `${rupees(viewing.amount)} ${sideText(type === 'receipt' ? 'cr' : 'dr')}` : '—'}</dd>
                </dl>
              </section>
              <section className="card vc-info">
                <h2>Ledger postings</h2>
                {viewing ? (
                  <table className="vc-post">
                    <thead><tr><th>Account</th><th className="num">Debit</th><th className="num">Credit</th></tr></thead>
                    <tbody>
                      {viewing.postings.map((p, i) => (
                        <tr key={i}>
                          <td>{p.ledger}{p.station && <small>{p.station}</small>}</td>
                          <td className="num">{Number(p.debit) ? money(Number(p.debit)) : ''}</td>
                          <td className="num">{Number(p.credit) ? money(Number(p.credit)) : ''}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : <p className="vc-none">—</p>}
                {viewing?.allocations && viewing.allocations.length > 0 && (
                  <>
                    <h2 style={{ marginTop: 12 }}>Settled bills</h2>
                    <table className="vc-post">
                      <thead><tr><th>Bill</th><th className="num">Amount</th></tr></thead>
                      <tbody>{viewing.allocations.map((a, i) => <tr key={i}><td>{a.doc_number ?? '—'}</td><td className="num">{money(Number(a.amount))}</td></tr>)}</tbody>
                    </table>
                  </>
                )}
              </section>
              <section className="card vc-info">
                <h2>Entry &amp; narration</h2>
                <dl>
                  <dt>Entered by</dt><dd>{viewing?.entered_by ?? '—'}</dd>
                  <dt>Entered at</dt>
                  <dd>{viewing?.entered_at ? new Date(viewing.entered_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : '—'}</dd>
                  <dt>Status</dt><dd>{viewing ? (viewing.status === 'posted' ? 'Posted' : 'Cancelled') : '—'}</dd>
                  <dt>Narration</dt><dd className="vc-wrap">{viewing?.narration ?? '—'}</dd>
                </dl>
                {viewing?.status === 'cancelled' && <p className="vc-void-note">Cancelled: {viewing.cancel_reason}</p>}
              </section>
            </div>
              </Dialog>
            )}
          </>
        )}
      </div>

      {cancelling && (
        <ReasonDialog
          title={`Cancel ${cancelling.number}`}
          hint="The voucher stays in the book, marked cancelled, and stops posting to the ledgers."
          confirm="Cancel voucher" danger
          onClose={() => setCancelling(null)}
          onSubmit={async (reason) => { await act.run(() => erp.cancelVoucher(cancelling.id, reason)); setCancelling(null) }}
        />
      )}
    </CrmPage>
  )
}

/* ----------------------------------------------------------------- dialog --- */

interface Line { entry: 'dr' | 'cr'; ledger: string; amount: string; narration: string }

const blank = (entry: 'dr' | 'cr'): Line => ({ entry, ledger: '', amount: '', narration: '' })

function VoucherForm({ type, editing, onClose, onSaved }: { type: VoucherType; /** A saved voucher, opened filled in for changes. */ editing?: Voucher; onClose: () => void; onSaved: () => void }) {
  const t = TITLE[type]
  const [date, setDate] = useState(() => editing?.voucher_date.slice(0, 10) ?? todayISO())
  const [lines, setLines] = useState<Line[]>(() => editing
    ? editing.postings.map((p) => ({ entry: p.entry, ledger: p.ledger_id, amount: Number(p.entry === 'dr' ? p.debit : p.credit).toFixed(2), narration: p.narration ?? '' }))
    : type === 'receipt' ? [blank('cr'), blank('dr')] : [blank('dr'), blank('cr')])
  const [narration, setNarration] = useState(editing?.narration ?? '')
  const [focus, setFocus] = useState(0)
  const [balances, setBalances] = useState<Record<string, string>>({})
  /** Each ledger's balance as a signed number (debit positive), for "after this voucher". */
  const [signed, setSigned] = useState<Record<string, number>>({})
  const ledgers = useQuery<Ledger[]>('voucher-ledgers', () => erp.ledgers({}))
  const number = useQuery(`voucher-number-${type}-${date}`, () => editing ? Promise.resolve({ number: editing.number }) : erp.voucherNumber(type, date))
  const save = useRun()

  /* The party is the first line (a receipt credits the customer, a payment debits the supplier). Its pending bills are
     offered to settle; whatever is entered becomes the voucher's amount, and any amount beyond stays on account. */
  const party = lines[0]
  const [pendingDocs, setPendingDocs] = useState<VoucherPending[] | null>(null)
  const [settle, setSettle] = useState<Record<string, string>>({})
  /* An edited voucher opens with the bills it settled; they apply only while its party is unchanged. */
  const firstSettle = useRef<{ ledger: string; settle: Record<string, string> } | null>(editing ? {
    ledger: lines[0]?.ledger ?? '',
    settle: Object.fromEntries((editing.allocations ?? []).map((a) => [`${a.doc_type}:${a.doc_id}`, Number(a.amount).toFixed(2)])),
  } : null)
  const [picking, setPicking] = useState(false)
  /* The line whose Particulars is being chosen: the Select Party list opens for it. */
  const [pickFor, setPickFor] = useState<number | null>(null)
  const docKey = (d: VoucherPending) => `${d.doc_type}:${d.id}`
  const settled = (pendingDocs ?? []).reduce((n, d) => n + Number(settle[docKey(d)] || 0), 0)
  const partyAmount = Number(party.amount || 0)
  useEffect(() => {
    const kept = firstSettle.current && firstSettle.current.ledger === party.ledger ? firstSettle.current.settle : null
    firstSettle.current = null
    setSettle(kept ?? {})
    if (!party.ledger) { setPendingDocs(null); return }
    let live = true
    setPendingDocs(null)
    // Choosing the party brings up its pending bills, if it has any, so they can be settled straight away.
    erp.voucherPending(type, party.ledger, editing?.id).then((rows) => { if (live) { setPendingDocs(rows); if (rows.length && !kept) setPicking(true) } }).catch(() => { if (live) setPendingDocs([]) })
    return () => { live = false }
  }, [party.ledger, type])

  /** The settled total becomes the voucher's amount on its two lines (or on the party line when there are more). */
  function applySettled(next: Record<string, string>) {
    setSettle(next)
    const total = (pendingDocs ?? []).reduce((n, d) => n + Number(next[docKey(d)] || 0), 0)
    if (total <= 0) return
    const amount = total.toFixed(2)
    setLines((rows) => rows.map((r, i) => (i === 0 || rows.length === 2 ? { ...r, amount } : r)))
  }
  const byId = useMemo(() => new Map((ledgers.data ?? []).map((l) => [l.id, l])), [ledgers.data])

  /* The cash / bank line starts on Cash in hand: Dr for a receipt, Cr for a payment. It can be changed. */
  const cashDone = useRef(false)
  useEffect(() => {
    if (cashDone.current || !ledgers.data) return
    cashDone.current = true
    // An edited voucher already has its ledgers: fetch their balances instead of picking cash.
    if (editing) { lines.forEach((l, i) => { if (l.ledger) void choose(i, l.ledger) }); setFocus(0); return }
    // The ledger named for cash, or failing that the first one under the Cash-in-hand group.
    const open = ledgers.data.filter((l) => l.is_active !== false)
    const cash = open.find((l) => /^cash/i.test(l.name.trim())) ?? open.find((l) => /cash[\s-]*in[\s-]*hand/i.test(l.account_group ?? '')) ?? open.find((l) => /cash/i.test(l.name))
    const at = lines.findIndex((l) => l.entry === (type === 'receipt' ? 'dr' : 'cr'))
    if (cash && at >= 0 && !lines[at].ledger) void choose(at, cash.id).then(() => setFocus(0))
  }) // eslint-disable-line react-hooks/exhaustive-deps

  const set = (at: number, patch: Partial<Line>) => setLines((rows) => rows.map((r, i) => (i === at ? { ...r, ...patch } : r)))

  async function choose(at: number, ledger: string) {
    set(at, { ledger })
    setFocus(at)
    if (ledger && balances[ledger] === undefined) {
      try {
        const b = await erp.ledgerBalance(ledger)
        setBalances((m) => ({ ...m, [ledger]: `${rupees(b.balance)} ${sideText(b.side)}` }))
        setSigned((m) => ({ ...m, [ledger]: (b.side === 'cr' ? -1 : 1) * Number(b.balance) }))
      } catch {
        setBalances((m) => ({ ...m, [ledger]: '—' }))
      }
    }
  }

  /* On a two-line voucher the other line takes the same amount, so the common case is two picks and one number. */
  function amountChanged(at: number, value: string) {
    setLines((rows) => rows.map((r, i) => (i === at || rows.length === 2 ? { ...r, amount: value } : r)))
  }

  const totals = lines.reduce(
    (n, l) => ({ dr: n.dr + (l.entry === 'dr' ? Number(l.amount || 0) : 0), cr: n.cr + (l.entry === 'cr' ? Number(l.amount || 0) : 0) }),
    { dr: 0, cr: 0 },
  )
  const filled = lines.filter((l) => l.ledger && Number(l.amount) > 0)
  const balanced = totals.dr > 0 && Math.abs(totals.dr - totals.cr) < 0.005
  const settledTooMuch = settled > partyAmount + 0.005
  const against = (pendingDocs ?? []).filter((d) => Number(settle[docKey(d)]) > 0)
  const complete = balanced && filled.length === lines.length && !settledTooMuch
  const focused = lines[focus]?.ledger ? byId.get(lines[focus].ledger) : undefined

  async function submit() {
    const body = {
      voucher_date: date,
      narration: narration.trim() || null,
      lines: lines.map((l) => ({ ledger_id: l.ledger, entry: l.entry, amount: Number(l.amount).toFixed(2), narration: l.narration.trim() || null })),
      allocations: (pendingDocs ?? []).filter((d) => Number(settle[docKey(d)]) > 0).map((d) => ({ doc_type: d.doc_type, doc_id: d.id, amount: Number(settle[docKey(d)]).toFixed(2) })),
    }
    const saved = await save.run(() => editing ? erp.updateVoucher(editing.id, body) : erp.createVoucher(type, body), `That ${type} could not be saved`)
    if (saved) onSaved()
  }

  const weekday = new Date(`${date}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'long' })
  const side = (n: number) => `${money(Math.abs(n))} ${n < 0 ? 'Cr' : 'Dr'}`
  /* The focused line's ledger, and where its balance lands once this voucher is posted. */
  const fl = lines[focus]
  /* An edited voucher is already in the ledger's balance: take its saved lines out before adding the new ones. */
  const already = (ledger: string) => (editing?.postings ?? []).filter((p) => p.ledger_id === ledger).reduce((n, p) => n + Number(p.debit) - Number(p.credit), 0)
  const after = fl?.ledger && signed[fl.ledger] !== undefined ? signed[fl.ledger] - already(fl.ledger) + (fl.entry === 'dr' ? 1 : -1) * Number(fl.amount || 0) : null
  const hint = type === 'receipt' ? 'Money in: Cr the party (or income), Dr the cash / bank it landed in.' : 'Money out: Dr the party (or expense), Cr the cash / bank it left from.'

  return (
    <div className="vcp-page vcp-classic vcp-tally" onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); if (complete && !save.busy) void submit() } }}>
      {ledgers.loading ? <Loading /> : ledgers.error ? <ErrorNote>{ledgers.error}</ErrorNote> : (
        <div className="vcp">
          <section className="vcp-main">
            <div className="vcp-head">
              <div><span>Type :</span><b className="vcp-type">{t.noun}</b></div>
              <div><span>Date :</span><input type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label="Date" /></div>
              <div><span>Voucher No. :</span><b>{number.data?.number ?? '…'}</b></div>
              <div><span>Day :</span><b>{weekday}</b></div>
            </div>

            <table className="table vc-lines vcp-lines">
              <thead>
                <tr><th>Dr / Cr</th><th>Particulars <kbd>F3</kbd></th><th className="num">Balance</th><th className="num">Debit</th><th className="num">Credit</th><th>Short narration</th><th /></tr>
              </thead>
              <tbody>
                {lines.map((l, i) => (
                  <Fragment key={i}>
                    <tr className={focus === i ? 'is-on' : ''} onFocus={() => setFocus(i)}>
                      <td>
                        <select value={l.entry} onChange={(e) => set(i, { entry: e.target.value as 'dr' | 'cr' })} aria-label="Debit or credit">
                          <option value="dr">Dr</option><option value="cr">Cr</option>
                        </select>
                      </td>
                      <td className="vc-pick">
                        <button type="button" className="vc-ledger-btn" aria-label="Select ledger" onClick={() => setPickFor(i)}
                                onKeyDown={(e) => { if (e.key === 'F3') { e.preventDefault(); setPickFor(i) } }}>
                          {l.ledger ? byId.get(l.ledger)?.name ?? '…' : <span className="vc-ledger-empty">Select ledger…</span>}
                        </button>
                      </td>
                      <td className="num vc-bal">{l.ledger ? balances[l.ledger] ?? '…' : ''}</td>
                      <td className="num">
                        <input inputMode="decimal" disabled={l.entry !== 'dr'} value={l.entry === 'dr' ? l.amount : ''} placeholder={l.entry === 'dr' ? '0.00' : ''}
                               onChange={(e) => amountChanged(i, e.target.value.replace(/[^0-9.]/g, ''))} aria-label="Debit amount" />
                      </td>
                      <td className="num">
                        <input inputMode="decimal" disabled={l.entry !== 'cr'} value={l.entry === 'cr' ? l.amount : ''} placeholder={l.entry === 'cr' ? '0.00' : ''}
                               onChange={(e) => amountChanged(i, e.target.value.replace(/[^0-9.]/g, ''))} aria-label="Credit amount" />
                      </td>
                      <td><input value={l.narration} maxLength={200} onChange={(e) => set(i, { narration: e.target.value })} aria-label="Short narration" /></td>
                      <td className="vc-x">
                        <button type="button" className="vc-icon-btn" disabled={lines.length <= 2} aria-label={`Delete line ${i + 1}`}
                          title={lines.length <= 2 ? 'A voucher needs at least two lines' : 'Delete line'}
                          onClick={() => setLines((rows) => rows.filter((_, j) => j !== i))}><IconTrash size={14} /></button>
                      </td>
                    </tr>
                    {i === 0 && l.ledger && (
                      <tr className="vc-against">
                        <td />
                        <td colSpan={6}>
                          <div className="vc-ag">
                            {against.map((d) => (
                              <span key={docKey(d)}><em>{type === 'receipt' ? 'Adj. Out' : 'Adj. In'}</em><i>{d.number}</i><b>{money(Number(settle[docKey(d)]))} {sideText(l.entry)}</b></span>
                            ))}
                            {(against.length === 0 || partyAmount - settled > 0.005) && partyAmount > 0 && (
                              <span><em>On account</em><i>—</i><b>{money(against.length ? partyAmount - settled : partyAmount)} {sideText(l.entry)}</b></span>
                            )}
                            {pendingDocs && pendingDocs.length > 0 && (
                              <button type="button" className="vw-link" onClick={() => setPicking(true)}>
                                {against.length ? 'Change bills' : `Pending bills (${pendingDocs.length})`}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
                <tr className="vcp-addrow">
                  <td />
                  <td colSpan={6}>
                    <button type="button" className="vcp-addlink" onClick={() => setLines((rows) => [...rows, blank(totals.dr > totals.cr ? 'cr' : 'dr')])}><IconPlus size={13} /> Add line</button>
                  </td>
                </tr>
                {Array.from({ length: Math.max(0, 5 - lines.length) }, (_, k) => (
                  <tr key={`pad${k}`} className="vcp-pad" aria-hidden><td /><td /><td /><td /><td /><td /><td /></tr>
                ))}
              </tbody>
            </table>

            <div className="vcp-foot">
              <label className="vcp-narr"><span>Narration :</span>
                <textarea rows={2} value={narration} onChange={(e) => setNarration(e.target.value)} maxLength={1000} placeholder={`What this ${type} is for — Ctrl+S to save`} />
              </label>
              <div className="vc-totals">
                <div><span>Debit</span><b>{money(totals.dr)}</b></div>
                <div><span>Credit</span><b>{money(totals.cr)}</b></div>
                <p className={balanced ? 'is-ok' : 'is-off'}>
                  {totals.dr === 0 && totals.cr === 0 ? 'Enter an amount' : balanced ? 'Balanced' : `Difference ${money(Math.abs(totals.dr - totals.cr))}`}
                </p>
              </div>
            </div>
          </section>

          <aside className="vcp-side">
            <div className="vcp-side-head">Voucher detail</div>
            {focused ? (
              <div className="vcp-side-body">
                <b className="vcp-ledger">{focused.name}</b>
                <small>{focused.account_group} · {focused.code}</small>
                <dl>
                  <div><dt>Balance</dt><dd>{balances[focused.id] ?? '…'}</dd></div>
                  {after !== null && <div><dt>After this</dt><dd>{side(after)}</dd></div>}
                  {focused.station && <div><dt>Station</dt><dd>{focused.station}</dd></div>}
                </dl>
              </div>
            ) : <p className="vcp-side-body vc-none">Move to a line to see its ledger.</p>}
            <div className="vcp-side-sec">This voucher</div>
            <dl className="vcp-side-body">
              <div><dt>Lines</dt><dd>{lines.length}</dd></div>
              <div><dt>Saved as</dt><dd>{t.noun}</dd></div>
              <div><dt>Amount</dt><dd>{money(totals.dr)}</dd></div>
            </dl>
            <p className="vcp-side-hint">{hint}</p>
          </aside>
        </div>
      )}

      <div className="vcp-actions">
        <span className="vcp-keys" aria-hidden><span><kbd>F3</kbd> Ledgers</span><span><kbd>Ctrl</kbd><kbd>S</kbd> Save</span></span>
        {save.error && <span className="error">{save.error}</span>}
        {!save.error && !complete && <span className="muted-sm">{settledTooMuch ? 'The bills settled add up to more than the voucher amount' : 'Pick a ledger and an amount on every line, and balance debit with credit'}</span>}
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button type="button" className="btn btn-primary" disabled={!complete || save.busy} onClick={submit}>{save.busy ? 'Saving…' : editing ? 'Save changes' : 'Save'}</button>
      </div>
      {pickFor !== null && (
        <PartyPicker firstTab={pickFor === 0 ? (type === 'receipt' ? 'customers' : 'suppliers') : 'all'} supplier={pickFor === 0 && type === 'payment'}
                     onClose={() => setPickFor(null)}
                     onPick={(p) => { const at = pickFor; setPickFor(null); if (p.kind === 'ledger') void choose(at, p.ledger.id) }} />
      )}
      {picking && pendingDocs && pendingDocs.length > 0 && (
        <SettleBills title={`${type === 'receipt' ? 'Pending sale bills' : 'Pending purchase bills'} — ${byId.get(party.ledger)?.name ?? ''}`}
                     docs={pendingDocs} initial={settle} keyOf={docKey}
                     onClose={() => setPicking(false)} onApply={(next) => { applySettled(next); setPicking(false) }} />
      )}
    </div>
  )
}

/** The bills a receipt or payment can settle: tick some, adjust the amounts, and Apply. Skipping leaves the amount on account. */
function SettleBills({ title, docs, initial, keyOf, onClose, onApply }: {
  title: string; docs: VoucherPending[]; initial: Record<string, string>
  keyOf: (d: VoucherPending) => string; onClose: () => void; onApply: (settle: Record<string, string>) => void
}) {
  const [draft, setDraft] = useState<Record<string, string>>(initial)
  const [hot, setHot] = useState(0)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => box.current?.focus(), [])
  const ticked = (d: VoucherPending) => Number(draft[keyOf(d)]) > 0
  const total = docs.reduce((n, d) => n + Number(draft[keyOf(d)] || 0), 0)
  const flip = (d: VoucherPending) => setDraft((m) => {
    const n = { ...m }
    if (Number(n[keyOf(d)]) > 0) delete n[keyOf(d)]; else n[keyOf(d)] = d.pending
    return n
  })
  const change = (d: VoucherPending, value: string) => {
    const clean = value.replace(/[^0-9.]/g, '')
    setDraft((m) => ({ ...m, [keyOf(d)]: Number(clean) > Number(d.pending) ? d.pending : clean }))
  }
  const at = Math.min(hot, docs.length - 1)
  function key(e: React.KeyboardEvent) {
    if (e.target instanceof HTMLInputElement && e.target.type !== 'checkbox') { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose() } return }
    if (e.key === 'ArrowDown') { e.preventDefault(); setHot(Math.min(at + 1, docs.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHot(Math.max(at - 1, 0)) }
    else if (e.key === ' ') { e.preventDefault(); flip(docs[at]) }
    else if (e.key === 'Enter') { e.preventDefault(); onApply(draft) }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose() }
  }
  const th = { padding: '8px 10px', fontWeight: 600 } as const
  const btn = (label: string, run: () => void) => <button type="button" className="btn" style={{ minWidth: 110 }} onClick={run}>{label}</button>
  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 90, background: 'rgba(15,23,42,.45)', display: 'grid', placeItems: 'center' }} onClick={onClose}>
      <div ref={box} tabIndex={-1} onKeyDown={key} onClick={(e) => e.stopPropagation()} role="dialog" aria-label={title}
        style={{ width: 'min(820px, 94vw)', background: 'var(--surface-1)', color: 'var(--text-primary)', border: '1px solid var(--border)', borderRadius: 14, overflow: 'hidden', outline: 'none', boxShadow: '0 24px 70px rgba(15,23,42,.28)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', padding: '9px 14px', background: 'var(--brand)', color: 'var(--brand-on)', fontWeight: 600 }}>
          <span>{title}</span><span style={{ fontWeight: 400 }}>{docs.length} bill{docs.length === 1 ? '' : 's'}</span>
        </div>
        <div style={{ minHeight: 190, maxHeight: '48vh', overflowY: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead><tr style={{ color: 'var(--text-muted)', textAlign: 'left', background: 'var(--surface-2)', fontSize: 11, letterSpacing: '.04em' }}>
              <th style={{ ...th, width: 34 }} /><th style={th}>BILL NO.</th><th style={th}>DATE</th><th style={th}>DUE</th>
              <th style={{ ...th, textAlign: 'right' }}>BILL AMOUNT</th><th style={{ ...th, textAlign: 'right' }}>PENDING</th><th style={{ ...th, textAlign: 'right', width: 130 }}>SETTLE</th>
            </tr></thead>
            <tbody>
              {docs.map((d, n) => (
                <tr key={keyOf(d)} onClick={() => { setHot(n); flip(d) }}
                    style={{ cursor: 'pointer', background: n === at ? 'var(--brand-soft)' : undefined, borderLeft: n === at ? '3px solid var(--brand-accent)' : '3px solid transparent', borderBottom: '1px solid var(--border)' }}>
                  <td style={{ padding: '7px 10px' }}><input type="checkbox" checked={ticked(d)} onChange={() => flip(d)} onClick={(e) => e.stopPropagation()} aria-label={`Tick ${d.number}`} /></td>
                  <td style={{ padding: '7px 10px' }}>{d.number}</td>
                  <td><DateText iso={d.date} /></td>
                  <td>{d.due_date ? <DateText iso={d.due_date} /> : '—'}</td>
                  <td style={{ textAlign: 'right', padding: '0 10px' }}>{money(Number(d.total))}</td>
                  <td style={{ textAlign: 'right', padding: '0 10px' }}>{money(Number(d.pending))}</td>
                  <td style={{ textAlign: 'right', padding: '4px 10px' }} onClick={(e) => e.stopPropagation()}>
                    <input inputMode="decimal" style={{ width: 110, textAlign: 'right' }} value={draft[keyOf(d)] ?? ''} placeholder="0.00" aria-label={`Settle ${d.number}`}
                           onChange={(e) => change(d, e.target.value)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div style={{ display: 'flex', gap: 10, justifyContent: 'center', padding: '12px 14px', borderTop: '1px solid var(--border)', flexWrap: 'wrap', alignItems: 'center' }}>
          {btn('All', () => setDraft(Object.fromEntries(docs.map((d) => [keyOf(d), d.pending]))))}
          {btn('Clear', () => setDraft({}))}
          <button type="button" className="btn btn-primary" onClick={() => onApply(draft)}>{total > 0 ? `Apply ${money(total)}` : 'Apply (on account)'}</button>
        </div>
        <div style={{ display: 'flex', gap: 16, padding: '8px 14px', fontSize: 12, color: 'var(--text-muted)', borderTop: '1px solid var(--border)', alignItems: 'center' }}>
          <span><kbd>↑</kbd><kbd>↓</kbd> Move</span><span><kbd>Space</kbd> Tick</span><span><kbd>Enter</kbd> Apply</span><span><kbd>Esc</kbd> Skip</span>
          <span style={{ flex: 1 }} /><button type="button" className="link-btn" style={{ color: 'var(--brand)' }} onClick={onClose}>Skip, keep it on account</button>
        </div>
      </div>
    </div>
  )
}

/* The entry is a page of its own: Create on the book comes here, and saving or cancelling goes back to the book. */
export function VoucherEntry({ type }: { type: VoucherType }) {
  const navigate = useNavigate()
  const { voucherId } = useParams()
  const back = () => navigate(TITLE[type].base)
  const found = useQuery(`voucher-${voucherId ?? 'new'}`, () => voucherId ? erp.voucher(voucherId) : Promise.resolve(null))
  if (!voucherId) return <VoucherForm type={type} onClose={back} onSaved={back} />
  if (found.error) return <ErrorNote>{found.error}</ErrorNote>
  if (!found.data) return <Loading />
  if (found.data.status !== 'posted' || found.data.voucher_type !== type) return <ErrorNote>This {type} cannot be edited.</ErrorNote>
  return <VoucherForm key={found.data.id} type={type} editing={found.data} onClose={back} onSaved={back} />
}

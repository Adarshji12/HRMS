import { useState } from 'react'
import { api } from '../../api'
import { notifyApprovalsChanged } from '../../approvals/events'
import { Badge, Bar, Btn, Chips, Confirm, Fab, FormScreen, KV, RecordCard, Section, SelectField, TextArea, TextField, need, useToast, type Tone } from '../../kit'
import { useNav } from '../../nav'
import { Sheet, Spinner, ErrorBox, fmtDate, money, useLoad } from '../../ui'
import { Async, Tiles2, label, toPaise, type PUser, granted } from './common'

const TYPES = ['salary_advance', 'personal_loan', 'emergency_loan', 'travel_advance', 'other']
interface Inst { id: string; sequence: number; due_on: string; amount: number; status: string; paid_amount: number | null; paid_on: string | null; reference: string | null; note: string | null; recorded_by_name: string | null; is_overdue: boolean }
export interface Loan {
  id: string; user_id: string; loan_type: string; principal: number; approved_principal: number | null; instalment_count: number; interest_rate_bps: number
  purpose: string | null; status: string; requested_on: string; reviewed_at: string | null; review_note: string | null; disbursed_on: string | null
  disbursement_reference: string | null; closed_on: string | null; closure_note: string | null; user_name: string | null; reviewer_name: string | null
  disbursed_by_name: string | null; created_by_name: string | null; total_repayable: number; outstanding_amount: number; repaid_amount: number
  instalments_paid: number; instalments_total: number; next_due_on: string | null; currency: string
  can_review: boolean; can_disburse: boolean; can_record_repayment: boolean; can_cancel: boolean; can_write_off: boolean
  instalments?: Inst[]
}
interface Summary { outstanding_amount: number; repaid_amount: number; active_count: number; awaiting_decision: number; currency: string }
const rate = (bps: number) => (!bps ? 'interest-free' : `${(bps / 100).toFixed(bps % 100 ? 2 : 0)}% p.a.`)
const tone = (s: string): Tone => (s === 'closed' ? 'good' : s === 'active' ? 'info' : s === 'approved' ? 'warn' : s === 'requested' ? 'mute' : 'bad')

function RequestForm({ onDone }: { onDone: () => void }) {
  const [type, setType] = useState('salary_advance')
  const [amount, setAmount] = useState(''); const [months, setMonths] = useState('6'); const [purpose, setPurpose] = useState('')
  const paise = toPaise(amount); const n = Number(months)
  return (
    <FormScreen title="Request an advance" submitLabel="Request" onDone={onDone} onSubmit={async () => {
      need(paise && paise > 0, 'Enter the amount'); need(n > 0 && n <= 120 && Number.isInteger(n), 'Months must be between 1 and 120')
      await api.post('/loans', { loan_type: type, principal: paise, instalment_count: n, purpose: purpose.trim() || null })
      notifyApprovalsChanged()
    }}>
      <SelectField label="Type" required value={type} onChange={setType} options={TYPES.map((t) => ({ value: t, label: label(t) }))} />
      <TextField label="Amount (₹)" required value={amount} onChange={setAmount} inputMode="decimal" />
      <TextField label="Number of months" required value={months} onChange={setMonths} inputMode="numeric" hint={paise && n > 0 ? `Roughly ${money(Math.round(paise / n))} a month, deducted from payroll.` : undefined} />
      <TextArea label="What is it for?" value={purpose} onChange={setPurpose} />
    </FormScreen>
  )
}

function Repay({ inst, loanId, onDone }: { inst: Inst; loanId: string; onDone: () => void }) {
  const { pop } = useNav(); const toast = useToast()
  const [ref, setRef] = useState(''); const [amount, setAmount] = useState(''); const [note, setNote] = useState(''); const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null)
  async function go(waive: boolean) {
    setBusy(true); setErr(null)
    try {
      if (waive) { need(note.trim(), 'A reason is required to waive'); await api.post(`/loans/instalments/${inst.id}/repay`, { waive: true, note }) }
      else { const p = amount.trim() ? toPaise(amount) : null; await api.post(`/loans/instalments/${inst.id}/repay`, { reference: ref || null, paid_amount: p && p > 0 ? p : null }) }
      toast('Recorded'); onDone(); pop()
    } catch (e) { setErr(e instanceof Error ? e.message : 'Failed') } finally { setBusy(false) }
  }
  void loanId
  return (
    <Sheet title={`Instalment ${inst.sequence} · ${money(inst.amount)}`} onClose={pop}>
      {err && <div className="err">{err}</div>}
      <TextField label="Reference" value={ref} onChange={setRef} />
      <TextField label="Amount received (blank = scheduled)" value={amount} onChange={setAmount} inputMode="decimal" />
      <Btn kind="primary" busy={busy} onClick={() => void go(false)}>Mark paid</Btn>
      <TextField label="Reason to waive" value={note} onChange={setNote} />
      <Btn busy={busy} onClick={() => void go(true)}>Waive</Btn>
    </Sheet>
  )
}

export function LoanScreen({ id, onChanged }: { id: string; onChanged: () => void }) {
  const { push } = useNav(); const toast = useToast()
  const q = useLoad(() => api.get<Loan>(`/loans/${id}`), [id])
  const [note, setNote] = useState(''); const [ref, setRef] = useState(''); const [amt, setAmt] = useState(''); const [cnt, setCnt] = useState('')
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null); const [ask, setAsk] = useState<null | 'cancel' | 'settle' | 'writeoff'>(null)
  if (q.loading && !q.data) return <><Bar title="Loan" /><Spinner /></>
  if (q.error || !q.data) return <><Bar title="Loan" /><ErrorBox text={q.error ?? 'Not found'} retry={q.reload} /></>
  const l = q.data; const c = l.currency
  async function act(fn: () => Promise<unknown>, ok: string) {
    setBusy(true); setErr(null)
    try { await fn(); notifyApprovalsChanged(); setNote(''); setRef(''); toast(ok); await q.reload(); onChanged() } catch (e) { setErr(e instanceof Error ? e.message : 'Failed') } finally { setBusy(false) }
  }
  const live = l.status === 'active' || l.status === 'closed'
  return (
    <>
      <Bar title={label(l.loan_type)} sub={l.user_name ?? undefined} right={<Badge tone={tone(l.status)}>{label(l.status)}</Badge>} />
      <div style={{ paddingBottom: 24 }}>
        {err && <div className="err" style={{ margin: '0 16px 10px' }}>{err}</div>}
        {l.status === 'approved' && <p className="pr-warn pr-pad">Sanctioned{l.approved_principal !== l.principal ? ` at ${money(l.approved_principal ?? 0, c)} of ${money(l.principal, c)} requested` : ''} — not yet paid out.</p>}
        <Section title="Loan">
          <KV label="Requested" value={money(l.principal, c)} />
          <KV label="Sanctioned" value={l.approved_principal !== null ? money(l.approved_principal, c) : null} />
          <KV label="Instalments" value={`${l.instalment_count} months`} />
          <KV label="Interest" value={rate(l.interest_rate_bps)} />
          <KV label="Total repayable" value={money(l.total_repayable, c)} />
          {live && <KV label="Outstanding" value={<b>{money(l.outstanding_amount, c)}</b>} />}
          {live && <KV label="Repaid" value={money(l.repaid_amount, c)} />}
          <KV label="Instalments paid" value={`${l.instalments_paid} / ${l.instalments_total}`} />
          <KV label="Next due" value={l.next_due_on ? l.next_due_on.slice(0, 7) : null} />
          <KV label="Purpose" value={l.purpose} />
          <KV label="Requested on" value={fmtDate(l.requested_on)} />
          <KV label="Filed by" value={l.created_by_name} />
        </Section>
        <Section title="Decision & payout">
          <KV label="Reviewed by" value={l.reviewer_name} />
          <KV label="Reviewed at" value={l.reviewed_at ? fmtDate(l.reviewed_at) : null} />
          <KV label="Review note" value={l.review_note} />
          <KV label="Disbursed on" value={l.disbursed_on ? fmtDate(l.disbursed_on) : null} />
          <KV label="Disbursed by" value={l.disbursed_by_name} />
          <KV label="Payment reference" value={l.disbursement_reference} />
          <KV label="Closed on" value={l.closed_on ? fmtDate(l.closed_on) : null} />
          <KV label="Closure note" value={l.closure_note} />
        </Section>
        <Section title={`Repayment schedule${l.instalments?.length ? ` (${l.instalments.length})` : ''}`}>
          {l.instalments?.length ? l.instalments.map((r) => (
            <div className="pr-line" key={r.id}>
              <div>
                <span>#{r.sequence} · {r.due_on.slice(0, 7)}</span>
                <small className={r.status === 'paid' ? 'pr-ok' : r.status === 'waived' ? 'pr-warn' : r.is_overdue ? 'pr-bad' : ''}>{r.status === 'paid' ? `Paid${r.paid_on ? ` on ${fmtDate(r.paid_on)}` : ''}` : r.status === 'waived' ? 'Waived' : r.is_overdue ? 'Overdue' : 'Pending'}{r.paid_amount !== null && r.paid_amount !== r.amount ? ` · received ${money(r.paid_amount, c)}` : ''}</small>
                {(r.reference || r.note) && <small>{r.reference ?? r.note}</small>}
                {l.can_record_repayment && r.status === 'pending' && <button className="link" onClick={() => push(<Repay inst={r} loanId={l.id} onDone={() => { void q.reload(); onChanged() }} />)}>Record / waive</button>}
              </div>
              <b>{money(r.amount, c)}</b>
            </div>
          )) : <small className="muted">The repayment schedule is created when the loan is paid out.</small>}
        </Section>
        {(l.can_review || l.can_disburse || l.can_cancel || l.can_write_off || (l.status === 'active' && l.can_record_repayment)) && (
          <Section title="Actions">
            {l.can_review && (
              <>
                <TextField label={`Sanction amount (blank = ${money(l.principal, c)})`} value={amt} onChange={setAmt} inputMode="decimal" />
                <TextField label={`Months (blank = ${l.instalment_count})`} value={cnt} onChange={setCnt} inputMode="numeric" />
                <TextField label="Note (required to refuse)" value={note} onChange={setNote} />
                <div className="two">
                  <Btn kind="primary" busy={busy} onClick={() => void act(() => { const p = amt.trim() ? toPaise(amt) : null; return api.post(`/loans/${l.id}/review`, { status: 'approved', approved_principal: p && p > 0 ? p : null, instalment_count: cnt.trim() ? Number(cnt) : null, review_note: note.trim() || null }) }, 'Sanctioned')}>Sanction</Btn>
                  <Btn kind="danger" busy={busy} disabled={!note.trim()} onClick={() => void act(() => api.post(`/loans/${l.id}/review`, { status: 'rejected', review_note: note }), 'Refused')}>Refuse</Btn>
                </div>
              </>
            )}
            {l.can_disburse && (
              <>
                <TextField label="Payment reference" value={ref} onChange={setRef} />
                <Btn kind="primary" busy={busy} onClick={() => void act(() => api.post(`/loans/${l.id}/disburse`, { reference: ref || null }), 'Disbursed')}>Disburse &amp; start schedule</Btn>
              </>
            )}
            {l.status === 'active' && l.can_record_repayment && <Btn onClick={() => setAsk('settle')}>Settle in full</Btn>}
            {l.can_cancel && <Btn onClick={() => setAsk('cancel')}>Cancel request</Btn>}
            {l.can_write_off && (
              <>
                <TextField label="Reason for write-off" value={note} onChange={setNote} />
                <Btn kind="danger" disabled={!note.trim()} onClick={() => setAsk('writeoff')}>Write off</Btn>
              </>
            )}
          </Section>
        )}
      </div>
      {ask === 'cancel' && <Confirm title="Cancel request" message="Cancel this loan request?" confirmLabel="Cancel request" danger onClose={() => setAsk(null)} onConfirm={async () => { setAsk(null); await act(() => api.post(`/loans/${l.id}/cancel`), 'Cancelled') }} />}
      {ask === 'settle' && <Confirm title="Settle in full" message={`Record the remaining ${money(l.outstanding_amount, c)} as paid?`} onClose={() => setAsk(null)} onConfirm={async () => { setAsk(null); await act(() => api.post(`/loans/${l.id}/settle`, { reference: ref || null }), 'Settled') }} />}
      {ask === 'writeoff' && <Confirm title="Write off" message="Write off the remaining balance? This cannot be undone." danger confirmLabel="Write off" onClose={() => setAsk(null)} onConfirm={async () => { setAsk(null); await act(() => api.post(`/loans/${l.id}/write-off`, { note }), 'Written off') }} />}
    </>
  )
}

function LoanCards({ rows, showOwner, onChanged }: { rows: Loan[]; showOwner?: boolean; onChanged: () => void }) {
  const { push } = useNav()
  return <>{rows.map((l) => (
    <RecordCard key={l.id} title={`${label(l.loan_type)}${showOwner && l.user_name ? ` · ${l.user_name}` : ''}`} badge={<Badge tone={tone(l.status)}>{label(l.status)}</Badge>}
      lines={[`${money(l.approved_principal ?? l.principal, l.currency)} over ${l.instalment_count} months · ${rate(l.interest_rate_bps)}`,
        l.status === 'active' || l.status === 'closed' ? `Outstanding ${money(l.outstanding_amount, l.currency)} · ${l.instalments_paid}/${l.instalments_total} paid` : `Repayable ${money(l.total_repayable, l.currency)}`,
        l.next_due_on && `Next ${l.next_due_on.slice(0, 7)}`]}
      onClick={() => push(<LoanScreen id={l.id} onChanged={onChanged} />)} />
  ))}</>
}

interface Ded { instalment_id: string; user_name: string | null; loan_type: string; sequence: number; instalment_count: number; amount: number }
function Deductions() {
  const [month, setMonth] = useState(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` })
  const q = useLoad(() => api.get<Ded[]>(`/loans/deductions?month=${month}-01`), [month])
  return (
    <>
      <div className="pr-pad"><TextField label="Month" type="month" value={month} onChange={setMonth} /></div>
      <Async q={q} empty="Nothing falls due that month.">{(rows) => (
        <Section title={`Due in ${month} · ${money(rows.reduce((s, r) => s + r.amount, 0))}`}>
          {rows.map((r) => <div className="pr-line" key={r.instalment_id}><div><span>{r.user_name}</span><small>{label(r.loan_type)} · {r.sequence} of {r.instalment_count}</small></div><b>{money(r.amount)}</b></div>)}
        </Section>
      )}</Async>
    </>
  )
}

export default function Loans({ user }: { user: PUser }) {
  const { push } = useNav()
  const manage = granted(user, '/loans/manage')
  const [view, setView] = useState<'mine' | 'all' | 'ded'>('mine')
  const [status, setStatus] = useState('')
  const mine = useLoad(() => api.get<Loan[]>('/loans?mine=true'), [])
  const sum = useLoad(() => api.get<Summary>(view === 'mine' ? `/loans/summary?user_id=${user.id}` : '/loans/summary'), [view, user.id])
  const all = useLoad(() => (manage && view === 'all' ? api.get<Loan[]>('/loans') : Promise.resolve([] as Loan[])), [manage, view])
  const reload = () => { void mine.reload(); void sum.reload(); void all.reload() }
  const s = sum.data
  return (
    <>
      {(manage || granted(user, '/loans/deductions')) && <Chips value={view} onChange={setView} options={[{ value: 'mine', label: 'My loans' }, ...(manage ? [{ value: 'all' as const, label: 'All loans' }] : []), ...(granted(user, '/loans/deductions') ? [{ value: 'ded' as const, label: 'Deductions' }] : [])]} />}
      {view !== 'ded' && s && (
        <Tiles2 items={view === 'mine'
          ? [{ label: 'You still owe', value: money(s.outstanding_amount, s.currency), meta: `${s.active_count} active` }, { label: 'Repaid', value: money(s.repaid_amount, s.currency) }, { label: 'Awaiting a decision', value: String(s.awaiting_decision) }]
          : [{ label: 'Outstanding', value: money(s.outstanding_amount, s.currency), meta: `${s.active_count} active loans` }, { label: 'Recovered', value: money(s.repaid_amount, s.currency), meta: 'excludes waivers' }, { label: 'Awaiting sanction', value: String(s.awaiting_decision) }]} />
      )}
      {view === 'mine' && <Async q={mine} empty="You have no loans or advances.">{(rows) => <LoanCards rows={rows} onChanged={reload} />}</Async>}
      {view === 'all' && (
        <>
          <Chips value={status} onChange={setStatus} options={['', 'requested', 'approved', 'active', 'closed', 'rejected', 'cancelled', 'written_off'].map((v) => ({ value: v, label: v ? label(v) : 'All' }))} />
          <Async q={all} empty="No loans yet.">{(rows) => { const f = rows.filter((r) => !status || r.status === status); return f.length ? <LoanCards rows={f} showOwner onChanged={reload} /> : <p className="pr-note">Nothing with that status.</p> }}</Async>
        </>
      )}
      {view === 'ded' && <Deductions />}
      {view === 'mine' && <Fab label="Request an advance" onClick={() => push(<RequestForm onDone={reload} />)} />}
    </>
  )
}

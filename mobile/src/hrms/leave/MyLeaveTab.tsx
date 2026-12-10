import { useState } from 'react'
import { api, errText, type User } from '../../api'
import { Badge, Btn, Chips, KV, RecordCard, Section, TextField, useToast, Bar, ActionBar } from '../../kit'
import { useNav } from '../../nav'
import { Empty, ErrorBox, Sheet, Spinner, fmtDateTime, today, useLoad } from '../../ui'
import ApplyLeave from './ApplyLeave'
import {
  STATUS_TEXT, STATUS_TONE, dayLabel, days, rangeLabel, sessionLabel, signedDays,
  type CompOffCredit, type LeaveApplication, type LeaveBalance, type LeaveType,
} from './shared'

/* ------------------------------------------------------------ decision text -- */
function decisionText(a: LeaveApplication): string {
  const note = a.review_note?.trim()
  if (a.status === 'pending') return `Holding ${dayLabel(a.duration_milli_days)} until it is decided.`
  if (a.status === 'rejected') return `${a.reviewed_by_name ? `${a.reviewed_by_name}: ` : ''}${note || 'No reason recorded'}. Nothing was debited — a rejection never spends balance.`
  if (a.status === 'cancelled') {
    const was = a.reviewed_at !== null
    return `${was ? `Withdrawn after approval — ${dayLabel(a.duration_milli_days)} was credited back.` : 'Withdrawn before it was decided — it had not been debited.'}${note ? ` ${note}` : ''}`
  }
  return `${a.reviewed_by_name ? `by ${a.reviewed_by_name}` : 'Auto-approved'}${a.reviewed_at ? ` · ${fmtDateTime(a.reviewed_at)}` : ''}. ${a.debited_at ? `${dayLabel(a.duration_milli_days)} debited.` : 'Approved, but the debit has not landed — tell an administrator.'}`
}

/* ----------------------------------------------------------------- balance -- */
function BalanceCard({ b, type }: { b: LeaveBalance; type: LeaveType | undefined }) {
  const [open, setOpen] = useState(false)
  const corrected = b.adjusted_milli_days !== 0
  const comp = type?.is_comp_off ?? false
  const pct = Math.min(100, Math.max(0, (Math.max(0, b.available_milli_days) / Math.max(1, b.entitled_milli_days)) * 100))
  return (
    <div className="card lv-bal">
      <div className="between">
        <div><b>{b.leave_type_name ?? 'Leave'}</b>
          <small className="muted block">{b.leave_type_code ? `${b.leave_type_code} · ` : ''}{b.is_paid ? 'Paid' : 'Unpaid'}{comp ? ' · comp-off' : ''}</small></div>
        {corrected && <Badge tone="warn">Corrected</Badge>}
      </div>
      <p className={`lv-fig ${b.available_milli_days <= 0 ? 'none' : ''}`}>{days(b.available_milli_days)} <small>available to apply for</small></p>
      <div className="lv-meter"><span style={{ width: `${pct}%` }} /></div>
      <div className="between lv-foot">
        <small className="muted">balance {days(b.balance_milli_days)}{b.pending_milli_days > 0 && ` · ${days(b.pending_milli_days)} pending`} · entitled {days(b.entitled_milli_days)}</small>
        <button className="link" onClick={() => setOpen(!open)}>{open ? 'Hide the working' : 'Why this number?'}</button>
      </div>
      {open && (
        <div className="lv-ledger">
          <div><span>Opening</span><b>{days(b.opening_milli_days)}</b></div>
          <div><span>Accrued{comp ? ' from credits' : ' this year'}</span><b className={b.accrued_milli_days > 0 ? 'pos' : ''}>{signedDays(b.accrued_milli_days)}</b></div>
          <div><span>Used</span><b className={b.used_milli_days > 0 ? 'neg' : ''}>{b.used_milli_days === 0 ? '0' : `−${days(b.used_milli_days)}`}</b></div>
          <div><span>Adjusted by hand</span><b className={corrected ? (b.adjusted_milli_days > 0 ? 'pos' : 'neg') : ''}>{signedDays(b.adjusted_milli_days)}</b></div>
          <div className="tot"><span>Balance</span><b>{days(b.balance_milli_days)}</b></div>
          <div><span>Held by pending applications</span><b className={b.pending_milli_days > 0 ? 'neg' : ''}>{b.pending_milli_days === 0 ? '0' : `−${days(b.pending_milli_days)}`}</b></div>
          <div className="tot"><span>Available</span><b>{days(b.available_milli_days)}</b></div>
          {corrected && <p className="lv-attrib"><b>Corrected by hand.</b> {b.adjusted_reason ? `“${b.adjusted_reason}”` : 'No reason recorded.'}{b.adjusted_at && ` · ${fmtDateTime(b.adjusted_at)}`}</p>}
          {comp && <p className="lv-attrib">This balance is a projection of your comp-off credits, and only the credits move it. It is not scoped to a policy year — each credit expires on its own date.</p>}
        </div>
      )}
    </div>
  )
}

/* ----------------------------------------------------------------- withdraw -- */
function WithdrawSheet({ a, onClose, onDone }: { a: LeaveApplication; onClose: () => void; onDone: () => void }) {
  const toast = useToast()
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const debited = a.debited_at !== null
  const started = a.start_date <= today()
  async function go() {
    setBusy(true); setErr(null)
    try {
      const u = await api.post<LeaveApplication>(`/leave/applications/${a.id}/cancel`, { reason: reason.trim() || null })
      toast(debited ? `Withdrawn. ${dayLabel(u.duration_milli_days)} has been credited back to ${u.leave_type_name ?? 'that leave type'}.` : `Withdrawn. Nothing had been debited; the ${dayLabel(u.duration_milli_days)} it was holding is available again.`)
      onDone()
    } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  return (
    <Sheet title="Withdraw application" onClose={onClose}>
      <div className="lv-warn">
        <b>Withdrawing is not the same as being rejected.</b>{' '}
        {debited
          ? `This leave was approved and ${dayLabel(a.duration_milli_days)} was debited from your balance. Withdrawing credits exactly that figure back — the one frozen when you applied.`
          : `This is still awaiting a decision, so nothing has been debited yet. It is holding ${dayLabel(a.duration_milli_days)} of your balance, which is released as soon as you withdraw it.`}
        {started && ' This leave has already started. If it has finished, only an administrator can undo it — cancelling leave somebody genuinely took would credit back days they were absent for.'}
      </div>
      {err && <div className="err">{err}</div>}
      <TextField label="Why are you withdrawing it?" value={reason} onChange={setReason} maxLength={2000} placeholder="e.g. Family function out of town" hint="Optional. Appended to the record, not replacing your approver's note." />
      <div className="two">
        <Btn onClick={onClose} disabled={busy}>Keep it</Btn>
        <Btn kind="danger" busy={busy} onClick={() => void go()}>Withdraw</Btn>
      </div>
    </Sheet>
  )
}

/* ------------------------------------------------------------ detail screen -- */
export function ApplicationDetail({ a, selfId, isAdmin, onChanged }: { a: LeaveApplication; selfId: string; isAdmin: boolean; onChanged: () => void }) {
  const { pop } = useNav()
  const [wd, setWd] = useState(false)
  const cancellable = (a.status === 'pending' || a.status === 'approved') && (a.user_id === selfId || isAdmin)
  const timeline: [string, string][] = [['Applied', a.applied_at]]
  if (a.reviewed_at) timeline.push([a.status === 'rejected' ? 'Rejected' : 'Decided', a.reviewed_at])
  if (a.debited_at) timeline.push(['Balance debited', a.debited_at])
  if (a.cancelled_at) timeline.push(['Withdrawn', a.cancelled_at])
  return (
    <>
      <Bar title={a.leave_type_name ?? 'Leave'} sub={a.user_name && a.user_id !== selfId ? a.user_name : undefined} />
      <main className="list">
        <div className="card">
          <div className="between"><b>{rangeLabel(a.start_date, a.end_date)}</b><Badge tone={STATUS_TONE[a.status]}>{STATUS_TEXT[a.status] ?? a.status}</Badge></div>
          <p className="big">{dayLabel(a.duration_milli_days)}</p>
          <small className="muted">{decisionText(a)}</small>
        </div>
        <Section title="Application">
          <KV label="Employee" value={a.user_name} />
          <KV label="Leave type" value={a.leave_type_name} />
          <KV label="From" value={a.start_date} />
          <KV label="To" value={a.end_date} />
          <KV label="Half day" value={a.is_half_day ? `Yes — ${sessionLabel(a.half_day_session)}` : 'No'} />
          <KV label="Duration (frozen at apply)" value={dayLabel(a.duration_milli_days)} />
          <KV label="Reason" value={a.reason} />
          <KV label="Contact while away" value={a.contact_phone ? `+91 ${a.contact_phone}` : null} href={a.contact_phone ? `tel:${a.contact_phone}` : undefined} />
          {a.balance_after_milli_days !== null && <KV label="Left afterwards" value={days(a.balance_after_milli_days)} />}
        </Section>
        <Section title="Review">
          <KV label="Status" value={STATUS_TEXT[a.status] ?? a.status} />
          <KV label="Decided by" value={a.reviewed_by_name} />
          <KV label="Decided on" value={a.reviewed_at ? fmtDateTime(a.reviewed_at) : null} />
          <KV label="Note" value={a.review_note} />
          <KV label="Debited" value={a.debited_at ? fmtDateTime(a.debited_at) : null} />
        </Section>
        <Section title="Timeline">
          {timeline.map(([l, t]) => <KV key={l} label={l} value={fmtDateTime(t)} />)}
        </Section>
        {cancellable && <ActionBar><Btn kind="danger" onClick={() => setWd(true)}>Withdraw</Btn></ActionBar>}
        {wd && <WithdrawSheet a={a} onClose={() => setWd(false)} onDone={() => { setWd(false); onChanged(); pop() }} />}
      </main>
    </>
  )
}

/* ------------------------------------------------------------------ the tab -- */
const FILTERS = [
  { value: '', label: 'All' }, { value: 'pending', label: 'Awaiting' }, { value: 'approved', label: 'Approved' },
  { value: 'rejected', label: 'Rejected' }, { value: 'cancelled', label: 'Cancelled' },
]

export default function MyLeaveTab({ user, onChanged }: { user: User; onChanged?: () => void }) {
  const { push } = useNav()
  const types = useLoad(() => api.get<LeaveType[]>('/leave/types'), [])
  const bal = useLoad(() => api.get<LeaveBalance[]>('/leave/balances'), [])
  const apps = useLoad(() => api.get<LeaveApplication[]>('/leave/applications'), [])
  const compType = types.data?.find((t) => t.is_comp_off)
  const comp = useLoad(() => (compType ? api.get<CompOffCredit[]>('/leave/comp-offs') : Promise.resolve([] as CompOffCredit[])), [compType?.id])
  const [filter, setFilter] = useState('')

  const reload = () => { void Promise.all([bal.reload(), apps.reload(), comp.reload()]); onChanged?.() }
  const activeTypes = (types.data ?? []).filter((t) => t.is_active)
  const all = apps.data ?? []
  const pending = all.filter((a) => a.status === 'pending')
  const ahead = all.filter((a) => a.status === 'approved' && a.end_date >= today())
  const availablePaid = (bal.data ?? []).filter((b) => b.is_paid).reduce((s, b) => s + b.available_milli_days, 0)
  const policyYear = (bal.data ?? []).reduce((m, b) => Math.max(m, b.year), 0)
  const rows = all.filter((a) => !filter || a.status === filter)
  const admin = user.role === 'owner' || user.role === 'admin'

  if (types.error || bal.error || apps.error) return <ErrorBox text={types.error ?? bal.error ?? apps.error ?? ''} retry={() => { void types.reload(); reload() }} />
  if ((types.loading && !types.data) || (bal.loading && !bal.data)) return <Spinner />

  const apply = () => push(<ApplyLeave user={user} onDone={reload} />)
  const liveComp = (comp.data ?? []).filter((c) => !c.is_expired && !c.is_used)

  return (
    <>
      {activeTypes.length === 0 ? (
        <Empty text="No leave types yet. Nobody can apply for leave until an administrator defines at least one type (set in Leave settings on the web)." />
      ) : (
        <>
          <div className="lv-pad"><Btn kind="primary" onClick={apply}>New application</Btn></div>
          <div className="grid2 lv-pad">
            <div className="card"><small className="muted">Available to apply for</small><p className="big">{days(availablePaid)}</p><small className="muted">across paid types, after pending</small></div>
            <div className="card"><small className="muted">Awaiting a decision</small><p className="big">{pending.length}</p><small className="muted">{pending.length ? `holding ${dayLabel(pending.reduce((s, a) => s + a.duration_milli_days, 0))}` : 'nothing pending'}</small></div>
          </div>
          <div className="lv-pad"><div className="card"><small className="muted">Approved and still to come</small><p className="big">{ahead.length}</p>
            <small className="muted">{ahead.length ? `next: ${rangeLabel(ahead[ahead.length - 1].start_date, ahead[ahead.length - 1].end_date)}` : 'nothing booked'}</small></div></div>
          <h2>Balances{policyYear > 0 && <small className="muted"> · Policy year {policyYear}</small>}</h2>
          <div className="lv-pad lv-stack">
            {(bal.data ?? []).length === 0 ? <Empty text="No leave balances" /> :
              (bal.data ?? []).map((b) => <BalanceCard key={b.leave_type_id} b={b} type={types.data?.find((t) => t.id === b.leave_type_id)} />)}
          </div>
        </>
      )}

      {compType && (comp.data ?? []).length > 0 && (
        <>
          <h2>{compType.name} credits <small className="muted">· {liveComp.length ? `${dayLabel(liveComp.reduce((s, c) => s + c.credit_milli_days, 0))} still spendable` : 'none spendable'}</small></h2>
          <div className="lv-pad lv-stack">
            {(comp.data ?? []).map((c) => (
              <RecordCard key={c.id} title={`${days(c.credit_milli_days)} day${c.credit_milli_days === 1000 ? '' : 's'} · earned ${rangeLabel(c.earned_date, c.earned_date)}`}
                badge={c.is_used ? <Badge>Spent</Badge> : c.is_expired ? <Badge tone="warn">Expired</Badge> : <Badge tone="good">Spendable</Badge>}
                lines={[`Expires ${rangeLabel(c.expires_at, c.expires_at)}`, `${c.reason ?? '—'}${c.granted_by_name ? ` · granted by ${c.granted_by_name}` : ''}`]} />
            ))}
          </div>
        </>
      )}

      <h2>My applications</h2>
      <Chips options={FILTERS} value={filter} onChange={setFilter} />
      <div className="lv-pad lv-stack">
        {apps.loading && !apps.data ? <Spinner /> : all.length === 0 ? <Empty text="You have not applied for any leave yet. Applications you file stay here for good — approved, rejected and withdrawn alike." />
          : rows.length === 0 ? <Empty text="Nothing with that status." /> : rows.map((a) => (
            <RecordCard key={a.id} title={`${a.leave_type_name ?? 'Leave'} · ${rangeLabel(a.start_date, a.end_date)}`}
              badge={<Badge tone={STATUS_TONE[a.status]}>{STATUS_TEXT[a.status] ?? a.status}</Badge>}
              lines={[`${dayLabel(a.duration_milli_days)}${a.is_half_day ? ` · ${sessionLabel(a.half_day_session)}` : ''}`, a.reason, <small key="d" className="muted">{decisionText(a)}</small>]}
              onClick={() => push(<ApplicationDetail a={a} selfId={user.id} isAdmin={admin} onChanged={reload} />)} />
          ))}
      </div>
    </>
  )
}

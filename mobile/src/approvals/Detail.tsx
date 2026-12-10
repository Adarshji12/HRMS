import { useState, type ReactNode } from 'react'
import { api, errText, fetchBlobUrl, qs } from '../api'
import { ActionBar, Badge, Bar, Btn, KV, Section, TextArea, useToast } from '../kit'
import { useNav } from '../nav'
import { Empty, ErrorBox, FullVersion, Sheet, Spinner, days, fmtDate, money, useLoad } from '../ui'
import { ERP_LABEL, LANE_LABEL, ageTone, clock, decide, erpLink, mins, outcome, rangeText, rupeeStr, sessionText, waited, when, type Item } from './model'
import './approvals.css'

/* ------------------------------------------------------------- shared bits -- */
function Loading<T>({ q, children }: { q: { data: T | null; error: string | null; loading: boolean; reload: () => void }; children: (d: T) => ReactNode }) {
  if (q.loading && !q.data) return <Spinner />
  if (q.error) return <ErrorBox text={q.error} retry={q.reload} />
  return q.data ? <>{children(q.data)}</> : null
}
const tone = (s: string) => (['approved', 'reimbursed', 'active', 'closed', 'paid'].includes(s) ? 'good' : ['rejected', 'cancelled', 'overdue'].includes(s) ? 'bad' : ['pending', 'submitted', 'requested', 'draft'].includes(s) ? 'warn' : 'mute') as 'good' | 'bad' | 'warn' | 'mute'
const pct = (bps: number) => `${(bps / 100).toFixed(bps % 100 === 0 ? 0 : 2)}%`

/** Where the request has got to in its approval chain (when the flow has one). */
function Chain({ id }: { id: string }) {
  const q = useLoad(async () => {
    try {
      return await api.get<{ steps: { id: string; level: number; status: string; reviewer_name: string | null; acted_by_name: string | null; acted_at: string | null; note: string | null; reviewer_rule: string }[]; current_level: number | null; total: number }>(`/chains/records/${id}`)
    } catch { return null }
  }, [id])
  const c = q.data
  if (!c || c.steps.length === 0) return null
  return (
    <Section title={`Approval chain${c.current_level ? ` · waiting at level ${c.current_level} of ${c.total}` : ''}`}>
      {c.steps.map((s) => (
        <div className="ap-step" key={s.id}>
          <span className="ap-lvl">{s.level}</span>
          <div className="grow">
            <b>{s.reviewer_name ?? 'Unassigned — no reviewer found'}</b>
            <div className="ap-sub">{s.acted_by_name && s.acted_by_name !== s.reviewer_name ? `Decided by ${s.acted_by_name}` : s.reviewer_rule.replace(/_/g, ' ')}{s.acted_at ? ` · ${when(s.acted_at)}` : ''}</div>
            {s.note && <div className="ap-sub">“{s.note}”</div>}
          </div>
          <Badge tone={tone(s.status)}>{s.status}</Badge>
        </div>
      ))}
    </Section>
  )
}

/** Opens an authenticated file: images inline, anything else in the system viewer. */
function FileBtn({ path, label, image }: { path: string; label: string; image?: boolean }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [shown, setShown] = useState<string | null>(null)
  async function open() {
    setBusy(true); setErr(null)
    try {
      const url = await fetchBlobUrl(path)
      if (image) setShown(url); else window.open(url, '_blank')
    } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  return (
    <>
      <button className="btn sm" disabled={busy} onClick={() => void open()}>{busy ? 'Opening…' : label}</button>
      {err && <small className="ap-err">{err}</small>}
      {shown && <Sheet title={label} onClose={() => setShown(null)}><img className="ap-receipt" src={shown} alt={label} /><a className="btn" href={shown} target="_blank" rel="noreferrer">Open full size</a></Sheet>}
    </>
  )
}

/* ------------------------------------------------------------- lane bodies -- */
interface Day { date: string; status: string; check_in_at: string | null; check_out_at: string | null; worked_minutes: number; check_in_source: string | null; check_out_source: string | null; work_mode: string | null }

function RegBody({ item }: { item: Item }) {
  if (item.src.t !== 'regularization') return null
  const r = item.src.row
  const day = useLoad(async () => {
    try { return (await api.get<Day[]>(`/attendance/team${qs({ start: r.date, end: r.date, user_id: r.user_id })}`))[0] ?? null } catch { return null }
  }, [r.id])
  const rolls = r.requested_check_out && r.requested_check_out.slice(0, 10) !== r.date
  return (
    <>
      <Section title="Correction asked">
        <KV label="Date" value={fmtDate(r.date)} />
        <KV label="Requested in" value={r.requested_check_in ? clock(r.requested_check_in) : 'No change'} />
        <KV label="Requested out" value={r.requested_check_out ? `${clock(r.requested_check_out)}${rolls ? ' (next day)' : ''}` : 'No change'} />
        <KV label="Reason" value={r.reason} />
        <KV label="Filed" value={when(r.created_at)} />
        {r.created_by_user_id && r.created_by_user_id !== r.user_id && <KV label="Filed on their behalf by" value={r.created_by_name ?? 'someone else'} />}
        {item.state === 'pending' && <p className="ap-hint">Approving rewrites the attendance record payroll reads.</p>}
      </Section>
      <Section title="The day's current record">
        {day.loading ? <Spinner /> : !day.data ? <Empty text="No attendance record for that day yet." /> : (
          <>
            <KV label="Status" value={<Badge tone={tone(day.data.status)}>{day.data.status.replace(/_/g, ' ')}</Badge>} />
            <KV label="Check-in" value={day.data.check_in_at ? `${clock(day.data.check_in_at)}${day.data.check_in_source ? ` · ${day.data.check_in_source}` : ''}` : null} />
            <KV label="Check-out" value={day.data.check_out_at ? `${clock(day.data.check_out_at)}${day.data.check_out_source ? ` · ${day.data.check_out_source}` : ''}` : null} />
            <KV label="Worked" value={mins(day.data.worked_minutes)} />
            <KV label="Work mode" value={day.data.work_mode?.replace(/_/g, ' ')} />
          </>
        )}
      </Section>
    </>
  )
}

interface Bal { leave_type_id: string; leave_type_name?: string | null; balance_milli_days: number; entitled_milli_days: number; used_milli_days: number; pending_milli_days: number; available_milli_days: number }
interface LApp { id: string; leave_type_name: string | null; start_date: string; end_date: string; duration_milli_days: number; status: string; is_half_day: boolean }

function LeaveBody({ item }: { item: Item }) {
  if (item.src.t !== 'leave') return null
  const r = item.src.row
  const after = r.balance_after_milli_days
  const bal = useLoad(async () => { try { return await api.get<Bal[]>(`/leave/balances${qs({ user_id: r.user_id, on: r.start_date })}`) } catch { return [] as Bal[] } }, [r.id])
  const hist = useLoad(async () => { try { return await api.get<LApp[]>(`/leave/applications${qs({ user_id: r.user_id })}`) } catch { return [] as LApp[] } }, [r.id])
  return (
    <>
      <Section title="Leave asked">
        <KV label="Type" value={r.leave_type_name} />
        <KV label="Dates" value={rangeText(r.start_date, r.end_date)} />
        <KV label="Duration" value={days(r.duration_milli_days)} />
        {r.is_half_day && <KV label="Half day" value={sessionText(r.half_day_session) || 'Yes'} />}
        <KV label="Reason" value={r.reason} />
        <KV label="Contact while away" value={r.contact_phone} href={r.contact_phone ? `tel:${r.contact_phone}` : undefined} />
        <KV label="Applied" value={when(r.applied_at)} />
        {after !== null && after !== undefined && <KV label="Balance afterwards" value={days(after)} />}
        {after !== null && after !== undefined && after < 0 && <div className="ap-warn">Approving this puts them into arrears.</div>}
        {item.state === 'pending' && <p className="ap-hint">Approving debits that exact figure.</p>}
      </Section>
      <Section title="Balances" collapsible>
        <Loading q={bal}>{(rows) => rows.length === 0 ? <Empty text="Balances are not available to you." /> : (
          <>{rows.map((b) => (
            <BalRow key={b.leave_type_id} on={b.leave_type_id === r.leave_type_id} name={b.leave_type_name ?? (b.leave_type_id === r.leave_type_id ? r.leave_type_name : 'Leave') ?? 'Leave'} avail={days(b.available_milli_days)}>
              <div className="ap-grid"><span>Balance<b>{days(b.balance_milli_days)}</b></span><span>Entitled<b>{days(b.entitled_milli_days)}</b></span><span>Used<b>{days(b.used_milli_days)}</b></span><span>Pending<b>{days(b.pending_milli_days)}</b></span><span>Available<b>{days(b.available_milli_days)}</b></span></div>
            </BalRow>
          ))}</>
        )}</Loading>
      </Section>
      <Section title="Leave history" collapsible defaultOpen={false}>
        <Loading q={hist}>{(rows) => rows.length === 0 ? <Empty text="No other leave on record." /> : (
          <>{rows.filter((a) => a.id !== r.id).slice(0, 15).map((a) => (
            <div className="ap-row" key={a.id}><div><b>{a.leave_type_name ?? 'Leave'} · {days(a.duration_milli_days)}</b><div className="ap-sub">{rangeText(a.start_date, a.end_date)}{a.is_half_day ? ' (half day)' : ''}</div></div><Badge tone={tone(a.status)}>{a.status}</Badge></div>
          ))}</>
        )}</Loading>
      </Section>
    </>
  )
}

interface SheetDay { date: string; weekday: string; is_working_day: boolean; worked_minutes: number; expected_minutes: number; overtime_minutes: number; shortfall_minutes: number; first_activity: string | null; last_activity: string | null }
interface SheetFull { days: SheetDay[]; totals: Record<string, number>; approval: { status: string; submitted_at?: string | null; reviewed_at?: string | null; note?: string | null; approved_worked_minutes?: number | null; approved_overtime_minutes?: number | null }; entries: { id: string; entry_date: string; minutes: number; project_name: string | null; description: string | null; is_billable: boolean }[] }

function SheetBody({ item }: { item: Item }) {
  if (item.src.t !== 'timesheet') return null
  const s = item.src
  const q = useLoad(() => api.get<SheetFull>(`/timesheets${qs({ user_id: s.row.user_id, day: s.start, period: 'weekly' })}`), [item.key])
  const t = s.row.totals
  return (
    <>
      <Section title="Period">
        <KV label="Week" value={`${fmtDate(s.start)} – ${fmtDate(s.end)}`} />
        <KV label="Worked" value={mins(t.worked_minutes)} />
        <KV label="Expected" value={mins(t.expected_minutes)} />
        <KV label="Overtime" value={mins(t.overtime_minutes)} />
        <KV label="Shortfall" value={mins(t.shortfall_minutes)} />
        <KV label="Days worked" value={t.days_worked} />
        <KV label="Submitted" value={when(s.row.approval.submitted_at)} />
        <KV label="Status" value={<Badge tone={tone(s.row.approval.status)}>{s.row.approval.status}</Badge>} />
        {item.state === 'pending' && <p className="ap-hint">Approving freezes these totals for payroll.</p>}
      </Section>
      <Loading q={q}>{(d) => (
        <>
          <Section title="Hours per day">
            {d.days.map((x) => (
              <div className={`ap-row ${x.is_working_day ? '' : 'off'}`} key={x.date}>
                <div><b>{x.weekday} {fmtDate(x.date)}</b><div className="ap-sub">{x.first_activity ? `${clock(x.first_activity)} – ${clock(x.last_activity)}` : x.is_working_day ? 'No activity' : 'Non-working day'}</div></div>
                <div className="ap-r"><b>{mins(x.worked_minutes)}</b><div className="ap-sub">{x.overtime_minutes > 0 ? `+${mins(x.overtime_minutes)} overtime` : x.shortfall_minutes > 0 ? `${mins(x.shortfall_minutes)} short` : x.expected_minutes ? `of ${mins(x.expected_minutes)}` : ''}</div></div>
              </div>
            ))}
          </Section>
          <Section title="Totals" collapsible defaultOpen={false}>
            <KV label="Tracked" value={mins(d.totals.tracked_minutes)} /><KV label="Entered manually" value={mins(d.totals.entered_minutes)} />
            <KV label="Billable" value={mins(d.totals.billable_minutes)} /><KV label="Non-billable" value={mins(d.totals.non_billable_minutes)} />
            <KV label="Active" value={mins(d.totals.active_minutes)} /><KV label="Idle" value={mins(d.totals.idle_minutes)} />
            <KV label="Working days" value={d.totals.working_days} />
            {d.approval.approved_worked_minutes != null && <KV label="Frozen worked" value={mins(d.approval.approved_worked_minutes)} />}
          </Section>
          {d.entries.length > 0 && (
            <Section title={`Time entries (${d.entries.length})`} collapsible defaultOpen={false}>
              {d.entries.map((e) => <div className="ap-row" key={e.id}><div><b>{e.project_name ?? 'No project'}</b><div className="ap-sub">{fmtDate(e.entry_date)} · {e.description || '—'}{e.is_billable ? ' · billable' : ''}</div></div><b>{mins(e.minutes)}</b></div>)}
            </Section>
          )}
        </>
      )}</Loading>
    </>
  )
}

interface Line { id: string; category_name: string | null; spent_on: string; description: string; merchant: string | null; amount: number; start_time: string | null; end_time: string | null; from_location: string | null; to_location: string | null; customer_name: string | null; so_number: string | null; conveyance_mode: string | null; distance_km: number | null; rate_per_km: number | null; conveyance_amount: number | null; food_amount: number; parking_amount: number; remarks: string | null; has_receipt: boolean; receipt_name: string | null; receipt_type: string | null; receipt_required: boolean }
interface Claim { title: string; note: string | null; claim_type: string; status: string; total_amount: number; approved_amount: number | null; currency: string; submitted_at: string | null; reviewed_at: string | null; review_note: string | null; reimbursed_at: string | null; payment_reference: string | null; reviewer_name: string | null; created_by_name: string | null; user_name: string | null; user_code: string | null; user_designation: string | null; user_department: string | null; user_location: string | null; work_location: string | null; employee_grade: string | null; project_name: string | null; project_label: string | null; lines: Line[] }

function ClaimBody({ item }: { item: Item }) {
  if (item.src.t !== 'expense' && item.src.t !== 'conveyance') return null
  const id = item.src.row.id
  const q = useLoad(() => api.get<Claim>(`/expenses/${id}`), [id])
  return (
    <Loading q={q}>{(c) => {
      const lines = [...c.lines].sort((a, b) => (a.spent_on + (a.start_time ?? '')).localeCompare(b.spent_on + (b.start_time ?? '')))
      const conv = c.claim_type === 'conveyance'
      const sum = (f: (l: Line) => number | null | undefined) => lines.reduce((n, l) => n + (f(l) ?? 0), 0)
      const byCat = new Map<string, number>()
      for (const l of lines) byCat.set(l.category_name ?? 'Other', (byCat.get(l.category_name ?? 'Other') ?? 0) + l.amount)
      return (
        <>
          <Section title="Claim">
            <KV label="Title" value={c.title} />
            <KV label="Type" value={conv ? 'Local conveyance' : 'Expense claim'} />
            <KV label="Total" value={<b>{money(c.total_amount, c.currency)}</b>} />
            {c.approved_amount != null && <KV label="Approved amount" value={money(c.approved_amount, c.currency)} />}
            <KV label="Status" value={<Badge tone={tone(c.status)}>{c.status}</Badge>} />
            <KV label="Submitted" value={when(c.submitted_at)} />
            <KV label="Project" value={c.project_name ?? c.project_label} />
            <KV label="Note" value={c.note} />
            {c.created_by_name && c.created_by_name !== c.user_name && <KV label="Filed by" value={c.created_by_name} />}
            {c.reimbursed_at && <KV label="Paid" value={`${when(c.reimbursed_at)}${c.payment_reference ? ` · ${c.payment_reference}` : ''}`} />}
            {item.state === 'pending' && <p className="ap-hint">Approving does not pay it — finance records that separately.</p>}
          </Section>
          <Section title="Employee" collapsible defaultOpen={conv}>
            <KV label="Name" value={`${c.user_name ?? '—'}${c.user_code ? ` (${c.user_code})` : ''}`} />
            <KV label="Grade" value={c.employee_grade || c.user_designation} />
            <KV label="Department" value={c.user_department} />
            <KV label="Location" value={c.work_location || c.user_location} />
          </Section>
          <Section title={`${conv ? 'Journeys' : 'Lines'} (${lines.length})`}>
            {lines.map((l) => (
              <div className="ap-line" key={l.id}>
                <div className="between"><b>{conv ? `${l.from_location ?? '—'} → ${l.to_location ?? '—'}` : l.description}</b><b>{money(l.amount, c.currency)}</b></div>
                <div className="ap-sub">{fmtDate(l.spent_on)}{l.start_time ? ` · ${[l.start_time, l.end_time].filter(Boolean).join(' – ')}` : ''}{l.category_name ? ` · ${l.category_name}` : ''}{l.merchant ? ` · ${l.merchant}` : ''}</div>
                {conv && l.description && <div className="ap-sub">{l.description}</div>}
                {(l.customer_name || l.so_number || l.conveyance_mode) && <div className="ap-sub">{[l.customer_name && `Customer ${l.customer_name}`, l.so_number && `SO ${l.so_number}`, l.conveyance_mode && `Mode ${l.conveyance_mode}`].filter(Boolean).join(' · ')}</div>}
                {(l.distance_km != null || l.conveyance_amount != null || l.food_amount > 0 || l.parking_amount > 0) && (
                  <div className="ap-grid">
                    {l.distance_km != null && <span>Km<b>{l.distance_km}</b></span>}
                    {l.rate_per_km != null && <span>Rate/km<b>{money(l.rate_per_km, c.currency)}</b></span>}
                    {l.conveyance_amount != null && <span>Fare<b>{money(l.conveyance_amount, c.currency)}</b></span>}
                    {l.food_amount > 0 && <span>Food<b>{money(l.food_amount, c.currency)}</b></span>}
                    {l.parking_amount > 0 && <span>Parking<b>{money(l.parking_amount, c.currency)}</b></span>}
                  </div>
                )}
                {l.remarks && <div className="ap-sub">Remarks: {l.remarks}</div>}
                <div className="ap-file">
                  {l.has_receipt
                    ? <FileBtn path={`/expenses/lines/${l.id}/receipt`} label={`View receipt${l.receipt_name ? ` · ${l.receipt_name}` : ''}`} image={(l.receipt_type ?? '').startsWith('image/')} />
                    : l.receipt_required ? <span className="ap-warn inline">Receipt required but not attached</span> : <span className="ap-sub">No receipt</span>}
                </div>
              </div>
            ))}
          </Section>
          <Section title="Totals">
            {conv ? (<>
              <KV label="Fare" value={money(sum((l) => l.conveyance_amount), c.currency)} />
              <KV label="Food" value={money(sum((l) => l.food_amount), c.currency)} />
              <KV label="Parking" value={money(sum((l) => l.parking_amount), c.currency)} />
              <KV label="Distance" value={`${sum((l) => l.distance_km).toFixed(1)} km`} />
            </>) : [...byCat].map(([k, v]) => <KV key={k} label={k} value={money(v, c.currency)} />)}
            <KV label="Grand total" value={<b>{money(c.total_amount, c.currency)}</b>} />
          </Section>
        </>
      )
    }}</Loading>
  )
}

interface Inst { id: string; sequence: number; due_on: string; amount: number; status: string; paid_amount: number | null; paid_on: string | null; is_overdue: boolean }
interface LoanFull { loan_type: string; principal: number; approved_principal: number | null; instalment_count: number; interest_rate_bps: number; purpose: string | null; status: string; requested_on: string; total_repayable: number; outstanding_amount: number; created_by_name: string | null; instalments: Inst[] }
interface LoanLite { id: string; loan_type: string; principal: number; status: string; outstanding_amount: number; requested_on: string }

function LoanBody({ item }: { item: Item }) {
  if (item.src.t !== 'loan') return null
  const r = item.src.row
  const q = useLoad(() => api.get<LoanFull>(`/loans/${r.id}`), [r.id])
  const others = useLoad(async () => { try { return await api.get<LoanLite[]>(`/loans${qs({ user_id: r.user_id })}`) } catch { return [] as LoanLite[] } }, [r.id])
  return (
    <>
      <Loading q={q}>{(l) => {
        const interest = Math.max(0, l.total_repayable - l.principal)
        return (
          <>
            <Section title="Loan asked">
              <KV label="Type" value={l.loan_type.replace(/_/g, ' ')} />
              <KV label="Principal" value={<b>{money(l.principal)}</b>} />
              {l.approved_principal != null && <KV label="Sanctioned" value={money(l.approved_principal)} />}
              <KV label="Instalments" value={l.instalment_count} />
              <KV label="Interest" value={l.interest_rate_bps === 0 ? 'Interest free' : `${(l.interest_rate_bps / 100).toFixed(2)}% simple interest`} />
              <KV label="Interest payable" value={interest ? money(interest) : null} />
              <KV label="Total repayable" value={l.total_repayable ? money(l.total_repayable) : null} />
              <KV label="Purpose" value={l.purpose} />
              <KV label="Requested" value={fmtDate(l.requested_on)} />
              {l.created_by_name && <KV label="Filed by" value={l.created_by_name} />}
              <KV label="Status" value={<Badge tone={tone(l.status)}>{l.status}</Badge>} />
              {item.state === 'pending' && <p className="ap-hint">Approving sanctions the full amount; disbursement is separate.</p>}
            </Section>
            <Section title={`Instalment schedule (${l.instalments.length})`} collapsible>
              {l.instalments.map((i) => (
                <div className="ap-row" key={i.id}><div><b>#{i.sequence} · {fmtDate(i.due_on)}</b>{i.paid_on && <div className="ap-sub">Paid {fmtDate(i.paid_on)}{i.paid_amount != null ? ` · ${money(i.paid_amount)}` : ''}</div>}</div><div className="ap-r"><b>{money(i.amount)}</b><div><Badge tone={i.is_overdue ? 'bad' : tone(i.status)}>{i.is_overdue ? 'overdue' : i.status}</Badge></div></div></div>
              ))}
            </Section>
          </>
        )
      }}</Loading>
      <Section title="Their other loans" collapsible defaultOpen={false}>
        <Loading q={others}>{(rows) => rows.filter((o) => o.id !== r.id).length === 0 ? <Empty text="No other loans." /> : (
          <>{rows.filter((o) => o.id !== r.id).map((o) => <div className="ap-row" key={o.id}><div><b>{money(o.principal)} · {o.loan_type.replace(/_/g, ' ')}</b><div className="ap-sub">{fmtDate(o.requested_on)} · outstanding {money(o.outstanding_amount)}</div></div><Badge tone={tone(o.status)}>{o.status}</Badge></div>)}</>
        )}</Loading>
      </Section>
    </>
  )
}

function IncentiveBody({ item }: { item: Item }) {
  if (item.src.t !== 'incentive') return null
  const r = item.src.row
  const rate = r.target > 0 ? Math.round((r.achieved / r.target) * 100) : null
  return (
    <Section title="Sales incentive">
      <KV label="Employee" value={r.name} />
      <KV label="Period" value={`${String(r.period_month).padStart(2, '0')}/${r.period_year}`} />
      <KV label="Target" value={r.target} />
      <KV label="Achieved" value={r.achieved} />
      <KV label="Achievement" value={rate === null ? null : `${rate}%`} />
      <KV label="Incentive earned" value={<b>{money(r.amount)}</b>} />
      <KV label="Status" value={<Badge tone={tone(r.status)}>{r.status}</Badge>} />
      {item.state === 'pending' && <p className="ap-hint">Approving adds it to the next pay run as an Incentive earning.</p>}
    </Section>
  )
}

interface ReviewFull { cycle_name: string | null; status: string; self_comment: string | null; self_submitted_at: string | null; manager_name: string | null; cycle_rating_max: number; rating_max: number | null; goals: { id: string; title: string; description: string | null; target: string | null; weight_bps: number; self_rating: number | null; self_comment: string | null }[]; competencies: { id: string; competency_name: string; self_rating: number | null; comment: string | null }[] }

function ReviewBody({ item }: { item: Item }) {
  if (item.src.t !== 'performance') return null
  const id = item.src.row.id
  const q = useLoad(() => api.get<ReviewFull>(`/performance/reviews/${id}`), [id])
  return (
    <Loading q={q}>{(r) => {
      const max = r.rating_max ?? r.cycle_rating_max
      return (
        <>
          <Section title="Self-assessment">
            <KV label="Round" value={r.cycle_name} />
            <KV label="Manager" value={r.manager_name} />
            <KV label="Submitted" value={when(r.self_submitted_at)} />
            <KV label="Overall comment" value={r.self_comment} />
            {item.state === 'pending' && <p className="ap-hint">Approving passes it to HR; it does not set a rating. Rate their goals on the appraisal screen first.</p>}
          </Section>
          <Section title={`Goals (${r.goals.length})`}>
            {r.goals.map((g) => (
              <div className="ap-line" key={g.id}>
                <div className="between"><b>{g.title}</b><Badge tone="info">{g.self_rating ?? '–'} / {max}</Badge></div>
                <div className="ap-sub">Weight {pct(g.weight_bps)}{g.target ? ` · target ${g.target}` : ''}</div>
                {g.description && <div className="ap-sub">{g.description}</div>}
                {g.self_comment && <div className="ap-sub">“{g.self_comment}”</div>}
              </div>
            ))}
          </Section>
          {r.competencies.length > 0 && (
            <Section title="Competencies" collapsible>
              {r.competencies.map((c) => <div className="ap-row" key={c.id}><div><b>{c.competency_name}</b>{c.comment && <div className="ap-sub">“{c.comment}”</div>}</div><Badge tone="info">{c.self_rating ?? '–'} / {max}</Badge></div>)}
            </Section>
          )}
        </>
      )
    }}</Loading>
  )
}

function CostBody({ item }: { item: Item }) {
  if (item.src.t !== 'costsheet') return null
  const r = item.src.row
  return (
    <Section title="Costsheet">
      <KV label="Opportunity" value={r.title} />
      <KV label="Lead" value={`${r.lead_name ?? '—'}${r.lead_code ? ` #${r.lead_code}` : ''}`} />
      <KV label="Customer" value={r.customer_name} />
      <KV label="Salesperson" value={r.owner_name ?? 'Unassigned'} />
      <KV label="Revenue" value={rupeeStr(r.expected_revenue)} />
      <KV label="Margin" value={r.margin_percent === null ? null : `${r.margin_percent}%`} />
      <KV label="Status" value={<Badge tone={tone(r.costsheet_status)}>{r.costsheet_status}</Badge>} />
      <KV label="Created" value={when(r.created_at)} />
      <div className="ap-file">{r.costsheet ? <FileBtn path={`/crm/opportunities/${r.id}/files/costsheet`} label={`Open costsheet · ${r.costsheet.name}`} /> : <span className="ap-sub">No file attached</span>}</div>
    </Section>
  )
}

function ErpBody({ item }: { item: Item }) {
  if (item.src.t !== 'erp') return null
  const r = item.src.row
  return (
    <>
      <Section title={ERP_LABEL[r.kind] ?? r.kind}>
        <KV label="Document no." value={r.number ?? 'Awaiting number'} />
        <KV label="Party / details" value={r.title} />
        <KV label="Amount" value={<b>{rupeeStr(r.amount)}</b>} />
        <KV label="Requested by" value={r.subject_name} />
        <KV label="Request date" value={when(r.submitted_at)} />
        <KV label="Approval level" value={r.level} />
        <KV label="Document status" value={r.doc_status.replace(/_/g, ' ')} />
        {r.state === 'pending' && !r.can_decide && <p className="ap-hint">{r.own ? 'Your own request: it needs another approver.' : 'This is with another approver.'}</p>}
      </Section>
      <FullVersion path={erpLink(r.kind, r.id)} />
    </>
  )
}

/* ------------------------------------------------------------------ screen -- */
function BalRow({ name, avail, on, children }: { name: string; avail: string; on: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <div className={`ap-bal ${on ? 'on' : ''}`}>
      <button type="button" className="ap-balhead" onClick={() => setOpen(!open)} aria-expanded={open}>
        <b>{name}</b><span className="ap-balsum">{avail} available</span><span className={`chev ${open ? 'up' : ''}`}>›</span>
      </button>
      {open && children}
    </div>
  )
}

export default function Detail({ item, onDone }: { item: Item; onDone: () => void }) {
  const { pop } = useNav()
  const toast = useToast()
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState<'a' | 'r' | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const pending = item.state === 'pending'

  async function act(approve: boolean) {
    if (!approve && item.noteOnReject && !note.trim()) { setErr('Add a reason so they know why.'); return }
    setBusy(approve ? 'a' : 'r'); setErr(null)
    try { await decide(item, approve, note); toast(outcome(item, approve)); onDone(); pop() }
    catch (e) { setErr(errText(e)) } finally { setBusy(null) }
  }

  return (
    <>
      <Bar title={LANE_LABEL[item.lane]} sub={item.who} />
      <main className="list">
        <Section title="Summary" right={<Badge tone={item.state === 'pending' ? 'warn' : item.state === 'approved' ? 'good' : 'bad'}>{item.state}</Badge>}>
          <KV label="Employee" value={item.who} />
          <KV label="Request" value={item.title} />
          {item.at && <KV label={pending ? 'Waiting' : 'Filed'} value={pending ? <Badge tone={ageTone(item.at)}>{waited(item.at)}</Badge> : when(item.at)} />}
          {item.quote && <blockquote className="ap-quote">“{item.quote}”</blockquote>}
        </Section>

        {item.src.t === 'regularization' && <RegBody item={item} />}
        {item.src.t === 'leave' && <LeaveBody item={item} />}
        {item.src.t === 'timesheet' && <SheetBody item={item} />}
        {(item.src.t === 'expense' || item.src.t === 'conveyance') && <ClaimBody item={item} />}
        {item.src.t === 'loan' && <LoanBody item={item} />}
        {item.src.t === 'incentive' && <IncentiveBody item={item} />}
        {item.src.t === 'performance' && <ReviewBody item={item} />}
        {item.src.t === 'costsheet' && <CostBody item={item} />}
        {item.src.t === 'erp' && <ErpBody item={item} />}

        {item.chainId && item.lane !== 'erp' && <Chain id={item.chainId} />}

        {!pending && (
          <Section title="Decision">
            <KV label="Outcome" value={<Badge tone={item.state === 'approved' ? 'good' : 'bad'}>{item.state}</Badge>} />
            <KV label="Decided by" value={item.decidedBy} />
            <KV label="Decided on" value={item.decidedAt ? when(item.decidedAt) : null} />
            <KV label="Note" value={item.decisionNote} />
          </Section>
        )}

        {pending && !item.canDecide && (
          <div className="ap-own">{item.lane === 'erp' ? 'You cannot decide this one — it is your own request or with another approver.' : 'This is your own request. Deciding it yourself would defeat the point of approval, so it waits for somebody above you.'}</div>
        )}

        {pending && item.canDecide && (
          <div className="ap-decide">
            <Section title="Your decision">
              <TextArea label={item.noteOnReject ? 'Note (required to reject)' : 'Note'} value={note} onChange={setNote} rows={3} placeholder={item.noteOnReject ? 'Reason — the employee will see this' : ''} />
              {err && <div className="err">{err}</div>}
            </Section>
            <ActionBar>
              <Btn kind="danger" busy={busy === 'r'} disabled={busy !== null} onClick={() => void act(false)}>Reject</Btn>
              <Btn kind="primary" busy={busy === 'a'} disabled={busy !== null} onClick={() => void act(true)}>Approve</Btn>
            </ActionBar>
          </div>
        )}
      </main>
    </>
  )
}

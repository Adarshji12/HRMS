import { useState } from 'react'
import { api } from '../../api'
import { Badge, Bar, Btn, Chips, KV, RecordCard, SearchBar, Section, SelectField, TextField, Tabs, useToast, type Tone } from '../../kit'
import { useNav } from '../../nav'
import { Spinner, ErrorBox, fmtDate, money, useLoad } from '../../ui'
import { Async, Line, MONTHS, Tiles2, currentFy, fyLabel, label, toPaise } from './common'
import { PayslipScreen, type Payslip } from './Payslips'
import { CertCards, type Form16 } from './Form16'
import { statusTone, type TaxDecl } from './Tax'

interface Run {
  id: string; period_year: number; period_month: number; status: string; pay_date: string | null; total_gross: number; total_deductions: number
  total_net: number; employee_count: number; computed_at: string | null; approved_at: string | null; paid_at: string | null; payment_reference: string | null
  notes: string | null; period_label: string; computed_by_name: string | null; approved_by_name: string | null; paid_by_name: string | null; currency: string
}
interface RunDetail extends Run { payslips: Payslip[]; skipped: { user_id: string; full_name: string; reason: string }[] }
interface Check { key: string; title: string; severity: string; detail: string; count: number; names: string[] }
const runTone = (s: string): Tone => (s === 'paid' ? 'good' : s === 'approved' ? 'info' : s === 'computed' ? 'warn' : s === 'cancelled' ? 'bad' : 'mute')

function RunScreen({ id }: { id: string }) {
  const { push } = useNav()
  const q = useLoad(() => api.get<RunDetail>(`/payruns/${id}`), [id])
  const checks = useLoad(() => api.get<Check[]>(`/payruns/${id}/readiness`).catch(() => [] as Check[]), [id])
  const [search, setSearch] = useState('')
  if (q.loading && !q.data) return <><Bar title="Pay run" /><Spinner /></>
  if (q.error || !q.data) return <><Bar title="Pay run" /><ErrorBox text={q.error ?? 'Not found'} retry={q.reload} /></>
  const r = q.data; const c = r.currency
  const s = search.trim().toLowerCase()
  const slips = r.payslips.filter((p) => !s || (p.user_name ?? '').toLowerCase().includes(s) || (p.employee_code ?? '').toLowerCase().includes(s))
  const flagged = (checks.data ?? []).filter((k) => k.count > 0)
  return (
    <>
      <Bar title={r.period_label} sub={`${r.employee_count} employees`} right={<Badge tone={runTone(r.status)}>{label(r.status)}</Badge>} />
      <div style={{ paddingBottom: 24 }}>
        <Tiles2 items={[{ label: 'Gross', value: money(r.total_gross, c) }, { label: 'Deductions', value: money(r.total_deductions, c) }, { label: 'Net pay', value: money(r.total_net, c), tone: 'green' }, { label: 'Employees', value: String(r.employee_count) }]} />
        <Section title="Run">
          <KV label="Pay date" value={r.pay_date ? fmtDate(r.pay_date) : null} />
          <KV label="Computed" value={r.computed_at ? `${fmtDate(r.computed_at)}${r.computed_by_name ? ` · ${r.computed_by_name}` : ''}` : null} />
          <KV label="Approved" value={r.approved_at ? `${fmtDate(r.approved_at)}${r.approved_by_name ? ` · ${r.approved_by_name}` : ''}` : null} />
          <KV label="Paid" value={r.paid_at ? `${fmtDate(r.paid_at)}${r.paid_by_name ? ` · ${r.paid_by_name}` : ''}` : null} />
          <KV label="Payment reference" value={r.payment_reference} />
          <KV label="Notes" value={r.notes} />
        </Section>
        {flagged.length > 0 && !r.payslips.length && (
          <Section title="Readiness checks" collapsible>
            {flagged.map((k) => <div className="pr-line" key={k.key}><div><span>{k.title}</span><small>{k.detail}{k.names.length ? ` — ${k.names.slice(0, 6).join(', ')}` : ''}</small></div><Badge tone={k.severity === 'blocking' ? 'bad' : k.severity === 'warning' ? 'warn' : 'mute'}>{k.count}</Badge></div>)}
          </Section>
        )}
        {r.skipped.length > 0 && <Section title={`Left out (${r.skipped.length})`} collapsible defaultOpen={false}>{r.skipped.map((k) => <KV key={k.user_id} label={k.full_name} value={k.reason} />)}</Section>}
        <SearchBar value={search} onChange={setSearch} placeholder="Search employee" />
        {!r.payslips.length ? <p className="pr-note">Nothing computed yet.</p> : slips.map((p) => (
          <RecordCard key={p.id} title={p.user_name ?? 'Employee'} badge={<b>{money(p.net, c)}</b>}
            lines={[p.employee_code, `Gross ${money(p.gross, c)}${p.gross !== p.full_gross ? ` of ${money(p.full_gross, c)}` : ''} · Deductions ${money(p.total_deductions, c)}`, `${p.payable_days}/${p.month_days} days${p.lop_milli_days > 0 ? ` · ${(p.lop_milli_days / 1000).toFixed(1)}d LOP` : ''}${p.document_id ? ' · Filed' : ''}`]}
            onClick={() => push(<PayslipScreen id={p.id} />)} />
        ))}
        <p className="pr-note">Computing, approving and paying a run is done on the web console.</p>
      </div>
    </>
  )
}

function Runs() {
  const { push } = useNav()
  const q = useLoad(() => api.get<Run[]>('/payruns'), [])
  return (
    <Async q={q} empty="No pay runs yet.">{(rows) => <>{[...rows].sort((a, b) => b.period_year * 12 + b.period_month - (a.period_year * 12 + a.period_month)).map((r) => (
      <RecordCard key={r.id} title={r.period_label} badge={<Badge tone={runTone(r.status)}>{label(r.status)}</Badge>}
        lines={[`${r.employee_count} employees · Net ${money(r.total_net, r.currency)}`, `Gross ${money(r.total_gross, r.currency)} · Deductions ${money(r.total_deductions, r.currency)}`, r.pay_date && `Pay date ${fmtDate(r.pay_date)}`]}
        onClick={() => push(<RunScreen id={r.id} />)} />
    ))}</>}</Async>
  )
}

function Overview() {
  const { push } = useNav()
  const runs = useLoad(() => api.get<Run[]>('/payruns'), [])
  const list = [...(runs.data ?? [])].filter((r) => r.status !== 'cancelled').sort((a, b) => b.period_year * 12 + b.period_month - (a.period_year * 12 + a.period_month))
  const now = new Date()
  const cur = list.find((r) => r.period_year === now.getFullYear() && r.period_month === now.getMonth() + 1) ?? list[0] ?? null
  const detail = useLoad(() => (cur ? api.get<RunDetail>(`/payruns/${cur.id}`) : Promise.resolve(null)), [cur?.id])
  const checks = useLoad(() => (cur ? api.get<Check[]>(`/payruns/${cur.id}/readiness`).catch(() => [] as Check[]) : Promise.resolve([] as Check[])), [cur?.id])
  const fy = (r: Run) => (r.period_month >= 4 ? r.period_year : r.period_year - 1)
  const thisFy = list.filter((r) => fy(r) === currentFy())
  if (runs.loading && !runs.data) return <Spinner />
  if (runs.error) return <ErrorBox text={runs.error} retry={runs.reload} />
  if (!cur) return <p className="pr-note">No pay run yet. Payroll starts by opening a month on the web console.</p>
  const employer = (detail.data?.payslips ?? []).reduce((s, p) => s + (p.employer_contributions ?? 0), 0)
  const stat: Record<string, number> = {}
  for (const p of detail.data?.payslips ?? []) for (const l of p.lines) if (l.kind === 'deduction' && ['pf', 'esi', 'professional_tax', 'lwf', 'tds', 'loan'].includes(l.source)) stat[l.source] = (stat[l.source] ?? 0) + l.amount
  const blocking = (checks.data ?? []).filter((k) => k.severity === 'blocking' && k.count > 0)
  const warnings = (checks.data ?? []).filter((k) => k.severity === 'warning' && k.count > 0)
  return (
    <>
      <Section title={`${MONTHS[cur.period_month - 1]} ${cur.period_year}`} right={<Badge tone={runTone(cur.status)}>{label(cur.status)}</Badge>}>
        <KV label="Employees" value={cur.employee_count} />
        <KV label="Gross" value={money(cur.total_gross, cur.currency)} />
        <KV label="Deductions" value={money(cur.total_deductions, cur.currency)} />
        <KV label="Net pay" value={<b>{money(cur.total_net, cur.currency)}</b>} />
        <KV label="Employer cost on top" value={money(employer, cur.currency)} />
        <KV label="Pay date" value={cur.pay_date ? fmtDate(cur.pay_date) : null} />
        <Btn onClick={() => push(<RunScreen id={cur.id} />)}>Open this run</Btn>
      </Section>
      <Tiles2 items={[{ label: `Net paid ${fyLabel(currentFy())}`, value: money(thisFy.reduce((s, r) => s + r.total_net, 0)), meta: `${thisFy.length} runs` }, { label: 'Gross this FY', value: money(thisFy.reduce((s, r) => s + r.total_gross, 0)) }]} />
      {Object.keys(stat).length > 0 && <Section title="Deductions this month by source">{Object.entries(stat).map(([k, v]) => <Line key={k} name={label(k)} amount={v} />)}</Section>}
      {(blocking.length > 0 || warnings.length > 0) && (
        <Section title="Needs attention">{[...blocking, ...warnings].map((k) => <div className="pr-line" key={k.key}><div><span>{k.title}</span><small>{k.detail}</small></div><Badge tone={k.severity === 'blocking' ? 'bad' : 'warn'}>{k.count}</Badge></div>)}</Section>
      )}
    </>
  )
}

interface Emp { id: string; full_name: string }
function Slips() {
  const { push } = useNav()
  const [mode, setMode] = useState<'month' | 'emp'>('month')
  const [runId, setRunId] = useState(''); const [search, setSearch] = useState(''); const [uid, setUid] = useState('')
  const runs = useLoad(() => api.get<Run[]>('/payruns'), [])
  const usable = (runs.data ?? []).filter((r) => r.status !== 'cancelled')
  const chosen = runId || usable[0]?.id || ''
  const detail = useLoad(() => (mode === 'month' && chosen ? api.get<RunDetail>(`/payruns/${chosen}`) : Promise.resolve(null)), [chosen, mode])
  const people = useLoad(() => api.get<Emp[]>('/admin/employees'), [])
  const of = useLoad(() => (mode === 'emp' && uid ? api.get<Payslip[]>(`/payruns/payslips/of/${uid}`) : Promise.resolve(null)), [uid, mode])
  const s = search.trim().toLowerCase()
  const card = (p: Payslip, byEmp: boolean) => <RecordCard key={p.id} title={byEmp ? (p.period_label ?? 'Payslip') : (p.user_name ?? 'Employee')} badge={<b>{money(p.net, p.currency)}</b>} lines={[`Gross ${money(p.gross, p.currency)} · Deductions ${money(p.total_deductions, p.currency)}`, p.run_status && label(p.run_status)]} onClick={() => push(<PayslipScreen id={p.id} />)} />
  return (
    <>
      <Chips value={mode} onChange={setMode} options={[{ value: 'month', label: 'By month' }, { value: 'emp', label: 'By employee' }]} />
      {mode === 'month' ? (
        <>
          <div className="pr-pad"><SelectField label="Month" value={chosen} onChange={setRunId} placeholder="Month" options={usable.map((r) => ({ value: r.id, label: `${r.period_label} · ${r.status}` }))} /></div>
          <SearchBar value={search} onChange={setSearch} placeholder="Search employee" />
          <Async q={detail} empty="Nothing computed for this month yet.">{(d) => { const f = d.payslips.filter((p) => !s || (p.user_name ?? '').toLowerCase().includes(s) || (p.employee_code ?? '').toLowerCase().includes(s)); return f.length ? <>{f.map((p) => card(p, false))}</> : <p className="pr-note">Nobody matches that search.</p> }}</Async>
        </>
      ) : (
        <>
          <div className="pr-pad"><SelectField label="Employee" value={uid} onChange={setUid} placeholder="Choose an employee" options={(people.data ?? []).map((p) => ({ value: p.id, label: p.full_name }))} /></div>
          {uid ? <Async q={of} empty="No payslips for this person yet.">{(rows) => <>{rows.map((p) => card(p, true))}</>}</Async> : <p className="pr-note">Choose an employee to see their payslips for every month.</p>}
        </>
      )}
    </>
  )
}

function TaxReview() {
  const toast = useToast()
  const q = useLoad(() => api.get<TaxDecl[]>('/tax/declarations'), [])
  const [open, setOpen] = useState<string | null>(null)
  const [vals, setVals] = useState<Record<string, string>>({}); const [notes, setNotes] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null)
  async function act(fn: () => Promise<unknown>, ok: string) { setBusy(true); setErr(null); try { await fn(); toast(ok); await q.reload() } catch (e) { setErr(e instanceof Error ? e.message : 'Failed') } finally { setBusy(false) } }
  return (
    <Async q={q} empty="Nobody has started a declaration for this year.">{(rows) => (
      <>
        <p className="pr-note">{rows.filter((r) => r.status === 'submitted').length} awaiting verification</p>
        {err && <div className="err" style={{ margin: '0 16px 10px' }}>{err}</div>}
        {rows.map((r) => (
          <div key={r.id}>
            <RecordCard title={r.user_name ?? 'Employee'} badge={<Badge tone={statusTone(r.status)}>{r.status}</Badge>}
              lines={[`${r.regime === 'new' ? 'New' : 'Old'} regime · ${r.items.length} claim${r.items.length === 1 ? '' : 's'}`, `Counted ${money(r.items.reduce((s, i) => s + i.effective_amount, 0))}`]} onClick={() => setOpen(open === r.id ? null : r.id)} />
            {open === r.id && (
              <Section title="Claims">
                {!r.items.length ? <small className="muted">Nothing declared.</small> : r.items.map((i) => (
                  <div key={i.id} style={{ borderBottom: '1px solid var(--line)', paddingBottom: 10, marginBottom: 10 }}>
                    <Line name={i.section} sub={`${i.label ?? ''} · declared${i.cap !== null && i.declared_amount > i.cap ? ` (capped at ${money(i.cap)})` : ''}`} amount={i.declared_amount} />
                    <small className="muted">Proof: {i.document_id ? 'attached' : 'none'} · Verified: {i.verified_amount === null ? 'not checked' : i.status === 'rejected' ? 'rejected' : money(i.verified_amount)}</small>
                    <TextField label="Verified amount (₹)" value={vals[i.id] ?? String(i.declared_amount / 100)} onChange={(v) => setVals({ ...vals, [i.id]: v })} inputMode="decimal" />
                    <Btn kind="primary" busy={busy} disabled={toPaise(vals[i.id] ?? String(i.declared_amount / 100)) === null} onClick={() => void act(() => api.post(`/tax/items/${i.id}/verify`, { verified_amount: toPaise(vals[i.id] ?? String(i.declared_amount / 100)) }), 'Accepted')}>Accept</Btn>
                    <TextField label="Reason to reject" value={notes[i.id] ?? ''} onChange={(v) => setNotes({ ...notes, [i.id]: v })} />
                    <Btn kind="danger" busy={busy} disabled={!(notes[i.id] ?? '').trim()} onClick={() => void act(() => api.post(`/tax/items/${i.id}/verify`, { reject: true, note: notes[i.id] }), 'Rejected')}>Reject</Btn>
                  </div>
                ))}
                {r.status !== 'verified'
                  ? <Btn kind="primary" busy={busy} onClick={() => void act(() => api.post(`/tax/declaration/${r.id}/close`, {}), 'Marked verified')}>Mark verified</Btn>
                  : <Btn busy={busy} onClick={() => void act(() => api.post(`/tax/declaration/${r.id}/close`, { reopen: true }), 'Reopened')}>Reopen</Btn>}
              </Section>
            )}
          </div>
        ))}
      </>
    )}</Async>
  )
}

interface Recon { user_id: string; user_name: string; months_covered: number; gross_salary: number; taxable_income: number; total_tax: number; tds_deducted: number; balance: number; regime: string; age_band: string; issued: boolean }
function Certs({ userId }: { userId: string }) {
  const q = useLoad(() => api.get<Form16[]>(`/form16/employee/${userId}`), [userId])
  return <Async q={q} empty="None issued.">{(rows) => <CertCards rows={rows} />}</Async>
}
function YearEnd() {
  const toast = useToast()
  const [year, setYear] = useState(currentFy())
  const q = useLoad(() => api.get<Recon[]>(`/form16/reconcile?financial_year=${year}`), [year])
  const [open, setOpen] = useState<string | null>(null); const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null)
  async function issue(id: string) { setBusy(true); setErr(null); try { await api.post(`/form16/issue/${id}`, { financial_year: year }); toast('Issued'); await q.reload() } catch (e) { setErr(e instanceof Error ? e.message : 'Failed') } finally { setBusy(false) } }
  return (
    <>
      <div className="pr-pad"><SelectField label="Financial year" value={String(year)} onChange={(v) => setYear(Number(v))} placeholder="Year" options={[year + 1, year, year - 1, year - 2].map((y) => ({ value: String(y), label: fyLabel(y) }))} /></div>
      {err && <div className="err" style={{ margin: '0 16px 10px' }}>{err}</div>}
      <Async q={q} empty="No approved payroll in that year.">{(rows) => (
        <>
          <Tiles2 items={[{ label: 'Salary paid', value: money(rows.reduce((s, r) => s + r.gross_salary, 0)), meta: `${rows.length} employees` }, { label: 'TDS deducted', value: money(rows.reduce((s, r) => s + r.tds_deducted, 0)) }, { label: 'Tax due', value: money(rows.reduce((s, r) => s + r.total_tax, 0)), meta: 'on months covered' }]} />
          {rows.some((r) => r.months_covered < 12) && <p className="pr-warn pr-pad">Some cover fewer than twelve months. Part-way through a year the balance reads as over-deducted; that is expected.</p>}
          {rows.map((r) => (
            <div key={r.user_id}>
              <RecordCard title={r.user_name} badge={r.balance === 0 ? <Badge>Nil</Badge> : r.balance > 0 ? <Badge tone="warn">{money(r.balance)} to take</Badge> : <Badge tone="good">{money(-r.balance)} ahead</Badge>}
                lines={[`${r.regime === 'new' ? 'New' : 'Old'} regime${r.age_band !== 'below_60' ? ` · ${label(r.age_band)}` : ''} · ${r.months_covered}/12 months`, `Salary ${money(r.gross_salary)} · Taxable ${money(r.taxable_income)}`, `Tax due ${money(r.total_tax)} · TDS ${money(r.tds_deducted)}`]}
                onClick={() => setOpen(open === r.user_id ? null : r.user_id)} />
              {open === r.user_id && <div className="pr-pad"><Btn busy={busy} onClick={() => void issue(r.user_id)}>{r.issued ? 'Issue revision' : 'Issue Form 16'}</Btn><Certs userId={r.user_id} /></div>}
            </div>
          ))}
        </>
      )}</Async>
    </>
  )
}

export default function PayrollAdmin() {
  const [t, setT] = useState<'overview' | 'runs' | 'slips' | 'tax' | 'year'>('overview')
  return (
    <>
      <Tabs value={t} onChange={setT} tabs={[{ value: 'overview', label: 'Overview' }, { value: 'runs', label: 'Pay runs' }, { value: 'slips', label: 'Slips' }, { value: 'tax', label: 'Tax review' }, { value: 'year', label: 'Year end' }]} />
      {t === 'overview' && <Overview />}{t === 'runs' && <Runs />}{t === 'slips' && <Slips />}{t === 'tax' && <TaxReview />}{t === 'year' && <YearEnd />}
    </>
  )
}

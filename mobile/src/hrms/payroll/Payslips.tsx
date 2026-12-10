import { api } from '../../api'
import { Bar, Btn, KV, RecordCard, Section } from '../../kit'
import { useNav } from '../../nav'
import { Spinner, ErrorBox, money, useLoad } from '../../ui'
import { Async, HtmlView, Line } from './common'

export interface PayslipLine { id: string; kind: 'earning' | 'deduction' | 'employer'; code: string; name: string; amount: number; source: string; detail: string | null }
export interface Payslip {
  id: string; run_id: string; lop_milli_days: number; month_days: number; payable_days: number; full_gross: number; gross: number
  total_deductions: number; net: number; employer_contributions: number; note: string | null; document_id: string | null
  user_name: string | null; employee_code: string | null; period_label: string | null; run_status: string | null
  lines: PayslipLine[]; currency: string
}

export function PayslipScreen({ id }: { id: string }) {
  const { push } = useNav()
  const q = useLoad(() => api.get<Payslip>(`/payruns/payslips/${id}`), [id])
  if (q.loading && !q.data) return <><Bar title="Payslip" /><Spinner /></>
  if (q.error || !q.data) return <><Bar title="Payslip" /><ErrorBox text={q.error ?? 'Not found'} retry={q.reload} /></>
  const s = q.data
  const earn = s.lines.filter((l) => l.kind === 'earning')
  const ded = s.lines.filter((l) => l.kind === 'deduction')
  const emp = s.lines.filter((l) => l.kind === 'employer')
  const cur = s.currency
  return (
    <>
      <Bar title={s.period_label ?? 'Payslip'} sub={s.user_name ?? undefined} />
      <div style={{ paddingBottom: 24 }}>
        <Section title="Summary">
          <KV label="Employee" value={s.user_name ? `${s.user_name}${s.employee_code ? ` (${s.employee_code})` : ''}` : null} />
          <KV label="Period" value={s.period_label} />
          <KV label="Days paid" value={`${s.payable_days} of ${s.month_days}`} />
          <KV label="Loss of pay" value={s.lop_milli_days > 0 ? `${(s.lop_milli_days / 1000).toFixed(1)} day(s)` : 'None'} />
          <KV label="Full-month gross" value={money(s.full_gross, cur)} />
          <KV label="Gross" value={money(s.gross, cur)} />
          <KV label="Total deductions" value={money(s.total_deductions, cur)} />
          <KV label="Net pay" value={<b>{money(s.net, cur)}</b>} />
          {s.employer_contributions > 0 && <KV label="Employer contributions" value={money(s.employer_contributions, cur)} />}
          {s.employer_contributions > 0 && <KV label="Cost to company" value={money(s.gross + s.employer_contributions, cur)} />}
          <KV label="Run status" value={s.run_status} />
          <KV label="Filed copy" value={s.document_id ? 'Filed' : 'Not filed'} />
          <KV label="Note" value={s.note} />
        </Section>
        <Section title="Earnings">
          {earn.map((l) => <Line key={l.id} name={l.name} sub={[l.code, l.detail].filter(Boolean).join(' · ')} amount={l.amount} />)}
          <Line name="Gross" amount={s.gross} strong />
        </Section>
        <Section title="Deductions">
          {ded.length ? ded.map((l) => <Line key={l.id} name={l.name} sub={[l.code, l.detail].filter(Boolean).join(' · ')} amount={l.amount} />) : <small className="muted">Nothing deducted this month.</small>}
          {ded.length > 0 && <Line name="Total deductions" amount={s.total_deductions} strong />}
        </Section>
        {emp.length > 0 && (
          <Section title="Paid by the company">
            {emp.map((l) => <Line key={l.id} name={l.name} sub={[l.code, l.detail].filter(Boolean).join(' · ')} amount={l.amount} />)}
            <Line name="Total" amount={s.employer_contributions} strong />
          </Section>
        )}
        <div className="pr-pad"><Btn kind="primary" onClick={() => push(<HtmlView title={`Payslip ${s.period_label ?? ''}`} path={`/payruns/payslips/${s.id}/print`} fileName={`payslip-${s.period_label ?? s.id}.html`} />)}>View / print payslip</Btn></div>
      </div>
    </>
  )
}

export default function Payslips() {
  const { push } = useNav()
  const q = useLoad(() => api.get<Payslip[]>('/payruns/payslips/mine'), [])
  return (
    <Async q={q} empty="No payslips yet. Every month that has been signed off appears here.">{(rows) => (
      <>{rows.map((s) => (
        <RecordCard key={s.id} title={s.period_label ?? 'Payslip'} badge={<b>{money(s.net, s.currency)}</b>}
          lines={[`Gross ${money(s.gross, s.currency)} · Deductions ${money(s.total_deductions, s.currency)}`, `${s.payable_days}/${s.month_days} days paid${s.lop_milli_days > 0 ? ` · ${(s.lop_milli_days / 1000).toFixed(1)}d LOP` : ''}`]}
          onClick={() => push(<PayslipScreen id={s.id} />)} />
      ))}</>
    )}</Async>
  )
}

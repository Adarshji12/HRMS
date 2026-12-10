import { api } from '../../api'
import { Badge, Bar, Btn, KV, RecordCard, Section } from '../../kit'
import { useNav } from '../../nav'
import { fmtDate, money } from '../../ui'
import { useLoad } from '../../ui'
import { Async, HtmlView, fyLabel, label } from './common'

export interface Form16 {
  id: string; financial_year: number; revision: number; reference_no: string; status: 'issued' | 'revised'
  gross_salary: number; standard_deduction: number; professional_tax: number; chapter_via: number; taxable_income: number
  tax_before_rebate: number; rebate: number; surcharge: number; cess: number; total_tax: number; tds_deducted: number; balance: number
  employer_pf: number; employee_pf: number; regime: string; age_band: string; months_covered: number
  employee_name: string | null; employee_pan_masked: string | null; designation: string | null; employer_name: string | null
  issued_on: string; note: string | null; currency: string
}

export function Form16Screen({ cert }: { cert: Form16 }) {
  const { push } = useNav()
  const c = cert.currency
  return (
    <>
      <Bar title={fyLabel(cert.financial_year)} sub={cert.reference_no} />
      <div style={{ paddingBottom: 24 }}>
        <Section title="Certificate">
          <KV label="Reference" value={cert.reference_no} />
          <KV label="Revision" value={cert.revision > 1 ? `${cert.revision} (${cert.status === 'revised' ? 'superseded' : 'latest'})` : '1'} />
          <KV label="Issued on" value={fmtDate(cert.issued_on)} />
          <KV label="Employee" value={cert.employee_name} />
          <KV label="PAN" value={cert.employee_pan_masked} />
          <KV label="Designation" value={cert.designation} />
          <KV label="Employer" value={cert.employer_name} />
          <KV label="Regime" value={label(cert.regime)} />
          <KV label="Age band" value={label(cert.age_band)} />
          <KV label="Months covered" value={cert.months_covered} />
          <KV label="Note" value={cert.note} />
        </Section>
        <Section title="Salary and tax computation">
          <KV label="Gross salary" value={money(cert.gross_salary, c)} />
          <KV label="Standard deduction" value={money(cert.standard_deduction, c)} />
          <KV label="Professional tax" value={money(cert.professional_tax, c)} />
          <KV label="Chapter VI-A deductions" value={money(cert.chapter_via, c)} />
          <KV label="Taxable income" value={money(cert.taxable_income, c)} />
          <KV label="Tax before rebate" value={money(cert.tax_before_rebate, c)} />
          <KV label="Rebate (87A)" value={money(cert.rebate, c)} />
          <KV label="Surcharge" value={money(cert.surcharge, c)} />
          <KV label="Cess" value={money(cert.cess, c)} />
          <KV label="Total tax" value={<b>{money(cert.total_tax, c)}</b>} />
          <KV label="TDS deducted" value={money(cert.tds_deducted, c)} />
          <KV label="Balance" value={money(cert.balance, c)} />
          <KV label="Employee PF" value={money(cert.employee_pf, c)} />
          <KV label="Employer PF" value={money(cert.employer_pf, c)} />
        </Section>
        <div className="pr-pad"><Btn kind="primary" onClick={() => push(<HtmlView title={`Form 16 ${cert.reference_no}`} path={`/form16/${cert.id}/print`} fileName={`form16-${cert.reference_no}.html`} />)}>Open certificate</Btn></div>
      </div>
    </>
  )
}

export function CertCards({ rows }: { rows: Form16[] }) {
  const { push } = useNav()
  return <>{rows.map((c) => (
    <RecordCard key={c.id} title={`${fyLabel(c.financial_year)}${c.revision > 1 ? ` · rev ${c.revision}` : ''}`}
      badge={c.status === 'revised' ? <Badge tone="mute">Superseded</Badge> : <Badge tone="good">Issued</Badge>}
      lines={[c.reference_no, `Salary ${money(c.gross_salary, c.currency)} · Tax ${money(c.total_tax, c.currency)} · TDS ${money(c.tds_deducted, c.currency)}`]}
      onClick={() => push(<Form16Screen cert={c} />)} />
  ))}</>
}

export default function MyForm16() {
  const q = useLoad(() => api.get<Form16[]>('/form16/mine'), [])
  return <Async q={q} empty="No certificates have been issued to you yet.">{(rows) => <CertCards rows={rows} />}</Async>
}

import { api } from '../../api'
import { Badge, KV, Section } from '../../kit'
import { money, useLoad, fmtDate } from '../../ui'
import { Async, Tiles2 } from './common'

export interface StructureComponent {
  id: string; code: string; name: string; kind: string; calculation: string; rate_bps: number; amount: number
  is_pf_wage: boolean; is_esi_wage: boolean; is_taxable: boolean
}
export interface SalaryStructure {
  id: string; effective_from: string; effective_to: string | null; gross_monthly: number; reason: string | null
  components: StructureComponent[]; annual_gross: number; pf_wage_monthly: number; esi_wage_monthly: number
  taxable_monthly: number; is_current: boolean; currency: string; created_by_name: string | null
}
const pct = (bps: number) => `${(bps / 100).toFixed(bps % 100 ? 2 : 0)}%`
export function ruleOf(c: { calculation: string; rate_bps: number }) {
  switch (c.calculation) {
    case 'percent_of_basic': return `${pct(c.rate_bps)} of basic`
    case 'percent_of_gross': return `${pct(c.rate_bps)} of gross`
    case 'balance': return 'balance of gross'
    default: return 'fixed amount'
  }
}

export default function Salary() {
  const q = useLoad(() => api.get<SalaryStructure[]>('/payroll/me'), [])
  return (
    <Async q={q} empty="No salary structure is on file for you yet. Your HR administrator sets this up.">{(history) => {
      const cur = history.find((h) => h.is_current) ?? history[0]
      const basic = cur.components.find((c) => c.calculation !== 'balance' && c.is_pf_wage)?.amount ?? 0
      return (
        <>
          <Tiles2 items={[
            { label: 'Monthly gross', value: money(cur.gross_monthly, cur.currency), meta: `effective ${fmtDate(cur.effective_from)}` },
            { label: 'Annual (CTC gross)', value: money(cur.annual_gross, cur.currency), meta: 'twelve months' },
            { label: 'Basic', value: money(basic, cur.currency), meta: 'what PF is computed on' },
            { label: 'Taxable / month', value: money(cur.taxable_monthly, cur.currency), meta: `PF wage ${money(cur.pf_wage_monthly)}` },
          ]} />
          {history.map((s) => (
            <Section key={s.id} title={`${money(s.gross_monthly, s.currency)} a month`} right={s.is_current ? <Badge tone="good">Current</Badge> : undefined} collapsible defaultOpen={s.is_current}>
              <KV label="Effective" value={`${fmtDate(s.effective_from)} — ${s.effective_to ? fmtDate(s.effective_to) : 'ongoing'}`} />
              <KV label="Reason" value={s.reason} />
              <KV label="Revised by" value={s.created_by_name} />
              <KV label="PF wage / month" value={money(s.pf_wage_monthly, s.currency)} />
              <KV label="ESI wage / month" value={money(s.esi_wage_monthly, s.currency)} />
              <KV label="Taxable / month" value={money(s.taxable_monthly, s.currency)} />
              <div className="pr-sub">Components</div>
              {s.components.map((c) => (
                <div className="pr-line" key={c.id}>
                  <div><span>{c.name}</span><small>{c.code} · {ruleOf(c)}{[c.is_pf_wage && 'PF', c.is_esi_wage && 'ESI', c.is_taxable && 'taxable'].filter(Boolean).length ? ` · ${[c.is_pf_wage && 'PF', c.is_esi_wage && 'ESI', c.is_taxable && 'taxable'].filter(Boolean).join(', ')}` : ''}</small></div>
                  <div style={{ textAlign: 'right' }}><b>{money(c.amount, s.currency)}</b><small>{money(c.amount * 12, s.currency)} / yr</small></div>
                </div>
              ))}
              <div className="pr-line strong"><span>Gross</span><div style={{ textAlign: 'right' }}><b>{money(s.gross_monthly, s.currency)}</b><small>{money(s.annual_gross, s.currency)} / yr</small></div></div>
            </Section>
          ))}
          <p className="pr-note">This is your gross salary structure. Deductions — provident fund, ESI, tax — are computed at each pay run; see them on your payslips.</p>
        </>
      )
    }}</Async>
  )
}

/* ERP dashboard: one row for each screen in the ERP menu, from the same tables those screens list.
 *
 * Four tiles for the month's money, then Selling, Buying and Account, each a short table:
 * how many this month, their value, and how many in all. Every row links to its screen. */

import { type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import '../../styles/crm.css'
import '../../styles/hrdash.css'
import '../../styles/erpdash.css'
import { useQuery } from '../../lib/useQuery'
import { ErrorNote, Loading } from '../../components/ui'
import { IconCard, IconChart, IconCheck, IconChevronRight, IconPlus, IconSheet } from '../../components/Icons'
import { erp, erpError, type Overview } from './api'

/** ₹ in lakh / crore for tiles, where the full figure won't fit. */
function inr(value: string | number): string {
  const n = Number(value) || 0
  const abs = Math.abs(n)
  if (abs >= 1e7) return `₹${(n / 1e7).toFixed(abs >= 1e8 ? 0 : 1)}Cr`
  if (abs >= 1e5) return `₹${(n / 1e5).toFixed(abs >= 1e6 ? 0 : 1)}L`
  if (abs >= 1e3) return `₹${(n / 1e3).toFixed(abs >= 1e4 ? 0 : 1)}K`
  return `₹${Math.round(n)}`
}
const full = (value: string | number) => `₹${(Number(value) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

function Panel({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="hrd-panel">
      <header className="hrd-panel-head">
        <div>
          <h2 className="hrd-panel-title">{title}</h2>
          {note && <span className="hrd-panel-note">{note}</span>}
        </div>
      </header>
      <div className="hrd-panel-body ed-flush">{children}</div>
    </section>
  )
}

export default function ErpDashboard() {
  const q = useQuery<Overview>('erp-overview', () => erp.overview())
  const dateLine = new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
  const monthName = new Date().toLocaleDateString(undefined, { month: 'long' })
  return (
    <div className="crm hrd ed">
      <header className="hrd-hero">
        <div className="hrd-hero-text">
          <span className="hrd-eyebrow">ERP · {dateLine}</span>
          <h1 className="hrd-title">ERP Dashboard</h1>
        </div>
        <div className="hrd-hero-actions">
          <Link className="btn btn-primary" to="/erp/invoices"><IconPlus size={15} /> Sale</Link>
          <Link className="btn" to="/erp/purchase-orders"><IconPlus size={15} /> Purchase order</Link>
        </div>
      </header>
      {q.error && !q.data ? (
        <ErrorNote>{erpError(q.cause, 'Could not load the dashboard')}</ErrorNote>
      ) : !q.data ? (
        <Loading label="Building the ERP overview…" />
      ) : (
        <Body data={q.data} month={monthName} />
      )}
    </div>
  )
}

function Body({ data, month }: { data: Overview; month: string }) {
  const k = data.kpis
  const tiles = [
    { label: `Sales in ${month}`, value: inr(k.sales), hint: 'Posted sale invoices', tone: 'brand', to: '/erp/invoices', icon: <IconChart size={16} /> },
    { label: `Purchases in ${month}`, value: inr(k.purchases), hint: 'Supplier bills recorded', tone: 'warn', to: '/erp/purchase', icon: <IconCard size={16} /> },
    { label: 'Money in', value: inr(k.receipts), hint: 'Receipt vouchers', tone: 'good', to: '/erp/receipt-voucher', icon: <IconCheck size={16} /> },
    { label: 'Money out', value: inr(k.payments), hint: 'Payment vouchers', tone: 'idle', to: '/erp/payment-voucher', icon: <IconSheet size={16} /> },
  ]
  return (
    <>
      <div className="hrd-kpis ed-kpis" role="group" aria-label="ERP summary">
        {tiles.map((t) => (
          <Link key={t.label} to={t.to} className={`hrd-kpi tone-${t.tone}`}>
            <span className="hrd-kpi-top">
              <span className="hrd-kpi-label">{t.label}</span>
              <span className="hrd-kpi-icon" aria-hidden>{t.icon}</span>
            </span>
            <span className="hrd-kpi-value">{t.value}</span>
            <span className="hrd-kpi-hint">{t.hint}</span>
          </Link>
        ))}
      </div>

      {data.groups.map((g) => (
        <Panel key={g.title} title={g.title} note={`This month and in all`}>
          <div className="table-wrap">
            <table className="itl">
              <thead>
                <tr><th>Screen</th><th className="crm-num">This month</th><th className="crm-num">Value this month</th><th className="crm-num">In all</th><th /></tr>
              </thead>
              <tbody>
                {g.rows.map((r) => (
                  <tr key={r.label}>
                    <td><b>{r.label}</b>{typeof r.open === 'number' && r.open > 0 && <small className="hrd-panel-note"> · {r.open} open</small>}</td>
                    <td className="crm-num">{r.count_month}</td>
                    <td className="crm-num">{full(r.value_month)}</td>
                    <td className="crm-num">{r.count_all}</td>
                    <td className="crm-num"><Link className="hrd-panel-link" to={r.to}>Open <IconChevronRight size={13} /></Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      ))}
    </>
  )
}

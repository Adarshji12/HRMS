/* ERP dashboard: one row for each screen in the ERP menu, from the same tables those screens list.
 *
 * Four tiles for the month's money, then tabs (All, Selling, Buying, Account) over one table per
 * group: how many this month, their value, and how many in all. Every row links to its screen. */

import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import '../../styles/erpdash2.css'
import { useQuery } from '../../lib/useQuery'
import { ErrorNote, Loading } from '../../components/ui'
import {
  IconBriefcase, IconCard, IconChart, IconCheck, IconChevronRight, IconFolder, IconPlus, IconReturn, IconSearch, IconSheet,
} from '../../components/Icons'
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

const ROW_ICON: Record<string, ReactNode> = {
  Sale: <IconSheet size={15} />, 'Sale Order': <IconSheet size={15} />, 'Sale Return': <IconReturn size={15} />, Quotation: <IconSheet size={15} />,
  'Stock Issue': <IconFolder size={15} />, 'Purchase Order': <IconSheet size={15} />, Purchase: <IconCard size={15} />,
  'Purchase Return': <IconReturn size={15} />, 'Stock Receive': <IconFolder size={15} />, Receipt: <IconCheck size={15} />, Payment: <IconCard size={15} />,
}
const GROUP_ICON: Record<string, ReactNode> = { Selling: <IconChart size={20} />, Buying: <IconBriefcase size={20} />, Account: <IconCard size={20} /> }

export default function ErpDashboard() {
  const q = useQuery<Overview>('erp-overview', () => erp.overview())
  const dateLine = new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
  const monthName = new Date().toLocaleDateString(undefined, { month: 'long' })
  return (
    <div className="ed2">
      <header className="ed2-hero">
        <div>
          <span className="ed2-eyebrow"><i aria-hidden /> ERP · {dateLine}</span>
          <h1>ERP Dashboard</h1>
        </div>
        <div className="ed2-hero-actions">
          <Link className="ed2-btn ed2-btn-primary" to="/erp/invoices"><IconPlus size={15} /> Sale</Link>
          <Link className="ed2-btn" to="/erp/purchase-orders"><IconPlus size={15} /> Purchase order</Link>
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
  const [tab, setTab] = useState<string>('all')
  const [filter, setFilter] = useState('')
  const k = data.kpis
  const tiles = [
    { label: `Sales in ${month}`, value: inr(k.sales), hint: 'Posted sale invoices', tone: 'brand', to: '/erp/invoices', icon: <IconChart size={16} /> },
    { label: `Purchases in ${month}`, value: inr(k.purchases), hint: 'Supplier bills recorded', tone: 'warn', to: '/erp/purchase', icon: <IconCard size={16} /> },
    { label: 'Money in', value: inr(k.receipts), hint: 'Receipt vouchers', tone: 'good', to: '/erp/receipt-voucher', icon: <IconCheck size={16} /> },
    { label: 'Money out', value: inr(k.payments), hint: 'Payment vouchers', tone: 'bad', to: '/erp/payment-voucher', icon: <IconSheet size={16} /> },
  ]
  const needle = filter.trim().toLowerCase()
  const groups = data.groups
    .filter((g) => tab === 'all' || g.title === tab)
    .map((g) => ({ ...g, rows: g.rows.filter((r) => !needle || r.label.toLowerCase().includes(needle)) }))
    .filter((g) => g.rows.length > 0)

  return (
    <>
      <div className="ed2-tiles" role="group" aria-label="ERP summary">
        {tiles.map((t) => (
          <Link key={t.label} to={t.to} className={`ed2-tile is-${t.tone}`}>
            <span className="ed2-tile-top">
              <span className="ed2-tile-label">{t.label}</span>
              <span className="ed2-tile-icon" aria-hidden>{t.icon}</span>
            </span>
            <span className="ed2-tile-value">{t.value}</span>
            <span className="ed2-tile-hint"><i aria-hidden /> {t.hint}</span>
          </Link>
        ))}
      </div>

      <div className="ed2-bar">
        <div className="ed2-tabs" role="tablist" aria-label="Modules">
          {[['all', 'All Modules'], ...data.groups.map((g) => [g.title, g.title])].map(([key, label]) => (
            <button key={key} type="button" role="tab" aria-selected={tab === key} className={tab === key ? 'is-on' : ''} onClick={() => setTab(key)}>{label}</button>
          ))}
        </div>
        <label className="ed2-search">
          <IconSearch size={15} />
          <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter screens (e.g. Sale, Receipt)" aria-label="Filter screens" />
        </label>
      </div>

      {groups.length === 0 && <p className="ed2-none">No screen matches “{filter}”.</p>}
      {groups.map((g) => (
        <section key={g.title} className="ed2-panel">
          <header className="ed2-panel-head">
            <span className="ed2-group-icon" aria-hidden>{GROUP_ICON[g.title]}</span>
            <div>
              <h2>{g.title} <span className="ed2-badge">{g.rows.reduce((n, r) => n + r.count_all, 0)} total records</span></h2>
              <p>This month and in all</p>
            </div>
          </header>
          <div className="ed2-table-wrap">
            <table className="ed2-table">
              <thead>
                <tr><th>Screen</th><th>This month</th><th>Value this month</th><th>In all</th><th /></tr>
              </thead>
              <tbody>
                {g.rows.map((r) => (
                  <tr key={r.label}>
                    <td>
                      <span className="ed2-name"><span className="ed2-row-icon" aria-hidden>{ROW_ICON[r.label]}</span><b>{r.label}</b>
                        {typeof r.open === 'number' && r.open > 0 && <small>{r.open} open</small>}</span>
                    </td>
                    <td className="ed2-num ed2-muted">{r.count_month}</td>
                    <td className="ed2-num">{full(r.value_month)}</td>
                    <td className="ed2-num"><span className="ed2-count">{r.count_all}</span></td>
                    <td className="ed2-open"><Link to={r.to}>Open <IconChevronRight size={13} /></Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
    </>
  )
}

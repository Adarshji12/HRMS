/* ERP dashboard: cards for the month, built only from the overview the server already sends
 * (the month's money and one row per ERP screen). Net sales and net purchase take their
 * returns off; the screens list sits under tabs; quick links open the forms. */

import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import '../../styles/erpdash2.css'
import '../../styles/erpdash3.css'
import { useQuery } from '../../lib/useQuery'
import { ErrorNote, Loading } from '../../components/ui'
import {
  IconBriefcase, IconCard, IconChart, IconCheck, IconChevronRight, IconFolder, IconPlus, IconReturn, IconSheet,
} from '../../components/Icons'
import { erp, erpError, type Overview } from './api'

const full = (value: string | number) => `₹${(Number(value) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

const ROW_ICON: Record<string, ReactNode> = {
  Sale: <IconSheet size={14} />, 'Sale Order': <IconSheet size={14} />, 'Sale Return': <IconReturn size={14} />, Quotation: <IconSheet size={14} />,
  'Stock Issue': <IconFolder size={14} />, 'Purchase Order': <IconSheet size={14} />, Purchase: <IconCard size={14} />,
  'Purchase Return': <IconReturn size={14} />, 'Stock Receive': <IconFolder size={14} />, Receipt: <IconCheck size={14} />, Payment: <IconCard size={14} />,
}

type Row = Overview['groups'][number]['rows'][number]

export default function ErpDashboard() {
  const q = useQuery<Overview>('erp-overview', () => erp.overview())
  const dateLine = new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
  const monthName = new Date().toLocaleDateString(undefined, { month: 'long' })
  return (
    <div className="ed2 edx">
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

/** A dashboard card: icon, title with its meaning on hover, and a link to the screen behind it. */
function Card({ icon, title, to, className = '', tone = 'brand', children }: {
  icon: ReactNode; title: string; info: string; to?: string; className?: string; tone?: string; children: ReactNode
}) {
  return (
    <section className={`edx-card tone-${tone} ${className}`}>
      <header className="edx-card-head">
        <span className="edx-chip" aria-hidden>{icon}</span>
        <h2>{title}</h2>
        {to && <Link className="edx-go" to={to} aria-label={`Open ${title}`}><IconChevronRight size={16} /></Link>}
      </header>
      {children}
    </section>
  )
}

/** One bar split in two: what was kept and what came off. */
function Ratio({ keep, off, keepLabel, offLabel }: { keep: number; off: number; keepLabel: string; offLabel: string }) {
  const total = Math.max(keep + off, 1)
  return (
    <div className="edx-ratio">
      <div className="edx-ratio-bar">
        {keep > 0 && <span className="is-keep" style={{ width: `${(keep / total) * 100}%` }} />}
        {off > 0 && <span className="is-off" style={{ width: `${(off / total) * 100}%` }} />}
      </div>
      <div className="edx-ratio-legend">
        <span><i className="is-keep" />{keepLabel} {Math.round((keep / total) * 100)}%</span>
        <span><i className="is-off" />{offLabel} {Math.round((off / total) * 100)}%</span>
      </div>
    </div>
  )
}

/** Two values side by side as bars against the larger one. */
function Compare({ rows }: { rows: Array<{ label: string; value: number; text: string; color: string }> }) {
  const max = Math.max(1, ...rows.map((r) => r.value))
  return (
    <div className="edx-compare">
      {rows.map((r) => (
        <div key={r.label}>
          <div className="edx-compare-top"><span>{r.label}</span><b>{r.text}</b></div>
          <span className="edx-compare-track"><span style={{ width: `${(r.value / max) * 100}%`, background: r.color }} /></span>
        </div>
      ))}
    </div>
  )
}

function Empty({ children }: { children: ReactNode }) {
  return <div className="edx-empty">{children}</div>
}

function Body({ data, month }: { data: Overview; month: string }) {
  const [tab, setTab] = useState<string>(data.groups[0]?.title ?? '')
  const k = data.kpis
  const all = data.groups.flatMap((g) => g.rows)
  const row = (label: string): Row => all.find((r) => r.label === label) ?? { label, to: '/erp', count_month: 0, value_month: '0', count_all: 0 }
  const n = (v: string | number) => Number(v) || 0

  const sale = row('Sale'); const saleRet = row('Sale Return')
  const pur = row('Purchase'); const purRet = row('Purchase Return')
  const so = row('Sale Order'); const po = row('Purchase Order')
  const quote = row('Quotation'); const issue = row('Stock Issue'); const recv = row('Stock Receive')
  const rec = row('Receipt'); const pay = row('Payment')

  const netSales = n(k.sales) - n(saleRet.value_month)
  const netPur = n(k.purchases) - n(purRet.value_month)
  const netCash = n(k.receipts) - n(k.payments)
  const pct = (a: number, total: number) => (total ? Math.round((a / total) * 100) : 0)
  const cashIn = pct(n(k.receipts), n(k.receipts) + n(k.payments)) * 3.6
  const cashDonut = `conic-gradient(var(--status-good) 0deg ${cashIn}deg, var(--status-bad, #d92d20) ${cashIn}deg 360deg)`
  const shown = data.groups.find((g) => g.title === tab) ?? data.groups[0]
  const listMax = Math.max(1, ...(shown?.rows ?? []).map((r) => n(r.value_month)))

  return (
    <div className="edx-grid">
      <Card className="edx-a" tone="good" icon={<IconChart size={16} />} title="Net Sales" info={`Sale invoices in ${month}, less sale returns`} to={sale.to}>
        <p className="edx-big">{full(netSales)} <small>from {full(k.sales)}</small></p>
        <p className="edx-sub">{sale.count_month} invoice{sale.count_month === 1 ? '' : 's'} this month</p>
        {n(k.sales) || n(saleRet.value_month) ? (
          <dl className="edx-dl">
            <dt>Sales</dt><dd>{full(k.sales)}</dd>
            <dt>Sale returns</dt><dd>− {full(saleRet.value_month)}</dd>
          </dl>
        ) : <Empty>No net sales in this period</Empty>}
        {(n(k.sales) > 0) && <Ratio keep={Math.max(netSales, 0)} off={n(saleRet.value_month)} keepLabel="Net" offLabel="Returned" />}
      </Card>

      <Card className="edx-b" tone="brand" icon={<IconSheet size={16} />} title="Orders" info={`Sales and purchase orders raised in ${month}`} to={so.to}>
        <dl className="edx-dl edx-dl-lg">
          <dt>Sale orders <small>{so.count_month}</small></dt><dd>{full(so.value_month)}</dd>
          <dt>Purchase orders <small>{po.count_month}</small></dt><dd>{full(po.value_month)}</dd>
        </dl>
        <Compare rows={[
          { label: 'Sale', value: n(so.value_month), text: '', color: 'var(--brand)' },
          { label: 'Purchase', value: n(po.value_month), text: '', color: 'var(--edx-cyan)' },
        ]} />
        <div className="edx-pills">
          <span>{so.open ?? 0} sale order{(so.open ?? 0) === 1 ? '' : 's'} open</span>
          <span>{po.open ?? 0} purchase order{(po.open ?? 0) === 1 ? '' : 's'} open</span>
        </div>
      </Card>

      <Card className="edx-c" tone="cyan" icon={<IconFolder size={16} />} title="Stock Movement" info={`Stock issued and received in ${month}, at cost`} to={issue.to}>
        <div className="edx-split edx-split-tone">
          <div><span>Issued</span><b>{issue.count_month}</b><small>{full(issue.value_month)}</small></div>
          <div><span>Received</span><b>{recv.count_month}</b><small>{full(recv.value_month)}</small></div>
        </div>
        <Compare rows={[
          { label: 'Issued', value: n(issue.value_month), text: '', color: 'var(--status-warn)' },
          { label: 'Received', value: n(recv.value_month), text: '', color: 'var(--status-good)' },
        ]} />
        <div className="edx-pills"><span>{issue.count_all + recv.count_all} movements in all</span></div>
      </Card>

      <Card className="edx-d" tone="brand" icon={<IconPlus size={16} />} title="Quick Actions" info="Open a new document">
        <nav className="edx-actions">
          {([
            ['Sale bill', '/erp/invoices', <IconChart size={15} />],
            ['Sale order', '/erp/sales-orders', <IconSheet size={15} />],
            ['Purchase order', '/erp/purchase-orders', <IconSheet size={15} />],
            ['Purchase bill', '/erp/purchase', <IconCard size={15} />],
            ['Receipt', '/erp/receipt-voucher', <IconCheck size={15} />],
            ['Payment', '/erp/payment-voucher', <IconCard size={15} />],
          ] as const).map(([label, to, icon]) => (
            <Link key={label} to={to}><span aria-hidden>{icon}</span>{label}<IconChevronRight size={14} /></Link>
          ))}
        </nav>
      </Card>

      <Card className="edx-e" tone="warn" icon={<IconBriefcase size={16} />} title="Net Purchase" info={`Supplier bills in ${month}, less purchase returns`} to={pur.to}>
        <p className="edx-big">{full(netPur)} <small>from {full(k.purchases)}</small></p>
        <p className="edx-sub">{pur.count_month} bill{pur.count_month === 1 ? '' : 's'} this month</p>
        {n(k.purchases) || n(purRet.value_month) ? (
          <dl className="edx-dl">
            <dt>Purchases</dt><dd>{full(k.purchases)}</dd>
            <dt>Purchase returns</dt><dd>− {full(purRet.value_month)}</dd>
          </dl>
        ) : <Empty>No net purchase in this period</Empty>}
        {(n(k.purchases) > 0) && <Ratio keep={Math.max(netPur, 0)} off={n(purRet.value_month)} keepLabel="Net" offLabel="Returned" />}
      </Card>

      <Card className="edx-f" tone="violet" icon={<IconCard size={16} />} title="Net Payment Collection" info={`Receipt and payment vouchers in ${month}`} to={rec.to}>
        <div className="edx-cash">
          <dl className="edx-dl edx-dl-lg">
            <dt>Received</dt><dd>{full(k.receipts)}</dd>
            <dt>Paid out</dt><dd>{full(k.payments)}</dd>
            <dt className="edx-total">Net</dt><dd className={`edx-total${netCash < 0 ? ' is-neg' : ''}`}>{full(netCash)}</dd>
          </dl>
          {n(k.receipts) || n(k.payments) ? (
            <div className="edx-cashviz">
              <div className="edx-donut" style={{ background: cashDonut }} role="img" aria-label="Received against paid out">
                <div className="edx-donut-hole"><strong className={netCash < 0 ? 'is-neg' : 'is-pos'}>{pct(n(k.receipts), n(k.receipts) + n(k.payments))}%</strong><span>received</span></div>
              </div>
              <ul className="edx-cash-legend">
                <li><i style={{ background: 'var(--status-good)' }} /><span>Receipts</span><b>{rec.count_month}</b></li>
                <li><i style={{ background: 'var(--status-bad, #d92d20)' }} /><span>Payments</span><b>{pay.count_month}</b></li>
              </ul>
            </div>
          ) : <Empty>No money moved in this period</Empty>}
        </div>
      </Card>

      <Card className="edx-g" tone="cyan" icon={<IconSheet size={16} />} title="Quotations" info={`Quotations made in ${month}`} to={quote.to}>
        <p className="edx-big">{full(quote.value_month)}</p>
        <p className="edx-sub">{quote.count_month} this month · {quote.count_all} in all</p>
        {!quote.count_all && <Empty>No quotations yet</Empty>}
      </Card>

      <section className="edx-card edx-h">
        <header className="edx-tabs" role="tablist" aria-label="Screens">
          {data.groups.map((g) => (
            <button key={g.title} type="button" role="tab" aria-selected={g.title === shown?.title} className={g.title === shown?.title ? 'is-on' : ''} onClick={() => setTab(g.title)}>{g.title}</button>
          ))}
          <span className="edx-tabs-note">This month · in all</span>
        </header>
        <ul className="edx-list">
          {shown?.rows.map((r) => (
            <li key={r.label}>
              <Link to={r.to}>
                <span className="edx-list-icon" aria-hidden>{ROW_ICON[r.label]}</span>
                <span className="edx-list-name">{r.label}{typeof r.open === 'number' && r.open > 0 && <small>{r.open} open</small>}</span>
                <span className="edx-list-num">{r.count_month}</span>
                <span className="edx-list-val">{full(r.value_month)}<span className="edx-list-bar"><span style={{ width: `${(n(r.value_month) / listMax) * 100}%` }} /></span></span>
                <span className="edx-list-all">{r.count_all}</span>
                <IconChevronRight size={14} />
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}

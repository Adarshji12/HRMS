/* Dispatch Management → Dashboard: how much stock there is, how much went out, and when. */
import { Link } from 'react-router-dom'
import '../../styles/assets.css'
import { useQuery } from '../../lib/useQuery'
import { ErrorNote, Loading } from '../../components/ui'
import { IconChart, IconClock, IconDownload, IconGrid, IconTruck } from '../../components/Icons'
import { erp, type SpareDispatch } from '../erp/api'

const STATUS: Array<{ key: string; label: string; color: string }> = [
  { key: 'in_transit', label: 'In transit', color: 'var(--status-warn)' },
  { key: 'delivered', label: 'Delivered', color: 'var(--status-good)' },
  { key: 'returned', label: 'Returned', color: 'var(--brand)' },
  { key: 'none', label: 'Not set', color: 'var(--text-muted)' },
]

const qtyOf = (r: SpareDispatch) => Number(r.qty ?? 0) || 0
const sum = (rows: SpareDispatch[], f: (r: SpareDispatch) => number) => rows.reduce((t, r) => t + f(r), 0)
const num = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 2 })
const rupees = (n: number) => n.toLocaleString('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 })
const day = (iso: string | null) =>
  iso ? new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'

/** The last six months, oldest first, as YYYY-MM keys with a short label. */
function lastMonths(): Array<{ key: string; label: string }> {
  const now = new Date()
  return Array.from({ length: 6 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - 5 + i, 1)
    return {
      key: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`,
      label: d.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' }),
    }
  })
}

export default function DispatchDashboard() {
  const stock = useQuery('spare-dispatch-list:stock', () => erp.spareDispatches('stock'))
  const sent = useQuery('spare-dispatch-list:dispatch', () => erp.spareDispatches('dispatch'))

  const error = stock.error || sent.error
  if (error) return <ErrorNote>{error}</ErrorNote>
  if (!stock.data || !sent.data) return <Loading />
  const s = stock.data
  const d = sent.data

  const availOf = (r: SpareDispatch) => Number(r.available_qty ?? r.qty ?? 0) || 0
  const availQty = sum(s, availOf)
  const stockValue = sum(s, (r) => (Number(r.available_qty ?? r.qty ?? 0) || 0) * (Number(r.rate ?? 0) || 0))
  const sentQty = sum(d, qtyOf)
  const byStatus = (k: string) => d.filter((r) => (r.delivery_status ?? 'none') === k)
  const inTransit = byStatus('in_transit').length

  // Month by month: stock in by entry date, dispatched by dispatch date (entry date when that is blank).
  const months = lastMonths().map((m) => ({
    ...m,
    in: sum(s.filter((r) => r.entry_date?.startsWith(m.key)), qtyOf),
    out: sum(d.filter((r) => (r.dispatch_date ?? r.entry_date)?.startsWith(m.key)), qtyOf),
  }))
  const maxMonth = Math.max(1, ...months.flatMap((m) => [m.in, m.out]))

  // Spares holding the most quantity in stock.
  const bySpare = new Map<string, number>()
  for (const r of s) {
    const name = r.spare_name?.trim() || 'Unnamed'
    bySpare.set(name, (bySpare.get(name) ?? 0) + availOf(r))
  }
  const topSpares = [...bySpare.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6)
  const maxSpare = Math.max(1, ...topSpares.map(([, q]) => q))

  const latest = (rows: SpareDispatch[], date: (r: SpareDispatch) => string | null) =>
    [...rows].sort((a, b) => (date(b) ?? '').localeCompare(date(a) ?? '')).slice(0, 6)
  const recentIn = latest(s, (r) => r.entry_date)
  const recentOut = latest(d, (r) => r.dispatch_date ?? r.entry_date)

  const statusRows = STATUS.map((st) => ({ ...st, n: byStatus(st.key).length }))
  let acc = 0
  const donut = d.length
    ? `conic-gradient(${statusRows.filter((r) => r.n).map((r) => {
        const a = (acc / d.length) * 360
        acc += r.n
        return `${r.color} ${a}deg ${(acc / d.length) * 360}deg`
      }).join(', ')})`
    : 'var(--gridline)'
  const delivered = byStatus('delivered').length
  const ticks = [1, 0.75, 0.5, 0.25, 0]

  const kpis = [
    { to: '/masters/dispatch-stock', label: 'Stock entries', value: num(s.length), meta: `${bySpare.size} different spares`, icon: <IconGrid size={18} />, tone: 'brand' },
    { to: '/masters/dispatch-stock', label: 'Stock quantity', value: num(availQty), meta: 'in stock now', icon: <IconDownload size={18} />, tone: 'cyan' },
    { to: null, label: 'Stock value', value: rupees(stockValue), meta: 'available × rate', icon: <IconChart size={18} />, tone: 'violet' },
    { to: '/dispatch/detail', label: 'Dispatched quantity', value: num(sentQty), meta: `${d.length} ${d.length === 1 ? 'dispatch' : 'dispatches'}`, icon: <IconTruck size={18} />, tone: 'good' },
    { to: '/dispatch/detail', label: 'In transit', value: num(inTransit), meta: 'not delivered yet', icon: <IconClock size={18} />, tone: 'warn' },
  ]

  const pill = (r: SpareDispatch) => {
    const st = STATUS.find((x) => x.key === (r.delivery_status ?? 'none'))!
    return <span className="dd-pill" style={{ '--pill': st.color } as never}><i />{st.label}</span>
  }

  return (
    <div className="dd">
      <div className="dd-kpis">
        {kpis.map((k) => {
          const body = (
            <div className={`dd-kpi is-${k.tone}`}>
              <span className="dd-kpi-icon">{k.icon}</span>
              <div className="dd-kpi-text">
                <span className="dd-kpi-label">{k.label}</span>
                <strong className="dd-kpi-value">{k.value}</strong>
                <span className="dd-kpi-meta">{k.meta}</span>
              </div>
            </div>
          )
          return k.to ? <Link key={k.label} to={k.to} className="dd-kpi-link">{body}</Link> : <div key={k.label}>{body}</div>
        })}
      </div>

      <div className="dd-row">
        <section className="card dd-card">
          <div className="dd-card-head">
            <h2 className="card-title">Stock in vs dispatched</h2>
            <div className="dd-legend">
              <span><i style={{ background: 'var(--brand)' }} />Stock in</span>
              <span><i style={{ background: 'var(--status-good)' }} />Dispatched</span>
              <span className="dd-chip">Last 6 months</span>
            </div>
          </div>
          <div className="dd-chart">
            <div className="dd-axis">
              {ticks.map((t) => <span key={t}>{num(Math.round(maxMonth * t))}</span>)}
            </div>
            <div className="dd-plot">
              {ticks.map((t) => <span key={t} className="dd-grid" style={{ bottom: `calc(22px + (100% - 40px) * ${t})` }} />)}
              {months.map((m) => (
                <div key={m.key} className="dd-col">
                  <div className="dd-bars">
                    <span className="dd-bar is-in" style={{ height: `${(m.in / maxMonth) * 100}%` }}>
                      {m.in > 0 && <em>{num(m.in)}</em>}
                    </span>
                    <span className="dd-bar is-out" style={{ height: `${(m.out / maxMonth) * 100}%` }}>
                      {m.out > 0 && <em>{num(m.out)}</em>}
                    </span>
                  </div>
                  <span className="dd-tip">{m.label}<br />In <b>{num(m.in)}</b> · Out <b>{num(m.out)}</b></span>
                  <span className="dd-col-label">{m.label}</span>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="card dd-card">
          <div className="dd-card-head"><h2 className="card-title">Dispatch status</h2></div>
          <div className="dd-status">
            <div className="dd-donut" style={{ background: donut }} role="img" aria-label="Dispatches by delivery status">
              <div className="dd-donut-hole">
                <strong>{num(d.length)}</strong>
                <span>dispatches</span>
              </div>
            </div>
            <ul className="dd-status-list">
              {statusRows.map((r) => (
                <li key={r.key}>
                  <i style={{ background: r.color }} />
                  <span>{r.label}</span>
                  <b>{r.n}</b>
                  <em>{d.length ? Math.round((r.n / d.length) * 100) : 0}%</em>
                </li>
              ))}
              <li className="dd-status-rate">
                <span>Delivery rate</span>
                <b>{d.length ? Math.round((delivered / d.length) * 100) : 0}%</b>
              </li>
            </ul>
          </div>
        </section>

        <section className="card dd-card">
          <div className="dd-card-head"><h2 className="card-title">Most quantity in stock</h2></div>
          {topSpares.length === 0 ? (
            <p className="as-muted" style={{ fontSize: 13 }}>No stock yet.</p>
          ) : (
            <ol className="dd-rank">
              {topSpares.map(([name, q], i) => (
                <li key={name}>
                  <span className="dd-rank-no">{i + 1}</span>
                  <div className="dd-rank-body">
                    <div className="dd-rank-top"><span>{name}</span><b>{num(q)}</b></div>
                    <span className="dd-rank-track"><span style={{ width: `${(q / maxSpare) * 100}%` }} /></span>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>

      <div className="grid grid-2" style={{ marginBottom: 14 }}>
        <section className="card dd-card">
          <div className="dd-card-head">
            <h2 className="card-title">Recently received</h2>
            <Link className="btn btn-sm" to="/masters/dispatch-stock">All stock</Link>
          </div>
          {recentIn.length === 0 ? (
            <p className="as-muted" style={{ fontSize: 13 }}>No stock yet.</p>
          ) : (
            <div className="table-wrap"><table className="dd-table">
              <thead><tr><th>Date</th><th>Spare</th><th>Serial</th><th style={{ textAlign: 'right' }}>Qty</th></tr></thead>
              <tbody>
                {recentIn.map((r) => (
                  <tr key={r.id}>
                    <td className="as-when">{day(r.entry_date)}</td>
                    <td><div className="as-name">{r.spare_name || '—'}</div>{r.part_number && <div className="as-when">{r.part_number}</div>}</td>
                    <td className="as-when">{r.serial_number || '—'}</td>
                    <td style={{ textAlign: 'right' }}><span className="dd-qty">{r.qty === null ? '—' : num(qtyOf(r))}</span></td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}
        </section>

        <section className="card dd-card">
          <div className="dd-card-head">
            <h2 className="card-title">Recently dispatched</h2>
            <Link className="btn btn-sm" to="/dispatch/detail">All dispatches</Link>
          </div>
          {recentOut.length === 0 ? (
            <p className="as-muted" style={{ fontSize: 13 }}>No dispatches recorded yet.</p>
          ) : (
            <div className="table-wrap"><table className="dd-table">
              <thead><tr><th>Dispatched</th><th>Spare</th><th>Company</th><th>Status</th><th style={{ textAlign: 'right' }}>Qty</th></tr></thead>
              <tbody>
                {recentOut.map((r) => (
                  <tr key={r.id}>
                    <td className="as-when">{day(r.dispatch_date ?? r.entry_date)}</td>
                    <td><div className="as-name">{r.spare_name || '—'}</div>{r.serial_number && <div className="as-when">{r.serial_number}</div>}</td>
                    <td className="as-when">{r.company_name || '—'}</td>
                    <td>{pill(r)}</td>
                    <td style={{ textAlign: 'right' }}><span className="dd-qty">{r.qty === null ? '—' : num(qtyOf(r))}</span></td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}
        </section>
      </div>
    </div>
  )
}

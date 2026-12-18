/* Dispatch Management → Dashboard: how much stock there is, how much went out, and when. */
import { Link } from 'react-router-dom'
import '../../styles/assets.css'
import { useQuery } from '../../lib/useQuery'
import { EmptyState, ErrorNote, Loading, StatTile } from '../../components/ui'
import { IconTruck } from '../../components/Icons'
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

  if (s.length === 0 && d.length === 0) {
    return (
      <div>
        <section className="card">
          <EmptyState icon={<IconTruck size={22} />} title="Nothing to show yet"
            body="Add spares under Master → Stock and record dispatches under Dispatch Detail." />
        </section>
      </div>
    )
  }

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

  return (
    <div>
      <div className="grid grid-tiles" style={{ marginBottom: 14 }}>
        <Link to="/masters/dispatch-stock" className="as-tile-link">
          <StatTile label="Stock entries" value={num(s.length)} meta={`${bySpare.size} different spares`} />
        </Link>
        <Link to="/masters/dispatch-stock" className="as-tile-link">
          <StatTile label="Stock quantity" value={num(availQty)} meta="in stock now" accent="var(--brand)" />
        </Link>
        <StatTile label="Stock value" value={rupees(stockValue)} meta="available × rate" />
        <Link to="/dispatch/detail" className="as-tile-link">
          <StatTile label="Dispatched quantity" value={num(sentQty)} meta={`${d.length} ${d.length === 1 ? 'dispatch' : 'dispatches'}`} accent="var(--status-good)" />
        </Link>
        <Link to="/dispatch/detail" className="as-tile-link">
          <StatTile label="In transit" value={num(inTransit)} meta="not delivered yet" accent={inTransit ? 'var(--status-warn)' : undefined} />
        </Link>
      </div>

      <div className="grid grid-2" style={{ marginBottom: 14 }}>
        <section className="card">
          <div className="card-head"><h2 className="card-title">Stock in vs dispatched — last 6 months</h2></div>
          <div className="as-legend" style={{ marginBottom: 12 }}>
            <span><i style={{ background: 'var(--brand)' }} />Stock in</span>
            <span><i style={{ background: 'var(--status-good)' }} />Dispatched</span>
          </div>
          <div className="as-bars">
            {months.map((m) => (
              <div key={m.key} className="as-bar-row">
                <span className="as-bar-label">{m.label}</span>
                <span className="as-bar-value">In {num(m.in)} · Out {num(m.out)}</span>
                <span className="as-bar-track" style={{ height: 6 }}>
                  <span className="as-bar-fill" style={{ width: `${(m.in / maxMonth) * 100}%`, display: m.in ? 'block' : 'none' }} />
                </span>
                <span className="as-bar-track" style={{ height: 6 }}>
                  <span className="as-bar-fill" style={{ width: `${(m.out / maxMonth) * 100}%`, display: m.out ? 'block' : 'none', background: 'var(--status-good)' }} />
                </span>
              </div>
            ))}
          </div>
        </section>

        <section className="card">
          <div className="card-head"><h2 className="card-title">Dispatch status</h2></div>
          {d.length === 0 ? (
            <p className="as-muted" style={{ fontSize: 13 }}>No dispatches recorded yet.</p>
          ) : (
            <>
              <div className="as-split" role="img" aria-label="Dispatches by delivery status">
                {STATUS.map((st) => {
                  const n = byStatus(st.key).length
                  return n ? <span key={st.key} style={{ width: `${(n / d.length) * 100}%`, background: st.color }} title={`${st.label}: ${n}`} /> : null
                })}
              </div>
              <div className="as-legend">
                {STATUS.map((st) => (
                  <span key={st.key}><i style={{ background: st.color }} />{st.label} {byStatus(st.key).length}</span>
                ))}
              </div>
            </>
          )}

          <h3 className="as-subhead" style={{ marginTop: 22 }}>Most quantity in stock</h3>
          {topSpares.length === 0 ? (
            <p className="as-muted" style={{ fontSize: 13 }}>No stock yet.</p>
          ) : (
            <div className="as-bars">
              {topSpares.map(([name, q]) => (
                <div key={name} className="as-bar-row">
                  <span className="as-bar-label">{name}</span>
                  <span className="as-bar-value">{num(q)}</span>
                  <span className="as-bar-track"><span className="as-bar-fill" style={{ width: `${(q / maxSpare) * 100}%`, display: 'block' }} /></span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      <div className="grid grid-2" style={{ marginBottom: 14 }}>
        <section className="card">
          <div className="card-head">
            <h2 className="card-title">Recently received</h2>
            <div className="card-tools"><Link className="btn btn-sm" to="/masters/dispatch-stock">All stock</Link></div>
          </div>
          {recentIn.length === 0 ? (
            <p className="as-muted" style={{ fontSize: 13 }}>No stock yet.</p>
          ) : (
            <div className="table-wrap"><table>
              <thead><tr><th>Date</th><th>Spare</th><th>Serial</th><th style={{ textAlign: 'right' }}>Qty</th></tr></thead>
              <tbody>
                {recentIn.map((r) => (
                  <tr key={r.id}>
                    <td className="as-when">{day(r.entry_date)}</td>
                    <td><div className="as-name">{r.spare_name || '—'}</div>{r.part_number && <div className="as-when">{r.part_number}</div>}</td>
                    <td className="as-when">{r.serial_number || '—'}</td>
                    <td style={{ textAlign: 'right' }}>{r.qty === null ? '—' : num(qtyOf(r))}</td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}
        </section>

        <section className="card">
          <div className="card-head">
            <h2 className="card-title">Recently dispatched</h2>
            <div className="card-tools"><Link className="btn btn-sm" to="/dispatch/detail">All dispatches</Link></div>
          </div>
          {recentOut.length === 0 ? (
            <p className="as-muted" style={{ fontSize: 13 }}>No dispatches recorded yet.</p>
          ) : (
            <div className="table-wrap"><table>
              <thead><tr><th>Dispatched</th><th>Spare</th><th>Company</th><th>Status</th><th style={{ textAlign: 'right' }}>Qty</th></tr></thead>
              <tbody>
                {recentOut.map((r) => {
                  const st = STATUS.find((x) => x.key === (r.delivery_status ?? 'none'))!
                  return (
                    <tr key={r.id}>
                      <td className="as-when">{day(r.dispatch_date ?? r.entry_date)}</td>
                      <td><div className="as-name">{r.spare_name || '—'}</div>{r.serial_number && <div className="as-when">{r.serial_number}</div>}</td>
                      <td className="as-when">{r.company_name || '—'}</td>
                      <td><span className="as-legend" style={{ margin: 0 }}><span><i style={{ background: st.color }} />{st.label}</span></span></td>
                      <td style={{ textAlign: 'right' }}>{r.qty === null ? '—' : num(qtyOf(r))}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table></div>
          )}
        </section>
      </div>
    </div>
  )
}

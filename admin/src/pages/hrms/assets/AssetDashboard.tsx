import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import '../../../styles/assets.css'
import { api } from '../../../lib/api'
import { useQuery } from '../../../lib/useQuery'
import { canAdminister, useAuth } from '../../../lib/auth'
import { EmptyState, ErrorNote, Loading } from '../../../components/ui'
import { IconAlert, IconCalendar, IconCard, IconChart, IconCheck, IconClock, IconCog, IconShield, IconUsers } from '../../../components/Icons'
import { RowMenu } from '../../../components/RowMenu'
import {
  ASSET_STATUS_LABEL,
  RenewForm,
  RenewalPill,
  categoryLabel,
  day,
  dueText,
  errorText,
  rupees,
  type Asset,
  type AssetRenewal,
} from './assetLib'
import { permits } from './Assets'

/** Mirrors `AssetDashboardOut`. */
interface Dashboard {
  total: number
  active: number
  total_value_paise: number
  by_status: Record<string, number>
  by_category: Array<{ key: string; count: number; value_paise: number }>
  assigned: number
  holders: number
  renewals_tracked: number
  renewals_overdue: number
  renewals_due: number
  renewals_upcoming: number
  renewal_cost_due_paise: number
  renewal_cost_90d_paise: number
  warranty_expiring: number
  warranty_expired: number
  attention: Asset[]
  top_holders: Array<{ user_id: string; name: string; email: string | null; count: number; value_paise: number }>
  recent_renewals: AssetRenewal[]
}

const STATUS_COLOR: Record<string, string> = {
  assigned: 'var(--brand)',
  available: 'var(--status-good)',
  under_repair: 'var(--status-warn)',
  retired: 'var(--text-muted)',
}

export default function AssetDashboard() {
  const { user } = useAuth()
  const allowed = canAdminister(user) && permits(user, 'can_manage_assets')
  const dash = useQuery<Dashboard>('assets-dashboard', () => api.get<Dashboard>('/assets/dashboard'), {
    enabled: allowed,
  })
  const [renewing, setRenewing] = useState<Asset | null>(null)

  if (!allowed) {
    return (
      <section className="card">
        <EmptyState
          icon={<IconCard size={22} />}
          title="The asset dashboard is administrator-only"
          body="Open My assets to see what you are holding."
        />
      </section>
    )
  }
  if (dash.error) return <ErrorNote>{errorText(dash.error, 'Could not load the dashboard')}</ErrorNote>
  if (!dash.data) return <Loading />
  const d = dash.data

  const maxCat = Math.max(1, ...d.by_category.map((c) => c.count))
  const maxHolder = Math.max(1, ...d.top_holders.map((h) => h.count))
  const statusOrder = ['assigned', 'available', 'under_repair', 'retired']
  const statusTotal = statusOrder.reduce((t, s) => t + (d.by_status[s] ?? 0), 0)
  let acc = 0
  const donut = statusTotal
    ? `conic-gradient(${statusOrder.filter((s) => d.by_status[s]).map((s) => {
        const a = (acc / statusTotal) * 360
        acc += d.by_status[s]
        return `${STATUS_COLOR[s]} ${a}deg ${(acc / statusTotal) * 360}deg`
      }).join(', ')})`
    : 'var(--gridline)'
  const initials = (name: string) =>
    name.split(/\s+/).filter((w) => /^[\p{L}\p{N}]/u.test(w)).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?'

  const row1: Kpi[] = [
    { to: '/assets', label: 'Total assets', value: String(d.total), meta: `${d.active} in use or in stock`, icon: <IconCard size={18} />, tone: 'brand' },
    { to: '/assets?status=assigned', label: 'Assigned', value: String(d.assigned), meta: `to ${d.holders} ${d.holders === 1 ? 'person' : 'people'}`, icon: <IconUsers size={18} />, tone: 'cyan' },
    { to: '/assets?status=available', label: 'Available', value: String(d.by_status.available ?? 0), meta: 'ready to assign', icon: <IconCheck size={18} />, tone: 'good' },
    { to: '/assets?status=under_repair', label: 'Under repair', value: String(d.by_status.under_repair ?? 0), meta: 'with service', icon: <IconCog size={18} />, tone: 'warn' },
    { label: 'Asset value', value: rupees(d.total_value_paise), meta: 'purchase cost, excl. retired', icon: <IconChart size={18} />, tone: 'violet' },
  ]
  const row2: Kpi[] = [
    { to: '/assets/renewals?state=overdue', label: 'Renewal overdue', value: String(d.renewals_overdue), meta: d.renewals_overdue ? 'past the due date' : 'nothing overdue', icon: <IconAlert size={18} />, tone: 'bad' },
    { to: '/assets/renewals?state=due', label: 'Renewal due soon', value: String(d.renewals_due), meta: 'inside the reminder window', icon: <IconClock size={18} />, tone: 'warn' },
    { to: '/assets/renewals?state=upcoming', label: 'Upcoming (90 days)', value: String(d.renewals_upcoming), meta: `${d.renewals_tracked} tracked in all`, icon: <IconCalendar size={18} />, tone: 'brand' },
    { label: 'Renewal cost due now', value: rupees(d.renewal_cost_due_paise), meta: `${rupees(d.renewal_cost_90d_paise)} in next 90 days`, icon: <IconChart size={18} />, tone: 'violet' },
    { label: 'Ending soon (end date)', value: String(d.warranty_expiring), meta: `${d.warranty_expired} already expired`, icon: <IconShield size={18} />, tone: 'cyan' },
  ]

  return (
    <div className="dd">
      <KpiRow items={row1} />
      <KpiRow items={row2} />

      {renewing && (
        <RenewForm
          asset={renewing}
          onCancel={() => setRenewing(null)}
          onDone={() => {
            setRenewing(null)
            dash.reload()
          }}
        />
      )}

      <div className="dd-row is-even">
        <section className="card dd-card">
          <div className="dd-card-head"><h2 className="card-title">By status</h2></div>
          <div className="dd-status">
            <div className="dd-donut" style={{ background: donut }} role="img" aria-label="Assets by status">
              <div className="dd-donut-hole">
                <strong>{d.total}</strong>
                <span>assets</span>
              </div>
            </div>
            <ul className="dd-status-list">
              {statusOrder.map((s) => {
                const n = d.by_status[s] ?? 0
                return (
                  <li key={s}>
                    <i style={{ background: STATUS_COLOR[s] }} />
                    <span>{ASSET_STATUS_LABEL[s]}</span>
                    <b>{n}</b>
                    <em>{statusTotal ? Math.round((n / statusTotal) * 100) : 0}%</em>
                  </li>
                )
              })}
            </ul>
          </div>
        </section>

        <section className="card dd-card">
          <div className="dd-card-head"><h2 className="card-title">By category</h2></div>
          {d.by_category.length === 0 ? (
            <p className="as-muted" style={{ fontSize: 13 }}>No assets yet.</p>
          ) : (
            <ol className="dd-rank">
              {d.by_category.map((c, i) => (
                <li key={c.key}>
                  <span className="dd-rank-no">{i + 1}</span>
                  <Link to={`/assets?category=${encodeURIComponent(c.key)}`} className="dd-rank-body dd-rank-link">
                    <div className="dd-rank-top">
                      <span>{categoryLabel(c.key)}</span>
                      <b>{c.count}{c.value_paise ? <em> · {rupees(c.value_paise)}</em> : null}</b>
                    </div>
                    <span className="dd-rank-track"><span style={{ width: `${(c.count / maxCat) * 100}%` }} /></span>
                  </Link>
                </li>
              ))}
            </ol>
          )}
        </section>

        <section className="card dd-card">
          <div className="dd-card-head">
            <h2 className="card-title">Who has the most assets</h2>
            <Link className="btn btn-sm" to="/assets/report">Full report</Link>
          </div>
          {d.top_holders.length === 0 ? (
            <p className="as-muted" style={{ fontSize: 13 }}>Nothing assigned yet.</p>
          ) : (
            <ol className="dd-rank">
              {d.top_holders.map((h) => (
                <li key={h.user_id}>
                  <span className="dd-avatar">{initials(h.name)}</span>
                  <div className="dd-rank-body">
                    <div className="dd-rank-top">
                      <span>{h.name}</span>
                      <b>{h.count}{h.value_paise ? <em> · {rupees(h.value_paise)}</em> : null}</b>
                    </div>
                    <span className="dd-rank-track"><span style={{ width: `${(h.count / maxHolder) * 100}%` }} /></span>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>

      <div className="dd-row2">
        <section className="card dd-card">
          <div className="dd-card-head">
            <h2 className="card-title">Renewals needing attention</h2>
            <Link className="btn btn-sm" to="/assets/renewals">All renewals</Link>
          </div>
          {d.attention.length === 0 ? (
            <div className="dd-empty">
              <span className="dd-empty-icon"><IconCheck size={18} /></span>
              <div>
                <strong>Nothing due in the next 90 days</strong>
                <span>Assets with a renewal date show up here as they come due.</span>
              </div>
            </div>
          ) : (
            <div className="table-wrap">
              <table className="dd-table">
                <thead>
                  <tr>
                    <th>Asset</th>
                    <th>Category</th>
                    <th>Due</th>
                    <th>Status</th>
                    <th style={{ textAlign: 'right' }}>Cost</th>
                    <th style={{ textAlign: 'right' }} />
                  </tr>
                </thead>
                <tbody>
                  {d.attention.map((a) => (
                    <tr key={a.id}>
                      <td>
                        <div className="as-tag">{a.asset_tag}</div>
                        {a.name && <div className="as-name">{a.name}</div>}
                      </td>
                      <td className="as-cat">{categoryLabel(a.category)}</td>
                      <td>
                        {day(a.renewal_date)}
                        <div className="as-when">{dueText(a)}</div>
                      </td>
                      <td>
                        <RenewalPill asset={a} />
                      </td>
                      <td style={{ textAlign: 'right' }}>{rupees(a.renewal_cost_paise)}</td>
                      <td>
                        <div className="as-actions">
                          <RowMenu vertical label={`More actions for ${a.asset_tag}`} items={[
                            {
                              label: 'Renew', icon: <IconClock size={14} />,
                              onClick: () => {
                                setRenewing(a)
                                window.scrollTo({ top: 0, behavior: 'smooth' })
                              },
                            },
                          ]} />
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="card dd-card">
          <div className="dd-card-head"><h2 className="card-title">Recent renewals</h2></div>
          {d.recent_renewals.length === 0 ? (
            <div className="dd-empty">
              <span className="dd-empty-icon"><IconClock size={18} /></span>
              <div>
                <strong>No renewals recorded yet</strong>
              </div>
            </div>
          ) : (
            <div className="table-wrap">
              <table className="dd-table">
                <tbody>
                  {d.recent_renewals.map((r) => (
                    <tr key={r.id}>
                      <td>
                        <div className="as-tag">{r.asset_tag}</div>
                        {r.asset_name && <div className="as-name">{r.asset_name}</div>}
                      </td>
                      <td className="as-when">{day(r.renewed_on)}</td>
                      <td className="as-when">→ {r.next_due ? day(r.next_due) : 'stopped'}</td>
                      <td style={{ textAlign: 'right' }}><span className="dd-qty">{rupees(r.cost_paise)}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  )
}

type Kpi = { to?: string; label: string; value: string; meta?: string; icon: ReactNode; tone: string }

function KpiRow({ items }: { items: Kpi[] }) {
  return (
    <div className="dd-kpis">
      {items.map((k) => {
        const body = (
          <div className={`dd-kpi is-${k.tone}`}>
            <span className="dd-kpi-icon">{k.icon}</span>
            <div className="dd-kpi-text">
              <span className="dd-kpi-label">{k.label}</span>
              <strong className="dd-kpi-value">{k.value}</strong>
              {k.meta && <span className="dd-kpi-meta">{k.meta}</span>}
            </div>
          </div>
        )
        return k.to ? <Link key={k.label} to={k.to} className="dd-kpi-link">{body}</Link> : <div key={k.label}>{body}</div>
      })}
    </div>
  )
}

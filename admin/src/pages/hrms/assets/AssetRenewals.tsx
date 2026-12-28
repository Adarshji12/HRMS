import { useMemo, useState, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import '../../../styles/assets.css'
import { api } from '../../../lib/api'
import { useQuery } from '../../../lib/useQuery'
import { canAdminister, useAuth } from '../../../lib/auth'
import { EmptyState, ErrorNote, Loading } from '../../../components/ui'
import { IconCard, IconClock, IconDownload } from '../../../components/Icons'
import { RowMenu } from '../../../components/RowMenu'
import {
  CYCLE_LABEL,
  RENEWAL_STATE_LABEL,
  RenewForm,
  RenewalPill,
  categoryLabel,
  day,
  downloadCsv,
  dueText,
  errorText,
  rupees,
  todayISODate,
  type Asset,
  type AssetRenewal,
  type RenewalState,
} from './assetLib'
import { permits } from './Assets'
import { Pager, usePaged } from '../../../components/Pager'
import { ColumnSettings, useColumns, type ColumnDef } from '../../../components/ViewSettings'

type RenewalColumn = ColumnDef & { td: (asset: Asset) => ReactNode; right?: boolean }

const RENEWAL_COLUMNS: RenewalColumn[] = [
  { key: 'asset', label: 'Asset', locked: true, td: (a) => (
    <>
      <div className="as-tag">{a.asset_tag}</div>
      {a.name && <div className="as-name">{a.name}</div>}
    </>
  ) },
  { key: 'category', label: 'Category', td: (a) => <span className="as-cat">{categoryLabel(a.category)}</span> },
  { key: 'vendor', label: 'Vendor', td: (a) => a.vendor ?? <span className="as-muted">—</span> },
  { key: 'due', label: 'Due date', td: (a) => (
    <>
      {day(a.renewal_date)}
      <div className="as-when">{dueText(a)}</div>
    </>
  ) },
  { key: 'status', label: 'Status', td: (a) => <RenewalPill asset={a} /> },
  { key: 'cycle', label: 'Cycle', td: (a) => (
    <span className="as-when">
      {CYCLE_LABEL[a.renewal_cycle] ?? a.renewal_cycle}
      {a.auto_renew ? ' · auto' : ''}
    </span>
  ) },
  { key: 'cost', label: 'Cost', right: true, td: (a) => rupees(a.renewal_cost_paise) },
  { key: 'serial', label: 'Serial / licence key', initial: false, td: (a) => a.serial_number ?? '—' },
  { key: 'brand', label: 'Brand', initial: false, td: (a) => a.brand ?? '—' },
  { key: 'location', label: 'Location', initial: false, td: (a) => a.location ?? '—' },
  { key: 'holder', label: 'Assigned to', initial: false, td: (a) => a.current_holder_name ?? '—' },
  { key: 'reminder', label: 'Remind (days before)', initial: false, td: (a) => a.reminder_days },
]

const STATES: Array<RenewalState | 'all'> = ['overdue', 'due', 'upcoming', 'all']

export default function AssetRenewals() {
  const { user } = useAuth()
  const allowed = canAdminister(user) && permits(user, 'can_manage_assets')
  const [params, setParams] = useSearchParams()
  const state = (params.get('state') as RenewalState | 'all' | null) ?? 'all'
  const [tab, setTab] = useState<'schedule' | 'history'>('schedule')
  const [renewing, setRenewing] = useState<Asset | null>(null)
  const columns = useColumns('asset-renewals', RENEWAL_COLUMNS)

  const assets = useQuery<Asset[]>('assets', () => api.get<Asset[]>('/assets'), { enabled: allowed })
  const history = useQuery<AssetRenewal[]>('asset-renewals', () => api.get<AssetRenewal[]>('/assets/renewals'), {
    enabled: allowed,
  })

  const tracked = useMemo(
    () =>
      (assets.data ?? [])
        .filter((a) => a.renewal_state !== 'none')
        .sort((a, b) => (a.renewal_date ?? '').localeCompare(b.renewal_date ?? '')),
    [assets.data],
  )
  const counts = useMemo(() => {
    const c: Record<string, number> = { all: tracked.length }
    for (const a of tracked) c[a.renewal_state] = (c[a.renewal_state] ?? 0) + 1
    return c
  }, [tracked])
  const rows = state === 'all' ? tracked : tracked.filter((a) => a.renewal_state === state)
  const totalCost = rows.reduce((sum, a) => sum + (a.renewal_cost_paise ?? 0), 0)
  const { pageRows, pager } = usePaged(rows, state)
  const historyPage = usePaged(history.data, tab)

  if (!allowed) {
    return (
      <section className="card">
        <EmptyState icon={<IconCard size={22} />} title="Renewals are administrator-only" body="" />
      </section>
    )
  }
  if (assets.error) return <ErrorNote>{errorText(assets.error, 'Could not load renewals')}</ErrorNote>

  function exportSchedule() {
    downloadCsv(
      `asset-renewals-${todayISODate()}.csv`,
      ['Asset tag', 'Name', 'Category', 'Vendor', 'Due date', 'Days left', 'Status', 'Cycle', 'Cost (₹)', 'Auto-renew', 'Assigned to'],
      rows.map((a) => [
        a.asset_tag,
        a.name,
        categoryLabel(a.category),
        a.vendor,
        a.renewal_date,
        a.days_to_renewal,
        RENEWAL_STATE_LABEL[a.renewal_state],
        CYCLE_LABEL[a.renewal_cycle] ?? a.renewal_cycle,
        a.renewal_cost_paise == null ? null : a.renewal_cost_paise / 100,
        a.auto_renew ? 'Yes' : 'No',
        a.current_holder_name,
      ]),
    )
  }

  function exportHistory() {
    downloadCsv(
      `asset-renewal-history-${todayISODate()}.csv`,
      ['Asset tag', 'Name', 'Renewed on', 'Previous due', 'Next due', 'Cost (₹)', 'Reference', 'Note', 'Recorded by'],
      (history.data ?? []).map((r) => [
        r.asset_tag,
        r.asset_name,
        r.renewed_on,
        r.previous_due,
        r.next_due,
        r.cost_paise == null ? null : r.cost_paise / 100,
        r.reference,
        r.note,
        r.renewed_by_name,
      ]),
    )
  }

  return (
    <div>
      {/* One toolbar: the two views and the state buckets on the left, columns and export on the right. */}
      <div className="as-toolbar as-ren-bar">
        <div className="as-tools-left">
          <div className="as-seg" role="tablist" aria-label="View">
            <button type="button" role="tab" aria-selected={tab === 'schedule'} className={tab === 'schedule' ? 'is-on' : ''} onClick={() => setTab('schedule')}>
              Renewal schedule
            </button>
            <button type="button" role="tab" aria-selected={tab === 'history'} className={tab === 'history' ? 'is-on' : ''} onClick={() => setTab('history')}>
              Renewal history
            </button>
          </div>
          <span className="as-bar-sep" aria-hidden />
          <div className="as-chips">
            {STATES.map((s) => (
              <button
                key={s}
                type="button"
                className={`as-chip${tab === 'schedule' && state === s ? ' is-on' : ''}${s === 'overdue' && (counts[s] ?? 0) > 0 ? ' is-alert' : ''}`}
                onClick={() => { setTab('schedule'); setParams(s === 'all' ? {} : { state: s }, { replace: true }) }}
              >
                {s === 'all' ? 'All tracked' : RENEWAL_STATE_LABEL[s]}
                <b>{counts[s] ?? 0}</b>
              </button>
            ))}
          </div>
        </div>
        <div className="as-tools-right">
          {tab === 'schedule' && (
            <ColumnSettings defs={RENEWAL_COLUMNS} order={columns.pref.order} hidden={columns.pref.hidden}
                            onSave={columns.save} onReset={columns.reset} />
          )}
          <button aria-label="Export" title="Export"
            className="btn"
            onClick={tab === 'schedule' ? exportSchedule : exportHistory}
            disabled={tab === 'schedule' ? rows.length === 0 : (history.data ?? []).length === 0}
          >
            <IconDownload size={14} />
          </button>
        </div>
      </div>

      {renewing && (
        <RenewForm
          asset={renewing}
          onCancel={() => setRenewing(null)}
          onDone={() => {
            setRenewing(null)
            assets.reload()
            history.reload()
          }}
        />
      )}

      {tab === 'schedule' ? (
        <section className="card">
          {assets.loading && !assets.data ? (
            <Loading />
          ) : rows.length === 0 ? (
            <EmptyState
              icon={<IconCard size={22} />}
              title={tracked.length === 0 ? 'No asset is tracked for renewal yet' : 'Nothing in this bucket'}
              body={
                tracked.length === 0
                  ? 'Edit an asset and tick “This asset needs renewal” to give it a renewal date.'
                  : 'Pick another filter above.'
              }
              action={
                tracked.length === 0 ? (
                  <Link className="btn btn-primary" to="/assets?new=1">
                    Add an asset
                  </Link>
                ) : undefined
              }
            />
          ) : (
            <>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      {(columns.visible as RenewalColumn[]).map((col) => (
                        <th key={col.key} style={col.right ? { textAlign: 'right' } : undefined}>{col.label}</th>
                      ))}
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {pageRows.map((a) => (
                      <tr key={a.id}>
                        {(columns.visible as RenewalColumn[]).map((col) => (
                          <td key={col.key} style={col.right ? { textAlign: 'right' } : undefined}>{col.td(a)}</td>
                        ))}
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
              <Pager pager={pager} noun="asset" />
              <p className="as-group-meta" style={{ marginTop: 10 }}>
                {rows.length} {rows.length === 1 ? 'asset' : 'assets'} · total renewal cost {rupees(totalCost)}
              </p>
            </>
          )}
        </section>
      ) : (
        <section className="card">
          {history.loading && !history.data ? (
            <Loading />
          ) : (history.data ?? []).length === 0 ? (
            <EmptyState icon={<IconCard size={22} />} title="No renewals recorded yet" body="Every renewal you record shows up here." />
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Asset</th>
                    <th>Renewed on</th>
                    <th>Due moved</th>
                    <th style={{ textAlign: 'right' }}>Paid</th>
                    <th>Reference</th>
                    <th>Recorded by</th>
                  </tr>
                </thead>
                <tbody>
                  {historyPage.pageRows.map((r) => (
                    <tr key={r.id}>
                      <td>
                        <div className="as-tag">{r.asset_tag}</div>
                        {r.asset_name && <div className="as-name">{r.asset_name}</div>}
                      </td>
                      <td>{day(r.renewed_on)}</td>
                      <td className="as-when">
                        {day(r.previous_due)} → {r.next_due ? day(r.next_due) : 'stopped'}
                      </td>
                      <td style={{ textAlign: 'right' }}>{rupees(r.cost_paise)}</td>
                      <td>{[r.reference, r.note].filter(Boolean).join(' — ') || <span className="as-muted">—</span>}</td>
                      <td>{r.renewed_by_name ?? <span className="as-muted">—</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Pager pager={historyPage.pager} noun="renewal" />
        </section>
      )}
    </div>
  )
}

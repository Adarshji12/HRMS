import { Fragment, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import '../../../styles/assets.css'
import { api } from '../../../lib/api'
import { useQuery } from '../../../lib/useQuery'
import { canAdminister, useAuth } from '../../../lib/auth'
import { dateTime } from '../../../lib/format'
import type { User } from '../../../lib/types'
import { Empty, EmptyState, ErrorNote, Loading } from '../../../components/ui'
import { IconCard, IconClock, IconDownload, IconSearch, IconEdit, IconReturn, IconSheet, IconTrash, IconUser } from '../../../components/Icons'
import '../../../styles/invoice.css'
import { RowMenu, type RowAction } from '../../../components/RowMenu'
import { Dialog } from '../../crm/parts'
import { crm, type Master } from '../../crm/api'
import AssetImport from './AssetImport'
import { Pager, usePaged } from '../../../components/Pager'
import {
  ASSET_STATUS_LABEL,
  AssetStatusPill,
  CATEGORY_LABEL,
  CYCLE_LABEL,
  RENEWAL_STATE_LABEL,
  RenewForm,
  RenewalPill,
  categoryLabel,
  day,
  dueText,
  errorText,
  exportAssetsCsv,
  paiseToInput,
  parseRupees,
  rupees,
  toCategorySlug,
  todayISODate,
  type Asset,
  type AssetAssignment,
  type AssetRenewal,
} from './assetLib'
import {
  ColumnSettings, FieldSettings, useColumns, useFieldModes, useFormColumns,
  type ColumnDef, type FieldDef, type FieldSection,
} from '../../../components/ViewSettings'

export { CATEGORY_LABEL, errorText }

type AssetColumn = ColumnDef & {
  td: (asset: Asset) => ReactNode
  className?: string
  thClass?: string
}

/* The columns follow the export, field for field, so the list and the downloaded sheet read the same. */
const dash = '—'
const ASSET_COLUMNS: AssetColumn[] = [
  { key: 'asset', label: 'Asset tag', locked: true, td: (asset) => <div className="as-tag">{asset.asset_tag}</div> },
  { key: 'name', initial: false, label: 'Name', td: (a) => a.name ?? dash },
  { key: 'category', label: 'Asset type', className: 'as-cat', td: (a) => categoryLabel(a.category) },
  { key: 'brand', label: 'Make', td: (a) => a.brand ?? dash },
  { key: 'model_name', label: 'Model', td: (a) => a.model_name ?? dash },
  { key: 'serial_number', label: 'Serial number', td: (a) => a.serial_number ?? dash },
  { key: 'status', label: 'Status', td: (a) => <AssetStatusPill value={a.status} /> },
  { key: 'user_name', label: 'User name', td: (a) => a.user_name ?? dash },
  { key: 'holder', label: 'Assigned to', td: (a) => a.current_holder_name ?? <span className="as-muted">nobody</span> },
  { key: 'assigned_on', initial: false, label: 'Assigned on', className: 'crm-nowrap', td: (a) => (a.purchase_date ? day(a.purchase_date) : dash) },
  { key: 'location', initial: false, label: 'Location', td: (a) => a.location ?? dash },
  { key: 'vendor', initial: false, label: 'Vendor', td: (a) => a.vendor ?? dash },
  { key: 'invoice_number', label: 'PO number', td: (a) => a.invoice_number ?? dash },
  { key: 'purchase_date', label: 'Start date', className: 'crm-nowrap', td: (a) => day(a.purchase_date) },
  { key: 'purchase_cost', initial: false, label: 'Purchase cost', className: 'num', thClass: 'num', td: (a) => rupees(a.purchase_cost_paise) },
  { key: 'warranty_expiry', label: 'End date', className: 'crm-nowrap', td: (a) => day(a.warranty_expiry) },
  { key: 'sla', label: 'SLA', td: (a) => a.sla ?? dash },
  { key: 'pincode', initial: false, label: 'Pincode', td: (a) => a.pincode ?? dash },
  { key: 'city', label: 'City', td: (a) => a.city ?? dash },
  { key: 'state', initial: false, label: 'State', td: (a) => a.state ?? dash },
  { key: 'address', initial: false, label: 'Address', td: (a) => a.address ?? dash },
  { key: 'renewal_due', initial: false, label: 'Renewal due', className: 'crm-nowrap', td: (a) => (a.renewal_date ? <>{day(a.renewal_date)}{a.renewal_state !== 'none' && <div className="as-when">{dueText(a)}</div>}</> : dash) },
  { key: 'renewal_cycle', initial: false, label: 'Renewal cycle', td: (a) => (a.renewal_date ? CYCLE_LABEL[a.renewal_cycle] ?? a.renewal_cycle : dash) },
  { key: 'renewal_cost', initial: false, label: 'Renewal cost', className: 'num', thClass: 'num', td: (a) => rupees(a.renewal_cost_paise) },
  { key: 'renewal', initial: false, label: 'Renewal status', td: (a) => <RenewalPill asset={a} /> },
  { key: 'notes', initial: false, label: 'Notes', td: (a) => a.notes ?? dash },
]

// Only the asset tag is required by the server; the category always has a value.
/* Only the fields the asset sheet asks for. The tag is numbered by the server, and whatever an older asset holds in the
   fields that are not here (name, vendor, cost, renewal, notes) is kept as it was when it is edited. */
const ASSET_FIELDS: FieldDef[] = [
  { key: 'user_name', label: 'User name', section: 'basic' },
  { key: 'invoice_number', label: 'PO number', section: 'basic' },
  { key: 'brand', label: 'Make', section: 'basic' },
  { key: 'model_name', label: 'Model', section: 'basic' },
  { key: 'serial_number', label: 'Serial number', section: 'basic' },
  { key: 'category', label: 'Asset type', section: 'basic', initial: 'mandatory' },
  { key: 'status', label: 'Status', section: 'basic', initial: 'mandatory' },
  { key: 'purchase_date', label: 'Start date', section: 'basic' },
  { key: 'warranty_expiry', label: 'End date', section: 'basic' },
  { key: 'sla', label: 'SLA', section: 'basic' },
  { key: 'pincode', label: 'Pincode', section: 'site' },
  { key: 'state', label: 'State', section: 'site' },
  { key: 'city', label: 'City', section: 'site' },
  { key: 'address', label: 'Address', section: 'site' },
]
const ASSET_SECTIONS: FieldSection[] = [
  { id: 'basic', label: 'Asset details' },
  { id: 'site', label: 'Site' },
]
export type { Asset, AssetAssignment }

/**
 * The HRMS permission flags (D-002) are not on `UserOut` yet, so `/auth/me`
 * does not return them and the field reads `undefined` here. The flags
 * **restrict, never grant**, so absent means "not restricted" — and the role
 * check beside it still gates the page. Once the lead widens `UserOut` this
 * starts honouring the flag with no change to the call sites.
 */
export function permits(user: User | null, flag: string): boolean {
  if (!user) return false
  return (user as unknown as Record<string, unknown>)[flag] !== false
}

/* The assign/return panels open above the register, which can be a long way
   from the row that was clicked. Bring them into view rather than leaving the
   admin wondering whether the button did anything. */
function scrollToPanel() {
  window.scrollTo({ top: 0, behavior: 'smooth' })
}

/** `<input type="datetime-local">` → an ISO instant the API will read as UTC. */
function localToISO(value: string): string | null {
  if (!value) return null
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString()
}

/* ----------------------------------------------------------------- page --- */

export default function Assets() {
  const { user } = useAuth()
  const allowed = canAdminister(user) && permits(user, 'can_manage_assets')
  const [params, setParams] = useSearchParams()

  const assets = useQuery<Asset[]>('assets', () => api.get<Asset[]>('/assets'), {
    enabled: allowed,
  })
  const people = useQuery<User[]>('employees', () => api.get<User[]>('/admin/employees'), {
    enabled: allowed,
  })

  /* `?new=1` opens the add form straight away — the dashboard's "Add asset"
     button lands here. */
  const [adding, setAdding] = useState(params.get('new') === '1')
  const [editing, setEditing] = useState<Asset | null>(null)
  const [assigning, setAssigning] = useState<Asset | null>(null)
  const [returning, setReturning] = useState<Asset | null>(null)
  const [renewing, setRenewing] = useState<Asset | null>(null)
  const navigate = useNavigate()
  const [rowError, setRowError] = useState<string | null>(null)

  const [q, setQ] = useState('')
  const [status, setStatus] = useState(params.get('status') ?? '')
  const [category, setCategory] = useState(params.get('category') ?? '')
  const [holderId, setHolderId] = useState('')
  const [renewal, setRenewal] = useState(params.get('renewal') ?? '')
  // A field hidden on the form drops out of Columns too.
  const columnDefs = useFormColumns('asset-form-v2', ASSET_FIELDS, ASSET_COLUMNS, [], false)
  const columns = useColumns('assets', columnDefs)

  /* Filtered in the browser rather than re-fetched per dropdown, the same call
     Employees.tsx makes: a register is a few hundred rows, and the endpoint's
     status/category/holder query params would cost a round trip per keystroke
     without being any more correct. */
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return [...(assets.data ?? [])].sort((a, b) => (b.created_at ?? '').localeCompare(a.created_at ?? '')).filter((a) => {
      if (status && a.status !== status) return false
      if (category && a.category !== category) return false
      if (holderId && a.current_holder_id !== holderId) return false
      if (renewal === 'attention' && !['overdue', 'due'].includes(a.renewal_state)) return false
      if (renewal && renewal !== 'attention' && a.renewal_state !== renewal) return false
      if (!needle) return true
      return [
        a.asset_tag,
        a.name,
        a.serial_number,
        a.current_holder_name,
        a.brand,
        a.model_name,
        a.vendor,
        a.location,
        a.invoice_number,
      ].some((v) => (v ?? '').toLowerCase().includes(needle))
    })
  }, [assets.data, q, status, category, holderId, renewal])
  const { pageRows, pager } = usePaged(rows, `${q}|${status}|${category}|${holderId}|${renewal}`)

  /* Holders come from the register itself, not the roster: the set of people
     actually holding something is far shorter, and it cannot contain a name
     that matches no asset. */
  const holders = useMemo(() => {
    const seen = new Map<string, string>()
    for (const a of assets.data ?? []) {
      if (a.current_holder_id) seen.set(a.current_holder_id, a.current_holder_name ?? 'Unknown')
    }
    return [...seen].sort((a, b) => a[1].localeCompare(b[1]))
  }, [assets.data])

  /* Every category in use plus the built-in ones, so a custom category a
     company added ("delivery_van") shows up in the filter too. */
  const categories = useMemo(() => {
    const all = new Set(Object.keys(CATEGORY_LABEL))
    for (const a of assets.data ?? []) all.add(a.category)
    return [...all].sort((a, b) => categoryLabel(a).localeCompare(categoryLabel(b)))
  }, [assets.data])

  if (!allowed) {
    return (
      <div>
        <div className="page-head">
          <h1 className="page-title">Assets</h1>
        </div>
        <section className="card">
          <EmptyState
            icon={<IconCard size={22} />}
            title="The asset register is not open to your account"
            body="Who is holding which asset, and what the company paid for it, is administrator-only. Ask an administrator if you need a device issued, or open My assets to see what you are holding."
          />
        </section>
      </div>
    )
  }

  if (assets.error) return <ErrorNote>{errorText(assets.error, 'Could not load the register')}</ErrorNote>

  function refresh() {
    setRowError(null)
    assets.reload()
  }

  function closePanels() {
    setAssigning(null)
    setReturning(null)
    setRenewing(null)
  }

  const filtered = q !== '' || status !== '' || category !== '' || holderId !== '' || renewal !== ''

  return (
    <div>
      {/* One toolbar, like the Employees list: find on the left, act on the right. */}
      <div className="as-toolbar">
        <div className="as-tools-left">
          <label className="as-search">
            <IconSearch size={15} />
            <input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search assets…" title="Tag, name, serial, holder or vendor"
              aria-label="Search the register"
            />
          </label>
          <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
            <option value="">Any status</option>
            {Object.entries(ASSET_STATUS_LABEL).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
          <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Category">
            <option value="">All categories</option>
            {categories.map((value) => (
              <option key={value} value={value}>
                {categoryLabel(value)}
              </option>
            ))}
          </select>
          <select value={holderId} onChange={(e) => setHolderId(e.target.value)} aria-label="Assigned to">
            <option value="">Assigned to anyone</option>
            {holders.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
          <select value={renewal} onChange={(e) => setRenewal(e.target.value)} aria-label="Renewal">
            <option value="">Any renewal</option>
            <option value="attention">Due + overdue</option>
            {(['overdue', 'due', 'upcoming', 'ok', 'none'] as const).map((value) => (
              <option key={value} value={value}>
                {RENEWAL_STATE_LABEL[value]}
              </option>
            ))}
          </select>
          <span className="filter-count">
            {rows.length} of {(assets.data ?? []).length}
          </span>
          {filtered && (
            <button
              className="filter-reset"
              onClick={() => {
                setQ('')
                setStatus('')
                setCategory('')
                setHolderId('')
                setRenewal('')
              }}
            >
              Clear filters
            </button>
          )}
        </div>
        <div className="as-tools-right">
          <ColumnSettings defs={columnDefs} order={columns.pref.order} hidden={columns.pref.hidden}
                          onSave={columns.save} onReset={columns.reset} />
          <AssetImport fields={ASSET_FIELDS} onDone={refresh} />
          <button aria-label="Export" title="Export"
            className="btn"
            disabled={rows.length === 0}
            onClick={() => exportAssetsCsv(`assets-${todayISODate()}.csv`, rows)}
          >
            <IconDownload size={14} />
          </button>
          <button
            className="btn btn-primary"
            onClick={() => {
              setEditing(null)
              setAdding((v) => !v)
              if (params.get('new')) setParams({}, { replace: true })
            }}
          >
            {adding ? 'Cancel' : '+ Add asset'}
          </button>
        </div>
      </div>

      {(adding || editing) && (
        <AssetForm
          key={editing?.id ?? 'new'}
          asset={editing}
          categories={categories}
          onCancel={() => {
            setAdding(false)
            setEditing(null)
          }}
          onDone={() => {
            setAdding(false)
            setEditing(null)
            refresh()
          }}
        />
      )}

      {assigning && (
        <AssignForm
          asset={assigning}
          people={people.data ?? []}
          onCancel={() => setAssigning(null)}
          onDone={() => {
            setAssigning(null)
            refresh()
          }}
        />
      )}

      {returning && (
        <ReturnForm
          asset={returning}
          onCancel={() => setReturning(null)}
          onDone={() => {
            setReturning(null)
            refresh()
          }}
        />
      )}

      {renewing && (
        <RenewForm
          asset={renewing}
          onCancel={() => setRenewing(null)}
          onDone={() => {
            setRenewing(null)
            refresh()
          }}
        />
      )}

      {rowError && (
        <div style={{ marginBottom: 12 }}>
          <ErrorNote>{rowError}</ErrorNote>
        </div>
      )}

      {holderId && (
        <HolderHistory
          userId={holderId}
          name={holders.find(([id]) => id === holderId)?.[1] ?? 'this employee'}
        />
      )}

      <section className="card" style={{ opacity: assets.refetching ? 0.6 : 1 }}>
        {rows.length === 0 ? (
          assets.loading ? (
            <Loading />
          ) : filtered ? (
            <EmptyState
              icon={<IconCard size={22} />}
              title="Nothing on the register matches"
              body="Clear the filters, or add the asset if it has never been recorded."
            />
          ) : (
            <EmptyState
              icon={<IconCard size={22} />}
              title="No assets on the register yet"
              body="Add anything the company owns — laptops, phones, furniture, software licences, domains, insurance policies. Give it a renewal date and it shows up on the dashboard when it falls due."
              action={
                <button className="btn btn-primary" onClick={() => setAdding(true)}>
                  Add the first asset
                </button>
              }
            />
          )
        ) : (
          <>
          <div className="table-wrap as-reg">
            <table>
              <thead>
                <tr>
                  {(columns.visible as AssetColumn[]).map((col) => (
                    <th key={col.key} className={col.thClass}>{col.label}</th>
                  ))}
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {pageRows.map((asset) => (
                  <tr key={asset.id} className={asset.current_assignment_id ? 'as-row-open' : undefined}>
                    {(columns.visible as AssetColumn[]).map((col) => (
                      <td key={col.key} className={col.className}>{col.td(asset)}</td>
                    ))}
                    <td>
                      <div className="as-actions">
                        <AssetRowActions
                          asset={asset}
                          onAssign={() => {
                            setRowError(null)
                            closePanels()
                            setAssigning(asset)
                            scrollToPanel()
                          }}
                          onReturn={() => {
                            setRowError(null)
                            closePanels()
                            setReturning(asset)
                            scrollToPanel()
                          }}
                          onRenew={() => {
                            setRowError(null)
                            closePanels()
                            setRenewing(asset)
                            scrollToPanel()
                          }}
                          onLedger={() => navigate(`/assets/${asset.id}`)}
                          onEdit={() => {
                            setAdding(false)
                            setEditing(asset)
                            scrollToPanel()
                          }}
                          onDelete={async () => {
                            if (!window.confirm(`Delete ${asset.asset_tag} from the register?`)) return
                            try {
                              await api.del(`/assets/${asset.id}`)
                              refresh()
                            } catch (err) {
                              setRowError(
                                errorText(err, `Could not delete ${asset.asset_tag}`),
                              )
                            }
                          }}
                        />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager pager={pager} noun="asset" />
          </>
        )}
      </section>

    </div>
  )
}

/** Everything recorded about one asset: its details, custody history and
 *  renewal history, side by side. */
/** The asset's own page: `/assets/:id`, opened from the row's ⋯ menu. */
export function AssetDetailPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { user } = useAuth()
  const allowed = canAdminister(user) && permits(user, 'can_manage_assets')
  const assets = useQuery<Asset[]>('assets', () => api.get<Asset[]>('/assets'), { enabled: allowed })
  if (!allowed) {
    return (
      <section className="card">
        <EmptyState icon={<IconCard size={22} />} title="The asset register is administrator-only" body="" />
      </section>
    )
  }
  if (assets.error) return <ErrorNote>{errorText(assets.error, 'Could not load the asset')}</ErrorNote>
  if (assets.loading && !assets.data) return <Loading />
  const asset = (assets.data ?? []).find((a) => a.id === id)
  if (!asset) {
    return (
      <section className="card">
        <EmptyState icon={<IconCard size={22} />} title="Asset not found" body="It may have been deleted." />
        <div style={{ textAlign: 'center', paddingBottom: 18 }}>
          <button className="btn" onClick={() => navigate('/assets')}>Back to all assets</button>
        </div>
      </section>
    )
  }
  return <AssetDetail asset={asset} onClose={() => navigate('/assets')} />
}

function AssetDetail({ asset, onClose }: { asset: Asset; onClose: () => void }) {
  const facts: Array<[string, ReactNode]> = [
    ['User name', asset.user_name ?? '—'],
    ['PO number', asset.invoice_number ?? '—'],
    ['Make', asset.brand ?? '—'],
    ['Model', asset.model_name ?? '—'],
    ['Serial number', asset.serial_number ?? '—'],
    ['Asset type', categoryLabel(asset.category)],
    ['Start date', day(asset.purchase_date)],
    ['End date', day(asset.warranty_expiry)],
    ['SLA', asset.sla ?? '—'],
    ['Pincode', asset.pincode ?? '—'],
    ['City', asset.city ?? '—'],
    ['State', asset.state ?? '—'],
    ['Address', asset.address ?? '—'],
    ...(asset.renewal_date ? ([['Renewal due', `${day(asset.renewal_date)} (${dueText(asset)})`], ['Renewal cycle', CYCLE_LABEL[asset.renewal_cycle] ?? asset.renewal_cycle]] as Array<[string, ReactNode]>) : []),
  ]
  return (
    <section className="card">
      <div className="card-head">
        <h2 className="card-title">
          {asset.asset_tag}
          {asset.name ? ` — ${asset.name}` : ''}
        </h2>
        <div className="card-tools">
          <button className="btn btn-sm" onClick={onClose}>
            ← Back to all assets
          </button>
        </div>
      </div>
      <dl className="as-facts">
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {asset.notes && <div className="as-note" style={{ marginBottom: 14 }}>{asset.notes}</div>}
      <div className="grid grid-2">
        <div>
          <h3 className="as-subhead">Assignment history</h3>
          <CustodyLedger path={`/assets/${asset.id}/history`} />
        </div>
        <div>
          <h3 className="as-subhead">Renewal history</h3>
          <RenewalLedger assetId={asset.id} />
        </div>
      </div>
    </section>
  )
}

function RenewalLedger({ assetId }: { assetId: string }) {
  const path = `/assets/${assetId}/renewals`
  const history = useQuery<AssetRenewal[]>(path, () => api.get<AssetRenewal[]>(path))
  if (history.loading) return <Loading />
  if (history.error) return <ErrorNote>{errorText(history.error, 'Could not load renewals')}</ErrorNote>
  const rows = history.data ?? []
  if (rows.length === 0) return <Empty>No renewal recorded yet.</Empty>
  return (
    <div className="as-ledger">
      {rows.map((row) => (
        <div className="as-entry" key={row.id}>
          <span className="as-dot" aria-hidden="true" />
          <div>
            <div className="as-entry-head">
              <span className="as-entry-who">Renewed {day(row.renewed_on)}</span>
              {row.cost_paise != null && <span className="as-cat">{rupees(row.cost_paise)}</span>}
            </div>
            <div className="as-entry-when">
              Due {day(row.previous_due)} → {row.next_due ? day(row.next_due) : 'tracking stopped'}
              {row.renewed_by_name ? ` · by ${row.renewed_by_name}` : ''}
            </div>
            {(row.reference || row.note) && (
              <div className="as-note">{[row.reference, row.note].filter(Boolean).join(' — ')}</div>
            )}
          </div>
        </div>
      ))}
    </div>
  )
}

/* --------------------------------------------------------------- actions --- */

/**
 * An asset with an open assignment gets no assign affordance at all.
 *
 * The server refuses it and the partial unique index refuses it underneath —
 * the constraint is real either way. Hiding the button is about not offering a
 * move that cannot be made: a button that always 409s is a bug, not a guard.
 */
function AssetRowActions({
  asset,
  onAssign,
  onReturn,
  onRenew,
  onLedger,
  onEdit,
  onDelete,
}: {
  asset: Asset
  onAssign: () => void
  onReturn: () => void
  onRenew: () => void
  onLedger: () => void
  onEdit: () => void
  onDelete: () => void
}) {
  const held = asset.current_assignment_id !== null
  /* The row keeps one thing in view, what state the asset is in; every action sits in the ⋯ menu. */
  const items: RowAction[] = [
    ...(held
      ? [{ label: 'Return', icon: <IconReturn size={14} />, onClick: onReturn }]
      : asset.status === 'available'
        ? [{ label: 'Assign', icon: <IconUser size={14} />, onClick: onAssign }]
        : []),
    ...(asset.renewal_state !== 'none' ? [{ label: 'Renew', icon: <IconClock size={14} />, onClick: onRenew }] : []),
    { label: 'Details', icon: <IconSheet size={14} />, onClick: onLedger },
    { label: 'Edit', icon: <IconEdit size={14} />, onClick: onEdit },
    ...(!held ? [{ label: 'Delete', icon: <IconTrash size={14} />, onClick: onDelete, danger: true }] : []),
  ]
  return (
    <>
      {!held && asset.status !== 'available' && (
        /* under_repair and retired are not issuable, and saying so beats offering a button the server will refuse. */
        <span className="as-muted">
          {asset.status === 'under_repair' ? 'In the repair queue' : 'Written off'}
        </span>
      )}
      <RowMenu vertical label={`More actions for ${asset.asset_tag}`} items={items} />
    </>
  )
}

/* ------------------------------------------------------------ register --- */

function AssetForm({
  asset,
  categories,
  onCancel,
  onDone,
}: {
  asset: Asset | null
  categories: string[]
  onCancel: () => void
  onDone: () => void
}) {
  const [form, setForm] = useState({
    asset_tag: asset?.asset_tag ?? '',
    name: asset?.name ?? '',
    category: asset?.category ?? 'laptop',
    brand: asset?.brand ?? '',
    model_name: asset?.model_name ?? '',
    serial_number: asset?.serial_number ?? '',
    location: asset?.location ?? '',
    user_name: asset?.user_name ?? '',
    sla: asset?.sla ?? '',
    pincode: asset?.pincode ?? '',
    city: asset?.city ?? '',
    state: asset?.state ?? '',
    address: asset?.address ?? '',
    status: asset && asset.status !== 'assigned' ? asset.status : 'available',
    vendor: asset?.vendor ?? '',
    invoice_number: asset?.invoice_number ?? '',
    purchase_date: asset?.purchase_date ?? '',
    purchase_cost: paiseToInput(asset?.purchase_cost_paise),
    warranty_expiry: asset?.warranty_expiry ?? '',
    renewal_date: asset?.renewal_date ?? '',
    renewal_cycle: asset?.renewal_cycle ?? 'yearly',
    renewal_cost: paiseToInput(asset?.renewal_cost_paise),
    reminder_days: String(asset?.reminder_days ?? 30),
    auto_renew: asset?.auto_renew ?? false,
    notes: asset?.notes ?? '',
  })
  const [tracksRenewal, setTracksRenewal] = useState(Boolean(asset?.renewal_date))
  const [customCategory, setCustomCategory] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }))
  const fields = useFieldModes('asset-form-v2', ASSET_FIELDS)
  const fm = fields.mode
  const star = (key: string) => (fm(key) === 'mandatory' ? <span className="lf-req"> *</span> : null)
  const emptyField: Record<string, boolean> = {
    brand: !form.brand.trim(),
    model_name: !form.model_name.trim(),
    serial_number: !form.serial_number.trim(),
    invoice_number: !form.invoice_number.trim(),
    purchase_date: !form.purchase_date,
    warranty_expiry: !form.warranty_expiry,
    sla: !form.sla.trim(),
    pincode: !form.pincode.trim(),
    city: !form.city.trim(),
    state: !form.state.trim(),
    address: !form.address.trim(),
    user_name: !form.user_name.trim(),
  }
  const missing = Object.keys(emptyField).some((k) => fm(k) === 'mandatory' && emptyField[k])
  const isCustom = form.category === '__custom'

  async function submit(event: FormEvent) {
    event.preventDefault()
    const category = isCustom ? toCategorySlug(customCategory) : form.category
    if (!category) {
      setError('Type a name for the new category')
      return
    }
    if (form.pincode.trim() !== '' && !/^\d{6}$/.test(form.pincode.trim())) {
      setError('Pincode must be 6 digits.')
      return
    }
    const purchaseCost = parseRupees(form.purchase_cost)
    const renewalCost = parseRupees(form.renewal_cost)
    if ((form.purchase_cost.trim() && purchaseCost == null) || (form.renewal_cost.trim() && renewalCost == null)) {
      setError('Enter amounts as plain numbers, e.g. 45000 or 1299.50')
      return
    }
    if (tracksRenewal && !form.renewal_date) {
      setError('Give the next renewal date, or untick “This asset needs renewal”')
      return
    }
    setBusy(true)
    setError(null)
    const body = {
      asset_tag: form.asset_tag.trim() || null,
      name: form.name.trim() || null,
      category,
      brand: form.brand.trim() || null,
      model_name: form.model_name.trim() || null,
      serial_number: form.serial_number.trim() || null,
      location: form.location.trim() || null,
      user_name: form.user_name.trim() || null,
      sla: form.sla.trim() || null,
      pincode: form.pincode.trim() || null,
      city: form.city.trim() || null,
      state: form.state.trim() || null,
      address: form.address.trim() || null,
      status: form.status,
      vendor: form.vendor.trim() || null,
      invoice_number: form.invoice_number.trim() || null,
      purchase_date: form.purchase_date || null,
      purchase_cost_paise: purchaseCost,
      warranty_expiry: form.warranty_expiry || null,
      renewal_date: tracksRenewal ? form.renewal_date : null,
      renewal_cycle: tracksRenewal ? form.renewal_cycle : 'none',
      renewal_cost_paise: tracksRenewal ? renewalCost : null,
      reminder_days: Math.max(0, Math.min(365, Number(form.reminder_days) || 0)),
      auto_renew: tracksRenewal && form.auto_renew,
      notes: form.notes.trim() || null,
    }
    try {
      if (asset) {
        await api.patch(`/assets/${asset.id}`, body)
      } else {
        await api.post<Asset>('/assets', body)
      }
      onDone()
    } catch (err) {
      setError(errorText(err, 'Could not save the asset'))
    } finally {
      setBusy(false)
    }
  }

  const text = (key: 'user_name' | 'brand' | 'model_name' | 'serial_number' | 'invoice_number' | 'sla' | 'pincode', label: string, max: number, extra?: { placeholder?: string; wide?: boolean; numeric?: boolean }) =>
    fm(key) !== 'hide' && (
      <label className="setting" style={extra?.wide ? { gridColumn: '1 / -1' } : undefined}>
        <span>{label}{star(key)}</span>
        <input value={form[key]} maxLength={max} placeholder={extra?.placeholder} inputMode={extra?.numeric ? 'numeric' : undefined}
               onChange={(e) => set({ [key]: key === 'pincode' ? e.target.value.replace(/\D/g, '').slice(0, 6) : e.target.value })} />
      </label>
    )
  const states = useQuery<Master[]>('asset-form-states', () => crm.masters<Master>('states'))
  const stateRows = (states.data ?? []).filter((r) => r.is_active !== false)
  const stateId = stateRows.find((r) => r.name === form.state)?.id ?? ''
  const cities = useQuery<Master[]>(`asset-form-cities-${stateId}`, () => crm.masters<Master>('cities', stateId), { enabled: Boolean(stateId) })
  const cityRows = stateId ? (cities.data ?? []).filter((r) => r.is_active !== false) : []
  const fieldNodes: Record<string, ReactNode> = {
    user_name: text('user_name', 'User name', 160, { placeholder: 'e.g. Rahul Sharma' }),
    invoice_number: text('invoice_number', 'PO number', 80, { placeholder: 'e.g. PO-2026-0183' }),
    brand: text('brand', 'Make', 120, { placeholder: 'e.g. Dell' }),
    model_name: text('model_name', 'Model', 120, { placeholder: 'e.g. Latitude 5440' }),
    serial_number: text('serial_number', 'Serial number', 120, { placeholder: 'e.g. SN-7H2K9Q1' }),
    category: fm('category') !== 'hide' && (
      <label className="setting">
        <span>Asset type{star('category')}</span>
        <select value={form.category} onChange={(e) => set({ category: e.target.value })}>
          {categories.map((value) => (
            <option key={value} value={value}>
              {categoryLabel(value)}
            </option>
          ))}
          <option value="__custom">+ New asset type…</option>
        </select>
        {isCustom && (
          <input
            style={{ marginTop: 6 }}
            value={customCategory}
            onChange={(e) => setCustomCategory(e.target.value)}
            placeholder="e.g. Delivery van, CCTV camera"
            required
          />
        )}
      </label>
    ),
    status: fm('status') !== 'hide' && (
      <label className="setting">
        <span>Status{star('status')}</span>
        {asset?.status === 'assigned'
          ? <select value="assigned" disabled title="Return the asset to change its status"><option value="assigned">{ASSET_STATUS_LABEL.assigned ?? 'Assigned'}</option></select>
          : (
            <select value={form.status} onChange={(e) => set({ status: e.target.value })}>
              {Object.entries(ASSET_STATUS_LABEL).map(([v, label]) => <option key={v} value={v}>{label}</option>)}
            </select>
          )}
      </label>
    ),
    purchase_date: fm('purchase_date') !== 'hide' && (
      <label className="setting">
        <span>Start date{star('purchase_date')}</span>
        <input type="date" value={form.purchase_date} onChange={(e) => set({ purchase_date: e.target.value })} />
      </label>
    ),
    warranty_expiry: fm('warranty_expiry') !== 'hide' && (
      <label className="setting">
        <span>End date{star('warranty_expiry')}</span>
        <input type="date" value={form.warranty_expiry} onChange={(e) => set({ warranty_expiry: e.target.value })} />
      </label>
    ),
    sla: text('sla', 'SLA', 500, { placeholder: 'e.g. 4 hour response' }),
    pincode: text('pincode', 'Pincode', 6, { numeric: true, placeholder: '6-digit pincode' }),
    state: fm('state') !== 'hide' && (
      <label className="setting">
        <span>State{star('state')}</span>
        <select value={form.state} onChange={(e) => set({ state: e.target.value, city: '' })}>
          <option value="">Select state</option>
          {form.state && !stateRows.some((r) => r.name === form.state) && <option value={form.state}>{form.state}</option>}
          {stateRows.map((r) => <option key={r.id} value={r.name}>{r.name}</option>)}
        </select>
      </label>
    ),
    city: fm('city') !== 'hide' && (
      <label className="setting">
        <span>City{star('city')}</span>
        <select value={form.city} onChange={(e) => set({ city: e.target.value })} disabled={!form.state}>
          <option value="">{form.state ? 'Select city' : 'Choose the state first'}</option>
          {form.city && !cityRows.some((r) => r.name === form.city) && <option value={form.city}>{form.city}</option>}
          {cityRows.map((r) => <option key={r.id} value={r.name}>{r.name}</option>)}
        </select>
      </label>
    ),
    address: fm('address') !== 'hide' && (
      <label className="setting" style={{ gridColumn: '1 / -1' }}>
        <span>Address{star('address')}</span>
        <textarea value={form.address} rows={2} maxLength={2000} placeholder="e.g. 12 Main Road, Connaught Place" onChange={(e) => set({ address: e.target.value })} />
      </label>
    ),
  }
  const fieldsOf = (section: string) =>
    fields.orderOf(section).map((key) => <Fragment key={key}>{fieldNodes[key]}</Fragment>)

  return (
    <Dialog
      wide
      title={asset ? `Edit ${asset.asset_tag}` : 'Add an asset'}
      onClose={onCancel}
      headAction={
        <FieldSettings defs={ASSET_FIELDS} sections={ASSET_SECTIONS} modes={fields.modes} order={fields.order}
                       onSave={fields.save} onReset={fields.reset} />
      }
      footer={
        <>
          {missing && <span className="lf-foot-note lf-foot-link">Fill in the fields marked <b className="lf-req">*</b></span>}
          <button type="button" className="btn crm-push" onClick={onCancel}>Cancel</button>
          <button type="submit" form="asset-form" className="btn btn-primary" disabled={busy || missing}>
            {busy ? 'Saving…' : asset ? 'Save changes' : 'Save asset'}
          </button>
        </>
      }
    >
      <form id="asset-form" className="as-dialog-body asf" onSubmit={submit}>
        {error && <ErrorNote>{error}</ErrorNote>}

        <section className="asf-section">
          <h3 className="asf-title">Asset details</h3>
          <div className="settings-grid as-fields">{fieldsOf('basic')}</div>

          {/* Renewal is a switch on its own row; its four fields open beneath it, inside the same box. */}
          <label className={`asf-toggle${tracksRenewal ? ' is-on' : ''}`}>
            <input type="checkbox" checked={tracksRenewal} onChange={(e) => setTracksRenewal(e.target.checked)} />
            <span className="asf-toggle-text">
              <b>Track renewal</b>
              <small>Remind before a warranty, AMC or licence runs out</small>
            </span>
          </label>
          {tracksRenewal && (
            <div className="settings-grid as-fields asf-renewal">
              <label className="setting"><span>Renewal due<span className="lf-req"> *</span></span>
                <input type="date" value={form.renewal_date} onChange={(e) => set({ renewal_date: e.target.value })} /></label>
              <label className="setting"><span>Renewal cycle</span>
                <select value={form.renewal_cycle} onChange={(e) => set({ renewal_cycle: e.target.value })}>
                  {Object.entries(CYCLE_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select></label>
              <label className="setting"><span>Renewal cost (₹)</span>
                <input value={form.renewal_cost} inputMode="decimal" placeholder="0.00" onChange={(e) => set({ renewal_cost: e.target.value })} /></label>
              <label className="setting"><span>Remind before (days)</span>
                <input value={form.reminder_days} inputMode="numeric" onChange={(e) => set({ reminder_days: e.target.value.replace(/\D/g, '') })} /></label>
            </div>
          )}
        </section>

        <section className="asf-section">
          <h3 className="asf-title">Site</h3>
          <div className="settings-grid as-fields">{fieldsOf('site')}</div>
        </section>
      </form>
    </Dialog>
  )
}

/* -------------------------------------------------------------- custody --- */

function AssignForm({
  asset,
  people,
  onCancel,
  onDone,
}: {
  asset: Asset
  people: User[]
  onCancel: () => void
  onDone: () => void
}) {
  const [userId, setUserId] = useState('')
  const [assignedAt, setAssignedAt] = useState('')
  const [note, setNote] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await api.post('/assets/assign', {
        asset_id: asset.id,
        user_id: userId,
        assigned_at: localToISO(assignedAt),
        assigned_condition_note: note.trim() || null,
      })
      onDone()
    } catch (err) {
      setError(errorText(err, `Could not assign ${asset.asset_tag}`))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      title={`Assign ${asset.asset_tag}`}
      onClose={onCancel}
      footer={
        <>
          <button type="button" className="btn crm-push" onClick={onCancel}>Cancel</button>
          <button type="submit" form="assign-form" className="btn btn-primary" disabled={busy || !userId}>
            {busy ? 'Assigning…' : 'Assign asset'}
          </button>
        </>
      }
    >
      <form id="assign-form" className="as-dialog-body asf" onSubmit={submit}>
        {/* Which asset is being issued, so nobody assigns the wrong one. */}
        <div className="asf-asset">
          <span className="asf-asset-tag">{asset.asset_tag}</span>
          <span className="asf-asset-name">
            {[asset.brand, asset.model_name].filter(Boolean).join(' ') || asset.name || categoryLabel(asset.category)}
          </span>
          <span className="asf-asset-meta">
            {categoryLabel(asset.category)}{asset.serial_number ? ` · S/N ${asset.serial_number}` : ''}
          </span>
        </div>

        {error && <ErrorNote>{error}</ErrorNote>}

        <section className="asf-section">
          <h3 className="asf-title">Handover</h3>
          <div className="settings-grid asf-two">
            <label className="setting">
              <span>Assign to<span className="lf-req"> *</span></span>
              <select value={userId} onChange={(e) => setUserId(e.target.value)} required>
                <option value="">Choose an employee…</option>
                {people
                  .filter((p) => p.is_active)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.full_name}
                    </option>
                  ))}
              </select>
            </label>
            <label className="setting">
              <span>Handed over on</span>
              <input
                type="datetime-local"
                value={assignedAt}
                onChange={(e) => setAssignedAt(e.target.value)}
              />
              <span className="setting-hint">Blank means now. Cannot be in the future.</span>
            </label>
            <label className="setting" style={{ gridColumn: '1 / -1' }}>
              <span>Condition at handover</span>
              <textarea
                value={note}
                onChange={(e) => setNote(e.target.value)}
                rows={3}
                maxLength={2000}
                placeholder="Charger and sleeve included, screen unmarked…"
              />
              <span className="setting-hint">The employee sees this note and is checked against it on return.</span>
            </label>
          </div>
        </section>
      </form>
    </Dialog>
  )
}

/**
 * Recording a return, with the resulting status as an explicit decision.
 *
 * "Returned" and "available again" are two different events. A laptop handed
 * back with a cracked screen belongs in `under_repair`, and the API takes
 * `resulting_status` for exactly that reason — but it defaults to `available`,
 * and a default is the failure this form exists to prevent: the admin clicks
 * through, the broken machine lands back in the pool, and the next joiner gets
 * it. So nothing is pre-selected and the submit stays disabled until somebody
 * says which of the three happened.
 */
function ReturnForm({
  asset,
  onCancel,
  onDone,
}: {
  asset: Asset
  onCancel: () => void
  onDone: () => void
}) {
  const [resulting, setResulting] = useState<string | null>(null)
  const [returnedAt, setReturnedAt] = useState('')
  const [note, setNote] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const choices: Array<{ value: string; label: string; hint: string }> = [
    {
      value: 'available',
      label: 'Back in the pool',
      hint: 'Came back working. Can be issued to the next person.',
    },
    {
      value: 'under_repair',
      label: 'Needs repair',
      hint: 'Damaged or faulty. Cannot be issued until somebody fixes it and marks it available.',
    },
    {
      value: 'retired',
      label: 'Written off',
      hint: 'End of life. Stays on the register, keeps its history, is never issued again.',
    },
  ]

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!resulting) return
    setBusy(true)
    setError(null)
    try {
      await api.post(`/assets/${asset.id}/return`, {
        returned_at: localToISO(returnedAt),
        returned_condition_note: note.trim() || null,
        resulting_status: resulting,
      })
      onDone()
    } catch (err) {
      setError(errorText(err, `Could not record the return of ${asset.asset_tag}`))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      title={`Return ${asset.asset_tag}${asset.current_holder_name ? ` from ${asset.current_holder_name}` : ''}`}
      onClose={onCancel}
      footer={
        <>
          <button type="button" className="btn crm-push" onClick={onCancel}>Cancel</button>
          <button type="submit" form="return-form" className="btn btn-primary" disabled={busy || !resulting}>
            {busy ? 'Recording…' : 'Record return'}
          </button>
        </>
      }
    >
    <form id="return-form" className="as-dialog-body" onSubmit={submit}>
      <p className="as-panel-sub" style={{ marginTop: 0 }}>
        Closes the custody row. Getting it back and it being available again are two
        different things, so say which one this was.
      </p>
      {error && (
        <div style={{ marginBottom: 12 }}>
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}

      <div className="as-choices" role="radiogroup" aria-label="What happens to the asset now">
        {choices.map((choice) => (
          <label key={choice.value} className="as-choice">
            <input
              type="radio"
              name="resulting_status"
              value={choice.value}
              checked={resulting === choice.value}
              onChange={() => setResulting(choice.value)}
            />
            <span>
              <span className="as-choice-label">{choice.label}</span>
              <span className="as-choice-hint">{choice.hint}</span>
            </span>
          </label>
        ))}
      </div>

      <div className="settings-grid" style={{ marginTop: 14 }}>
        <label className="setting">
          Handed back
          <input
            type="datetime-local"
            value={returnedAt}
            onChange={(e) => setReturnedAt(e.target.value)}
          />
          <span className="setting-hint">
            Leave blank for now. It cannot be in the future, or before the handover.
          </span>
        </label>
        <label className="setting" style={{ gridColumn: '1 / -1' }}>
          Condition on return
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={3}
            maxLength={2000}
            placeholder="Dent on the lid, charger missing…"
          />
          <span className="setting-hint">
            Kept on the ledger for the register. This note is written about the employee, so they
            never see it.
          </span>
        </label>
      </div>

      {!resulting && (
        <p className="as-panel-sub" style={{ marginTop: 8 }}>
          Choose what happens to the asset to continue.
        </p>
      )}
    </form>
    </Dialog>
  )
}

/* --------------------------------------------------------------- ledger --- */

function CustodyLedger({ path, empty }: { path: string; empty?: ReactNode }) {
  const history = useQuery<AssetAssignment[]>(path, () => api.get<AssetAssignment[]>(path))

  if (history.loading) return <Loading />
  if (history.error) return <ErrorNote>{errorText(history.error, 'Could not load the ledger')}</ErrorNote>
  const rows = history.data ?? []
  if (rows.length === 0) {
    return <Empty>{empty ?? 'Never issued to anybody. The ledger starts at the first handover.'}</Empty>
  }

  return (
    <div className="as-ledger">
      {rows.map((row) => (
        <div className="as-entry" key={row.id}>
          <span className={`as-dot${row.is_open ? ' as-dot-open' : ''}`} aria-hidden="true" />
          <div>
            <div className="as-entry-head">
              <span className="as-entry-who">{row.user_name ?? 'Former employee'}</span>
              {row.asset_tag && <span className="as-cat">{row.asset_tag}</span>}
              {row.is_open && <span className="as-pill as-assigned">Holding now</span>}
            </div>
            <div className="as-entry-when">
              {dateTime(row.assigned_at)} → {row.returned_at ? dateTime(row.returned_at) : 'open'}
            </div>
            {row.assigned_condition_note && (
              <div className="as-note">
                <span className="as-note-label">At handover</span>
                {row.assigned_condition_note}
              </div>
            )}
            {row.returned_condition_note && (
              <div className="as-note">
                <span className="as-note-label">On return</span>
                {row.returned_condition_note}
              </div>
            )}
          </div>
        </div>
      ))}
    </div>
  )
}

/** Everything one person has ever held — the "what is this leaver still
 *  carrying" question, answered from the same ledger. */
function HolderHistory({ userId, name }: { userId: string; name: string }) {
  const [open, setOpen] = useState(false)
  return (
    <section className="card" style={{ marginBottom: 14 }}>
      <div className="card-head">
        <h2 className="card-title">Everything {name} has held</h2>
        <div className="card-tools">
          <button className="btn btn-sm" onClick={() => setOpen((v) => !v)}>
            {open ? 'Hide' : 'Show'}
          </button>
        </div>
      </div>
      {open && (
        <CustodyLedger
          path={`/assets/users/${userId}/history`}
          empty={`${name} has never been issued an asset.`}
        />
      )}
    </section>
  )
}

/* My Customers — everyone who bought, from conversion to renewal.
 *
 * The list is a renewal list first and a directory second, because that is the
 * question people actually open it with: who is about to lapse. So the tiles
 * count renewal windows rather than restating the row count, and the table's
 * loudest column is the renewal date.
 *
 * A customer's plans live in the drawer rather than on a page of their own.
 * They are only ever read *about* a customer — nobody asks "show me all the
 * plans" — and a separate route would mean losing the list you were working
 * through to add one line.
 */

import ImportWizard, { requiredCheck } from '../../components/import/ImportWizard'
import type { ImportRecord, MatchField } from '../../components/import/columnMatch'
import type { ReviewColumn, ReviewRow } from '../../components/import/parts'
import { downloadTemplate } from '../../lib/sheet'
import ColumnExport from '../../components/ColumnExport'
import { Pager, usePaged } from '../../components/Pager'
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react'
import '../../styles/invoice.css'
import { RowMenu } from '../erp/ErpBilling'
import { useNavigate, useSearchParams } from 'react-router-dom'
import '../../styles/crm.css'
import '../../styles/hrdash.css'
import '../../styles/leads.css'
import { useQuery } from '../../lib/useQuery'
import { canAdminister, useAuth } from '../../lib/auth'
import { Avatar, EmptyState, ErrorNote, Loading } from '../../components/ui'
import {
  IconAlert,
  IconArrowLeft,
  IconBriefcase,
  IconBuilding,
  IconCalendar,
  IconCard,
  IconCheck,
  IconClock,
  IconClose,
  IconDownload,
  IconEdit,
  IconFilter,
  IconMail,
  IconPhone,
  IconPin,
  IconPlus,
  IconReturn,
  IconSearch,
  IconSheet,
  IconTrash,
  IconUpload,
  IconUser,
  IconUsers,
} from '../../components/Icons'
import {
  crm,
  crmError,
  inDays,
  localToISO,
  rupees,
  todayISO,
  type Customer,
  type CustomerDetail,
  type CustomerPlan,
} from './api'
import {
  CrmPage,
  Dialog,
  Field,
  LfField,
  LfInput,
  LfSection,
  ItemSelect,
  MasterSelect,
  OwnerSelect,
  StateText,
  showNoAssign,
  useMayAssignCustomers,
} from './parts'
import {
  ColumnSettings, FieldSettings, useColumns, useFieldModes, useFormColumns,
  type ColumnDef, type FieldDef, type FieldSection,
} from '../../components/ViewSettings'

type Created = '' | 'today' | '7d' | '30d' | 'year'

/** What the customers table can show. A person picks and orders these from
 *  Settings; the first eight are what it shows until they do. */
type CustomerColumn = ColumnDef & {
  td: (row: Customer, ctx: { open: (id: string) => void }) => ReactNode
  className?: string
}
const none = <span className="crm-muted">—</span>
const CUSTOMER_COLUMNS: CustomerColumn[] = [
  { key: 'code', label: 'Customer ID', className: 'crm-code', td: (r) => r.code },
  { key: 'customer', label: 'Customer', locked: true, td: (r, ctx) => (
    <button className="link-btn cu-person" onClick={() => ctx.open(r.id)}>
      <Avatar name={r.name} small />
      <span>
        <span className="crm-strong">{r.name}</span>
        {r.company && <span className="crm-sub">{r.company}</span>}
      </span>
    </button>
  ) },
  { key: 'mobile', label: 'Mobile', className: 'crm-nowrap', td: (r) => r.mobile },
  { key: 'item', label: 'Item', td: (r) => (
    r.primary_plan ? (
      <>
        <span className="crm-pill">{r.primary_plan.product_name}</span>
        {r.plan_count > 1 && <div className="crm-sub">+{r.plan_count - 1} more</div>}
      </>
    ) : (
      <span className="crm-muted">Nothing recorded</span>
    )
  ) },
  { key: 'period', label: 'Plan period', className: 'crm-nowrap crm-sub', td: (r) => (
    r.primary_plan ? `${r.primary_plan.start_on} → ${r.primary_plan.end_on ?? 'perpetual'}` : '—'
  ) },
  { key: 'renewal', label: 'Renewal', className: 'crm-nowrap', td: (r) => (
    <>
      {r.primary_plan?.renewal_on ?? none}
      {r.primary_plan?.days_to_renewal !== null && r.primary_plan?.days_to_renewal !== undefined && (
        <div
          className={
            r.primary_plan.days_to_renewal < 0
              ? 'crm-due-over'
              : r.primary_plan.days_to_renewal <= 30
                ? 'crm-due-today'
                : 'crm-sub'
          }
        >
          {inDays(r.primary_plan.days_to_renewal)}
        </div>
      )}
    </>
  ) },
  { key: 'manager', label: 'Manager', td: (r) => r.manager_name ?? none },
  { key: 'added_by', label: 'Added by', td: (r) => r.created_by_name ?? none },
  { key: 'status', label: 'Status', td: (r) => <StateText value={r.status} /> },
  { key: 'company', label: 'Company', initial: false, td: (r) => r.company ?? none },
  { key: 'email', label: 'Email', initial: false, td: (r) => r.email ?? none },
  { key: 'whatsapp', label: 'WhatsApp number', initial: false, className: 'crm-nowrap', td: (r) => r.whatsapp ?? none },
  { key: 'type', label: 'Customer type', initial: false, td: (r) => r.customer_type ?? none },
  { key: 'industry', label: 'Industry', initial: false, td: (r) => r.industry_name ?? none },
  { key: 'source', label: 'Source', initial: false, td: (r) => r.source_name ?? none },
  { key: 'gstin', label: 'GSTIN', initial: false, className: 'crm-nowrap', td: (r) => r.gstin ?? none },
  { key: 'state', label: 'State', initial: false, td: (r) => r.state_name ?? none },
  { key: 'city', label: 'City', initial: false, td: (r) => r.city_name ?? none },
  { key: 'pincode', label: 'Pincode', initial: false, className: 'crm-nowrap', td: (r) => r.pincode ?? none },
  { key: 'address', label: 'Address', initial: false, td: (r) => r.address ?? none },
  { key: 'since', label: 'Customer since', initial: false, className: 'crm-nowrap', td: (r) => new Date(r.created_at).toLocaleDateString('en-IN') },
  { key: 'notes', label: 'Notes', initial: false, td: (r) => r.notes ?? none },
]

/** What the customer form can show, make mandatory or hide. A customer's name
 *  and mobile number are what the server needs, so they cannot be changed. */
const CUSTOMER_SECTIONS: FieldSection[] = [
  { id: 'customer', label: 'Customer' },
  { id: 'contact', label: 'Contact' },
  { id: 'business', label: 'Business & tax' },
  { id: 'address', label: 'Address' },
  { id: 'notes', label: 'Notes' },
]
const CUSTOMER_FIELDS: FieldDef[] = [
  { key: 'name', label: 'Customer name', section: 'customer', fixed: true },
  { key: 'company', label: 'Company name', section: 'customer' },
  { key: 'code', label: 'Customer ID', section: 'customer' },
  { key: 'type', label: 'Customer type', section: 'customer' },
  { key: 'status', label: 'Status', section: 'customer' },
  { key: 'manager', label: 'Account manager', section: 'customer' },
  { key: 'mobile', label: 'Mobile number', section: 'contact', fixed: true },
  { key: 'email', label: 'Email', section: 'contact' },
  { key: 'whatsapp', label: 'WhatsApp number', section: 'contact' },
  { key: 'industry', label: 'Industry', section: 'business' },
  { key: 'source', label: 'Lead source', section: 'business' },
  { key: 'gstin', label: 'GSTIN', section: 'business' },
  { key: 'country', label: 'Country', section: 'address' },
  { key: 'state', label: 'State', section: 'address' },
  { key: 'city', label: 'City', section: 'address' },
  { key: 'pincode', label: 'Pincode', section: 'address' },
  { key: 'address', label: 'Address', section: 'address' },
  { key: 'notes', label: 'Notes', section: 'notes' },
]

function inCreated(iso: string, created: Created): boolean {
  if (!created) return true
  const when = new Date(/(?:Z|[+-]\d{2}:?\d{2})$/.test(iso) ? iso : `${iso}Z`)
  const start = new Date()
  start.setHours(0, 0, 0, 0)
  if (created === '7d') start.setDate(start.getDate() - 6)
  if (created === '30d') start.setDate(start.getDate() - 29)
  if (created === 'year') start.setMonth(0, 1)
  return when >= start
}

export default function MyCustomers() {
  const [params, setParams] = useSearchParams()
  const customerColumns = useFormColumns('customer-form', CUSTOMER_FIELDS, CUSTOMER_COLUMNS, [], false)
  const columns = useColumns('customers', customerColumns)
  const [q, setQ] = useState('')
  const [status, setStatus] = useState('')
  const [renewal, setRenewal] = useState('')
  const [managerId, setManagerId] = useState('')
  const [adding, setAdding] = useState(false)
  const navigate = useNavigate()
  const [openId, setOpenId] = useState<string | null>(params.get('open'))
  /** What the profile does the moment it opens: chosen from a row's ⋮ menu. */
  const [startWith, setStartWith] = useState<StartAction>(params.get('open') ? 'details' : null)
  const [rowError, setRowError] = useState<string | null>(null)
  const [created, setCreated] = useState<Created>('')
  const [typeF, setTypeF] = useState('')
  const [industryF, setIndustryF] = useState('')
  const [sourceF, setSourceF] = useState('')
  const [stateF, setStateF] = useState('')
  const [cityF, setCityF] = useState('')
  const [showFilters, setShowFilters] = useState(false)
  const [importing, setImporting] = useState(false)
  const [exporting, setExporting] = useState(false)
  const filterRef = useRef<HTMLDivElement>(null)

  /* The Filters popover closes on a click outside it or on Escape. */
  useEffect(() => {
    if (!showFilters) return
    const onDown = (e: MouseEvent) => {
      if (!filterRef.current?.contains(e.target as Node)) setShowFilters(false)
    }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setShowFilters(false) }
    document.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [showFilters])

  const rows = useQuery<Customer[]>(
    `crm-customers-${q}-${status}-${renewal}-${managerId}`,
    () =>
      crm.customers({
        q: q.trim() || undefined,
        status: status || undefined,
        renewal: renewal || undefined,
        manager_id: managerId || undefined,
      }),
  )

  // Counters read the unfiltered list, so switching the "renewal due" filter on
  // does not change the number the filter is counting.
  const all = useQuery<Customer[]>('crm-customers-all', () => crm.customers({}))
  /* The server filters by search, status, manager and renewal; the date and
     the popover's fields are applied here to the list it returned, which is
     the whole roster rather than a page of it. */
  const list = (rows.data ?? []).filter((row) =>
    inCreated(row.created_at, created) &&
    (!typeF || row.customer_type === typeF) &&
    (!industryF || row.industry_id === industryF) &&
    (!sourceF || row.source_id === sourceF) &&
    (!stateF || row.state_id === stateF) &&
    (!cityF || row.city_id === cityF))
  const { pageRows, pager } = usePaged(list, `${q}|${status}|${renewal}|${managerId}|${created}|${typeF}|${industryF}|${sourceF}|${stateF}|${cityF}`)
  const moreCount = [status, created, managerId, renewal, typeF, industryF, sourceF, stateF, cityF].filter(Boolean).length
  const filtered = Boolean(q || moreCount)
  const clearAll = () => {
    setQ(''); setStatus(''); setRenewal(''); setManagerId(''); setCreated('')
    setTypeF(''); setIndustryF(''); setSourceF(''); setStateF(''); setCityF('')
  }

  const CUSTOMER_EXPORT: Array<[string, (c: Customer) => string]> = [
    ['Customer ID', (c) => c.code], ['Name', (c) => c.name], ['Company', (c) => c.company ?? ''],
    ['Mobile', (c) => c.mobile], ['Email', (c) => c.email ?? ''], ['Type', (c) => c.customer_type ?? ''],
    ['Industry', (c) => c.industry_name ?? ''], ['Source', (c) => c.source_name ?? ''],
    ['City', (c) => c.city_name ?? ''], ['State', (c) => c.state_name ?? ''],
    ['Manager', (c) => c.manager_name ?? ''], ['Status', (c) => c.status],
    ['Plan', (c) => c.primary_plan?.product_name ?? ''], ['Renewal', (c) => c.primary_plan?.renewal_on ?? ''],
    ['Added', (c) => c.created_at.slice(0, 10)],
  ]
  async function exportCsv(picked: string[]) {
    const cols = picked.map((h) => CUSTOMER_EXPORT.find(([label]) => label === h)).filter((c): c is [string, (c: Customer) => string] => Boolean(c))
    const esc = (v: string) => `"${v.replace(/"/g, '""')}"`
    const text = [cols.map(([h]) => esc(h)).join(','), ...list.map((c) => cols.map(([, f]) => esc(f(c))).join(','))].join('\r\n')
    const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `customers-${todayISO()}.csv`
    link.click()
    URL.revokeObjectURL(url)
  }
  const everyone = all.data ?? []
  const dueSoon = everyone.filter(
    (row) =>
      row.primary_plan?.days_to_renewal !== null &&
      row.primary_plan?.days_to_renewal !== undefined &&
      row.primary_plan.days_to_renewal >= 0 &&
      row.primary_plan.days_to_renewal <= 30,
  ).length
  const expired = everyone.filter(
    (row) =>
      row.primary_plan?.days_to_renewal !== null &&
      row.primary_plan?.days_to_renewal !== undefined &&
      row.primary_plan.days_to_renewal < 0,
  ).length

  const [deleting, setDeleting] = useState<{ id: string; name: string; code: string } | null>(null)
  const closeProfile = () => {
    setOpenId(null)
    setStartWith(null)
    if (params.get('open')) setParams({}, { replace: true })
  }
  const deleteDialog = deleting && (
    <div className="crm">
      <DeleteCustomerDialog target={deleting} onClose={() => setDeleting(null)}
        onDeleted={() => {
          if (openId === deleting.id) closeProfile()
          setDeleting(null); setRowError(null); rows.reload(); all.reload()
        }} />
    </div>
  )
  if (openId && startWith === 'details') {
    return (
      <>
        <CustomerProfile key={openId} customerId={openId} start={null} onBack={closeProfile}
          onChanged={() => { rows.reload(); all.reload() }} onDelete={(c) => setDeleting({ id: c.id, name: c.name, code: c.code })} />
        {deleteDialog}
      </>
    )
  }
  const profile = openId ? (
    <CustomerProfile key={openId} headless customerId={openId} start={startWith} onBack={closeProfile}
      onChanged={() => { rows.reload(); all.reload() }} onDelete={() => undefined} />
  ) : null

  if (rows.error && !rows.data) {
    return (
      <CrmPage title="My Customers">
        <ErrorNote>{crmError(rows.cause, 'Could not load your customers')}</ErrorNote>
      </CrmPage>
    )
  }

  const active = everyone.filter((row) => row.status === 'active').length
  const types = [...new Set(everyone.map((row) => row.customer_type).filter((t): t is string => Boolean(t)))].sort()
  const onHold = everyone.filter((row) => row.status === 'on_hold').length

  // The HR Dashboard's KPI cards. Renewal and expiry only turn amber or red
  // when there is something to act on — a red zero is an alarm about nothing.
  const kpis: Array<{ label: string; value: number; hint: string; tone: string; icon: ReactNode; pick?: () => void }> = [
    { label: 'Customers', value: everyone.length, hint: 'Everyone who bought', tone: 'brand', icon: <IconUsers size={16} />,
      pick: () => { setStatus(''); setRenewal('') } },
    { label: 'Active', value: active, hint: everyone.length ? `${Math.round((active / everyone.length) * 100)}% of customers` : 'No customers yet',
      tone: 'good', icon: <IconCheck size={16} />, pick: () => { setStatus('active'); setRenewal('') } },
    { label: 'Renewal due', value: dueSoon, hint: dueSoon ? 'Within 30 days' : 'Nothing lapsing', tone: dueSoon > 0 ? 'warn' : 'idle',
      icon: <IconClock size={16} />, pick: () => { setStatus(''); setRenewal('due') } },
    { label: 'Expired', value: expired, hint: expired ? 'Renewal date passed' : 'All plans current', tone: expired > 0 ? 'bad' : 'idle',
      icon: <IconAlert size={16} />, pick: () => { setStatus(''); setRenewal('expired') } },
    { label: 'On hold', value: onHold, hint: 'Paused accounts', tone: 'idle', icon: <IconReturn size={16} />,
      pick: () => { setStatus('on_hold'); setRenewal('') } },
  ]

  return (
    <div className="crm hrd">
      {/* Each card is also a filter: a number you can click straight into. */}
      <div className="hrd-kpis erd-kpis" role="group" aria-label="Customer summary">
        {kpis.map((k) => (
          <button key={k.label} type="button" className={`hrd-kpi tone-${k.tone} cu-kpi`} onClick={k.pick}>
            <span className="hrd-kpi-top">
              <span className="hrd-kpi-label">{k.label}</span>
              <span className="hrd-kpi-icon" aria-hidden>{k.icon}</span>
            </span>
            <span className="hrd-kpi-value">{k.value}</span>
            <span className="hrd-kpi-hint">{k.hint}</span>
          </button>
        ))}
      </div>

      {/* One toolbar: search and the everyday filters, the rest behind
          Filters, then export, import and Add Customer. */}
      <div className="crm-bar ml-toolbar cu-toolbar">
        <div className="crm-search">
          <IconSearch size={15} />
          <input
            type="search"
            value={q}
            onChange={(event) => setQ(event.target.value)}
            placeholder="Search ID, name, company, mobile, email…"
            aria-label="Search customers"
          />
        </div>

        <div className="ml-filter" ref={filterRef}>
          <button
            className={`crm-tab ml-filter-btn${moreCount ? ' is-active' : ''}${showFilters ? ' is-open' : ''}`}
            onClick={() => setShowFilters((open) => !open)}
            aria-expanded={showFilters}
            aria-haspopup="dialog"
          >
            <IconFilter size={14} /> Filters
            {moreCount > 0 && <span className="ml-filter-count">{moreCount}</span>}
          </button>
          {showFilters && (
            <div className="ml-pop cu-pop" role="dialog" aria-label="Filter customers">
              <label className="ml-pop-field">
                <span>Status</span>
                <select value={status} onChange={(event) => setStatus(event.target.value)}>
                  <option value="">All statuses</option>
                  <option value="active">Active</option>
                  <option value="on_hold">On hold</option>
                  <option value="expired">Expired</option>
                  <option value="churned">Churned</option>
                </select>
              </label>
              <label className="ml-pop-field">
                <span>Added</span>
                <select value={created} onChange={(event) => setCreated(event.target.value as Created)}>
                  <option value="">All time</option>
                  <option value="today">Today</option>
                  <option value="7d">Last 7 days</option>
                  <option value="30d">Last 30 days</option>
                  <option value="year">This year</option>
                </select>
              </label>
              <label className="ml-pop-field">
                <span>Account manager</span>
                <OwnerSelect value={managerId} onChange={setManagerId} placeholder="All managers" />
              </label>
              <label className="ml-pop-field">
                <span>Renewal</span>
                <select value={renewal} onChange={(event) => setRenewal(event.target.value)}>
                  <option value="">Any renewal</option>
                  <option value="due">Due in 30 days</option>
                  <option value="expired">Renewal passed</option>
                </select>
              </label>
              <label className="ml-pop-field">
                <span>Customer type</span>
                <select value={typeF} onChange={(event) => setTypeF(event.target.value)}>
                  <option value="">All types</option>
                  {types.map((t) => <option key={t} value={t}>{t}</option>)}
                </select>
              </label>
              <label className="ml-pop-field">
                <span>Industry</span>
                <MasterSelect kind="industries" value={industryF} onChange={setIndustryF} placeholder="All industries" />
              </label>
              <label className="ml-pop-field">
                <span>Source</span>
                <MasterSelect kind="sources" value={sourceF} onChange={setSourceF} placeholder="All sources" />
              </label>
              <label className="ml-pop-field">
                <span>State</span>
                <MasterSelect kind="states" value={stateF} placeholder="All states"
                              onChange={(v) => { setStateF(v); setCityF('') }} />
              </label>
              <label className="ml-pop-field">
                <span>City</span>
                <MasterSelect kind="cities" parentId={stateF} value={cityF} onChange={setCityF} placeholder="All cities" />
              </label>
              <button type="button" className="ml-pop-reset" disabled={moreCount === 0}
                      onClick={() => { setStatus(''); setCreated(''); setManagerId(''); setRenewal(''); setTypeF(''); setIndustryF(''); setSourceF(''); setStateF(''); setCityF('') }}>
                Reset filters
              </button>
            </div>
          )}
        </div>

        {filtered && (
          <button className="filter-reset" onClick={clearAll}>
            <IconClose size={13} /> Clear
          </button>
        )}

        <span className="crm-push" />
        <ColumnSettings defs={customerColumns} order={columns.pref.order} hidden={columns.pref.hidden}
                        onSave={columns.save} onReset={columns.reset} />
        <button className="ml-icon-btn" onClick={() => setExporting(true)} disabled={list.length === 0}
                title="Export this view as CSV" aria-label="Export this view as CSV">
          <IconDownload size={15} />
        </button>
        {exporting && (
          <ColumnExport
            title="Export customers"
            columns={CUSTOMER_EXPORT.map(([label]) => label)}
            storageKey="crm-customers"
            count={list.length}
            format="CSV"
            onDownload={exportCsv}
            onClose={() => setExporting(false)}
          />
        )}
        <button className="ml-icon-btn" onClick={() => setImporting(true)}
                title="Import customers from a file" aria-label="Import customers from a file">
          <IconUpload size={15} />
        </button>
        <button className="btn btn-primary ml-add" onClick={() => setAdding(true)}>
          <IconPlus size={14} /> Add Customer
        </button>
      </div>

      {rowError && (
        <div style={{ marginBottom: 12 }}>
          <ErrorNote>{rowError}</ErrorNote>
        </div>
      )}

      <section className="hrd-panel" style={{ opacity: rows.refetching ? 0.6 : 1 }}>
        {list.length === 0 ? (
          rows.loading ? (
            <Loading />
          ) : (
            <EmptyState
              icon={<IconUsers size={22} />}
              title="No customers yet"
              body="Convert a lead once they buy, or add an existing account by hand. Everything else in the CRM — visits, support calls, renewals — hangs off a customer record."
              action={
                <button className="btn btn-primary" onClick={() => setAdding(true)}>
                  Add the first customer
                </button>
              }
            />
          )
        ) : (
          <>
            <div className="table-wrap">
              <table className="crm-table-wide">
                <thead>
                  <tr>
                    {(columns.visible as CustomerColumn[]).map((col) => (
                      <th key={col.key}>{col.label}</th>
                    ))}
                    <th style={{ textAlign: 'right' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {pageRows.map((row) => (
                    <tr key={row.id}>
                      {(columns.visible as CustomerColumn[]).map((col) => (
                        <td key={col.key} className={col.className}>{col.td(row, { open: (id: string) => { setStartWith('details'); setOpenId(id) } })}</td>
                      ))}
                      <td>
                        <div className="crm-row-actions">
                          <RowMenu vertical label={`More actions for ${row.name}`} items={[
                            { label: 'Details', icon: <IconSheet size={14} />, onClick: () => { setStartWith('details'); setOpenId(row.id) } },
                            { label: 'Edit', icon: <IconEdit size={14} />, onClick: () => { setStartWith('edit'); setOpenId(row.id) } },
                            { label: 'Add Item', icon: <IconPlus size={14} />, onClick: () => { setStartWith('item'); setOpenId(row.id) } },
                            { label: 'Add Follow-up', icon: <IconCalendar size={14} />, onClick: () => { setStartWith('followup'); setOpenId(row.id) } },
                            { label: 'New quotation', icon: <IconSheet size={14} />, onClick: () => navigate(`/crm/quotations/new?customer=${row.id}`) },
                            { label: 'Support desk', icon: <IconUsers size={14} />, onClick: () => navigate('/crm/support') },
                            { label: 'Delete', icon: <IconTrash size={14} />, danger: true, onClick: () => setDeleting({ id: row.id, name: row.name, code: row.code }) },
                          ]} />
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager pager={pager} noun="customer" />
          </>
        )}
      </section>

      {profile}
      {deleteDialog}

      {importing && (
        <ImportCustomersDialog
          onClose={() => setImporting(false)}
          onDone={() => { rows.reload(); all.reload() }}
        />
      )}
      {adding && (
        <CustomerForm
          onClose={() => setAdding(false)}
          onSaved={(created) => {
            setAdding(false)
            rows.reload()
            all.reload()
            // Straight into the record, because the next thing anybody does
            // after creating a customer is say what they bought.
            setStartWith('item')
            setOpenId(created.id)
          }}
        />
      )}

    </div>
  )
}

/* --------------------------------------------------------------- delete --- */

function DeleteCustomerDialog({ target, onClose, onDeleted }: {
  target: { id: string; name: string; code: string }
  onClose: () => void
  onDeleted: () => void
}) {
  const detail = useQuery<CustomerDetail>(`crm-customer-${target.id}`, () => crm.customer(target.id))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const d = detail.data
  const count = (n: number | undefined, one: string, many: string) =>
    d ? `${n ?? 0} ${(n ?? 0) === 1 ? one : many}` : '…'
  const lines: Array<[ReactNode, string]> = [
    [<IconBriefcase size={14} />, count(d?.plans.length, 'item / service', 'items / services')],
    [<IconCalendar size={14} />, count(d?.follow_ups?.length, 'follow-up', 'follow-ups')],
    [<IconPin size={14} />, count(d?.visits.length, 'visit', 'visits')],
    [<IconPhone size={14} />, count(d?.interactions.length, 'support call', 'support calls')],
  ]
  async function run() {
    setBusy(true); setError(null)
    try {
      await crm.deleteCustomer(target.id)
      onDeleted()
    } catch (err) {
      setError(crmError(err, 'That customer could not be deleted'))
      setBusy(false)
    }
  }
  return (
    <Dialog narrow title="Delete this customer?" onClose={busy ? () => undefined : onClose} footer={
      <>
        <span className="crm-push" />
        <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="button" className="btn btn-danger" onClick={() => void run()} disabled={busy}>
          <IconTrash size={14} /> {busy ? 'Deleting…' : 'Delete customer'}
        </button>
      </>
    }>
      <div className="cdel">
        <div className="cdel-who">
          <span className="cdel-ic" aria-hidden><IconAlert size={18} /></span>
          <div>
            <b>{target.name}</b>
            {target.code && <small className="crm-code">{target.code}</small>}
          </div>
        </div>
        <p className="cdel-lead">This customer will be deleted along with:</p>
        <ul className="cdel-list">
          {lines.map(([icon, text], i) => <li key={i}>{icon}{text}</li>)}
        </ul>
        <p className="cdel-warn">This cannot be undone.</p>
        {error && <ErrorNote>{error}</ErrorNote>}
      </div>
    </Dialog>
  )
}

/* -------------------------------------------------------------- profile --- */

const fmtDate = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '—')
const fmtDateTime = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—'

function CpCard({ title, icon, badge, action, children, bare }: {
  title: string; icon?: ReactNode; badge?: ReactNode; action?: ReactNode; children: ReactNode; bare?: boolean
}) {
  if (bare) return <>{children}</>
  return (
    <section className="card ldp-card cp-card">
      <div className="ldp-card-head">
        {icon && <span className="ldp-card-icon" aria-hidden>{icon}</span>}
        <h2 className="ldp-card-title">{title}</h2>
        {badge}
        {action && <div className="ldp-card-action cp-actions">{action}</div>}
      </div>
      {children}
    </section>
  )
}

function CpEmpty({ icon, title, body }: { icon: ReactNode; title: string; body: string }) {
  return (
    <div className="cp-empty">
      <span aria-hidden>{icon}</span>
      <b>{title}</b>
      <p>{body}</p>
    </div>
  )
}

/** A customer, opened from My Customers: who they are, what they hold, and
 *  every call, follow-up, visit and quotation — one page, newest first. */
/** Renders the popups inside the CRM scope, and calls onBack once they have all been closed. */
function HeadlessGate({ open, started, onBack, children }: { open: boolean; started: boolean; onBack: () => void; children: ReactNode }) {
  useEffect(() => { if (started && !open) onBack() }, [started, open])  // eslint-disable-line react-hooks/exhaustive-deps
  return <div className="crm ldp cp">{children}</div>
}

type StartAction = 'details' | 'edit' | 'item' | 'followup' | null

function CustomerProfile({ customerId, start, headless, onBack, onChanged, onDelete }: {
  customerId: string
  start?: StartAction
  /** No page of its own: only the popups, over whatever page called it. Closing the last one calls onBack. */
  headless?: boolean
  onBack: () => void
  onChanged: () => void
  onDelete: (c: CustomerDetail) => void
}) {
  const navigate = useNavigate()
  const detail = useQuery<CustomerDetail>(`crm-customer-${customerId}`, () => crm.customer(customerId))
  const [planEditing, setPlanEditing] = useState<CustomerPlan | null>(null)
  const [addingPlan, setAddingPlan] = useState(false)
  const [booking, setBooking] = useState(false)
  const started = useRef(false)
  const [opened, setOpened] = useState(false)
  useEffect(() => {
    if (started.current || !detail.data) return
    started.current = true
    if (!start) { if (headless) onBack(); return }
    setOpened(true)
    if (start === 'edit') setEditing(true)
    else if (start === 'item') setAddingPlan(true)
    else if (start === 'followup') setBooking(true)
  }, [start, detail.data])
  const [editing, setEditing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const c = detail.data
  const reload = () => { detail.reload(); onChanged() }

  async function act(fn: () => Promise<unknown>, fail: string) {
    setError(null)
    try {
      await fn()
      reload()
    } catch (err) {
      setError(crmError(err, fail))
    }
  }

  if (!c) {
    if (headless) return null
    return (
      <div className="crm ldp cp">
        <button type="button" className="btn" onClick={onBack}><IconArrowLeft size={15} /> My Customers</button>
        {detail.error ? <ErrorNote>{detail.error}</ErrorNote> : <Loading />}
      </div>
    )
  }

  // An API that predates these lists sends none — show them as empty.
  const followUps = c.follow_ups ?? []
  const quotations = c.quotations ?? []
  const openFollowUps = followUps.filter((f) => f.status === 'pending')

  const dialogs = (
    <>
      {(addingPlan || planEditing) && (
        <PlanForm customerId={c.id} plan={planEditing}
          onClose={() => { setAddingPlan(false); setPlanEditing(null) }}
          onSaved={() => { setAddingPlan(false); setPlanEditing(null); reload() }} />
      )}
      {editing && (
        <CustomerForm customer={c} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); reload() }} />
      )}
      {booking && <BookFollowUp customerId={c.id} onClose={() => setBooking(false)} onSaved={() => { setBooking(false); reload() }} />}
    </>
  )

  /* Headless: the popups alone. When the last one is closed the caller is told, so the list is simply what is left. */
  if (headless) return <HeadlessGate open={opened && (editing || addingPlan || planEditing !== null || booking)} started={opened} onBack={onBack}>{dialogs}</HeadlessGate>

  return (
    <div className="crm ldp cp">
      <header className="cp-head">
        <button type="button" className="cp-back" onClick={onBack}><IconArrowLeft size={15} /> My Customers</button>
        <span className="cp-sep" aria-hidden />
        <h1 className="cp-name">{c.name}</h1>
        <StateText value={c.status} />
        {c.converted_from_lead_id && (
          <button type="button" className="cp-lead" onClick={() => navigate(`/crm/leads/${c.converted_from_lead_id}`)}>
            <IconReturn size={13} /> Converted from lead
          </button>
        )}
        <span className="cp-gap" />
        <button type="button" className="btn" onClick={() => setEditing(true)}><IconEdit size={14} /> Edit</button>
        <button type="button" className="btn btn-primary" onClick={() => setAddingPlan(true)}><IconPlus size={14} /> Add Item</button>
        <button type="button" className="crm-icon-btn crm-icon-danger" title="Delete customer" aria-label={`Delete ${c.name}`} onClick={() => onDelete(c)}>
          <IconTrash size={15} />
        </button>
      </header>
      {error && <div className="cp-error"><ErrorNote>{error}</ErrorNote></div>}

      <div className="cp-stack">
        <CpCard title="Customer details">
          <div className="cp-info">
            {([
              [<IconSheet size={14} />, 'Customer ID', c.code, true],
              [<IconPhone size={14} />, 'Mobile', c.mobile, true],
              [<IconPhone size={14} />, 'WhatsApp', c.whatsapp ?? c.mobile, true],
              [<IconMail size={14} />, 'Email', c.email],
              [<IconBuilding size={14} />, 'Company', c.company],
              [<IconUser size={14} />, 'Account manager', c.manager_name],
              [<IconCalendar size={14} />, 'Customer since', fmtDate(c.created_at)],
              [<IconUser size={14} />, 'Customer type', c.customer_type],
              [<IconBriefcase size={14} />, 'Industry', c.industry_name],
              [<IconReturn size={14} />, 'Lead source', c.source_name],
              [<IconSheet size={14} />, 'GSTIN', c.gstin, true],
              [<IconPin size={14} />, 'Location', [c.city_name, c.state_name, c.pincode].filter(Boolean).join(', ')],
              [<IconPin size={14} />, 'Address', c.address, false, true],
              [<IconSheet size={14} />, 'Notes', c.notes, false, true],
            ] as Array<[ReactNode, string, ReactNode, boolean?, boolean?]>).map(([icon, label, value, mono, wide]) => (
              <div key={label} className={`cp-info-item${wide ? ' is-wide' : ''}`}>
                <span className="cp-info-label">{icon}{label}</span>
                <div className={mono ? 'cp-mono' : undefined}>{value === null || value === undefined || value === '' ? '—' : value}</div>
              </div>
            ))}
          </div>
        </CpCard>
        <CpCard title="Items" action={<button type="button" className="btn" onClick={() => setAddingPlan(true)}><IconPlus size={14} /> Add Item</button>} badge={<span className="cp-count">{c.plans.length ? c.plans.length : 'none yet'}</span>}>
          {c.plans.length === 0 ? (
            <CpEmpty icon={<IconBriefcase size={22} />} title="Nothing assigned yet"
              body="Add an item from your Items master to start the renewal clock." />
          ) : (
            <div className="table-wrap"><table className="cp-table">
              <thead><tr><th>Item</th><th>Period</th><th>Renewal</th><th className="crm-num">Amount</th><th>Payment</th><th className="cp-c-act" /></tr></thead>
              <tbody>{c.plans.map((plan) => (
                <tr key={plan.id}>
                  <td className="crm-strong">{plan.product_name}</td>
                  <td className="crm-sub">{fmtDate(plan.start_on)} → {plan.end_on ? fmtDate(plan.end_on) : 'Perpetual'}</td>
                  <td className={plan.days_to_renewal !== null && plan.days_to_renewal < 0 ? 'crm-due-over' : plan.days_to_renewal !== null && plan.days_to_renewal <= 30 ? 'crm-due-today' : ''}>
                    {plan.days_to_renewal !== null ? inDays(plan.days_to_renewal) : '—'}
                  </td>
                  <td className="crm-num">{rupees(plan.amount)}</td>
                  <td><StateText value={plan.payment_status} /></td>
                  <td className="cp-c-act">
                    <div className="crm-row-actions">
                      <button type="button" className="crm-icon-btn" title="Edit" aria-label="Edit item" onClick={() => setPlanEditing(plan)}><IconEdit size={14} /></button>
                      <button type="button" className="crm-icon-btn crm-icon-danger" title="Remove" aria-label="Remove plan"
                        onClick={() => { if (window.confirm(`Remove ${plan.product_name} from ${c.name}?`)) void act(() => crm.deletePlan(plan.id), 'That plan could not be removed') }}>
                        <IconTrash size={14} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
        </CpCard>
        <CpCard title="Support History" action={<button type="button" className="btn" onClick={() => navigate('/crm/support')}><IconUsers size={14} /> Support desk</button>} badge={<span className="cp-count">{c.interactions.length}</span>}>
          {c.interactions.length === 0 ? (
            <CpEmpty icon={<IconPhone size={22} />} title="No calls logged yet" body="Calls logged on the Support desk for this customer appear here." />
          ) : (
            <div className="table-wrap"><table className="cp-table">
              <thead><tr><th>Logged</th><th>Ticket</th><th>Direction</th><th>Disposition</th><th>Remarks</th><th>Status</th><th>Handled by</th><th>Follow-up</th></tr></thead>
              <tbody>{c.interactions.map((i) => (
                <tr key={i.id}>
                  <td className="cp-nowrap">{fmtDateTime(i.created_at)}</td>
                  <td className="cp-mono crm-strong">{i.ticket_no}</td>
                  <td><span className={`cp-pill is-${i.direction}`}>{i.direction === 'inbound' ? 'Inbound' : 'Outbound'}</span></td>
                  <td>{i.disposition_name ? <span className="cp-pill is-disp">{i.disposition_name}</span> : <span className="crm-muted">—</span>}</td>
                  <td className="cp-remarks">{i.remarks || <span className="crm-muted">—</span>}</td>
                  <td><span className={`cp-pill is-${i.status}`}>{i.status === 'open' ? 'Open' : 'Closed'}</span></td>
                  <td>{i.staff_name ?? <span className="crm-muted">—</span>}</td>
                  <td className="cp-nowrap">{i.follow_up_due_at ? fmtDateTime(i.follow_up_due_at) : <span className="crm-muted">—</span>}</td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
        </CpCard>
        <CpCard title="Follow-up History" action={<><button type="button" className="btn" onClick={() => navigate('/crm/follow-ups')}><IconCalendar size={14} /> All follow-ups</button><button type="button" className="btn btn-primary" onClick={() => setBooking(true)}><IconPlus size={14} /> Add</button></>} badge={openFollowUps.length > 0 ? <span className="cp-count is-warn">{openFollowUps.length} open</span> : undefined}>
          {followUps.length === 0 ? (
            <CpEmpty icon={<IconCalendar size={22} />} title="No follow-ups yet" body="Book one with Add — it lands on the owner's follow-up list." />
          ) : (
            <ul className="cp-fu">
              {followUps.map((f) => (
                <li key={f.id} className={`is-${f.status}`}>
                  <div className="cp-fu-main">
                    <div className="cp-fu-top">
                      <b className={f.is_overdue && f.status === 'pending' ? 'cp-over' : ''}>
                        {f.is_overdue && f.status === 'pending' ? 'Overdue · ' : ''}{fmtDateTime(f.due_at)}
                      </b>
                      <span className={`cp-pill is-fu-${f.status}`}>{f.status === 'pending' ? 'Pending' : f.status === 'done' ? 'Done' : 'Cancelled'}</span>
                    </div>
                    {f.purpose && <span className="cp-fu-purpose">{f.purpose}</span>}
                    {(f.outcome || f.notes) && <span className="cp-fu-notes">{f.outcome ?? f.notes}</span>}
                    <small>{f.owner_name ?? 'Unassigned'}{f.completed_at ? ` · done ${fmtDateTime(f.completed_at)}` : ''}</small>
                  </div>
                  <div className="crm-row-actions">
                    {f.status === 'pending' && (
                      <button type="button" className="crm-icon-btn cp-ok" title="Mark done" aria-label="Mark follow-up done"
                        onClick={() => void act(() => crm.completeFollowUp(f.id, {}), 'That follow-up could not be closed')}><IconCheck size={14} /></button>
                    )}
                    <button type="button" className="crm-icon-btn crm-icon-danger" title="Delete" aria-label="Delete follow-up"
                      onClick={() => { if (window.confirm('Delete this follow-up?')) void act(() => crm.deleteFollowUp(f.id), 'That follow-up could not be deleted') }}>
                      <IconTrash size={14} />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CpCard>
        <CpCard title="Visit History" action={<button type="button" className="btn" onClick={() => navigate('/crm/visits')}><IconPin size={14} /> All visits</button>} badge={c.visits.length ? <span className="cp-count">{c.visits.length}</span> : undefined}>
          {c.visits.length === 0 ? (
            <CpEmpty icon={<IconPin size={22} />} title="No visits recorded yet" body="Book one from My Visits and it appears here with its start and end confirmation." />
          ) : (
            <div className="table-wrap"><table className="cp-table">
              <thead><tr><th>Visit</th><th>Scheduled</th><th>Type</th><th>Purpose</th><th>Assigned to</th><th>Status</th><th>Outcome</th></tr></thead>
              <tbody>{c.visits.map((v) => (
                <tr key={v.id}>
                  <td className="cp-mono crm-strong">{v.visit_no}</td>
                  <td className="cp-nowrap">{fmtDateTime(v.scheduled_at)}</td>
                  <td>{v.visit_type_name ?? <span className="crm-muted">—</span>}</td>
                  <td className="cp-remarks">{v.purpose ?? <span className="crm-muted">—</span>}</td>
                  <td>{v.employee_name ?? <span className="crm-muted">—</span>}</td>
                  <td><StateText value={v.status} /></td>
                  <td className="cp-remarks">{v.outcome ?? <span className="crm-muted">—</span>}</td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
        </CpCard>
        <CpCard title="Quotations" action={<button type="button" className="btn btn-primary" onClick={() => navigate(`/crm/quotations/new?customer=${c.id}`)}><IconPlus size={14} /> New quotation</button>} icon={<IconSheet size={16} />} badge={quotations.length ? <span className="cp-count">{quotations.length}</span> : undefined}>
          {quotations.length === 0 ? (
            <CpEmpty icon={<IconSheet size={22} />} title="No quotations yet" body="Raise one with New quotation — the customer's details come across on their own." />
          ) : (
            <div className="table-wrap"><table className="cp-table">
              <thead><tr><th>Quotation</th><th>Date</th><th>Valid until</th><th className="crm-num">Amount</th><th>Status</th><th>Prepared by</th></tr></thead>
              <tbody>{quotations.map((q) => (
                <tr key={q.id} className="cp-link-row" onClick={() => navigate(`/crm/quotations/${q.id}`)}>
                  <td className="cp-mono crm-strong">{q.number ?? 'Draft'}</td>
                  <td>{fmtDate(q.quote_date)}</td>
                  <td>{fmtDate(q.valid_until)}</td>
                  <td className="crm-num crm-strong">{rupees(q.grand_total)}</td>
                  <td><StateText value={q.status} /></td>
                  <td>{q.created_by_name ?? <span className="crm-muted">—</span>}</td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
        </CpCard>
      </div>

      {dialogs}
    </div>
  )
}

/** Book a follow-up against the customer — the same booking a lead page makes. */
function BookFollowUp({ customerId, onClose, onSaved }: { customerId: string; onClose: () => void; onSaved: () => void }) {
  const [date, setDate] = useState(todayISO())
  const [time, setTime] = useState('10:00')
  const [purpose, setPurpose] = useState('')
  const [notes, setNotes] = useState('')
  const [ownerId, setOwnerId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function save() {
    setBusy(true)
    setError(null)
    try {
      await crm.createFollowUp({
        customer_id: customerId, due_at: localToISO(`${date}T${time || '10:00'}`),
        purpose: purpose.trim() || null, notes: notes.trim() || null, owner_id: ownerId || null,
      })
      onSaved()
    } catch (err) {
      setError(crmError(err, 'That follow-up could not be booked'))
      setBusy(false)
    }
  }
  return (
    <Dialog title="Add follow-up" onClose={onClose} footer={
      <>
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" disabled={busy || !date} onClick={() => void save()}>{busy ? 'Booking…' : 'Book follow-up'}</button>
      </>
    }>
      <div className="ldp-form">
        {error && <ErrorNote>{error}</ErrorNote>}
        <div className="ldp-two">
          <label className="ldp-field"><span>Date</span><input type="date" value={date} min={todayISO()} onChange={(e) => setDate(e.target.value)} /></label>
          <label className="ldp-field"><span>Time</span><input type="time" value={time} onChange={(e) => setTime(e.target.value)} /></label>
        </div>
        <label className="ldp-field"><span>Purpose</span>
          <input value={purpose} maxLength={300} onChange={(e) => setPurpose(e.target.value)} placeholder="Renewal call, update call, payment reminder…" /></label>
        <label className="ldp-field"><span>Remarks</span>
          <textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="What's the plan for this follow-up?" /></label>
        <label className="ldp-field"><span>Assign to</span>
          <OwnerSelect ownOnly value={ownerId} onChange={setOwnerId} placeholder="Whoever manages the customer" /></label>
      </div>
    </Dialog>
  )
}

/* ------------------------------------------------------------------- form --- */

function CustomerForm({
  customer,
  onClose,
  onSaved,
  extras,
  page,
}: {
  customer?: Customer
  onClose: () => void
  onSaved: (row: Customer) => void
  /** Shown beside the fields when editing: the customer's plans and calls. */
  extras?: ReactNode
  /** Editing opens as a full page rather than a dialog. */
  page?: boolean
}) {
  const [code, setCode] = useState(customer?.code ?? '')
  const [name, setName] = useState(customer?.name ?? '')
  const [company, setCompany] = useState(customer?.company ?? '')
  const [mobile, setMobile] = useState(customer?.mobile ?? '')
  const [sameNumber, setSameNumber] = useState(
    customer ? (customer.whatsapp ?? customer.mobile) === customer.mobile : true,
  )
  const [whatsapp, setWhatsapp] = useState(customer?.whatsapp ?? '')
  const [email, setEmail] = useState(customer?.email ?? '')
  const [type, setType] = useState(customer?.customer_type ?? '')
  const [industryId, setIndustryId] = useState(customer?.industry_id ?? '')
  const [sourceId, setSourceId] = useState(customer?.source_id ?? '')
  const [gstin, setGstin] = useState(customer?.gstin ?? '')
  const [countryId, setCountryId] = useState(customer?.country_id ?? '')
  const [stateId, setStateId] = useState(customer?.state_id ?? '')
  const [cityId, setCityId] = useState(customer?.city_id ?? '')
  const [pincode, setPincode] = useState(customer?.pincode ?? '')
  const [address, setAddress] = useState(customer?.address ?? '')
  const [managerId, setManagerId] = useState(customer?.manager_id ?? '')
  const mayReassign = useMayAssignCustomers()
  // Without the reassign right (CRM Setting > Customer Access) the account stays where it is, or with the person adding it.
  const pickManager = (v: string) => {
    const keepsIt = v === managerId || (!customer && (v === '' || v === me?.id))
    if (!mayReassign && !keepsIt) {
      showNoAssign('customer')
      return
    }
    setManagerId(v)
  }
  const { user: me } = useAuth()
  const [status, setStatus] = useState(customer?.status ?? 'active')
  const [notes, setNotes] = useState(customer?.notes ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const countries = useQuery('crm-countries', () => crm.masters('countries'))
  useEffect(() => {
    if (!countryId && countries.data?.length) setCountryId(countries.data[0].id)
  }, [countries.data, countryId])

  async function save() {
    setBusy(true)
    setError(null)
    const body = {
      code: code || null,
      name,
      company: company || null,
      mobile,
      whatsapp: sameNumber ? mobile : whatsapp || null,
      email: email || null,
      customer_type: type || null,
      industry_id: industryId || null,
      source_id: sourceId || null,
      gstin: gstin || null,
      country_id: countryId || null,
      state_id: stateId || null,
      city_id: cityId || null,
      pincode: pincode || null,
      address: address || null,
      manager_id: managerId || null,
      status,
      notes: notes.trim() || null,
    }
    try {
      const saved = customer
        ? await crm.patchCustomer(customer.id, body)
        : await crm.createCustomer(body)
      onSaved(saved)
    } catch (err) {
      setError(crmError(err, 'That customer could not be saved'))
      setBusy(false)
    }
  }

  // Checked as the person types, shown once they have left the field.
  const [touched, setTouched] = useState<Record<string, boolean>>({})
  const touch = (key: string) => () => setTouched((t) => ({ ...t, [key]: true }))
  const phoneBad = (s: string) => {
    if (s.trim() === '') return false
    let d = s.replace(/[\s-]/g, '')
    if (!/^\+?\d+$/.test(d)) return true
    if (d.startsWith('+91')) d = d.slice(3)
    else if (d.length === 12 && d.startsWith('91')) d = d.slice(2)
    return !/^\d{10}$/.test(d)
  }
  const mobileBad = phoneBad(mobile)
  const whatsappBad = !sameNumber && phoneBad(whatsapp)
  const emailBad = email.trim() !== '' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
  const gstinBad = gstin.trim() !== '' && !/^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/.test(gstin.trim())
  const pincodeBad = pincode.trim() !== '' && !/^\d{6}$/.test(pincode.trim())
  /* What this person has chosen to show, require or hide on the form. */
  const fields = useFieldModes('customer-form', CUSTOMER_FIELDS)
  const fm = fields.mode
  const rq = (key: string) => fm(key) === 'mandatory'
  const emptyField: Record<string, boolean> = {
    company: company.trim() === '', code: code.trim() === '', type: !type, email: email.trim() === '',
    whatsapp: !sameNumber && whatsapp.trim() === '', industry: !industryId, source: !sourceId,
    manager: !managerId, gstin: gstin.trim() === '', country: !countryId, state: !stateId, city: !cityId,
    pincode: pincode.trim() === '', address: address.trim() === '', notes: notes.trim() === '',
  }
  const missing = Object.keys(emptyField).some((k) => fm(k) === 'mandatory' && emptyField[k])
  const ready = name.trim() !== '' && mobile.trim() !== '' && !missing
    && !mobileBad && !whatsappBad && !emailBad && !gstinBad && !pincodeBad

  /* Adding and editing both go over steps; the full-page editor stays on one page. */
  const stepped = !page
  const [step, setStep] = useState(0)
  const miss = (keys: string[]) => keys.some((k) => fm(k) === 'mandatory' && emptyField[k])
  const stepOk = [
    name.trim() !== '' && !miss(['company', 'code', 'type', 'manager']),
    mobile.trim() !== '' && !mobileBad && !whatsappBad && !emailBad && !miss(['email', 'whatsapp']),
    !gstinBad && !miss(['industry', 'source', 'gstin']),
    !pincodeBad && !miss(['country', 'state', 'city', 'pincode', 'address']),
    !miss(['notes']),
  ]
  const stepNames = ['Customer', 'Contact', 'Business & tax', 'Address', 'Notes']
  const lastStep = stepNames.length - 1
  const goNext = () => {
    if (!stepOk[step]) {
      setTouched((t) => ({ ...t, mobile: true, email: true, whatsapp: true, gstin: true, pincode: true }))
      return
    }
    setStep((n) => Math.min(n + 1, lastStep))
  }
  const stepBlocker = !stepOk[step]
    ? step === 0 ? (name.trim() === '' ? 'Add the customer name' : <>Fill in the fields marked <b className="lf-req">*</b></>)
      : step === 1 ? (mobile.trim() === '' ? 'Add the mobile number' : mobileBad || whatsappBad || emailBad ? 'Check the contact details' : <>Fill in the fields marked <b className="lf-req">*</b></>)
        : step === 3 && pincodeBad ? 'Check the pincode'
          : step === 2 && gstinBad ? 'Check the GSTIN'
            : <>Fill in the fields marked <b className="lf-req">*</b></>
    : null

  /* Every field of the form as an element, so the order a person arranged in
     Settings can place them. A hidden field is nothing at all. */
  const fieldNodes: Record<string, ReactNode> = {
    name: (
          <LfField label="Customer name" required>
            <LfInput icon={<IconUser size={15} />}>
              <input value={name} onChange={(event) => setName(event.target.value)}
                     placeholder="e.g. Rahul Sharma" autoFocus required />
            </LfInput>
          </LfField>
        ),
    company: fm('company') !== 'hide' && (
          <LfField label="Company name" required={rq('company')}>
            <LfInput icon={<IconBriefcase size={15} />}>
              <input value={company} onChange={(event) => setCompany(event.target.value)} placeholder="Company / firm name" />
            </LfInput>
          </LfField>
        ),
    code: fm('code') !== 'hide' && (
          <LfField label="Customer ID" required={rq('code')}
                   hint={customer ? 'Fixed once the customer is created.' : 'Your own reference — generated when left blank.'}>
            <LfInput prefix="#">
              <input value={code} onChange={(event) => setCode(event.target.value)} disabled={Boolean(customer)}
                     placeholder="Auto-generated" />
            </LfInput>
          </LfField>
        ),
    type: fm('type') !== 'hide' && (
          <LfField label="Customer type" required={rq('type')}>
            <select value={type} onChange={(event) => setType(event.target.value)}>
              <option value="">Select type</option>
              {CUSTOMER_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
              {type && !CUSTOMER_TYPES.includes(type) && <option value={type}>{type}</option>}
            </select>
          </LfField>
        ),
    status: fm('status') !== 'hide' && (
          <LfField label="Status" required={rq('status')} wide>
            <div className="lf-pills" role="radiogroup" aria-label="Status">
              {CUSTOMER_STATUSES.map((s) => (
                <button key={s.key} type="button" role="radio" aria-checked={status === s.key}
                        className={`lf-pill tone-${s.tone}${status === s.key ? ' is-on' : ''}`}
                        onClick={() => setStatus(s.key)}>
                  <i aria-hidden /> {s.label}
                </button>
              ))}
            </div>
          </LfField>
        ),
    mobile: (
          <LfField label="Mobile number" required
                   error={touched.mobile && mobileBad ? 'Enter a valid 10-digit mobile number.' : undefined}>
            <LfInput icon={<IconPhone size={15} />} bad={touched.mobile && mobileBad}>
              <input value={mobile} onChange={(event) => setMobile(event.target.value)} onBlur={touch('mobile')}
                     placeholder="98765 43210" inputMode="tel" required />
            </LfInput>
          </LfField>
        ),
    email: fm('email') !== 'hide' && (
          <LfField label="Email" required={rq('email')} error={touched.email && emailBad ? 'That does not look like an email address.' : undefined}>
            <LfInput icon={<IconMail size={15} />} bad={touched.email && emailBad}>
              <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} onBlur={touch('email')}
                     placeholder="name@company.com" />
            </LfInput>
          </LfField>
        ),
    whatsapp: fm('whatsapp') !== 'hide' && (
          <LfField label="WhatsApp number" required={rq('whatsapp')} wide
                   error={touched.whatsapp && whatsappBad ? 'Enter a valid 10-digit mobile number.' : undefined}
                   aside={
                     <label className="lf-switch">
                       <input type="checkbox" checked={sameNumber} onChange={(event) => setSameNumber(event.target.checked)} />
                       <span className="lf-switch-track" aria-hidden><span /></span>
                       Same as mobile
                     </label>
                   }>
            <LfInput icon={<IconPhone size={15} />} bad={touched.whatsapp && whatsappBad}>
              <input value={sameNumber ? mobile : whatsapp} onChange={(event) => setWhatsapp(event.target.value)}
                     onBlur={touch('whatsapp')} disabled={sameNumber} inputMode="tel"
                     placeholder={sameNumber ? 'Uses the mobile number' : 'WhatsApp number'} />
            </LfInput>
          </LfField>
        ),
    industry: fm('industry') !== 'hide' && (
          <LfField label="Industry" required={rq('industry')}>
            <MasterSelect kind="industries" value={industryId} onChange={setIndustryId} placeholder="Select industry" />
          </LfField>
        ),
    source: fm('source') !== 'hide' && (
          <LfField label="Lead source" required={rq('source')}>
            <MasterSelect kind="sources" value={sourceId} onChange={setSourceId} placeholder="Select source" />
          </LfField>
        ),
    manager: fm('manager') !== 'hide' && (
          <LfField label="Account manager" required={rq('manager')} hint={customer ? undefined : 'Left empty, the account is yours.'}>
            {customer && !canAdminister(me) ? (
              /* Only an administrator moves an account; anyone else sees who has it and leaves it there. */
              <OwnerSelect value={managerId} onChange={setManagerId} disabled
                only={customer.manager_id ? { id: customer.manager_id, full_name: customer.manager_name ?? 'Assigned' } : undefined} placeholder="Unassigned" />
            ) : (
              <OwnerSelect ownOnly={!customer} value={managerId} onChange={pickManager} placeholder="You" />
            )}
          </LfField>
        ),
    gstin: fm('gstin') !== 'hide' && (
          <LfField label="GSTIN" required={rq('gstin')}
                   error={touched.gstin && gstinBad ? 'A GSTIN is 15 characters, like 27AAAAA0000A1Z5.' : undefined}
                   hint="Decides the tax treatment on their quotations.">
            <LfInput icon={<IconCard size={15} />} bad={touched.gstin && gstinBad}>
              <input value={gstin} onChange={(event) => setGstin(event.target.value.toUpperCase())} onBlur={touch('gstin')}
                     placeholder="27AAAAA0000A1Z5" maxLength={15} className="lf-mono" />
            </LfInput>
          </LfField>
        ),
    country: fm('country') !== 'hide' && (
          <LfField label="Country" required={rq('country')}>
            <MasterSelect
              kind="countries"
              value={countryId}
              onChange={(next) => {
                setCountryId(next)
                setStateId('')
                setCityId('')
              }}
              placeholder="Select country"
            />
          </LfField>
        ),
    state: fm('state') !== 'hide' && (
          <LfField label="State" required={rq('state')}>
            <MasterSelect
              kind="states"
              value={stateId}
              onChange={(next) => {
                setStateId(next)
                setCityId('')
              }}
              parentId={countryId}
              placeholder="Select state"
            />
          </LfField>
        ),
    city: fm('city') !== 'hide' && (
          <LfField label="City" required={rq('city')} hint={stateId ? undefined : 'Pick a state first.'}>
            <MasterSelect kind="cities" value={cityId} onChange={setCityId} parentId={stateId} placeholder="Select city" />
          </LfField>
        ),
    pincode: fm('pincode') !== 'hide' && (
          <LfField label="Pincode" required={rq('pincode')} error={touched.pincode && pincodeBad ? 'A pincode is 6 digits.' : undefined}>
            <LfInput icon={<IconPin size={15} />} bad={touched.pincode && pincodeBad}>
              <input value={pincode} onChange={(event) => setPincode(event.target.value)} onBlur={touch('pincode')}
                     placeholder="6-digit pincode" inputMode="numeric" maxLength={6} />
            </LfInput>
          </LfField>
        ),
    address: fm('address') !== 'hide' && (
          <LfField label="Address" required={rq('address')} wide>
            <textarea value={address} onChange={(event) => setAddress(event.target.value)} rows={2}
                      placeholder="Building, street, area, landmark" />
          </LfField>
        ),
    notes: fm('notes') !== 'hide' && (
          <LfField label="Notes" wide required={rq('notes')}>
            <textarea value={notes} onChange={(event) => setNotes(event.target.value)} rows={3} maxLength={4000}
                      placeholder="Preferences, history, special terms…" />
          </LfField>
        ),
  }
  const fieldsOf = (section: string) =>
    fields.orderOf(section).map((key) => <Fragment key={key}>{fieldNodes[key]}</Fragment>)

  // Settings sits on the heading of the section on screen, as on the lead form.
  const fieldSettings = (
    <FieldSettings defs={CUSTOMER_FIELDS} sections={CUSTOMER_SECTIONS} modes={fields.modes} order={fields.order}
                   onSave={fields.save} onReset={fields.reset} />
  )
  const form = (
      <form className="lf" id="crm-customer-form" noValidate
            onSubmit={(event) => {
              event.preventDefault()
              if (stepped && step < lastStep) { goNext(); return }
              if (!ready) setTouched((t) => ({ ...t, mobile: true, email: true, whatsapp: true, gstin: true, pincode: true }))
              if (ready && !busy) save()
            }}>
        {error && <ErrorNote>{error}</ErrorNote>}
        {stepped && (
          <ol className="lf-steps" aria-label="Customer steps">
            {stepNames.map((label, i) => (
              <li key={label} className={i === step ? 'is-current' : i < step ? 'is-done' : ''}
                  aria-current={i === step ? 'step' : undefined}>
                <button type="button" disabled={i > step && !stepOk.slice(0, i).every(Boolean)}
                        onClick={() => setStep(i)}>
                  <span className="lf-step-dot">{i < step ? <IconCheck size={12} /> : i + 1}</span>
                  <span className="lf-step-label">{label}</span>
                </button>
              </li>
            ))}
          </ol>
        )}

        {(!stepped || step === 0) && <LfSection icon={<IconBuilding size={16} />} title="Customer" note="Who the account is, and where it stands." action={fieldSettings}>
          {fieldsOf('customer')}
          
          
          
          
          
        </LfSection>}

        {(!stepped || step === 1) && <LfSection icon={<IconPhone size={16} />} title="Contact" note="How the desk and the account manager reach them." action={stepped ? fieldSettings : undefined}>
          {fieldsOf('contact')}
          
          
          
        </LfSection>}

        {(!stepped || step === 2) && <LfSection icon={<IconSheet size={16} />} title="Business & tax" note="Classification, ownership and GST for their quotations." action={stepped ? fieldSettings : undefined}>
          {fieldsOf('business')}
          
          
          
          
        </LfSection>}

        {(!stepped || step === 3) && <LfSection icon={<IconPin size={16} />} title="Address" note="Billing address, and where visits are planned." action={stepped ? fieldSettings : undefined}>
          {fieldsOf('address')}
          
          
          
          
          
        </LfSection>}

        {(!stepped || step === 4) && <LfSection icon={<IconSheet size={16} />} title="Notes" note="Anything the team should know about this account." action={stepped ? fieldSettings : undefined}>
          {customer && (
            <LfField label={customer.converted_from_lead_id ? 'Conversion date' : 'Customer since'}>
              <input value={new Date(customer.created_at).toLocaleDateString('en-IN', { day: '2-digit', month: '2-digit', year: 'numeric' })}
                     readOnly disabled className="lf-readonly" />
            </LfField>
          )}
          
          {fieldsOf('notes')}
        </LfSection>}
        {extras && !page && <div className="lf-extras">{extras}</div>}
      </form>
  )

  if (page && customer) {
    const plan = customer.primary_plan
    return (
      <div className="cup">
        <header className="cup-head">
          <button type="button" className="btn cup-back" onClick={onClose}>
            <IconArrowLeft size={15} /> All customers
          </button>
          <div className="cup-id">
            <Avatar name={name || customer.name} />
            <div>
              <h1>{name || customer.name}</h1>
              <p>
                <span className="crm-code">{customer.code}</span>
                {company && <> · {company}</>}
                {mobile && <> · {mobile}</>}
              </p>
            </div>
            <StateText value={status} />
          </div>
        </header>

        <div className="cup-body">
          <div className="cup-main">{form}</div>
          <aside className="cup-side">
            <section className="cup-card cup-facts">
              <h3>Account summary</h3>
              <dl>
                <div><dt>Customer since</dt><dd>{customer.created_at.slice(0, 10)}</dd></div>
                <div><dt>Account manager</dt><dd>{customer.manager_name ?? 'Unassigned'}</dd></div>
                <div><dt>Current plan</dt><dd>{plan?.product_name ?? 'None yet'}</dd></div>
                <div>
                  <dt>Next renewal</dt>
                  <dd className={plan?.days_to_renewal !== null && plan?.days_to_renewal !== undefined && plan.days_to_renewal < 0 ? 'crm-due-over' : ''}>
                    {plan?.renewal_on ? <>{plan.renewal_on} <small>({inDays(plan.days_to_renewal)})</small></> : '—'}
                  </dd>
                </div>
              </dl>
            </section>
            {extras}
          </aside>
        </div>

        <footer className="cup-foot">
          {missing
            ? <span className="lf-foot-note lf-foot-link">Fill in the fields marked <b className="lf-req">*</b></span>
            : <span className="lf-foot-note"><span className="lf-req">*</span> Required fields</span>}
          {error && <span className="error">{error}</span>}
          <span className="crm-push" />
          <button className="btn" type="button" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary lf-save" type="submit" form="crm-customer-form" disabled={busy || !ready}>
            <IconCheck size={15} /> {busy ? 'Saving…' : 'Save changes'}
          </button>
        </footer>
      </div>
    )
  }

  return (
    <Dialog
      title={customer ? `Edit ${customer.name}` : 'Add new customer'}
      subtitle={customer
        ? <><span className="crm-code">{customer.code}</span> · {customer.mobile}</>
        : 'Products and services are added next, once the customer is saved.'}
      onClose={onClose}
      footer={stepped ? (
        <>
          {stepBlocker
            ? <span className="lf-foot-note lf-foot-link">{stepBlocker}</span>
            : <span className="lf-foot-note"><span className="lf-req">*</span> Required fields</span>}
          {step === 0
            ? <button className="btn" type="button" onClick={onClose}>Cancel</button>
            : <button className="btn" type="button" onClick={() => setStep((n) => n - 1)}>Back</button>}
          {step < lastStep ? (
            <button key="next" className="btn btn-primary lf-save" type="button" onClick={goNext} disabled={!stepOk[step]}>
              Next
            </button>
          ) : (
            <button key="save" className="btn btn-primary lf-save" type="submit" form="crm-customer-form" disabled={busy || !ready}>
              <IconCheck size={15} /> {busy ? 'Saving…' : customer ? 'Save changes' : 'Save customer'}
            </button>
          )}
        </>
      ) : (
        <>
          {missing
            ? <span className="lf-foot-note lf-foot-link">Fill in the fields marked <b className="lf-req">*</b></span>
            : <span className="lf-foot-note"><span className="lf-req">*</span> Required fields</span>}
          <button className="btn" type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary lf-save" type="submit" form="crm-customer-form" disabled={busy || !ready}>
            <IconCheck size={15} /> {busy ? 'Saving…' : customer ? 'Save changes' : 'Save customer'}
          </button>
        </>
      )}
    >
      {form}
    </Dialog>
  )
}

const CUSTOMER_TYPES = ['Enterprise', 'SMB', 'Individual', 'Reseller']

const CUSTOMER_STATUSES: Array<{ key: Customer['status']; label: string; tone: string }> = [
  { key: 'active', label: 'Active', tone: 'good' },
  { key: 'on_hold', label: 'On hold', tone: 'warn' },
  { key: 'expired', label: 'Expired', tone: 'idle' },
  { key: 'churned', label: 'Churned', tone: 'bad' },
]

/* ----------------------------------------------------------------- editor --- */

/** One customer, on one full page: the Edit customer form, and beside it what
 *  they bought and the latest calls. The row's edit icon, its name, a new
 *  customer and a renewal link all open this; there is no separate panel. */
function PlanForm({
  customerId,
  plan,
  onClose,
  onSaved,
}: {
  customerId: string
  plan: CustomerPlan | null
  onClose: () => void
  onSaved: () => void
}) {
  const [productId, setProductId] = useState(plan?.product_id ?? '')
  const [productName, setProductName] = useState(plan?.product_name ?? '')
  const [startOn, setStartOn] = useState(plan?.start_on ?? todayISO())
  const [endOn, setEndOn] = useState(plan?.end_on ?? '')
  const [renewalOn, setRenewalOn] = useState(plan?.renewal_on ?? '')
  const [amount, setAmount] = useState(plan?.amount ?? '')
  /* The amount follows the chosen item's price until the person types their own
     (or, editing a saved plan, keeps what was saved). */
  const [amountTyped, setAmountTyped] = useState(Boolean(plan && Number(plan.amount)))
  const [payment, setPayment] = useState(plan?.payment_status ?? 'pending')
  const [status, setStatus] = useState(plan?.status ?? 'active')
  const [notes, setNotes] = useState(plan?.notes ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function save() {
    setBusy(true)
    setError(null)
    const body = {
      product_id: productId || null,
      // Free text is allowed so a sale can be recorded for something the
      // catalogue has not caught up with — the sale happened either way.
      product_name: productName || null,
      start_on: startOn,
      end_on: endOn || null,
      renewal_on: renewalOn || null,
      amount: amount || '0',
      payment_status: payment,
      status,
      notes: notes || null,
    }
    try {
      if (plan) await crm.updatePlan(plan.id, body)
      else await crm.addPlan(customerId, body)
      onSaved()
    } catch (err) {
      setError(crmError(err, 'That plan could not be saved'))
      setBusy(false)
    }
  }

  return (
    <Dialog
      title={plan ? 'Edit item' : 'Add an item'}
      subtitle="Pick the item they bought, then set the end and renewal dates."
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" onClick={save} disabled={busy}>
            {busy ? 'Saving…' : 'Save item'}
          </button>
        </>
      }
    >
      <div className="crm-form">
        {error && (
          <div className="crm-form-wide">
            <ErrorNote>{error}</ErrorNote>
          </div>
        )}
        <Field label="Item">
          <ItemSelect
            value={productId}
            onChange={setProductId}
            onPick={(item) => {
              // Fill the amount from the item's price unless one was typed.
              if (!amountTyped) setAmount(item ? item.sale_price : '')
            }}
          />
        </Field>

        <Field
          label="Or type what they bought"
          hint="Used when it is not in Items yet."
        >
          <input
            value={productName}
            onChange={(event) => setProductName(event.target.value)}
            placeholder="Product name as it should read"
          />
        </Field>

        <Field label="Starts on">
          <input type="date" value={startOn} onChange={(event) => setStartOn(event.target.value)} />
        </Field>
        <Field label="Ends on">
          <input type="date" value={endOn} onChange={(event) => setEndOn(event.target.value)} />
        </Field>

        <Field label="Renewal date" hint="Type it. Defaults to the end date.">
          <input type="date" value={renewalOn} onChange={(event) => setRenewalOn(event.target.value)} />
        </Field>
        <Field label="Amount">
          <input
            value={amount}
            onChange={(event) => { setAmount(event.target.value); setAmountTyped(event.target.value !== '') }}
            type="number" data-spin min={0} step="any"
            placeholder="0.00"
          />
        </Field>

        <Field label="Payment">
          <select value={payment} onChange={(event) => setPayment(event.target.value as typeof payment)}>
            <option value="pending">Pending</option>
            <option value="partial">Partial</option>
            <option value="paid">Paid</option>
          </select>
        </Field>
        <Field label="Status">
          <select value={status} onChange={(event) => setStatus(event.target.value as typeof status)}>
            <option value="active">Active</option>
            <option value="expired">Expired</option>
            <option value="cancelled">Cancelled</option>
          </select>
        </Field>

        <Field label="Notes" wide>
          <textarea placeholder="e.g. Prefers calls after 11 am" value={notes} onChange={(event) => setNotes(event.target.value)} rows={2} />
        </Field>
      </div>
    </Dialog>
  )
}

/* ------------------------------------------------------------- import --- */

const IMPORT_COLUMNS = ['name', 'mobile', 'company', 'email', 'whatsapp', 'gstin', 'pincode', 'address', 'notes'] as const

/** "Active", "On hold", "on-hold" all mean the same status; a blank cell leaves the customer Active. */
const statusValue = (raw: string | undefined) => (raw ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_')

const CUSTOMER_IMPORT_FIELDS: MatchField[] = [
  { key: 'name', label: 'Name', group: 'Customer', required: true, aliases: ['customer name', 'full name'] },
  { key: 'mobile', label: 'Mobile', group: 'Customer', required: true, aliases: ['mobile number', 'phone', 'contact no'] },
  { key: 'company', label: 'Company', group: 'Customer', aliases: ['company name', 'firm'] },
  { key: 'email', label: 'Email', group: 'Customer', aliases: ['email id', 'mail id'] },
  { key: 'whatsapp', label: 'WhatsApp', group: 'Customer', aliases: ['whatsapp number', 'whatsapp no'] },
  { key: 'industry', label: 'Industry', group: 'Details', aliases: ['industry type', 'vertical'], help: 'As in Master > Lead Master > Industry' },
  { key: 'lead_source', label: 'Lead Source', group: 'Details', aliases: ['source'], help: 'As in Master > Lead Master > Source' },
  { key: 'gstin', label: 'GSTIN', group: 'Details', aliases: ['gst', 'gst no'] },
  { key: 'status', label: 'Status', group: 'Details', help: 'Active, On hold…; Active when blank' },
  { key: 'notes', label: 'Notes', group: 'Details', aliases: ['remarks', 'remark'] },
  { key: 'city', label: 'City', group: 'Address', help: 'As in the Cities master' },
  { key: 'state', label: 'State', group: 'Address', help: 'As in the States master' },
  { key: 'pincode', label: 'Pincode', group: 'Address', aliases: ['pin code', 'pin'] },
  { key: 'address', label: 'Address', group: 'Address' },
]

const cuDash = (v?: string) => (v && v.trim() ? v : <span className="crm-muted">—</span>)

const CUSTOMER_REVIEW: ReviewColumn[] = [
  { key: 'name', label: 'Customer', render: (r) => (
    <div className="eim-who"><b>{r.values.name || '—'}</b>{(r.values.company || r.values.email) && <span>{r.values.company || r.values.email}</span>}</div>
  ) },
  { key: 'mobile', label: 'Mobile', width: 112, render: (r) => cuDash(r.values.mobile) },
  { key: 'industry', label: 'Industry', width: 120, render: (r) => cuDash(r.values.industry) },
  { key: 'city', label: 'City', width: 130, render: (r) => cuDash([r.values.city, r.values.state].filter((v) => v?.trim()).join(', ')) },
]

/** Customers from any sheet, one create per row. There is no bulk endpoint for
 *  customers, so each row goes through the same create the form uses — with
 *  the same validation. Industry, source, state and city are matched by name
 *  while checking, so a name that is not in its master shows before anything is saved. */
function ImportCustomersDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  async function check(records: ImportRecord[]): Promise<ReviewRow[]> {
    const byName = (list: Array<{ name: unknown; id: string }>) => new Map(list.map((m) => [String(m.name).trim().toLowerCase(), m.id]))
    const [industries, sources, states, cityRows] = await Promise.all([
      crm.masters('industries').catch(() => []).then(byName),
      crm.masters('sources').catch(() => []).then(byName),
      crm.masters('states').catch(() => []).then(byName),
      crm.masters<{ id: string; name: string; state_id?: string | null }>('cities').catch(() => []),
    ])
    return records.map((record) => {
      const row = requiredCheck(CUSTOMER_IMPORT_FIELDS, record)
      if (row.state !== 'ready') return row
      const v = { ...row.values }
      const messages: string[] = []
      const industryName = (v.industry ?? '').trim()
      if (industryName) {
        const id = industries.get(industryName.toLowerCase())
        if (id) v._industry_id = id
        else messages.push(`No industry called “${industryName}”. Add it under Master > Lead Master > Industry first.`)
      }
      const sourceName = (v.lead_source ?? '').trim()
      if (sourceName) {
        const id = sources.get(sourceName.toLowerCase())
        if (id) v._source_id = id
        else messages.push(`No lead source called “${sourceName}”. Add it under Master > Lead Master > Source first.`)
      }
      const stateName = (v.state ?? '').trim()
      if (stateName) {
        const id = states.get(stateName.toLowerCase())
        if (id) v._state_id = id
        else messages.push(`No state called “${stateName}” in the States master.`)
      }
      const cityName = (v.city ?? '').trim()
      if (cityName) {
        const hits = cityRows.filter((c) => String(c.name).trim().toLowerCase() === cityName.toLowerCase())
        const city = hits.find((c) => !v._state_id || !c.state_id || c.state_id === v._state_id) ?? hits[0]
        if (city) v._city_id = city.id
        else messages.push(`No city called “${cityName}” in the Cities master.`)
      }
      return { ...row, values: v, state: messages.length ? 'error' : 'ready', messages }
    })
  }

  async function run(rows: ReviewRow[]): Promise<ReviewRow[]> {
    const out: ReviewRow[] = []
    for (const r of rows) {
      if (r.state !== 'ready') { out.push(r); continue }
      const v = r.values
      const body: Record<string, string | null> = {}
      for (const key of IMPORT_COLUMNS) body[key] = v[key]?.trim() || null
      if (statusValue(v.status)) body.status = statusValue(v.status)
      if (v._industry_id) body.industry_id = v._industry_id
      if (v._source_id) body.source_id = v._source_id
      if (v._state_id) body.state_id = v._state_id
      if (v._city_id) body.city_id = v._city_id
      try {
        await crm.createCustomer(body)
        out.push({ ...r, state: 'created', messages: [] })
      } catch (err) {
        out.push({ ...r, state: 'error', messages: [crmError(err, 'Rejected')] })
      }
    }
    return out
  }

  return (
    <ImportWizard id="customers" title="Import customers" noun={['customers', 'customer']} fields={CUSTOMER_IMPORT_FIELDS}
                  onTemplate={() => downloadTemplate('customers-sample.xlsx', ['Name', 'Mobile', 'Company', 'Email', 'WhatsApp', 'Industry', 'Lead Source', 'City', 'State', 'GSTIN', 'Pincode', 'Address', 'Notes', 'Status'], [['Rahul Sharma', '9876543210', 'Acme Industries', 'rahul@acme.com', '9876543210', 'Manufacturing', 'Website', 'Chittorgarh', 'Rajasthan', '08AAAAA0000A1Z5', '311001', 'Vidyadhar nagar, Chittorgarh', 'Key account, pays in 30 days', 'Active']])}
                  check={check} run={run} reviewColumns={() => CUSTOMER_REVIEW} onClose={onClose} onImported={onDone}
                  hint={<><b>Name</b> and <b>Mobile</b> are needed. Industry, Lead Source, State and City must already be in their masters. Every row is checked before anything is saved.</>} />
  )
}

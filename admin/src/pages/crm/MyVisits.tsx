/* My Visits — every field call, whatever kind it is.
 *
 * A visit is booked against an existing customer and nothing else. That is a
 * deliberate constraint rather than a missing feature: a visit to somebody who
 * is not on the system has no record to attach the outcome to, and the fix is
 * thirty seconds on My Customers, not a second half-built customer table here.
 *
 * The OTP is proof of arrival, not authentication. The code is minted here and
 * *shown* — this product has no SMS channel, so whoever is dispatching sends it
 * however they already talk to the customer, and the employee types back what
 * they were told. Saying that plainly on the screen is better than a button
 * labelled "Send OTP" that sends nothing.
 */

import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { RowMenu } from '../../components/RowMenu'
import '../../styles/crm.css'
import '../../styles/visits.css'
import '../../styles/hrdash.css'
import ColumnExport, { withColumns } from '../../components/ColumnExport'
import { Pager, usePaged } from '../../components/Pager'
import { download } from '../../lib/api'
import { IconDownload } from '../../components/Icons'
import { useQuery } from '../../lib/useQuery'
import { EmptyState, ErrorNote, Loading } from '../../components/ui'
import CompleteVisitDialog from './CompleteVisitDialog'
import CancelVisitDialog from './CancelVisitDialog'
import DeleteVisitDialog from './DeleteVisitDialog'
import {
  IconAlert,
  IconCalendar,
  IconCheck,
  IconClock,
  IconClose,
  IconEdit,
  IconFilter,
  IconPin,
  IconPlus,
  IconSearch,
  IconTrash,
} from '../../components/Icons'
import {
  crm,
  crmError,
  isoToLocalInput,
  localToISO,
  qs,
  type Country,
  type Customer,
  type Lead,
  type Visit,
} from './api'
import {
  CrmPage,
  CustomerPicker,
  Dialog,
  Field,
  LeadPicker,
  MasterSelect,
  OwnerSelect,
  StateText,
  nationalDigits,
  onlyDigits,
  withDialCode,
} from './parts'
import { ColumnSettings, FieldSettings, useColumns, useFieldModes, useFormColumns, type ColumnDef, type FieldDef, type FieldSection } from '../../components/ViewSettings'

const todayISO = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const initials = (name: string | null | undefined) =>
  (name ?? '?').split(/\s+/).filter(Boolean).map((w) => w[0]).slice(0, 2).join('').toUpperCase() || '?'

/** Date over time, so a column of visits reads down by day. */
function When({ iso }: { iso: string | null }) {
  if (!iso) return <span className="crm-muted">—</span>
  const d = new Date(/(?:Z|[+-]\d{2}:?\d{2})$/.test(iso) ? iso : `${iso}Z`)
  return (
    <span className="vs-when">
      <span>{d.toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' })}</span>
      <span className="crm-sub">{d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}</span>
    </span>
  )
}

type StripKey = 'today' | 'scheduled' | 'in_progress' | 'completed' | 'overdue' | 'cancelled'

/* The six counts on one line. A segment that maps to a filter is a button —
   Today narrows to today's date, the statuses to that status — and clicking
   the active one again clears it. Overdue has no filter behind it on the
   server, so it is a figure only. */
function VisitStrip(p: {
  today: number; pending: number; inProgress: number; completed: number
  overdue: number; cancelled: number
  status: string; isToday: boolean
  pick: (key: Exclude<StripKey, 'overdue'>) => void
}) {
  const items: Array<{ key: StripKey; label: string; value: number; tone: string; hint: string; icon: ReactNode }> = [
    { key: 'today', label: 'Today', value: p.today, tone: 'brand', hint: 'Booked for today', icon: <IconCalendar size={16} /> },
    { key: 'scheduled', label: 'Pending', value: p.pending, tone: 'idle', hint: 'Scheduled, not started', icon: <IconClock size={16} /> },
    { key: 'in_progress', label: 'In progress', value: p.inProgress, tone: 'warn', hint: 'Checked in on site', icon: <IconPin size={16} /> },
    { key: 'completed', label: 'Completed', value: p.completed, tone: 'good', hint: 'Closed with an outcome', icon: <IconCheck size={16} /> },
    { key: 'overdue', label: 'Overdue', value: p.overdue, tone: p.overdue ? 'bad' : 'idle', hint: p.overdue ? 'Scheduled, never started' : 'Nothing late', icon: <IconAlert size={16} /> },
    { key: 'cancelled', label: 'Cancelled', value: p.cancelled, tone: 'idle', hint: 'Called off', icon: <IconClose size={16} /> },
  ]
  return (
    <div className="hrd-kpis crm-kpis" role="group" aria-label="Visit summary">
      {items.map((it) => {
        const on = it.key === 'today' ? p.isToday : it.key === p.status
        const body = (
          <>
            <span className="hrd-kpi-top">
              <span className="hrd-kpi-label">{it.label}</span>
              <span className="hrd-kpi-icon" aria-hidden>{it.icon}</span>
            </span>
            <span className="hrd-kpi-value">{it.value}</span>
            <span className="hrd-kpi-hint">{it.hint}</span>
          </>
        )
        return it.key === 'overdue' ? (
          <div key={it.key} className={`hrd-kpi tone-${it.tone}`}>{body}</div>
        ) : (
          <button
            key={it.key}
            type="button"
            className={`hrd-kpi cu-kpi tone-${it.tone}${on ? ' is-on' : ''}`}
            aria-pressed={on}
            onClick={() => p.pick(it.key as Exclude<StripKey, 'overdue'>)}
          >
            {body}
          </button>
        )
      })}
    </div>
  )
}

/** What the visits table can show. A person picks and orders these from
 *  Settings; the first seven are what it shows until they do. */
type VisitColumn = ColumnDef & { td: (visit: Visit) => ReactNode; className?: string; thClass?: string }
const dash = <span className="crm-muted">—</span>
const VISIT_COLUMNS: VisitColumn[] = [
  { key: 'visit', label: 'Visit', locked: true, td: (v) => (
    <>
      <div className="crm-code">{v.visit_no}</div>
      <div className="crm-sub">{v.visit_type_name ?? 'No type'}</div>
    </>
  ) },
  { key: 'customer', label: 'Customer', td: (v) => (
    <div className="vs-who">
      <span className="vs-avatar" aria-hidden>{initials(v.customer_name)}</span>
      <span className="vs-who-text">
        <span className="crm-strong">
          {/* The name opens this visit's own page. */}
          <Link className="vs-name-link" to={`/crm/visits/${v.id}`} title="Open this visit">{v.customer_name}</Link>
          {v.subject_kind === 'lead' && <span className="vs-kind">Lead</span>}
        </span>
        <span className="crm-sub">{v.mobile ?? v.customer_mobile}</span>
      </span>
    </div>
  ) },
  { key: 'assignee', label: 'Assigned to', td: (v) => v.employee_name ?? <span className="crm-muted">Unassigned</span> },
  { key: 'added_by', label: 'Added by', td: (v) => v.created_by_name ?? <span className="crm-muted">—</span> },
  { key: 'scheduled', label: 'Scheduled', className: 'crm-nowrap', td: (v) => <When iso={v.scheduled_at} /> },
  { key: 'status', label: 'Status', td: (v) => (
    <>
      <StateText value={v.status} />
      {v.otp_required && <div className="crm-sub">{v.otp_verified ? 'Arrival verified' : 'Needs arrival code'}</div>}
    </>
  ) },
  { key: 'duration', label: 'Duration', className: 'crm-num', thClass: 'crm-num', td: (v) => (v.duration_minutes !== null ? `${v.duration_minutes} min` : '—') },
  { key: 'type', label: 'Visit type', initial: false, td: (v) => v.visit_type_name ?? dash },
  { key: 'purpose', label: 'Purpose', initial: false, td: (v) => v.purpose ?? dash },
  { key: 'contact', label: 'Contact person', initial: false, td: (v) => v.contact_person ?? dash },
  { key: 'mobile', label: 'Mobile number', initial: false, className: 'crm-nowrap', td: (v) => v.mobile ?? dash },
  { key: 'address', label: 'Address', initial: false, td: (v) => v.address ?? dash },
  { key: 'notes', label: 'Notes', initial: false, td: (v) => v.notes ?? dash },
  { key: 'completed', label: 'Completed on', initial: false, className: 'crm-nowrap', td: (v) => (v.completed_at ? new Date(v.completed_at).toLocaleDateString('en-IN') : dash) },
]

/** What the visit form can show, make mandatory or hide. Who the visit is for
 *  and when it is are always there. */
const VISIT_SECTIONS: FieldSection[] = [{ id: 'visit', label: 'Visit details' }]
const VISIT_FIELDS: FieldDef[] = [
  { key: 'contact', label: 'Contact person', section: 'visit' },
  { key: 'mobile', label: 'Mobile number', section: 'visit' },
  { key: 'address', label: 'Address', section: 'visit' },
  { key: 'type', label: 'Visit type', section: 'visit', initial: 'mandatory' },
  { key: 'purpose', label: 'Visit purpose / reason', section: 'visit', initial: 'mandatory' },
  { key: 'assignee', label: 'Assigned employee', section: 'visit', initial: 'mandatory' },
  { key: 'when', label: 'Scheduled', section: 'visit', fixed: true },
  { key: 'notes', label: 'Notes', section: 'visit' },
]

export default function MyVisits() {
  const visitColumns = useFormColumns('visit-form', VISIT_FIELDS, VISIT_COLUMNS, [], false)
  const columns = useColumns('visits', visitColumns)
  const [q, setQ] = useState('')
  const [status, setStatus] = useState('')
  const [typeId, setTypeId] = useState('')
  const [employeeId, setEmployeeId] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [showFilters, setShowFilters] = useState(false)
  const moreRef = useRef<HTMLDivElement>(null)
  const [booking, setBooking] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [editing, setEditing] = useState<Visit | null>(null)
  const [closing, setClosing] = useState<Visit | null>(null)
  const [cancelling, setCancelling] = useState<Visit | null>(null)
  const [deleting, setDeleting] = useState<Visit | null>(null)
  const [checkingIn, setCheckingIn] = useState<Visit | null>(null)
  const [rowError, setRowError] = useState<string | null>(null)
  const [banner, setBanner] = useState<string | null>(null)
  // The visit just booked, so "Start visit" is on offer right after saving.
  const [justBooked, setJustBooked] = useState<Visit | null>(null)

  // One set of filters for the table and the export, so the file is the screen.
  const query = {
    q: q.trim() || undefined,
    status: status || undefined,
    visit_type_id: typeId || undefined,
    employee_id: employeeId || undefined,
    date_from: from || undefined,
    date_to: to || undefined,
  }
  const key = `crm-visits-${q}-${status}-${typeId}-${employeeId}-${from}-${to}`
  const visits = useQuery<Visit[]>(key, () => crm.visits(query))
  const summary = useQuery('crm-visit-summary', () => crm.visitSummary())

  const rows = visits.data ?? []
  const { pageRows, pager } = usePaged(rows, key)

  /* The More filters panel closes on a click outside it or on Escape. */
  useEffect(() => {
    if (!showFilters) return
    const onDown = (e: MouseEvent) => {
      if (!moreRef.current?.contains(e.target as Node)) setShowFilters(false)
    }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setShowFilters(false) }
    document.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [showFilters])

  const moreCount = [status, typeId, employeeId, from, to].filter(Boolean).length
  function clearMore() {
    setStatus('')
    setTypeId('')
    setEmployeeId('')
    setFrom('')
    setTo('')
  }

  async function start(visit: Visit) {
    if (visit.otp_required) {
      setCheckingIn(visit)
      return
    }
    setRowError(null)
    try {
      await crm.startVisit(visit.id, {})
      visits.reload()
      summary.reload()
    } catch (err) {
      setRowError(crmError(err, 'That visit could not be started'))
    }
  }

  if (visits.error && !visits.data) {
    return (
      <CrmPage title="My Visits">
        <ErrorNote>{crmError(visits.cause, 'Could not load your visits')}</ErrorNote>
      </CrmPage>
    )
  }

  const s = summary.data
  const filtered = Boolean(q || status || typeId || employeeId || from || to)

  return (
    /* No page heading: "My Visit" is the tab above. New Visit sits in the
       toolbar with the filters. */
    <div className="crm">
      <VisitStrip
        today={s?.today ?? 0}
        pending={s?.pending ?? 0}
        inProgress={s?.in_progress ?? 0}
        completed={s?.completed ?? 0}
        overdue={s?.overdue ?? 0}
        cancelled={s?.cancelled ?? 0}
        status={status}
        isToday={Boolean(from) && from === to && from === todayISO()}
        pick={(next) => {
          if (next === 'today') {
            const t = todayISO()
            const on = from === t && to === t
            setFrom(on ? '' : t)
            setTo(on ? '' : t)
            setStatus('')
          } else {
            setStatus(status === next ? '' : next)
          }
        }}
      />

      {banner && (
        <div className="notice notice-ok" style={{ marginBottom: 12 }}>
          {banner}
          <button className="link-btn" onClick={() => setBanner(null)}>
            Dismiss
          </button>
        </div>
      )}
      {justBooked && (
        <div className="notice notice-ok" style={{ marginBottom: 12 }}>
          Visit {justBooked.visit_no} is scheduled.
          <button
            className="btn btn-sm btn-primary"
            style={{ marginLeft: 12 }}
            onClick={() => {
              const v = justBooked
              setJustBooked(null)
              void start(v)
            }}
          >
            Start visit
          </button>
          <button className="link-btn" onClick={() => setJustBooked(null)}>
            Later
          </button>
        </div>
      )}
      {rowError && (
        <div style={{ marginBottom: 12 }}>
          <ErrorNote>{rowError}</ErrorNote>
        </div>
      )}

      <section className="card vs-card">
        <div className="vs-toolbar">
          <div className="crm-search vs-search">
            <IconSearch size={15} />
            <input
              type="search"
              value={q}
              onChange={(event) => setQ(event.target.value)}
              placeholder="Search visit no, customer, mobile, purpose…"
              aria-label="Search visits"
            />
          </div>
          <div className="vs-more" ref={moreRef}>
            <button
              className={`btn vs-filter-btn${showFilters || moreCount ? ' is-on' : ''}`}
              onClick={() => setShowFilters((open) => !open)}
              aria-expanded={showFilters}
              aria-haspopup="dialog"
            >
              <IconFilter size={14} /> Filters
              {moreCount > 0 && <span className="vs-more-count">{moreCount}</span>}
            </button>
            {showFilters && (
              <div className="vs-pop" role="dialog" aria-label="Filter visits">
                <label className="vs-pop-field">
                  <span>Status</span>
                  <select value={status} onChange={(event) => setStatus(event.target.value)}>
                    <option value="">All statuses</option>
                    <option value="scheduled">Scheduled</option>
                    <option value="in_progress">In progress</option>
                    <option value="completed">Completed</option>
                    <option value="cancelled">Cancelled</option>
                  </select>
                </label>
                <label className="vs-pop-field">
                  <span>Visit type</span>
                  <MasterSelect kind="visit-types" value={typeId} onChange={setTypeId} placeholder="All visit types" />
                </label>
                <label className="vs-pop-field">
                  <span>Employee</span>
                  <OwnerSelect value={employeeId} onChange={setEmployeeId} placeholder="Everyone" />
                </label>
                <div className="vs-pop-dates">
                  <label className="vs-pop-field">
                    <span>Scheduled from</span>
                    <input type="date" value={from} max={to || undefined}
                           onChange={(event) => setFrom(event.target.value)} />
                  </label>
                  <label className="vs-pop-field">
                    <span>to</span>
                    <input type="date" value={to} min={from || undefined}
                           onChange={(event) => setTo(event.target.value)} />
                  </label>
                </div>
                <button type="button" className="vs-pop-clear" onClick={clearMore} disabled={moreCount === 0}>
                  Clear all filters
                </button>
              </div>
            )}
          </div>
          {filtered && (
            <button
              className="filter-reset"
              onClick={() => {
                setQ('')
                setStatus('')
                setTypeId('')
                setEmployeeId('')
                setFrom('')
                setTo('')
              }}
            >
              Clear all
            </button>
          )}
          <ColumnSettings defs={visitColumns} order={columns.pref.order} hidden={columns.pref.hidden}
                          onSave={columns.save} onReset={columns.reset} />
          <button type="button" className="btn vs-export" onClick={() => setExporting(true)}
                  disabled={rows.length === 0} title="Export" aria-label="Export">
            <IconDownload size={15} />
          </button>
          {exporting && (
            <ColumnExport
              title="Export visits"
              columns={['Visit No', 'Scheduled', 'Visit for', 'Name', 'Mobile', 'Contact person', 'Address', 'Visit type', 'Priority', 'Purpose', 'Employee', 'Status', 'Started', 'Completed', 'Duration (min)', 'Outcome', 'Notes']}
              storageKey="crm-visits"
              count={rows.length}
              format="CSV"
              onDownload={(picked) => download(withColumns(`/crm/visits/export${qs(query)}`, picked),
                `visits-${new Date().toISOString().slice(0, 10)}.csv`)}
              onClose={() => setExporting(false)}
            />
          )}
          <button className="btn btn-primary vs-new" onClick={() => setBooking(true)}>
            <IconPlus size={14} /> New Visit
          </button>
        </div>

        <div style={{ opacity: visits.refetching ? 0.6 : 1 }}>
          {rows.length === 0 ? (
            visits.loading ? (
              <Loading />
            ) : filtered ? (
              <EmptyState
                icon={<IconSearch size={22} />}
                title="No visits match"
                body="Nothing fits these filters. Widen the dates or clear them to see every visit."
              />
            ) : (
              <EmptyState
                icon={<IconClock size={22} />}
                title="No visits booked"
                body="Book a field call against a customer — service, sales, a demo or a collection. Whoever it is assigned to sees it in their own list."
                action={
                  <button className="btn btn-primary" onClick={() => setBooking(true)}>
                    Book the first visit
                  </button>
                }
              />
            )
          ) : (
            <>
              <div className="table-wrap">
                <table className="vs-table">
                  <thead>
                    <tr>
                      {(columns.visible as VisitColumn[]).map((col) => (
                        <th key={col.key} className={col.thClass}>{col.label}</th>
                      ))}
                      <th style={{ textAlign: 'right' }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pageRows.map((visit) => (
                      <tr key={visit.id}>
                        {(columns.visible as VisitColumn[]).map((col) => (
                          <td key={col.key} className={col.className}>{col.td(visit)}</td>
                        ))}
                        <td>
                          <div className="crm-row-actions">
                            <RowMenu vertical label={`More actions for ${visit.visit_no}`} items={[
                              visit.status === 'scheduled' && visit.otp_required && {
                                label: 'Get code', icon: <IconCheck size={14} />,
                                onClick: async () => {
                                  setRowError(null)
                                  try {
                                    const { otp } = await crm.issueOtp(visit.id)
                                    setBanner(
                                      `Arrival code for ${visit.visit_no}: ${otp}. Send it to the customer — the product has no SMS channel, so nothing was sent for you.`,
                                    )
                                    visits.reload()
                                  } catch (err) {
                                    setRowError(crmError(err, 'A code could not be issued'))
                                  }
                                },
                              },
                              visit.status === 'scheduled' && { label: 'Start visit', icon: <IconPin size={14} />, onClick: () => start(visit) },
                              visit.status === 'in_progress' && { label: 'Close', icon: <IconCheck size={14} />, onClick: () => setClosing(visit) },
                              (visit.status === 'scheduled' || visit.status === 'in_progress') && { label: 'Cancel visit', icon: <IconClose size={14} />, onClick: () => { setRowError(null); setCancelling(visit) } },
                              { label: 'Edit', icon: <IconEdit size={14} />, onClick: () => setEditing(visit) },
                              { label: 'Delete', icon: <IconTrash size={14} />, danger: true, onClick: () => { setRowError(null); setDeleting(visit) } },
                            ].filter((x): x is Exclude<typeof x, false | null | undefined> => Boolean(x))} />
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pager pager={pager} noun="visit" />
            </>
          )}
        </div>
      </section>

      {(booking || editing) && (
        <VisitForm
          visit={editing}
          onClose={() => {
            setBooking(false)
            setEditing(null)
          }}
          onSaved={(created) => {
            if (created && created.status === 'scheduled') setJustBooked(created)
            setBooking(false)
            setEditing(null)
            visits.reload()
            summary.reload()
          }}
        />
      )}

      {checkingIn && (
        <CheckInDialog
          visit={checkingIn}
          onClose={() => setCheckingIn(null)}
          onDone={() => {
            setCheckingIn(null)
            visits.reload()
            summary.reload()
          }}
        />
      )}

      {deleting && (
        <DeleteVisitDialog
          visit={deleting}
          onClose={() => setDeleting(null)}
          onDone={() => {
            setDeleting(null)
            visits.reload()
            summary.reload()
          }}
        />
      )}

      {cancelling && (
        <CancelVisitDialog
          visit={cancelling}
          onClose={() => setCancelling(null)}
          onDone={() => {
            setCancelling(null)
            visits.reload()
            summary.reload()
          }}
        />
      )}

      {closing && (
        <CompleteVisitDialog
          visit={closing}
          onClose={() => setClosing(null)}
          onDone={() => {
            setClosing(null)
            visits.reload()
            summary.reload()
          }}
        />
      )}
    </div>
  )
}

function VisitForm({
  visit,
  onClose,
  onSaved,
}: {
  visit: Visit | null
  onClose: () => void
  onSaved: (created?: Visit) => void
}) {
  const [kind, setKind] = useState<'lead' | 'customer'>('customer')
  const [lead, setLead] = useState<Lead | null>(null)
  const [customer, setCustomer] = useState<Customer | null>(null)
  const picked = kind === 'lead' ? lead : customer
  const [contact, setContact] = useState(visit?.contact_person ?? '')
  const [mobile, setMobile] = useState(nationalDigits(visit?.mobile, '+91', 10))
  const [address, setAddress] = useState(visit?.address ?? '')
  const [typeId, setTypeId] = useState(visit?.visit_type_id ?? '')
  // Not shown or edited any more; carried through so an existing value is kept on save.
  const [priority] = useState(visit?.priority ?? 'medium')
  const [purpose, setPurpose] = useState(visit?.purpose ?? '')
  const [assignee, setAssignee] = useState(visit?.assigned_to ?? '')
  const [when, setWhen] = useState(
    visit ? isoToLocalInput(visit.scheduled_at) : isoToLocalInput(new Date().toISOString()),
  )
  const [notes, setNotes] = useState(visit?.notes ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const fields = useFieldModes('visit-form', VISIT_FIELDS)
  const fm = fields.mode
  const rq = (key: string) => fm(key) === 'mandatory'

  // The country sets the dial code and how many digits a mobile has — the first
  // one, as on the lead form, since a visit has no country of its own.
  const countries = useQuery<Country[]>('crm-countries', () => crm.masters<Country>('countries'))
  const country = countries.data?.[0]
  const dial = country?.dial_code || '+91'
  const length = country?.mobile_length ?? 10
  // The stored number was split with India's defaults above, before the
  // country had loaded; split it again, once, with the real ones.
  const resplit = useRef(false)
  useEffect(() => {
    if (!country || resplit.current) return
    resplit.current = true
    if (dial === '+91' && length === 10) return
    setMobile(nationalDigits(visit?.mobile, dial, length))
  }, [country, dial, length, visit])
  // Optional — it defaults to the record's number — but a number that is
  // typed has to be a whole one.
  const mobileBad = mobile !== '' && mobile.length !== length

  async function save() {
    setBusy(true)
    setError(null)
    const body = {
      // Who it is for is fixed once booked; an edit changes everything else.
      ...(visit
        ? {}
        : {
            lead_id: kind === 'lead' ? picked?.id : null,
            customer_id: kind === 'customer' ? picked?.id : null,
          }),
      contact_person: contact || null,
      mobile: mobile ? withDialCode(dial, mobile) : null,
      address: address || null,
      visit_type_id: typeId || null,
      priority,
      purpose: purpose || null,
      notes: notes || null,
      assigned_to: assignee || null,
      scheduled_at: localToISO(when),
    }
    try {
      if (visit) {
        await crm.patchVisit(visit.id, body)
        onSaved()
      } else {
        onSaved(await crm.createVisit(body))
      }
    } catch (err) {
      setError(crmError(err, 'That visit could not be saved'))
      setBusy(false)
    }
  }

  // Only what this person has chosen to require: a hidden field is not asked for.
  const emptyField: Record<string, boolean> = {
    contact: contact.trim() === '', mobile: mobile === '', address: address.trim() === '', type: !typeId,
    purpose: purpose.trim() === '', assignee: !assignee, notes: notes.trim() === '',
  }
  const missing = Object.keys(emptyField).some((k) => fm(k) === 'mandatory' && emptyField[k])
  const ready = Boolean((picked || visit) && when && !missing && !mobileBad)
  const subjectWord = visit ? (visit.subject_kind === 'lead' ? 'lead' : 'customer') : kind

  /* Every field of the form as an element, so the order a person arranged in
     Settings can place them. A hidden field is nothing at all. */
  const fieldNodes: Record<string, ReactNode> = {
    contact: fm('contact') !== 'hide' && (
          <Field label="Contact Person" required={rq('contact')}>
          <input
            value={contact}
            onChange={(event) => setContact(event.target.value)}
            placeholder="Who will meet the employee"
          />
        </Field>
        ),
    mobile: fm('mobile') !== 'hide' && (
          <Field
          label="Mobile Number"
          required={rq('mobile')}
          hint={
            mobileBad
              ? <span className="lf-req">{`Enter a ${length}-digit mobile number.`}</span>
              : `The number the arrival code goes to. ${dial} is added for you.`
          }
        >
          <input
            value={mobile}
            onChange={(event) => setMobile(onlyDigits(event.target.value, length))}
            placeholder={`${dial} ${'9876543210'.slice(0, length)}`}
            inputMode="numeric"
            maxLength={length}
            aria-invalid={mobileBad}
          />
        </Field>
        ),
    address: fm('address') !== 'hide' && (
          <Field label="Address" wide required={rq('address')} hint={`Leave blank to use the address on the ${subjectWord} record.`}>
          <textarea placeholder="e.g. 12, MG Road, Bengaluru 560001" value={address} onChange={(event) => setAddress(event.target.value)} rows={2} />
        </Field>
        ),
    type: fm('type') !== 'hide' && (
          <Field label="Visit Type" required={rq('type')}>
          <MasterSelect kind="visit-types" value={typeId} onChange={setTypeId} />
        </Field>
        ),
    purpose: fm('purpose') !== 'hide' && (
          <Field label="Visit Purpose / Reason" required={rq('purpose')}>
          <textarea
            value={purpose}
            onChange={(event) => setPurpose(event.target.value)}
            rows={2}
            placeholder="What the employee is going there to do"
          />
        </Field>
        ),
    assignee: fm('assignee') !== 'hide' && (
          <Field label="Assigned Employee" required={rq('assignee')}>
          <OwnerSelect ownOnly value={assignee} onChange={setAssignee} placeholder="Select employee" />
        </Field>
        ),
    when: (
          <Field label="Scheduled" required>
          <input
            type="datetime-local"
            value={when}
            onChange={(event) => setWhen(event.target.value)}
          />
        </Field>
        ),
    notes: fm('notes') !== 'hide' && (
          <Field label="Notes" wide required={rq('notes')}>
          <textarea
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            rows={2}
            placeholder="Anything the employee should know before going"
          />
        </Field>
        ),
  }
  const fieldsOf = (section: string) =>
    fields.orderOf(section).map((key) => <Fragment key={key}>{fieldNodes[key]}</Fragment>)

  return (
    <Dialog
      title={visit ? `Edit ${visit.visit_no}` : 'New Visit'}
      subtitle="Book any kind of field call — service, sales, collection, a demo — for a lead or a customer."
      onClose={onClose}
      headAction={
        <FieldSettings defs={VISIT_FIELDS} sections={VISIT_SECTIONS} modes={fields.modes} order={fields.order}
                       onSave={fields.save} onReset={fields.reset} title="Visit fields" />
      }
      footer={
        <>
          {missing && <span className="lf-foot-note lf-foot-link">Fill in the fields marked <b className="lf-req">*</b></span>}
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" onClick={save} disabled={busy || !ready}>
            {busy ? 'Saving…' : visit ? 'Save changes' : 'Create Visit'}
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

        {!visit && (
          <div className="crm-field crm-form-wide">
            <span className="crm-field-label">Visit For <span className="lf-req">*</span></span>
            <div className="vs-for" role="radiogroup" aria-label="Visit for">
              {([
                ['lead', 'Lead Visit', 'Before they are a customer'],
                ['customer', 'Customer Visit', 'An existing account'],
              ] as const).map(([option, title, sub]) => (
                <button
                  key={option}
                  type="button"
                  role="radio"
                  aria-checked={kind === option}
                  className={kind === option ? 'is-on' : undefined}
                  onClick={() => setKind(option)}
                >
                  <strong>{title}</strong>
                  <span>{sub}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="crm-field crm-form-wide">
          <span className="crm-field-label">{subjectWord === 'lead' ? 'Lead' : 'Customer'} <span className="lf-req">*</span></span>
          {visit ? (
            <div className="crm-fact-value">
              <span className="crm-strong">{visit.customer_name}</span>
              <span className="crm-sub">{visit.customer_mobile}</span>
            </div>
          ) : kind === 'lead' ? (
            <LeadPicker value={lead} onPick={setLead} autoFocus />
          ) : (
            <CustomerPicker value={customer} onPick={setCustomer} autoFocus />
          )}
        </div>

        {fieldsOf('visit')}
      </div>
    </Dialog>
  )
}

export function CheckInDialog({
  visit,
  onClose,
  onDone,
}: {
  visit: Visit
  onClose: () => void
  onDone: () => void
}) {
  const [otp, setOtp] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit() {
    setBusy(true)
    setError(null)
    try {
      await crm.startVisit(visit.id, { otp })
      onDone()
    } catch (err) {
      setError(crmError(err, 'That code was not accepted'))
      setBusy(false)
    }
  }

  return (
    <Dialog
      title={`Check in — ${visit.visit_no}`}
      subtitle="This visit type needs proof of arrival. Ask the customer for the code they were sent."
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" onClick={submit} disabled={busy || otp.length < 4}>
            {busy ? 'Checking…' : 'Check in'}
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
        <Field label="Arrival code" wide>
          <input
            value={otp}
            onChange={(event) => setOtp(event.target.value.replace(/\D/g, '').slice(0, 6))}
            inputMode="numeric"
            placeholder="6 digits"
            autoFocus
          />
        </Field>
      </div>
    </Dialog>
  )
}

export function CloseVisitDialog({
  visit,
  onClose,
  onDone,
}: {
  visit: Visit
  onClose: () => void
  onDone: () => void
}) {
  const [outcome, setOutcome] = useState('')
  const [bookNext, setBookNext] = useState(false)
  const [nextAt, setNextAt] = useState(() => {
    const soon = new Date()
    soon.setDate(soon.getDate() + 7)
    soon.setHours(10, 0, 0, 0)
    return isoToLocalInput(soon.toISOString())
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit() {
    setBusy(true)
    setError(null)
    try {
      await crm.closeVisit(visit.id, {
        outcome: outcome || null,
        next_follow_up_at: bookNext ? localToISO(nextAt) : null,
      })
      onDone()
    } catch (err) {
      setError(crmError(err, 'That visit could not be closed'))
      setBusy(false)
    }
  }

  return (
    <Dialog
      title={`Close ${visit.visit_no}`}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" onClick={submit} disabled={busy}>
            {busy ? 'Saving…' : 'Mark completed'}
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
        <Field label="What happened on site?" wide>
          <textarea placeholder="e.g. Demo went well; sending quotation tomorrow"
            value={outcome}
            onChange={(event) => setOutcome(event.target.value)}
            rows={4}
            autoFocus
          />
        </Field>
        <div className="crm-field crm-form-wide">
          <label className="crm-check">
            <input
              type="checkbox"
              checked={bookNext}
              onChange={(event) => setBookNext(event.target.checked)}
            />
            Book a follow-up with this customer
          </label>
        </div>
        {bookNext && (
          <Field label="Follow up on">
            <input
              type="datetime-local"
              value={nextAt}
              onChange={(event) => setNextAt(event.target.value)}
            />
          </Field>
        )}
      </div>
    </Dialog>
  )
}

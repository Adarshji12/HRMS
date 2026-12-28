import { Fragment, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { Dialog } from '../../crm/parts'
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import '../../../styles/helpdesk.css'
import { api, ApiError } from '../../../lib/api'
import { canAdminister, useAuth } from '../../../lib/auth'
import { useQuery } from '../../../lib/useQuery'
import type { EmployeeProfile, User } from '../../../lib/types'
import { dateTime, relativeTime, shortDate } from '../../../lib/format'
import { Avatar, Empty, EmptyState, ErrorNote, Loading } from '../../../components/ui'
import { IconInfo, IconPlus, IconSearch } from '../../../components/Icons'
import { Pager, usePaged } from '../../../components/Pager'
import { CATEGORY_LABEL } from '../assets/assetLib'

/** Asset types offered on an incident: the same list Asset Management uses. */
const ASSET_TYPES = Object.values(CATEGORY_LABEL)

interface AssetLookup {
  category: string; make: string | null; model_name: string | null; serial_number: string | null; sla: string | null
  address: string | null; city: string | null; state: string | null; pincode: string | null; user_name: string | null
  holder_id: string | null; holder_name: string | null; holder_email: string | null
}
import {
  ColumnSettings, FieldSettings, useColumns, useFieldModes, useFormColumns,
  type ColumnDef, type FieldDef, type FieldSection,
} from '../../../components/ViewSettings'

/** What the New incident form can show, make mandatory or hide (Settings on the popup, set once for the company).
 *  The problem becomes the ticket's subject; when it is hidden or left blank the equipment names the ticket instead. */
const INCIDENT_SECTIONS: FieldSection[] = [{ id: 'incident', label: 'Incident' }]
const INCIDENT_FIELDS: FieldDef[] = [
  { key: 'serial_number', label: 'Serial No.', section: 'incident' },
  { key: 'incident_on', label: 'Date', section: 'incident' },
  { key: 'make', label: 'Make', section: 'incident' },
  { key: 'model_name', label: 'Model', section: 'incident' },
  { key: 'priority', label: 'Priority', section: 'incident', optionalOnly: true },
  { key: 'problem', label: 'Problem', section: 'incident', initial: 'mandatory' },
  { key: 'asset_type', label: 'Asset Type', section: 'incident' },
  { key: 'engineer', label: 'Engineer', section: 'incident' },
  { key: 'contact_name', label: 'Contact Name', section: 'incident' },
  { key: 'contact_email', label: 'Contact Email', section: 'incident' },
  { key: 'contact_phone', label: 'Contact Number', section: 'incident' },
  { key: 'pincode', label: 'Pincode', section: 'incident' },
  { key: 'city', label: 'City', section: 'incident' },
  { key: 'state', label: 'State', section: 'incident' },
  { key: 'address', label: 'Address', section: 'incident' },
  { key: 'sla', label: 'SLA', section: 'incident' },
]
type IncidentFieldModes = ReturnType<typeof useFieldModes>

/** The settings button for the New incident form: show, mandatory or hide each field, and their order. */
function IncidentFieldSettings({ fields }: { fields: IncidentFieldModes }) {
  return (
    <FieldSettings defs={INCIDENT_FIELDS} sections={INCIDENT_SECTIONS} modes={fields.modes} order={fields.order}
                   onSave={fields.save} onReset={fields.reset} title="Incident fields" />
  )
}

/* ---------------------------------------------------------------- types ---
   Page-local, mirroring app/schemas/helpdesk.py. The audience split in that
   file is reproduced here rather than flattened: there is no shared `Comment`
   interface with an optional `is_internal`, because a single type is how the
   internal note eventually renders on the employee's screen. */

export interface Ticket {
  id: string
  subject: string
  description: string
  status: string
  priority: string
  category_id: string | null
  raised_by: string | null
  assigned_to: string | null
  created_at: string
  /** Cleared when a ticket is reopened. Not a synonym for `closed_at`. */
  resolved_at: string | null
  /** A ticket can be closed without ever having been resolved. */
  closed_at: string | null
  source_module: string | null
  source_ref: string | null
  category_name: string | null
  raised_by_name: string | null
  assigned_to_name: string | null
  /* Incident details: who the call is for. All optional. */
  incident_on?: string | null
  customer_name?: string | null
  contact_name?: string | null
  contact_email?: string | null
  contact_phone?: string | null
  address?: string | null
  city?: string | null
  state?: string | null
  pincode?: string | null
  ticket_no?: number | null
  first_response_at?: string | null
  /* The equipment the call is about, and the agreed service level as typed text. */
  serial_number?: string | null
  make?: string | null
  model_name?: string | null
  asset_type?: string | null
  sla?: string | null
}

/**
 * A comment the raiser is allowed to read.
 *
 * `is_internal` is intentionally **not** on this interface even though the
 * server sends it as a literal `false`. Nothing on an employee-facing page has
 * any business branching on it, and a field nobody declared is a field nobody
 * can accidentally render a badge from.
 */
export interface PublicComment {
  id: string
  ticket_id: string
  author_id: string | null
  body: string
  created_at: string
  author_name: string | null
}

/** `TicketDetailOut`. No comment counts, by design — see D-026. */
interface TicketDetail extends Ticket {
  comments: PublicComment[]
}

export interface Category {
  id: string
  name: string
  description: string | null
  default_assignee_role: string | null
  is_active: boolean
  is_confidential?: boolean
}

/** `SourceLinkOut`. Carries no reason — see D-019 and `SourceBackLink`. */
export interface SourceLink {
  module: string | null
  ref: string | null
  available: boolean
  label: string | null
}

export const TICKET_STATUS_LABEL: Record<string, string> = {
  open: 'Open',
  in_progress: 'In progress',
  resolved: 'Resolved',
  closed: 'Closed',
}

export const PRIORITY_LABEL: Record<string, string> = {
  low: 'Low',
  normal: 'Normal',
  high: 'High',
  urgent: 'Urgent',
}

export const PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const

/** 15 -> "15 mins", 240 -> "4 hours", 2880 -> "2 days". */
function minutesText(minutes: number): string {
  if (minutes < 60) return `${minutes} min${minutes === 1 ? '' : 's'}`
  if (minutes < 60 * 24) {
    const h = minutes / 60
    return Number.isInteger(h) ? `${h} hour${h === 1 ? '' : 's'}` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`
  }
  const d = minutes / (60 * 24)
  return Number.isInteger(d) ? `${d} day${d === 1 ? '' : 's'}` : `${Math.floor(minutes / 60)} hours`
}

/**
 * A 403 or 409 here may carry a typed body — `{reason, message}`. `api.ts`
 * flattens a non-string `detail` to JSON text, so unwrap it and render the
 * sentence the server wrote rather than a raw status code.
 */
export function errorText(err: unknown, fallback: string): string {
  const raw = err instanceof ApiError || err instanceof Error ? err.message : String(err ?? '')
  if (!raw) return fallback
  if (raw.trimStart().startsWith('{')) {
    try {
      const parsed = JSON.parse(raw) as { message?: unknown; reason?: unknown }
      if (typeof parsed.message === 'string') return parsed.message
      if (typeof parsed.reason === 'string') return parsed.reason
    } catch {
      /* Not JSON after all — show what we were given. */
    }
  }
  return raw
}

/**
 * `can_manage_helpdesk` (D-002) is not on `UserOut` yet, so `/auth/me` does not
 * return it and it reads `undefined` here. The flags **restrict, never grant**,
 * so absent means "not restricted"; the role check beside it still gates the
 * surface, and the server refuses regardless. Widening `UserOut` later makes
 * this start honouring the flag with no change at the call sites.
 */
export function permits(user: User | null, flag: string): boolean {
  if (!user) return false
  return (user as unknown as Record<string, unknown>)[flag] !== false
}

export function TicketStatusPill({ value }: { value: string }) {
  return <span className={`hd-pill hd-${value}`}>{TICKET_STATUS_LABEL[value] ?? value}</span>
}

export function PriorityTag({ value }: { value: string }) {
  return (
    <span className={`hd-prio hd-prio-${value}`}>{PRIORITY_LABEL[value] ?? value} priority</span>
  )
}

/**
 * The D-019 back-link.
 *
 * A ticket may point at the thing it was raised from. The pointer is not a
 * foreign key and never will be, so the row it names may be gone, may belong
 * to another tenant, or may simply be none of this reader's business — and all
 * three render **identically**, as "linked item unavailable". No tooltip, no
 * second style, no reason in the copy. Distinguishing them is precisely what
 * turns the link into an existence oracle, which is the failure D-019 exists to
 * prevent. The endpoint never 500s on a dangling ref either; it answers
 * `available: false` and this renders that.
 */
export function SourceBackLink({ path }: { path: string }) {
  const link = useQuery<SourceLink>(path, () => api.get<SourceLink>(path))
  const data = link.data
  /* Nothing to render while loading, on error, or when the ticket carries no
     back-link at all. An error here is decoration failing, not the page. */
  if (!data || !data.module) return null
  return (
    <div className="hd-source">
      <IconInfo size={14} />
      <span className="hd-source-mod">{data.module}</span>
      {data.available && data.label ? (
        <span>{data.label}</span>
      ) : (
        <span className="hd-source-out">linked item unavailable</span>
      )}
    </div>
  )
}

/* ----------------------------------------------------------------- page --- */

type TicketColumn = ColumnDef & {
  td: (ticket: Ticket, ctx: { select: (id: string | null) => void }) => ReactNode
  className?: string
}

const initials = (name: string) => name.split(/\s+/).filter(Boolean).map((w) => w[0]).join('').slice(0, 2).toUpperCase()

const TICKET_COLUMNS: TicketColumn[] = [
  { key: 'ticket', label: 'Ticket', locked: true, td: (ticket) => (
    ticket.ticket_no ? <code className="hd-no">#INC-{ticket.ticket_no}</code> : <span className="hd-muted">—</span>
  ) },
  { key: 'subject', label: 'Subject', locked: true, td: (ticket, ctx) => (
    <button className="hd-rowbtn" onClick={(e) => { e.stopPropagation(); ctx.select(ticket.id) }}>
      <div className="hd-subject">{ticket.subject}</div>
      <div className="hd-sub">{ticket.category_name ?? 'Uncategorised'}</div>
    </button>
  ) },
  { key: 'priority', label: 'Priority', td: (ticket) => (
    <span className={`hd-prio hd-prio-${ticket.priority}`}><i aria-hidden />{PRIORITY_P[ticket.priority] ?? ticket.priority}</span>
  ) },
  { key: 'status', label: 'Status', td: (ticket) => <TicketStatusPill value={ticket.status} /> },
  { key: 'assignee', label: 'Handled by', td: (ticket) => (
    ticket.assigned_to_name
      ? <span className="hd-who"><i aria-hidden>{initials(ticket.assigned_to_name)}</i>{ticket.assigned_to_name}</span>
      : <span className="hd-muted">Unassigned</span>
  ) },
  { key: 'raised', label: 'Raised', td: (ticket) => (
    <span className="hd-date"><b>{shortDate(ticket.created_at)}</b><small>{relativeTime(ticket.created_at)}</small></span>
  ) },
  { key: 'category', label: 'Category', initial: false, td: (ticket) => ticket.category_name ?? 'Uncategorised' },
  { key: 'resolved', label: 'Resolved', initial: false, className: 'hd-when',
    td: (ticket) => (ticket.resolved_at ? relativeTime(ticket.resolved_at) : '—') },
  { key: 'incident_on', label: 'Date', initial: false, td: (ticket) => (ticket.incident_on ? dateTime(ticket.incident_on) : '—') },
  { key: 'serial_number', label: 'Serial No.', initial: false, td: (ticket) => ticket.serial_number || '—' },
  { key: 'make', label: 'Make', initial: false, td: (ticket) => ticket.make || '—' },
  { key: 'model_name', label: 'Model', initial: false, td: (ticket) => ticket.model_name || '—' },
  { key: 'asset_type', label: 'Asset Type', initial: false, td: (ticket) => ticket.asset_type || '—' },
  { key: 'contact_name', label: 'Contact Name', initial: false, td: (ticket) => ticket.contact_name || '—' },
  { key: 'contact_email', label: 'Contact Email', initial: false, td: (ticket) => ticket.contact_email || '—' },
  { key: 'contact_phone', label: 'Contact Number', initial: false, td: (ticket) => ticket.contact_phone || '—' },
  { key: 'pincode', label: 'Pincode', initial: false, td: (ticket) => ticket.pincode || '—' },
  { key: 'city', label: 'City', initial: false, td: (ticket) => ticket.city || '—' },
  { key: 'state', label: 'State', initial: false, td: (ticket) => ticket.state || '—' },
  { key: 'address', label: 'Address', initial: false, td: (ticket) => ticket.address || '—' },
  { key: 'sla', label: 'SLA', initial: false, td: (ticket) => ticket.sla || '—' },
]

const PRIORITIES_DESC = ['urgent', 'high', 'normal', 'low'] as const

/** P1 is the one that wakes somebody up. The four stored levels read as the P1-P4 an incident desk uses. */
const PRIORITY_P: Record<string, string> = { urgent: 'P1 - Critical', high: 'P2 - High', normal: 'P3 - Normal', low: 'P4 - Low' }

/** The incident's own details in two columns, read-only. Nothing renders for an ordinary ticket with none of them. */
export function IncidentDetails({ ticket }: { ticket: Ticket }) {
  const has = [ticket.customer_name, ticket.contact_name, ticket.contact_email, ticket.contact_phone, ticket.address,
    ticket.city, ticket.state, ticket.pincode, ticket.incident_on, ticket.serial_number, ticket.make, ticket.model_name,
    ticket.asset_type, ticket.sla].some(Boolean)
  if (!has) return null
  const groups: Array<{ title: string; keep?: boolean; rows: Array<[string, string | null | undefined, boolean?]> }> = [
    { title: 'Incident', keep: true, rows: [
      ['Incident date', ticket.incident_on ? dateTime(ticket.incident_on) : null],
      ['Priority', PRIORITY_P[ticket.priority] ?? ticket.priority],
      ['SLA', ticket.sla],
      ['Engineer', ticket.assigned_to_name],
    ] },
    { title: 'Equipment', rows: [
      ['Asset type', ticket.asset_type],
      ['Make', ticket.make],
      ['Model', ticket.model_name],
      ['Serial number', ticket.serial_number],
    ] },
    { title: 'Customer & contact', rows: [
      ['Customer', ticket.customer_name],
      ['Contact name', ticket.contact_name],
      ['Contact number', ticket.contact_phone],
      ['Contact email', ticket.contact_email],
    ] },
    { title: 'Service location', rows: [
      ['Address', ticket.address, true],
      ['City', ticket.city],
      ['State', ticket.state],
      ['Pincode', ticket.pincode],
    ] },
    { title: 'Record', keep: true, rows: [
      ['Created by', ticket.raised_by_name],
      ['Created date', dateTime(ticket.created_at)],
    ] },
  ]
  return (
    <div className="hd-incident">
      {groups.filter((g) => g.keep || g.rows.some(([, v]) => v)).map((g) => (
        <section key={g.title} className="hd-ig">
          <h4>{g.title}</h4>
          <dl className="hd-incident-grid">
            {g.rows.map(([label, value, wide]) => (
              <div key={label} className={wide ? 'is-wide' : undefined}>
                <dt>{label}</dt>
                <dd className={value ? undefined : 'is-none'}>{value || '—'}</dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  )
}

export default function Helpdesk() {
  const [params, setParams] = useSearchParams()
  const selected = params.get('t')
  /* A deep link from another module: "dispute this rejection" arrives as
     ?source_module=regularization&source_ref=<uuid>. Both or neither — the
     server rejects a half-filled pair with a 422 naming the field. */
  const sourceModule = params.get('source_module')
  const sourceRef = params.get('source_ref')

  const [openOnly, setOpenOnly] = useState(false)
  const [status, setStatus] = useState('')
  const [creating, setCreating] = useState(false)
  const ticketCols = useFormColumns('helpdesk-incident-form', INCIDENT_FIELDS, TICKET_COLUMNS, [], false)
  const columns = useColumns('my-tickets-v2', ticketCols)
  const categories = useQuery<Category[]>('hd-categories', () => api.get<Category[]>('/helpdesk/categories'))

  const key = `my-tickets:${status}:${openOnly}`
  const tickets = useQuery<Ticket[]>(key, () => {
    const query = status ? `?status=${status}` : openOnly ? '?open_only=true' : ''
    return api.get<Ticket[]>(`/helpdesk/tickets${query}`)
  })
  const stats = useQuery<{ avg_first_response_minutes: number | null } | null>('hd-stats', () =>
    api.get<{ avg_first_response_minutes: number | null }>('/helpdesk/stats').catch(() => null),
  )

  const incidentFields = useFieldModes('helpdesk-incident-form', INCIDENT_FIELDS)
  const counts = useMemo(() => {
    const all = tickets.data ?? []
    return {
      total: all.length,
      open: all.filter((t) => t.status === 'open' || t.status === 'in_progress').length,
    }
  }, [tickets.data])

  function select(id: string | null) {
    const next = new URLSearchParams(params)
    if (id) next.set('t', id)
    else next.delete('t')
    /* The source pair is a one-shot prefill for the raise form. Dropping it on
       navigation stops a stale ref riding along into an unrelated ticket. */
    next.delete('source_module')
    next.delete('source_ref')
    setParams(next, { replace: true })
  }

  const shown = selected
  const [search, setSearch] = useState('')
  const needle = search.trim().toLowerCase()
  const rows = (tickets.data ?? []).filter((t) => !needle || t.subject.toLowerCase().includes(needle)
    || String(t.ticket_no ?? '').includes(needle.replace(/^#?inc-?/, '')))
  const { pageRows, pager } = usePaged(rows, `${key}|${needle}`)

  // A link from another module ("dispute this rejection") lands on the new incident page with its pair intact.
  if (sourceModule !== null && sourceRef !== null) {
    return <Navigate to={`/helpdesk/new?source_module=${encodeURIComponent(sourceModule)}&source_ref=${encodeURIComponent(sourceRef)}`} replace />
  }

  if (tickets.error) {
    return <ErrorNote>{errorText(tickets.error, 'Could not load your tickets')}</ErrorNote>
  }

  return (
    <div>
      <div className={shown ? 'hd-split' : undefined}>
        <section className="card hd-list-card" style={{ opacity: tickets.refetching ? 0.6 : 1 }}>
          <div className="hd-bar">
            <div className="hd-bar-left">
              <h2 className="hd-list-title">My tickets <span className="hd-count">{counts.total}</span></h2>
              <div className="hd-seg" role="tablist" aria-label="Filter tickets">
                {([['all', 'All', !status && !openOnly], ['active', 'Active', !status && openOnly],
                   ['resolved', 'Resolved', status === 'resolved'], ['closed', 'Closed', status === 'closed']] as const).map(([key, label, on]) => (
                  <button key={key} type="button" role="tab" aria-selected={on} className={`hd-seg-btn${on ? ' is-on' : ''}`}
                          onClick={() => { setOpenOnly(key === 'active'); setStatus(key === 'resolved' || key === 'closed' ? key : '') }}>
                    {label}{key === 'active' && counts.open > 0 && <span className="hd-seg-n">{counts.open}</span>}
                  </button>
                ))}
              </div>
            </div>
            <div className="hd-bar-right">
              <label className="hd-search">
                <IconSearch size={15} />
                <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search ticket or subject" aria-label="Search tickets" />
              </label>
              {stats.data?.avg_first_response_minutes != null && <span className="hd-pill-avg">Avg response: {minutesText(stats.data.avg_first_response_minutes)}</span>}
              <ColumnSettings defs={ticketCols} order={columns.pref.order} hidden={columns.pref.hidden}
                              onSave={columns.save} onReset={columns.reset} />
              {/* Everyone raises incidents here; only an administrator picks the engineer inside the form. */}
              <button className="btn btn-primary hd-new-btn" onClick={() => setCreating(true)}><IconPlus size={15} /> New incident</button>
            </div>
          </div>
          {tickets.loading ? (
            <Loading />
          ) : rows.length === 0 ? (
            <EmptyState
              icon={<IconInfo size={22} />}
              title={status || openOnly || needle ? 'No tickets here' : 'No tickets yet'}
              body={status || openOnly || needle ? 'Try another filter or search.' : 'Raise a ticket and track it here.'}
              action={
                !status && !openOnly && !needle ? (
                  <button className="btn btn-primary" onClick={() => setCreating(true)}>
                    Raise your first ticket
                  </button>
                ) : undefined
              }
            />
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    {(columns.visible as TicketColumn[]).map((col) => (
                      <th key={col.key}>{col.label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {pageRows.map((ticket) => (
                    <tr key={ticket.id} className={`hd-row${ticket.id === shown ? ' hd-row-selected' : ''}`} onClick={() => select(ticket.id)}>
                      {(columns.visible as TicketColumn[]).map((col) => (
                        <td key={col.key} className={col.className}>{col.td(ticket, { select })}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {!tickets.loading && <Pager pager={pager} noun="ticket" />}
        </section>

        {creating && (
          <Dialog title="New incident" wide className="hd-create-dlg" onClose={() => setCreating(false)}
                  headAction={<IncidentFieldSettings fields={incidentFields} />}>
            <RaiseTicket
              compact
              fields={incidentFields}
              categories={categories.data ?? []}
              sourceModule={null}
              sourceRef={null}
              onCancel={() => setCreating(false)}
              onDone={(id) => { setCreating(false); tickets.reload(); select(id) }}
            />
          </Dialog>
        )}

        {shown && (
          <Dialog title="Ticket" wide onClose={() => select(null)}>
          <div className="hd-dialog-body">
            <MyTicket
              key={shown}
              ticketId={shown}
              onChanged={() => tickets.reload()}
            />
          </div>
          </Dialog>
        )}
      </div>
    </div>
  )
}

/* ---------------------------------------------------------------- raise --- */

/** `/helpdesk/new`: the create-incident form on a page of its own. */
export function NewIncident() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const sourceModule = params.get('source_module')
  const sourceRef = params.get('source_ref')
  const categories = useQuery<Category[]>('hd-categories', () => api.get<Category[]>('/helpdesk/categories'))
  const incidentFields = useFieldModes('helpdesk-incident-form', INCIDENT_FIELDS)
  return (
    <div>
      <div className="hd-page-head">
        <i className="hd-page-ic" aria-hidden><IconInfo size={22} /></i>
        <div className="hd-page-title">
          <div className="hd-crumb">Support <span>&rsaquo;</span> <b>Incident desk</b></div>
          <h1>New incident</h1>
        </div>
        <IncidentFieldSettings fields={incidentFields} />
        <button className="btn" onClick={() => navigate('/helpdesk')}>&larr; Back to incidents</button>
      </div>
      <RaiseTicket
        fields={incidentFields}
        categories={categories.data ?? []}
        sourceModule={sourceModule}
        sourceRef={sourceRef}
        onCancel={() => navigate('/helpdesk')}
        onDone={(id) => navigate(`/helpdesk?t=${id}`)}
      />
    </div>
  )
}

function RaiseTicket({
  compact = false,
  fields: givenFields,
  categories,
  sourceModule,
  sourceRef,
  onCancel,
  onDone,
}: {
  compact?: boolean
  /** The company's field setup, when the caller also shows the settings button. */
  fields?: IncidentFieldModes
  categories: Category[]
  sourceModule: string | null
  sourceRef: string | null
  onCancel: () => void
  onDone: (id: string) => void
}) {
  const nowLocal = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16)
  const blank = {
    incident_on: nowLocal(), priority: 'normal', category_id: '', problem: '', details: '', sla: '', engineer: '',
    asset_type: '', make: '', model_name: '', serial_number: '',
    customer_id: '', customer_name: '', contact_name: '', contact_email: '', contact_phone: '',
    address: '', city: '', state: '', pincode: '',
  }
  const [f, setF] = useState(blank)
  const ownFields = useFieldModes('helpdesk-incident-form', INCIDENT_FIELDS)
  const fields = givenFields ?? ownFields
  const fm = fields.mode
  const rq = (key: string) => fm(key) === 'mandatory'
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const linked = sourceModule !== null && sourceRef !== null
  const { user: formUser } = useAuth()
  /* Only an administrator names the engineer. Anyone else's ticket goes to their manager, and an administrator assigns it. */
  const staffForm = canAdminister(formUser)
  /* The engineer to send: only an administrator chooses one, from the helpdesk engineers' department. */
  const engineersQ = useQuery<Array<{ id: string; full_name: string }>>('hd-engineers', () => (staffForm
    ? api.get<Array<{ id: string; full_name: string }>>('/helpdesk/engineers').catch(() => [])
    : Promise.resolve([])))
  const engineers = engineersQ.data ?? []
  const nextQ = useQuery<{ next_ticket_no: number } | null>('hd-next-no', () => api.get<{ next_ticket_no: number }>('/helpdesk/tickets/next-number').catch(() => null))
  const set = (patch: Partial<typeof f>) => setF((prev) => ({ ...prev, ...patch }))

  // The contact block starts as the person raising it, read from their own profile. Only fields still empty are filled,
  // so a slow load never overwrites what has already been typed or picked.
  const { user } = useAuth()
  const profileQ = useQuery<EmployeeProfile | null>('hd-my-profile', () => api.get<EmployeeProfile>('/people/me').catch(() => null))
  const mine = useMemo(() => {
    const p = profileQ.data
    return {
      customer_name: p?.full_name ?? user?.full_name ?? '',
      contact_name: p?.full_name ?? user?.full_name ?? '',
      contact_email: p?.email ?? user?.email ?? '',
      contact_phone: user?.phone ?? p?.alternate_phone ?? '',
      address: p?.current_address ?? '',
      city: p?.current_city ?? '',
      state: p?.current_state ?? '',
      pincode: p?.current_postal_code ?? '',
    }
  }, [profileQ.data, user])
  useEffect(() => {
    setF((prev) => {
      const next = { ...prev }
      for (const key of Object.keys(mine) as Array<keyof typeof mine>) if (!prev[key]) next[key] = mine[key] ?? ''
      return next
    })
  }, [mine])

  /* Typing a serial number looks the asset up in Asset Management and fills the equipment, SLA,
     location and (when it is issued to someone) the contact. Fields the asset leaves blank are kept. */
  const [assetHit, setAssetHit] = useState<'found' | 'none' | null>(null)
  useEffect(() => {
    const serial = f.serial_number.trim()
    if (serial.length < 3) { setAssetHit(null); return }
    let cancelled = false
    const timer = setTimeout(() => {
      api.get<AssetLookup | null>(`/helpdesk/asset-lookup?serial=${encodeURIComponent(serial)}`)
        .then((a) => {
          if (cancelled) return
          if (!a) { setAssetHit('none'); return }
          setAssetHit('found')
          const keep = (v: string | null | undefined, old: string) => (v && v.trim() ? v.trim() : old)
          setF((prev) => {
            const next = {
              ...prev,
              asset_type: keep(CATEGORY_LABEL[a.category] ?? a.category, prev.asset_type),
              make: keep(a.make, prev.make),
              model_name: keep(a.model_name, prev.model_name),
              sla: keep(a.sla, prev.sla),
              address: keep(a.address, prev.address),
              city: keep(a.city, prev.city),
              state: keep(a.state, prev.state),
              pincode: keep((a.pincode ?? '').replace(/\D/g, '').slice(0, 6), prev.pincode),
            }
            if (a.holder_name) {
              next.customer_id = staffForm && a.holder_id ? a.holder_id : prev.customer_id
              next.customer_name = a.holder_name
              next.contact_name = a.holder_name
              next.contact_email = keep(a.holder_email, prev.contact_email)
            } else if (a.user_name) {
              next.customer_name = a.user_name
              next.contact_name = a.user_name
            }
            return next
          })
        })
        .catch(() => { if (!cancelled) setAssetHit(null) })
    }, 450)
    return () => { cancelled = true; clearTimeout(timer) }
    // Only a change to the serial number triggers a lookup.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [f.serial_number])

  async function submit(event: FormEvent) {
    event.preventDefault()
    const missing = INCIDENT_FIELDS.filter((d) => !d.fixed && rq(d.key) && (d.key !== 'engineer' || staffForm)
      && !String(f[d.key as keyof typeof f] ?? '').trim()).map((d) => d.label)
    if (missing.length) { setError(`Please fill in: ${missing.join(', ')}.`); return }
    if (f.pincode.trim() !== '' && !/^\d{6}$/.test(f.pincode.trim())) { setError('Pincode must be 6 digits.'); return }
    setBusy(true)
    setError(null)
    try {
      const problem = (fm('problem') !== 'hide' ? f.problem.trim() : '')
        || ['Incident', f.asset_type.trim(), [f.make.trim(), f.model_name.trim()].filter(Boolean).join(' '), f.serial_number.trim()].filter(Boolean).join(' - ')
      const created = await api.post<Ticket>('/helpdesk/tickets', {
        // The problem summary is the subject; the server also wants a description, which is the extra detail or else the same words.
        subject: problem,
        description: f.details.trim() || problem,
        category_id: f.category_id || null,
        priority: f.priority,
        sla: f.sla.trim() || null,
        assigned_to: staffForm && f.engineer ? f.engineer : null,
        asset_type: f.asset_type.trim() || null,
        make: f.make.trim() || null,
        model_name: f.model_name.trim() || null,
        serial_number: f.serial_number.trim() || null,
        incident_on: f.incident_on ? new Date(f.incident_on).toISOString() : null,
        customer_name: f.customer_name.trim() || null,
        contact_name: f.contact_name.trim() || null,
        contact_email: f.contact_email.trim() || null,
        contact_phone: f.contact_phone.trim() || null,
        address: f.address.trim() || null,
        city: f.city.trim() || null,
        state: f.state.trim() || null,
        pincode: f.pincode.trim() || null,
        /* Both or neither. The server refuses a ref the raiser cannot already
           see, so a link that does not belong to them fails at write time
           rather than becoming a probe for which ids exist. */
        source_module: linked ? sourceModule : null,
        source_ref: linked ? sourceRef : null,
      })
      onDone(created.id)
    } catch (err) {
      setError(errorText(err, 'Could not raise the incident'))
    } finally {
      setBusy(false)
    }
  }

  const nextId = nextQ.data ? `#INC-${nextQ.data.next_ticket_no}` : '#INC-'
  const catName = categories.find((c) => c.id === f.category_id)?.name
  const place = [f.address, [f.city, f.state].filter(Boolean).join(', ')].filter(Boolean).join(', ')
  const pickedP = PRIORITIES_DESC.find((p) => p === f.priority) ?? 'normal'

  /* Every field as an element, so the company's order and Show / Mandatory / Hide (Settings) can place them. */
  const fieldNodes: Record<string, ReactNode> = {
    serial_number: fm('serial_number') !== 'hide' && (
            <label className="hd-f"><span className="hd-lab-row">Serial No. {rq('serial_number') && <b className="lf-req">*</b>}
              {assetHit === 'found' && <em className="hd-asset-ok">Asset found</em>}
              {assetHit === 'none' && <em>Not in assets</em>}</span>
              <input value={f.serial_number} maxLength={120} onChange={(e) => set({ serial_number: e.target.value })} />
            </label>
          ),
    incident_on: fm('incident_on') !== 'hide' && (
            <label className="hd-f"><span className="hd-lab-row">Date {rq('incident_on') && <b className="lf-req">*</b>}
              <button type="button" className="hd-linkbtn" onClick={() => set({ incident_on: nowLocal() })}>Now</button></span>
              <input type="datetime-local" value={f.incident_on} onChange={(e) => set({ incident_on: e.target.value })} />
            </label>
          ),
    make: fm('make') !== 'hide' && (
            <label className="hd-f"><span className="hd-lab-row">Make {rq('make') && <b className="lf-req">*</b>}</span>
              <input value={f.make} maxLength={120} onChange={(e) => set({ make: e.target.value })} placeholder="e.g., HP, Dell" />
            </label>
          ),
    model_name: fm('model_name') !== 'hide' && (
            <label className="hd-f"><span className="hd-lab-row">Model {rq('model_name') && <b className="lf-req">*</b>}</span>
              <input value={f.model_name} maxLength={120} onChange={(e) => set({ model_name: e.target.value })} />
            </label>
          ),
    priority: fm('priority') !== 'hide' && (
            <label className="hd-f"><span className="hd-lab-row">Priority</span>
              <select value={f.priority} onChange={(e) => set({ priority: e.target.value })}>
                {PRIORITIES_DESC.map((p) => <option key={p} value={p}>{PRIORITY_P[p]}</option>)}
              </select>
            </label>
          ),
    problem: fm('problem') !== 'hide' && (
            <label className="hd-f"><span className="hd-lab-row">Problem {rq('problem') && <b className="lf-req">*</b>}</span>
              <textarea rows={3} maxLength={300} autoFocus value={f.problem} onChange={(e) => set({ problem: e.target.value })}
                        placeholder="Describe the problem" />
            </label>
          ),
    asset_type: fm('asset_type') !== 'hide' && (
            <label className="hd-f"><span className="hd-lab-row">Asset Type {rq('asset_type') && <b className="lf-req">*</b>}</span>
              <select value={f.asset_type} onChange={(e) => set({ asset_type: e.target.value })}>
                <option value="">Select</option>
                {f.asset_type && !ASSET_TYPES.includes(f.asset_type) && <option value={f.asset_type}>{f.asset_type}</option>}
                {ASSET_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </label>
          ),
    engineer: staffForm && fm('engineer') !== 'hide' && (
            <label className="hd-f"><span className="hd-lab-row">Engineer {rq('engineer') && <b className="lf-req">*</b>}</span>
              <select value={f.engineer} onChange={(e) => set({ engineer: e.target.value })}>
                <option value="">Not assigned</option>
                {engineers.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
              </select>
            </label>
          ),
    contact_name: fm('contact_name') !== 'hide' && (
            <label className="hd-f"><span className="hd-lab-row">Contact Name {rq('contact_name') && <b className="lf-req">*</b>}</span>
              <input value={f.contact_name} maxLength={160} onChange={(e) => set({ contact_name: e.target.value })} />
            </label>
          ),
    contact_email: fm('contact_email') !== 'hide' && (
            <label className="hd-f"><span className="hd-lab-row">Contact Email {rq('contact_email') && <b className="lf-req">*</b>}</span>
              <input type="email" value={f.contact_email} maxLength={200} onChange={(e) => set({ contact_email: e.target.value })} />
            </label>
          ),
    contact_phone: fm('contact_phone') !== 'hide' && (
            <label className="hd-f"><span className="hd-lab-row">Contact Number {rq('contact_phone') && <b className="lf-req">*</b>}</span>
              <input value={f.contact_phone} maxLength={40} inputMode="tel" onChange={(e) => set({ contact_phone: e.target.value })} />
            </label>
          ),
    pincode: fm('pincode') !== 'hide' && (
            <label className="hd-f"><span className="hd-lab-row">Pincode {rq('pincode') && <b className="lf-req">*</b>}</span>
              <input value={f.pincode} maxLength={6} inputMode="numeric" placeholder="6 digits" onChange={(e) => set({ pincode: e.target.value.replace(/\D/g, '').slice(0, 6) })} />
            </label>
          ),
    city: fm('city') !== 'hide' && (
            <label className="hd-f"><span className="hd-lab-row">City {rq('city') && <b className="lf-req">*</b>}</span>
              <input value={f.city} maxLength={120} onChange={(e) => set({ city: e.target.value })} />
            </label>
          ),
    state: fm('state') !== 'hide' && (
            <label className="hd-f"><span className="hd-lab-row">State {rq('state') && <b className="lf-req">*</b>}</span>
              <input value={f.state} maxLength={120} onChange={(e) => set({ state: e.target.value })} />
            </label>
          ),
    address: fm('address') !== 'hide' && (
            <label className="hd-f"><span className="hd-lab-row">Address {rq('address') && <b className="lf-req">*</b>}</span>
              <input value={f.address} maxLength={2000} onChange={(e) => set({ address: e.target.value })} />
            </label>
          ),
    sla: fm('sla') !== 'hide' && (
            <label className="hd-f"><span className="hd-lab-row">SLA {rq('sla') && <b className="lf-req">*</b>}</span>
              <input value={f.sla} maxLength={500} onChange={(e) => set({ sla: e.target.value })} placeholder="e.g., 24x7" />
            </label>
          ),
  }

  return (
    <form className={`hd-create${compact ? ' is-compact' : ''}`} onSubmit={submit}>
      {!compact && <header className="hd-create-head">
        <i className="hd-create-ic" aria-hidden><IconPlus size={18} /></i>
        <div>
          <h2>Create incident</h2>
        </div>
        <span className="hd-nextid">Next ID: {nextId}</span>
      </header>}

      <div className="hd-create-grid">
        <div className="hd-create-main">
          {error && <ErrorNote>{error}</ErrorNote>}
          {linked && (
            <div className="hd-source">
              <IconInfo size={14} />
              <span className="hd-source-mod">{sourceModule}</span>
              <span>Linked to this item</span>
            </div>
          )}

          <div className="hd-two hd-flat">
            {fields.orderOf('incident').map((key) => <Fragment key={key}>{fieldNodes[key]}</Fragment>)}
          </div>

          <div className="hd-create-foot">
            <button type="button" className="hd-linkbtn" onClick={() => setF({ ...blank, incident_on: nowLocal(), ...mine })}>Reset</button>
            <button type="button" className="btn" onClick={onCancel}>Close</button>
            <button className="btn btn-primary" disabled={busy || (rq('problem') && !f.problem.trim())}>{busy ? 'Submitting...' : 'Submit'}</button>
          </div>
        </div>

        {!compact && <aside className="hd-create-side">
          <div className="hd-lab hd-live">Ticket preview <em>Live</em></div>
          <div className="hd-pv">
            <div className="hd-pv-top"><code>{nextId}</code><span className={`hd-pv-p hd-pc-${pickedP}`}><i aria-hidden />{PRIORITY_P[pickedP]}</span></div>
            <div className="hd-pv-sub">Subject</div>
            <div className={`hd-pv-title${f.problem.trim() ? '' : ' is-empty'}`}>{f.problem.trim() || 'Enter a problem summary to preview...'}</div>
            <div className="hd-pv-meta">{catName && <span className="hd-chip">{catName}</span>}<span>{f.incident_on ? dateTime(new Date(f.incident_on).toISOString()) : ''}</span></div>
            {f.sla.trim() && <div className="hd-pv-loc">SLA: {f.sla.trim()}</div>}
            {[f.asset_type, f.make, f.model_name, f.serial_number].some((x) => x.trim()) && (
              <div className="hd-pv-loc">{[f.asset_type, f.make, f.model_name].filter((x) => x.trim()).join(' ')}{f.serial_number.trim() ? ` - ${f.serial_number.trim()}` : ''}</div>
            )}
            <div className="hd-pv-sub">Customer &amp; contact</div>
            <div className="hd-pv-cust">
              <i aria-hidden>{(f.customer_name || f.contact_name || '?').split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase()}</i>
              <div>
                <b>{f.customer_name || f.contact_name || '-'}</b>
                <span>{[f.customer_name ? f.contact_name : '', f.contact_phone].filter(Boolean).join(' \u00B7 ')}</span>
                {f.contact_email && <code>{f.contact_email}</code>}
              </div>
            </div>
            {place && <div className="hd-pv-loc">{place}{f.pincode ? ` - ${f.pincode}` : ''}</div>}
          </div>
        </aside>}
      </div>
    </form>
  )
}

/* --------------------------------------------------------------- detail --- */

function MyTicket({
  ticketId,
  onChanged,
}: {
  ticketId: string
  onChanged: () => void
}) {
  const detail = useQuery<TicketDetail>(`hd-ticket:${ticketId}`, () =>
    api.get<TicketDetail>(`/helpdesk/tickets/${ticketId}`),
  )
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  if (detail.loading) return <Loading />
  if (detail.error) return <ErrorNote>{errorText(detail.error, 'Could not load the ticket')}</ErrorNote>
  const ticket = detail.data
  if (!ticket) return <Empty>That ticket is no longer available.</Empty>

  async function act(path: string, failure: string) {
    setBusy(true)
    setError(null)
    try {
      await api.post(path)
      detail.reload()
      onChanged()
    } catch (err) {
      setError(errorText(err, failure))
    } finally {
      setBusy(false)
    }
  }

  const isClosed = ticket.status === 'closed'

  return (
    <div className="hd-detail">
      <div className="hd-detail-head">
        <div style={{ minWidth: 0, flex: 1 }}>
          <h2 className="hd-detail-title">{ticket.ticket_no ? <code className="hd-no">#INC-{ticket.ticket_no}</code> : null}{ticket.subject}</h2>
          <div className="hd-detail-meta">
            <span>{ticket.category_name ?? 'Uncategorised'}</span>
            <span className={`hd-ptxt hd-ptxt-${ticket.priority}`}>{PRIORITY_P[ticket.priority] ?? ticket.priority}</span>
            <span className="hd-when">Raised {relativeTime(ticket.created_at)}</span>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginLeft: 'auto' }}>
          <TicketStatusPill value={ticket.status} />
        </div>
      </div>

      {(ticket.customer_name || ticket.contact_name || ticket.assigned_to_name) && (
        <div className="hd-strip">
          {ticket.customer_name && <b>{ticket.customer_name}</b>}
          {ticket.contact_name && <span>{ticket.contact_name}{ticket.contact_phone ? ` (${ticket.contact_phone})` : ''}</span>}
          {ticket.contact_email && <code>{ticket.contact_email}</code>}
          <em>{ticket.assigned_to_name ? `Handled by ${ticket.assigned_to_name}` : 'Not picked up yet'}</em>
        </div>
      )}

      <SourceBackLink path={`/helpdesk/tickets/${ticket.id}/source`} />

      {ticket.description !== ticket.subject && <p className="hd-body">{ticket.description}</p>}

      <IncidentDetails ticket={ticket} />

      {/* Two timestamps, two facts. `resolved_at` is cleared when a ticket is
          reopened, and `closed_at` is separate because a ticket can be closed
          without ever having been resolved — a duplicate, or one the raiser
          withdrew. Folding them into one "finished on" line would report a fix
          that nobody delivered. */}
      <div className="hd-facts">
        <Fact label="Category" value={ticket.category_name} none="Uncategorised" />
        <Fact label="Handled by" value={ticket.assigned_to_name} none="Not picked up yet" />
        <Fact
          label="Resolved"
          value={ticket.resolved_at ? dateTime(ticket.resolved_at) : null}
          none="Not resolved"
        />
        <Fact
          label="Closed"
          value={ticket.closed_at ? dateTime(ticket.closed_at) : null}
          none="Not closed"
        />
      </div>

      {error && <ErrorNote>{error}</ErrorNote>}

      <div className="hd-toolbar">
        {ticket.status === 'resolved' && (
          <button
            className="btn btn-sm"
            disabled={busy}
            onClick={() => act(`/helpdesk/tickets/${ticket.id}/reopen`, 'Could not reopen the ticket')}
          >
            This is not fixed — reopen
          </button>
        )}
        {!isClosed && (
          <button
            className="btn btn-sm"
            disabled={busy}
            onClick={() => {
              if (!window.confirm('Withdraw this ticket? It closes without being resolved.')) return
              void act(`/helpdesk/tickets/${ticket.id}/close`, 'Could not close the ticket')
            }}
          >
            Withdraw
          </button>
        )}
      </div>

      <div>
        <div className="card-head">
          <h3 className="card-title">Replies</h3>
        </div>
        {ticket.comments.length === 0 ? (
          <Empty>No replies yet. You will get a notification when somebody answers.</Empty>
        ) : (
          <div className="hd-thread">
            {ticket.comments.map((comment) => (
              /* Every comment reaching this page is a public one — the server's
                 employee-facing type pins the flag to `false` and raises rather
                 than serialising anything else. So there is no badge, no
                 filter and no toggle here: there is nothing to distinguish. */
              <article className={`hd-comment ${comment.author_id === ticket.raised_by ? 'is-customer' : 'is-support'}`} key={comment.id}>
                <Avatar name={comment.author_name ?? 'Former colleague'} small />
                <div className="hd-comment-card">
                  <div className="hd-comment-head">
                    <span className="hd-comment-who">{comment.author_name ?? 'Former colleague'}</span>
                    <span className="hd-comment-badge">{comment.author_id === ticket.raised_by ? 'Customer' : 'Support engineer'}</span>
                    <span className="hd-comment-when">{dateTime(comment.created_at)}</span>
                  </div>
                  <div className="hd-comment-body">{comment.body}</div>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>

      {isClosed ? (
        <p className="hd-note">
          This ticket is closed. Raise a new one to continue the conversation.
        </p>
      ) : (
        <ReplyBox
          ticketId={ticket.id}
          onDone={() => {
            detail.reload()
            onChanged()
          }}
        />
      )}
    </div>
  )
}

function Fact({ label, value, none }: { label: string; value: string | null; none: string }) {
  return (
    <div className="hd-fact">
      <span className="hd-fact-label">{label}</span>
      <span className={value ? 'hd-fact-value' : 'hd-fact-none'}>{value ?? none}</span>
    </div>
  )
}

/**
 * The employee's reply box.
 *
 * There is no audience control here and there must never be one. The request
 * schema behind this call has no `is_internal` field and forbids extras, so an
 * employee cannot author an internal note even by hand — this form simply has
 * nothing to offer that would correspond to one.
 */
function ReplyBox({ ticketId, onDone }: { ticketId: string; onDone: () => void }) {
  const [body, setBody] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await api.post(`/helpdesk/tickets/${ticketId}/comments`, { body: body.trim() })
      setBody('')
      onDone()
    } catch (err) {
      setError(errorText(err, 'Could not post your reply'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="hd-composer" onSubmit={submit}>
      {error && <ErrorNote>{error}</ErrorNote>}
      <textarea
        value={body}
        onChange={(e) => setBody(e.target.value)}
        rows={3}
        maxLength={10000}
        placeholder="Add anything that would help, or answer a question they asked."
        aria-label="Your reply"
      />
      <div>
        <button className="btn btn-primary btn-sm" disabled={busy || body.trim() === ''}>
          {busy ? 'Sending…' : 'Send reply'}
        </button>
      </div>
    </form>
  )
}

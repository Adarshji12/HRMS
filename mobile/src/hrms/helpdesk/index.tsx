/* Help Desk on the phone: raise an incident, follow your own tickets and reply; helpdesk staff also
 * work their queue (reply, internal note, start / resolve / close / reopen, take a ticket).
 * Categories and the form's field setup stay on the web; the form follows that setup. */
import { Fragment, useEffect, useMemo, useState } from 'react'
import { api, errText, type User } from '../../api'
import { Badge, Bar, Btn, Chips, Confirm, DateField, Fab, FormGroup, FormScreen, IconBtn, KV, RecordCard, Section, SelectField, Tabs, TextArea, TextField, useToast, type Tone } from '../../kit'
import { useNav } from '../../nav'
import { Empty, ErrorBox, Spinner, fmtDateTime, useLoad } from '../../ui'
import './helpdesk.css'

/* ------------------------------------------------------------------ types -- */
interface Ticket {
  id: string; ticket_no: number | null; subject: string; description: string; status: string; priority: string
  category_id: string | null; category_name: string | null; raised_by: string | null; raised_by_name: string | null
  assigned_to: string | null; assigned_to_name: string | null; created_at: string; resolved_at: string | null; closed_at: string | null
  incident_on: string | null; customer_name: string | null; contact_name: string | null; contact_email: string | null; contact_phone: string | null
  address: string | null; city: string | null; state: string | null; pincode: string | null
  serial_number: string | null; make: string | null; model_name: string | null; asset_type: string | null; sla: string | null
  comment_count?: number; internal_comment_count?: number
}
interface Comment { id: string; author_name: string | null; body: string; created_at: string; is_internal?: boolean; author_role?: string | null }
interface Detail extends Ticket { comments: Comment[] }
interface Category { id: string; name: string; is_active: boolean }
interface FieldPref { modes: Record<string, 'show' | 'mandatory' | 'hide'>; order: string[] }
interface Asset { category: string; make: string | null; model_name: string | null; sla: string | null; address: string | null; city: string | null; state: string | null; pincode: string | null; user_name: string | null; holder_name: string | null; holder_email: string | null }
interface Person { id: string; full_name: string; role: string; is_active: boolean }

/* ------------------------------------------------------------------ rules -- */
const STATUS: Record<string, { label: string; tone: Tone }> = {
  open: { label: 'Open', tone: 'warn' }, in_progress: { label: 'In progress', tone: 'info' },
  resolved: { label: 'Resolved', tone: 'good' }, closed: { label: 'Closed', tone: 'mute' },
}
const PRIORITY: Record<string, string> = { urgent: 'P1 - Critical', high: 'P2 - High', normal: 'P3 - Normal', low: 'P4 - Low' }
const ASSET_TYPES = ['Laptop', 'Desktop', 'Monitor', 'Mobile phone', 'Tablet', 'SIM', 'ID card', 'Printer / scanner', 'Networking', 'Furniture', 'Vehicle', 'Machinery / equipment', 'Software licence', 'Subscription', 'Domain / hosting', 'Insurance policy', 'AMC / service contract']
const ASSET_LABEL: Record<string, string> = { laptop: 'Laptop', desktop: 'Desktop', monitor: 'Monitor', mobile: 'Mobile phone', tablet: 'Tablet', sim: 'SIM', id_card: 'ID card', printer: 'Printer / scanner', networking: 'Networking', furniture: 'Furniture', vehicle: 'Vehicle', machinery: 'Machinery / equipment', software_license: 'Software licence', subscription: 'Subscription', domain_hosting: 'Domain / hosting', insurance: 'Insurance policy', amc: 'AMC / service contract' }
/** Same fields, labels and default order as the web form (Settings on the web decides show / mandatory / hide). */
const FIELDS: [string, string][] = [['serial_number', 'Serial No.'], ['incident_on', 'Date'], ['make', 'Make'], ['model_name', 'Model'], ['priority', 'Priority'], ['problem', 'Problem'], ['asset_type', 'Asset Type'], ['engineer', 'Engineer'], ['contact_name', 'Contact Name'], ['contact_email', 'Contact Email'], ['contact_phone', 'Contact Number'], ['pincode', 'Pincode'], ['city', 'City'], ['state', 'State'], ['address', 'Address'], ['sla', 'SLA']]
const DEFAULT_MODE: Record<string, 'show' | 'mandatory'> = { problem: 'mandatory' }

const admin = (u: User) => u.role === 'owner' || u.role === 'admin'
/** Server rule (require_helpdesk_staff): a role that sees other people's data, and the flag not switched off. */
export const isHelpdeskStaff = (u: User) => {
  const r = u as unknown as Record<string, unknown>
  const team = u.data_scope ? u.data_scope !== 'self' : ['owner', 'admin', 'manager'].includes(u.role)
  return team && r.can_manage_helpdesk !== false
}
const ticketNo = (t: Ticket) => (t.ticket_no ? `#INC-${t.ticket_no}` : null)
const StatusBadge = ({ status }: { status: string }) => <Badge tone={STATUS[status]?.tone ?? 'mute'}>{STATUS[status]?.label ?? status}</Badge>
const nowLocal = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16)

/* ------------------------------------------------------------------ entry -- */
type View = 'mine' | 'queue'
export default function HelpDesk({ user }: { user: User }) {
  const staff = isHelpdeskStaff(user)
  const [view, setView] = useState<View>('mine')
  const [n, setN] = useState(0)
  return (
    <>
      <Bar title="Help Desk" right={<IconBtn icon="refresh" label="Refresh" onClick={() => setN((x) => x + 1)} />} />
      {staff && <Tabs<View> value={view} onChange={setView} tabs={[{ value: 'mine', label: 'My tickets' }, { value: 'queue', label: 'Queue' }]} />}
      {view === 'mine' ? <MyTickets key={n} user={user} /> : <QueueList key={n} user={user} />}
    </>
  )
}

/* ------------------------------------------------------------- my tickets -- */
type MineFilter = 'active' | 'resolved' | 'closed' | 'all'
function MyTickets({ user }: { user: User }) {
  const { push } = useNav()
  const q = useLoad(() => api.get<Ticket[]>('/helpdesk/tickets'), [])
  const [f, setF] = useState<MineFilter>('active')
  const all = q.data ?? []
  const rows = all.filter((t) => f === 'all' || (f === 'active' ? t.status === 'open' || t.status === 'in_progress' : t.status === f))
  const count = (k: MineFilter) => all.filter((t) => k === 'all' || (k === 'active' ? t.status === 'open' || t.status === 'in_progress' : t.status === k)).length
  return (
    <main className="list">
      <Chips<MineFilter> value={f} onChange={setF} options={[
        { value: 'active', label: `Open ${count('active')}` }, { value: 'resolved', label: `Resolved ${count('resolved')}` },
        { value: 'closed', label: `Closed ${count('closed')}` }, { value: 'all', label: `All ${all.length}` }]} />
      {q.loading && !q.data ? <Spinner /> : q.error ? <ErrorBox text={q.error} retry={q.reload} />
        : rows.length === 0 ? <Empty text={all.length ? 'Nothing here' : 'No tickets yet'} />
        : rows.map((t) => (
          <RecordCard key={t.id} title={t.subject} badge={<StatusBadge status={t.status} />}
            lines={[[ticketNo(t), PRIORITY[t.priority] ?? t.priority].filter(Boolean).join(' · '), t.assigned_to_name && `Engineer: ${t.assigned_to_name}`, fmtDateTime(t.created_at)]}
            onClick={() => push(<TicketScreen id={t.id} user={user} staffView={false} onChanged={q.reload} />)} />
        ))}
      <Fab label="New incident" onClick={() => push(<NewIncident user={user} onDone={q.reload} />)} />
    </main>
  )
}

/* ------------------------------------------------------------------ queue -- */
type QueueFilter = 'mine' | 'unassigned' | 'all'
function QueueList({ user }: { user: User }) {
  const { push } = useNav()
  const isAdmin = admin(user)
  const [f, setF] = useState<QueueFilter>('all')
  const [closed, setClosed] = useState(false)
  const q = useLoad(() => api.get<Ticket[]>(`/helpdesk/staff/tickets?open_only=${!closed}`), [closed])
  const all = q.data ?? []
  const rows = all.filter((t) => f === 'all' || (f === 'mine' ? t.assigned_to === user.id : !t.assigned_to))
  return (
    <main className="list">
      <Chips<QueueFilter> value={f} onChange={setF} options={[
        { value: 'mine', label: `Assigned to me ${all.filter((t) => t.assigned_to === user.id).length}` },
        ...(isAdmin ? [{ value: 'unassigned' as const, label: `Unassigned ${all.filter((t) => !t.assigned_to).length}` }] : []),
        { value: 'all', label: `All ${all.length}` }]} />
      <Chips<'open' | 'closed'> value={closed ? 'closed' : 'open'} onChange={(v) => setClosed(v === 'closed')}
        options={[{ value: 'open', label: 'Open only' }, { value: 'closed', label: 'Include closed' }]} />
      {q.loading && !q.data ? <Spinner /> : q.error ? <ErrorBox text={q.error} retry={q.reload} />
        : rows.length === 0 ? <Empty text="No tickets" />
        : rows.map((t) => (
          <RecordCard key={t.id} title={t.subject} badge={<StatusBadge status={t.status} />}
            lines={[[ticketNo(t), PRIORITY[t.priority] ?? t.priority].filter(Boolean).join(' · '),
              t.raised_by_name && `Raised by ${t.raised_by_name}`, `Engineer: ${t.assigned_to_name ?? 'Not assigned'}`, fmtDateTime(t.created_at)]}
            onClick={() => push(<TicketScreen id={t.id} user={user} staffView onChanged={q.reload} />)} />
        ))}
    </main>
  )
}

/* ----------------------------------------------------------------- ticket -- */
function TicketScreen({ id, user, staffView, onChanged }: { id: string; user: User; staffView: boolean; onChanged: () => void }) {
  const toast = useToast()
  const base = staffView ? `/helpdesk/staff/tickets/${id}` : `/helpdesk/tickets/${id}`
  const q = useLoad(() => api.get<Detail>(base), [base])
  const [busy, setBusy] = useState<string | null>(null)
  const [ask, setAsk] = useState<null | { label: string; path: string; danger?: boolean }>(null)
  const t = q.data
  const reload = () => { void q.reload(); onChanged() }

  async function act(key: string, call: () => Promise<unknown>, ok: string) {
    if (busy) return
    setBusy(key)
    try { await call(); toast(ok); reload() } catch (e) { toast(errText(e), 'err') } finally { setBusy(null) }
  }

  if (q.loading && !t) return <><Bar title="Ticket" /><Spinner /></>
  if (q.error || !t) return <><Bar title="Ticket" /><ErrorBox text={q.error ?? 'Not found'} retry={q.reload} /></>

  const closed = t.status === 'closed'
  // The detail carries the note counters only for people entitled to internal notes (admin or assignee).
  const notesAllowed = staffView && t.internal_comment_count !== undefined
  const takeable = staffView && admin(user) && t.assigned_to !== user.id
  const place = [t.address, t.city, t.state, t.pincode].filter(Boolean).join(', ')

  return (
    <>
      <Bar title={ticketNo(t) ?? 'Ticket'} right={<IconBtn icon="refresh" label="Refresh" onClick={() => void q.reload()} />} />
      <main className="list">
        <Section title="Details" right={<StatusBadge status={t.status} />}>
          <p className="hd-subj">{t.subject}</p>
          <KV label="Priority" value={PRIORITY[t.priority] ?? t.priority} />
          {t.category_name && <KV label="Category" value={t.category_name} />}
          {staffView && <KV label="Raised by" value={t.raised_by_name} />}
          <KV label="Engineer" value={t.assigned_to_name ?? 'Not assigned'} />
          <KV label="Raised" value={fmtDateTime(t.created_at)} />
          {t.incident_on && <KV label="Incident date" value={fmtDateTime(t.incident_on)} />}
          {t.resolved_at && <KV label="Resolved" value={fmtDateTime(t.resolved_at)} />}
          {t.closed_at && <KV label="Closed" value={fmtDateTime(t.closed_at)} />}
          {t.description && t.description !== t.subject && <p className="hd-desc">{t.description}</p>}
        </Section>

        {[t.asset_type, t.make, t.model_name, t.serial_number, t.sla].some(Boolean) && (
          <Section title="Equipment" collapsible>
            {t.asset_type && <KV label="Asset type" value={t.asset_type} />}
            {(t.make || t.model_name) && <KV label="Make / model" value={[t.make, t.model_name].filter(Boolean).join(' ')} />}
            {t.serial_number && <KV label="Serial No." value={t.serial_number} />}
            {t.sla && <KV label="SLA" value={t.sla} />}
          </Section>
        )}
        {[t.contact_name, t.customer_name, t.contact_phone, t.contact_email, place].some(Boolean) && (
          <Section title="Contact" collapsible>
            {(t.contact_name || t.customer_name) && <KV label="Name" value={t.contact_name ?? t.customer_name} />}
            {t.contact_phone && <KV label="Phone" value={t.contact_phone} href={`tel:${t.contact_phone.replace(/[^\d+]/g, '')}`} />}
            {t.contact_email && <KV label="Email" value={t.contact_email} href={`mailto:${t.contact_email}`} />}
            {place && <KV label="Address" value={place} />}
          </Section>
        )}

        <div className="hd-actions">
          {staffView ? (
            <>
              {takeable && <Btn busy={busy === 'take'} onClick={() => void act('take', () => api.post(`/helpdesk/staff/tickets/${t.id}/assign`, { assignee_id: user.id }), 'Assigned to you')}>Assign to me</Btn>}
              {t.status === 'open' && <Btn busy={busy === 'start'} onClick={() => void act('start', () => api.patch(`/helpdesk/staff/tickets/${t.id}`, { status: 'in_progress' }), 'Started')}>Start</Btn>}
              {(t.status === 'open' || t.status === 'in_progress') && <Btn kind="primary" busy={busy === 'resolve'} onClick={() => void act('resolve', () => api.post(`/helpdesk/staff/tickets/${t.id}/resolve`), 'Resolved')}>Resolve</Btn>}
              {!closed && <Btn kind="danger" onClick={() => setAsk({ label: 'Close ticket', path: `/helpdesk/staff/tickets/${t.id}/close`, danger: true })}>Close</Btn>}
              {(t.status === 'resolved' || closed) && <Btn busy={busy === 'reopen'} onClick={() => void act('reopen', () => api.post(`/helpdesk/staff/tickets/${t.id}/reopen`), 'Reopened')}>Reopen</Btn>}
            </>
          ) : (
            <>
              {t.status === 'resolved' && <Btn busy={busy === 'reopen'} onClick={() => void act('reopen', () => api.post(`/helpdesk/tickets/${t.id}/reopen`), 'Reopened')}>Not fixed — reopen</Btn>}
              {!closed && <Btn kind="danger" onClick={() => setAsk({ label: 'Withdraw ticket', path: `/helpdesk/tickets/${t.id}/close`, danger: true })}>{t.status === 'resolved' ? 'Close' : 'Withdraw'}</Btn>}
            </>
          )}
        </div>

        <Section title={`Conversation${t.comments.length ? ` (${t.comments.length})` : ''}`}>
          {t.comments.length === 0 ? <p className="muted">No replies yet</p> : (
            <div className="hd-thread">
              {t.comments.map((c) => (
                <div key={c.id} className={`hd-msg${c.is_internal ? ' note' : ''}`}>
                  <div className="between"><b>{c.author_name ?? 'Someone'}</b>{c.is_internal && <Badge tone="warn">Internal note</Badge>}</div>
                  <p>{c.body}</p>
                  <small className="muted">{fmtDateTime(c.created_at)}</small>
                </div>
              ))}
            </div>
          )}
          {staffView || !closed
            ? <Reply path={staffView ? `/helpdesk/staff/tickets/${t.id}/comments` : `/helpdesk/tickets/${t.id}/comments`} staff={staffView} notesAllowed={notesAllowed} onSent={reload} />
            : <p className="muted">Closed</p>}
        </Section>
      </main>
      {ask && <Confirm title={ask.label} danger={ask.danger} confirmLabel={ask.label.split(' ')[0]} message={`${ask.label}?`} onClose={() => setAsk(null)}
        onConfirm={async () => { try { await api.post(ask.path); toast('Closed'); setAsk(null); reload() } catch (e) { toast(errText(e), 'err') } }} />}
    </>
  )
}

function Reply({ path, staff, notesAllowed, onSent }: { path: string; staff: boolean; notesAllowed: boolean; onSent: () => void }) {
  const toast = useToast()
  const [body, setBody] = useState('')
  const [internal, setInternal] = useState(false)
  const [busy, setBusy] = useState(false)
  async function send() {
    const text = body.trim()
    if (!text || busy) return
    setBusy(true)
    try {
      // The staff route insists on saying whether it is internal, every time.
      await api.post(path, staff ? { body: text, is_internal: notesAllowed && internal } : { body: text })
      setBody(''); setInternal(false); toast(internal ? 'Note added' : 'Reply sent'); onSent()
    } catch (e) { toast(errText(e), 'err') } finally { setBusy(false) }
  }
  return (
    <div className="hd-reply">
      <TextArea label={internal ? 'Internal note' : 'Reply'} value={body} onChange={setBody} rows={3} />
      {notesAllowed && (
        <Chips<'reply' | 'note'> value={internal ? 'note' : 'reply'} onChange={(v) => setInternal(v === 'note')}
          options={[{ value: 'reply', label: 'Reply to employee' }, { value: 'note', label: 'Internal note' }]} />
      )}
      <Btn kind="primary" busy={busy} disabled={!body.trim()} onClick={() => void send()}>{internal ? 'Add note' : 'Send'}</Btn>
    </div>
  )
}

/* ------------------------------------------------------------ new incident -- */
type Form = Record<string, string>
function NewIncident({ user, onDone }: { user: User; onDone: () => void }) {
  const isAdmin = admin(user)
  const setup = useLoad(() => api.get<FieldPref | null>('/org/form-settings/helpdesk-incident-form').catch(() => null), [])
  const cats = useLoad(() => api.get<Category[]>('/helpdesk/categories').catch(() => [] as Category[]), [])
  const me = useLoad(() => api.get<Record<string, string | null>>('/people/me').catch(() => null), [])
  const people = useLoad(() => (isAdmin ? api.get<Person[]>('/admin/employees').catch(() => [] as Person[]) : Promise.resolve([] as Person[])), [isAdmin])
  const [f, setF] = useState<Form>(() => ({ incident_on: nowLocal(), priority: 'normal', category_id: '' }))
  const [asset, setAsset] = useState<'found' | 'none' | null>(null)
  const set = (k: string, v: string) => setF((p) => ({ ...p, [k]: v }))

  const mode = (k: string) => setup.data?.modes?.[k] ?? DEFAULT_MODE[k] ?? 'show'
  const order = useMemo(() => {
    const known = FIELDS.map(([k]) => k)
    const saved = (setup.data?.order ?? []).filter((k) => known.includes(k))
    return [...saved, ...known.filter((k) => !saved.includes(k))]
  }, [setup.data])
  const shown = (k: string) => mode(k) !== 'hide' && (k !== 'engineer' || isAdmin)
  const req = (k: string) => mode(k) === 'mandatory'

  // Contact starts as the person raising it; only empty fields are filled, so typing is never overwritten.
  useEffect(() => {
    const p = me.data
    const mine: Form = {
      contact_name: p?.full_name ?? user.full_name, contact_email: p?.email ?? user.email,
      contact_phone: (user as unknown as { phone?: string }).phone ?? p?.alternate_phone ?? '',
      address: p?.current_address ?? '', city: p?.current_city ?? '', state: p?.current_state ?? '', pincode: p?.current_postal_code ?? '',
    }
    setF((prev) => { const n = { ...prev }; for (const [k, v] of Object.entries(mine)) if (!prev[k] && v) n[k] = v; return n })
  }, [me.data]) // eslint-disable-line react-hooks/exhaustive-deps

  // A serial number fills the equipment, SLA and location from Asset Management.
  const serial = (f.serial_number ?? '').trim()
  useEffect(() => {
    if (serial.length < 3) { setAsset(null); return }
    let dead = false
    const timer = setTimeout(() => {
      api.get<Asset | null>(`/helpdesk/asset-lookup?serial=${encodeURIComponent(serial)}`).then((a) => {
        if (dead) return
        if (!a) { setAsset('none'); return }
        setAsset('found')
        const keep = (v: string | null | undefined, old: string | undefined) => (v && v.trim() ? v.trim() : old ?? '')
        setF((p) => ({
          ...p, asset_type: keep(ASSET_LABEL[a.category] ?? a.category, p.asset_type), make: keep(a.make, p.make), model_name: keep(a.model_name, p.model_name),
          sla: keep(a.sla, p.sla), address: keep(a.address, p.address), city: keep(a.city, p.city), state: keep(a.state, p.state),
          pincode: keep((a.pincode ?? '').replace(/\D/g, '').slice(0, 6), p.pincode),
          ...(a.holder_name ? { contact_name: a.holder_name, contact_email: keep(a.holder_email, p.contact_email) } : a.user_name ? { contact_name: a.user_name } : {}),
        }))
      }).catch(() => { if (!dead) setAsset(null) })
    }, 450)
    return () => { dead = true; clearTimeout(timer) }
  }, [serial])

  const v = (k: string) => (f[k] ?? '').trim()
  const field = (k: string, label: string) => {
    if (!shown(k)) return null
    const common = { label, required: req(k) }
    switch (k) {
      case 'incident_on': return <DateField {...common} type="datetime-local" value={f.incident_on ?? ''} onChange={(x) => set(k, x)} />
      case 'priority': return <SelectField {...common} required={false} value={f.priority ?? 'normal'} onChange={(x) => set(k, x || 'normal')} placeholder="P3 - Normal"
        options={['urgent', 'high', 'normal', 'low'].map((p) => ({ value: p, label: PRIORITY[p] }))} />
      case 'problem': return <TextArea {...common} value={f.problem ?? ''} onChange={(x) => set(k, x.slice(0, 300))} rows={3} placeholder="Describe the problem" />
      case 'asset_type': return <SelectField {...common} value={f.asset_type ?? ''} onChange={(x) => set(k, x)}
        options={[...(f.asset_type && !ASSET_TYPES.includes(f.asset_type) ? [f.asset_type] : []), ...ASSET_TYPES].map((t) => ({ value: t, label: t }))} />
      case 'engineer': return <SelectField {...common} value={f.engineer ?? ''} onChange={(x) => set(k, x)} placeholder="Not assigned"
        options={(people.data ?? []).filter((p) => p.is_active && ['owner', 'admin', 'manager'].includes(p.role)).map((p) => ({ value: p.id, label: p.full_name }))} />
      case 'serial_number': return <TextField {...common} label={asset === 'found' ? `${label} · Asset found` : asset === 'none' ? `${label} · Not in assets` : label}
        value={f.serial_number ?? ''} onChange={(x) => set(k, x)} maxLength={120} />
      case 'contact_email': return <TextField {...common} type="email" inputMode="email" value={f[k] ?? ''} onChange={(x) => set(k, x)} maxLength={200} />
      case 'contact_phone': return <TextField {...common} type="tel" inputMode="tel" value={f[k] ?? ''} onChange={(x) => set(k, x)} maxLength={40} />
      case 'pincode': return <TextField {...common} inputMode="numeric" value={f[k] ?? ''} onChange={(x) => set(k, x.replace(/\D/g, '').slice(0, 6))} maxLength={6} />
      case 'address': return <TextArea {...common} value={f[k] ?? ''} onChange={(x) => set(k, x)} rows={2} />
      default: return <TextField {...common} value={f[k] ?? ''} onChange={(x) => set(k, x)} maxLength={k === 'sla' ? 500 : 120} />
    }
  }
  const activeCats = (cats.data ?? []).filter((c) => c.is_active)

  return (
    <FormScreen title="New incident" submitLabel="Submit" onDone={onDone}
      onSubmit={async () => {
        const missing = FIELDS.filter(([k]) => shown(k) && req(k) && !v(k)).map(([, l]) => l)
        if (missing.length) throw new Error(`Please fill in: ${missing.join(', ')}`)
        if (v('pincode') && !/^\d{6}$/.test(v('pincode'))) throw new Error('Pincode must be 6 digits')
        if (v('contact_email') && !/^\S+@\S+\.\S+$/.test(v('contact_email'))) throw new Error('Enter a valid contact email')
        const problem = (shown('problem') ? v('problem') : '')
          || ['Incident', v('asset_type'), [v('make'), v('model_name')].filter(Boolean).join(' '), v('serial_number')].filter(Boolean).join(' - ')
        const keep = (k: string) => (shown(k) && v(k) ? v(k) : null)
        await api.post('/helpdesk/tickets', {
          subject: problem.slice(0, 300), description: problem, category_id: f.category_id || null, priority: f.priority || 'normal',
          sla: keep('sla'), assigned_to: isAdmin && shown('engineer') && f.engineer ? f.engineer : null,
          asset_type: keep('asset_type'), make: keep('make'), model_name: keep('model_name'), serial_number: keep('serial_number'),
          incident_on: shown('incident_on') && f.incident_on ? new Date(f.incident_on).toISOString() : null,
          customer_name: keep('contact_name'), contact_name: keep('contact_name'), contact_email: keep('contact_email'), contact_phone: keep('contact_phone'),
          address: keep('address'), city: keep('city'), state: keep('state'), pincode: keep('pincode'),
        })
      }}>
      {setup.loading && !setup.data ? <Spinner /> : (
        <FormGroup>
          {activeCats.length > 0 && <SelectField label="Category" value={f.category_id ?? ''} onChange={(x) => set('category_id', x)}
            options={activeCats.map((c) => ({ value: c.id, label: c.name }))} />}
          {order.map((k) => <Fragment key={k}>{field(k, FIELDS.find(([key]) => key === k)?.[1] ?? k)}</Fragment>)}
        </FormGroup>
      )}
    </FormScreen>
  )
}

import { useState } from 'react'
import { api } from '../../api'
import { Badge, Bar, Btn, DateField, IconBtn, KV, Section, TextArea, TextField, useAsync, useToast, type Tone } from '../../kit'
import { useNav } from '../../nav'
import { ActionMenu, Sheet } from '../../ui'
import { fmtWhen, isoToLocalInput, localToISO, telLink, waLink, type Visit } from '../followups/common'
import Complete from './Complete'
import VisitForm from './Form'
import DeleteWithReason from '../DeleteWithReason'
import '../visits.css'

export const VS_TONE: Record<Visit['status'], Tone> = { scheduled: 'info', in_progress: 'warn', completed: 'good', cancelled: 'mute' }
export const VS_LABEL: Record<Visit['status'], string> = { scheduled: 'Scheduled', in_progress: 'In progress', completed: 'Completed', cancelled: 'Cancelled' }
export const PR_TONE: Record<Visit['priority'], Tone> = { low: 'mute', medium: 'info', high: 'warn', urgent: 'bad' }

/** A timestamp with no zone (as SQLite returns it) is UTC. */
const utcMs = (iso: string) => { const t = iso.replace(' ', 'T'); return new Date(/(Z|[+-]\d{2}:?\d{2})$/i.test(t) ? t : `${t}Z`).getTime() }
function onSite(v: Visit): string {
  if (!v.started_at) return '—'
  const end = v.completed_at ? utcMs(v.completed_at) : Date.now()
  const mins = Math.max(0, Math.round((end - utcMs(v.started_at)) / 60000))
  const d = Math.floor(mins / 1440), h = Math.floor((mins % 1440) / 60), m = mins % 60
  return [d && `${d}d`, (d || h) && `${h}h`, !d && `${m}m`].filter(Boolean).join(' ')
}
export const mapsLink = (address: string | null | undefined) => (address ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(address)}` : undefined)

type Dlg = null | 'start' | 'move' | 'activity' | 'follow' | 'cancel' | 'delete' | 'code'

export default function VisitDetail({ initial, onChanged }: { initial: Visit; onChanged: () => void }) {
  const { push, pop } = useNav()
  const run = useAsync()
  const toast = useToast()
  const [v, setV] = useState(initial)
  const [dlg, setDlg] = useState<Dlg>(null)
  const [code, setCode] = useState('')

  async function reload() {
    const rows = await api.get<Visit[]>('/crm/visits')
    const r = rows.find((x) => x.id === v.id)
    if (r) setV(r)
    onChanged()
  }
  const reloadSafe = () => void run(reload)
  const open = v.status === 'scheduled' || v.status === 'in_progress'
  const phone = v.mobile ?? v.customer_mobile
  const dir = mapsLink(v.address)

  const steps = [
    { label: 'Scheduled', main: fmtWhen(v.scheduled_at), sub: `Booked ${fmtWhen(v.created_at)}`, done: true },
    { label: 'Started', main: v.started_at ? fmtWhen(v.started_at) : 'Not yet', sub: v.started_at ? (v.otp_required ? (v.otp_verified ? 'OTP verified' : 'OTP required') : 'No OTP required') : 'Waiting for check-in', done: Boolean(v.started_at) },
    { label: 'Completed', main: v.completed_at ? fmtWhen(v.completed_at) : 'Not yet', sub: v.completed_at ? 'Closed' : 'While the visit is open', done: v.status === 'completed' },
  ]

  return (
    <>
      <Bar title={v.customer_name ?? 'Visit'} sub={`${v.visit_no}${v.visit_type_name ? ` · ${v.visit_type_name}` : ''}`} right={<IconBtn icon="refresh" label="Refresh" onClick={reloadSafe} />} />
      <main className="list">
        <div className="card">
          <div className="between"><b>{fmtWhen(v.scheduled_at)}</b><span><Badge tone={VS_TONE[v.status]}>{VS_LABEL[v.status]}</Badge> <Badge tone={PR_TONE[v.priority]}>{v.priority}</Badge></span></div>
          {v.purpose && <p>{v.purpose}</p>}
          {v.status === 'scheduled' && v.otp_required && <small className="muted">Needs an arrival code to start.</small>}
        </div>
        <ActionMenu>
          {phone && <Btn href={telLink(phone)}>Call</Btn>}
          {waLink(phone) && <a className="btn" href={waLink(phone)} target="_blank" rel="noreferrer">WhatsApp</a>}
          {dir && <a className="btn" href={dir} target="_blank" rel="noreferrer">Directions</a>}
          {v.status === 'scheduled' && <Btn kind="primary" onClick={() => (v.otp_required ? setDlg('start') : void run(async () => { await api.post(`/crm/visits/${v.id}/start`, {}); await reload() }, 'Visit started'))}>Start visit</Btn>}
          {v.status === 'scheduled' && v.otp_required && <Btn onClick={() => void run(async () => { const r = await api.post<{ otp: string }>(`/crm/visits/${v.id}/otp`); setCode(r.otp); setDlg('code'); await reload() })}>Get code</Btn>}
          {v.status === 'in_progress' && <Btn kind="primary" onClick={() => push(<Complete visit={v} onDone={reloadSafe} />)}>Complete Visit</Btn>}
          {open && <Btn onClick={() => setDlg('move')}>Reschedule</Btn>}
          {open && <Btn onClick={() => setDlg('cancel')}>Cancel visit</Btn>}
          <Btn onClick={() => push(<VisitForm visit={v} onDone={reloadSafe} />)}>Edit</Btn>
          <Btn onClick={() => setDlg('activity')}>Edit activity</Btn>
          <Btn onClick={() => setDlg('follow')}>Book follow-up</Btn>
        </ActionMenu>

        <Section title="Progress">
          {steps.map((s) => (
            <div key={s.label} className={`vs-step ${s.done ? 'done' : ''}`}>
              <i aria-hidden />
              <div><b>{s.label}</b><span>{s.main}</span><small>{s.sub}</small></div>
            </div>
          ))}
          <KV label="Time on site" value={onSite(v)} />
          <KV label="Duration" value={v.duration_minutes !== null ? `${v.duration_minutes} min` : null} />
        </Section>
        <Section title="Visit activity">
          {v.outcome ? <p className="vs-text">{v.outcome}</p> : <small className="muted">Nothing written up yet.</small>}
        </Section>
        <Section title={v.subject_kind === 'lead' ? 'Lead' : 'Customer'}>
          <KV label={v.subject_kind === 'lead' ? 'Lead' : 'Customer'} value={v.customer_name} />
          <KV label="Contact person" value={v.contact_person} />
          <KV label="Mobile" value={phone} href={telLink(phone)} />
          <KV label="Address" value={v.address} />
        </Section>
        <Section title="Visit details">
          <KV label="Visit no" value={v.visit_no} />
          <KV label="Visit type" value={v.visit_type_name} />
          <KV label="Priority" value={v.priority} />
          <KV label="Purpose" value={v.purpose} />
          <KV label="Notes" value={v.notes} />
          <KV label="Assigned to" value={v.employee_name ?? 'Unassigned'} />
          <KV label="Added by" value={v.created_by_name} />
          <KV label="Arrival code" value={v.otp_required ? (v.otp_verified ? 'Verified' : 'Needs arrival code') : 'Not required'} />
          <KV label="Booked on" value={fmtWhen(v.created_at)} />
        </Section>
        <Btn kind="danger" onClick={() => setDlg('delete')}>Delete visit</Btn>
      </main>

      {dlg === 'start' && <CheckIn visit={v} onClose={() => setDlg(null)} onDone={() => { setDlg(null); toast('Visit started'); reloadSafe() }} />}
      {dlg === 'code' && (
        <Sheet title={`Arrival code · ${v.visit_no}`} onClose={() => setDlg(null)}>
          <p className="big vs-code">{code}</p>
          <Btn kind="primary" onClick={() => setDlg(null)}>Done</Btn>
        </Sheet>
      )}
      {dlg === 'move' && <Move visit={v} onClose={() => setDlg(null)} onDone={() => { setDlg(null); toast('Visit rescheduled'); reloadSafe() }} />}
      {dlg === 'activity' && <Activity visit={v} onClose={() => setDlg(null)} onDone={() => { setDlg(null); toast('Activity saved'); reloadSafe() }} />}
      {dlg === 'follow' && <Follow visit={v} onClose={() => setDlg(null)} onDone={() => { setDlg(null); toast('Follow-up booked'); reloadSafe() }} />}
      {dlg === 'cancel' && <CancelVisit visit={v} onClose={() => setDlg(null)} onDone={() => { setDlg(null); toast('Visit cancelled'); reloadSafe() }} />}
      {dlg === 'delete' && <DeleteWithReason title="Delete visit" placeholder="Why is this visit being deleted?"
        warning={`Visit ${v.visit_no}${v.customer_name ? ` for ${v.customer_name}` : ''}, with its check-in details, activity and notes, will be removed from all lists and reports.`}
        onDelete={(reason) => api.del(`/crm/visits/${v.id}?reason=${encodeURIComponent(reason)}`)} onClose={() => setDlg(null)} onDone={() => { setDlg(null); toast('Visit deleted'); onChanged(); pop() }} />}
    </>
  )
}

interface P { visit: Visit; onClose: () => void; onDone: () => void }
function useSave(onDone: () => void) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function save(fn: () => Promise<unknown>) {
    setBusy(true); setError(null)
    try { await fn(); onDone() } catch (e) { setError(e instanceof Error ? e.message : 'Could not save'); setBusy(false) }
  }
  return { busy, error, save }
}

/** Proof of arrival: the customer's code. */
export function CheckIn({ visit, onClose, onDone }: P) {
  const [otp, setOtp] = useState('')
  const [shown, setShown] = useState('')
  const { busy, error, save } = useSave(onDone)
  const run = useAsync()
  return (
    <Sheet title={`Check in — ${visit.visit_no}`} onClose={onClose}>
      {error && <div className="err">{error}</div>}
      <TextField label="Arrival code" inputMode="numeric" maxLength={6} placeholder="6 digits" value={otp} onChange={(v) => setOtp(v.replace(/\D/g, '').slice(0, 6))} />
      {shown ? <p className="muted">Code to send the customer: <b>{shown}</b></p> : (
        <button type="button" className="link" onClick={() => void run(async () => { const r = await api.post<{ otp: string }>(`/crm/visits/${visit.id}/otp`); setShown(r.otp) })}>Get a code to send the customer</button>
      )}
      <div className="two"><Btn onClick={onClose}>Cancel</Btn><Btn kind="primary" busy={busy} disabled={otp.length < 4} onClick={() => void save(() => api.post(`/crm/visits/${visit.id}/start`, { otp }))}>Check in</Btn></div>
    </Sheet>
  )
}

function Move({ visit, onClose, onDone }: P) {
  const start = isoToLocalInput(visit.scheduled_at)
  const [date, setDate] = useState(start.slice(0, 10))
  const [time, setTime] = useState(start.slice(11, 16))
  const [reason, setReason] = useState('')
  const { busy, error, save } = useSave(onDone)
  return (
    <Sheet title="Reschedule visit" onClose={onClose}>
      {error && <div className="err">{error}</div>}
      <DateField label="New date" required value={date} onChange={setDate} />
      <DateField label="Time" type="time" value={time} onChange={setTime} />
      <TextArea label="Reason" rows={3} value={reason} onChange={setReason} placeholder="Why it moved" />
      <div className="two"><Btn onClick={onClose}>Cancel</Btn>
        <Btn kind="primary" busy={busy} disabled={!date} onClick={() => void save(() => api.patch(`/crm/visits/${visit.id}`, {
          scheduled_at: localToISO(`${date}T${time || '10:00'}`),
          notes: [visit.notes, `Moved from ${fmtWhen(visit.scheduled_at)}${reason ? ` — ${reason}` : ''}`].filter(Boolean).join('\n'),
        }))}>Reschedule</Btn></div>
    </Sheet>
  )
}

function Activity({ visit, onClose, onDone }: P) {
  const [text, setText] = useState(visit.outcome ?? '')
  const { busy, error, save } = useSave(onDone)
  return (
    <Sheet title="Edit visit activity" onClose={onClose}>
      {error && <div className="err">{error}</div>}
      <TextArea label="Work / Activity Details" required rows={5} value={text} onChange={setText} placeholder="What was actually done at the customer's place" />
      <div className="two"><Btn onClick={onClose}>Cancel</Btn>
        <Btn kind="primary" busy={busy} disabled={!text.trim()} onClick={() => void save(() => api.patch(`/crm/visits/${visit.id}`, { outcome: text.trim() }))}>Save activity</Btn></div>
    </Sheet>
  )
}

function CancelVisit({ visit, onClose, onDone }: P) {
  const [reason, setReason] = useState('')
  const { busy, error, save } = useSave(onDone)
  return (
    <Sheet title="Cancel visit" onClose={onClose}>
      {error && <div className="err">{error}</div>}
      <TextArea label="Why are you cancelling this visit?" required rows={4} value={reason} onChange={setReason} placeholder="Reason for cancelling" />
      <div className="two"><Btn onClick={onClose}>Keep visit</Btn>
        <Btn kind="danger" busy={busy} disabled={!reason.trim()} onClick={() => void save(() => api.post(`/crm/visits/${visit.id}/cancel`, { reason: reason.trim() }))}>Cancel visit</Btn></div>
    </Sheet>
  )
}

function Follow({ visit, onClose, onDone }: P) {
  const [date, setDate] = useState('')
  const [time, setTime] = useState('10:00')
  const [notes, setNotes] = useState('')
  const { busy, error, save } = useSave(onDone)
  return (
    <Sheet title="Create a follow-up" onClose={onClose}>
      {error && <div className="err">{error}</div>}
      <DateField label="Follow-up date" required value={date} onChange={setDate} />
      <DateField label="Time" type="time" value={time} onChange={setTime} />
      <TextArea label="Remarks" rows={3} value={notes} onChange={setNotes} placeholder="What has to happen next" />
      <div className="two"><Btn onClick={onClose}>Cancel</Btn>
        <Btn kind="primary" busy={busy} disabled={!date} onClick={() => void save(() => api.post('/crm/follow-ups', {
          due_at: localToISO(`${date}T${time || '10:00'}`), lead_id: visit.lead_id, customer_id: visit.customer_id, purpose: 'Visit', notes: notes || null,
        }))}>Create follow-up</Btn></div>
    </Sheet>
  )
}

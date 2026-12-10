/** Daily Reminders — scheduled email reminders (list, leads or customers). Everyone can read; only administrators change them, as on the desktop. */
import { useState } from 'react'
import { api } from '../../api'
import { Badge, Bar, Btn, CheckField, Chips, Confirm, DateField, Fab, FormGroup, FormScreen, IconBtn, KV, RecordCard, SelectField, Section, Tabs, TextArea, TextField, need, useAsync } from '../../kit'
import { useNav } from '../../nav'
import { Empty, ErrorBox, Sheet, Spinner, fmtDate, useLoad } from '../../ui'
import { MasterField, canAdminister, todayISO, useMe } from './common'

interface Recipient { id?: string; name: string | null; email: string | null; mobile?: string | null }
interface Reminder {
  id: string; name: string; message: string | null; image_url: string | null; template_name: string | null
  audience: 'list' | 'leads' | 'customers'; audience_filter: Record<string, unknown>
  start_on: string; end_on: string | null; send_time: string; weekdays: number[]
  is_active: boolean; last_run_on: string | null; created_at: string
  recipient_count: number; scheduled_sends: number; recipients: Recipient[]
}
interface Run { id: string; reminder_id: string; reminder_name: string | null; run_on: string; recipients: number; sent: number; failed: number; note: string | null }

const DAYS = [{ iso: 1, label: 'Mon' }, { iso: 2, label: 'Tue' }, { iso: 3, label: 'Wed' }, { iso: 4, label: 'Thu' }, { iso: 5, label: 'Fri' }, { iso: 6, label: 'Sat' }, { iso: 7, label: 'Sun' }]
const AUDIENCE = { list: 'Typed list', leads: 'Leads', customers: 'Customers' }
const daysText = (d: number[]) => (d.length === 0 ? 'every day' : d.map((x) => DAYS[x - 1].label).join(', '))
const plusDays = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }

export default function Reminders() {
  const { push } = useNav()
  const run = useAsync()
  const me = useMe()
  const admin = canAdminister(me)
  const [tab, setTab] = useState<'reminders' | 'history'>('reminders')
  const list = useLoad(() => api.get<Reminder[]>('/crm/reminders'), [])
  const history = useLoad(() => (tab === 'history' ? api.get<Run[]>('/crm/reminders/history') : Promise.resolve([] as Run[])), [tab])
  const settings = useLoad(() => (admin ? api.get<{ reminders_enabled: boolean }>('/crm/settings').catch(() => null) : Promise.resolve(null)), [admin])

  const rows = list.data ?? []
  const active = rows.filter((r) => r.is_active).length
  const ran = rows.filter((r) => r.is_active && r.last_run_on).length

  return (
    <>
      <Bar title="Daily Reminders" sub={`${active} active / ${rows.length} · ${ran} have run`} right={<IconBtn icon="refresh" label="Refresh" onClick={() => { void list.reload(); void history.reload() }} />} />
      <main className="list">
        <div className="ap-note" style={{ margin: 0, fontSize: 13, padding: '10px 12px' }}>Reminders are emailed through this workspace's email setup (Settings › Email). People without an email address are skipped. Every run is recorded under History.</div>
        {admin && settings.data && (
          <CheckField label={`Scheduler ${settings.data.reminders_enabled ? 'ON' : 'OFF'} for this workspace`} value={settings.data.reminders_enabled}
            onChange={(v) => void run(async () => { await api.put('/crm/settings', { reminders_enabled: v }); await settings.reload() })} />
        )}
        <Tabs tabs={[{ value: 'reminders', label: 'Reminders' }, { value: 'history', label: 'History' }]} value={tab} onChange={setTab} />
        {tab === 'reminders' ? (
          list.loading && !list.data ? <Spinner /> : list.error ? <ErrorBox text={list.error} retry={list.reload} /> : rows.length === 0 ?
            <Empty text={admin ? 'No reminders yet. Tap + to build the first one.' : 'No reminders yet.'} /> :
            rows.map((r) => (
              <RecordCard key={r.id} title={r.name} badge={<Badge tone={r.is_active ? 'good' : 'mute'}>{r.is_active ? 'On' : 'Off'}</Badge>}
                onClick={() => push(<ReminderDetail id={r.id} initial={r} admin={admin} onChanged={() => void list.reload()} />)}
                lines={[
                  `${AUDIENCE[r.audience]} · ${r.send_time} · ${daysText(r.weekdays)}`,
                  `From ${fmtDate(r.start_on)}${r.end_on ? ` to ${fmtDate(r.end_on)}` : ' — no end date'}`,
                  `${r.recipient_count} recipients${r.scheduled_sends > 0 ? ` · ${r.scheduled_sends} sends left` : ''} · last run ${r.last_run_on ? fmtDate(r.last_run_on) : 'never'}`,
                  r.message && r.message.slice(0, 80),
                ]} />
            ))
        ) : (
          history.loading ? <Spinner /> : (history.data ?? []).length === 0 ? <Empty text="Nothing has run yet. Once a reminder is active and its first send date arrives, every run is listed here." /> :
            (history.data ?? []).map((h) => (
              <RecordCard key={h.id} title={h.reminder_name ?? '—'} badge={<small className="muted">{fmtDate(h.run_on)}</small>}
                lines={[`Recipients ${h.recipients} · Sent ${h.sent} · Failed ${h.failed}`, h.note]} />
            ))
        )}
      </main>
      {admin && tab === 'reminders' && <Fab onClick={() => push(<ReminderForm onDone={() => void list.reload()} />)} label="New reminder" />}
    </>
  )
}

function ReminderDetail({ id, initial, admin, onChanged }: { id: string; initial: Reminder; admin: boolean; onChanged: () => void }) {
  const { push, pop } = useNav()
  const run = useAsync()
  const [r, setR] = useState(initial)
  const [confirm, setConfirm] = useState(false)
  async function reload() { const all = await api.get<Reminder[]>('/crm/reminders'); const f = all.find((x) => x.id === id); if (f) setR(f); onChanged() }
  return (
    <>
      <Bar title={r.name} sub={AUDIENCE[r.audience]} />
      <main className="list">
        {admin && (
          <>
            <CheckField label={r.is_active ? 'Active — On' : 'Active — Off'} value={r.is_active}
              onChange={(v) => void run(async () => { await api.post(`/crm/reminders/${id}/active?active=${v}`); await reload() })} />
            <div className="two"><Btn onClick={() => push(<ReminderForm reminder={r} onDone={() => void run(reload)} />)}>Edit</Btn><Btn kind="danger" onClick={() => setConfirm(true)}>Delete</Btn></div>
          </>
        )}
        <Section title="Schedule">
          <KV label="Starts on" value={fmtDate(r.start_on)} />
          <KV label="Ends on" value={r.end_on ? fmtDate(r.end_on) : 'No end date'} />
          <KV label="Send at" value={r.send_time} />
          <KV label="Days" value={daysText(r.weekdays)} />
          <KV label="Last run" value={r.last_run_on ? fmtDate(r.last_run_on) : 'never'} />
          <KV label="Sends left" value={r.scheduled_sends} />
        </Section>
        <Section title="Audience">
          <KV label="Audience" value={AUDIENCE[r.audience]} />
          <KV label="Recipients" value={r.recipient_count} />
          {r.audience === 'list' && r.recipients.map((x) => <KV key={x.email ?? x.mobile} label={x.name ?? 'No name'} value={x.email ?? x.mobile ?? '—'} />)}
        </Section>
        <Section title="Message">
          <p style={{ whiteSpace: 'pre-wrap' }}>{r.message || <span className="muted">Nothing written.</span>}</p>
        </Section>
      </main>
      {confirm && <Confirm title="Delete reminder" message={`Delete “${r.name}”?`} confirmLabel="Delete" danger onClose={() => setConfirm(false)}
        onConfirm={async () => { if (await run(() => api.del(`/crm/reminders/${id}`), 'Reminder deleted')) { setConfirm(false); onChanged(); pop() } }} />}
    </>
  )
}

function ReminderForm({ reminder, onDone }: { reminder?: Reminder; onDone: () => void }) {
  const [name, setName] = useState(reminder?.name ?? '')
  const [message, setMessage] = useState(reminder?.message ?? '')
  const [imageUrl] = useState(reminder?.image_url ?? '')
  const [templateName] = useState(reminder?.template_name ?? '')
  const [audience, setAudience] = useState<Reminder['audience']>(reminder?.audience ?? 'list')
  const [statusId, setStatusId] = useState(((reminder?.audience_filter?.status_ids as string[] | undefined) ?? [])[0] ?? '')
  const [customerStatus, setCustomerStatus] = useState((reminder?.audience_filter?.status as string | undefined) ?? '')
  const [recipients, setRecipients] = useState<Recipient[]>(reminder?.recipients ?? [])
  const [bulk, setBulk] = useState('')
  const [startOn, setStartOn] = useState(reminder?.start_on ?? todayISO())
  const [endOn, setEndOn] = useState(reminder?.end_on ?? plusDays(6))
  const [sendTime, setSendTime] = useState(reminder?.send_time ?? '10:00')
  const [weekdays, setWeekdays] = useState<number[]>(reminder?.weekdays ?? [])
  const [isActive, setIsActive] = useState(reminder?.is_active ?? false)
  const [preview, setPreview] = useState(false)

  function addBulk() {
    const parsed = bulk.split(/[\n,;]/).map((e) => e.trim()).filter(Boolean).map((e) => { const [email, ...rest] = e.split(/\s+/); return { email: email.toLowerCase(), name: rest.join(' ') || null } })
      .filter((e, i, all) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e.email) && all.findIndex((o) => o.email === e.email) === i && !recipients.some((x) => x.email === e.email))
    setRecipients((c) => [...c, ...parsed]); setBulk('')
  }

  async function submit() {
    need(name, 'Give the reminder a name.')
    const body = {
      name, message: message || null, image_url: imageUrl || null, template_name: templateName || null, audience,
      audience_filter: audience === 'leads' ? (statusId ? { status_ids: [statusId] } : {}) : audience === 'customers' ? (customerStatus ? { status: customerStatus } : {}) : {},
      start_on: startOn, end_on: endOn || null, send_time: sendTime, weekdays, is_active: isActive,
      recipients: audience === 'list' ? recipients.map(({ name: n, email }) => ({ name: n, email })) : [],
    }
    if (reminder) await api.put(`/crm/reminders/${reminder.id}`, body)
    else await api.post('/crm/reminders', body)
  }

  return (
    <FormScreen title={reminder ? `Edit ${reminder.name}` : 'New reminder'} submitLabel="Save reminder" onSubmit={submit} onDone={onDone}>
      <FormGroup title="Details">
        <TextField label="Reminder name" required value={name} onChange={setName} placeholder="e.g. Morning batch reminder" />
        <TextArea label="Reminder message" rows={5} value={message} onChange={setMessage} placeholder="e.g. Your session starts at 7:00 am." hint="The body of the email. The reminder name is the subject." />
      </FormGroup>
      <FormGroup title="Who gets it">
        <Chips options={[{ value: 'list', label: 'A typed list' }, { value: 'leads', label: 'My leads' }, { value: 'customers', label: 'My customers' }]} value={audience} onChange={setAudience} />
        <small className="muted">Leads and customers are resolved on the day it sends, so somebody added tomorrow is included tomorrow.</small>
        {audience === 'leads' && <MasterField kind="statuses" label="Only leads at this stage" value={statusId} onChange={setStatusId} placeholder="Every stage" />}
        {audience === 'customers' && <SelectField label="Only customers with this status" value={customerStatus} onChange={setCustomerStatus} placeholder="Every customer" options={[{ value: 'active', label: 'Active' }, { value: 'on_hold', label: 'On hold' }, { value: 'expired', label: 'Expired' }]} />}
        {audience === 'list' && (
          <>
            <TextArea label="Paste email addresses" rows={4} value={bulk} onChange={setBulk} placeholder={'rohit@example.com Rohit Sharma\nanita@example.com Anita'} hint="One per line, or separated by commas. Add a name after the address to personalise it." />
            <Btn onClick={addBulk} disabled={!bulk.trim()}>Add to the list</Btn>
            {recipients.map((x) => (
              <div key={x.email ?? x.mobile} className="kv"><span>{x.email ?? x.mobile}</span><b>{x.name ?? '—'} <button type="button" className="link" onClick={() => setRecipients((c) => c.filter((e) => (e.email ?? e.mobile) !== (x.email ?? x.mobile)))}>Remove</button></b></div>
            ))}
          </>
        )}
      </FormGroup>
      <FormGroup title="Message">
        <button type="button" className="link" onClick={() => setPreview(true)}>Preview message</button>
      </FormGroup>
      <FormGroup title="Schedule">
        <DateField label="Starts on" value={startOn} onChange={setStartOn} />
        <DateField label="Ends on" value={endOn} onChange={setEndOn} hint="Leave blank to run until you switch it off." />
        <DateField label="Send at" type="time" value={sendTime} onChange={setSendTime} hint="In your workspace's timezone, not UTC." />
        <span className="fl">Days</span>
        <div className="chips" style={{ padding: '6px 0' }}>
          {DAYS.map((d) => <button type="button" key={d.iso} className={`chip ${weekdays.includes(d.iso) ? 'on' : ''}`} onClick={() => setWeekdays((c) => (c.includes(d.iso) ? c.filter((x) => x !== d.iso) : [...c, d.iso].sort()))}>{d.label}</button>)}
        </div>
        <small className="muted">Nothing selected means every day.</small>
        <CheckField label="Active" value={isActive} onChange={setIsActive} />
      </FormGroup>
      {preview && <Sheet title="Preview" onClose={() => setPreview(false)}><p style={{ whiteSpace: 'pre-wrap' }}>{message || 'Nothing written yet.'}</p></Sheet>}
    </FormScreen>
  )
}

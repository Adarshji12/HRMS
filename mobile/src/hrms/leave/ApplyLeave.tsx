import { useEffect, useState } from 'react'
import { api, qs, type User } from '../../api'
import { CheckField, DateField, FormGroup, FormScreen, SelectField, TextField, need } from '../../kit'
import { today, useLoad } from '../../ui'
import { days, type LeaveType } from './shared'

interface Person { id: string; name: string; code: string | null }
interface Preview { duration_milli_days: number; available_milli_days: number; pending_milli_days: number; used_milli_days: number }

/** Apply for leave (own, or on behalf of somebody in view) — port of ApplyLeaveDialog. */
export default function ApplyLeave({ user, onDone }: { user: User; onDone: () => void }) {
  const people = useLoad(() => api.get<Person[]>('/leave/people'), [])
  const types = useLoad(() => api.get<LeaveType[]>('/leave/types'), [])
  const t0 = today()
  const [who, setWho] = useState(user.id)
  const [typeId, setTypeId] = useState('')
  const [from, setFrom] = useState(t0)
  const [to, setTo] = useState(t0)
  const [half, setHalf] = useState(false)
  const [session, setSession] = useState('first_half')
  const [reason, setReason] = useState('')
  const [contact, setContact] = useState('')
  const [preview, setPreview] = useState<Preview | null>(null)

  const activeTypes = (types.data ?? []).filter((t) => t.is_active)
  const type = activeTypes.find((t) => t.id === typeId) ?? activeTypes[0]
  const typeKey = type?.id ?? ''
  const end = half ? from : to < from ? from : to

  useEffect(() => {
    if (!who || !typeKey) return
    let live = true
    setPreview(null)
    api.get<Preview>(`/leave/preview${qs({ user_id: who, leave_type_id: typeKey, start: from, end, half: String(half) })}`)
      .then((p) => { if (live) setPreview(p) }).catch(() => { if (live) setPreview(null) })
    return () => { live = false }
  }, [who, typeKey, from, end, half])

  const p = preview
  const short = p ? Math.max(0, p.duration_milli_days - p.available_milli_days) : 0
  const noWorkingDays = Boolean(p) && p!.duration_milli_days <= 0
  const noBalance = Boolean(p) && !noWorkingDays && short > 0
  const contactBad = contact.length > 0 && contact.length !== 10
  const onBehalf = who !== user.id
  const peopleOpts = (people.data ?? []).map((x) => ({ value: x.id, label: `${x.name}${x.code ? ` (${x.code})` : ''}` }))

  async function submit() {
    need(typeKey, 'Choose a leave type.')
    need(reason, 'Say why — the approver reads it.')
    if (contactBad) throw new Error('The contact number must be 10 digits.')
    if (noWorkingDays) throw new Error('That date is a weekly-off or a holiday for this person, so there is nothing to apply for. Pick a working day.')
    if (noBalance) throw new Error(`Not enough balance: this needs ${days(p!.duration_milli_days)} and ${type?.name ?? 'this leave'} has ${days(Math.max(0, p!.available_milli_days))} available. Pick another type or another range, or ask HR to add to the balance.`)
    await api.post(`/leave/applications${onBehalf ? `?user_id=${who}` : ''}`, {
      leave_type_id: typeKey, start_date: from, end_date: end, is_half_day: half,
      half_day_session: half ? session : null, reason: reason.trim(), contact_phone: contact.trim() || null,
    })
  }

  const blocked = noBalance || noWorkingDays
  return (
    <FormScreen title="Apply for leave" sub="Goes to the reporting manager first, then HR" submitLabel="Apply" onSubmit={submit} onDone={onDone}>
      <FormGroup title="Who, and what kind">
        {peopleOpts.length > 1
          ? <SelectField label="Employee" required value={who} onChange={(v) => setWho(v || user.id)} options={peopleOpts} placeholder="Select employee" />
          : <TextField label="Employee" value={user.full_name} onChange={() => {}} />}
        <SelectField label="Leave type" required value={typeKey}
          onChange={(v) => { setTypeId(v); if (!activeTypes.find((t) => t.id === v)?.allow_half_day) setHalf(false) }}
          options={activeTypes.map((t) => ({ value: t.id, label: t.name }))} />
      </FormGroup>
      <FormGroup title="When">
        <DateField label="From" required value={from} onChange={(v) => { setFrom(v); if (to < v) setTo(v) }} />
        <DateField label="To" required value={end} min={from} onChange={(v) => { if (!half) setTo(v) }} hint={half ? 'Locked — a half day is one date' : undefined} />
        <CheckField label="Half day only" value={half} onChange={(v) => { if (!type?.allow_half_day) return; setHalf(v) }} />
        {!type?.allow_half_day && type && <small className="muted">{type.name} does not allow half days.</small>}
        {half && <SelectField label="Session" value={session} onChange={(v) => setSession(v || 'first_half')} placeholder="Session"
          options={[{ value: 'first_half', label: 'First half' }, { value: 'second_half', label: 'Second half' }]} />}
        <div className={`lv-summary${blocked ? ' short' : ''}`}>
          <b>{blocked ? '⚠ ' : '✓ '}{p ? (p.duration_milli_days === 500 ? 'half a day' : `${days(p.duration_milli_days)} ${p.duration_milli_days === 1000 ? 'day' : 'days'}`) : '…'}</b>
          {noWorkingDays && <div className="lv-short">That date is a weekly-off or a holiday for this person, so there is nothing to apply for. Pick a working day.</div>}
          {noBalance && <div className="lv-short">Not enough balance: this needs {days(p!.duration_milli_days)} and {type?.name ?? 'this leave'} has {days(Math.max(0, p!.available_milli_days))} available. Pick another type or another range, or ask HR to add to the balance.</div>}
          <div className="lv-sumgrid">
            <span><b>{p ? days(p.available_milli_days) : '—'}</b>Available</span>
            <span><b>{p ? days(p.pending_milli_days) : '—'}</b>Awaiting approval</span>
            <span><b>{p ? days(p.used_milli_days) : '—'}</b>Taken this year</span>
          </div>
        </div>
      </FormGroup>
      <FormGroup title="Why">
        <TextField label="Reason" required value={reason} onChange={setReason} placeholder="Family function out of town" hint="This is what the approver reads" />
        <TextField label="Contact while away" value={contact} inputMode="numeric" maxLength={10} placeholder="10-digit mobile number"
          onChange={(v) => setContact(v.replace(/\D/g, '').slice(0, 10))}
          error={contactBad ? 'Enter all 10 digits, or leave it empty.' : null} hint="Optional — somebody always asks" />
      </FormGroup>
    </FormScreen>
  )
}

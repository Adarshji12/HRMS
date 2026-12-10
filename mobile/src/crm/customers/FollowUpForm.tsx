import { useState } from 'react'
import { api } from '../../api'
import { DateField, FormScreen, SelectField, TextArea, TextField, need } from '../../kit'
import { today } from '../../ui'
import { isoLocal, useAssignees } from './shared'

export default function FollowUpForm({ customerId, onDone }: { customerId: string; onDone: () => void }) {
  const [date, setDate] = useState(today())
  const [time, setTime] = useState('10:00')
  const [purpose, setPurpose] = useState('')
  const [notes, setNotes] = useState('')
  const [ownerId, setOwnerId] = useState('')
  const team = useAssignees()
  async function submit() {
    need(date, 'Choose the date')
    await api.post('/crm/follow-ups', {
      customer_id: customerId, due_at: isoLocal(`${date}T${time || '10:00'}`),
      purpose: purpose.trim() || null, notes: notes.trim() || null, owner_id: ownerId || null,
    })
  }
  return (
    <FormScreen title="Add follow-up" onSubmit={submit} onDone={onDone} submitLabel="Book follow-up">
      <DateField label="Date" required value={date} onChange={setDate} min={today()} />
      <DateField label="Time" type="time" value={time} onChange={setTime} />
      <TextField label="Purpose" value={purpose} onChange={setPurpose} maxLength={300} placeholder="Renewal call, update call, payment reminder…" />
      <TextArea label="Remarks" value={notes} onChange={setNotes} rows={3} placeholder="What's the plan for this follow-up?" />
      <SelectField label="Assign to" value={ownerId} onChange={setOwnerId} options={(team.data ?? []).map((p) => ({ value: p.id, label: p.full_name }))} placeholder="Whoever manages the customer" />
    </FormScreen>
  )
}

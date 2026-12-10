import { useState } from 'react'
import { api } from '../../api'
import { Chips, DateField, FormGroup, FormScreen, TextArea, TextField, need } from '../../kit'
import { OwnerField, SubjectPicker, inDays, isoToLocalInput, localToISO, type FollowUp, type Pickable } from './common'

/** Add a follow-up against a lead or a customer, or edit/reschedule a pending one. */
export default function FollowUpForm({ existing, onDone }: { existing?: FollowUp; onDone: () => void }) {
  const [kind, setKind] = useState<'lead' | 'customer'>('lead')
  const [picked, setPicked] = useState<Pickable | null>(null)
  const [due, setDue] = useState(existing ? isoToLocalInput(existing.due_at) : inDays(1))
  const [ownerId, setOwnerId] = useState(existing?.owner_id ?? '')
  const [purpose, setPurpose] = useState(existing?.purpose ?? '')
  const [notes, setNotes] = useState(existing?.notes ?? '')

  async function submit() {
    if (!existing) need(picked, `Choose the ${kind} this follow-up is for.`)
    need(due, 'Choose when the follow-up is due.')
    need(ownerId, 'Choose who owns this follow-up.')
    need(purpose, 'Say what the follow-up is for.')
    if (existing) {
      await api.patch(`/crm/follow-ups/${existing.id}`, { due_at: localToISO(due), owner_id: ownerId || null, purpose: purpose.trim() || null, notes: notes.trim() || null })
    } else {
      await api.post('/crm/follow-ups', {
        lead_id: kind === 'lead' ? picked!.id : null, customer_id: kind === 'customer' ? picked!.id : null,
        due_at: localToISO(due), owner_id: ownerId || null, purpose: purpose.trim() || null, notes: notes.trim() || null,
      })
    }
  }

  return (
    <FormScreen title={existing ? 'Edit follow-up' : 'Add follow-up'} sub={existing ? `${existing.subject_name ?? 'Contact'} · ${existing.subject_kind === 'customer' ? 'Customer' : 'Lead'}` : undefined}
      submitLabel={existing ? 'Save changes' : 'Add follow-up'} onSubmit={submit} onDone={onDone}>
      {!existing && (
        <FormGroup title="Follow-up for">
          <Chips options={[{ value: 'lead', label: 'Lead' }, { value: 'customer', label: 'Customer' }]} value={kind} onChange={(k) => { setKind(k); setPicked(null) }} />
          <SubjectPicker kind={kind} value={picked} onPick={(p) => { setPicked(p); const o = p?.owner_id ?? p?.manager_id; if (o) setOwnerId(o) }} />
        </FormGroup>
      )}
      <FormGroup title="Follow-up details">
        <DateField label="Due" required type="datetime-local" value={due} onChange={setDue} />
        <OwnerField ownOnly required value={ownerId} onChange={setOwnerId} />
        <TextField label="Purpose" required value={purpose} onChange={setPurpose} placeholder="Call back about the demo" />
        <TextArea label="Notes" value={notes} onChange={setNotes} rows={3} placeholder="e.g. Customer asked for a revised quote" />
      </FormGroup>
    </FormScreen>
  )
}

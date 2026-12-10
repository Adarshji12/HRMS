import { useEffect, useRef, useState } from 'react'
import { api } from '../../api'
import { Chips, DateField, FormGroup, FormScreen, SelectField, TextArea, TextField, need } from '../../kit'
import { useLoad } from '../../ui'
import { MasterField, OwnerField, SubjectPicker, isoToLocalInput, localToISO, nationalDigits, onlyDigits, type Country, type Pickable, type Visit } from '../followups/common'

export const PRIORITIES = [{ value: 'low', label: 'Low' }, { value: 'medium', label: 'Medium' }, { value: 'high', label: 'High' }, { value: 'urgent', label: 'Urgent' }]

/** Book a visit for a lead or customer, or edit one already booked (who it is for is fixed). */
export default function VisitForm({ visit, onDone }: { visit?: Visit; onDone: (created?: Visit) => void }) {
  const [kind, setKind] = useState<'lead' | 'customer'>('customer')
  const [picked, setPicked] = useState<Pickable | null>(null)
  const [contact, setContact] = useState(visit?.contact_person ?? '')
  const [mobile, setMobile] = useState(nationalDigits(visit?.mobile, '+91', 10))
  const [address, setAddress] = useState(visit?.address ?? '')
  const [typeId, setTypeId] = useState(visit?.visit_type_id ?? '')
  const [priority, setPriority] = useState<string>(visit?.priority ?? 'medium')
  const [purpose, setPurpose] = useState(visit?.purpose ?? '')
  const [assignee, setAssignee] = useState(visit?.assigned_to ?? '')
  const [when, setWhen] = useState(visit ? isoToLocalInput(visit.scheduled_at) : isoToLocalInput(new Date().toISOString()))
  const [notes, setNotes] = useState(visit?.notes ?? '')

  // The country sets the dial code and the mobile length (the first one, as on the lead form).
  const countries = useLoad(() => api.get<Country[]>('/crm/masters/countries'), [])
  const country = countries.data?.[0]
  const dial = country?.dial_code || '+91'
  const length = country?.mobile_length ?? 10
  const resplit = useRef(false)
  useEffect(() => {
    if (!country || resplit.current) return
    resplit.current = true
    if (dial === '+91' && length === 10) return
    setMobile(nationalDigits(visit?.mobile, dial, length))
  }, [country, dial, length, visit])
  const mobileBad = mobile !== '' && mobile.length !== length
  const subjectWord = visit ? visit.subject_kind : kind
  const created = useRef<Visit | undefined>(undefined)

  async function submit() {
    if (!visit) need(picked, `Choose the ${kind} this visit is for.`)
    need(when, 'Choose when the visit is scheduled.')
    need(typeId, 'Choose the visit type.')
    need(purpose, 'Say what the visit is for.')
    need(assignee, 'Choose the assigned employee.')
    if (mobileBad) throw new Error(`Enter a ${length}-digit mobile number.`)
    const body = {
      ...(visit ? {} : { lead_id: kind === 'lead' ? picked!.id : null, customer_id: kind === 'customer' ? picked!.id : null }),
      contact_person: contact || null, mobile: mobile ? `${dial}${mobile}` : null, address: address || null,
      visit_type_id: typeId || null, priority, purpose: purpose || null, notes: notes || null,
      assigned_to: assignee || null, scheduled_at: localToISO(when),
    }
    if (visit) await api.patch(`/crm/visits/${visit.id}`, body)
    else created.current = await api.post<Visit>('/crm/visits', body)
  }

  return (
    <FormScreen title={visit ? `Edit ${visit.visit_no}` : 'New Visit'} sub="Book any kind of field call — service, sales, collection, a demo." submitLabel={visit ? 'Save changes' : 'Create Visit'}
      onSubmit={submit} onDone={() => onDone(created.current)}>
      <FormGroup title={visit ? (visit.subject_kind === 'lead' ? 'Lead' : 'Customer') : 'Visit for'}>
        {!visit && <Chips options={[{ value: 'customer', label: 'Customer Visit' }, { value: 'lead', label: 'Lead Visit' }]} value={kind} onChange={(k) => { setKind(k); setPicked(null) }} />}
        {visit
          ? <div className="fu-picked"><div><b>{visit.customer_name}</b><small className="muted block">{visit.customer_mobile}</small></div></div>
          : <SubjectPicker kind={kind} value={picked} onPick={setPicked} />}
      </FormGroup>
      <FormGroup title="Visit details">
        <TextField label="Contact Person" value={contact} onChange={setContact} placeholder="Who will meet the employee" />
        <TextField label="Mobile Number" value={mobile} onChange={(v) => setMobile(onlyDigits(v, length))} inputMode="numeric" maxLength={length}
          placeholder={`${dial} ${'9876543210'.slice(0, length)}`} error={mobileBad ? `Enter a ${length}-digit mobile number.` : null}
          hint={`The number the arrival code goes to. ${dial} is added for you.`} />
        <TextArea label="Address" rows={2} value={address} onChange={setAddress} placeholder="e.g. 12, MG Road, Bengaluru 560001" hint={`Leave blank to use the address on the ${subjectWord} record.`} />
        <MasterField kind="visit-types" label="Visit Type" required value={typeId} onChange={setTypeId} />
        <SelectField label="Priority" value={priority} onChange={(v) => setPriority(v || 'medium')} options={PRIORITIES} placeholder="Medium" />
        <TextArea label="Visit Purpose / Reason" required rows={2} value={purpose} onChange={setPurpose} placeholder="What the employee is going there to do" />
        <OwnerField ownOnly label="Assigned Employee" placeholder="Select employee" required value={assignee} onChange={setAssignee} />
        <DateField label="Scheduled" required type="datetime-local" value={when} onChange={setWhen} />
        <TextArea label="Notes" rows={2} value={notes} onChange={setNotes} placeholder="Anything the employee should know before going" />
      </FormGroup>
    </FormScreen>
  )
}

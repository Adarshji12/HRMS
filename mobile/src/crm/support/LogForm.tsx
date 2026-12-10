import { useEffect, useState } from 'react'
import { api } from '../../api'
import { CheckField, DateField, FormGroup, FormScreen, SelectField, TextArea, TextField, need } from '../../kit'
import { CustomerPick, isoLocal, masterOpts, useMaster, type Customer, type Disposition } from '../customers/shared'
import '../customers.css'

export default function LogForm({ customer, onDone }: { customer?: Customer | null; onDone: () => void }) {
  const fixed = Boolean(customer)
  const [picked, setPicked] = useState<Customer | null>(customer ?? null)
  const [direction, setDirection] = useState('inbound')
  const [dispositionId, setDispositionId] = useState('')
  const [status, setStatus] = useState('open')
  const [remarks, setRemarks] = useState('')
  const [fu, setFu] = useState(false)
  const [fuAt, setFuAt] = useState('')
  const [fuPurpose, setFuPurpose] = useState('')
  const disps = useMaster<Disposition>('dispositions')

  // A disposition that means "done" pre-selects Closed; still changeable.
  useEffect(() => {
    const d = disps.data?.find((r) => r.id === dispositionId)
    if (d?.closes_interaction) setStatus('closed')
  }, [dispositionId, disps.data])

  async function submit() {
    need(picked, 'Pick the customer first')
    if (fu) need(fuAt, 'Choose when the follow-up is due')
    await api.post('/crm/interactions', {
      customer_id: picked!.id, direction, disposition_id: dispositionId || null, status, remarks: remarks || null,
      follow_up_at: fu ? isoLocal(fuAt) : null, follow_up_purpose: fu ? fuPurpose.trim() || null : null,
    })
  }
  return (
    <FormScreen title="Log interaction" sub={picked ? `For ${picked.name}` : 'Load a customer to log the call'} onSubmit={submit} onDone={onDone} submitLabel="Save interaction">
      <FormGroup title="Customer">
        {fixed ? <div className="cu-picked"><div><b>{picked!.name}</b><small className="block">{picked!.code} · {picked!.mobile}</small></div></div>
          : <CustomerPick value={picked} onPick={setPicked} />}
      </FormGroup>
      <FormGroup title="Call">
        <SelectField label="Interaction type" required value={direction} onChange={setDirection} options={[{ value: 'inbound', label: 'Inbound' }, { value: 'outbound', label: 'Outbound' }]} />
        <SelectField label="Disposition" value={dispositionId} onChange={setDispositionId} options={masterOpts(disps.data, dispositionId)} />
        <SelectField label="Status" value={status} onChange={setStatus} options={[{ value: 'open', label: 'Open' }, { value: 'closed', label: 'Closed' }]} />
        <TextArea label="Remarks / notes" value={remarks} onChange={setRemarks} rows={5} placeholder="What was said? What was promised?" />
      </FormGroup>
      <FormGroup title="Follow-up">
        <CheckField label="Book a follow-up call-back" value={fu} onChange={setFu} />
        {fu && <>
          <DateField label="Due" type="datetime-local" required value={fuAt} onChange={setFuAt} />
          <TextField label="Purpose" value={fuPurpose} onChange={setFuPurpose} maxLength={300} placeholder="Support call-back" />
        </>}
      </FormGroup>
    </FormScreen>
  )
}

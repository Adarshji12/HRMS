import { useState } from 'react'
import { api } from '../../api'
import { FormScreen, SelectField, TextArea, TextField, DateField, need } from '../../kit'
import { today, useLoad } from '../../ui'
import type { CustomerPlan } from './shared'

interface Item { id: string; name: string; code: string; sale_price: string; is_active: boolean }

export default function PlanForm({ customerId, plan, onDone }: { customerId: string; plan?: CustomerPlan; onDone: () => void }) {
  const items = useLoad(() => api.get<Item[]>('/erp/items?active_only=true').catch(() => [] as Item[]), [])
  const [productId, setProductId] = useState(plan?.product_id ?? '')
  const [productName, setProductName] = useState(plan?.product_name ?? '')
  const [startOn, setStartOn] = useState(plan?.start_on ?? today())
  const [endOn, setEndOn] = useState(plan?.end_on ?? '')
  const [renewalOn, setRenewalOn] = useState(plan?.renewal_on ?? '')
  const [amount, setAmount] = useState(plan?.amount ?? '')
  const [typed, setTyped] = useState(Boolean(plan && Number(plan.amount)))
  const [payment, setPayment] = useState<string>(plan?.payment_status ?? 'pending')
  const [status, setStatus] = useState<string>(plan?.status ?? 'active')
  const [notes, setNotes] = useState(plan?.notes ?? '')

  function pick(id: string) {
    setProductId(id)
    const it = items.data?.find((i) => i.id === id)
    if (it && !typed) setAmount(it.sale_price)
  }
  async function submit() {
    need(productId || productName.trim(), 'Pick an item or type what they bought')
    need(startOn, 'Choose the start date')
    need(!endOn || endOn >= startOn, 'The end date cannot be before the start date')
    const body = {
      product_id: productId || null, product_name: productName || null, start_on: startOn, end_on: endOn || null,
      renewal_on: renewalOn || null, amount: amount || '0', payment_status: payment, status, notes: notes || null,
    }
    if (plan) await api.put(`/crm/plans/${plan.id}`, body)
    else await api.post(`/crm/customers/${customerId}/plans`, body)
  }
  return (
    <FormScreen title={plan ? 'Edit item' : 'Add an item'} sub="Pick the item they bought, then set the end and renewal dates." onSubmit={submit} onDone={onDone} submitLabel="Save item">
      <SelectField label="Item" value={productId} onChange={pick} options={(items.data ?? []).filter((i) => i.is_active || i.id === productId).map((i) => ({ value: i.id, label: `${i.name} · ${i.code}` }))} placeholder="Select item" />
      <TextField label="Or type what they bought" value={productName} onChange={setProductName} placeholder="Product name as it should read" hint="Used when it is not in Items yet." />
      <DateField label="Starts on" required value={startOn} onChange={setStartOn} />
      <DateField label="Ends on" value={endOn} onChange={setEndOn} min={startOn} />
      <DateField label="Renewal date" value={renewalOn} onChange={setRenewalOn} hint="Defaults to the end date." />
      <TextField label="Amount" value={amount} onChange={(v) => { setAmount(v); setTyped(v !== '') }} inputMode="decimal" type="number" placeholder="0.00" />
      <SelectField label="Payment" value={payment} onChange={setPayment} options={[{ value: 'pending', label: 'Pending' }, { value: 'partial', label: 'Partial' }, { value: 'paid', label: 'Paid' }]} />
      <SelectField label="Status" value={status} onChange={setStatus} options={[{ value: 'active', label: 'Active' }, { value: 'expired', label: 'Expired' }, { value: 'cancelled', label: 'Cancelled' }]} />
      <TextArea label="Notes" value={notes} onChange={setNotes} rows={2} placeholder="e.g. Prefers calls after 11 am" />
    </FormScreen>
  )
}

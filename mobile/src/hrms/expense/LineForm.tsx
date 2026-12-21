import { useRef, useState } from 'react'
import { api } from '../../api'
import { FormScreen, DateField, SelectField, TextField, need } from '../../kit'
import { money, useLoad } from '../../ui'
import { isoToday, toPaise, type Category, type Line } from './common'
import { JourneyFields, blankRow, journeyPayload, rowAmounts, rowBad, type JRow } from './Journey'

/** Add or edit one line of a general claim. A receipt picked here is uploaded right after saving. */
export function GeneralLineForm({ claimId, line, onDone }: { claimId: string; line?: Line; onDone: () => void }) {
  const cats = useLoad(() => api.get<Category[]>('/expenses/categories?active_only=true'), [])
  const [cat, setCat] = useState(line?.category_id ?? ''); const [date, setDate] = useState(line?.spent_on ?? isoToday())
  const [desc, setDesc] = useState(line?.description ?? ''); const [merchant, setMerchant] = useState(line?.merchant ?? '')
  const [amount, setAmount] = useState(line ? String(line.amount / 100) : ''); const [file, setFile] = useState<File | null>(null)
  const created = useRef<string | null>(null) // line added by an earlier attempt whose receipt upload failed
  const chosen = (cats.data ?? []).find((c) => c.id === cat)
  const paise = toPaise(amount)
  const hint = chosen ? [chosen.max_amount ? `Max ${money(chosen.max_amount)} per item` : 'No cap', chosen.requires_receipt ? 'receipt required' : 'receipt optional'].join(' · ') : undefined
  return (
    <FormScreen title={line ? 'Edit line' : 'Add line'} submitLabel={line ? 'Save' : 'Add'} onDone={onDone} onSubmit={async () => {
      need(cat, 'Choose a category'); need(desc.trim(), 'Say what the expense was for'); need(paise && paise > 0, 'Enter an amount')
      if (chosen?.max_amount && paise! > chosen.max_amount) throw new Error(`${chosen.name} is capped at ${money(chosen.max_amount)} per item.`)
      const body = { category_id: cat, spent_on: date, description: desc.trim(), merchant: merchant.trim() || null, amount: paise }
      let id = line?.id ?? created.current ?? undefined
      if (line) await api.patch(`/expenses/lines/${line.id}`, body)
      else if (created.current) await api.patch(`/expenses/lines/${created.current}`, body)
      else {
        const d = await api.post<{ lines: Line[] }>(`/expenses/${claimId}/lines`, body)
        id = d.lines.filter((l) => l.description === body.description && l.amount === paise).slice(-1)[0]?.id ?? d.lines[d.lines.length - 1]?.id
        created.current = id ?? null
      }
      if (file && id) {
        const f = new FormData(); f.append('file', file)
        try { await api.upload(`/expenses/lines/${id}/receipt`, f) } catch (e) { onDone(); throw e }
      }
    }}>
      <SelectField label="Category" required value={cat} onChange={setCat} hint={hint} placeholder="Category…" options={(cats.data ?? []).map((c) => ({ value: c.id, label: `${c.name}${c.max_amount ? ` (max ${money(c.max_amount)})` : ''}` }))} />
      <DateField label="Date" required value={date} max={isoToday()} onChange={setDate} />
      <TextField label="What was it for?" required value={desc} onChange={setDesc} maxLength={300} />
      <TextField label="Merchant" value={merchant} onChange={setMerchant} maxLength={160} />
      <TextField label="Amount (₹)" required value={amount} onChange={setAmount} inputMode="decimal" />
      <label className="ff"><span className="fl">Receipt{chosen?.requires_receipt ? <em> *</em> : ''}</span>
        <input type="file" accept="image/*,application/pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        {line?.has_receipt && !file && <small>Current: {line.receipt_name ?? 'attached'}</small>}
        {chosen?.requires_receipt && !file && !line?.has_receipt && <small>Required before the claim can be submitted — attach now or later from the claim.</small>}
      </label>
    </FormScreen>
  )
}

/** One journey on an existing conveyance claim. */
export function JourneyForm({ claimId, onDone }: { claimId: string; onDone: () => void }) {
  const today = isoToday()
  const [r, setR] = useState<JRow>(blankRow(today))
  return (
    <FormScreen title="Add a journey" submitLabel="Add journey" onDone={onDone} onSubmit={async () => {
      need(!rowBad(r), 'A journey needs a from, a to and an amount.')
      await api.post(`/expenses/${claimId}/lines`, journeyPayload(r))
    }}>
      <JourneyFields r={r} today={today} onChange={(p) => setR((c) => ({ ...c, ...p }))} />
      <p><b>Grand total {money(rowAmounts(r).grand)}</b></p>
    </FormScreen>
  )
}

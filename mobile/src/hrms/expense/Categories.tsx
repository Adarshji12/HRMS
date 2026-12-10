import { useState } from 'react'
import { api } from '../../api'
import { Badge, Btn, CheckField, Fab, FormScreen, RecordCard, TextField, need, useToast } from '../../kit'
import { useNav } from '../../nav'
import { money, useLoad } from '../../ui'
import { Async } from '../payroll/common'
import { toPaise, type Category } from './common'

function NewCategory({ onDone }: { onDone: () => void }) {
  const [name, setName] = useState(''); const [desc, setDesc] = useState(''); const [cap, setCap] = useState(''); const [rec, setRec] = useState(true)
  return (
    <FormScreen title="Add a category" submitLabel="Add" onDone={onDone} onSubmit={async () => {
      need(name.trim(), 'Name is required')
      const p = cap.trim() ? toPaise(cap) : null
      if (cap.trim()) need(p && p > 0, 'Cap must be above zero — leave blank for no cap')
      await api.post('/expenses/categories', { name: name.trim(), description: desc.trim() || null, requires_receipt: rec, max_amount: p })
    }}>
      <TextField label="Name" required value={name} onChange={setName} placeholder="e.g. Travel" />
      <TextField label="Description" value={desc} onChange={setDesc} />
      <TextField label="Cap per item (₹)" value={cap} onChange={setCap} inputMode="decimal" hint="Leave blank for no ceiling. Zero is refused." />
      <CheckField label="Receipt required" value={rec} onChange={setRec} />
    </FormScreen>
  )
}

export default function Categories() {
  const { push } = useNav(); const toast = useToast()
  const q = useLoad(() => api.get<Category[]>('/expenses/categories'), [])
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null)
  async function patch(c: Category, body: Record<string, unknown>) {
    setBusy(true); setErr(null)
    try { await api.patch(`/expenses/categories/${c.id}`, body); toast('Updated'); await q.reload() } catch (e) { setErr(e instanceof Error ? e.message : 'Failed') } finally { setBusy(false) }
  }
  return (
    <>
      {err && <div className="err" style={{ margin: '0 16px 10px' }}>{err}</div>}
      <Async q={q} empty="No categories yet. Add the first one with +.">{(rows) => (
        <>{rows.map((c) => (
          <RecordCard key={c.id} title={c.name} badge={c.is_active ? <Badge tone="good">Active</Badge> : <Badge>Inactive</Badge>}
            lines={[c.description, `${c.requires_receipt ? 'Receipt required' : 'Receipt optional'} · ${c.max_amount === null ? 'No cap' : `Cap ${money(c.max_amount)} per item`}`, `Claimed on ${c.line_count} line${c.line_count === 1 ? '' : 's'}`]}
            foot={<div className="actions"><Btn disabled={busy} onClick={() => void patch(c, { requires_receipt: !c.requires_receipt })}>{c.requires_receipt ? 'Receipt optional' : 'Require receipt'}</Btn><Btn disabled={busy} onClick={() => void patch(c, { is_active: !c.is_active })}>{c.is_active ? 'Deactivate' : 'Reactivate'}</Btn></div>} />
        ))}<p className="ex-pad muted">Categories are deactivated rather than deleted — one that has been claimed against stays for the record.</p></>
      )}</Async>
      <Fab label="Add category" onClick={() => push(<NewCategory onDone={() => void q.reload()} />)} />
    </>
  )
}

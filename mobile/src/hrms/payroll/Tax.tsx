import { useState } from 'react'
import { api } from '../../api'
import { Badge, Btn, Confirm, FormScreen, KV, Section, SelectField, TextField, need, useToast } from '../../kit'
import { useNav } from '../../nav'
import { money, useLoad } from '../../ui'
import { Async, Line, toPaise } from './common'

export interface TaxItem { id: string; section: string; label: string | null; declared_amount: number; verified_amount: number | null; status: string; document_id: string | null; note: string | null; effective_amount: number; cap: number | null }
export interface TaxDecl {
  id: string; user_id: string; financial_year: number; regime: 'old' | 'new'; status: string; verified_at: string | null; note: string | null
  user_name: string | null; verified_by_name: string | null; year_label: string; provisional: boolean; items: TaxItem[]; can_edit: boolean; can_verify: boolean
}
interface Breakdown { gross_income: number; standard_deduction: number; chapter_via: number; professional_tax: number; taxable_income: number; rebate: number; surcharge: number; cess: number; total_tax: number; slab_working: [string, number, number][] }
interface Estimate { chosen: 'old' | 'new'; old: Breakdown; new: Breakdown }
interface Doc { id: string; title: string | null; file_name: string | null; doc_type: string }

export const SECTIONS = [
  { section: '80C', label: 'PPF, ELSS, life insurance, principal repayment', hint: 'Capped at ₹1,50,000.' },
  { section: '80CCD1B', label: 'National Pension Scheme (extra)', hint: 'Capped at ₹50,000, over and above 80C.' },
  { section: '80D', label: 'Health insurance premium', hint: 'Capped at ₹1,00,000 including senior-citizen parents.' },
  { section: '80E', label: 'Education loan interest', hint: 'No cap.' },
  { section: '80G', label: 'Donations', hint: 'No cap here; limits apply on filing.' },
  { section: '80TTA', label: 'Savings account interest', hint: 'Capped at ₹10,000.' },
  { section: '24B', label: 'Home loan interest', hint: 'Capped at ₹2,00,000 for a self-occupied property.' },
  { section: 'HRA', label: 'House rent allowance exemption', hint: '' },
  { section: 'LTA', label: 'Leave travel allowance', hint: '' },
]
export const statusTone = (s: string) => (s === 'verified' ? 'good' : s === 'submitted' ? 'info' : s === 'rejected' ? 'bad' : 'mute') as 'good' | 'info' | 'bad' | 'mute'

function AddClaim({ decl, onDone }: { decl: TaxDecl; onDone: () => void }) {
  const declared = (sec: string) => { const it = decl.items.find((r) => r.section === sec); return it ? String(it.declared_amount / 100) : '' }
  const [section, setSection] = useState(SECTIONS[0].section)
  const [amount, setAmount] = useState(() => declared(SECTIONS[0].section))
  const exists = decl.items.some((r) => r.section === section)
  const [doc, setDoc] = useState('')
  const docs = useLoad(() => api.get<Doc[]>(`/people/${decl.user_id}/documents`).catch(() => [] as Doc[]), [decl.user_id])
  const chosen = SECTIONS.find((s) => s.section === section)
  return (
    <FormScreen title={exists ? 'Update claim' : 'Add claim'} sub={decl.year_label} submitLabel={exists ? 'Update' : 'Add claim'} onDone={onDone} onSubmit={async () => {
      const paise = toPaise(amount); need(paise && paise > 0, 'Enter an amount')
      const updated = await api.post<TaxDecl>(`/tax/declaration/${decl.id}/items`, { section, declared_amount: paise, label: chosen?.label ?? null })
      if (doc) { const item = updated.items.find((r) => r.section === section); if (item) await api.post(`/tax/items/${item.id}/proof`, { document_id: doc }) }
    }}>
      <SelectField label="Section" required value={section} onChange={(v) => { setSection(v); setAmount(declared(v)) }} hint={chosen?.hint} options={SECTIONS.map((s) => ({ value: s.section, label: `${s.section} — ${s.label}` }))} placeholder="Section" />
      <TextField label="Amount (₹)" required value={amount} onChange={setAmount} inputMode="decimal" placeholder="150000" />
      <SelectField label="Proof" value={doc} onChange={setDoc} placeholder="Attach later" hint="From your documents. Upload it under My profile first." options={(docs.data ?? []).map((d) => ({ value: d.id, label: d.title || d.file_name || d.doc_type }))} />
    </FormScreen>
  )
}

function Comparison({ decl }: { decl: TaxDecl }) {
  const [income, setIncome] = useState('')
  const [est, setEst] = useState<Estimate | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const paise = toPaise(income)
  async function run() {
    if (!paise) return
    setBusy(true); setErr(null)
    try { setEst(await api.get<Estimate>(`/tax/declaration/${decl.id}/estimate?annual_income=${paise}`)) } catch (e) { setErr(e instanceof Error ? e.message : 'Failed') } finally { setBusy(false) }
  }
  const better = est && est.old.total_tax !== est.new.total_tax ? (est.old.total_tax < est.new.total_tax ? 'old' : 'new') : null
  return (
    <Section title="Compare the two regimes">
      <TextField label="Annual salary (₹)" value={income} onChange={(v) => { setIncome(v); setEst(null) }} inputMode="decimal" placeholder="1200000" />
      <Btn onClick={() => void run()} busy={busy} disabled={!paise}>Compare</Btn>
      {err && <div className="err">{err}</div>}
      {est && (['new', 'old'] as const).map((r) => {
        const b = est[r]
        return (
          <div key={r}>
            <div className="pr-sub">{r === 'new' ? 'New regime' : 'Old regime'} {better === r && <Badge tone="good">Lower</Badge>} {est.chosen === r && <Badge tone="info">Chosen</Badge>}</div>
            <Line name="Salary" amount={b.gross_income} />
            <Line name="Standard deduction" amount={b.standard_deduction} neg />
            <Line name="Deductions claimed" amount={b.chapter_via} neg />
            {b.professional_tax > 0 && <Line name="Professional tax" amount={b.professional_tax} neg />}
            <Line name="Taxable" amount={b.taxable_income} />
            {b.slab_working.map(([l, , a]) => <Line key={l} name={l} amount={a} />)}
            {b.rebate > 0 && <Line name="Rebate (87A)" amount={b.rebate} neg />}
            {b.surcharge > 0 && <Line name="Surcharge" amount={b.surcharge} />}
            <Line name="Cess" amount={b.cess} />
            <Line name="Tax for the year" amount={b.total_tax} strong />
          </div>
        )
      })}
      {est && better && better !== est.chosen && <p className="pr-warn">The {better} regime would cost {money(Math.abs(est.old.total_tax - est.new.total_tax))} less at this salary, and you have chosen the other one.</p>}
    </Section>
  )
}

export default function Tax() {
  const { push } = useNav()
  const toast = useToast()
  const q = useLoad(() => api.get<TaxDecl>('/tax/declaration'), [])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [del, setDel] = useState<TaxItem | null>(null)
  async function act(fn: () => Promise<unknown>, ok?: string) {
    setBusy(true); setErr(null)
    try { await fn(); await q.reload(); if (ok) toast(ok) } catch (e) { setErr(e instanceof Error ? e.message : 'Failed') } finally { setBusy(false) }
  }
  return (
    <Async q={q}>{(d) => {
      const total = d.items.reduce((s, i) => s + i.effective_amount, 0)
      return (
        <>
          <Section title={`Investment declaration · ${d.year_label}`} right={<Badge tone={statusTone(d.status)}>{d.status}</Badge>}>
            {d.provisional && <p className="pr-warn">Tax rates for {d.year_label} are carried forward from last year and may change once the Finance Act is passed. Treat figures as an estimate.</p>}
            {d.status === 'verified' && <p className="pr-note" style={{ padding: 0 }}>Verified{d.verified_by_name ? ` by ${d.verified_by_name}` : ''}.</p>}
          </Section>
          {err && <div className="err" style={{ margin: '0 16px 10px' }}>{err}</div>}
          <Section title="Which regime">
            <div className="pr-regimes">
              {(['new', 'old'] as const).map((r) => (
                <button key={r} type="button" className={`pr-regime ${d.regime === r ? 'on' : ''}`} disabled={busy || !d.can_edit} onClick={() => void act(() => api.post(`/tax/declaration/${d.id}/regime`, { regime: r }))}>
                  <b>{r === 'new' ? 'New regime' : 'Old regime'}</b>
                  <small>{r === 'new' ? 'Lower rates, ₹75,000 standard deduction, no 80C/80D/HRA.' : 'Higher rates, but every deduction below counts.'}</small>
                </button>
              ))}
            </div>
            {!d.can_edit && <p className="pr-note" style={{ padding: 0 }}>Your declaration is closed for the year, so the regime cannot be changed.</p>}
          </Section>
          <Comparison decl={d} />
          <Section title="What you are claiming">
            {d.regime === 'new' && <small className="muted">The new regime allows none of these.</small>}
            {!d.items.length ? <small className="muted">Nothing declared yet.</small> : d.items.map((i) => {
              const known = SECTIONS.find((s) => s.section === i.section)
              return (
                <div key={i.id} className="pr-line">
                  <div>
                    <span>{i.section}</span><small>{i.label || known?.label || ''}</small>
                    <small>Declared {money(i.declared_amount)}{i.cap !== null && i.declared_amount > i.cap ? ` · capped at ${money(i.cap)}` : ''}</small>
                    <small>{i.status === 'verified' ? 'Verified' : i.status === 'rejected' ? 'Rejected' : i.verified_amount !== null ? 'Checked' : 'As declared'}{i.document_id ? ' · proof attached' : ''}{i.note ? ` · ${i.note}` : ''}</small>
                    {d.can_edit && <button className="link" onClick={() => setDel(i)}>Remove</button>}
                  </div>
                  <b>{money(i.effective_amount)}</b>
                </div>
              )
            })}
            {d.items.length > 0 && <Line name="Total counted" amount={total} strong />}
          </Section>
          {d.can_edit && (
            <div className="pr-pad">
              <div className="two">
                <Btn onClick={() => push(<AddClaim decl={d} onDone={() => void q.reload()} />)}>Add claim</Btn>
                <Btn kind="primary" busy={busy} onClick={() => void act(() => api.post(`/tax/declaration/${d.id}/submit`), 'Declaration submitted')}>{d.status === 'draft' ? 'Submit' : 'Resubmit'}</Btn>
              </div>
            </div>
          )}
          {del && <Confirm danger title="Remove claim" message={`Remove the ${del.section} claim of ${money(del.declared_amount)}?`} confirmLabel="Remove" onClose={() => setDel(null)} onConfirm={async () => { const id = del.id; setDel(null); await act(() => api.del(`/tax/items/${id}`)) }} />}
        </>
      )
    }}</Async>
  )
}

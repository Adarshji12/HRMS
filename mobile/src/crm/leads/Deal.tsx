/* Deal / opportunity fields shared by the Add Lead form and the opportunity form (ports LeadDealFields.tsx). */
import { useState } from 'react'
import { CheckField, FormGroup, SelectField, TextArea, TextField, DateField } from '../../kit'
import { crmError, inr, leadCalls, type Opportunity, type OpportunityFile, type OpportunityInput, type OpportunityStage } from './data'
import { LostReasonField, MasterField, useCustomers, useTeams } from './pickers'

export const STAGES: { value: OpportunityStage; label: string }[] = [
  { value: 'qualified', label: 'Qualified' }, { value: 'proposal', label: 'Proposal' },
  { value: 'commit', label: 'Commit' }, { value: 'won', label: 'Won' }, { value: 'lost', label: 'Lost' },
]
export const STAGE_CHANCE: Record<OpportunityStage, number> = { qualified: 10, proposal: 40, commit: 80, won: 100, lost: 0 }
export const MAX_FILE = 15 * 1024 * 1024

export interface Deal {
  title: string; lostReason: string; stage: OpportunityStage; probability: string; closing: string
  customerId: string; priority: number; tags: string[]; tagDraft: string; requirementId: string; oemId: string
  rawCost: string; teamId: string; mailSent: boolean; approve: boolean; notes: string
  files: Record<OpportunityFile, File | null>; removed: Record<OpportunityFile, boolean>
}
export const blankDeal = (): Deal => ({
  title: '', lostReason: '', stage: 'qualified', probability: '10', closing: '', customerId: '', priority: 0,
  tags: [], tagDraft: '', requirementId: '', oemId: '', rawCost: '', teamId: '', mailSent: false, approve: false,
  notes: '', files: { costsheet: null, quotation: null }, removed: { costsheet: false, quotation: false },
})
export const dealFromOpportunity = (o: Opportunity): Deal => ({
  ...blankDeal(), title: o.title, stage: o.stage, lostReason: o.lost_reason ?? '', probability: String(o.probability),
  closing: o.expected_closing ? o.expected_closing.slice(0, 10) : '', customerId: o.customer_id ?? '', priority: o.priority,
  tags: o.tags, requirementId: o.requirement_type_id ?? '', oemId: o.oem_id ?? '', rawCost: o.raw_cost ?? '',
  teamId: o.team_id ?? '', mailSent: o.is_mail_send, approve: o.costsheet_status !== 'none', notes: o.notes ?? '',
})
const moneyOk = (v: string) => /^\d{1,12}(\.\d{1,2})?$/.test(v.trim())
export function dealStarted(d: Deal): boolean {
  return Boolean(d.closing || d.customerId || d.tags.length || d.tagDraft.trim() || d.requirementId || d.oemId
    || d.rawCost.trim() || d.teamId || d.mailSent || d.approve || d.notes.trim() || d.files.costsheet || d.files.quotation)
}
const probabilityBad = (d: Deal) => d.probability.trim() === '' || Number(d.probability) > 100 || Number(d.probability) < 0
const costBad = (d: Deal) => d.rawCost.trim() !== '' && !moneyOk(d.rawCost)
/** Why a deal cannot be saved yet, or null. */
export function dealProblem(d: Deal, revenue: string, saved = false): string | null {
  if (!saved && !dealStarted(d)) return null
  if (!revenue.trim()) return 'Enter the expected revenue for the deal.'
  if (!saved && !d.closing) return 'Choose the expected closing date.'
  if (probabilityBad(d)) return 'Probability must be between 0 and 100.'
  if (costBad(d)) return 'Raw cost: enter an amount like 200000 or 200000.50.'
  if (d.stage === 'lost' && !d.lostReason.trim()) return 'Choose the reason the deal was lost.'
  for (const w of ['costsheet', 'quotation'] as OpportunityFile[]) if ((d.files[w]?.size ?? 0) > MAX_FILE) return `The ${w} file is larger than 15 MB.`
  return null
}
export function dealBody(d: Deal, revenue: string, fallbackTitle: string): OpportunityInput {
  return {
    title: d.title.trim() || fallbackTitle, stage: d.stage, lost_reason: d.stage === 'lost' ? d.lostReason.trim() || null : null,
    customer_id: d.customerId || null, expected_revenue: revenue.trim(), probability: Number(d.probability),
    expected_closing: d.closing || null, priority: d.priority,
    tags: d.tagDraft.trim() ? [...d.tags, d.tagDraft.trim()] : d.tags,
    requirement_type_id: d.requirementId || null, oem_id: d.oemId || null, raw_cost: d.rawCost.trim() || null,
    team_id: d.teamId || null, is_mail_send: d.mailSent, send_costsheet_for_approval: d.approve, notes: d.notes.trim() || null,
  }
}
export async function saveDeal(leadId: string, leadName: string, revenue: string, d: Deal, existingId: string | null, title?: string) {
  const body = dealBody(d, revenue, title || `${leadName} opportunity`)
  if (existingId) { await leadCalls.updateOpportunity(existingId, body); return existingId }
  return (await leadCalls.createOpportunity(leadId, body)).id
}
export async function uploadDealFiles(id: string, d: Deal, saved?: Opportunity | null) {
  for (const which of ['costsheet', 'quotation'] as OpportunityFile[]) {
    const file = d.files[which]
    if (!file && !(d.removed[which] && saved?.[which])) continue
    try {
      if (file) await leadCalls.uploadOppFile(id, which, file); else await leadCalls.removeOppFile(id, which)
    } catch (e) { throw new Error(`Saved, but the ${which} could not be uploaded. ${crmError(e)}`.trim()) }
  }
}

export function TagsField({ tags, draft, onChange }: { tags: string[]; draft: string; onChange: (tags: string[], draft: string) => void }) {
  const add = () => {
    const t = draft.trim()
    onChange(t && !tags.some((x) => x.toLowerCase() === t.toLowerCase()) ? [...tags, t] : tags, '')
  }
  return (
    <div className="ld-tags">
      <span className="fl">Tags</span>
      <div className="ld-chiprow">
        {tags.map((t) => <span key={t} className="ld-tag">{t}<button type="button" aria-label={`Remove ${t}`} onClick={() => onChange(tags.filter((x) => x !== t), draft)}>×</button></span>)}
      </div>
      <input value={draft} maxLength={40} placeholder="e.g. Hardware, Urgent — Enter or comma to add"
        onChange={(e) => { const v = e.target.value; if (v.endsWith(',')) onChange(tags, v.slice(0, -1)); else onChange(tags, v) }}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add() } }} onBlur={add} />
    </div>
  )
}

function FileField({ which, deal, saved, set }: { which: OpportunityFile; deal: Deal; saved?: Opportunity | null; set: (p: Partial<Deal>) => void }) {
  const label = which === 'costsheet' ? 'Costsheet' : 'Quotation'
  const file = deal.files[which]
  const stored = !file && !deal.removed[which] ? saved?.[which] : null
  const big = (file?.size ?? 0) > MAX_FILE
  const status = saved && deal.approve ? saved.costsheet_status : 'none'
  return (
    <div className={`ff ${big ? 'bad' : ''}`}>
      <span className="fl">{label}</span>
      <input type="file" onChange={(e) => {
        const next = e.target.files?.[0] ?? null
        set({ files: { ...deal.files, [which]: next }, removed: next ? { ...deal.removed, [which]: false } : deal.removed })
      }} />
      {(file || stored) && (
        <div className="ld-filerow">
          <span>{file?.name ?? stored?.name}</span>
          <button type="button" className="link" onClick={() => set({ files: { ...deal.files, [which]: null }, removed: { ...deal.removed, [which]: Boolean(saved?.[which]) } })}>Remove</button>
        </div>
      )}
      {big ? <small className="fe">That file is larger than 15 MB.</small> : !file && !stored && <small>Up to 15 MB.</small>}
      {which === 'costsheet' && (
        <>
          <CheckField value={deal.approve} onChange={(v) => set({ approve: v })} label="Send costsheet for approval" />
          {status !== 'none' && <small>Approval: {status}</small>}
        </>
      )}
    </div>
  )
}

/** The Deal details half. */
export function DealDetailsFields({ deal, set, saved }: { deal: Deal; set: (p: Partial<Deal>) => void; saved?: Opportunity | null }) {
  const customers = useCustomers()
  return (
    <FormGroup title="Deal details">
      <TextField label="Probability (%)" required inputMode="numeric" value={deal.probability} placeholder="e.g. 30"
        error={probabilityBad(deal) ? 'Between 0 and 100.' : null}
        onChange={(v) => set({ probability: v.replace(/\D/g, '').slice(0, 3) })} />
      <DateField label="Expected closing" value={deal.closing} onChange={(v) => set({ closing: v })}
        hint={saved ? undefined : 'Needed once deal details are filled in.'} />
      <SelectField label="Existing customer" value={deal.customerId} onChange={(v) => set({ customerId: v })}
        hint="Only if this deal is for a customer you already have." placeholder="Select customer"
        options={customers.data.map((c) => ({ value: c.id, label: `${c.name}${c.company ? ` · ${c.company}` : ''}` }))} />
      <TextField label="Currency" value="INR (₹)" onChange={() => {}} hint="All amounts are in rupees." />
      <TagsField tags={deal.tags} draft={deal.tagDraft} onChange={(tags, tagDraft) => set({ tags, tagDraft })} />
    </FormGroup>
  )
}

/** The Opportunity half. `revenue` is the lead's Expected revenue (shown by the caller). */
export function OpportunityFields({ deal, set, saved, revenue }: { deal: Deal; set: (p: Partial<Deal>) => void; saved?: Opportunity | null; revenue: string }) {
  const teams = useTeams()
  const rev = Number(revenue)
  const cost = deal.rawCost.trim() && moneyOk(deal.rawCost) ? Number(deal.rawCost) : null
  const margin = cost === null || !revenue.trim() || Number.isNaN(rev) ? null : rev - cost
  const pct = margin !== null && rev > 0 ? (margin / rev) * 100 : null
  return (
    <FormGroup title="Opportunity">
      <TextField label="Opportunity name" value={deal.title} maxLength={200} placeholder="e.g. 20 desktops for the accounts team" onChange={(v) => set({ title: v })} />
      <SelectField label="Stage" value={deal.stage} placeholder="Stage" options={STAGES}
        onChange={(v) => { const stage = (v || 'qualified') as OpportunityStage; set({ stage, probability: String(STAGE_CHANCE[stage]) }) }} />
      {deal.stage === 'lost' && <LostReasonField label="Reason lost" required value={deal.lostReason} onChange={(v) => set({ lostReason: v })} />}
      <MasterField label="Requirement type" kind="requirement-types" value={deal.requirementId} onChange={(v) => set({ requirementId: v })} />
      <MasterField label="OEM" kind="item-companies" value={deal.oemId} onChange={(v) => set({ oemId: v })} />
      <TextField label="Raw cost (₹)" inputMode="decimal" value={deal.rawCost} placeholder="e.g. 200000"
        error={costBad(deal) ? 'Enter an amount like 200000 or 200000.50.' : null}
        onChange={(v) => set({ rawCost: v.replace(/,/g, '') })} />
      <SelectField label="Sales team" value={deal.teamId} onChange={(v) => set({ teamId: v })} placeholder="Select sales team"
        options={teams.data.filter((t) => t.is_active || t.id === deal.teamId).map((t) => ({ value: t.id, label: t.name }))} />
      <TextField label="Margin" value={margin === null ? '' : inr(margin, 2)} onChange={() => {}} hint="Expected revenue less raw cost." placeholder="Worked out from the cost" />
      <TextField label="Margin %" value={pct === null ? '' : `${pct.toFixed(2)}%`} onChange={() => {}} placeholder="Worked out from the cost" />
      <FileField which="costsheet" deal={deal} saved={saved} set={set} />
      <FileField which="quotation" deal={deal} saved={saved} set={set} />
      <CheckField value={deal.mailSent} onChange={(v) => set({ mailSent: v })} label="Mail sent to the customer" />
      <TextArea label="Internal notes" rows={3} value={deal.notes} placeholder="Anything the team should know about this deal" onChange={(v) => set({ notes: v })} />
    </FormGroup>
  )
}

export function useDeal(initial?: Opportunity | null) {
  const [deal, setDeal] = useState<Deal>(() => (initial ? dealFromOpportunity(initial) : blankDeal()))
  return { deal, set: (p: Partial<Deal>) => setDeal((d) => ({ ...d, ...p })) }
}

/* Create / edit one opportunity of a lead (ports OpportunityForm.tsx). */
import { useState } from 'react'
import { FormGroup, FormScreen, need, TextField } from '../../kit'
import { crmError, leadCalls, type Lead, type Opportunity } from './data'
import { dealProblem, DealDetailsFields, OpportunityFields, saveDeal, uploadDealFiles, useDeal } from './Deal'

export default function OpportunityForm({ lead, opportunity, onDone }: { lead: Lead; opportunity?: Opportunity | null; onDone: () => void }) {
  const { deal, set } = useDeal(opportunity)
  const [revenue, setRevenue] = useState(opportunity?.expected_revenue ?? lead.value ?? '')
  const [savedId, setSavedId] = useState<string | null>(opportunity?.id ?? null)
  const [title] = useState(opportunity ? undefined : `${lead.name} opportunity`)

  async function submit() {
    need(deal.title.trim() || title, 'Give the opportunity a name.')
    need(revenue.toString().trim(), 'Enter the expected revenue.')
    need(deal.closing, 'Choose the expected closing date.')
    const problem = dealProblem(deal, String(revenue), true)
    need(!problem, problem ?? '')
    try {
      const id = await saveDeal(lead.id, lead.name, String(revenue), deal, savedId, opportunity?.title ?? title)
      setSavedId(id)
      await uploadDealFiles(id, deal, opportunity)
    } catch (e) { throw new Error(crmError(e)) }
    onDone()
  }

  return (
    <FormScreen title={opportunity ? 'Edit opportunity' : 'New opportunity'} sub={`${lead.name} · ${lead.mobile}`} onSubmit={submit}>
      <FormGroup>
        <TextField label="Expected revenue (₹)" required inputMode="decimal" value={String(revenue)} placeholder="e.g. 250000"
          onChange={(v) => setRevenue(v.replace(/,/g, ''))} />
      </FormGroup>
      <DealDetailsFields deal={deal} set={set} saved={opportunity} />
      <OpportunityFields deal={deal} set={set} saved={opportunity} revenue={String(revenue)} />
    </FormScreen>
  )
}

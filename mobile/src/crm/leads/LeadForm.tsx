/* Add / edit a lead (ports LeadForm in MyLeads.tsx). Adding also takes the optional deal + opportunity
   details and saves the opportunity with the lead. Editing a lead edits the lead; its deal is edited from
   the Opportunities tab. */
import { useEffect, useRef, useState } from 'react'
import { api } from '../../api'
import { CheckField, FormGroup, FormScreen, SelectField, TextArea, TextField, need } from '../../kit'
import { crmError, leadCalls, nationalDigits, onlyDigits, type Country, type Lead } from './data'
import { blankDeal, DealDetailsFields, dealProblem, dealStarted, OpportunityFields, saveDeal, uploadDealFiles, type Deal } from './Deal'
import { ItemField, isAdmin, MasterField, OwnerField, useAssignees, useMaster, useMe } from './pickers'

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export default function LeadForm({ lead, onDone }: { lead?: Lead; onDone: (saved?: Lead) => void }) {
  const editing = Boolean(lead)
  const me = useMe().data
  const ownOnly = !editing && !isAdmin(me)
  const countries = useMaster<Country>('countries')
  const country = countries.data[0]
  const dial = country?.dial_code || '+91'
  const length = country?.mobile_length ?? 10

  const [name, setName] = useState(lead?.name ?? '')
  const [company, setCompany] = useState(lead?.company ?? '')
  const [mobile, setMobile] = useState(nationalDigits(lead?.mobile, '+91', 10))
  const [email, setEmail] = useState(lead?.email ?? '')
  const [same, setSame] = useState(lead ? (lead.whatsapp ?? lead.mobile) === lead.mobile : true)
  const [whatsapp, setWhatsapp] = useState(nationalDigits(lead?.whatsapp, '+91', 10))
  const [sourceId, setSourceId] = useState(lead?.source_id ?? '')
  const [ownerId, setOwnerId] = useState(lead?.owner_id ?? '')
  const [industryId, setIndustryId] = useState(lead?.industry_id ?? '')
  const [productId, setProductId] = useState(lead?.product_id ?? '')
  const [statusId, setStatusId] = useState(lead?.status_id ?? '')
  const [stateId, setStateId] = useState(lead?.state_id ?? '')
  const [cityId, setCityId] = useState(lead?.city_id ?? '')
  const [pincode, setPincode] = useState(lead?.pincode ?? '')
  const [address, setAddress] = useState(lead?.address ?? '')
  const [value, setValue] = useState(lead?.value ?? '')
  const [deal, setDealState] = useState<Deal>(blankDeal())
  const setDeal = (p: Partial<Deal>) => setDealState((d) => ({ ...d, ...p }))
  const [touched, setTouched] = useState<Record<string, boolean>>({})
  const touch = (k: string) => () => setTouched((t) => ({ ...t, [k]: true }))
  const savedLead = useRef<Lead | null>(null)
  const savedDeal = useRef<string | null>(null)

  // Re-split stored numbers once the country (dial code / length) is known.
  const resplit = useRef(false)
  useEffect(() => {
    if (!country || resplit.current) return
    resplit.current = true
    if (dial === '+91' && length === 10) return
    setMobile(nationalDigits(lead?.mobile, dial, length)); setWhatsapp(nationalDigits(lead?.whatsapp, dial, length))
  }, [country, dial, length, lead])

  // New lead: owner is the signed-in person for non-admins, else the CRM default owner.
  const ownerTouched = useRef(false)
  useEffect(() => { if (ownOnly && me && ownerId !== me.id) setOwnerId(me.id) }, [ownOnly, me, ownerId])
  useEffect(() => {
    if (editing || ownOnly) return
    api.get<{ owner_id: string | null }>('/crm/lead-defaults')
      .then((d) => { if (d.owner_id && !ownerTouched.current) setOwnerId((c) => c || d.owner_id!) }).catch(() => {})
  }, [editing, ownOnly])
  const assignees = useAssignees().data

  // Duplicate-mobile check, asked of the server once the number is complete.
  const full = mobile.length === length ? `${dial}${mobile}` : ''
  const [dupe, setDupe] = useState<{ number: string; text: string | null } | null>(null)
  useEffect(() => {
    if (!full) return
    let live = true
    const t = window.setTimeout(() => {
      leadCalls.checkMobile(full, lead?.id).then((f) => {
        if (!live) return
        setDupe({ number: full, text: f.exists ? `Already a lead: ${f.code}${f.name ? ` (${f.name})` : ''}${f.owner_name ? `, owned by ${f.owner_name}` : ''}. Use a different number.` : null })
      }).catch(() => live && setDupe({ number: full, text: null }))
    }, 350)
    return () => { live = false; window.clearTimeout(t) }
  }, [full, lead?.id])
  const dupText = full && dupe?.number === full ? dupe.text : null

  const mobileBad = mobile !== '' && mobile.length !== length
  const waBad = !same && whatsapp !== '' && whatsapp.length !== length
  const emailBad = email.trim() !== '' && !EMAIL.test(email.trim())
  const pinBad = pincode.trim() !== '' && !/^\d{6}$/.test(pincode.trim())
  const valueText = value.trim()
  const valueBad = valueText !== '' && !/^\d{1,9}(\.\d{1,2})?$/.test(valueText)
  const revenue = valueBad ? 0 : Number(valueText || 0)

  async function submit() {
    setTouched({ mobile: true, email: true, whatsapp: true, pincode: true, value: true })
    need(name, 'Add the full name.')
    need(mobile, 'Add the mobile number.')
    need(!mobileBad, `Enter a ${length}-digit mobile number.`)
    need(!dupText, dupText ?? '')
    need(!waBad, `Enter a ${length}-digit WhatsApp number.`)
    need(!emailBad, 'That does not look like an email address.')
    need(!pinBad, 'A pincode is 6 digits.')
    need(!valueBad, 'Enter the expected revenue like 150000 or 150000.50.')
    if (editing) {
      // Desktop: editing a lead needs every field filled in.
      const empty: [string, unknown][] = [['Company', company.trim()], ['Email', email.trim()], ['WhatsApp', same || whatsapp], ['Lead source', sourceId],
        ['Lead owner', ownerId], ['Industry', industryId], ['Item', productId], ['State', stateId], ['City', cityId], ['Pincode', pincode.trim()],
        ['Address', address.trim()], ['Stage', statusId], ['Expected revenue', valueText]]
      const miss = empty.find(([, v]) => !v)
      need(!miss, `${miss?.[0]} is required when editing a lead.`)
    }
    const problem = !editing && dealStarted(deal) ? dealProblem(deal, valueText) : null
    need(!problem, problem ?? '')
    const body = {
      name: name.trim(), company: company.trim() || null, mobile: `${dial}${mobile}`,
      whatsapp: same ? `${dial}${mobile}` : whatsapp ? `${dial}${whatsapp}` : null,
      email: email.trim() || null, source_id: sourceId || null, industry_id: industryId || null, product_id: productId || null,
      owner_id: ownerId || null, status_id: statusId || null, state_id: stateId || null, city_id: cityId || null,
      pincode: pincode.trim() || null, address: address.trim() || null, value: valueText || null,
    }
    try {
      if (lead) {
        const row = await leadCalls.patchLead(lead.id, body)
        onDone(row)
      } else {
        const { status_id: _s, ...again } = body
        const row = savedLead.current ? await leadCalls.patchLead(savedLead.current.id, again) : await leadCalls.createLead(body)
        savedLead.current = row
        if (dealStarted(deal)) {
          savedDeal.current = await saveDeal(row.id, row.name, valueText, deal, savedDeal.current)
          await uploadDealFiles(savedDeal.current, deal)
        }
        onDone(row)
      }
    } catch (e) {
      throw new Error(savedLead.current ? `The lead is saved, but its deal details could not be saved. ${crmError(e)}` : crmError(e))
    }
  }

  const req = editing
  const owners = ownOnly && me ? [{ value: me.id, label: me.full_name }] : assignees.map((p) => ({ value: p.id, label: p.full_name }))
  return (
    <FormScreen title={lead ? `Edit ${lead.name}` : 'Add lead'} sub={lead ? `#${lead.code}` : 'Only the name and mobile number are required'}
      submitLabel={lead ? 'Save changes' : 'Save lead'} onSubmit={submit} onDone={() => {}}>
      <FormGroup title="Customer information">
        <TextField label="Full name" required value={name} onChange={setName} placeholder="e.g. Rahul Sharma" />
        <TextField label="Company" required={req} value={company} onChange={setCompany} placeholder="Company / firm name" />
        <TextField label={`Mobile number (${dial})`} required inputMode="numeric" value={mobile} maxLength={length}
          placeholder={'9876543210'.slice(0, length)} onChange={(v) => setMobile(onlyDigits(v, length))}
          error={(touched.mobile && mobileBad ? `Enter a ${length}-digit mobile number.` : dupText) || null} />
        <TextField label="Email" required={req} type="email" inputMode="email" value={email} onChange={setEmail} placeholder="name@company.com"
          error={touched.email && emailBad ? 'That does not look like an email address.' : null} />
        <CheckField value={same} onChange={setSame} label="WhatsApp is the same as mobile" />
        {!same && <TextField label={`WhatsApp (${dial})`} required={req} inputMode="numeric" value={whatsapp} maxLength={length}
          onChange={(v) => setWhatsapp(onlyDigits(v, length))} placeholder="WhatsApp number"
          error={touched.whatsapp && waBad ? `Enter a ${length}-digit WhatsApp number.` : null} />}
      </FormGroup>
      <FormGroup title="Lead information">
        <MasterField label="Lead source" required={req} kind="sources" value={sourceId} onChange={setSourceId} placeholder="Select source" />
        <SelectField label="Lead owner" required={req} value={ownerId} options={owners} placeholder={ownOnly ? 'You' : 'Unassigned'}
          onChange={(v) => { if (!ownOnly) { ownerTouched.current = true; setOwnerId(v) } }} />
        <MasterField label="Industry type" required={req} kind="industries" value={industryId} onChange={setIndustryId} placeholder="Select industry" />
        <ItemField label="Item" required={req} value={productId} onChange={setProductId} placeholder="Select item" />
        {editing && <MasterField label="Stage" required kind="statuses" value={statusId} onChange={setStatusId} placeholder="Select stage" />}
      </FormGroup>
      <FormGroup title="Address">
        <MasterField label="State" required={req} kind="states" parentId={country?.id ?? ''} value={stateId} placeholder="Select state"
          onChange={(v) => { setStateId(v); setCityId('') }} />
        <MasterField label="City" required={req} kind="cities" parentId={stateId} value={cityId} onChange={setCityId}
          placeholder="Select city" hint={stateId ? undefined : 'Pick a state first.'} />
        <TextField label="Pincode" required={req} inputMode="numeric" maxLength={6} value={pincode} onChange={setPincode} placeholder="6-digit pincode"
          error={touched.pincode && pinBad ? 'A pincode is 6 digits.' : null} />
        <TextArea label="Address" required={req} rows={2} value={address} onChange={setAddress} placeholder="Building, street, area, landmark" />
        {editing && <TextField label="Expected revenue (₹)" required inputMode="decimal" value={value} placeholder="e.g. 150000"
          onChange={(v) => setValue(v.replace(/,/g, ''))} error={touched.value && valueBad ? 'Enter an amount like 150000 or 150000.50.' : null}
          hint={revenue > 0 ? `₹${revenue.toLocaleString('en-IN')}` : undefined} />}
      </FormGroup>
      {!editing && (
        <>
          <DealDetailsFields deal={deal} set={setDeal} />
          <FormGroup title="Expected revenue">
            <TextField label="Expected revenue (₹)" inputMode="decimal" value={value} placeholder="e.g. 150000"
              onChange={(v) => setValue(v.replace(/,/g, ''))} error={touched.value && valueBad ? 'Enter an amount like 150000 or 150000.50.' : null}
              hint={revenue > 0 ? `₹${revenue.toLocaleString('en-IN')}` : 'Optional — leave it blank rather than guessing.'} />
          </FormGroup>
          <OpportunityFields deal={deal} set={setDeal} revenue={valueText} />
        </>
      )}
    </FormScreen>
  )
}

import { useEffect, useState } from 'react'
import { api } from '../../api'
import { CheckField, FormGroup, FormScreen, SelectField, TextArea, TextField, need } from '../../kit'
import { CUSTOMER_TYPES, STATUS_OPTS, masterOpts, phoneBad, useAssignees, useMaster, type Customer } from './shared'

const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/

export default function CustomerForm({ customer, onDone }: { customer?: Customer; onDone: () => void }) {
  const c = customer
  const [code, setCode] = useState(c?.code ?? '')
  const [name, setName] = useState(c?.name ?? '')
  const [company, setCompany] = useState(c?.company ?? '')
  const [mobile, setMobile] = useState(c?.mobile ?? '')
  const [same, setSame] = useState(c ? (c.whatsapp ?? c.mobile) === c.mobile : true)
  const [whatsapp, setWhatsapp] = useState(c?.whatsapp ?? '')
  const [email, setEmail] = useState(c?.email ?? '')
  const [type, setType] = useState(c?.customer_type ?? '')
  const [industryId, setIndustryId] = useState(c?.industry_id ?? '')
  const [sourceId, setSourceId] = useState(c?.source_id ?? '')
  const [gstin, setGstin] = useState(c?.gstin ?? '')
  const [countryId, setCountryId] = useState(c?.country_id ?? '')
  const [stateId, setStateId] = useState(c?.state_id ?? '')
  const [cityId, setCityId] = useState(c?.city_id ?? '')
  const [pincode, setPincode] = useState(c?.pincode ?? '')
  const [address, setAddress] = useState(c?.address ?? '')
  const [managerId, setManagerId] = useState(c?.manager_id ?? '')
  const [status, setStatus] = useState<string>(c?.status ?? 'active')
  const [notes, setNotes] = useState(c?.notes ?? '')

  const countries = useMaster('countries')
  const industries = useMaster('industries')
  const sources = useMaster('sources')
  const states = useMaster('states', countryId || undefined, Boolean(countryId))
  const cities = useMaster('cities', stateId || undefined, Boolean(stateId))
  const team = useAssignees()
  useEffect(() => { if (!countryId && countries.data?.length) setCountryId(countries.data[0].id) }, [countries.data, countryId])

  const mobileBad = phoneBad(mobile)
  const waBad = !same && phoneBad(whatsapp)
  const emailBad = email.trim() !== '' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
  const gstBad = gstin.trim() !== '' && !GSTIN.test(gstin.trim())
  const pinBad = pincode.trim() !== '' && !/^\d{6}$/.test(pincode.trim())

  async function submit() {
    need(name, 'Add the customer name')
    need(mobile, 'Add the mobile number')
    need(!mobileBad, 'Enter a valid 10-digit mobile number')
    need(!waBad, 'Enter a valid 10-digit WhatsApp number')
    need(!emailBad, 'That does not look like an email address')
    need(!gstBad, 'A GSTIN is 15 characters, like 27AAAAA0000A1Z5')
    need(!pinBad, 'A pincode is 6 digits')
    const body = {
      code: code || null, name: name.trim(), company: company || null, mobile,
      whatsapp: same ? mobile : whatsapp || null, email: email || null, customer_type: type || null,
      industry_id: industryId || null, source_id: sourceId || null, gstin: gstin || null,
      country_id: countryId || null, state_id: stateId || null, city_id: cityId || null,
      pincode: pincode || null, address: address || null, manager_id: managerId || null, status, notes: notes.trim() || null,
    }
    if (c) await api.patch(`/crm/customers/${c.id}`, body)
    else await api.post('/crm/customers', body)
  }

  const typeOpts = [...CUSTOMER_TYPES, ...(type && !CUSTOMER_TYPES.includes(type) ? [type] : [])].map((t) => ({ value: t, label: t }))
  return (
    <FormScreen title={c ? `Edit ${c.name}` : 'Add customer'} sub={c ? `${c.code} · ${c.mobile}` : 'Products and services are added next'} onSubmit={submit} onDone={onDone}
      submitLabel={c ? 'Save changes' : 'Save customer'}>
      <FormGroup title="Customer">
        <TextField label="Customer name" required value={name} onChange={setName} placeholder="e.g. Rahul Sharma" />
        <TextField label="Company name" value={company} onChange={setCompany} placeholder="Company / firm name" />
        <TextField label="Customer ID" value={code} onChange={setCode} placeholder="Auto-generated"
          hint={c ? 'Fixed once the customer is created.' : 'Your own reference — generated when left blank.'} />
        <SelectField label="Customer type" value={type} onChange={setType} options={typeOpts} placeholder="Select type" />
        <SelectField label="Status" value={status} onChange={setStatus} options={STATUS_OPTS} />
      </FormGroup>
      <FormGroup title="Contact">
        <TextField label="Mobile number" required value={mobile} onChange={setMobile} inputMode="tel" placeholder="98765 43210"
          error={mobile && mobileBad ? 'Enter a valid 10-digit mobile number.' : null} />
        <TextField label="Email" value={email} onChange={setEmail} type="email" inputMode="email" placeholder="name@company.com"
          error={emailBad ? 'That does not look like an email address.' : null} />
        <CheckField label="WhatsApp is the same as mobile" value={same} onChange={setSame} />
        {!same && <TextField label="WhatsApp number" value={whatsapp} onChange={setWhatsapp} inputMode="tel" placeholder="WhatsApp number"
          error={whatsapp && waBad ? 'Enter a valid 10-digit mobile number.' : null} />}
      </FormGroup>
      <FormGroup title="Business & tax">
        <SelectField label="Industry" value={industryId} onChange={setIndustryId} options={masterOpts(industries.data, industryId)} placeholder="Select industry" />
        <SelectField label="Lead source" value={sourceId} onChange={setSourceId} options={masterOpts(sources.data, sourceId)} placeholder="Select source" />
        <SelectField label="Account manager" value={managerId} onChange={setManagerId}
          options={(team.data ?? []).map((p) => ({ value: p.id, label: p.full_name }))} placeholder="You" hint="Left empty, the account is yours." />
        <TextField label="GSTIN" value={gstin} onChange={(v) => setGstin(v.toUpperCase())} maxLength={15} placeholder="27AAAAA0000A1Z5"
          hint="Decides the tax treatment on their quotations." error={gstin && gstBad ? 'A GSTIN is 15 characters, like 27AAAAA0000A1Z5.' : null} />
      </FormGroup>
      <FormGroup title="Address">
        <SelectField label="Country" value={countryId} onChange={(v) => { setCountryId(v); setStateId(''); setCityId('') }}
          options={masterOpts(countries.data, countryId)} placeholder="Select country" />
        <SelectField label="State" value={stateId} onChange={(v) => { setStateId(v); setCityId('') }}
          options={masterOpts(states.data, stateId)} placeholder={countryId ? 'Select state' : 'Pick a country first'} />
        <SelectField label="City" value={cityId} onChange={setCityId} options={masterOpts(cities.data, cityId)}
          placeholder={stateId ? 'Select city' : 'Pick a state first'} />
        <TextField label="Pincode" value={pincode} onChange={setPincode} inputMode="numeric" maxLength={6} placeholder="6-digit pincode"
          error={pinBad ? 'A pincode is 6 digits.' : null} />
        <TextArea label="Address" value={address} onChange={setAddress} rows={2} placeholder="Building, street, area, landmark" />
      </FormGroup>
      <FormGroup title="Notes">
        <TextArea label="Notes" value={notes} onChange={setNotes} rows={3} placeholder="Preferences, history, special terms…" />
      </FormGroup>
    </FormScreen>
  )
}

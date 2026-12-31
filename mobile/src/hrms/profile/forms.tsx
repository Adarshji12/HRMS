import { useState } from 'react'
import { api } from '../../api'
import { CheckField, DateField, FormGroup, FormScreen, SelectField, TextArea, TextField, need } from '../../kit'
import { useLoad } from '../../ui'
import {
  ADDRESS_PARTS, ATTENDANCE, BLOOD_GROUPS, CONFIRMATION, EMPLOYMENT, GENDERS, MARITAL, RELATIONSHIPS,
  changed, digits, emailErr, firstError, isIndia, opts, phoneErr, pinErr, statErrors,
  type AddressPart, type Profile, type StatDraft,
} from './shared'

/* ------------------------------------------------------------- personal -- */
type Side = 'current' | 'permanent'
type AddrKey = `${Side}_${AddressPart}`

interface Master { id: string; name: string; is_active: boolean }
interface CountryRow extends Master { iso2: string | null }
interface StateRow extends Master { country_id: string }
interface DistrictRow extends Master { state_id: string }
interface CityRow extends Master { state_id: string; district_id: string | null }

function useGeography() {
  const geo = useLoad(async () => {
    const [countries, states, districts, cities] = await Promise.all([
      api.get<CountryRow[]>('/crm/masters/countries'),
      api.get<StateRow[]>('/crm/masters/states'),
      api.get<DistrictRow[]>('/crm/masters/districts'),
      api.get<CityRow[]>('/crm/masters/cities'),
    ])
    return {
      countries: countries.filter((c) => c.is_active && c.iso2),
      states: states.filter((s) => s.is_active),
      districts: districts.filter((d) => d.is_active),
      cities: cities.filter((c) => c.is_active),
    }
  }, [])
  return geo.data ?? { countries: [], states: [], districts: [], cities: [] }
}
type Geography = ReturnType<typeof useGeography>

/** Master names as options, keeping a value typed before the master existed. */
function names(rows: { name: string }[], current: string) {
  const out = rows.map((r) => ({ value: r.name, label: r.name }))
  if (current && !out.some((o) => o.value === current)) out.unshift({ value: current, label: current })
  return out
}

function AddressFields({ side, label, geo, draft, set }: {
  side: Side; label: string; geo: Geography
  draft: Record<AddrKey, string>; set: (key: AddrKey, value: string) => void
}) {
  const key = (part: AddressPart) => `${side}_${part}` as AddrKey
  const country = geo.countries.find((c) => c.iso2 === draft[key('country')])
  const state = geo.states.find((s) => s.name === draft[key('state')] && (!country || s.country_id === country.id))
  const district = state ? geo.districts.find((d) => d.state_id === state.id && d.name === draft[key('district')]) : undefined
  const states = country ? geo.states.filter((s) => s.country_id === country.id) : geo.states
  const districts = state ? geo.districts.filter((d) => d.state_id === state.id) : []
  const cities = state ? geo.cities.filter((c) => c.state_id === state.id && (!district || c.district_id === district.id)) : []

  /* Picking a place clears everything below it. */
  function pick(part: 'country' | 'state' | 'district', value: string) {
    set(key(part), value)
    const order: AddressPart[] = ['country', 'state', 'district', 'city']
    for (const lower of order.slice(order.indexOf(part) + 1)) set(key(lower), '')
  }
  const countryOpts = geo.countries.map((c) => ({ value: c.iso2 ?? '', label: c.name }))
  if (draft[key('country')] && !countryOpts.some((o) => o.value === draft[key('country')])) countryOpts.unshift({ value: draft[key('country')], label: draft[key('country')] })
  const india = isIndia(draft[key('country')])
  const pin = draft[key('postal_code')]

  return (
    <>
      <TextArea label={label} rows={2} value={draft[key('address')]} onChange={(v) => set(key('address'), v)} placeholder="e.g. Flat 402, Green Park Apartments, MG Road" />
      <SelectField label="Country" placeholder="Select country" value={draft[key('country')]} onChange={(v) => pick('country', v)} options={countryOpts} />
      <SelectField label="State" placeholder="Select state" value={draft[key('state')]} onChange={(v) => pick('state', v)} options={names(states, draft[key('state')])} />
      <SelectField label="District" placeholder="Select district" value={draft[key('district')]} onChange={(v) => pick('district', v)} options={names(districts, draft[key('district')])} />
      <SelectField label="City" placeholder="Select city" value={draft[key('city')]} onChange={(v) => set(key('city'), v)} options={names(cities, draft[key('city')])} />
      <TextField label="PIN code" placeholder="6-digit pincode" inputMode={india ? 'numeric' : 'text'} maxLength={india ? 6 : 20}
        value={pin} error={pinErr(pin, draft[key('country')]) || null}
        onChange={(v) => set(key('postal_code'), india ? digits(v, 6) : v)} />
    </>
  )
}

export function PersonalForm({ profile, onDone }: { profile: Profile; onDone: () => void }) {
  const p = profile
  const base = {
    date_of_birth: p.date_of_birth ?? '', gender: p.gender ?? '', marital_status: p.marital_status ?? '',
    blood_group: p.blood_group ?? '', nationality: p.nationality ?? '', father_name: p.father_name ?? '',
    disability_status: p.disability_status ?? '', disability_type: p.disability_type ?? '',
    personal_email: p.personal_email ?? '', alternate_phone: p.alternate_phone ?? '',
    current_address: p.current_address ?? '', current_country: p.current_country ?? '', current_state: p.current_state ?? '',
    current_district: p.current_district ?? '', current_city: p.current_city ?? '', current_postal_code: p.current_postal_code ?? '',
    permanent_address: p.permanent_address ?? '', permanent_country: p.permanent_country ?? '', permanent_state: p.permanent_state ?? '',
    permanent_district: p.permanent_district ?? '', permanent_city: p.permanent_city ?? '', permanent_postal_code: p.permanent_postal_code ?? '',
    emergency_name: p.emergency_name ?? '', emergency_relationship: p.emergency_relationship ?? '', emergency_phone: p.emergency_phone ?? '',
  }
  type Draft = typeof base
  const [d, setD] = useState<Draft>(base)
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((prev) => ({ ...prev, [k]: v }))
  const [same, setSame] = useState(() => ADDRESS_PARTS.every((part) => {
    const perm = base[`permanent_${part}`]
    return perm === '' || perm === base[`current_${part}`]
  }))
  const geo = useGeography()

  const errs = {
    personal_email: emailErr(d.personal_email),
    alternate_phone: phoneErr(d.alternate_phone),
    current_postal_code: pinErr(d.current_postal_code, d.current_country),
    permanent_postal_code: same ? '' : pinErr(d.permanent_postal_code, d.permanent_country),
    emergency_phone: phoneErr(d.emergency_phone),
  }

  async function submit() {
    firstError(errs)
    const body: Record<string, unknown> = changed(d, base)
    if (same) for (const part of ADDRESS_PARTS) {
      const v = d[`current_${part}`]
      body[`permanent_${part}`] = v === '' ? null : v
    }
    if ('disability_status' in body && body.disability_status !== 'yes') body.disability_type = null
    if (!Object.keys(body).length) return
    await api.patch(`/people/${p.user_id}`, body)
  }

  return (
    <FormScreen title="Personal details" onSubmit={submit} onDone={onDone}>
      <FormGroup title="Basic identity">
        <DateField label="Date of birth" value={d.date_of_birth} onChange={(v) => set('date_of_birth', v)} />
        <SelectField label="Gender" placeholder="Select gender" value={d.gender} onChange={(v) => set('gender', v)} options={opts(GENDERS, d.gender)} />
        <SelectField label="Marital status" placeholder="Select marital status" value={d.marital_status} onChange={(v) => set('marital_status', v)} options={opts(MARITAL, d.marital_status)} />
        <SelectField label="Blood group" placeholder="Select blood group" value={d.blood_group} onChange={(v) => set('blood_group', v)} options={opts(BLOOD_GROUPS, d.blood_group, (x) => x)} />
        <TextField label="Nationality" placeholder="e.g. Indian" maxLength={60} value={d.nationality} onChange={(v) => set('nationality', v)} />
        <TextField label="Father’s / spouse’s name" placeholder="e.g. Suresh Sharma" maxLength={160} value={d.father_name} onChange={(v) => set('father_name', v)} />
        <SelectField label="Disability" placeholder="Select" value={d.disability_status} onChange={(v) => set('disability_status', v)} options={[{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }]} />
        {d.disability_status === 'yes' && (
          <TextField label="Disability type" placeholder="e.g. Visual, hearing, locomotor" maxLength={120} value={d.disability_type} onChange={(v) => set('disability_type', v)} />
        )}
      </FormGroup>
      <FormGroup title="Contact channels">
        <TextField label="Personal email" type="email" inputMode="email" placeholder="name@gmail.com" value={d.personal_email} error={errs.personal_email || null} onChange={(v) => set('personal_email', v)} />
        <TextField label="Alternate phone" type="tel" inputMode="numeric" maxLength={10} placeholder="9876543210" value={d.alternate_phone} error={errs.alternate_phone || null} onChange={(v) => set('alternate_phone', digits(v, 10))} />
      </FormGroup>
      <FormGroup title="Residential address">
        <AddressFields side="current" label="Current address" geo={geo} draft={d} set={set} />
        <CheckField label="Permanent address is the same as current" value={same} onChange={setSame} />
        {!same && <AddressFields side="permanent" label="Permanent address" geo={geo} draft={d} set={set} />}
      </FormGroup>
      <FormGroup title="Emergency contact">
        <TextField label="Emergency contact" placeholder="e.g. Meena Sharma" maxLength={160} value={d.emergency_name} onChange={(v) => set('emergency_name', v)} />
        <SelectField label="Relationship" placeholder="Select relationship" value={d.emergency_relationship} onChange={(v) => set('emergency_relationship', v)} options={opts(RELATIONSHIPS, d.emergency_relationship, (x) => x)} />
        <TextField label="Emergency phone" type="tel" inputMode="numeric" maxLength={10} placeholder="9876543210" value={d.emergency_phone} error={errs.emergency_phone || null} onChange={(v) => set('emergency_phone', digits(v, 10))} />
      </FormGroup>
    </FormScreen>
  )
}

/* ------------------------------------------------------ statutory & bank -- */
export function StatutoryForm({ profile, onDone }: { profile: Profile; onDone: () => void }) {
  const p = profile
  const base: StatDraft = {
    // Secrets are never seeded: blank means "leave it as it is", typing replaces it.
    pan: '', aadhaar: '',
    uan: p.uan ?? '', pf_number: p.pf_number ?? '', esi_number: p.esi_number ?? '',
    lwf_applicable: p.lwf_applicable === true ? 'yes' : p.lwf_applicable === false ? 'no' : '',
    bank_name: p.bank_name ?? '', bank_branch: p.bank_branch ?? '', bank_ifsc: p.bank_ifsc ?? '',
    bank_account: '', bank_account_name: p.bank_account_name ?? '',
  }
  const [d, setD] = useState<StatDraft>(base)
  const set = (k: keyof StatDraft, v: string) => setD((prev) => ({ ...prev, [k]: v }))
  const errs = statErrors(d)
  const secretPh = (present: boolean, masked: string | null, fallback: string) => (present ? masked ?? '' : fallback)

  async function submit() {
    firstError(errs)
    const body: Record<string, unknown> = changed(d, base)
    if ('lwf_applicable' in body) body.lwf_applicable = d.lwf_applicable === 'yes' ? true : d.lwf_applicable === 'no' ? false : null
    // An untouched secret stays blank and is never sent.
    for (const k of ['pan', 'aadhaar', 'bank_account'] as const) if (!d[k]) delete body[k]
    if (!Object.keys(body).length) return
    await api.patch(`/people/${p.user_id}`, body)
  }

  return (
    <FormScreen title="Statutory & bank" onSubmit={submit} onDone={onDone}>
      <FormGroup title="Tax & social security">
        <TextField label="PAN" placeholder={secretPh(p.has_pan, p.pan_masked, 'ABCDE1234F')} maxLength={10} value={d.pan} error={errs.pan || null}
          onChange={(v) => set('pan', v.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10))} />
        <TextField label="Aadhaar" placeholder={secretPh(p.has_aadhaar, p.aadhaar_masked, '234567890123')} inputMode="numeric" maxLength={12} value={d.aadhaar} error={errs.aadhaar || null}
          onChange={(v) => set('aadhaar', digits(v, 12))} />
        <TextField label="UAN" placeholder="12-digit UAN e.g. 100123456789" inputMode="numeric" maxLength={12} value={d.uan} error={errs.uan || null}
          onChange={(v) => set('uan', digits(v, 12))} />
        <TextField label="PF number" placeholder="e.g. MH/BAN/1234567/000/0001234" maxLength={30} value={d.pf_number} error={errs.pf_number || null}
          onChange={(v) => set('pf_number', v.toUpperCase().replace(/[^A-Z0-9/-]/g, ''))} />
        <TextField label="ESI number" placeholder="17-digit ESI number" inputMode="numeric" maxLength={17} value={d.esi_number} error={errs.esi_number || null}
          onChange={(v) => set('esi_number', digits(v, 17))} />
        <SelectField label="LWF applicable" placeholder="Select" value={d.lwf_applicable} onChange={(v) => set('lwf_applicable', v)}
          options={[{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }]} />
      </FormGroup>
      <FormGroup title="Salary bank account">
        <TextField label="Bank" placeholder="e.g. HDFC Bank" maxLength={80} value={d.bank_name} error={errs.bank_name || null} onChange={(v) => set('bank_name', v)} />
        <TextField label="Branch" placeholder="e.g. Indiranagar, Bengaluru" maxLength={80} value={d.bank_branch} onChange={(v) => set('bank_branch', v)} />
        <TextField label="IFSC" placeholder="HDFC0001234" maxLength={11} value={d.bank_ifsc} error={errs.bank_ifsc || null}
          onChange={(v) => set('bank_ifsc', v.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 11))} />
        <TextField label="Account number" placeholder={secretPh(p.has_bank_account, p.bank_account_masked, 'e.g. 123456789012')} inputMode="numeric" maxLength={18} value={d.bank_account} error={errs.bank_account || null}
          onChange={(v) => set('bank_account', digits(v, 18))} />
        <TextField label="Account holder" placeholder="e.g. Rahul Sharma" maxLength={80} value={d.bank_account_name} error={errs.bank_account_name || null}
          onChange={(v) => set('bank_account_name', v.replace(/[^A-Za-z .'-]/g, ''))} />
      </FormGroup>
    </FormScreen>
  )
}

/* ------------------------------------------- employment (HR / admin only) -- */
export function EmploymentForm({ profile, onDone }: { profile: Profile; onDone: () => void }) {
  const p = profile
  const base = {
    employment_type: p.employment_type ?? '', work_location: p.work_location ?? '', work_place: p.work_place ?? '', project_id: p.project_id ?? '', po_number: p.po_number ?? '', so_number: p.so_number ?? '', attendance_type: p.attendance_type ?? '',
    grade: p.grade ?? '', probation_months: p.probation_months === null ? '' : String(p.probation_months),
    notice_period_days: p.notice_period_days === null ? '' : String(p.notice_period_days),
    probation_end_on: p.probation_end_on ?? '', bgv_status: p.bgv_status ?? '', bgv_agency: p.bgv_agency ?? '',
    bgv_completed_on: p.bgv_completed_on ?? '',
  }
  type Draft = typeof base
  const [d, setD] = useState<Draft>(base)
  const set = (k: keyof Draft, v: string) => setD((prev) => ({ ...prev, [k]: v }))
  const num = (v: string) => v.replace(/\D/g, '').slice(0, 3)
  const places = useLoad(() => api.get<Master[]>('/crm/masters/work-locations'), [])
  const projects = useLoad(() => api.get<Array<{ id: string; name: string; code: string | null }>>('/people/project-options'), [])
  const projectOptions = [
    { value: '', label: 'No project' },
    ...(d.project_id && !(projects.data ?? []).some((x) => x.id === d.project_id)
      ? [{ value: d.project_id, label: p.project_name ?? 'Current project' }] : []),
    ...(projects.data ?? []).map((x) => ({ value: x.id, label: x.code ? `${x.name} · ${x.code}` : x.name })),
  ]

  async function submit() {
    const pm = d.probation_months === '' ? null : Number(d.probation_months)
    const np = d.notice_period_days === '' ? null : Number(d.notice_period_days)
    if (pm !== null && pm > 36) throw new Error('Probation is at most 36 months.')
    if (np !== null && np > 365) throw new Error('Notice period is at most 365 days.')
    const body: Record<string, unknown> = changed(d, base)
    if ('probation_months' in body) body.probation_months = pm
    if ('notice_period_days' in body) body.notice_period_days = np
    if (body.project_id === '') body.project_id = null
    if (!Object.keys(body).length) return
    await api.patch(`/people/${p.user_id}/employment`, body)
  }

  return (
    <FormScreen title="Employment" onSubmit={submit} onDone={onDone}>
      <FormGroup>
        <SelectField label="Employment type" placeholder="Select employment type" value={d.employment_type} onChange={(v) => set('employment_type', v)} options={opts(EMPLOYMENT, d.employment_type)} />
        <TextField label="Attendance Branch" placeholder="e.g. Bengaluru HQ" maxLength={120} value={d.work_location} onChange={(v) => set('work_location', v)} />
        <SelectField label="Work location" placeholder="Select work location" value={d.work_place} onChange={(v) => set('work_place', v)}
          options={opts((places.data ?? []).filter((r) => r.is_active).map((r) => r.name), d.work_place, (v) => v)} />
        <SelectField label="Project" placeholder="Select project" value={d.project_id} onChange={(v) => set('project_id', v)} options={projectOptions} />
        <TextField label="PO Number" placeholder="e.g. PO/2026/0045" maxLength={60} value={d.po_number} onChange={(v) => set('po_number', v)} />
        <TextField label="SO Number" placeholder="e.g. SO/2026/0112" maxLength={60} value={d.so_number} onChange={(v) => set('so_number', v)} />
        <SelectField label="Attendance type" placeholder="Select attendance type" value={d.attendance_type} onChange={(v) => set('attendance_type', v)} options={opts(ATTENDANCE, d.attendance_type)} />
        <TextField label="Grade / band" placeholder="e.g. L3" maxLength={40} value={d.grade} onChange={(v) => set('grade', v)} />
        <TextField label="Probation (months)" placeholder="6" inputMode="numeric" value={d.probation_months} onChange={(v) => set('probation_months', num(v))} />
        <TextField label="Notice period (days)" placeholder="not recorded" inputMode="numeric" value={d.notice_period_days} onChange={(v) => set('notice_period_days', num(v))} />
        <DateField label="Probation ends" value={d.probation_end_on} onChange={(v) => set('probation_end_on', v)} />
      </FormGroup>
      <FormGroup title="Background verification">
        <TextField label="Background check" placeholder="pending / clear / flagged" maxLength={20} value={d.bgv_status} onChange={(v) => set('bgv_status', v)} />
        <TextField label="Agency" placeholder="e.g. AuthBridge" maxLength={120} value={d.bgv_agency} onChange={(v) => set('bgv_agency', v)} />
        <DateField label="Checked on" value={d.bgv_completed_on} onChange={(v) => set('bgv_completed_on', v)} />
      </FormGroup>
    </FormScreen>
  )
}

export function ConfirmationForm({ profile, onDone }: { profile: Profile; onDone: () => void }) {
  const [status, setStatus] = useState(profile.confirmation_status)
  const [effective, setEffective] = useState('')
  const [note, setNote] = useState('')
  async function submit() {
    need(status, 'Choose a status.')
    if (status === profile.confirmation_status && !note.trim() && !effective) throw new Error('Change the status, or add a date or a note.')
    await api.post(`/people/${profile.user_id}/confirmation`, { status, effective_on: effective || null, note: note.trim() || null })
  }
  return (
    <FormScreen title="Confirmation" submitLabel="Record" onSubmit={submit} onDone={onDone}>
      <FormGroup>
        <SelectField label="Status" required value={status} onChange={setStatus} options={opts(CONFIRMATION, status)} />
        <DateField label="Effective date" value={effective} onChange={setEffective} />
        <TextArea label="Note" value={note} onChange={setNote} />
      </FormGroup>
    </FormScreen>
  )
}


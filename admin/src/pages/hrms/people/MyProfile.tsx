/* The employee master record — one person, four sections.

   Reused for both "my profile" and "somebody else's", because they are the same
   record with different permissions, and two components would be two places to
   forget a field. What differs is decided by the server: `can_edit_personal`,
   `can_edit_employment` and `can_reveal` arrive on the payload and this file
   renders from them rather than re-deriving the rule from a role. The UI's copy
   of a permission rule is the one nobody writes a test for.

   Three server truths this file is built around:

   1. **Statutory numbers arrive masked and never in full.** `pan_masked`,
      `aadhaar_masked`, `bank_account_masked`. Revealing one is a POST that
      writes an audit row, so the reveal is a button a person presses — never
      something the page does on load to "save a click". `has_pan` exists so the
      form can tell "on file, masked" from "nobody entered one".

   2. **The two halves are two endpoints.** Personal details PATCH `/{id}`;
      employment PATCHes `/{id}/employment` and confirmation POSTs to its own
      route. Submitting them together would need one request model that accepts
      both, which is the escalation the server split apart.

   3. **A PATCH is a patch.** Each section submits only its own fields, because
      the server honours `exclude_unset` — sending the whole object back would
      have the personal form overwrite whatever the employment form just set. */

import { Link } from 'react-router-dom'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { api } from '../../../lib/api'
import { useQuery } from '../../../lib/useQuery'
import { Avatar, ErrorNote, Loading, Meter } from '../../../components/ui'
import { IconArrowLeft, IconBriefcase, IconBuilding, IconUser } from '../../../components/Icons'
import { EyeIcon } from '../../../components/AuthShell'
import { useProjectOptions } from './hire/HireSteps'
import type { EmployeeProfile } from '../../../lib/types'
import EmployeeDocuments from './EmployeeDocuments'
import { crm, type CityRow, type Country, type Master, type StateRow } from '../../crm/api'
import { SearchSelect } from '../../erp/parts'
import '../../../styles/people.css'

/* What "complete" means, stated rather than inferred.
 *
 * Counting keys on the payload would count `can_edit_personal`, `user_id` and
 * the masks as fields, so the figure would move whenever the server grew a
 * flag. These are the ones a person can actually fill in.
 *
 * Six of these were guessed wrong on the first pass — `current_pincode` for
 * `current_postal_code`, `emergency_contact_name` for `emergency_name`. A name
 * that does not exist on the payload never counts, so the meter would have
 * capped at 79% with nothing on screen to say why. Checked against the live
 * response; check again if the schema moves. */
const PROFILE_FIELDS = [
  'date_of_birth', 'gender', 'marital_status', 'blood_group', 'nationality',
  'personal_email', 'alternate_phone',
  'current_address', 'current_city', 'current_state', 'current_postal_code',
  'permanent_address', 'permanent_city', 'permanent_state', 'permanent_postal_code',
  'emergency_name', 'emergency_relationship', 'emergency_phone',
  'uan', 'pf_number', 'esi_number', 'bank_name', 'bank_branch', 'bank_ifsc',
  'bank_account_name',
  'employment_type', 'work_location', 'work_place', 'probation_months', 'notice_period_days',
  'father_name', 'attendance_type',
] as const

const TABS = [
  { key: 'all', label: 'All Sections' },
  { key: 'personal', label: 'Personal Details' },
  { key: 'statutory', label: 'Statutory & Bank' },
  { key: 'employment', label: 'Employment' },
  { key: 'documents', label: 'Documents' },
] as const

const GENDERS = ['female', 'male', 'other', 'undisclosed'] as const
const MARITAL = ['single', 'married', 'separated', 'divorced', 'widowed', 'other'] as const
const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'] as const
const RELATIONSHIPS = ['Spouse', 'Father', 'Mother', 'Son', 'Daughter', 'Brother', 'Sister', 'Friend', 'Other'] as const
const ATTENDANCE = ['office', 'hybrid', 'remote', 'field'] as const
const EMPLOYMENT = ['full_time', 'part_time', 'contract', 'intern', 'consultant', 'onroll', 'trainee'] as const
const CONFIRMATION = ['not_applicable', 'probation', 'confirmed', 'consultant', 'extended', 'terminated'] as const

function title(value: string | null | undefined): string {
  if (!value) return '—'
  return value.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())
}

export default function MyProfile({ userId }: { userId?: string }) {
  const path = userId ? `/people/${userId}` : '/people/me'
  const profileQ = useQuery<EmployeeProfile>(`profile-${userId ?? 'me'}`, () =>
    api.get<EmployeeProfile>(path),
  )

  if (profileQ.loading) return <Loading />
  if (profileQ.error) return <ErrorNote>{profileQ.error}</ErrorNote>
  if (!profileQ.data) return null

  return (
    <ProfileBody profile={profileQ.data} onSaved={profileQ.reload} fromList={Boolean(userId)} />
  )
}

function ProfileBody({
  profile,
  onSaved,
  fromList = false,
}: {
  fromList?: boolean
  profile: EmployeeProfile
  onSaved: () => void
}) {
  /* How much of the record is actually on file.
   *
   * A profile is thirty-odd fields and most of them start empty, so the page
   * opened as a wall of blank boxes with nothing to say which mattered. This is
   * the one number that makes it a task rather than a form: it tells somebody
   * whether they are done, and payroll and statutory filing both depend on the
   * answer being high. */
  const filled = PROFILE_FIELDS.filter((k) => {
    const v = (profile as unknown as Record<string, unknown>)[k]
    return v !== null && v !== undefined && v !== ''
  }).length
  const pct = Math.round((filled / PROFILE_FIELDS.length) * 100)
  const displayName = profile.full_name || profile.email || 'Unnamed record'
  const [tab, setTab] = useState<(typeof TABS)[number]['key']>('all')
  const show = (k: string) => tab === 'all' || tab === k
  const [copied, setCopied] = useState(false)
  const copyEmail = () => {
    if (!profile.email) return
    void navigator.clipboard?.writeText(profile.email).then(() => {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    })
  }

  return (
    <div className="page hr-profile-page">
      {/* An identity header, not a page title. This is a record ABOUT a person
          and it opened with their name in the same 25px type every list page
          uses — no face, no role, no sense of whose record you were editing. */}
      <header className="hr-hero card">
        {/* Both full_name AND email are nullable on the wire — a pre-boarding
            hire is created before either is known, which is why the chain needs
            a third rung rather than the two I first wrote. Without it Avatar's
            initials() renders a bare "?" beside an empty <h1>. */}
        {fromList && (
          <Link to="/employees" className="hr-back" aria-label="Back to employees" title="Back to employees">
            <IconArrowLeft size={16} />
          </Link>
        )}
        <Avatar name={displayName} />
        <div className="hr-hero-id">
          <div className="hr-hero-title">
            <h1 className="hr-hero-name">{displayName}</h1>
            <span className={`hr-hero-code${profile.employee_code ? '' : ' is-none'}`}>
              <small>Employee ID</small>
              <b>{profile.employee_code || 'Not assigned'}</b>
            </span>
            {profile.employee_category && <span className="hr-hero-cat">{profile.employee_category}</span>}
          </div>
          <p className="hr-hero-meta">
            {[profile.designation, profile.department]
              .filter(Boolean)
              .join(' · ') || profile.email}
          </p>
          <div className="hr-hero-tags">
            <ConfirmationPill profile={profile} />
            {profile.joined_on && (
              <span className="hr-hero-since">Joined {profile.joined_on.slice(0, 10)}</span>
            )}
          </div>
          <div className="hr-hero-chips">
            {profile.email && (
              <button type="button" className="hr-chip" onClick={copyEmail} title="Copy email">
                {profile.email}
                <span className="hr-chip-act">{copied ? 'Copied' : 'Copy'}</span>
              </button>
            )}
          </div>
        </div>

        <div className="hr-hero-done">
          <div className="hr-hero-done-top">
            <span className="hr-hero-done-label">Record complete</span>
            <b className="hr-hero-done-pct">{pct}%</b>
          </div>
          <Meter value={filled} max={PROFILE_FIELDS.length} />
          <span className="hr-hero-done-meta">
            {filled} of {PROFILE_FIELDS.length} fields on file
          </span>
        </div>
      </header>

      <nav className="hr-tabs" aria-label="Profile sections">
        {TABS.map((t) => (
          <button key={t.key} type="button" className={`hr-tab${tab === t.key ? ' on' : ''}`}
                  onClick={() => setTab(t.key)}>
            {t.label}
          </button>
        ))}
      </nav>

      <div className={`hr-profile-grid${tab === 'all' ? '' : ' is-single'}`}>
        {/* Personal carries twice the fields of the other two, so it takes the
            full width rather than a third of it. Side by side they left two
            columns of dead space six hundred pixels tall. */}
        {show('personal') && <PersonalSection profile={profile} onSaved={onSaved} />}
        {show('statutory') && <StatutorySection profile={profile} onSaved={onSaved} />}
        {show('employment') && <EmploymentSection profile={profile} onSaved={onSaved} />}
        {show('documents') && <EmployeeDocuments userId={profile.user_id} canManage={profile.can_edit_employment} ownOnly />}
      </div>

      {profile.updated_by_name && (
        <p className="muted hr-profile-foot">
          Last updated by {profile.updated_by_name}
          {profile.updated_at ? ` on ${profile.updated_at.slice(0, 10)}` : ''}
        </p>
      )}
    </div>
  )
}

function ConfirmationPill({ profile }: { profile: EmployeeProfile }) {
  const tone =
    profile.confirmation_status === 'confirmed'
      ? 'ok'
      : profile.confirmation_status === 'terminated'
        ? 'bad'
        : profile.confirmation_status === 'not_applicable'
          ? 'muted'
          : 'warn'
  return (
    <div className={`hr-pill hr-pill-${tone}`}>
      {title(profile.confirmation_status)}
      {profile.confirmation_status === 'confirmed' && profile.confirmed_on
        ? ` · ${profile.confirmed_on}`
        : profile.probation_end_on && profile.confirmation_status !== 'confirmed'
          ? ` · ends ${profile.probation_end_on}`
          : ''}
    </div>
  )
}

/* --- a small form harness, shared by the three sections ------------------- */

/** Employment fields the server types as `int | None`. See the submit below. */
const NUMERIC_EMPLOYMENT_FIELDS = new Set(['probation_months', 'notice_period_days'])

function useSection<T extends object>(initial: T, submit: (body: Partial<T>) => Promise<unknown>) {
  const [draft, setDraft] = useState<T>(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)

  // Re-seed when the server's copy changes (after a save elsewhere on the
  // page), but not while the user is mid-edit — hence the dependency on the
  // serialised initial rather than on the object identity, which changes on
  // every render of the parent.
  const seed = JSON.stringify(initial)
  useEffect(() => {
    setDraft(JSON.parse(seed) as T)
  }, [seed])

  const dirty = useMemo(() => JSON.stringify(draft) !== seed, [draft, seed])

  function set<K extends keyof T>(key: K, value: T[K]) {
    setSaved(false)
    setDraft((prev) => ({ ...prev, [key]: value }))
  }

  async function save() {
    setBusy(true)
    setError(null)
    try {
      // Only the changed keys. The server honours exclude_unset, so sending the
      // whole object would have this section overwrite fields it does not own.
      const changed: Partial<T> = {}
      const base = JSON.parse(seed) as T
      for (const key of Object.keys(draft) as (keyof T)[]) {
        if (draft[key] !== base[key]) changed[key] = draft[key]
      }
      await submit(changed)
      setSaved(true)
    } catch (caught) {
      setError((caught as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return { draft, set, save, dirty, busy, error, saved }
}

function Field({
  label,
  children,
  hint,
}: {
  label: string
  children: React.ReactNode
  hint?: string
}) {
  return (
    <label className="hr-field">
      <span className="hr-field-label">{label}</span>
      {children}
      {hint && <span className="hr-field-hint">{hint}</span>}
    </label>
  )
}

/** A labelled divider inside a section, full width. */
function Group({ title }: { title: string }) {
  return <div className="hr-group"><span>{title}</span></div>
}

/** How many of a draft's fields hold something. */
function countFilled(draft: Record<string, unknown>, skip: string[] = [], on: string[] = []): [number, number] {
  const keys = Object.keys(draft).filter((k) => !skip.includes(k))
  const done = keys.filter((k) => draft[k] !== '' && draft[k] !== null && draft[k] !== undefined || on.includes(k)).length
  return [done, keys.length]
}

function SectionShell({
  heading,
  blurb,
  icon,
  tone,
  count,
  headAction,
  editable,
  state,
  blocked,
  children,
}: {
  heading: string
  blurb?: string
  icon?: React.ReactNode
  tone?: 'teal' | 'indigo' | 'green'
  count?: [number, number]
  headAction?: React.ReactNode
  editable: boolean
  /** Something on the form is not valid yet: Save waits. */
  blocked?: boolean
  state: ReturnType<typeof useSection<never>> | ReturnType<typeof useSection<any>>
  children: React.ReactNode
}) {
  return (
    <section className="card hr-section">
      <header className="hr-section-head">
        {icon && <span className={`hr-section-icon tone-${tone ?? 'teal'}`}>{icon}</span>}
        <div className="hr-section-titles">
          <h2 className="hr-section-title">{heading}</h2>
          {blurb && <p className="hr-section-blurb">{blurb}</p>}
        </div>
        {headAction}
        {count && <span className="hr-section-count">{count[0]} / {count[1]} fields</span>}
      </header>
      {state.error && <ErrorNote>{state.error}</ErrorNote>}
      <div className="hr-field-grid">{children}</div>
      {editable && (
        <div className="hr-section-actions">
          <button className="btn primary" onClick={state.save} disabled={!state.dirty || state.busy || blocked}>
            {state.busy ? 'Saving…' : 'Save'}
          </button>
          {state.saved && !state.dirty && <span className="ok-note">Saved</span>}
        </div>
      )}
    </section>
  )
}

/* --- personal -------------------------------------------------------------- */

function PersonalSection({
  profile,
  onSaved,
}: {
  profile: EmployeeProfile
  onSaved: () => void
}) {
  const editable = profile.can_edit_personal
  const state = useSection(
    {
      date_of_birth: profile.date_of_birth ?? '',
      gender: profile.gender ?? '',
      marital_status: profile.marital_status ?? '',
      blood_group: profile.blood_group ?? '',
      nationality: profile.nationality ?? '',
      father_name: profile.father_name ?? '',
      disability_status: profile.disability_status ?? '',
      disability_type: profile.disability_type ?? '',
      personal_email: profile.personal_email ?? '',
      alternate_phone: profile.alternate_phone ?? '',
      current_address: profile.current_address ?? '',
      current_country: profile.current_country ?? '',
      current_state: profile.current_state ?? '',
      current_district: profile.current_district ?? '',
      current_city: profile.current_city ?? '',
      current_postal_code: profile.current_postal_code ?? '',
      permanent_address: profile.permanent_address ?? '',
      permanent_country: profile.permanent_country ?? '',
      permanent_state: profile.permanent_state ?? '',
      permanent_district: profile.permanent_district ?? '',
      permanent_city: profile.permanent_city ?? '',
      permanent_postal_code: profile.permanent_postal_code ?? '',
      emergency_name: profile.emergency_name ?? '',
      emergency_relationship: profile.emergency_relationship ?? '',
      emergency_phone: profile.emergency_phone ?? '',
    },
    async (body) => {
      // '' is how a cleared input arrives; the server trims it to null, which is
      // what "cleared on purpose" has to mean. Sending undefined instead would
      // leave the old value in place and the field would silently refuse to
      // empty.
      // "Same as current" sends the current address as the permanent one, so
      // a record saved with the box ticked never keeps a stale second copy.
      const extra = same
        ? Object.fromEntries(
            ADDRESS_PARTS.map((part) => [`permanent_${part}`, state.draft[`current_${part}`]]),
          )
        : {}
      // Disability type only means something while the status is Yes.
      const dis = 'disability_status' in body && body.disability_status !== 'yes' ? { disability_type: '' } : {}
      await api.patch(`/people/${profile.user_id}`, { ...body, ...extra, ...dis })
      onSaved()
    },
  )

  /* The permanent address is, for most people, the current one again. Asking
     for it twice was the duplicate half of this form, so it hides behind a
     tick that starts on when nothing different has been given. */
  const [same, setSame] = useState(() =>
    ADDRESS_PARTS.every((part) => {
      const permanent = profile[`permanent_${part}`] ?? ''
      return permanent === '' || permanent === (profile[`current_${part}`] ?? '')
    }),
  )
  const geo = useGeography()

  const ro = !editable
  /* A phone number is ten digits. Empty is fine; half a number is not. */
  const phoneBad = (v: string) => v !== '' && v.length !== 10
  const phoneHint = (v: string) => (phoneBad(v) ? `Enter all 10 digits (${v.length} so far).` : undefined)
  const digits = (v: string) => v.replace(/\D/g, '').slice(0, 10)
  return (
    <SectionShell heading="Personal details" blocked={phoneBad(state.draft.alternate_phone) || phoneBad(state.draft.emergency_phone) || pinBad(state.draft.current_postal_code, state.draft.current_country) || pinBad(state.draft.permanent_postal_code, state.draft.permanent_country)} icon={<IconUser size={20} />} tone="teal"
                  blurb="Basic identity, personal contact channels, residential address, and emergency contact."
                  count={countFilled(state.draft, same ? ADDRESS_PARTS.map((x) => `permanent_${x}`) : [])}
                  editable={editable} state={state}>
      <Group title="Basic identity" />
      <Field label="Date of birth">
        <input type="date" value={state.draft.date_of_birth} disabled={ro}
               onChange={(e) => state.set('date_of_birth', e.target.value)} />
      </Field>
      <Field label="Gender">
        <select value={state.draft.gender} disabled={ro}
                onChange={(e) => state.set('gender', e.target.value)}>
          <option value="">Select gender</option>
          {GENDERS.map((g) => <option key={g} value={g}>{title(g)}</option>)}
        </select>
      </Field>
      <Field label="Marital status">
        <select value={state.draft.marital_status} disabled={ro}
                onChange={(e) => state.set('marital_status', e.target.value)}>
          <option value="">Select marital status</option>
          {MARITAL.map((m) => <option key={m} value={m}>{title(m)}</option>)}
        </select>
      </Field>
      <Field label="Blood group">
        <select value={state.draft.blood_group} disabled={ro} onChange={(e) => state.set('blood_group', e.target.value)}>
          <option value="">Select blood group</option>
          {state.draft.blood_group && !(BLOOD_GROUPS as readonly string[]).includes(state.draft.blood_group) && <option value={state.draft.blood_group}>{state.draft.blood_group}</option>}
          {BLOOD_GROUPS.map((g) => <option key={g} value={g}>{g}</option>)}
        </select>
      </Field>
      <Field label="Nationality">
        <input placeholder="e.g. Indian" value={state.draft.nationality} disabled={ro}
               onChange={(e) => state.set('nationality', e.target.value)} />
      </Field>
      <Field label="Father’s / spouse’s name">
        <input placeholder="e.g. Suresh Sharma" value={state.draft.father_name} disabled={ro} maxLength={160}
               onChange={(e) => state.set('father_name', e.target.value)} />
      </Field>
      <Field label="Disability">
        <select value={state.draft.disability_status} disabled={ro}
                onChange={(e) => state.set('disability_status', e.target.value)}>
          <option value="">Select</option>
          <option value="yes">Yes</option>
          <option value="no">No</option>
        </select>
      </Field>
      {state.draft.disability_status === 'yes' && (
        <Field label="Disability type">
          <input placeholder="e.g. Visual, hearing, locomotor" value={state.draft.disability_type} disabled={ro} maxLength={120}
                 onChange={(e) => state.set('disability_type', e.target.value)} />
        </Field>
      )}
      <Group title="Contact channels" />
      <Field label="Personal email" hint="Reachable after the work address stops working.">
        <input placeholder="name@gmail.com" type="email" value={state.draft.personal_email} disabled={ro}
               onChange={(e) => state.set('personal_email', e.target.value)} />
      </Field>
      <Field label="Alternate phone" hint={phoneHint(state.draft.alternate_phone)}>
        <input placeholder="9876543210" value={state.draft.alternate_phone} disabled={ro} inputMode="numeric" maxLength={10}
               onChange={(e) => state.set('alternate_phone', digits(e.target.value))} />
      </Field>

      <Group title="Residential address" />
      <AddressFields side="current" label="Current address" geo={geo} ro={ro}
                     draft={state.draft} set={state.set} />

      <label className="hr-field-wide hr-same">
        <input type="checkbox" checked={same} disabled={ro}
               onChange={(e) => setSame(e.target.checked)} />
        Permanent address is the same as current
      </label>
      {!same && (
        <AddressFields side="permanent" label="Permanent address" geo={geo} ro={ro}
                       draft={state.draft} set={state.set} />
      )}

      <Group title="Emergency contact" />
      <Field label="Emergency contact">
        <input placeholder="e.g. Meena Sharma" value={state.draft.emergency_name} disabled={ro}
               onChange={(e) => state.set('emergency_name', e.target.value)} />
      </Field>
      <Field label="Relationship">
        <select value={state.draft.emergency_relationship} disabled={ro} onChange={(e) => state.set('emergency_relationship', e.target.value)}>
          <option value="">Select relationship</option>
          {state.draft.emergency_relationship && !(RELATIONSHIPS as readonly string[]).includes(state.draft.emergency_relationship) && <option value={state.draft.emergency_relationship}>{state.draft.emergency_relationship}</option>}
          {RELATIONSHIPS.map((r) => <option key={r} value={r}>{r}</option>)}
        </select>
      </Field>
      <Field label="Emergency phone" hint={phoneHint(state.draft.emergency_phone)}>
        <input placeholder="9876543210" value={state.draft.emergency_phone} disabled={ro} inputMode="numeric" maxLength={10}
               onChange={(e) => state.set('emergency_phone', digits(e.target.value))} />
      </Field>
    </SectionShell>
  )
}

/* --- addresses ------------------------------------------------------------ */

/** The parts of an address, stored by name (country by its two-letter code)
 *  so a master row renamed later leaves the address as it was given. */
const ADDRESS_PARTS = ['address', 'country', 'state', 'district', 'city', 'postal_code'] as const
type AddressPart = (typeof ADDRESS_PARTS)[number]
type AddressKey = `${'current' | 'permanent'}_${AddressPart}`

interface DistrictRow { id: string; name: string; state_id: string; is_active: boolean }
interface GeoCity extends CityRow { district_id: string | null }

/** Country, state, district and city from the Geography master. */
function useGeography() {
  const countries = useQuery<Country[]>('geo-countries', () => crm.masters<Country>('countries'))
  const states = useQuery<StateRow[]>('geo-states', () => crm.masters<StateRow>('states'))
  const districts = useQuery<DistrictRow[]>('geo-districts', () => crm.masters<DistrictRow>('districts'))
  const cities = useQuery<GeoCity[]>('geo-cities', () => crm.masters<GeoCity>('cities'))
  return {
    countries: (countries.data ?? []).filter((c) => c.is_active && c.iso2),
    states: (states.data ?? []).filter((s) => s.is_active),
    districts: (districts.data ?? []).filter((d) => d.is_active),
    cities: (cities.data ?? []).filter((c) => c.is_active),
  }
}
type Geography = ReturnType<typeof useGeography>

/** A select over master names that still shows a value typed before the
 *  master existed, so opening an old record never blanks a field. */
function MasterSelect({
  value, names, disabled, onChange, placeholder = 'Select',
}: {
  value: string
  names: Array<{ value: string; label: string }>
  disabled: boolean
  onChange: (value: string) => void
  placeholder?: string
}) {
  const known = names.some((n) => n.value === value)
  return (
    <select value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
      <option value="">{placeholder}</option>
      {value && !known && <option value={value}>{value}</option>}
      {names.map((n) => <option key={n.value} value={n.value}>{n.label}</option>)}
    </select>
  )
}

/** An Indian pincode is six digits. Empty is fine; another country's postcode is not judged here. */
const pinBad = (value: string, country: string) => value !== '' && (country === '' || country === 'IN') && !/^\d{6}$/.test(value)

function AddressFields({
  side, label, geo, ro, draft, set,
}: {
  side: 'current' | 'permanent'
  label: string
  geo: Geography
  ro: boolean
  draft: Record<AddressKey, string>
  set: (key: AddressKey, value: string) => void
}) {
  const key = (part: AddressPart) => `${side}_${part}` as AddressKey
  const country = geo.countries.find((c) => c.iso2 === draft[key('country')])
  const state = geo.states.find(
    (s) => s.name === draft[key('state')] && (!country || s.country_id === country.id),
  )
  const district = state
    ? geo.districts.find((d) => d.state_id === state.id && d.name === draft[key('district')])
    : undefined

  const states = country ? geo.states.filter((s) => s.country_id === country.id) : geo.states
  const districts = state ? geo.districts.filter((d) => d.state_id === state.id) : []
  const cities = state
    ? geo.cities.filter((c) => c.state_id === state.id && (!district || c.district_id === district.id))
    : []
  const names = (rows: Array<{ name: string }>) => rows.map((r) => ({ value: r.name, label: r.name }))

  /* Picking a place clears everything below it: a city left over from the
     previous state is an address that does not exist. */
  function pick(part: 'country' | 'state' | 'district', value: string) {
    set(key(part), value)
    const order: AddressPart[] = ['country', 'state', 'district', 'city']
    for (const lower of order.slice(order.indexOf(part) + 1)) set(key(lower), '')
  }

  return (
    <>
      <Field label={label}>
        <textarea placeholder="e.g. Flat 402, Green Park Apartments, MG Road" rows={2} value={draft[key('address')]} disabled={ro}
                  onChange={(e) => set(key('address'), e.target.value)} />
      </Field>
      <Field label="Country">
        <MasterSelect placeholder="Select country" value={draft[key('country')]} disabled={ro} onChange={(v) => pick('country', v)}
                      names={geo.countries.map((c) => ({ value: c.iso2 ?? '', label: c.name }))} />
      </Field>
      <Field label="State">
        <MasterSelect placeholder="Select state" value={draft[key('state')]} disabled={ro} onChange={(v) => pick('state', v)}
                      names={names(states)} />
      </Field>
      <Field label="District">
        <MasterSelect placeholder="Select district" value={draft[key('district')]} disabled={ro || !state}
                      onChange={(v) => pick('district', v)} names={names(districts)} />
      </Field>
      <Field label="City">
        <MasterSelect placeholder="Select city" value={draft[key('city')]} disabled={ro || !state}
                      onChange={(v) => set(key('city'), v)} names={names(cities)} />
      </Field>
      <Field label="PIN code" hint={pinBad(draft[key('postal_code')], draft[key('country')]) ? `Enter all 6 digits (${draft[key('postal_code')].length} so far).` : undefined}>
        <input placeholder="6-digit pincode" value={draft[key('postal_code')]} disabled={ro} inputMode="numeric"
               maxLength={draft[key('country')] === '' || draft[key('country')] === 'IN' ? 6 : 20}
               onChange={(e) => set(key('postal_code'), draft[key('country')] === '' || draft[key('country')] === 'IN' ? e.target.value.replace(/\D/g, '').slice(0, 6) : e.target.value)} />
      </Field>
    </>
  )
}

/* --- statutory identity and bank ------------------------------------------ */

function StatutorySection({
  profile,
  onSaved,
}: {
  profile: EmployeeProfile
  onSaved: () => void
}) {
  const editable = profile.can_edit_personal
  const state = useSection(
    {
      // Never seeded with the real value — the page does not have it, by
      // design. Empty means "leave it alone"; typing replaces it.
      pan: '',
      aadhaar: '',
      uan: profile.uan ?? '',
      pf_number: profile.pf_number ?? '',
      esi_number: profile.esi_number ?? '',
      lwf_applicable: profile.lwf_applicable === true ? 'yes' : profile.lwf_applicable === false ? 'no' : '',
      bank_name: profile.bank_name ?? '',
      bank_branch: profile.bank_branch ?? '',
      bank_ifsc: profile.bank_ifsc ?? '',
      bank_account: '',
      bank_account_name: profile.bank_account_name ?? '',
    },
    async (body) => {
      // LWF is kept as true / false, or null to follow the company's setting.
      const lwf = 'lwf_applicable' in body ? { lwf_applicable: body.lwf_applicable === 'yes' ? true : body.lwf_applicable === 'no' ? false : null } : {}
      await api.patch(`/people/${profile.user_id}`, { ...body, ...lwf })
      onSaved()
    },
  )

  const ro = !editable
  /* Each rule returns a message while the value is wrong; empty is always fine (nothing is required here). */
  const d = state.draft
  const err = {
    pan: d.pan && !/^[A-Z]{5}\d{4}[A-Z]$/.test(d.pan) ? 'PAN is 5 letters, 4 digits and 1 letter, e.g. ABCDE1234F.' : '',
    aadhaar: d.aadhaar && !/^[2-9]\d{11}$/.test(d.aadhaar) ? `Aadhaar is 12 digits and does not start with 0 or 1 (${d.aadhaar.length} so far).` : '',
    uan: d.uan && !/^\d{12}$/.test(d.uan) ? `UAN is 12 digits (${d.uan.length} so far).` : '',
    pf: d.pf_number && !/^[A-Z0-9][A-Z0-9/-]{4,29}$/.test(d.pf_number) ? 'PF number is 5 to 30 letters, digits, / or -.' : '',
    esi: d.esi_number && !/^\d{17}$/.test(d.esi_number) ? `ESI number is 17 digits (${d.esi_number.length} so far).` : '',
    bank: d.bank_name && d.bank_name.trim().length < 2 ? 'Enter the bank name.' : '',
    ifsc: d.bank_ifsc && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(d.bank_ifsc) ? 'IFSC is 11 characters: 4 letters, a 0, then 6 letters or digits, e.g. HDFC0001234.' : '',
    account: d.bank_account && !/^\d{9,18}$/.test(d.bank_account) ? `Account number is 9 to 18 digits (${d.bank_account.length} so far).` : '',
    holder: d.bank_account_name && !/^[A-Za-z][A-Za-z .'-]{1,79}$/.test(d.bank_account_name.trim()) ? 'Use letters only for the account holder name.' : '',
  }
  const blocked = Object.values(err).some(Boolean)
  return (
    <SectionShell heading="Statutory & bank" icon={<IconBuilding size={20} />} tone="indigo"
                  blurb="Tax IDs, social security numbers, and salary payout account."
                  count={countFilled(state.draft, [], [...(profile.has_pan ? ['pan'] : []), ...(profile.has_aadhaar ? ['aadhaar'] : []), ...(profile.has_bank_account ? ['bank_account'] : [])])}
                  editable={editable} state={state} blocked={blocked}>
      <Group title="Tax & social security" />
      <Secret label="PAN" masked={profile.pan_masked} present={profile.has_pan}
              canReveal={profile.can_reveal} userId={profile.user_id} field="pan"
              value={state.draft.pan} disabled={ro}
              onChange={(v) => state.set('pan', v.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10))}
              placeholder="ABCDE1234F" error={err.pan} />
      <Secret label="Aadhaar" masked={profile.aadhaar_masked} present={profile.has_aadhaar}
              canReveal={profile.can_reveal} userId={profile.user_id} field="aadhaar"
              value={state.draft.aadhaar} disabled={ro}
              onChange={(v) => state.set('aadhaar', v.replace(/\D/g, '').slice(0, 12))}
              placeholder="234567890123" error={err.aadhaar} />
      <Field label="UAN" hint={err.uan || undefined}>
        <HiddenInput label="UAN" placeholder="12-digit UAN e.g. 100123456789" value={state.draft.uan} disabled={ro} inputMode="numeric" maxLength={12}
               onChange={(v) => state.set('uan', v.replace(/\D/g, '').slice(0, 12))} />
      </Field>
      <Field label="PF number" hint={err.pf || undefined}>
        <HiddenInput label="PF number" placeholder="e.g. MH/BAN/1234567/000/0001234" value={state.draft.pf_number} disabled={ro} maxLength={30}
               onChange={(v) => state.set('pf_number', v.toUpperCase().replace(/[^A-Z0-9/-]/g, ''))} />
      </Field>
      <Field label="ESI number" hint={err.esi || undefined}>
        <input placeholder="17-digit ESI number e.g. 31000123450000999" value={state.draft.esi_number} disabled={ro} inputMode="numeric" maxLength={17}
               onChange={(e) => state.set('esi_number', e.target.value.replace(/\D/g, '').slice(0, 17))} />
      </Field>
      <Field label="LWF applicable" hint="Labour Welfare Fund. Left blank, the company's LWF setting applies.">
        <select value={state.draft.lwf_applicable} disabled={ro}
                onChange={(e) => state.set('lwf_applicable', e.target.value)}>
          <option value="">Select</option>
          <option value="yes">Yes</option>
          <option value="no">No</option>
        </select>
      </Field>

      <Group title="Salary bank account" />
      <Field label="Bank" hint={err.bank || undefined}>
        <input placeholder="e.g. HDFC Bank" value={state.draft.bank_name} disabled={ro} maxLength={80}
               onChange={(e) => state.set('bank_name', e.target.value)} />
      </Field>
      <Field label="Branch">
        <input placeholder="e.g. Indiranagar, Bengaluru" value={state.draft.bank_branch} disabled={ro} maxLength={80}
               onChange={(e) => state.set('bank_branch', e.target.value)} />
      </Field>
      <Field label="IFSC" hint={err.ifsc || undefined}>
        <HiddenInput label="IFSC" value={state.draft.bank_ifsc} disabled={ro} placeholder="HDFC0001234" maxLength={11}
               onChange={(v) => state.set('bank_ifsc', v.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 11))} />
      </Field>
      <Secret label="Account number" masked={profile.bank_account_masked}
              present={profile.has_bank_account} canReveal={profile.can_reveal}
              userId={profile.user_id} field="bank_account"
              value={state.draft.bank_account} disabled={ro}
              onChange={(v) => state.set('bank_account', v.replace(/\D/g, '').slice(0, 18))}
              placeholder="e.g. 123456789012" error={err.account} />
      <Field label="Account holder" hint={err.holder || undefined}>
        <input placeholder="e.g. Rahul Sharma" value={state.draft.bank_account_name} disabled={ro} maxLength={80}
               onChange={(e) => state.set('bank_account_name', e.target.value.replace(/[^A-Za-z .'-]/g, ''))} />
      </Field>
    </SectionShell>
  )
}

/** A value kept hidden on screen (UAN, PF number, IFSC): only its last four show until
 *  the eye is pressed. Typing needs it shown first, so nobody edits what they cannot see. */
function HiddenInput({ label, value, onChange, disabled, placeholder, inputMode, maxLength }: {
  label: string
  value: string
  onChange: (value: string) => void
  disabled?: boolean
  placeholder?: string
  inputMode?: 'numeric'
  maxLength?: number
}) {
  const [open, setOpen] = useState(false)
  const hidden = !open && value !== ''
  return (
    <span className={`hr-secret${value ? ' has-eye' : ''}`}>
      {hidden ? (
        <input value={'•'.repeat(Math.max(0, value.length - 4)) + value.slice(-4)} readOnly disabled={disabled}
               onFocus={(e) => e.currentTarget.blur()} aria-label={`${label} (hidden)`} />
      ) : (
        <input value={value} disabled={disabled} placeholder={placeholder} inputMode={inputMode} maxLength={maxLength}
               onChange={(e) => onChange(e.target.value)} />
      )}
      {value && (
        <button type="button" className="hr-secret-eye" onClick={(e) => { e.preventDefault(); setOpen((o) => !o) }}
                aria-label={open ? `Hide ${label}` : `Show ${label}`} title={open ? 'Hide' : 'Show'}>
          <EyeIcon open={!open} />
        </button>
      )}
    </span>
  )
}

/** A masked value with a deliberate Reveal.
 *
 *  Revealing is a POST that writes an audit row, so it happens on a click and
 *  never on load. Once revealed the value stays on screen only until the next
 *  render of the page — it is not written into the draft, because the draft is
 *  what gets submitted and re-submitting an unchanged secret would rewrite the
 *  column for no reason. */
function Secret({
  label, masked, present, canReveal, userId, field,
  value, disabled, onChange, placeholder, error: invalid,
}: {
  label: string
  masked: string | null
  present: boolean
  canReveal: boolean
  userId: string
  field: string
  value: string
  disabled: boolean
  onChange: (value: string) => void
  placeholder?: string
  /** A message while what was typed is not valid. */
  error?: string
}) {
  const [shown, setShown] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const reveal = useCallback(async () => {
    setError(null)
    if (shown !== null) { setOpen((o) => !o); return }
    try {
      const body = await api.post<{ field: string; value: string }>(
        `/people/${userId}/reveal/${field}`,
      )
      setShown(body.value)
      setOpen(true)
    } catch (caught) {
      setError((caught as Error).message)
    }
  }, [userId, field, shown])

  const eye = present && canReveal
  return (
    <label className="hr-field">
      <span className="hr-field-label">{label}</span>
      <span className={`hr-secret${eye ? ' has-eye' : ''}`}>
        <input
          value={value}
          disabled={disabled}
          placeholder={present ? ((open && shown) || masked || '') : (placeholder ?? '')}
          onChange={(e) => onChange(e.target.value)}
        />
        {eye && (
          <button type="button" className="hr-secret-eye" onClick={(e) => { e.preventDefault(); void reveal() }}
                  aria-label={open ? `Hide ${label}` : `Show ${label}`} title={open ? 'Hide' : 'Show'}>
            <EyeIcon open={!open} />
          </button>
        )}
      </span>
      {error && <span className="hr-field-hint err-inline">{error}</span>}
      {invalid && <span className="hr-field-hint err-inline">{invalid}</span>}
    </label>
  )
}

/* --- employment and confirmation ------------------------------------------ */

/** The Work location list (Master → Geography → Work Location), keeping a saved name that is no longer on it. */
function workPlaces(rows: Master[] | undefined, current: string) {
  const names = (rows ?? []).filter((r) => r.is_active).map((r) => r.name)
  if (current && !names.includes(current)) names.unshift(current)
  return [{ value: '', label: 'Select' }, ...names.map((n) => ({ value: n, label: n }))]
}

function EmploymentSection({
  profile,
  onSaved,
}: {
  profile: EmployeeProfile
  onSaved: () => void
}) {
  const editable = profile.can_edit_employment
  const state = useSection(
    {
      employment_type: profile.employment_type ?? '',
      work_location: profile.work_location ?? '',
      work_place: profile.work_place ?? '',
      project_id: profile.project_id ?? '',
      po_number: profile.po_number ?? '',
      so_number: profile.so_number ?? '',
      attendance_type: profile.attendance_type ?? '',
      grade: profile.grade ?? '',
      probation_months: profile.probation_months ?? ('' as number | ''),
      notice_period_days: profile.notice_period_days ?? ('' as number | ''),
      probation_end_on: profile.probation_end_on ?? '',
      bgv_status: profile.bgv_status ?? '',
      bgv_agency: profile.bgv_agency ?? '',
      bgv_completed_on: profile.bgv_completed_on ?? '',
      bgv_note: profile.bgv_note ?? '',
    },
    async (body) => {
      // A cleared *number* input arrives as '', and the server's `int | None`
      // rejects it — so clearing probation or a notice period would 422 rather
      // than empty the field. Strings are left alone: the server trims those to
      // null itself, and '' is how "cleared on purpose" reaches it.
      const cleaned = Object.fromEntries(
        Object.entries(body).map(([key, value]) => [
          key,
          // attendance_type is an enum, so '' would 422 the same way.
          value === '' && (NUMERIC_EMPLOYMENT_FIELDS.has(key) || key === 'attendance_type' || key === 'project_id') ? null : value,
        ]),
      )
      await api.patch(`/people/${profile.user_id}/employment`, cleaned)
      onSaved()
    },
  )

  const ro = !editable
  const places = useQuery('work-locations', () => crm.masters('work-locations'))
  const projects = useProjectOptions()
  return (
    <SectionShell heading="Employment" icon={<IconBriefcase size={20} />} tone="green"
                  blurb="Joining timeline, attendance branch, background verification, and confirmation log."
                  count={countFilled(state.draft)}
                  editable={editable} state={state}>
      <Field label="Joined on">
        {/* From `users`, not this record — attendance and leave accrual already
            read it there, and a second copy is the one that drifts. */}
        <input value={profile.joined_on ?? '—'} disabled readOnly />
      </Field>
      <Field label="Employment type">
        <select value={state.draft.employment_type} disabled={ro}
                onChange={(e) => state.set('employment_type', e.target.value)}>
          <option value="">Select employment type</option>
          {EMPLOYMENT.map((t) => <option key={t} value={t}>{title(t)}</option>)}
        </select>
      </Field>
      <Field label="Attendance Branch">
        <input placeholder="e.g. Bengaluru HQ" value={state.draft.work_location} disabled={ro}
               onChange={(e) => state.set('work_location', e.target.value)} />
      </Field>
      <Field label="Work location">
        {ro ? <input value={state.draft.work_place} disabled />
          : <SearchSelect value={state.draft.work_place} onChange={(v) => state.set('work_place', v)}
                          options={workPlaces(places.data, state.draft.work_place)} placeholder="Select" label="Work location"
                          floating rows={5} />}
      </Field>
      <Field label="Project">
        {ro ? <input value={profile.project_name ?? ''} disabled />
          : <SearchSelect value={state.draft.project_id} onChange={(v) => state.set('project_id', v)}
                          options={[
                            { value: '', label: 'No project' },
                            ...(state.draft.project_id && !(projects.data ?? []).some((x) => x.id === state.draft.project_id)
                              ? [{ value: state.draft.project_id, label: profile.project_name ?? 'Current project' }] : []),
                            ...(projects.data ?? []).map((x) => ({ value: x.id, label: x.name, hint: x.code ?? undefined })),
                          ]}
                          placeholder="Select" label="Project" floating rows={5} />}
      </Field>
      <Field label="PO Number">
        <input placeholder="e.g. PO/2026/0045" maxLength={60} value={state.draft.po_number} disabled={ro}
               onChange={(e) => state.set('po_number', e.target.value)} />
      </Field>
      <Field label="SO Number">
        <input placeholder="e.g. SO/2026/0112" maxLength={60} value={state.draft.so_number} disabled={ro}
               onChange={(e) => state.set('so_number', e.target.value)} />
      </Field>
      <Field label="Attendance type">
        <select value={state.draft.attendance_type} disabled={ro}
                onChange={(e) => state.set('attendance_type', e.target.value)}>
          <option value="">Select attendance type</option>
          {ATTENDANCE.map((t) => <option key={t} value={t}>{title(t)}</option>)}
        </select>
      </Field>
      <Field label="Grade / band">
        <input placeholder="e.g. L3" value={state.draft.grade} disabled={ro} maxLength={40}
               onChange={(e) => state.set('grade', e.target.value)} />
      </Field>
      <Field label="Probation (months)">
        <input placeholder="6" type="number" min={0} max={36} value={state.draft.probation_months} disabled={ro}
               onChange={(e) =>
                 state.set('probation_months', e.target.value === '' ? '' : Number(e.target.value))
               } />
      </Field>
      <Field label="Notice period (days)">
        {/* Blank is not zero. A settlement reads this to work out whether
            notice was served, and says "not recorded" rather than recovering
            pay against a default nobody chose. */}
        <input type="number" min={0} max={365} value={state.draft.notice_period_days}
               disabled={ro} placeholder="not recorded"
               onChange={(e) =>
                 state.set('notice_period_days',
                           e.target.value === '' ? '' : Number(e.target.value))
               } />
      </Field>
      <Field label="Probation ends">
        <input type="date" value={state.draft.probation_end_on} disabled={ro}
               onChange={(e) => state.set('probation_end_on', e.target.value)} />
      </Field>
      <Group title="Background verification" />
      <Field label="Background check">
        <input value={state.draft.bgv_status} disabled={ro} placeholder="pending / clear / flagged"
               onChange={(e) => state.set('bgv_status', e.target.value)} />
      </Field>
      <Field label="Agency">
        <input placeholder="e.g. AuthBridge" value={state.draft.bgv_agency} disabled={ro}
               onChange={(e) => state.set('bgv_agency', e.target.value)} />
      </Field>
      <Field label="Checked on">
        <input type="date" value={state.draft.bgv_completed_on} disabled={ro}
               onChange={(e) => state.set('bgv_completed_on', e.target.value)} />
      </Field>

      {editable && <Confirmation profile={profile} onSaved={onSaved} />}
    </SectionShell>
  )
}

/** Confirmation is an event, not a field — its own POST, its own audit row. */
function Confirmation({
  profile,
  onSaved,
}: {
  profile: EmployeeProfile
  onSaved: () => void
}) {
  const [status, setStatus] = useState(profile.confirmation_status)
  const [effective, setEffective] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit() {
    setBusy(true)
    setError(null)
    try {
      await api.post(`/people/${profile.user_id}/confirmation`, {
        status,
        effective_on: effective || null,
        note: note || null,
      })
      setNote('')
      onSaved()
    } catch (caught) {
      setError((caught as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="hr-confirm">
      <h3 className="hr-subhead">Confirmation</h3>
      {error && <ErrorNote>{error}</ErrorNote>}
      <div className="hr-confirm-row">
        <select value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
          {CONFIRMATION.map((s) => <option key={s} value={s}>{title(s)}</option>)}
        </select>
        <input type="date" value={effective} onChange={(e) => setEffective(e.target.value)}
               aria-label="Effective date" />
        <input value={note} placeholder="Note" onChange={(e) => setNote(e.target.value)} />
        <button className="btn" onClick={submit}
                disabled={busy || status === profile.confirmation_status && !note && !effective}>
          {busy ? 'Saving…' : 'Record'}
        </button>
      </div>
      {profile.confirmation_note && (
        <p className="muted">Last note: {profile.confirmation_note}</p>
      )}
    </div>
  )
}

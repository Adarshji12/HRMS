/**
 * The body of each step of the Add Employee form.
 *
 * Every step is a plain function of the draft: it reads `d`, writes through
 * `set`, and shows the errors `validate` produced for it. None of them talk to
 * the server — the shell loads the lookups once and submits once — so a step
 * can be revisited from the review page without refetching anything.
 */
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { EmployeeCategory } from '../../EmployeeCategories'
import { createPortal } from 'react-dom'
import { PAGES, PERMISSIONS } from '../../../../lib/employeeFields'
import { money, toPaise } from '../../../../lib/format'
import { useQuery } from '../../../../lib/useQuery'
import { crm, type CityRow, type Country, type StateRow } from '../../../crm/api'
import type { FieldMode } from '../../../../components/ViewSettings'
import { api, download } from '../../../../lib/api'
import type { Department, Designation, EmployeeDocument, PayComponent, SalaryStructure, Team, User, WorkSchedule } from '../../../../lib/types'
import type { OrgRole } from '../../roles/Roles'
import type { Asset } from '../../assets/assetLib'
import { Dialog } from '../../../crm/parts'
import { SearchSelect } from '../../../erp/parts'
import {
  ATTENDANCE_METHODS, ATTENDANCE_TYPES, BGV_STATUSES, BLOOD_GROUPS, DOC_TYPES, EMPLOYMENT_TYPES, PROBATION_STATUSES, RELATIONSHIPS,
  fullName, type Errors, type HireDraft, type OnFile, type StepId,
} from './hireModel'

export interface Shift {
  id: string
  name: string
  start_time: string
  end_time: string
  is_night_shift: boolean
  is_active: boolean
}

export interface OnboardingTemplate {
  id: string
  name: string
  department_id?: string | null
  is_active?: boolean
}

export interface Lookups {
  teams: Team[]
  departments: Department[]
  designations: Designation[]
  schedules: WorkSchedule[]
  people: User[]
  roles: OrgRole[]
  shifts: Shift[]
  components: PayComponent[]
  assets: Asset[]
  templates: OnboardingTemplate[]
  categories: EmployeeCategory[]
}

export interface Capabilities {
  people: boolean
  payroll: boolean
  assets: boolean
  onboarding: boolean
}

export interface StepProps {
  d: HireDraft
  set: (patch: Partial<HireDraft>) => void
  errors: Errors
  lk: Lookups
  can: Capabilities
  /** Show errors only after the person has tried to move on. */
  touched: boolean
  goTo: (step: StepId) => void
  /** Editing an existing employee rather than hiring one. */
  editing?: boolean
  /** Masked statutory values already held, when editing. */
  onFile?: OnFile
  /** What the edit started from (editing only). */
  original?: HireDraft | null
  /** Documents already on the employee's record (editing only). */
  savedDocs?: EmployeeDocument[]
  removeSavedDoc?: (id: string) => Promise<void>
  /** The salary structure in force now (editing only). */
  currentSalary?: SalaryStructure | null
  /** Company assets this person holds now (editing only). */
  heldAssets?: Asset[]
  /** How this person has set each field: shown, mandatory or hidden (Settings). */
  fm: (key: string) => FieldMode
  /** The fields of one part of a step, in the order they were arranged. */
  orderOf: (section: string) => string[]
}

/* ---------------------------------------------------------------- fields --- */

function Field({
  label, error, hint, required, wide, children,
}: {
  label: string
  error?: string
  hint?: ReactNode
  required?: boolean
  wide?: boolean
  children: ReactNode
}) {
  return (
    <label className={`hire-field${wide ? ' hire-field-wide' : ''}${error ? ' has-error' : ''}`}>
      <span className="hire-label">
        {label}
        {required && <span className="hire-req" aria-hidden>*</span>}
      </span>
      {children}
      {error ? (
        <span className="hire-error" role="alert">{error}</span>
      ) : hint ? (
        <span className="hire-hint">{hint}</span>
      ) : null}
    </label>
  )
}

/** Shown when Site / Geofencing Based is ticked: the branch they work from. It is saved as their
 *  work location, which is what puts them in that branch's and location's Employees count. */
function WorkLocationSelect({ p }: { p: StepProps }) {
  const branchesQ = useQuery<Array<{ id: string; name: string }>>('branches', () => api.get('/org/branches'))
  if (p.fm('work_location') === 'hide') return null
  const branches = branchesQ.data ?? []
  const current = p.d.work_location
  return (
    <Field label="Attendance Branch" required={p.fm('work_location') === 'mandatory'} error={shown(p, 'work_location')}
           hint={branches.length === 0 && !branchesQ.loading ? 'No branches yet — add one under Master → Branch.' : 'Counts them in that branch and its locations.'}>
      <select value={current} onChange={(e) => p.set({ work_location: e.target.value })}>
        <option value="">Select branch</option>
        {current && !branches.some((b) => b.name === current) && <option value={current}>{current}</option>}
        {branches.map((b) => <option key={b.id} value={b.name}>{b.name}</option>)}
      </select>
    </Field>
  )
}

/** The company's active projects, for the Project field (HR only). */
export type ProjectOption = { id: string; name: string; code: string | null }
export const useProjectOptions = () => useQuery<ProjectOption[]>('people-project-options', () => api.get('/people/project-options'))

/** Project: one of the active projects on the Projects page. */
function ProjectSelect({ p }: { p: StepProps }) {
  const listQ = useProjectOptions()
  const mode = p.fm('project_id')
  if (mode === 'hide') return null
  const options = (listQ.data ?? []).map((r) => ({ value: r.id, label: r.name, hint: r.code ?? undefined }))
  return (
    <Field label="Project" error={shown(p, 'project_id')} required={mode === 'mandatory'}
           hint={listQ.data && listQ.data.length === 0 ? 'No active projects yet — add one on the Projects page.' : undefined}>
      <SearchSelect
        value={p.d.project_id}
        onChange={(v) => p.set({ project_id: v })}
        options={[{ value: '', label: 'No project' }, ...options]}
        placeholder="Select"
        invalid={Boolean(shown(p, 'project_id'))}
        label="Project"
        floating
        rows={5}
      />
    </Field>
  )
}

/** The chosen project's name, for the review. */
function ProjectName({ id }: { id: string }) {
  const listQ = useProjectOptions()
  return <>{(listQ.data ?? []).find((r) => r.id === id)?.name ?? ''}</>
}

/** Work location: picked from Master → Geography → Work Location. */
function WorkPlaceSelect({ p }: { p: StepProps }) {
  const listQ = useQuery('work-locations', () => crm.masters('work-locations'))
  const mode = p.fm('work_place')
  if (mode === 'hide') return null
  const current = p.d.work_place
  const names = (listQ.data ?? []).filter((r) => r.is_active).map((r) => r.name)
  if (current && !names.includes(current)) names.unshift(current)
  return (
    <Field label="Work location" error={shown(p, 'work_place')} required={mode === 'mandatory'}>
      <SearchSelect
        value={current}
        onChange={(v) => p.set({ work_place: v })}
        options={[{ value: '', label: 'Select' }, ...names.map((n) => ({ value: n, label: n }))]}
        placeholder="Select"
        invalid={Boolean(shown(p, 'work_place'))}
        label="Work location"
        floating
        rows={5}
      />
    </Field>
  )
}

/** Which punch methods this person may use: a dropdown of checkboxes. None ticked = any method. */
function MethodsSelect({ p }: { p: StepProps }) {
  const [open, setOpen] = useState(false)
  const [box, setBox] = useState<{ top: number; left: number; width: number } | null>(null)
  const btn = useRef<HTMLButtonElement>(null)
  const pop = useRef<HTMLDivElement>(null)
  const picked = p.d.attendance_methods

  // The list is drawn in a portal at the button's position, so the step's scrolling panel cannot clip it.
  useEffect(() => {
    if (!open) return
    const place = () => {
      const r = btn.current?.getBoundingClientRect()
      if (r) setBox({ top: r.bottom + 4, left: r.left, width: Math.max(r.width, 230) })
    }
    const away = (e: MouseEvent) => {
      const t = e.target as Node
      if (!btn.current?.contains(t) && !pop.current?.contains(t)) setOpen(false)
    }
    place()
    document.addEventListener('mousedown', away)
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      document.removeEventListener('mousedown', away)
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [open])

  if (p.fm('attendance_methods') === 'hide') return null
  const text = picked.length === 0 ? 'Any method' : ATTENDANCE_METHODS.filter((m) => picked.includes(m.value)).map((m) => m.label).join(', ')
  return (
    <div className="hire-field hire-methods-field">
      <span className="hire-label">Attendance Settings</span>
      <button ref={btn} type="button" className="hire-methods-btn" aria-haspopup="listbox" aria-expanded={open}
              onClick={() => setOpen((o) => !o)} onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false) }}>
        <span className={picked.length ? '' : 'is-empty'}>{text}</span>
      </button>
      {open && box && createPortal(
        <div ref={pop} className="hire-methods-pop" role="listbox" aria-multiselectable
             style={{ position: 'fixed', top: box.top, left: box.left, width: box.width }}>
          {ATTENDANCE_METHODS.map((m) => {
            const on = picked.includes(m.value)
            return (
              <label key={m.value} className="hire-methods-opt">
                <input type="checkbox" checked={on}
                       onChange={(e) => p.set({
                         attendance_methods: e.target.checked ? [...picked, m.value] : picked.filter((x) => x !== m.value),
                       })} />
                {m.label}
              </label>
            )
          })}
        </div>,
        document.body,
      )}
    </div>
  )
}

function Section({ title, desc, children }: { title: string; desc?: string; children: ReactNode }) {
  return (
    <section className="hire-section">
      <header className="hire-section-head">
        <h3>{title}</h3>
        {desc && <p>{desc}</p>}
      </header>
      <div className="hire-grid">{children}</div>
    </section>
  )
}

/** Keeps the ten digits of an Indian mobile as typed or pasted: "+91 98765-43210", "09876543210" and "9876543210" all become "9876543210". */
function mobileDigits(raw: string): string {
  let d = raw.replace(/\D/g, '')
  if (d.length > 10 && d.startsWith('91')) d = d.slice(2)
  else if (d.length > 10 && d.startsWith('0')) d = d.replace(/^0+/, '')
  return d.slice(0, 10)
}

/** `e` only once the step has been attempted, so an empty form is not a red one. */
const shown = (p: StepProps, key: string) => (p.touched ? p.errors[key] : undefined)

function Text({
  p, k, label, required, hint, type = 'text', placeholder, upper, wide, maxLength, inputMode, disabled, digitsOnly, phone,
}: {
  p: StepProps
  k: keyof HireDraft
  label: string
  required?: boolean
  hint?: ReactNode
  type?: string
  placeholder?: string
  upper?: boolean
  wide?: boolean
  maxLength?: number
  inputMode?: 'numeric' | 'decimal' | 'email' | 'tel'
  disabled?: boolean
  /** Strips anything that is not a digit as it is typed. */
  digitsOnly?: boolean
  /** An Indian mobile: the +91 is drawn inside the box, so only the ten digits are kept, and a pasted +91 / 0 is dropped. */
  phone?: boolean
}) {
  const [left, setLeft] = useState(false)
  const mode = p.fm(k as string)
  if (mode === 'hide') return null
  const err = p.touched || left ? p.errors[k as string] : undefined
  return (
    <Field label={label} required={required || mode === 'mandatory'} hint={hint} error={err} wide={wide}>
      <input
        type={type}
        data-spin={type === 'number' ? '' : undefined}
        disabled={disabled}
        value={p.d[k] as string}
        placeholder={placeholder}
        maxLength={maxLength}
        inputMode={inputMode}
        aria-invalid={!!err}
        onBlur={() => setLeft(true)}
        autoComplete={phone ? 'tel-national' : undefined}
        onChange={(e) => p.set({ [k]: upper ? e.target.value.toUpperCase() : phone ? mobileDigits(e.target.value) : digitsOnly ? e.target.value.replace(/\D/g, '') : e.target.value } as Partial<HireDraft>)}
      />
    </Field>
  )
}

function Choice({
  p, k, label, options, empty, hint, required, searchable,
}: {
  p: StepProps
  k: keyof HireDraft
  label: string
  options: Array<{ value: string; label: string }>
  empty?: string
  hint?: ReactNode
  required?: boolean
  /** A list you can type into, for the long ones (departments, designations, people). */
  searchable?: boolean
}) {
  const mode = p.fm(k as string)
  if (mode === 'hide') return null
  if (searchable) {
    return (
      <Field label={label} hint={hint} error={shown(p, k)} required={required || mode === 'mandatory'}>
        <SearchSelect
          value={p.d[k] as string}
          onChange={(v) => p.set({ [k]: v } as Partial<HireDraft>)}
          options={empty !== undefined ? [{ value: '', label: empty }, ...options] : options}
          placeholder={empty ?? 'Select…'}
          invalid={Boolean(shown(p, k))}
          label={label}
          floating
          rows={5}
        />
      </Field>
    )
  }
  return (
    <Field label={label} hint={hint} error={shown(p, k)} required={required || mode === 'mandatory'}>
      <select
        value={p.d[k] as string}
        onChange={(e) => p.set({ [k]: e.target.value } as Partial<HireDraft>)}
      >
        {empty !== undefined && <option value="">{empty}</option>}
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </Field>
  )
}

function Toggle({
  checked, onChange, label, desc,
}: {
  checked: boolean
  onChange: (v: boolean) => void
  label: string
  desc?: string
}) {
  return (
    <label className="hire-toggle">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="hire-switch" aria-hidden />
      <span className="hire-toggle-body">
        <span className="hire-toggle-label">{label}</span>
        {desc && <span className="hire-toggle-desc">{desc}</span>}
      </span>
    </label>
  )
}

/** A part of a step: its heading and its fields in the arranged order. Nothing
 *  at all when every field in it has been hidden. */
function Part({ p, id, title, desc, nodes }: {
  p: StepProps
  /** One sub-section, or several shown as one row (each keeps its own field order and hiding). */
  id: string | string[]
  title: string
  desc?: string
  nodes: Record<string, ReactNode>
}) {
  const keys = (Array.isArray(id) ? id : [id]).flatMap((one) => p.orderOf(one))
  if (keys.every((k) => p.fm(k) === 'hide')) return null
  return (
    <Section title={title} desc={desc}>
      {keys.map((k) => <Fragment key={k}>{nodes[k]}</Fragment>)}
    </Section>
  )
}

function Locked({ children }: { children: ReactNode }) {
  return <div className="hire-locked">{children}</div>
}

/* ----------------------------------------------------------------- steps --- */

/**
 * Every field of the form, keyed by its draft key. Each step draws its parts from
 * this one set, so a field moved to another part (form Settings → Arrange) is drawn
 * there, even on another step. A field still needs the permission of the part it
 * comes from: without it, it is left out wherever it has been moved to.
 */
function useFormNodes(p: StepProps): Record<string, ReactNode> {
  const geo = useGeography()
  const earnings = useMemo(() => p.lk.components.filter((c) => c.kind === 'earning' && c.is_active), [p.lk.components])
  return {
    ...basicNodes(p),
    ...positionNodes(p),
    ...attendanceNodes(p),
    ...(p.can.people ? {
      ...termsNodes(p),
      ...personalNodes(p),
      ...addressNodes(p, 'current', geo),
      // While the permanent address is the same as the current one there is nothing to fill in.
      ...(p.d.permanent_same ? {} : addressNodes(p, 'permanent', geo)),
      ...statutoryNodes(p),
      ...bankNodes(p),
    } : {}),
    ...(p.can.payroll && earnings.length ? salaryNodes(p, earnings) : {}),
  }
}

/** The fields of one part, in the arranged order, including any moved into it. */
function Fields({ p, id, nodes }: { p: StepProps; id: string; nodes: Record<string, ReactNode> }) {
  return <>{p.orderOf(id).map((key) => <Fragment key={key}>{nodes[key]}</Fragment>)}</>
}

function basicNodes(p: StepProps): Record<string, ReactNode> {
  return {
        first_name: <Text p={p} k="first_name" label="First name" required />,
        middle_name: <Text p={p} k="middle_name" label="Middle name" />,
        last_name: <Text p={p} k="last_name" label="Last name" />,
        email: (
          <Text p={p} k="email" label="Work email" required type="email" inputMode="email"
                placeholder="name@company.com" disabled={p.editing} />
        ),
        phone: <Text p={p} k="phone" label="Mobile number" type="tel" inputMode="numeric" phone placeholder="98765 43210" />,
        employee_category_id: (
          <Choice p={p} k="employee_category_id" label="Employee category"
                  empty="General (no category)"
                  options={p.lk.categories
                    .filter((c) => c.is_active || c.id === p.d.employee_category_id)
                    .map((c) => ({ value: c.id, label: c.is_active ? c.name : `${c.name} (off)` }))}
                  hint={p.lk.categories.length === 0 ? 'No categories yet — add them in HR Settings → General.' : undefined} />
        ),
        employee_code: (
          <Text p={p} k="employee_code" label="Employee ID" disabled placeholder="Assigned when saved" />
        ),
        joined_on: <Text p={p} k="joined_on" label="Date of joining" type="date" />,
        status: (
          <Choice p={p} k="status" label="Status" options={[
            { value: 'active', label: 'Active — already working' },
            { value: 'pending_setup', label: 'Pre-joining — starts later' },
            ...(p.editing ? [{ value: 'inactive', label: 'Inactive — has left' }] : []),
          ]} hint={p.d.status === 'pending_setup'
            ? 'They appear in onboarding, not in attendance, until they join.'
            : undefined} />
        ),
  }
}

export function BasicStep(p: StepProps) {
  const nodes = useFormNodes(p)
  return (
    <>
      {/* Name and work contact share one row: the five fields fit side by side on a wide screen. */}
      <Part p={p} id={['basic-name', 'basic-contact']} title="Name and work contact" nodes={nodes} />
      <Part p={p} id="job-position" title="Position in the organisation" nodes={nodes} />
      <Part p={p} id="basic-joining" title="Joining" nodes={nodes} />
      {p.can.people
        ? <Part p={p} id="job-terms" title="Employment terms" nodes={nodes} />
        : <Locked>Employment terms (type, probation, notice) need the “See and edit HR records” permission.</Locked>}
    </>
  )
}

function personalNodes(p: StepProps): Record<string, ReactNode> {
  return {
        date_of_birth: <Text p={p} k="date_of_birth" label="Date of birth" type="date" />,
        gender: (
          <Choice p={p} k="gender" label="Gender" empty="Select" options={[
            { value: 'female', label: 'Female' }, { value: 'male', label: 'Male' },
            { value: 'other', label: 'Other' }, { value: 'undisclosed', label: 'Prefer not to say' },
          ]} />
        ),
        marital_status: (
          <Choice p={p} k="marital_status" label="Marital status" empty="Select" options={[
            { value: 'single', label: 'Single' }, { value: 'married', label: 'Married' }, { value: 'separated', label: 'Separated' },
            { value: 'divorced', label: 'Divorced' }, { value: 'widowed', label: 'Widowed' },
          ]} />
        ),
        blood_group: (
          <Choice p={p} k="blood_group" label="Blood group" empty="Select"
                  options={BLOOD_GROUPS.map((b) => ({ value: b, label: b }))} />
        ),
        nationality: <Text p={p} k="nationality" label="Nationality" />,
        father_name: (
          <Text p={p} k="father_name" label="Father’s / spouse’s name"
                hint="PF nomination and Form 11 ask for it." />
        ),
        disability_status: (
          <>
            <Choice p={p} k="disability_status" label="Disability" empty="Select"
                    options={[{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }]} />
            {p.d.disability_status === 'yes' && (
              <Text p={p} k="disability_type" label="Disability type" required placeholder="e.g. Visual, hearing, locomotor" />
            )}
          </>
        ),
        personal_email: <Text p={p} k="personal_email" label="Personal email" type="email" inputMode="email" />,
        alternate_phone: <Text p={p} k="alternate_phone" label="Alternate phone" type="tel" inputMode="numeric" phone placeholder="98765 43210" />,
        emergency_name: <Text p={p} k="emergency_name" label="Emergency contact name" />,
        emergency_relationship: (
          <Choice p={p} k="emergency_relationship" label="Relationship" empty="Select"
                  options={RELATIONSHIPS.map((r) => ({ value: r, label: r }))} />
        ),
        emergency_phone: <Text p={p} k="emergency_phone" label="Emergency phone" type="tel" inputMode="numeric" phone placeholder="98765 43210" />,
  }
}

export function PersonalStep(p: StepProps) {
  const nodes = useFormNodes(p)
  if (!p.can.people) {
    return <Locked>You need the “See and edit HR records” permission to record personal details. The employee can fill these in themselves from My Profile.</Locked>
  }
  return (
    <>
      <Part p={p} id="personal-info" title="Personal information" nodes={nodes} />
      {/* Personal and emergency contact share one row: the five fields fit side by side on a wide screen. */}
      <Part p={p} id={['personal-contact', 'personal-emergency']} title="Personal and emergency contact" desc="Personal email is kept apart from work email — it still works after they leave, when payroll needs to send their Form 16." nodes={nodes} />
    </>
  )
}

/** Country, state and city come from the Geography master. Stored by name
 *  (country by its two-letter code), as on the employee profile page. */
function useGeography() {
  const countries = useQuery<Country[]>('geo-countries', () => crm.masters<Country>('countries'))
  const states = useQuery<StateRow[]>('geo-states', () => crm.masters<StateRow>('states'))
  const cities = useQuery<CityRow[]>('geo-cities', () => crm.masters<CityRow>('cities'))
  return {
    countries: (countries.data ?? []).filter((c) => c.is_active && c.iso2),
    states: (states.data ?? []).filter((x) => x.is_active),
    cities: (cities.data ?? []).filter((c) => c.is_active),
  }
}

/** Keeps a value typed before the master existed, so an old record never blanks. */
function GeoSelect({
  label, value, options, disabled, onChange, placeholder, hidden, required,
}: {
  hidden?: boolean
  required?: boolean
  label: string
  value: string
  options: Array<{ value: string; label: string }>
  disabled?: boolean
  onChange: (v: string) => void
  placeholder?: string
}) {
  const known = options.some((o) => o.value === value)
  if (hidden) return null
  return (
    <Field label={label} required={required}>
      <select value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
        <option value="">{placeholder ?? 'Select'}</option>
        {value && !known && <option value={value}>{value}</option>}
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </Field>
  )
}

function addressNodes(p: StepProps, prefix: 'current' | 'permanent', geo: ReturnType<typeof useGeography>): Record<string, ReactNode> {
  const k = (s: string) => `${prefix}_${s}` as keyof HireDraft
  const val = (s: string) => p.d[k(s)] as string
  const put = (patch: Record<string, string>) => {
    const out: Partial<HireDraft> = {}
    for (const [s, v] of Object.entries(patch)) (out as Record<string, string>)[k(s)] = v
    p.set(out)
  }
  const country = geo.countries.find((c) => c.iso2 === val('country'))
  const states = country ? geo.states.filter((x) => x.country_id === country.id) : geo.states
  const state = geo.states.find((x) => x.name === val('state') && (!country || x.country_id === country.id))
  const cities = state ? geo.cities.filter((c) => c.state_id === state.id) : []
  const names = (rows: Array<{ name: string }>) => rows.map((r) => ({ value: r.name, label: r.name }))
  const hid = (s: string) => p.fm(k(s) as string) === 'hide'
  const req = (s: string) => p.fm(k(s) as string) === 'mandatory'
  return {
    [k('address')]: !hid('address') && (
      <Field label="Address" wide required={req('address')} error={shown(p, k('address'))}>
        <textarea rows={2} value={val('address')}
                  placeholder="House / flat, street, locality"
                  onChange={(e) => put({ address: e.target.value })} />
      </Field>
    ),
    [k('country')]: (
      <GeoSelect label="Country" value={val('country')} placeholder="Select country"
                 hidden={hid('country')} required={req('country')}
                 options={geo.countries.map((c) => ({ value: c.iso2 ?? '', label: c.name }))}
                 onChange={(v) => put({ country: v, state: '', city: '' })} />
    ),
    [k('state')]: (
      <GeoSelect label="State" value={val('state')} placeholder="Select state" options={names(states)}
                 hidden={hid('state')} required={req('state')}
                 onChange={(v) => put({ state: v, city: '' })} />
    ),
    [k('city')]: (
      <GeoSelect label="City" value={val('city')} disabled={!state}
                 hidden={hid('city')} required={req('city')}
                 placeholder={state ? 'Select city' : 'Pick a state first'} options={names(cities)}
                 onChange={(v) => put({ city: v })} />
    ),
    [k('postal_code')]: <Text p={p} k={k('postal_code')} label="PIN / postal code"
                    {...(['', 'IN'].includes(val('country').toUpperCase()) ? { maxLength: 6, inputMode: 'numeric' as const, digitsOnly: true, placeholder: '6-digit PIN code' } : {})} />,
  }
}

const allHidden = (p: StepProps, id: string) => p.orderOf(id).every((k) => p.fm(k) === 'hide')

export function AddressStep(p: StepProps) {
  const nodes = useFormNodes(p)
  if (!p.can.people) {
    return <Locked>Addresses are part of the HR record. You need the “See and edit HR records” permission.</Locked>
  }
  return (
    <>
      {!allHidden(p, 'address-current') && <Section title="Current address"><Fields p={p} id="address-current" nodes={nodes} /></Section>}
      <section className="hire-section">
        <Toggle
          checked={p.d.permanent_same}
          onChange={(v) => p.set({ permanent_same: v })}
          label="Permanent address is the same as current"
        />
      </section>
      {!p.d.permanent_same && !allHidden(p, 'address-permanent') && (
        <Section title="Permanent address"><Fields p={p} id="address-permanent" nodes={nodes} /></Section>
      )}
    </>
  )
}

/** Basic details · Position in the organisation. */
function positionNodes(p: StepProps): Record<string, ReactNode> {
  const { lk } = p
  return {
        department_id: (
          <Choice p={p} k="department_id" label="Department" empty="Unassigned" searchable
                  options={lk.departments.filter((x) => x.is_active).map((x) => ({ value: x.id, label: x.name }))}
                  hint={lk.departments.length ? undefined : 'No departments yet — add them under Department & Designation.'} />
        ),
        designation_id: (
          <Choice p={p} k="designation_id" label="Designation" empty="Unassigned" searchable
                  options={lk.designations.filter((x) => x.is_active).map((x) => ({ value: x.id, label: x.name }))} />
        ),
        manager_id: (
          <Choice p={p} k="manager_id" label="Reporting manager" empty="Nobody — top level" searchable
                  options={lk.people.filter((x) => x.is_active).map((x) => ({
                    value: x.id,
                    label: x.designation_name ? `${x.full_name} · ${x.designation_name}` : x.full_name,
                  }))} />
        ),
        project_id: p.can.people ? <ProjectSelect p={p} /> : null,
        po_number: p.can.people ? <Text p={p} k="po_number" label="PO Number" maxLength={60} placeholder="e.g. PO/2026/0045" /> : null,
        so_number: p.can.people ? <Text p={p} k="so_number" label="SO Number" maxLength={60} placeholder="e.g. SO/2026/0112" /> : null,
  }
}

/** Basic details · Employment terms. */
function termsNodes(p: StepProps): Record<string, ReactNode> {
  return {
          employment_type: <Choice p={p} k="employment_type" label="Employment type" options={EMPLOYMENT_TYPES} />,
          grade: <Text p={p} k="grade" label="Grade / band" placeholder="L3" />,
          probation_months: (
            <Text p={p} k="probation_months" label="Probation (months)" type="number" />
          ),
          probation_status: (
            <Choice p={p} k="probation_status" label="Probation status" empty="Select"
                    options={PROBATION_STATUSES.some((o) => o.value === p.d.probation_status) || !p.d.probation_status
                      ? PROBATION_STATUSES
                      : [...PROBATION_STATUSES, { value: p.d.probation_status, label: p.d.probation_status.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()) }]} />
          ),
          notice_period_days: (
            <Text p={p} k="notice_period_days" label="Notice period (days)" type="number" />
          ),
          bgv_status: <Choice p={p} k="bgv_status" label="Background verification" empty="Not started" options={BGV_STATUSES} />,
  }
}

function attendanceNodes(p: StepProps): Record<string, ReactNode> {
  const { d, lk } = p
  const shift = lk.shifts.find((s) => s.id === d.shift_id)
  return {
        shift_id: (
          <Choice p={p} k="shift_id" label="Shift" empty="No shift — use the work schedule"
                  options={lk.shifts.filter((s) => s.is_active).map((s) => ({
                    value: s.id,
                    label: `${s.name} (${s.start_time}–${s.end_time}${s.is_night_shift ? ', night' : ''})`,
                  }))}
                  hint={shift
                    ? `Effective from the joining date. Late marks count from ${shift.start_time}.`
                    : lk.shifts.length ? undefined : 'No shifts defined yet — add them in Attendance settings.'} />
        ),
        schedule_id: (
          <Choice p={p} k="schedule_id" label="Work schedule" empty="Company default"
                  options={lk.schedules.map((s) => ({ value: s.id, label: `${s.name} (${s.start_time}–${s.end_time})` }))} />
        ),
        attendance_methods: <MethodsSelect p={p} />,
        allowed_ips: d.attendance_methods.includes('manual')
          ? <Text p={p} k="allowed_ips" label="IP address" maxLength={200} placeholder="e.g. 103.65.21.197"
                  hint="The office Wi-Fi’s public IP. Separate several with commas; a range like 10.0.0.0/24 works too." />
          : null,
        work_location: d.attendance_methods.includes('site') ? <WorkLocationSelect p={p} /> : null,
        work_place: <WorkPlaceSelect p={p} />,
  }
}

export function AttendanceStep(p: StepProps) {
  const { d } = p
  const nodes = useFormNodes(p)
  return (
    <>
      <section className="hire-section">
        <header className="hire-section-head">
          <h3>Attendance type</h3>
          <p>How this person is expected to mark attendance. It decides which geofence rule applies to their punches.</p>
        </header>
        <div className="hire-cards" role="radiogroup" aria-label="Attendance type">
          {ATTENDANCE_TYPES.map((t) => (
            <button
              type="button"
              key={t.value}
              role="radio"
              aria-checked={d.attendance_type === t.value}
              className={`hire-card${d.attendance_type === t.value ? ' is-on' : ''}`}
              onClick={() => p.set({
                attendance_type: t.value,
                // Field staff are who "punch from anywhere" exists for; switch it
                // on with the card, and off again if they move away from it.
                can_punch_anywhere: t.value === 'field' ? true
                  : d.attendance_type === 'field' ? false : d.can_punch_anywhere,
              })}
            >
              <span className="hire-card-radio" aria-hidden />
              <span className="hire-card-title">{t.label}</span>
              <span className="hire-card-desc">{t.desc}</span>
            </button>
          ))}
        </div>
      </section>
      <Part p={p} id="attendance-shift" title="Shift and schedule" nodes={nodes} />
    </>
  )
}

function salaryNodes(p: StepProps, earnings: PayComponent[]): Record<string, ReactNode> {
  const { d } = p
  const gross = toPaise(d.gross_monthly)
  return {
    gross_monthly: p.fm('gross_monthly') !== 'hide' && (
      <Field label="Monthly gross (₹)" error={shown(p, 'gross_monthly')} required={p.fm('gross_monthly') === 'mandatory'}
             hint={gross ? `${money(gross * 12)} a year.` : undefined}>
        <input value={d.gross_monthly} type="number" data-spin min={0} step="any" placeholder="50,000"
               onChange={(e) => p.set({
                 gross_monthly: e.target.value,
                 // Pick every earning the first time a figure is typed —
                 // the common case is "the standard structure".
                 salary_components: d.salary_components.length || !e.target.value
                   ? d.salary_components : earnings.map((c) => c.id),
               })} />
      </Field>
    ),
    salary_from: p.fm('salary_from') !== 'hide' && (
      <Field label="Effective from">
        <input type="date" value={d.salary_from || d.joined_on}
               onChange={(e) => p.set({ salary_from: e.target.value })} />
      </Field>
    ),
  }
}

export function PayStep(p: StepProps) {
  const { d, lk, can } = p
  const earnings = useMemo(() => lk.components.filter((c) => c.kind === 'earning' && c.is_active), [lk.components])
  const nodes = useFormNodes(p)
  return (
    <>
      {can.payroll && earnings.length === 0 ? (
        <Locked>
          No pay components are defined yet, so a salary cannot be set here. Set them up in
          Payroll → Pay components, then add this person’s salary from Payroll → Employee Salaries.
        </Locked>
      ) : can.payroll ? (
        <section className="hire-section">
          <header className="hire-section-head">
            <h3>Salary</h3>
            <p>{p.editing
              ? 'Leave blank to keep the current structure. A figure here adds a salary revision.'
              : 'The joining salary structure. Leave blank to set it later in Payroll → Employee Salaries.'}</p>
          </header>
          {p.editing && p.currentSalary && (
            <p className="hire-hint" style={{ margin: '0 0 8px' }}>
              In force now: <b>{money(p.currentSalary.gross_monthly)}</b> a month, since {p.currentSalary.effective_from}. Change the figure to add a revision.
            </p>
          )}
          <div className="hire-grid">
            <Fields p={p} id="pay-salary" nodes={nodes} />
          </div>
          {d.gross_monthly && p.fm('gross_monthly') !== 'hide' && (
            earnings.length ? (
              <div className="hire-components">
                {earnings.map((c) => {
                  const on = d.salary_components.includes(c.id)
                  return (
                    <div className={`hire-component${on ? ' is-on' : ''}`} key={c.id}>
                      <label className="hire-component-pick">
                        <input type="checkbox" checked={on} onChange={() => p.set({
                          salary_components: on
                            ? d.salary_components.filter((x) => x !== c.id)
                            : [...d.salary_components, c.id],
                        })} />
                        <span>
                          <span className="hire-component-name">{c.name}</span>
                          <span className="hire-component-rule">
                            {c.calculation === 'fixed' ? 'Fixed amount'
                              : c.calculation === 'balance' ? 'Balance of gross'
                                : `${(c.rate_bps / 100).toFixed(2).replace(/\.00$/, '')}% of ${c.calculation === 'percent_of_basic' ? 'basic' : 'gross'}`}
                          </span>
                        </span>
                      </label>
                      {on && c.calculation === 'fixed' && (
                        <input className="hire-component-amount" inputMode="decimal" placeholder="₹ per month"
                               value={d.fixed_amounts[c.id] ?? ''}
                               onChange={(e) => p.set({ fixed_amounts: { ...d.fixed_amounts, [c.id]: e.target.value } })} />
                      )}
                    </div>
                  )
                })}
              </div>
            ) : (
              <Locked>No pay components are defined yet. Set them up in Payroll → Pay components first.</Locked>
            )
          )}
        </section>
      ) : (
        <Locked>Salary needs the “See and set salaries” permission. Someone in payroll can add it afterwards.</Locked>
      )}

      {can.people && (
        <>
          <Part p={p} id="pay-statutory" title="Statutory" desc="Encrypted at rest and masked everywhere. Revealing one later is a separate, audited action." nodes={nodes} />
          <Part p={p} id="pay-bank" title="Bank account" desc="Where salary is paid." nodes={nodes} />
        </>
      )}
    </>
  )
}

function statutoryNodes(p: StepProps): Record<string, ReactNode> {
  return {
            pan: (
              <Text p={p} k="pan" label="PAN" upper maxLength={10} placeholder="ABCDE1234F"
                    hint={p.onFile?.pan ? `On file: ${p.onFile.pan}. Type a new one to replace it.` : undefined} />
            ),
            aadhaar: (
              <Text p={p} k="aadhaar" label="Aadhaar" inputMode="numeric" maxLength={14} placeholder="12 digits"
                    hint={p.onFile?.aadhaar ? `On file: ${p.onFile.aadhaar}. Type a new one to replace it.` : undefined} />
            ),
            uan: <Text p={p} k="uan" label="UAN" inputMode="numeric" maxLength={12} />,
            pf_number: <Text p={p} k="pf_number" label="PF number" />,
            esi_number: <Text p={p} k="esi_number" label="ESI number" />,
            lwf_applicable: (
              <Choice p={p} k="lwf_applicable" label="LWF applicable" empty="Select"
                      options={[{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }]} />
            ),
  }
}

function bankNodes(p: StepProps): Record<string, ReactNode> {
  const { d } = p
  return {
            bank_account_name: (
              <Text p={p} k="bank_account_name" label="Account holder name"
                    placeholder={fullName(d) || undefined} />
            ),
            bank_account: (
              <Text p={p} k="bank_account" label="Account number" inputMode="numeric" type="password"
                    hint={p.onFile?.bank_account ? `On file: ${p.onFile.bank_account}. Leave blank to keep it.` : undefined} />
            ),
            bank_account_confirm: <Text p={p} k="bank_account_confirm" label="Confirm account number" inputMode="numeric" />,
            bank_ifsc: <Text p={p} k="bank_ifsc" label="IFSC" upper maxLength={11} placeholder="HDFC0001234" />,
            bank_name: <Text p={p} k="bank_name" label="Bank name" />,
            bank_branch: <Text p={p} k="bank_branch" label="Branch" />,
  }
}

export function AssetsStep(p: StepProps) {
  const [q, setQ] = useState('')
  const [category, setCategory] = useState('')
  if (!p.can.assets) {
    return <Locked>Issuing assets needs the “Manage the asset register” permission.</Locked>
  }
  const available = p.lk.assets.filter((a) => a.status === 'available')
  const categories = [...new Set(available.map((a) => a.category))].sort()
  const needle = q.trim().toLowerCase()
  const rows = available.filter((a) =>
    (!category || a.category === category) &&
    (!needle || [a.asset_tag, a.name, a.brand, a.model_name, a.serial_number]
      .some((v) => (v ?? '').toLowerCase().includes(needle))))
  const picked = p.d.asset_ids
  const toggle = (id: string) => p.set({
    asset_ids: picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id],
  })
  return (
    <section className="hire-section">
      <header className="hire-section-head">
        <h3>Issue company assets</h3>
        <p>Only items currently in stock are listed. Each one is handed over the moment the employee is created.</p>
      </header>
      {p.editing && (
        <div className="hire-held">
          <h4 style={{ margin: '0 0 8px', fontSize: 13 }}>Assigned to this employee now ({(p.heldAssets ?? []).length})</h4>
          {(p.heldAssets ?? []).length === 0 ? (
            <div className="hire-empty">No company assets are assigned to this employee.</div>
          ) : (
            <div className="hire-asset-list">
              {(p.heldAssets ?? []).map((a) => (
                <div key={a.id} className="hire-asset is-on">
                  <span className="hire-asset-tag">{a.asset_tag}</span>
                  <span className="hire-asset-name">
                    {a.name || [a.brand, a.model_name].filter(Boolean).join(' ') || a.category}
                    <span className="hire-asset-meta">
                      {a.category.replace(/_/g, ' ')}{a.serial_number ? ` · SN ${a.serial_number}` : ''}{a.location ? ` · ${a.location}` : ''}
                    </span>
                  </span>
                </div>
              ))}
            </div>
          )}
          <p className="muted-sm" style={{ margin: '8px 0 14px' }}>Return an asset from Asset Management. Issue more from the list below.</p>
        </div>
      )}
      {available.length === 0 ? (
        <Locked>No assets are in stock. Add them to the asset register, or issue them later.</Locked>
      ) : (
        <>
          <div className="hire-toolbar">
            <input type="search" placeholder="Search tag, name, serial…" value={q}
                   onChange={(e) => setQ(e.target.value)} aria-label="Search assets" />
            <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Category">
              <option value="">All categories</option>
              {categories.map((c) => <option key={c} value={c}>{c.replace(/_/g, ' ')}</option>)}
            </select>
            <span className="hire-count">{picked.length} selected</span>
          </div>
          <div className="hire-asset-list">
            {rows.map((a) => {
              const on = picked.includes(a.id)
              return (
                <label key={a.id} className={`hire-asset${on ? ' is-on' : ''}`}>
                  <input type="checkbox" checked={on} onChange={() => toggle(a.id)} />
                  <span className="hire-asset-tag">{a.asset_tag}</span>
                  <span className="hire-asset-name">
                    {a.name || [a.brand, a.model_name].filter(Boolean).join(' ') || a.category}
                    <span className="hire-asset-meta">
                      {a.category.replace(/_/g, ' ')}{a.serial_number ? ` · SN ${a.serial_number}` : ''}
                      {a.location ? ` · ${a.location}` : ''}
                    </span>
                  </span>
                </label>
              )
            })}
            {rows.length === 0 && <div className="hire-empty">Nothing matches.</div>}
          </div>
          {picked.length > 0 && (
            <div className="hire-grid" style={{ marginTop: 16 }}>
              <Field label="Handover note" wide hint="Recorded against each assignment — condition, accessories included.">
                <input value={p.d.asset_note} placeholder="New, with charger and bag"
                       onChange={(e) => p.set({ asset_note: e.target.value })} />
              </Field>
            </div>
          )}
        </>
      )}
    </section>
  )
}

export function DocumentsStep(p: StepProps) {
  if (!p.can.people) {
    return <Locked>Uploading documents to someone else’s record needs the “See and edit HR records” permission.</Locked>
  }
  const docs = p.d.documents
  // A shortcut opens a popup for that kind of document; Add puts it in the list to upload when the employee is saved.
  const [draft, setDraft] = useState<HireDraft['documents'][number] | null>(null)
  const add = (doc_type = 'other') => setDraft({
    key: Math.random().toString(36).slice(2), doc_type, title: '', issued_on: '', expires_on: '', file: null,
  })
  const draftErr = !draft ? '' : !draft.file ? 'Choose a file.' : draft.file.size > 10 * 1024 * 1024 ? 'Larger than 10 MB.'
    : draft.issued_on && draft.expires_on && draft.expires_on < draft.issued_on ? 'Expires before it was issued.' : ''
  const quick = ['offer_letter', 'pan_card', 'aadhaar_card', 'education', 'experience_letter', 'bank_proof']
  return (
    <section className="hire-section">
      <header className="hire-section-head">
        <h3>Documents</h3>
        <p>PDF or image, up to 10 MB each. They land in the employee’s HR record, unverified until someone checks them.</p>
      </header>
      <div className="hire-chips">
        {quick.map((t) => (
          <button type="button" key={t} className="hire-chip" onClick={() => add(t)}>
            + {DOC_TYPES.find((x) => x.value === t)?.label}
          </button>
        ))}
      </div>
      {docs.length === 0 ? (
        <div className="hire-dropzone">
          <p>{p.editing ? 'No new document to upload. Use a shortcut above, or' : 'No documents added. Use a shortcut above, or'}</p>
          <button type="button" className="btn" onClick={() => add('other')}>Add a document</button>
        </div>
      ) : (
        <div className="hire-docs">
          <h4 style={{ margin: '4px 0 6px', fontSize: 13 }}>To upload ({docs.length})</h4>
          {docs.map((doc) => {
            const err = shown(p, `doc_${doc.key}`)
            return (
              <div className={`hire-doc${err ? ' has-error' : ''}`} key={doc.key}>
                <span><b>{DOC_TYPES.find((x) => x.value === doc.doc_type)?.label ?? doc.doc_type}</b>{doc.title ? ` — ${doc.title}` : ''}</span>
                <span className="hire-hint">{doc.file ? doc.file.name : 'No file chosen'}</span>
                <span className="hire-hint">{doc.expires_on ? `Expires ${doc.expires_on}` : doc.issued_on ? `Issued ${doc.issued_on}` : ''}</span>
                <button type="button" className="btn btn-sm btn-ghost" aria-label="Remove document"
                        onClick={() => p.set({ documents: docs.filter((x) => x.key !== doc.key) })}>Remove</button>
                {err && <span className="hire-error hire-doc-error">{err}</span>}
              </div>
            )
          })}
          <button type="button" className="btn btn-sm" onClick={() => add('other')}>+ Add another</button>
        </div>
      )}
      {p.editing && (
        <div className="hire-docs" style={{ marginBottom: 12 }}>
          <h4 style={{ margin: '4px 0 6px', fontSize: 13 }}>On record ({(p.savedDocs ?? []).length})</h4>
          {(p.savedDocs ?? []).length === 0 && <p className="hire-hint">Nothing uploaded yet.</p>}
          {(p.savedDocs ?? []).map((doc) => (
            <div className="hire-doc" key={doc.id}>
              <span><b>{DOC_TYPES.find((x) => x.value === doc.doc_type)?.label ?? doc.doc_type}</b>{doc.title ? ` — ${doc.title}` : ''}</span>
              <span className="hire-hint">{doc.file_name ?? ''}{doc.file_size ? ` · ${Math.max(1, Math.round(doc.file_size / 1024))} KB` : ''}</span>
              <span className="hire-hint">{doc.expires_on ? `Expires ${doc.expires_on}` : doc.issued_on ? `Issued ${doc.issued_on}` : ''}</span>
              <span className="hire-hint">{doc.is_verified ? 'Verified' : 'Unverified'}</span>
              <button type="button" className="btn btn-sm" onClick={() => void download(`/people/documents/${doc.id}/file`, doc.file_name || doc.doc_type)}>View</button>
              {p.removeSavedDoc && (
                <button type="button" className="btn btn-sm btn-ghost"
                        onClick={() => { if (window.confirm('Delete this document from the employee’s record?')) void p.removeSavedDoc!(doc.id) }}>Delete</button>
              )}
            </div>
          ))}
        </div>
      )}
      {draft && (
        <Dialog narrow title="Add a document" subtitle="PDF or image, up to 10 MB. It is uploaded when you save the employee." onClose={() => setDraft(null)}
          footer={<>
            {draftErr && <span className="error">{draftErr}</span>}
            <button className="btn crm-push" type="button" onClick={() => setDraft(null)}>Cancel</button>
            <button className="btn btn-primary" type="button" disabled={Boolean(draftErr)}
                    onClick={() => { p.set({ documents: [...docs, draft] }); setDraft(null) }}>Add document</button>
          </>}>
          <div style={{ display: 'grid', gap: 12, padding: '8px 24px 20px' }}>
            <Field label="Document type">
              <select value={draft.doc_type} onChange={(e) => setDraft({ ...draft, doc_type: e.target.value })} aria-label="Document type">
                {DOC_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
              </select>
            </Field>
            <Field label="Title (optional)">
              <input value={draft.title} placeholder="e.g. Offer letter, Dec 2026" onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
            </Field>
            <Field label="File" required>
              <label className="hire-file">
                <input type="file" accept=".pdf,image/*" onChange={(e) => setDraft({ ...draft, file: e.target.files?.[0] ?? null })} />
                <span>{draft.file ? draft.file.name : 'Choose file…'}</span>
              </label>
            </Field>
            <div className="hire-grid">
              <Field label="Issued on"><input type="date" value={draft.issued_on} onChange={(e) => setDraft({ ...draft, issued_on: e.target.value })} /></Field>
              <Field label="Expires on"><input type="date" value={draft.expires_on} onChange={(e) => setDraft({ ...draft, expires_on: e.target.value })} /></Field>
            </div>
          </div>
        </Dialog>
      )}
    </section>
  )
}

export function AccessStep(p: StepProps) {
  const { d, lk } = p
  const [advanced, setAdvanced] = useState(false)
  const roles = lk.roles.filter((r) => r.base_role !== 'owner')
  const chosen = roles.find((r) => r.id === d.role_id)
  const scope: Record<string, string> = {
    self: 'Only their own records', team: 'Their reporting line',
    department: 'Their whole department', company: 'The whole company',
  }
  const isEmployee = d.role === 'employee'
  return (
    <>
      {p.fm('role_id') !== 'hide' && <section className="hire-section">
        <header className="hire-section-head">
          <h3>Role{p.fm('role_id') === 'mandatory' && <span className="hire-req" aria-hidden>*</span>}</h3>
          <p>Decides what they see and what they can approve. Roles are defined under Employee → Role & Permission.</p>
        </header>
        <div className="hire-cards hire-cards-roles" role="radiogroup" aria-label="Role">
          {roles.map((r) => {
            const count = Object.values(r.permissions).filter(Boolean).length
            return (
              <button type="button" key={r.id} role="radio" aria-checked={d.role_id === r.id}
                      className={`hire-card${d.role_id === r.id ? ' is-on' : ''}`}
                      onClick={() => p.set({ role_id: r.id, role: r.base_role })}>
                <span className="hire-card-radio" aria-hidden />
                <span className="hire-card-title">{r.name}</span>
                <span className="hire-card-desc">
                  {r.description || `${scope[r.data_scope] ?? r.data_scope}.`}
                </span>
                <span className="hire-card-meta">
                  {scope[r.data_scope] ?? r.data_scope} · {count} permission{count === 1 ? '' : 's'}
                </span>
              </button>
            )
          })}
        </div>
        {p.touched && p.errors.role_id && <span className="hire-error">{p.errors.role_id}</span>}
      </section>}

      <section className="hire-section">
        <header className="hire-section-head"><h3>Sign-in</h3></header>
        {p.editing ? (
          <Toggle
            checked={d.is_active}
            onChange={(v) => p.set({ is_active: v })}
            label="Account active"
            desc="Off stops them signing in and stops the desktop agent collecting. Their records stay."
          />
        ) : (
          <Toggle
            checked={d.console_access}
            onChange={(v) => p.set({ console_access: v, password: v ? d.password : '' })}
            label="Can sign in to the web console"
            desc="Off for staff who only run the desktop agent — they use their enrollment key and never sign in."
          />
        )}
        {d.console_access && (
          <div className="hire-grid" style={{ marginTop: 14 }}>
            <Field label={p.editing ? 'New password' : 'Initial password'} error={shown(p, 'password')}
                   hint={p.editing
                     ? 'Leave blank to keep their current password.'
                     : 'At least 8 characters. Share it privately — they can change it later.'}>
              <div className="hire-inline">
                <input type="text" value={d.password} autoComplete="new-password"
                       onChange={(e) => p.set({ password: e.target.value })} />
                <button type="button" className="btn btn-sm" onClick={() => p.set({ password: generatePassword() })}>
                  Generate
                </button>
              </div>
            </Field>
          </div>
        )}
      </section>

      <section className="hire-section">
        <button type="button" className="hire-disclosure" aria-expanded={advanced}
                onClick={() => setAdvanced((v) => !v)}>
          <span>{advanced ? '▾' : '▸'}</span> Per-person restrictions
          <span className="hire-disclosure-note">
            {chosen ? `Narrow what “${chosen.name}” allows, for this person only.` : 'Optional.'}
          </span>
        </button>
        {advanced && (
          <>
            {isEmployee && (
              <p className="hire-hint" style={{ margin: '10px 0' }}>
                At employee level they only ever see their own work, so most of these make no difference.
              </p>
            )}
            <div className="perm-grid">
              {PERMISSIONS.filter((x) => x.key !== 'can_punch_anywhere').map((x) => (
                <label className="perm-row" key={x.key}>
                  <input type="checkbox" checked={d.permissions[x.key]}
                         disabled={isEmployee && !('selfScoped' in x && x.selfScoped)}
                         onChange={(e) => p.set({ permissions: { ...d.permissions, [x.key]: e.target.checked } })} />
                  <span className="perm-body">
                    <span className="perm-label">{x.label}</span>
                    <span className="perm-desc">{x.description}</span>
                  </span>
                </label>
              ))}
            </div>
            <h4 className="hire-subhead">Pages they can open</h4>
            <div className="page-chips">
              {PAGES.map((pg) => {
                const on = !d.hidden_pages.includes(pg.key)
                return (
                  <button type="button" key={pg.key} aria-pressed={on}
                          className={`page-chip${on ? ' page-chip-on' : ''}`}
                          onClick={() => p.set({
                            hidden_pages: on ? [...d.hidden_pages, pg.key] : d.hidden_pages.filter((k) => k !== pg.key),
                          })}>
                    {pg.label}
                  </button>
                )
              })}
            </div>
          </>
        )}
      </section>
    </>
  )
}

function generatePassword(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789'
  const bytes = new Uint32Array(12)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('')
}

/* ---------------------------------------------------------------- review --- */

function Row({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="hire-review-row">
      <dt>{label}</dt>
      <dd>{value || <span className="hire-dim">—</span>}</dd>
    </div>
  )
}

function ReviewCard({ title, step, goTo, errors, children }: {
  title: string; step: StepId; goTo: (s: StepId) => void; errors: number; children: ReactNode
}) {
  return (
    <section className={`hire-review-card${errors ? ' has-error' : ''}`}>
      <header>
        <h4>{title}</h4>
        {errors > 0 && <span className="hire-badge-bad">{errors} to fix</span>}
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => goTo(step)}>Edit</button>
      </header>
      <dl>{children}</dl>
    </section>
  )
}

const fmt = (iso: string) =>
  iso ? new Date(iso + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : ''

export function ReviewStep(p: StepProps & { allErrors: Record<StepId, Errors> }) {
  const { d, lk, can, goTo, allErrors } = p
  const name = (list: Array<{ id: string; name?: string; full_name?: string }>, id: string) => {
    const x = list.find((r) => r.id === id)
    return x ? (x.name ?? x.full_name ?? '') : ''
  }
  const label = (opts: Array<{ value: string; label: string }>, v: string) => opts.find((o) => o.value === v)?.label ?? v
  const n = (s: StepId) => Object.keys(allErrors[s]).length
  const gross = toPaise(d.gross_monthly)
  const templates = lk.templates.filter((t) => t.is_active !== false)
  return (
    <>
      <div className="hire-review-grid">
        <ReviewCard title="Basic details" step="basic" goTo={goTo} errors={n('basic')}>
          <Row label="Name" value={fullName(d)} />
          <Row label="Work email" value={d.email} />
          <Row label="Mobile" value={d.phone} />
          <Row label="Category" value={lk.categories.find((c) => c.id === d.employee_category_id)?.name ?? ''} />
          <Row label="Employee ID" value={d.employee_code} />
          <Row label="Joining" value={fmt(d.joined_on)} />
          <Row label="Status" value={d.status === 'active' ? 'Active' : d.status === 'inactive' ? 'Inactive' : 'Pre-joining'} />
        </ReviewCard>
        <ReviewCard title="Employment" step="basic" goTo={goTo} errors={0}>
          <Row label="Department" value={name(lk.departments, d.department_id)} />
          <Row label="Designation" value={name(lk.designations, d.designation_id)} />
          <Row label="Reports to" value={name(lk.people, d.manager_id)} />
          {d.project_id && <Row label="Project" value={<ProjectName id={d.project_id} />} />}
          {d.po_number && <Row label="PO Number" value={d.po_number} />}
          {d.so_number && <Row label="SO Number" value={d.so_number} />}
          <Row label="Type" value={label(EMPLOYMENT_TYPES, d.employment_type)} />
          <Row label="Probation" value={d.probation_months && d.probation_months !== '0' ? `${d.probation_months} months` : 'None'} />
          <Row label="Probation status" value={label(PROBATION_STATUSES, d.probation_status)} />
          <Row label="Notice" value={d.notice_period_days ? `${d.notice_period_days} days` : ''} />
        </ReviewCard>
        <ReviewCard title="Attendance" step="attendance" goTo={goTo} errors={n('attendance')}>
          <Row label="Type" value={label(ATTENDANCE_TYPES, d.attendance_type)} />
          <Row label="Methods" value={d.attendance_methods.length ? d.attendance_methods.map((v) => label(ATTENDANCE_METHODS, v)).join(', ') : 'Any'} />
          {d.attendance_methods.includes('manual') && d.allowed_ips && <Row label="IP address" value={d.allowed_ips} />}
          {d.attendance_methods.includes('site') && <Row label="Attendance Branch" value={d.work_location} />}
          <Row label="Work location" value={d.work_place} />
          <Row label="Shift" value={name(lk.shifts, d.shift_id)} />
          <Row label="Schedule" value={name(lk.schedules, d.schedule_id) || 'Company default'} />
        </ReviewCard>
        <ReviewCard title="Personal & address" step="personal" goTo={goTo} errors={n('personal') + n('address')}>
          <Row label="Date of birth" value={fmt(d.date_of_birth)} />
          <Row label="Gender" value={d.gender === 'undisclosed' ? 'Prefer not to say' : d.gender.charAt(0).toUpperCase() + d.gender.slice(1)} />
          <Row label="Disability" value={d.disability_status === 'yes' ? `Yes${d.disability_type ? ` · ${d.disability_type}` : ''}` : d.disability_status === 'no' ? 'No' : ''} />
          <Row label="Personal email" value={d.personal_email} />
          <Row label="Emergency" value={d.emergency_name ? `${d.emergency_name}${d.emergency_phone ? ` · ${d.emergency_phone}` : ''}` : ''} />
          <Row label="City" value={[d.current_city, d.current_state].filter(Boolean).join(', ')} />
        </ReviewCard>
        <ReviewCard title="Salary & statutory" step="pay" goTo={goTo} errors={n('pay')}>
          <Row label="Monthly gross" value={can.payroll && gross ? money(gross) : can.payroll ? 'Set later' : 'No permission'} />
          <Row label="PAN" value={d.pan ? `••••••${d.pan.slice(-4)}` : ''} />
          <Row label="Aadhaar" value={d.aadhaar ? `•••• ${d.aadhaar.replace(/\s/g, '').slice(-4)}` : ''} />
          <Row label="Bank" value={d.bank_account ? `${d.bank_name || d.bank_ifsc} ••${d.bank_account.slice(-4)}` : ''} />
        </ReviewCard>
        <ReviewCard title="Access, assets & documents" step="access" goTo={goTo} errors={n('access') + n('documents')}>
          <Row label="Role" value={name(lk.roles, d.role_id)} />
          {p.editing ? (
            <>
              <Row label="Account" value={d.is_active ? 'Active' : 'Deactivated'} />
              <Row label="Password" value={d.password ? 'New password set' : 'Unchanged'} />
            </>
          ) : (
            <Row label="Console sign-in" value={d.console_access ? (d.password ? 'Yes, password set' : 'Yes — set a password later') : 'Agent only'} />
          )}
          <Row label="Assets" value={d.asset_ids.length ? `${d.asset_ids.length} to issue` : ''} />
          <Row label="Documents" value={d.documents.length ? `${d.documents.length} to upload` : ''} />
        </ReviewCard>
      </div>

      {can.onboarding && (
        <section className="hire-section">
          <Toggle
            checked={d.start_onboarding}
            onChange={(v) => p.set({ start_onboarding: v })}
            label="Start an onboarding checklist"
            desc="IT setup, induction, document collection — tracked under Onboarding with owners and due dates."
          />
          {d.start_onboarding && (
            <div className="hire-grid" style={{ marginTop: 14 }}>
              <Field label="Checklist template" hint="Automatic picks the template set up for their department.">
                <select value={d.onboarding_template_id}
                        onChange={(e) => p.set({ onboarding_template_id: e.target.value })}>
                  <option value="">Automatic</option>
                  {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
              </Field>
            </div>
          )}
        </section>
      )}
    </>
  )
}

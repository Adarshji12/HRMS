/**
 * Add Employee — the whole hire in one place.
 *
 * A page rather than the card that used to unfold above the roster: ten
 * sections do not fit in a card, and HR filling in a new joiner's bank details
 * should not have the full employee table scrolling underneath them.
 *
 * Sections can be visited in any order from the left rail. Only Basic details
 * and Role are required to create the account; everything else is optional at
 * this point and editable afterwards from the HR record, which is what lets an
 * administrator add somebody before their PAN card has arrived.
 *
 * Submission is a sequence, not a transaction — see hireModel.ts for why. The
 * progress screen shows every call, and a failed one can be retried without
 * re-creating the account.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { EmployeeCategory } from '../../EmployeeCategories'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { api } from '../../../../lib/api'
import { useAuth, isOwner } from '../../../../lib/auth'
import { toPaise } from '../../../../lib/format'
import { useQuery } from '../../../../lib/useQuery'
import type { Department, Designation, EmployeeDocument, EmployeeProfile, PayComponent, SalaryStructure, Team, User, WorkSchedule } from '../../../../lib/types'
import type { OrgRole } from '../../roles/Roles'
import type { Asset } from '../../assets/assetLib'
import type { HrSettings } from '../../HRMSSettings'
import { ErrorNote, Loading } from '../../../../components/ui'
import { Dialog } from '../../../crm/parts'
import { FieldSettings, useFieldModes } from '../../../../components/ViewSettings'
import { HIRE_FIELDS, HIRE_SECTIONS, HIRE_MOVE_GROUPS, applyFieldModes, errorsWhereShown } from './hireFields'
import {
  PROBATION_STATUSES, STEPS, addMonths, changed, compact, countErrors, draftFromEmployee, emptyDraft, fullName, suggestCode, validate,
  type HireDraft, type OnFile, type StepId,
} from './hireModel'
import {
  AccessStep, AddressStep, AssetsStep, AttendanceStep, BasicStep, DocumentsStep,
  PayStep, PersonalStep, ReviewStep,
  type Capabilities, type Lookups, type OnboardingTemplate, type Shift, type StepProps,
} from './HireSteps'
import '../../../../styles/org.css'
import '../../../../styles/hire.css'
import '../../../../styles/crm.css'

/* Optional lookups resolve to [] on failure: a company with no payroll access
   should still be able to hire, and the step that needed the list explains. */
const soft = <T,>(p: Promise<T[]>) => p.catch(() => [] as T[])

type TaskState = 'pending' | 'running' | 'done' | 'failed' | 'skipped'
interface Task {
  id: string
  label: string
  state: TaskState
  error?: string
  run: (userId: string) => Promise<unknown>
}

/** What an edit starts from: the account, its HR record and its current shift. */
interface EditSource {
  profile: EmployeeProfile | null
  shiftId: string
  docs: EmployeeDocument[]
  structure: SalaryStructure | null
  /** Company assets this person holds now. */
  held: Asset[]
}

/**
 * The same ten steps also edit an existing employee, on its own page at
 * /employees/:userId/edit (EditEmployee below). The draft is filled from what is on
 * file, and saving sends each module only the fields that changed — the
 * account, the HR record, employment terms — plus whatever was added: a new
 * shift, a salary revision, assets, documents.
 */
/** The sections the Edit dialog shows. */
const DIALOG_STEPS: StepId[] = ['basic']


const probationLabel = (v: string) => PROBATION_STATUSES.find((o) => o.value === v)?.label ?? v

export default function AddEmployee() {
  return <HireForm />
}

/** /employees/:userId/edit — Add employee's ten steps, filled from the record.
 *  Keyed by the id so moving between two people's edit pages starts fresh. */
export function EditEmployee() {
  const { userId = '' } = useParams()
  return <HireForm key={userId} editId={userId} />
}

/** Opened as a dialog rather than a page: closes instead of navigating. */
export interface HireDialog {
  onClose: () => void
  onSaved: () => void
}

export function HireForm({ editId, dialog }: { editId?: string; dialog?: HireDialog }) {
  const { user } = useAuth()
  const navigate = useNavigate()
  const editing = !!editId
  const close = () => (dialog ? dialog.onClose() : navigate('/employees'))

  const can: Capabilities = {
    people: user?.can_manage_people !== false,
    payroll: isOwner(user) || user?.can_manage_payroll === true,
    assets: user?.can_manage_assets !== false,
    // An onboarding checklist belongs to a hire, not to an edit.
    onboarding: !editing && user?.can_manage_onboarding !== false,
  }

  const lookups = useQuery<Lookups>('hire-lookups', async () => {
    const [teams, departments, designations, schedules, people, roles, shifts, components, assets, templates, categories] =
      await Promise.all([
        api.get<Team[]>('/org/teams'),
        api.get<Department[]>('/org/departments'),
        api.get<Designation[]>('/org/designations'),
        soft(api.get<WorkSchedule[]>('/org/schedules')),
        api.get<User[]>('/admin/employees'),
        api.get<OrgRole[]>('/roles'),
        soft(api.get<Shift[]>('/attendance/shifts')),
        can.payroll ? soft(api.get<PayComponent[]>('/payroll/components?active_only=true')) : Promise.resolve([]),
        can.assets ? soft(api.get<Asset[]>('/assets?status=available')) : Promise.resolve([]),
        can.onboarding ? soft(api.get<OnboardingTemplate[]>('/onboarding/templates')) : Promise.resolve([]),
        soft(api.get<EmployeeCategory[]>('/hr/employee-categories')),
      ])
    return { teams, departments, designations, schedules, people, roles, shifts, components, assets, templates, categories: categories as EmployeeCategory[] }
  })

  const source = useQuery<EditSource | null>(`hire-edit-${editId ?? ''}`, async () => {
    if (!editId) return null
    const [profile, shifts, docs, structures, held] = await Promise.all([
      can.people ? api.get<EmployeeProfile>(`/people/${editId}`).catch(() => null) : Promise.resolve(null),
      soft(api.get<Array<{ shift_id: string }>>(`/attendance/shift-assignments?user_id=${editId}&current_only=true`)),
      can.people ? soft(api.get<EmployeeDocument[]>(`/people/${editId}/documents`)) : Promise.resolve([] as EmployeeDocument[]),
      can.payroll ? soft(api.get<SalaryStructure[]>(`/payroll/${editId}`)) : Promise.resolve([] as SalaryStructure[]),
      can.assets ? soft(api.get<Asset[]>(`/assets?holder_user_id=${editId}`)) : Promise.resolve([] as Asset[]),
    ])
    const structure = (structures as SalaryStructure[]).find((s) => s.is_current || s.effective_to === null) ?? null
    return { profile, shiftId: shifts[0]?.shift_id ?? '', docs: docs as EmployeeDocument[], structure, held: (held as Asset[]).filter((a) => a.status !== 'available') }
  })

  const [d, setD] = useState<HireDraft>(emptyDraft)
  // What the edit started from, to send only what changed.
  const [original, setOriginal] = useState<HireDraft | null>(null)
  const employee = editing ? lookups.data?.people.find((p) => p.id === editId) : undefined
  const [removedDocs, setRemovedDocs] = useState<Set<string>>(() => new Set())
  const savedDocs = (source.data?.docs ?? []).filter((x) => !removedDocs.has(x.id))
  const removeSavedDoc = async (id: string) => {
    await api.del(`/people/documents/${id}`)
    setRemovedDocs((s) => new Set(s).add(id))
  }
  const onFile: OnFile | undefined = source.data?.profile ? {
    pan: source.data.profile.has_pan ? source.data.profile.pan_masked : null,
    aadhaar: source.data.profile.has_aadhaar ? source.data.profile.aadhaar_masked : null,
    bank_account: source.data.profile.has_bank_account ? source.data.profile.bank_account_masked : null,
  } : undefined
  const [step, setStep] = useState<StepId>('basic')
  const [visited, setVisited] = useState<Set<StepId>>(() => new Set())
  const [dirty, setDirty] = useState(false)
  const set = useCallback((patch: Partial<HireDraft>) => {
    setD((prev) => ({ ...prev, ...patch }))
    setDirty(true)
  }, [])

  // HR Settings → General: the employee ID series and the default probation
  // and notice. Soft — without it the form falls back to its own defaults.
  const hrSettings = useQuery<HrSettings | null>('hire-hr-settings', () =>
    api.get<HrSettings>('/hr/settings').catch(() => null))

  // Defaults that depend on the lookups: the next employee code, and the
  // built-in Employee role — the right answer for most hires.
  const seeded = useRef(false)
  useEffect(() => {
    if (!editing || seeded.current || !employee || source.data === undefined || hrSettings.loading) return
    seeded.current = true
    const draft = draftFromEmployee(employee, source.data?.profile ?? null, source.data?.shiftId ?? '')
    const cur = source.data?.structure
    if (cur) {
      // Show what is in force. Saving without touching it adds no revision.
      draft.gross_monthly = String(cur.gross_monthly / 100)
      draft.salary_components = cur.components.map((c) => c.component_id)
      draft.fixed_amounts = Object.fromEntries(cur.components.filter((c) => c.calculation === 'fixed').map((c) => [c.component_id, String(c.amount / 100)]))
    }
    setOriginal(draft)
    // An employee added before IDs were issued gets the next one offered, so the box is never empty.
    // Only the form carries it: the saved record still has none, so Save writes it.
    const offered = draft.employee_code
      || hrSettings.data?.next_code
      || suggestCode((lookups.data?.people ?? []).map((x) => x.employee_code))
    setD(offered === draft.employee_code ? draft : { ...draft, employee_code: offered })
  }, [editing, employee, source.data, hrSettings.loading])
  useEffect(() => {
    if (editing || seeded.current || !lookups.data || hrSettings.loading) return
    seeded.current = true
    const lk = lookups.data
    const hs = hrSettings.data
    const base = lk.roles.find((r) => r.base_role === 'employee' && r.is_builtin)
      ?? lk.roles.find((r) => r.base_role === 'employee')
    const defaultSchedule = lk.schedules.find((s) => s.is_default)
    setD((prev) => ({
      ...prev,
      ...(hs ? {
        probation_months: String(hs.default_probation_months),
        notice_period_days: String(hs.default_notice_days),
      } : {}),
      employee_code: prev.employee_code || hs?.next_code || suggestCode(lk.people.map((p) => p.employee_code)),
      role_id: prev.role_id || base?.id || '',
      role: prev.role_id ? prev.role : base?.base_role ?? 'employee',
      schedule_id: prev.schedule_id || defaultSchedule?.id || '',
    }))
  }, [lookups.data, hrSettings.loading, hrSettings.data])

  // After "Add another", the refetched series fills the emptied code field.
  // Keyed on the data, not the field, so clearing the field by hand (which
  // also means "mint one") does not get overwritten.
  useEffect(() => {
    const next = hrSettings.data?.next_code
    if (!editing && seeded.current && next) setD((prev) => (prev.employee_code ? prev : { ...prev, employee_code: next }))
  }, [hrSettings.data])

  // A category mints from its own series, so the ID shown follows the category
  // picked. Seeded with the default category on a new hire.
  useEffect(() => {
    if (editing || !lookups.data) return
    const cats = lookups.data.categories
    setD((prev) => {
      const id = prev.employee_category_id || (!dirty ? cats.find((c) => c.is_default && c.is_active)?.id ?? '' : '')
      const cat = cats.find((c) => c.id === id)
      if (!cat) {
        // General: back to the general series from HR Settings.
        const general = hrSettings.data?.next_code
        const code = general ?? prev.employee_code
        if (prev.employee_category_id === id && prev.employee_code === code) return prev
        return { ...prev, employee_category_id: id, employee_code: code }
      }
      if (prev.employee_category_id === id && prev.employee_code === cat.next_code) return prev
      return { ...prev, employee_category_id: id, employee_code: cat.next_code }
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d.employee_category_id, lookups.data, hrSettings.data, editing])

  // A half-typed hire is twenty minutes of somebody's work.
  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  /* What this person has chosen to show, require or hide on the form. */
  const fields = useFieldModes('employee-form', HIRE_FIELDS, HIRE_MOVE_GROUPS)
  const fieldMode = fields.mode
  const errors = useMemo(() => {
    const e = validate(d)
    // Somebody created before named roles holds none; an edit need not force one.
    if (editing && !original?.role_id && !d.role_id) delete e.access.role_id
    // Likewise a joining date that was never recorded.
    if (editing && !original?.joined_on && !d.joined_on) delete e.basic.joined_on
    const excuse: string[] = []
    if (editing && !original?.role_id) excuse.push('role_id')
    if (editing && !original?.joined_on) excuse.push('joined_on')
    const r = applyFieldModes(e, d, fieldMode, {
      people: can.people,
      salary: can.payroll && !!lookups.data?.components.some((c) => c.kind === 'earning' && c.is_active),
      excuse,
    })
    // The address is filled in on the Personal details step, and employment on
    // Basic details, so their errors are counted there.
    // A field moved to another step (form Settings → Arrange) is counted where it is drawn.
    return errorsWhereShown({
      ...r,
      basic: { ...r.basic, ...r.job }, job: {},
      personal: { ...r.personal, ...r.address }, address: {},
    }, fields.sections)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d, editing, original, fields.modes, JSON.stringify(fields.sections), can.people, can.payroll, lookups.data])
  const settingsButton = (
    <FieldSettings defs={HIRE_FIELDS} sections={HIRE_SECTIONS} modes={fields.modes} order={fields.order}
                   moveGroups={HIRE_MOVE_GROUPS} placed={fields.sections}
                   onSave={fields.save} onReset={fields.reset} />
  )
  const index = STEPS.findIndex((s) => s.id === step)
  const required = countErrors(errors.basic) + countErrors(errors.access)
  const total = STEPS.reduce((n, s) => n + countErrors(errors[s.id]), 0)

  const bodyRef = useRef<HTMLDivElement>(null)
  const goTo = (next: StepId) => {
    setVisited((v) => new Set(v).add(step))
    setStep(next)
    bodyRef.current?.scrollTo({ top: 0 })
    window.scrollTo({ top: 0 })
  }
  const next = () => {
    setVisited((v) => new Set(v).add(step))
    if (countErrors(errors[step])) return
    if (index < STEPS.length - 1) goTo(STEPS[index + 1].id)
  }

  /* ------------------------------------------------------------ submit --- */

  const [tasks, setTasks] = useState<Task[] | null>(null)
  const [createdId, setCreatedId] = useState<string | null>(null)
  const [fatal, setFatal] = useState<string | null>(null)
  const [running, setRunning] = useState(false)

  type Add = (id: string, label: string, run: Task['run']) => void

  /** Salary, assets and documents: added the same way on a hire and an edit. */
  function extras(add: Add, salaryFrom: string, reason: string) {
    const gross = toPaise(d.gross_monthly)
    const salaryTouched = !editing || !original || d.gross_monthly !== original.gross_monthly
      || JSON.stringify([...d.salary_components].sort()) !== JSON.stringify([...original.salary_components].sort())
      || JSON.stringify(d.fixed_amounts) !== JSON.stringify(original.fixed_amounts)
    if (can.payroll && gross && d.salary_components.length && salaryTouched) {
      add('salary', reason === 'Joining salary' ? 'Joining salary structure' : 'Salary revision', (id) => api.post(`/payroll/${id}`, {
        effective_from: salaryFrom,
        gross_monthly: gross,
        components: d.salary_components.map((cid) => {
          const c = lookups.data?.components.find((x) => x.id === cid)
          return {
            component_id: cid,
            amount: c?.calculation === 'fixed' ? toPaise(d.fixed_amounts[cid] ?? '') : null,
          }
        }),
        reason,
      }))
    }

    if (can.assets) {
      for (const assetId of d.asset_ids) {
        const a = lookups.data?.assets.find((x) => x.id === assetId)
        add(`asset-${assetId}`, `Issue ${a?.asset_tag ?? 'asset'}${a?.name ? ` — ${a.name}` : ''}`,
          (id) => api.post('/assets/assign', {
            asset_id: assetId, user_id: id, assigned_condition_note: d.asset_note.trim() || null,
          }))
      }
    }

    if (can.people) {
      for (const doc of d.documents) {
        if (!doc.file) continue
        const file = doc.file
        add(`doc-${doc.key}`, `Upload ${doc.title || file.name}`, (id) => {
          const form = new FormData()
          form.append('meta', JSON.stringify(compact({
            doc_type: doc.doc_type, title: doc.title.trim(), issued_on: doc.issued_on, expires_on: doc.expires_on,
          })))
          form.append('file', file)
          return api.upload(`/people/${id}/documents`, form)
        })
      }
    }
  }

  /** An edit: each module gets only the fields that changed. */
  function planEdit(o: HireDraft): Task[] {
    const t: Task[] = []
    const add: Add = (id, label, run) => t.push({ id, label, state: 'pending', run })
    const today = new Date().toISOString().slice(0, 10)

    const account: Record<string, unknown> = changed(o, d, [
      'phone', 'employee_code', 'employee_category_id', 'joined_on', 'status', 'timezone', 'department_id', 'designation_id',
      'team_id', 'manager_id', 'schedule_id', 'can_punch_anywhere', 'hidden_pages', 'is_active',
    ])
    if (fullName(d) !== fullName(o)) account.full_name = fullName(d)
    if (d.role_id !== o.role_id && d.role_id) account.role_id = d.role_id
    for (const [key, on] of Object.entries(d.permissions)) {
      if (on !== o.permissions[key as keyof typeof o.permissions]) account[key] = on
    }
    if (d.password) account.password = d.password
    if (Object.keys(account).length) {
      add('account', 'Account, placement & access', (id) => api.patch(`/admin/employees/${id}`, account))
    }

    if (can.people) {
      // "Same as current" is stored as a copy, so compare the copy.
      const eff: HireDraft = d.permanent_same ? {
        ...d, permanent_address: d.current_address, permanent_city: d.current_city,
        permanent_state: d.current_state, permanent_postal_code: d.current_postal_code,
        permanent_country: d.current_country,
      } : { ...d }
      if (eff.disability_status !== 'yes') eff.disability_type = ''
      const personal: Record<string, unknown> = changed(o, eff, [
        'date_of_birth', 'gender', 'marital_status', 'blood_group', 'nationality', 'father_name',
        'disability_status', 'disability_type', 'personal_email', 'alternate_phone', 'emergency_name', 'emergency_relationship', 'emergency_phone',
        'current_address', 'current_city', 'current_state', 'current_postal_code', 'current_country',
        'permanent_address', 'permanent_city', 'permanent_state', 'permanent_postal_code', 'permanent_country',
        'uan', 'pf_number', 'esi_number', 'bank_name', 'bank_branch', 'bank_ifsc', 'bank_account_name',
      ])
      // Held masked, so the inputs start empty: only a typed value replaces one.
      if (d.pan) personal.pan = d.pan
      if (d.aadhaar) personal.aadhaar = d.aadhaar.replace(/\s/g, '')
      if (d.bank_account) personal.bank_account = d.bank_account
      // LWF is a yes / no / follow-company choice, sent as true / false / null.
      if (o.lwf_applicable !== d.lwf_applicable) personal.lwf_applicable = d.lwf_applicable === 'yes' ? true : d.lwf_applicable === 'no' ? false : null
      if (Object.keys(personal).length) {
        add('personal', 'Personal, address, statutory & bank details', (id) => api.patch(`/people/${id}`, personal))
      }

      const employment: Record<string, unknown> = changed(o, d, [
        'employment_type', 'work_location', 'work_place', 'project_id', 'po_number', 'so_number', 'grade', 'attendance_type', 'bgv_status',
      ])
      if (employment.project_id === '') employment.project_id = null
      if (d.attendance_methods.join(',') !== o.attendance_methods.join(',')) employment.attendance_methods = d.attendance_methods.join(',')
      if (d.allowed_ips.trim() !== o.allowed_ips.trim()) employment.allowed_ips = d.allowed_ips.trim()
      for (const k of ['probation_months', 'notice_period_days'] as const) {
        if (d[k] !== o[k]) employment[k] = d[k] === '' ? null : Number(d[k])
      }
      const months = Number(d.probation_months || 0)
      if ((d.probation_months !== o.probation_months || d.joined_on !== o.joined_on) && months > 0 && d.joined_on) {
        employment.probation_end_on = addMonths(d.joined_on, months)
      }
      if (Object.keys(employment).length) {
        add('employment', 'Employment terms & attendance type', (id) => api.patch(`/people/${id}/employment`, employment))
      }
      if (d.probation_status && d.probation_status !== o.probation_status) {
        add('probation', `Probation status: ${probationLabel(d.probation_status)}`, (id) => api.post(`/people/${id}/confirmation`, {
          status: d.probation_status, note: 'Changed on the employee form.',
          ...(d.probation_status === 'confirmed' && d.joined_on ? { effective_on: d.joined_on } : {}),
        }))
      }
    }

    if (d.shift_id && d.shift_id !== o.shift_id) {
      const shift = lookups.data?.shifts.find((x) => x.id === d.shift_id)
      add('shift', `Shift: ${shift?.name ?? 'assigned'} from today`, (id) => api.post('/attendance/shift-assignments', {
        user_id: id, shift_id: d.shift_id, effective_from: today,
      }))
    }

    extras(add, d.salary_from || today, 'Salary revision')
    return t
  }

  function plan(): Task[] {
    const t: Task[] = []
    const add: Add = (id, label, run) => t.push({ id, label, state: 'pending', run })

    const personal = can.people ? compact({
      date_of_birth: d.date_of_birth, gender: d.gender, marital_status: d.marital_status,
      blood_group: d.blood_group, nationality: d.nationality.trim(), father_name: d.father_name.trim(),
      disability_status: d.disability_status,
      disability_type: d.disability_status === 'yes' ? d.disability_type.trim() : '',
      personal_email: d.personal_email.trim(), alternate_phone: d.alternate_phone.trim(),
      emergency_name: d.emergency_name.trim(), emergency_relationship: d.emergency_relationship,
      emergency_phone: d.emergency_phone.trim(),
      current_address: d.current_address.trim(), current_city: d.current_city.trim(),
      current_state: d.current_state.trim(), current_postal_code: d.current_postal_code.trim(),
      current_country: d.current_address || d.current_city ? d.current_country : '',
      ...(d.permanent_same
        ? d.current_address || d.current_city ? {
          permanent_address: d.current_address.trim(), permanent_city: d.current_city.trim(),
          permanent_state: d.current_state.trim(), permanent_postal_code: d.current_postal_code.trim(),
          permanent_country: d.current_country,
        } : {}
        : {
          permanent_address: d.permanent_address.trim(), permanent_city: d.permanent_city.trim(),
          permanent_state: d.permanent_state.trim(), permanent_postal_code: d.permanent_postal_code.trim(),
          permanent_country: d.permanent_address || d.permanent_city ? d.permanent_country : '',
        }),
      pan: d.pan, aadhaar: d.aadhaar.replace(/\s/g, ''), uan: d.uan, pf_number: d.pf_number.trim(),
      esi_number: d.esi_number.trim(),
      lwf_applicable: d.lwf_applicable === 'yes' ? true : d.lwf_applicable === 'no' ? false : undefined,
      bank_name: d.bank_name.trim(), bank_branch: d.bank_branch.trim(), bank_ifsc: d.bank_ifsc,
      bank_account: d.bank_account,
      bank_account_name: d.bank_account ? (d.bank_account_name.trim() || fullName(d)) : '',
    }) : {}
    if (Object.keys(personal).length) {
      add('personal', 'Personal, address, statutory & bank details', (id) => api.patch(`/people/${id}`, personal))
    }

    if (can.people) {
      const months = Number(d.probation_months || 0)
      const employment = compact({
        employment_type: d.employment_type, work_location: d.work_location.trim(), work_place: d.work_place.trim(),
        project_id: d.project_id, po_number: d.po_number.trim(), so_number: d.so_number.trim(), grade: d.grade.trim(),
        attendance_type: d.attendance_type,
        attendance_methods: d.attendance_methods.join(','),
        allowed_ips: d.attendance_methods.includes('manual') ? d.allowed_ips.trim() : '',
        probation_months: d.probation_months === '' ? '' : months,
        probation_end_on: months > 0 && d.joined_on ? addMonths(d.joined_on, months) : '',
        notice_period_days: d.notice_period_days === '' ? '' : Number(d.notice_period_days),
        bgv_status: d.bgv_status,
      })
      add('employment', 'Employment terms & attendance type', (id) => api.patch(`/people/${id}/employment`, employment))
      const standing = d.probation_status || (months > 0 ? 'probation' : '')
      if (standing) {
        add('probation', standing === 'probation' && months > 0
          ? `Probation of ${months} month${months === 1 ? '' : 's'}`
          : `Probation status: ${probationLabel(standing)}`,
          (id) => api.post(`/people/${id}/confirmation`, {
            status: standing, note: 'Set at hire.',
            ...(standing === 'confirmed' && d.joined_on ? { effective_on: d.joined_on } : {}),
          }))
      }
    }

    if (d.shift_id) {
      const shift = lookups.data?.shifts.find((s) => s.id === d.shift_id)
      add('shift', `Shift: ${shift?.name ?? 'assigned'}`, (id) => api.post('/attendance/shift-assignments', {
        user_id: id, shift_id: d.shift_id, effective_from: d.joined_on,
      }))
    }

    extras(add, d.salary_from || d.joined_on, 'Joining salary')

    if (can.onboarding && d.start_onboarding) {
      add('onboarding', 'Onboarding checklist', (id) => api.post('/onboarding/instances', {
        user_id: id, template_id: d.onboarding_template_id || null, joining_date: d.joined_on,
      }))
    }
    return t
  }

  async function runTasks(list: Task[], userId: string) {
    setRunning(true)
    const out = [...list]
    for (let i = 0; i < out.length; i++) {
      if (out[i].state === 'done' || out[i].state === 'skipped') continue
      out[i] = { ...out[i], state: 'running', error: undefined }
      setTasks([...out])
      try {
        await out[i].run(userId)
        out[i] = { ...out[i], state: 'done' }
      } catch (err) {
        out[i] = { ...out[i], state: 'failed', error: err instanceof Error ? err.message : String(err) }
      }
      setTasks([...out])
    }
    setRunning(false)
  }

  async function save() {
    setVisited(new Set(STEPS.map((x) => x.id)))
    // The dialog shows only the basic details, so only those can stop a save:
    // a gap in a section that is not on screen would block it with nothing
    // visible to fix.
    if (dialog ? DIALOG_STEPS.some((id) => countErrors(errors[id])) : total) {
      // The dialog shows every section at once, so bring the first error into view.
      if (dialog) {
        setTimeout(() => document.querySelector('.hire-edit .has-error')?.scrollIntoView({ block: 'center' }), 0)
        return
      }
      const first = STEPS.find((x) => countErrors(errors[x.id]))
      if (first) setStep(first.id)
      return
    }
    if (!editId || !original) return
    setFatal(null)
    const list = planEdit(original)
    if (!list.length) { close(); return }
    setDirty(false)
    setCreatedId(editId)
    setTasks(list)
    await runTasks(list, editId)
  }

  async function create() {
    setVisited(new Set(STEPS.map((s) => s.id)))
    if (total) {
      const first = STEPS.find((s) => countErrors(errors[s.id]))
      if (first) setStep(first.id)
      return
    }
    setFatal(null)
    setRunning(true)
    try {
      const created = await api.post<User>('/admin/employees', {
        full_name: fullName(d),
        email: d.email.trim().toLowerCase(),
        phone: d.phone.trim() || null,
        // With a category the server mints from that category's series.
        employee_code: d.employee_category_id ? null : d.employee_code.trim() || null,
        employee_category_id: d.employee_category_id || null,
        joined_on: d.joined_on || null,
        status: d.status,
        timezone: d.timezone.trim() || 'UTC',
        role: d.role,
        role_id: d.role_id || null,
        department_id: d.department_id || null,
        designation_id: d.designation_id || null,
        team_id: d.team_id || null,
        manager_id: d.manager_id || null,
        schedule_id: d.schedule_id || null,
        password: d.console_access && d.password ? d.password : null,
        ...d.permissions,
        can_punch_anywhere: d.can_punch_anywhere,
        hidden_pages: d.hidden_pages,
      })
      setDirty(false)
      setCreatedId(created.id)
      const list = plan()
      setTasks(list)
      await runTasks(list, created.id)
    } catch (err) {
      setFatal(err instanceof Error ? err.message : 'Could not create the employee.')
      setRunning(false)
    }
  }

  /* ------------------------------------------------------------ render --- */

  // In the dialog a clean save just closes it; only a failure stays on screen.
  const savedClean = !!dialog && !!tasks && !running && tasks.every((t) => t.state === 'done')
  useEffect(() => {
    if (!savedClean || !dialog) return
    dialog.onSaved()
    dialog.onClose()
  }, [savedClean])

  const tryClose = () => {
    if (!dirty || window.confirm('Discard your changes?')) dialog?.onClose()
  }
  // The page renders bare. The dialog is the CRM's (Edit customer's) shell —
  // its styles are scoped under .crm, so the wrapper carries it here.
  const frame = (body: ReactNode, footer?: ReactNode) => dialog ? (
    <div className="crm">
      <Dialog title={`Edit ${employee?.full_name ?? 'employee'}`} subtitle={employee?.email}
              onClose={tryClose} footer={footer} wide>
        <div className="hire hire-edit">{body}</div>
      </Dialog>
    </div>
  ) : body

  if (lookups.error) return frame(<ErrorNote>{lookups.error}</ErrorNote>)
  if (!lookups.data) return frame(<Loading label="Preparing the form…" />)
  if (editing && !employee) return frame(<ErrorNote>That employee was not found.</ErrorNote>)
  if (editing && !original) return frame(<Loading label="Loading their record…" />)

  if (createdId && tasks) {
    if (savedClean) return null
    return frame(<Progress name={fullName(d)} userId={createdId} tasks={tasks} running={running} editing={editing}
                     onClose={dialog ? () => { dialog.onSaved(); dialog.onClose() } : undefined}
                     retry={() => runTasks(tasks, createdId)}
                     another={() => {
                       const hs = hrSettings.data
                       setD({ ...emptyDraft(), role_id: d.role_id, role: d.role,
                         employee_category_id: d.employee_category_id,
                         ...(hs ? {
                           probation_months: String(hs.default_probation_months),
                           notice_period_days: String(hs.default_notice_days),
                         } : {}),
                         // With HR settings the server has moved its counter
                         // on; the refetch below fills the code back in.
                         employee_code: hs ? ''
                           : suggestCode([...lookups.data!.people.map((p) => p.employee_code), d.employee_code]) })
                       setTasks(null); setCreatedId(null); setVisited(new Set()); setStep('basic')
                       lookups.reload()
                       hrSettings.reload()
                     }} />)
  }

  const props: StepProps = {
    d, set, errors: errors[step], lk: lookups.data, can, touched: visited.has(step), goTo,
    editing, onFile, fm: fieldMode, orderOf: fields.orderOf,
    original, savedDocs, removeSavedDoc, currentSalary: source.data?.structure ?? null, heldAssets: source.data?.held ?? [],
  }
  const current = STEPS[index]
  const stepLabel = (s: (typeof STEPS)[number]) => (editing && s.id === 'review' ? 'Review & save' : s.label)
  const submit = editing ? save : create
  const submitLabel = editing ? (running ? 'Saving…' : 'Save changes') : (running ? 'Creating…' : 'Create employee')

  // Edit from the Employees list: just the basic details — name, work
  // contact, joining. The rest of the record is edited from the HR record.
  if (dialog) {
    return frame(
      <>
        {fatal && <ErrorNote>{fatal}</ErrorNote>}
        <div className="lf-settings">{settingsButton}</div>
        {STEPS.filter((x) => DIALOG_STEPS.includes(x.id)).map((x) => (
          <div key={x.id} className="hire-edit-step">
            <StepBody id={x.id} p={{ ...props, errors: errors[x.id], touched: visited.has(x.id) }} />
          </div>
        ))}
      </>,
      <>
        <button type="button" className="btn" onClick={tryClose}>Cancel</button>
        <button type="button" className="btn btn-primary" disabled={running} onClick={save}>{submitLabel}</button>
      </>,
    )
  }

  const form = (
    <>
      <div className="hire-top">
        <div className="hire-top-text">
          <nav className="hire-crumbs" aria-label="Breadcrumb">
            <Link to="/employees">Employees</Link> <span aria-hidden>/</span> <span>{editing ? employee?.full_name : 'New employee'}</span>
          </nav>
          <h1 className="hire-title">{editing ? 'Edit employee' : 'Add employee'}</h1>
          <p className="hire-sub">
            Only basic details and a role are needed to create the account. Everything else can be filled now or later from the HR record.
          </p>
        </div>
        <div className="hire-top-side">
          <div className="hire-meter" aria-label="Progress">
            <div className="hire-meter-row">
              <span>Sections reviewed</span>
              <strong>{Math.min(visited.size + (visited.has(step) ? 0 : 1), STEPS.length)} / {STEPS.length}</strong>
            </div>
            <div className="hire-meter-bar">
              <span style={{ width: `${(Math.min(visited.size + (visited.has(step) ? 0 : 1), STEPS.length) / STEPS.length) * 100}%` }} />
            </div>
            <span className={`hire-ready${required ? '' : ' is-ok'}`}>
              {required ? `${required} required field${required === 1 ? '' : 's'} left` : editing ? 'Ready to save' : 'Ready to create'}
            </span>
          </div>
        <div className="hire-top-actions">
          {settingsButton}
          <button type="button" className="btn" onClick={() => {
            if (!dirty || window.confirm(editing
              ? 'Discard your changes?'
              : 'Discard this employee? What you have entered will be lost.')) close()
          }}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={running || required > 0} onClick={submit}
                  title={required ? 'Fill basic details and choose a role first' : undefined}>
            {submitLabel}
          </button>
        </div>
        </div>
      </div>

      {fatal && <div style={{ marginBottom: 16 }}><ErrorNote>{fatal}</ErrorNote></div>}

      <div className="hire-layout">
        <nav className="hire-rail" aria-label="Sections">
          <ol className="hire-steps">
            {STEPS.map((s, i) => {
              const n = countErrors(errors[s.id])
              const seen = visited.has(s.id)
              const state = s.id === step ? 'current' : seen && n ? 'error' : seen ? 'done' : 'todo'
              return (
                <li key={s.id} className={`is-${state}`}>
                  <button type="button" className={`hire-step is-${state}`} onClick={() => goTo(s.id)}
                          aria-current={s.id === step ? 'step' : undefined} title={s.hint}>
                    <span className="hire-step-dot" aria-hidden>
                      {state === 'done' ? '✓' : state === 'error' ? '!' : i + 1}
                    </span>
                    <span className="hire-step-text">
                      <span className="hire-step-label">{stepLabel(s)}</span>
                      {s.optional && <span className="hire-optional">Optional</span>}
                    </span>
                  </button>
                </li>
              )
            })}
          </ol>
        </nav>

        <div className="hire-main card" ref={bodyRef}>
          <header className="hire-main-head">
            <div className="hire-main-title">
              <span className="hire-step-count">
                Step {index + 1} of {STEPS.length}
                {current.optional && <span className="hire-optional-tag">Optional</span>}
              </span>
              <h2>{stepLabel(current)}</h2>
              <p className="hire-main-hint">{current.hint}</p>
            </div>
            <HeaderCard d={d} lk={lookups.data} />
          </header>

          <div className="hire-body">
            {step === 'review'
              ? <ReviewStep {...props} allErrors={errors} touched />
              : <StepBody id={step} p={props} />}
          </div>

          <footer className="hire-foot">
            <button type="button" className="btn" disabled={index === 0}
                    onClick={() => goTo(STEPS[index - 1].id)}>Back</button>
            <span className="hire-foot-note">
              {visited.has(step) && countErrors(errors[step])
                ? `${countErrors(errors[step])} field${countErrors(errors[step]) === 1 ? '' : 's'} need attention`
                : current.optional && !editing ? 'You can skip this section.' : ''}
            </span>
            {step === 'review' ? (
              <button type="button" className="btn btn-primary" disabled={running} onClick={submit}>
                {submitLabel}
              </button>
            ) : (
              <button type="button" className="btn btn-primary" onClick={next}>
                {editing ? 'Next' : current.optional && isBlank(step, d) ? 'Skip' : 'Save & continue'}
              </button>
            )}
          </footer>
        </div>
      </div>
    </>
  )
  return <div className="hire hire-page">{form}</div>
}

/** One step's fields. The review step takes more than StepProps and is rendered by the caller. */
function StepBody({ id, p }: { id: StepId; p: StepProps }) {
  switch (id) {
    case 'basic': return <BasicStep {...p} />
    case 'personal': return <><PersonalStep {...p} />{p.can.people && <AddressStep {...p} />}</>
    case 'attendance': return <AttendanceStep {...p} />
    case 'pay': return <PayStep {...p} />
    case 'assets': return <AssetsStep {...p} />
    case 'documents': return <DocumentsStep {...p} />
    case 'access': return <AccessStep {...p} />
    default: return null
  }
}

function isBlank(step: StepId, d: HireDraft): boolean {
  const empty = emptyDraft()
  const keys: Record<string, Array<keyof HireDraft>> = {
    personal: ['date_of_birth', 'gender', 'marital_status', 'blood_group', 'father_name', 'disability_status', 'personal_email',
      'alternate_phone', 'emergency_name', 'emergency_phone', 'current_address', 'current_city', 'current_state', 'current_postal_code',
      'permanent_address', 'permanent_city'],
    pay: ['gross_monthly', 'pan', 'aadhaar', 'uan', 'pf_number', 'esi_number', 'lwf_applicable', 'bank_account', 'bank_ifsc'],
    assets: ['asset_ids'],
    documents: ['documents'],
  }
  return (keys[step] ?? []).every((k) => JSON.stringify(d[k]) === JSON.stringify(empty[k]))
}

/** The live preview in the step header — who is being created, as they will appear. */
function HeaderCard({ d, lk }: { d: HireDraft; lk: Lookups }) {
  const name = fullName(d)
  const initials = name.split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase()
  const designation = lk.designations.find((x) => x.id === d.designation_id)?.name
  const department = lk.departments.find((x) => x.id === d.department_id)?.name
  return (
    <div className="hire-preview">
      <span className="hire-avatar" aria-hidden>{initials || '?'}</span>
      <div className="hire-preview-body">
        <strong>{name || 'New employee'}</strong>
        <span>{[designation, department].filter(Boolean).join(' · ') || d.email || 'Details appear here as you type'}</span>
        {d.employee_code && <span className="hire-code">{d.employee_code}</span>}
      </div>
    </div>
  )
}

function Progress({
  name, userId, tasks, running, editing, onClose, retry, another,
}: {
  name: string
  userId: string
  tasks: Task[]
  running: boolean
  editing: boolean
  /** In a dialog: one Close in place of the links away. */
  onClose?: () => void
  retry: () => void
  another: () => void
}) {
  const failed = tasks.filter((t) => t.state === 'failed').length
  const done = !running
  return (
    <div className="hire hire-done">
      <div className="card hire-result">
        <div className={`hire-result-icon${done && !failed ? ' is-ok' : failed ? ' is-warn' : ''}`} aria-hidden>
          {done ? (failed ? '!' : '✓') : '…'}
        </div>
        <h1 className="page-title">
          {editing
            ? !done ? `Saving ${name}…` : failed ? `${failed} change${failed === 1 ? '' : 's'} could not be saved` : `${name} is updated`
            : !done ? `Setting up ${name}…` : failed ? `${name} was created — ${failed} step${failed === 1 ? '' : 's'} need attention` : `${name} is set up`}
        </h1>
        <p className="page-sub">
          {!done ? 'Applying each section through the module that owns it.'
            : failed ? (editing
              ? 'Everything else was saved. Retry the failed steps, or change them later from the HR record.'
              : 'The account exists. Retry the failed steps, or finish them later from the HR record.')
              : editing ? 'Every change has been saved.' : 'The account, HR record and everything you entered have been saved.'}
        </p>

        <ul className="hire-tasks">
          {!editing && <li className="hire-task is-done"><span className="hire-task-dot">✓</span><span>Account &amp; organisation placement</span></li>}
          {tasks.map((t) => (
            <li key={t.id} className={`hire-task is-${t.state}`}>
              <span className="hire-task-dot">
                {t.state === 'done' ? '✓' : t.state === 'failed' ? '✕' : t.state === 'running' ? '' : '·'}
              </span>
              <span>
                {t.label}
                {t.error && <span className="hire-task-error">{t.error}</span>}
              </span>
            </li>
          ))}
        </ul>

        {done && (
          <div className="hire-result-actions">
            {failed > 0 && <button type="button" className="btn btn-primary" onClick={retry}>Retry failed</button>}
            {onClose ? <button type="button" className="btn" onClick={onClose}>Close</button> : <>
            <Link className={`btn${failed ? '' : ' btn-primary'}`} to={`/people/${userId}`}>Open HR record</Link>
            {!editing && <button type="button" className="btn" onClick={another}>Add another</button>}
            <Link className="btn btn-ghost" to="/employees">Back to employees</Link>
            </>}
          </div>
        )}
      </div>
    </div>
  )
}

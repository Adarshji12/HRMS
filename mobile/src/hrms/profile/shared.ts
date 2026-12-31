/* Types, option lists and validation rules for My Profile — copied from the desktop
 * (admin/src/pages/hrms/people/MyProfile.tsx, EmployeeDocuments.tsx) and the server schema
 * (server/app/schemas/corehr.py). */

export interface Profile {
  user_id: string
  full_name: string | null; email: string | null; employee_code: string | null; joined_on: string | null
  designation: string | null; employee_category: string | null; department: string | null; team: string | null
  manager_name: string | null; status: string | null
  date_of_birth: string | null; gender: string | null; marital_status: string | null; blood_group: string | null
  nationality: string | null; father_name: string | null; disability_status: string | null; disability_type: string | null
  personal_email: string | null; alternate_phone: string | null
  current_address: string | null; current_city: string | null; current_district: string | null; current_state: string | null
  current_postal_code: string | null; current_country: string | null
  permanent_address: string | null; permanent_city: string | null; permanent_district: string | null; permanent_state: string | null
  permanent_postal_code: string | null; permanent_country: string | null
  emergency_name: string | null; emergency_relationship: string | null; emergency_phone: string | null
  pan_masked: string | null; aadhaar_masked: string | null; uan: string | null; pf_number: string | null; esi_number: string | null
  lwf_applicable: boolean | null
  has_pan: boolean; has_aadhaar: boolean; has_bank_account: boolean
  bank_name: string | null; bank_branch: string | null; bank_ifsc: string | null; bank_account_masked: string | null; bank_account_name: string | null
  employment_type: string | null; work_location: string | null; work_place: string | null; project_id: string | null; project_name: string | null; po_number: string | null; so_number: string | null; attendance_type: string | null; attendance_methods: string | null
  allowed_ips: string | null; grade: string | null; probation_months: number | null; notice_period_days: number | null
  probation_end_on: string | null; confirmation_status: string; confirmed_on: string | null; confirmation_note: string | null
  bgv_status: string | null; bgv_completed_on: string | null; bgv_agency: string | null; bgv_note: string | null
  updated_by_name: string | null; updated_at: string | null
  can_edit_personal: boolean; can_edit_employment: boolean; can_reveal: boolean
}

export interface EmpDoc {
  id: string; user_id: string; doc_type: string; title: string | null; file_name: string | null; content_type: string | null
  file_size: number; issued_on: string | null; expires_on: string | null; is_verified: boolean; verified_at: string | null
  note: string | null; created_at: string; uploaded_by_name: string | null; verified_by_name: string | null
  days_to_expiry: number | null
}

export const PROFILE_FIELDS = [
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

export const GENDERS = ['female', 'male', 'other', 'undisclosed']
export const MARITAL = ['single', 'married', 'separated', 'divorced', 'widowed', 'other']
export const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']
export const RELATIONSHIPS = ['Spouse', 'Father', 'Mother', 'Son', 'Daughter', 'Brother', 'Sister', 'Friend', 'Other']
export const ATTENDANCE = ['office', 'hybrid', 'remote', 'field']
export const EMPLOYMENT = ['full_time', 'part_time', 'contract', 'intern', 'consultant', 'onroll', 'trainee']
export const CONFIRMATION = ['not_applicable', 'probation', 'confirmed', 'extended', 'terminated']
export const DOC_TYPES = [
  'pan_card', 'aadhaar_card', 'passport', 'visa', 'offer_letter', 'contract',
  'degree_certificate', 'experience_letter', 'bank_proof', 'policy_ack', 'other',
]
/** Files the system filed itself (Form 16, issued letter, payslip, onboarding) — the desktop's own profile leaves them out. */
export const SYSTEM_FILED = /^(form16|issued_letter|payslip|onboarding_document):/

export const ADDRESS_PARTS = ['address', 'country', 'state', 'district', 'city', 'postal_code'] as const
export type AddressPart = (typeof ADDRESS_PARTS)[number]

export function title(value: string | null | undefined): string {
  if (!value) return ''
  return value.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())
}
/** Options for a fixed list, keeping a stored value that is not in the list so it never blanks. */
export function opts(list: string[], current?: string, label: (v: string) => string = title) {
  const out = list.map((v) => ({ value: v, label: label(v) }))
  if (current && !list.includes(current)) out.unshift({ value: current, label: current })
  return out
}
export function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
export function expiry(doc: EmpDoc): { text: string; tone: 'bad' | 'warn' | 'mute' } | null {
  if (doc.days_to_expiry === null) return null
  if (doc.days_to_expiry < 0) return { text: `Expired ${-doc.days_to_expiry}d ago`, tone: 'bad' }
  if (doc.days_to_expiry <= 30) return { text: `Expires in ${doc.days_to_expiry}d`, tone: 'warn' }
  return { text: `Expires ${doc.expires_on}`, tone: 'mute' }
}
export function completeness(p: Profile): { filled: number; total: number; pct: number } {
  const rec = p as unknown as Record<string, unknown>
  const filled = PROFILE_FIELDS.filter((k) => rec[k] !== null && rec[k] !== undefined && rec[k] !== '').length
  return { filled, total: PROFILE_FIELDS.length, pct: Math.round((filled / PROFILE_FIELDS.length) * 100) }
}

/* ------------------------------------------------------------ validation -- */
export const phoneErr = (v: string) => (v !== '' && v.length !== 10 ? `Enter all 10 digits (${v.length} so far).` : '')
export const isIndia = (country: string) => country === '' || country === 'IN'
export const pinErr = (v: string, country: string) =>
  v !== '' && isIndia(country) && !/^\d{6}$/.test(v) ? `Enter all 6 digits (${v.length} so far).` : ''
export const emailErr = (v: string) => (v.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim()) ? 'Enter a valid email address.' : '')
export const digits = (v: string, n: number) => v.replace(/\D/g, '').slice(0, n)

export interface StatDraft {
  pan: string; aadhaar: string; uan: string; pf_number: string; esi_number: string; lwf_applicable: string
  bank_name: string; bank_branch: string; bank_ifsc: string; bank_account: string; bank_account_name: string
}
export function statErrors(d: StatDraft) {
  return {
    pan: d.pan && !/^[A-Z]{5}\d{4}[A-Z]$/.test(d.pan) ? 'PAN is 5 letters, 4 digits and 1 letter, e.g. ABCDE1234F.' : '',
    aadhaar: d.aadhaar && !/^[2-9]\d{11}$/.test(d.aadhaar) ? `Aadhaar is 12 digits and does not start with 0 or 1 (${d.aadhaar.length} so far).` : '',
    uan: d.uan && !/^\d{12}$/.test(d.uan) ? `UAN is 12 digits (${d.uan.length} so far).` : '',
    pf_number: d.pf_number && !/^[A-Z0-9][A-Z0-9/-]{4,29}$/.test(d.pf_number) ? 'PF number is 5 to 30 letters, digits, / or -.' : '',
    esi_number: d.esi_number && !/^\d{17}$/.test(d.esi_number) ? `ESI number is 17 digits (${d.esi_number.length} so far).` : '',
    bank_name: d.bank_name && d.bank_name.trim().length < 2 ? 'Enter the bank name.' : '',
    bank_ifsc: d.bank_ifsc && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(d.bank_ifsc) ? 'IFSC is 11 characters: 4 letters, a 0, then 6 letters or digits, e.g. HDFC0001234.' : '',
    bank_account: d.bank_account && !/^\d{9,18}$/.test(d.bank_account) ? `Account number is 9 to 18 digits (${d.bank_account.length} so far).` : '',
    bank_account_name: d.bank_account_name && !/^[A-Za-z][A-Za-z .'-]{1,79}$/.test(d.bank_account_name.trim()) ? 'Use letters only for the account holder name.' : '',
  }
}

/** Only the keys that changed, with blanks sent as null (the server reads null as "cleared"). */
export function changed<T extends object>(draft: T, base: T): Record<string, unknown> {
  const a = draft as Record<string, unknown>, b = base as Record<string, unknown>
  const out: Record<string, unknown> = {}
  for (const k of Object.keys(a)) if (a[k] !== b[k]) out[k] = a[k] === '' ? null : a[k]
  return out
}
/** Throws the first validation message, so FormScreen shows it at the top. */
export function firstError(errs: Record<string, string>) {
  const m = Object.values(errs).find(Boolean)
  if (m) throw new Error(m)
}

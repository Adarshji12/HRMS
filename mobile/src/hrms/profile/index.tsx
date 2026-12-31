import { useEffect, useState } from 'react'
import { api, errText, type User } from '../../api'
import { Badge, Bar, IconBtn, KV, Section, type Tone } from '../../kit'
import { useNav } from '../../nav'
import { ErrorBox, Spinner, fmtDate, fmtDateTime, useLoad } from '../../ui'
import { DocumentsSection } from './documents'
import { ConfirmationForm, EmploymentForm, PersonalForm, StatutoryForm } from './forms'
import { completeness, title, type Profile } from './shared'
import './profile.css'

export default function MyProfile({ user }: { user: User }) {
  const { push } = useNav()
  const prof = useLoad(() => api.get<Profile>('/people/me'), [user.id])
  const [version, setVersion] = useState(0)
  const reload = () => { void prof.reload(); setVersion((v) => v + 1) }
  const p = prof.data

  return (
    <>
      <Bar title="My Profile" right={<IconBtn icon="refresh" label="Refresh" onClick={reload} />} />
      {prof.loading && !p ? <Spinner />
        : prof.error && !p ? <main className="list"><ErrorBox text={prof.error} retry={reload} /></main>
        : p ? (
          <main className="list pf">
            {prof.error && <ErrorBox text={prof.error} retry={reload} />}
            <Hero p={p} />
            <Personal p={p} onEdit={p.can_edit_personal ? () => push(<PersonalForm profile={p} onDone={reload} />) : undefined} />
            <Statutory p={p} onEdit={p.can_edit_personal ? () => push(<StatutoryForm profile={p} onDone={reload} />) : undefined} />
            <Employment p={p}
              onEdit={p.can_edit_employment ? () => push(<EmploymentForm profile={p} onDone={reload} />) : undefined}
              onConfirm={p.can_edit_employment ? () => push(<ConfirmationForm profile={p} onDone={reload} />) : undefined} />
            <DocumentsSection userId={p.user_id} canManage={p.can_edit_employment} version={version} />
            {p.updated_by_name && (
              <small className="muted pf-foot">Last updated by {p.updated_by_name}{p.updated_at ? ` on ${fmtDateTime(p.updated_at)}` : ''}</small>
            )}
          </main>
        ) : null}
    </>
  )
}

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || '?'

function confirmTone(status: string): Tone {
  return status === 'confirmed' ? 'good' : status === 'terminated' ? 'bad' : status === 'not_applicable' ? 'mute' : 'warn'
}
function confirmText(p: Profile) {
  return `${title(p.confirmation_status)}${p.confirmation_status === 'confirmed' && p.confirmed_on ? ` · ${fmtDate(p.confirmed_on)}`
    : p.probation_end_on && p.confirmation_status !== 'confirmed' ? ` · ends ${fmtDate(p.probation_end_on)}` : ''}`
}

function Hero({ p }: { p: Profile }) {
  const name = p.full_name || p.email || 'Unnamed record'
  const c = completeness(p)
  return (
    <div className="card pf-hero">
      <div className="pf-id">
        <span className="pf-av">{initials(name)}</span>
        <div className="pf-who">
          <b className="pf-name">{name}</b>
          <span className="muted">{[p.designation, p.department].filter(Boolean).join(' · ') || p.email}</span>
          <span className="pf-tags">
            <Badge tone="info">{p.employee_code || 'ID not assigned'}</Badge>
            {p.employee_category && <Badge>{p.employee_category}</Badge>}
            <Badge tone={confirmTone(p.confirmation_status)}>{confirmText(p)}</Badge>
          </span>
        </div>
      </div>
      <div className="pf-meter">
        <div className="between"><span className="muted">Record complete</span><b>{c.pct}%</b></div>
        <div className="pf-bar"><i style={{ width: `${c.pct}%` }} /></div>
        <small className="muted">{c.filled} of {c.total} fields on file</small>
      </div>
    </div>
  )
}

const EditLink = ({ onClick, label = 'Edit' }: { onClick?: () => void; label?: string }) =>
  onClick ? <button className="link" onClick={onClick}>{label}</button> : null

function addressLine(p: Profile, side: 'current' | 'permanent') {
  const r = p as unknown as Record<string, string | null>
  return [r[`${side}_city`], r[`${side}_district`], r[`${side}_state`], r[`${side}_postal_code`], r[`${side}_country`]].filter(Boolean).join(', ')
}

function Personal({ p, onEdit }: { p: Profile; onEdit?: () => void }) {
  const sameAddr = (['address', 'city', 'district', 'state', 'postal_code', 'country'] as const).every((k) => {
    const r = p as unknown as Record<string, string | null>
    return (r[`permanent_${k}`] ?? '') === '' || r[`permanent_${k}`] === r[`current_${k}`]
  })
  return (
    <>
      <Section title="Personal details" right={<EditLink onClick={onEdit} />}>
        <KV label="Date of birth" value={p.date_of_birth ? fmtDate(p.date_of_birth) : ''} />
        <KV label="Gender" value={title(p.gender)} />
        <KV label="Marital status" value={title(p.marital_status)} />
        <KV label="Blood group" value={p.blood_group} />
        <KV label="Nationality" value={p.nationality} />
        <KV label="Father’s / spouse’s name" value={p.father_name} />
        <KV label="Disability" value={title(p.disability_status)} />
        {p.disability_status === 'yes' && <KV label="Disability type" value={p.disability_type} />}
      </Section>
      <Section title="Contact">
        <KV label="Work email" value={p.email} href={p.email ? `mailto:${p.email}` : undefined} />
        <KV label="Personal email" value={p.personal_email} href={p.personal_email ? `mailto:${p.personal_email}` : undefined} />
        <KV label="Alternate phone" value={p.alternate_phone} href={p.alternate_phone ? `tel:${p.alternate_phone}` : undefined} />
      </Section>
      <Section title="Address">
        <KV label="Current address" value={p.current_address} />
        <KV label="Current city / state" value={addressLine(p, 'current')} />
        {sameAddr && (p.permanent_address || p.current_address)
          ? <KV label="Permanent address" value="Same as current" />
          : <>
              <KV label="Permanent address" value={p.permanent_address} />
              <KV label="Permanent city / state" value={addressLine(p, 'permanent')} />
            </>}
      </Section>
      <Section title="Emergency contact">
        <KV label="Name" value={p.emergency_name} />
        <KV label="Relationship" value={p.emergency_relationship} />
        <KV label="Phone" value={p.emergency_phone} href={p.emergency_phone ? `tel:${p.emergency_phone}` : undefined} />
      </Section>
    </>
  )
}

/** A masked statutory number with a deliberate Reveal (a POST that writes an audit row — never on load). */
function Secret({ label, userId, field, masked, present, canReveal }: { label: string; userId: string; field: string; masked: string | null; present: boolean; canReveal: boolean }) {
  const [shown, setShown] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { setShown(null) }, [masked])
  async function reveal() {
    setBusy(true); setErr(null)
    try { setShown((await api.post<{ field: string; value: string }>(`/people/${userId}/reveal/${field}`)).value) }
    catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  return (
    <>
      <div className="kv"><span>{label}</span>
        <b className="pf-secret">
          {present ? (shown ?? masked ?? 'On file') : 'Not on file'}
          {present && canReveal && !shown && <button className="link" disabled={busy} onClick={() => void reveal()}>{busy ? '…' : 'Reveal'}</button>}
        </b>
      </div>
      {err && <small className="fe">{err}</small>}
    </>
  )
}

function Statutory({ p, onEdit }: { p: Profile; onEdit?: () => void }) {
  return (
    <>
      <Section title="Statutory" right={<EditLink onClick={onEdit} />}>
        <Secret label="PAN" userId={p.user_id} field="pan" masked={p.pan_masked} present={p.has_pan} canReveal={p.can_reveal} />
        <Secret label="Aadhaar" userId={p.user_id} field="aadhaar" masked={p.aadhaar_masked} present={p.has_aadhaar} canReveal={p.can_reveal} />
        <KV label="UAN" value={p.uan} />
        <KV label="PF number" value={p.pf_number} />
        <KV label="ESI number" value={p.esi_number} />
        <KV label="LWF applicable" value={p.lwf_applicable === true ? 'Yes' : p.lwf_applicable === false ? 'No' : ''} />
      </Section>
      <Section title="Bank details" right={<EditLink onClick={onEdit} />}>
        <KV label="Bank" value={p.bank_name} />
        <KV label="Branch" value={p.bank_branch} />
        <KV label="IFSC" value={p.bank_ifsc} />
        <Secret label="Account number" userId={p.user_id} field="bank_account" masked={p.bank_account_masked} present={p.has_bank_account} canReveal={p.can_reveal} />
        <KV label="Account holder" value={p.bank_account_name} />
      </Section>
    </>
  )
}

function Employment({ p, onEdit, onConfirm }: { p: Profile; onEdit?: () => void; onConfirm?: () => void }) {
  return (
    <Section title="Employment" right={<EditLink onClick={onEdit} />}>
      <KV label="Employee ID" value={p.employee_code} />
      <KV label="Designation" value={p.designation} />
      <KV label="Department" value={p.department} />
      <KV label="Team" value={p.team} />
      <KV label="Reporting manager" value={p.manager_name} />
      <KV label="Category" value={p.employee_category} />
      <KV label="Status" value={title(p.status)} />
      <KV label="Joined on" value={p.joined_on ? fmtDate(p.joined_on) : ''} />
      <KV label="Employment type" value={title(p.employment_type)} />
      <KV label="Attendance Branch" value={p.work_location} />
      <KV label="Work location" value={p.work_place} />
      <KV label="Project" value={p.project_name} />
      <KV label="PO Number" value={p.po_number} />
      <KV label="SO Number" value={p.so_number} />
      <KV label="Attendance type" value={title(p.attendance_type)} />
      <KV label="Grade / band" value={p.grade} />
      <KV label="Probation (months)" value={p.probation_months ?? ''} />
      <KV label="Notice period (days)" value={p.notice_period_days ?? ''} />
      <KV label="Probation ends" value={p.probation_end_on ? fmtDate(p.probation_end_on) : ''} />
      <KV label="Confirmation" value={<span className="pf-inline">{confirmText(p)}<EditLink onClick={onConfirm} label="Record" /></span>} />
      {p.confirmation_note && <KV label="Confirmation note" value={p.confirmation_note} />}
      <KV label="Background check" value={p.bgv_status} />
      <KV label="BGV agency" value={p.bgv_agency} />
      <KV label="Checked on" value={p.bgv_completed_on ? fmtDate(p.bgv_completed_on) : ''} />
    </Section>
  )
}

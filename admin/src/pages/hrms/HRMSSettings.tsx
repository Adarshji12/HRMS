/* HR Settings — every HRMS setting on one page, a tab per area.
 *
 * General is this page's own form (employee ID format, defaults and warning
 * windows, stored at /hr/settings). The other tabs are the settings screens
 * each module already has — Attendance, Leave, Approvals, Payroll, Expenses,
 * Notifications — mounted here so HR configures everything from one place.
 * The same screens stay reachable at their old /settings/* addresses.
 *
 * The tab is in the URL (?tab=leave) so a link can open the right one.
 */

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import '../../styles/hrsettings.css'
import { api } from '../../lib/api'
import { useQuery } from '../../lib/useQuery'
import { canAdminister, useAuth } from '../../lib/auth'
import { ErrorNote, Loading } from '../../components/ui'
import { IconBriefcase, IconStar, IconBuilding, IconCheck, IconClock, IconGear, IconPin, IconReturn, IconSheet } from '../../components/Icons'
import DepartmentMaster from '../masters/DepartmentMaster'
import DesignationMaster from '../masters/DesignationMaster'
import BranchMaster from '../masters/BranchMaster'
import LocationMaster from '../masters/LocationMaster'
import AttendanceSettings from './attendance/AttendanceSettings'
import LeavePolicyTab from './leave/LeavePolicyTab'
import ApprovalRules from './workflow/ApprovalRules'
import { SalesTarget } from './payroll/PayrollTab'
import StatutorySettings from './payroll/StatutorySettings'
import ExpenseSettings from './expenses/ExpenseSettings'
import type { EmployeeCategory } from './EmployeeCategories'
import { Dialog } from '../crm/parts'
import '../../styles/crm.css'

export interface HrSettings {
  emp_code_prefix: string
  emp_code_separator: string
  emp_code_digits: number
  emp_code_next: number
  default_probation_months: number
  default_notice_days: number
  probation_warn_days: number
  document_warn_days: number
  birthday_lookahead_days: number
  next_code: string
}

type TabKey = 'general' | 'organisation' | 'attendance' | 'leave' | 'approvals' | 'payroll' | 'sales' | 'expenses'

const TABS: Array<{ key: TabKey; label: string; icon: ReactNode; admin: boolean }> = [
  { key: 'general', label: 'General', icon: <IconGear size={15} />, admin: false },
//   { key: 'organisation', label: 'Organisation', icon: <IconBuilding size={15} />, admin: true },
  { key: 'attendance', label: 'Attendance', icon: <IconClock size={15} />, admin: true },
  { key: 'leave', label: 'Leave', icon: <IconReturn size={15} />, admin: true },
  { key: 'approvals', label: 'Approvals', icon: <IconCheck size={15} />, admin: true },
  { key: 'payroll', label: 'Payroll', icon: <IconSheet size={15} />, admin: true },
  { key: 'sales', label: 'Sales Target', icon: <IconStar size={15} />, admin: true },
//   { key: 'expenses', label: 'Expenses', icon: <IconCard size={15} />, admin: true },
]

export default function HRMSSettings() {
  const { user } = useAuth()
  const admin = canAdminister(user)
  const [params, setParams] = useSearchParams()
  const tabs = TABS.filter((t) => admin || !t.admin)
  const asked = params.get('tab') as TabKey | null
  const tab: TabKey = tabs.some((t) => t.key === asked) ? asked! : 'general'

  return (
    <div className="hs">
      <nav className="hs-tabs" role="tablist" aria-label="HR settings">
        {tabs.map((t) => (
          <button
            key={t.key}
            role="tab"
            type="button"
            aria-selected={tab === t.key}
            className={`hs-tab${tab === t.key ? ' is-on' : ''}`}
            onClick={() => setParams(t.key === 'general' ? {} : { tab: t.key }, { replace: true })}
          >
            {t.icon}
            {t.label}
          </button>
        ))}
      </nav>

      <div className="hs-panel" role="tabpanel">
        {tab === 'general' && <GeneralTab editable={admin} />}
        {tab === 'organisation' && <OrganisationTab />}
        {tab === 'attendance' && <AttendanceSettings embedded />}
        {tab === 'leave' && <LeavePolicyTab />}
        {tab === 'approvals' && <ApprovalRules />}
        {tab === 'payroll' && <StatutorySettings embedded />}
        {tab === 'sales' && <div className="hs-org"><SalesTarget /></div>}
        {tab === 'expenses' && <ExpenseSettings />}
      </div>
    </div>
  )
}

/* ---------------------------------------------------------- organisation --- */

type OrgSub = 'department' | 'designation' | 'branch' | 'location'

/** The four organisation masters, listed here so the people who set HR up find them
 *  beside the rest of its settings. They are created and edited only in Master (each
 *  list has a Manage in Master button), and every picker elsewhere
 *  (Add employee, hierarchy, reports) offers what is listed. A location is the
 *  same record as Attendance → Locations, with a branch and an address added. */
function OrganisationTab() {
  const [params, setParams] = useSearchParams()
  const asked = params.get('sub')
  const sub: OrgSub = asked === 'designation' || asked === 'branch' || asked === 'location' ? asked : 'department'
  const go = (next: OrgSub) => setParams({ tab: 'organisation', sub: next }, { replace: true })
  const items: Array<{ key: OrgSub; label: string; icon: ReactNode }> = [
    { key: 'department', label: 'Department', icon: <IconBuilding size={15} /> },
    { key: 'designation', label: 'Designation', icon: <IconBriefcase size={15} /> },
    { key: 'branch', label: 'Branch', icon: <IconBuilding size={15} /> },
    { key: 'location', label: 'Location', icon: <IconPin size={15} /> },
  ]
  return (
    <div className="hs-org">
      <nav className="hs-tabs hs-subtabs" role="tablist" aria-label="Organisation">
        {items.map((t) => (
          <button
            key={t.key}
            role="tab"
            type="button"
            aria-selected={sub === t.key}
            className={`hs-tab${sub === t.key ? ' is-on' : ''}`}
            onClick={() => go(t.key)}
          >
            {t.icon}
            {t.label}
          </button>
        ))}
      </nav>
      {sub === 'department' ? <DepartmentMaster readOnly /> : sub === 'designation' ? <DesignationMaster readOnly /> : sub === 'branch' ? <BranchMaster readOnly /> : <LocationMaster readOnly />}
    </div>
  )
}

/* ------------------------------------------------------------- general --- */

function format(d: Pick<HrSettings, 'emp_code_prefix' | 'emp_code_separator' | 'emp_code_digits'>, n: number) {
  const digits = d.emp_code_digits > 0 ? String(n).padStart(d.emp_code_digits, '0') : String(n)
  const prefix = d.emp_code_prefix.trim().toUpperCase()
  return prefix ? `${prefix}${d.emp_code_separator}${digits}` : digits
}

/** Every time zone the browser knows, with the office's own always present. */
function zoneList(current: string): string[] {
  const known = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : []
  return known.includes(current) ? known : [current, ...known]
}

/** The date, as yyyy-mm-dd, in a given zone right now. */
function dateIn(zone: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(new Date())
  } catch {
    return '—'
  }
}

function GeneralTab({ editable }: { editable: boolean }) {
  const { organization } = useAuth()
  const stored = organization?.timezone ?? 'UTC'
  const [zone, setZone] = useState(stored)
  const q = useQuery<HrSettings>('hr-settings', () => api.get<HrSettings>('/hr/settings'))
  const [draft, setDraft] = useState<HrSettings | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)

  useEffect(() => { if (q.data) setDraft(q.data) }, [q.data])

  /* Employee categories share this card: pick one in the Category box and the
     four format fields edit that category's own series instead of the general
     one. Edits are held per category until Save changes. */
  const cats = useQuery<EmployeeCategory[]>('employee-categories', () =>
    api.get<EmployeeCategory[]>('/hr/employee-categories'))
  const [sel, setSel] = useState('')
  const [catEdits, setCatEdits] = useState<Record<string, EmployeeCategory>>({})
  const [adding, setAdding] = useState(false)

  if (q.error) return <ErrorNote>{q.error}</ErrorNote>
  if (!draft) return <Loading />

  const zoneChanged = zone !== stored
  const catList = cats.data ?? []
  const catOf = (id: string) => catEdits[id] ?? catList.find((c) => c.id === id)
  const changedCats = Object.values(catEdits).filter((c) =>
    JSON.stringify(c) !== JSON.stringify(catList.find((x) => x.id === c.id)))
  const cat = sel ? catOf(sel) : undefined
  const dirty = JSON.stringify(draft) !== JSON.stringify(q.data) || zoneChanged || changedCats.length > 0
  const setCat = (patch: Partial<EmployeeCategory>) => {
    if (!cat) return
    setCatEdits((all) => ({ ...all, [cat.id]: { ...cat, ...patch } }))
    setSaved(false)
  }
  const catNum = (k: 'digits' | 'next_number', min: number) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setCat({ [k]: e.target.value === '' ? min : Math.max(min, Math.floor(Number(e.target.value))) })

  /* A category made in the Add category dialog: reload the list and select it
     so its series can be tuned straight away. */
  function categoryAdded(made: EmployeeCategory) {
    setAdding(false)
    cats.reload()
    setSel(made.id)
  }

  async function deleteCategory() {
    if (!cat || !window.confirm(`Delete the category “${cat.name}”?`)) return
    setError(null)
    try {
      await api.del('/hr/employee-categories/' + cat.id)
      setCatEdits(({ [cat.id]: _gone, ...rest }) => { void _gone; return rest })
      setSel('')
      cats.reload()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete the category.')
    }
  }
  const set = <K extends keyof HrSettings>(k: K, v: HrSettings[K]) => {
    setDraft({ ...draft, [k]: v })
    setSaved(false)
  }
  const num = (k: keyof HrSettings) => (e: React.ChangeEvent<HTMLInputElement>) =>
    set(k, (e.target.value === '' ? 0 : Math.max(0, Math.floor(Number(e.target.value)))) as never)

  /* The live preview follows the form, not the server, so the format can be
     tried before it is saved. The server skips codes already in use, so after
     saving the chip may move on by one or two — that is what it will issue. */
  const preview = cat
    ? (JSON.stringify(cat) === JSON.stringify(catList.find((x) => x.id === cat.id))
      ? cat.next_code
      : format({ emp_code_prefix: cat.prefix, emp_code_separator: cat.separator, emp_code_digits: cat.digits }, cat.next_number || 1))
    : JSON.stringify(draft) !== JSON.stringify(q.data) ? format(draft, draft.emp_code_next || 1) : draft.next_code

  async function save() {
    if (!draft) return
    setBusy(true)
    setError(null)
    try {
      const { next_code: _ignored, ...body } = draft
      void _ignored
      const out = await api.put<HrSettings>('/hr/settings', body)
      for (const c of changedCats) {
        const { id, next_code: _n, employees: _e, ...catBody } = c
        void _n; void _e
        await api.put<EmployeeCategory[]>(`/hr/employee-categories/${id}`, catBody)
      }
      setCatEdits({})
      cats.reload()
      if (zoneChanged) {
        await api.put('/org/company', { timezone: zone })
        // The workspace's zone is part of the signed-in session's tenant info, so reload to
        // let every screen that tells the date read the new one.
        window.location.reload()
        return
      }
      setDraft(out)
      q.reload()
      setSaved(true)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the settings.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="hs-general">
      {adding && (
        <AddCategoryDialog
          separator={draft.emp_code_separator}
          digits={draft.emp_code_digits}
          taken={catList.map((c) => c.name)}
          onClose={() => setAdding(false)}
          onAdded={categoryAdded}
        />
      )}
      {!editable && (
        <div className="hs-note">Only administrators can change these. You are seeing the current values.</div>
      )}
      {error && <ErrorNote>{error}</ErrorNote>}

      <section className="hs-card">
        <header className="hs-card-head">
          <h2>Employee ID format</h2>
          <p>Pick a category to set its own ID series. General is used when no category is picked.</p>
        </header>
        <div className="hs-card-body">
          <div className="hs-grid-5">
            <Field label="Category" hint={cat ? `${cat.employees} employee${cat.employees === 1 ? '' : 's'} in this category` : 'Used when no category is picked'}>
              <select value={sel} onChange={(e) => {
                if (e.target.value === '__new') { setAdding(true); return }
                setSel(e.target.value)
              }}>
                <option value="">General (no category)</option>
                {catList.map((c) => {
                  const shown = catOf(c.id) ?? c
                  return <option key={c.id} value={c.id}>{shown.name}{shown.is_active ? '' : ' (off)'}</option>
                })}
                {editable && <option value="__new">+ Add category…</option>}
              </select>
            </Field>
            {cat ? (
              <>
                <Field label="Prefix" hint="Blank for plain numbers">
                  <input value={cat.prefix} maxLength={12} placeholder="PRJ" disabled={!editable}
                         onChange={(e) => setCat({ prefix: e.target.value.toUpperCase() })} />
                </Field>
                <Field label="Separator">
                  <input value={cat.separator} maxLength={3} placeholder="-" disabled={!editable}
                         onChange={(e) => setCat({ separator: e.target.value })} />
                </Field>
                <Field label="Digits" hint="0 turns padding off">
                  <input placeholder="4" type="number" min={0} max={10} value={cat.digits} disabled={!editable}
                         onChange={catNum('digits', 0)} />
                </Field>
                <Field label="Next number" hint="Set it when migrating">
                  <input placeholder="1" type="number" min={1} value={cat.next_number} disabled={!editable}
                         onChange={catNum('next_number', 1)} />
                </Field>
              </>
            ) : (
              <>
                <Field label="Prefix" hint="Blank for plain numbers">
                  <input value={draft.emp_code_prefix} maxLength={12} placeholder="EMP" disabled={!editable}
                         onChange={(e) => set('emp_code_prefix', e.target.value.toUpperCase())} />
                </Field>
                <Field label="Separator">
                  <input value={draft.emp_code_separator} maxLength={3} placeholder="-" disabled={!editable}
                         onChange={(e) => set('emp_code_separator', e.target.value)} />
                </Field>
                <Field label="Digits" hint="0 turns padding off">
                  <input placeholder="4" type="number" min={0} max={10} value={draft.emp_code_digits} disabled={!editable}
                         onChange={num('emp_code_digits')} />
                </Field>
                <Field label="Next number" hint="Set it when migrating">
                  <input placeholder="101" type="number" min={1} value={draft.emp_code_next} disabled={!editable}
                         onChange={num('emp_code_next')} />
                </Field>
              </>
            )}
          </div>
          <div className="hs-preview">
            The next {cat ? <b>{cat.name}</b> : 'employee'} will be <code className="hs-code">{preview}</code>
          </div>
          {cat && editable && (
            <div className="hs-cat-opts">
              <label><input type="checkbox" checked={cat.is_active}
                            onChange={(e) => setCat({ is_active: e.target.checked, ...(e.target.checked ? {} : { is_default: false }) })} /> Active</label>
              <label><input type="checkbox" checked={cat.is_default} disabled={!cat.is_active}
                            onChange={(e) => setCat({ is_default: e.target.checked })} /> Pre-select on Add employee</label>
              <button type="button" className="hs-link-danger" disabled={cat.employees > 0} onClick={() => void deleteCategory()}
                      title={cat.employees > 0 ? 'In use — switch it off instead' : undefined}>
                Delete category
              </button>
            </div>
          )}
          <p className="hs-foot-note">
            A code is minted once and never changes. Changing the format only affects employees added from now on,
            and moving somebody to another category keeps the ID they have.
          </p>
        </div>
      </section>

      <section className="hs-card">
        <header className="hs-card-head">
          <h2>Defaults and reminders</h2>
        </header>
        <div className="hs-card-body">
          <div className="hs-grid-3">
            <Field label="Default probation (months)">
              <input placeholder="6" type="number" min={0} max={36} value={draft.default_probation_months} disabled={!editable}
                     onChange={num('default_probation_months')} />
            </Field>
            <Field label="Warn before probation ends (days)" hint="0 = never">
              <input placeholder="30" type="number" min={0} max={365} value={draft.probation_warn_days} disabled={!editable}
                     onChange={num('probation_warn_days')} />
            </Field>
            <Field label="Birthday lookahead (days)">
              <input placeholder="30" type="number" min={0} max={365} value={draft.birthday_lookahead_days} disabled={!editable}
                     onChange={num('birthday_lookahead_days')} />
            </Field>
          </div>
        </div>
      </section>

      <section className="hs-card">
        <header className="hs-card-head">
          <h2>Time zone</h2>
        </header>
        <div className="hs-card-body">
          <div className="hs-zone">
            <label className="hs-field">
              <span className="hs-label">The office clock</span>
              <select value={zone} disabled={!editable} onChange={(e) => { setZone(e.target.value); setSaved(false) }}>
                {zoneList(stored).map((z) => <option key={z} value={z}>{z}</option>)}
              </select>
            </label>
            <div className="hs-preview hs-zone-now">
              It is <code className="hs-code">{dateIn(zone)}</code> there now.
            </div>
          </div>
          <p className="hs-foot-note">
            Attendance uses this to decide whether a working day has finished — which is what turns an unmarked day
            into an absence. Getting it wrong leaves the register a day out of step with the office.
          </p>
        </div>
      </section>

      {editable && (
        <div className="hs-actions">
          {saved && !dirty && <span className="hs-saved">Saved</span>}
          <button className="btn" disabled={!dirty || busy} onClick={() => { setDraft(q.data!); setCatEdits({}); setSaved(false) }}>
            Discard
          </button>
          <button className="btn btn-primary" disabled={!dirty || busy} onClick={() => void save()}>
            {busy ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      )}
    </div>
  )
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="hs-field">
      <span className="hs-label">{label}</span>
      {children}
      {hint && <span className="hs-hint">{hint}</span>}
    </label>
  )
}

/* ------------------------------------------------------------ add category --- */

/** Three letters from the name: "Consultant" -> "CON". Only a starting point. */
function prefixFrom(name: string): string {
  return name.replace(/[^a-z]/gi, '').slice(0, 3).toUpperCase()
}

/** A proper form for a new employee category, in place of the browser's prompt.
 *  The prefix follows the name until somebody types in it, and the preview
 *  shows the first ID the category will issue with the general separator and
 *  padding, which the category can change afterwards. */
function AddCategoryDialog({ separator, digits, taken, onClose, onAdded }: {
  separator: string
  digits: number
  taken: string[]
  onClose: () => void
  onAdded: (made: EmployeeCategory) => void
}) {
  const [name, setName] = useState('')
  const [prefix, setPrefix] = useState('')
  const [prefixTouched, setPrefixTouched] = useState(false)
  const [start, setStart] = useState(1)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  useEffect(() => { nameRef.current?.focus() }, [])

  const trimmed = name.trim()
  const shownPrefix = prefixTouched ? prefix : prefixFrom(name)
  const duplicate = taken.some((t) => t.trim().toLowerCase() === trimmed.toLowerCase())
  const preview = format({ emp_code_prefix: shownPrefix, emp_code_separator: separator, emp_code_digits: digits }, start || 1)

  async function submit(e?: FormEvent) {
    e?.preventDefault()
    if (!trimmed || duplicate || busy) return
    setBusy(true)
    setError(null)
    try {
      const out = await api.post<EmployeeCategory[]>('/hr/employee-categories', {
        name: trimmed, prefix: shownPrefix.trim(), separator, digits, next_number: Math.max(1, start || 1),
      })
      const made = out.find((c) => c.name.toLowerCase() === trimmed.toLowerCase())
      if (made) onAdded(made)
      else onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add the category.')
      setBusy(false)
    }
  }

  return (
    <div className="crm">
      <Dialog
        title="Add employee category"
        subtitle="A group such as Consultant, Intern or Project-based, with its own employee ID series."
        onClose={onClose}
        narrow
        footer={
          <>
            <button type="button" className="btn" onClick={onClose}>Cancel</button>
            <button type="submit" form="add-category-form" className="btn btn-primary" disabled={!trimmed || duplicate || busy}>
              {busy ? 'Adding…' : 'Add category'}
            </button>
          </>
        }
      >
        <form id="add-category-form" className="hs-addcat" onSubmit={submit}>
          {error && <ErrorNote>{error}</ErrorNote>}
          <label className="hs-addcat-field">
            <span>Category name <b className="hs-req">*</b></span>
            <input ref={nameRef} value={name} maxLength={60} placeholder="e.g. Consultant"
                   onChange={(e) => { setName(e.target.value); setError(null) }} />
            {duplicate && <small className="hs-addcat-bad">A category with this name already exists.</small>}
          </label>
          <div className="hs-addcat-row">
            <label className="hs-addcat-field">
              <span>ID prefix</span>
              <input value={shownPrefix} maxLength={12} placeholder="CON"
                     onChange={(e) => { setPrefixTouched(true); setPrefix(e.target.value.toUpperCase()) }} />
              <small>Filled from the name; blank for plain numbers.</small>
            </label>
            <label className="hs-addcat-field">
              <span>Start from</span>
              <input type="number" min={1} value={start}
                     onChange={(e) => setStart(Math.max(1, Math.floor(Number(e.target.value) || 1)))} />
              <small>Set it when migrating.</small>
            </label>
          </div>
          <div className="hs-addcat-preview">
            <span>First employee ID</span>
            <code>{preview}</code>
          </div>
          <p className="hs-addcat-note">Separator and padding follow the general format. You can change them for this category after it is added.</p>
        </form>
      </Dialog>
    </div>
  )
}

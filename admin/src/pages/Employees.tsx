import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { EmployeeCategory } from './hrms/EmployeeCategories'
import { Link, useSearchParams } from 'react-router-dom'
import { api } from '../lib/api'
import { useQuery } from '../lib/useQuery'
import { canAdminister, useAuth } from '../lib/auth'
import { dateTime, shortDate } from '../lib/format'
import type { Department, Team, User } from '../lib/types'
import { Avatar, Empty, ErrorNote, Loading } from '../components/ui'
import AgentInstall from '../components/AgentInstall'
import { IconClose, IconEdit, IconFilter, IconMail, IconPlus, IconDownload, IconSearch, IconUpload, IconUsers } from '../components/Icons'
import EmployeeReport from '../components/EmployeeReport'
import EmployeeImport from '../components/EmployeeImport'
import LoginInvites from '../components/LoginInvites'
import { ColumnSettings, useColumns, useFormColumns, type ColumnDef } from '../components/ViewSettings'
import { HIRE_FIELDS } from './hrms/people/hire/hireFields'
import { EMPLOYMENT_TYPES } from './hrms/people/hire/hireModel'
import { Pager, usePaged } from '../components/Pager'
import '../styles/org.css'
import '../styles/employees.css'

/** What the roster can show. A person picks and orders these from Settings; the
 *  first six are what it shows until they do. */
type EmployeeColumn = ColumnDef & {
  td: (row: User) => ReactNode
  className?: string
  thClass?: string
}
const dash = <span className="muted-sm">—</span>
/** The name opens the employee's profile (HR record). Everyone may open their own; only an owner or
 *  admin who may manage people can open someone else's, so anyone else keeps the account page. */
function NameLink({ employee }: { employee: User }) {
  const { user } = useAuth()
  const profile = employee.id === user?.id || (canAdminister(user) && user?.can_manage_people !== false)
  return (
    <Link className="row-link" to={profile ? `/people/${employee.id}` : `/employees/${employee.id}`} title={profile ? 'Open profile' : undefined}>
      {employee.full_name}
    </Link>
  )
}
const EMPLOYEE_COLUMNS: EmployeeColumn[] = [
  { key: 'employee', label: 'Employee', locked: true, td: (employee) => (
    <div className="identity">
      <Avatar name={employee.full_name} />
      <div className="identity-body">
        <div className="identity-name">
          <NameLink employee={employee} />
        </div>
        <div className="identity-meta">
          {employee.employee_code && <span className="emp-code">{employee.employee_code}</span>}
          {employee.email}
        </div>
      </div>
    </div>
  ) },
  { key: 'designation_id', label: 'Designation', td: (employee) => (
    <>
      <div className="emp-strong">{employee.designation_name ?? <span className="muted-sm">{employee.role}</span>}</div>
      {(employee.department_name || employee.team_name) && (
        <div className="muted-sm">{[employee.department_name, employee.team_name].filter(Boolean).join(' · ')}</div>
      )}
    </>
  ) },
  { key: 'employee_category_id', label: 'Category', td: (employee) => employee.employee_category_name ?? dash },
  { key: 'work_location', label: 'Attendance Branch', td: (employee) => employee.work_location ?? dash },
  { key: 'work_place', label: 'Work location', td: (employee) => employee.work_place ?? dash },
  { key: 'project_name', label: 'Project', td: (employee) => employee.project_name ?? dash },
  { key: 'manager_id', label: 'Reports to', td: (employee) => employee.manager_name ?? dash },
  { key: 'joined_on', label: 'Joined', className: 'emp-nowrap', td: (employee) => (
    employee.joined_on ? shortDate(employee.joined_on) : dash
  ) },
  /* Active or disabled; and, until accepted, the monitoring notice, which is an
     actionable state because enrolment is refused until then. */
  { key: 'account', label: 'Status', td: (employee) => (
    <>
      {employee.is_active ? (
        <span className="badge badge-ok">
          <span className="badge-dot" style={{ background: 'var(--status-good)' }} />
          Active
        </span>
      ) : (
        <span className="badge">
          <span className="badge-dot" style={{ background: 'var(--text-muted)' }} />
          Disabled
        </span>
      )}
      <div className={`emp-notice${employee.notice_accepted_at ? '' : ' is-pending'}`}
        title={employee.notice_accepted_at ? `Monitoring notice accepted ${dateTime(employee.notice_accepted_at)}` : 'Monitoring notice not accepted yet'}>
        {employee.notice_accepted_at ? 'Notice accepted' : 'Notice pending'}
      </div>
    </>
  ) },
  { key: 'employee_code', label: 'Employee code', initial: false, className: 'emp-nowrap', td: (e) => e.employee_code ?? dash },
  { key: 'email', label: 'Email', initial: false, td: (e) => e.email },
  { key: 'phone', label: 'Mobile number', initial: false, className: 'emp-nowrap', td: (e) => e.phone ?? dash },
  { key: 'employment_type', label: 'Employment type', initial: false, td: (e) => (
    e.employment_type ? (EMPLOYMENT_TYPES.find((t) => t.value === e.employment_type)?.label ?? e.employment_type) : dash
  ) },
  { key: 'role', label: 'Access level', initial: false, td: (e) => <span style={{ textTransform: 'capitalize' }}>{e.role}</span> },
  { key: 'role_id', label: 'Role', initial: false, td: (e) => e.role_name ?? dash },
  { key: 'department_id', label: 'Department', initial: false, td: (e) => e.department_name ?? dash },
  { key: 'team', label: 'Team', initial: false, td: (e) => e.team_name ?? dash },
  { key: 'timezone', label: 'Time zone', initial: false, className: 'emp-nowrap', td: (e) => e.timezone },
]

export default function Employees() {
  const { user } = useAuth()
  const employeeColumns = useFormColumns('employee-form', HIRE_FIELDS, EMPLOYEE_COLUMNS, [], false)
  const columns = useColumns('employees', employeeColumns)
  const isAdmin = canAdminister(user)
  const { data, error, loading, reload } = useQuery<User[]>('employees', () =>
    api.get<User[]>('/admin/employees'),
  )
  const teams = useQuery<Team[]>('teams', () => api.get<Team[]>('/org/teams'))
  const departments = useQuery<Department[]>('departments', () =>
    api.get<Department[]>('/org/departments'),
  )
  /* undefined = closed. null = the generic version, opened from the header.
     A user = that person's key filled in, ready to send to them. */
  const [installFor, setInstallFor] = useState<User | null | undefined>(undefined)
  const [importing, setImporting] = useState(false)
  const [inviting, setInviting] = useState(false)
  const [reporting, setReporting] = useState(false)

  const [q, setQ] = useState('')
  const [teamId, setTeamId] = useState('')
  const [departmentId, setDepartmentId] = useState('')
  /** A category id, '__none' for people without one, or '' for everybody. */
  const [categoryId, setCategoryId] = useState('')
  const categories = useQuery<EmployeeCategory[]>('employee-categories', () =>
    api.get<EmployeeCategory[]>('/hr/employee-categories'))
  const [role, setRole] = useState('')
  const [status, setStatus] = useState('active')
  // The dashboard's "New joiners" tile arrives here with ?joined=month, so the list shows the same people it counted.
  const [urlParams, setUrlParams] = useSearchParams()
  const [joinedMonth, setJoinedMonth] = useState(urlParams.get('joined') === 'month')
  const thisMonth = new Date().toISOString().slice(0, 7)

  /* Filtered in the browser, not re-fetched. The roster is loaded whole and is
     a few hundred rows at most, so a round trip per keystroke would be slower
     and no more correct — the same call the Reports table makes. */
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return (data ?? []).filter((e) => {
      if (teamId && e.team_id !== teamId) return false
      if (departmentId && e.department_id !== departmentId) return false
      if (categoryId === '__none' && e.employee_category_id) return false
      if (categoryId && categoryId !== '__none' && e.employee_category_id !== categoryId) return false
      if (role && e.role !== role) return false
      if (status === 'active' && !e.is_active) return false
      if (status === 'inactive' && e.is_active) return false
      if (joinedMonth && !(e.joined_on ?? '').startsWith(thisMonth)) return false
      if (!needle) return true
      return (
        e.full_name.toLowerCase().includes(needle) ||
        e.email.toLowerCase().includes(needle) ||
        (e.employee_code ?? '').toLowerCase().includes(needle)
      )
    })
  }, [data, q, teamId, departmentId, categoryId, role, status, joinedMonth, thisMonth])

  const filtered = q || teamId || departmentId || categoryId || role || status !== 'active' || joinedMonth
  /* How many popover filters differ from the defaults — the badge on the
     Filters button, so a narrowed list is never mistaken for the whole one. */
  const activeFilters = [teamId, departmentId, categoryId, role].filter(Boolean).length + (status !== 'active' ? 1 : 0)
  const reset = () => {
    setQ(''); setTeamId(''); setDepartmentId(''); setCategoryId(''); setRole(''); setStatus('active')
    setJoinedMonth(false)
    if (urlParams.has('joined')) setUrlParams({}, { replace: true })
  }

  /* The popover edits a draft and applies it on Search, so changing three
     selects does not reflow the table three times underneath the popover. */
  const [filterOpen, setFilterOpen] = useState(false)
  const [draft, setDraft] = useState({ teamId, departmentId, categoryId, role, status })
  const popRef = useRef<HTMLDivElement>(null)
  const openFilters = () => {
    setDraft({ teamId, departmentId, categoryId, role, status })
    setFilterOpen(true)
  }
  const applyFilters = () => {
    setTeamId(draft.teamId); setDepartmentId(draft.departmentId); setCategoryId(draft.categoryId)
    setRole(draft.role); setStatus(draft.status)
    setFilterOpen(false)
  }
  const clearFilters = () => {
    setDraft({ teamId: '', departmentId: '', categoryId: '', role: '', status: 'active' })
    setTeamId(''); setDepartmentId(''); setCategoryId(''); setRole(''); setStatus('active')
    setFilterOpen(false)
  }
  useEffect(() => {
    if (!filterOpen) return
    const onDown = (e: MouseEvent) => {
      if (!popRef.current?.contains(e.target as Node)) setFilterOpen(false)
    }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setFilterOpen(false) }
    document.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [filterOpen])

  const { pageRows, pager } = usePaged(rows, `${q}|${teamId}|${departmentId}|${categoryId}|${role}|${status}|${joinedMonth}`)

  if (error) return <ErrorNote>{error}</ErrorNote>
  if (loading || !data) return <Loading />

  return (
    <div>
      {/* One toolbar: search and filters on the left, the actions on the
          right. The page title is the panel tab above; a second heading here
          only pushed the roster down the screen. */}
      <div className="emp-toolbar">
        <div className="emp-tools-left">
          <label className="emp-search">
            <IconSearch size={16} />
            <input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search name, email or employee code…"
              aria-label="Search employees"
              autoFocus
            />
          </label>

          <div className="emp-filter" ref={popRef}>
            <button
              type="button"
              className={`emp-filter-btn${activeFilters ? ' is-active' : ''}${filterOpen ? ' is-open' : ''}`}
              onClick={() => (filterOpen ? setFilterOpen(false) : openFilters())}
              aria-expanded={filterOpen}
              aria-haspopup="dialog"
            >
              <IconFilter size={15} />
              Filters
              {activeFilters > 0 && <span className="emp-filter-count">{activeFilters}</span>}
            </button>

            {filterOpen && (
              <div className="emp-pop" role="dialog" aria-label="Filter employees">
                <div className="emp-pop-head">
                  <strong>Filter employees</strong>
                  <button type="button" className="emp-pop-x" onClick={() => setFilterOpen(false)} aria-label="Close filters">
                    <IconClose size={14} />
                  </button>
                </div>
                <div className="emp-pop-body">
                  <label className="emp-pop-field">
                    <span>Team</span>
                    <select value={draft.teamId} onChange={(e) => setDraft({ ...draft, teamId: e.target.value })}>
                      <option value="">All teams</option>
                      {teams.data?.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                    </select>
                  </label>
                  <label className="emp-pop-field">
                    <span>Department</span>
                    <select value={draft.departmentId} onChange={(e) => setDraft({ ...draft, departmentId: e.target.value })}>
                      <option value="">All departments</option>
                      {departments.data?.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                    </select>
                  </label>
                  <label className="emp-pop-field">
                    <span>Category</span>
                    <select value={draft.categoryId} onChange={(e) => setDraft({ ...draft, categoryId: e.target.value })}>
                      <option value="">All categories</option>
                      {categories.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                      <option value="__none">Not set</option>
                    </select>
                  </label>
                  <label className="emp-pop-field">
                    <span>Role</span>
                    <select value={draft.role} onChange={(e) => setDraft({ ...draft, role: e.target.value })}>
                      <option value="">All roles</option>
                      <option value="owner">Owner</option>
                      <option value="admin">Admin</option>
                      <option value="manager">Manager</option>
                      <option value="employee">Employee</option>
                    </select>
                  </label>
                  {/* Defaults to active. A deactivated employee keeps their
                      history, so the full list is the wrong default for "who
                      works here". */}
                  <label className="emp-pop-field">
                    <span>Status</span>
                    <select value={draft.status} onChange={(e) => setDraft({ ...draft, status: e.target.value })}>
                      <option value="active">Active only</option>
                      <option value="inactive">Deactivated only</option>
                      <option value="">Any status</option>
                    </select>
                  </label>
                </div>
                <div className="emp-pop-foot">
                  <button type="button" className="btn" onClick={clearFilters}>Clear</button>
                  <button type="button" className="btn btn-primary" onClick={applyFilters}>
                    <IconSearch size={14} /> Search
                  </button>
                </div>
              </div>
            )}
          </div>

          {joinedMonth && (
            <button className="emp-reset" onClick={() => { setJoinedMonth(false); setUrlParams({}, { replace: true }) }} title="Show everyone again">
              Joined this month &times;
            </button>
          )}
          <span className="emp-count">
            {filtered ? <><strong>{rows.length}</strong> of {data.length}</> : <><strong>{data.length}</strong> employees</>}
          </span>
          {filtered && (
            <button className="emp-reset" onClick={reset}>Reset</button>
          )}
        </div>

        <div className="emp-tools-right">
          {isAdmin && (
            <button
              className="emp-icon-btn"
              onClick={() => setInviting(true)}
              title="Send login invite"
              aria-label="Send login invite"
            >
              <IconMail size={17} />
            </button>
          )}
          <ColumnSettings defs={employeeColumns} order={columns.pref.order} hidden={columns.pref.hidden}
                          onSave={columns.save} onReset={columns.reset} />
          {/* The software itself, next to the people it tracks. */}
          <button
            className="emp-icon-btn"
            onClick={() => setInstallFor(null)}
            title="Install agent — download the desktop app (.exe)"
            aria-label="Install agent"
          >
            <IconInstaller />
          </button>
          {/* Excel both ways: the export uses the import's own columns, so a
              file can be edited and imported back elsewhere. */}
          {isAdmin && (
            <button
              className="emp-icon-btn"
              onClick={() => setImporting(true)}
              title="Import employees from Excel"
              aria-label="Import employees from Excel"
            >
              <IconUpload size={17} />
            </button>
          )}
          {user?.can_export_data !== false && (
            <button
              className="emp-icon-btn"
              onClick={() => setReporting(true)}
              disabled={rows.length === 0}
              title="Export: choose columns or all data"
              aria-label="Export"
            >
              <IconDownload size={17} />
            </button>
          )}
          {isAdmin && (
            <Link className="btn btn-primary emp-add" to="/employees/new">
              <IconPlus size={15} /> Add employee
            </Link>
          )}
        </div>
      </div>

      {/* Nobody is listed until somebody searches or filters: the page opens on
          a search box, not on the whole company. */}
      {!filtered ? (
        <section className="card emp-card emp-start">
          <span className="emp-start-icon" aria-hidden><IconSearch size={22} /></span>
          <h2>Search for an employee</h2>
          <p>Type a name, email or employee ID above, or use <b>Filters</b> to list a department, category or role.</p>
          <span className="emp-start-meta"><IconUsers size={13} /> <strong>{data.length}</strong> employees in the company</span>
        </section>
      ) : (
      <section className="card emp-card">
        <div className="table-wrap">
          <table className="emp-table">
            <thead>
              <tr>
                {(columns.visible as EmployeeColumn[]).map((col) => (
                  <th key={col.key} className={col.thClass}>{col.label}</th>
                ))}
                {isAdmin && <th style={{ textAlign: 'center' }}>Edit</th>}
              </tr>
            </thead>
            <tbody>
              {pageRows.map((employee) => (
                <tr key={employee.id}>
                  {(columns.visible as EmployeeColumn[]).map((col) => (
                    <td key={col.key} className={col.className}>{col.td(employee)}</td>
                  ))}
                  {/* The Agent key column (reveal / rotate / set up) is hidden for now;
                      the keys themselves are unchanged. */}
                  {/* Opens the same ten-step form as Add employee, filled in. */}
                  {isAdmin && (
                    <td style={{ textAlign: 'center' }}>
                      <Link
                        className="icon-btn"
                        to={`/employees/${employee.id}/edit`}
                        aria-label={`Edit ${employee.full_name}`}
                        title="Edit employee"
                      >
                        <IconEdit size={16} />
                      </Link>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length === 0 && (
            <Empty>No employee matches this search.</Empty>
          )}
        </div>
        <Pager pager={pager} noun="employee" />
      </section>
      )}

      {reporting && (
        <EmployeeReport people={data ?? []} listedIds={rows.map((r) => r.id)} onClose={() => setReporting(false)} />
      )}
      {inviting && <LoginInvites onClose={() => setInviting(false)} />}
      {importing && (
        <EmployeeImport onClose={() => setImporting(false)} onImported={reload} />
      )}

      {installFor !== undefined && (
        <AgentInstall employee={installFor} onClose={() => setInstallFor(undefined)} />
      )}


    </div>
  )
}

/* An installer: a program window with a download arrow — what "install the
   desktop agent (.exe)" looks like at icon size. */
function IconInstaller() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
         strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="3.5" width="18" height="14" rx="2" />
      <path d="M3 7.5h18" />
      <path d="M12 10v5" />
      <path d="m9.5 12.5 2.5 2.5 2.5-2.5" />
      <path d="M8 21h8" />
    </svg>
  )
}

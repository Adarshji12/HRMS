import { Fragment, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import '../styles/projects.css'
import { api } from '../lib/api'
import { useQuery } from '../lib/useQuery'
import { canAdminister, canViewTeam, useAuth } from '../lib/auth'
import { duration } from '../lib/format'
import type { Department, Project, ProjectReport, User } from '../lib/types'
import { EmptyState, ErrorNote, Loading, StatTile } from '../components/ui'
import { ExportButton } from '../components/ExportButton'
import { Pager, usePaged } from '../components/Pager'
import { IconFolder, IconPlus, IconSearch } from '../components/Icons'
import { PanelAction } from '../components/ModulePanel'
import { FieldSettings, useFieldModes, type FieldDef, type FieldSection } from '../components/ViewSettings'

const PROJECT_FIELDS: FieldDef[] = [
  { key: 'name', label: 'Project name', section: 'project', fixed: true },
  { key: 'code', label: 'Code', section: 'project' },
  { key: 'client_name', label: 'Client', section: 'project' },
  { key: 'manager_user_id', label: 'Project manager', section: 'project' },
  { key: 'department_id', label: 'Department', section: 'project' },
  { key: 'hourly_rate_rupees', label: 'Hourly rate (₹)', section: 'project' },
  { key: 'budget_hours', label: 'Budget (hours)', section: 'project' },
  { key: 'color', label: 'Colour', section: 'project', optionalOnly: true },
  { key: 'is_billable', label: 'Billable project', section: 'project', optionalOnly: true },
]
const PROJECT_SECTIONS: FieldSection[] = [{ id: 'project', label: 'Project' }]

/** Paise → "₹1,23,456". Money is integer paise everywhere; format only here. */
export function rupees(paise: number, withDecimals = false): string {
  return `₹${(paise / 100).toLocaleString('en-IN', {
    minimumFractionDigits: withDecimals ? 2 : 0,
    maximumFractionDigits: withDecimals ? 2 : 0,
  })}`
}

export const STATUS_LABEL: Record<string, string> = {
  active: 'Active',
  on_hold: 'On hold',
  completed: 'Completed',
  archived: 'Archived',
}

export function ProjectStatusPill({ value }: { value: string }) {
  return <span className={`pj-pill pj-${value}`}>{STATUS_LABEL[value] ?? value}</span>
}

export default function Projects() {
  const { user } = useAuth()
  const isAdmin = canAdminister(user)
  const [showArchived, setShowArchived] = useState(false)
  const [adding, setAdding] = useState(false)
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState('')
  const [managerId, setManagerId] = useState('')
  const [departmentId, setDepartmentId] = useState('')
  const [billable, setBillable] = useState('')

  const projects = useQuery<Project[]>(`projects:${showArchived}`, () =>
    api.get<Project[]>(`/projects?include_archived=${showArchived}`),
  )
  // The roll-up is for people who see others' work; an employee's own projects list needs no report.
  const report = useQuery<ProjectReport>('project-report', () =>
    api.get<ProjectReport>('/projects/report'), { enabled: canViewTeam(user) },
  )
  const departments = useQuery<Department[]>('departments', () =>
    api.get<Department[]>('/org/departments'),
  )
  /* Managers come from the projects themselves rather than the employee list:
     the set of people who actually manage something is far shorter than the
     roster, and it cannot contain a name that matches nothing. */
  const managers = useMemo(() => {
    const seen = new Map<string, string>()
    for (const p of projects.data ?? []) {
      if (p.manager_user_id && p.manager_name) seen.set(p.manager_user_id, p.manager_name)
    }
    return [...seen].sort((a, b) => a[1].localeCompare(b[1]))
  }, [projects.data])

  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase()
    const base = (projects.data ?? []).filter((p) => {
      if (status && p.status !== status) return false
      if (managerId && p.manager_user_id !== managerId) return false
      if (departmentId && p.department_id !== departmentId) return false
      if (billable === 'yes' && !p.is_billable) return false
      if (billable === 'no' && p.is_billable) return false
      return true
    })
    if (!needle) return base
    return base.filter(
      (p) =>
        p.name.toLowerCase().includes(needle) ||
        (p.code ?? '').toLowerCase().includes(needle) ||
        (p.client_name ?? '').toLowerCase().includes(needle),
    )
  }, [projects.data, query, status, managerId, departmentId, billable])
  const { pageRows, pager } = usePaged(rows, `${query}|${status}|${managerId}|${departmentId}|${billable}|${showArchived}`)

  if (projects.error) return <ErrorNote>{projects.error}</ErrorNote>

  const totals = report.data?.totals

  return (
    <div>
      <PanelAction>
        <div className="pj-actions">
          {/* Reuses the Project Report rather than adding a second, subtly
              different definition of "project hours" — one engine, one answer,
              whichever page you asked from. */}
          <ExportButton
            href="/reports/project/export.csv"
            filename="project-report.csv"
            disabled={(projects.data ?? []).length === 0}
          />
          {isAdmin && (
            <button className="btn btn-primary btn-sm" onClick={() => setAdding((v) => !v)}>
              {adding ? 'Cancel' : <><IconPlus size={14} /> New project</>}
            </button>
          )}
        </div>
      </PanelAction>

      {totals && (
        <div className="grid grid-tiles" style={{ marginBottom: 14 }}>
          <StatTile label="Tracked (30 days)" value={duration(totals.tracked_s)} />
          <StatTile
            label="Billable"
            value={duration(totals.billable_s)}
            meta={
              totals.tracked_s
                ? `${Math.round((totals.billable_s / totals.tracked_s) * 100)}% of tracked`
                : undefined
            }
            accent="var(--prod)"
          />
          <StatTile
            label="Billable value"
            value={rupees(totals.billable_amount)}
          />
          <StatTile
            label="Active projects"
            value={String((projects.data ?? []).filter((p) => p.status === 'active').length)}
          />
        </div>
      )}

      {adding && <NewProject onDone={() => { setAdding(false); projects.reload(); report.reload() }} />}

      <div className="pj-bar">
        <label className="pj-search">
          <IconSearch size={15} />
          <input
            type="search"
            placeholder="Search name, code or client…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Search projects"
          />
        </label>
        <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
          <option value="">Any status</option>
          <option value="active">Active</option>
          <option value="on_hold">On hold</option>
          <option value="completed">Completed</option>
          <option value="archived">Archived</option>
        </select>
        <select
          value={managerId}
          onChange={(e) => setManagerId(e.target.value)}
          aria-label="Manager"
        >
          <option value="">Any manager</option>
          {managers.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
        <select
          value={departmentId}
          onChange={(e) => setDepartmentId(e.target.value)}
          aria-label="Department"
        >
          <option value="">All departments</option>
          {departments.data?.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
        <select value={billable} onChange={(e) => setBillable(e.target.value)} aria-label="Billing">
          <option value="">All billing</option>
          <option value="yes">Billable only</option>
          <option value="no">Non-billable only</option>
        </select>
        <label className="check-field">
          <input
            type="checkbox"
            checked={showArchived}
            onChange={(e) => setShowArchived(e.target.checked)}
          />
          <span>Include archived</span>
        </label>
        {(query || status || managerId || departmentId || billable) && (
          <button
            className="filter-reset"
            onClick={() => {
              setQuery(''); setStatus(''); setManagerId(''); setDepartmentId(''); setBillable('')
            }}
          >
            Clear filters
          </button>
        )}
        <span className="pj-count">
          <b>{rows.length}</b> of {(projects.data ?? []).length}
        </span>
      </div>

      {rows.length === 0 ? (
        <section className="card">
          {projects.loading ? (
            <Loading />
          ) : query ? (
            <EmptyState
              icon={<IconFolder size={22} />}
              title="No projects match that search"
              body={<>Nothing matches “{query}”.</>}
            />
          ) : (
            <EmptyState
              icon={<IconFolder size={22} />}
              title="No projects yet"
              body="Create a project to start tracking time against it."
              action={
                isAdmin && (
                  <button className="btn btn-primary" onClick={() => setAdding(true)}>
                    Create the first project
                  </button>
                )
              }
            />
          )}
        </section>
      ) : (
        <>
          <div className="pj-grid">
            {pageRows.map((project) => (
              <ProjectCard key={project.id} project={project} />
            ))}
          </div>
          <Pager pager={pager} noun="project" />
        </>
      )}
    </div>
  )
}

function ProjectCard({ project }: { project: Project }) {
  const budgetPct = project.budget_minutes
    ? Math.round((project.tracked_seconds / 60 / project.budget_minutes) * 100)
    : null
  const over = budgetPct !== null && budgetPct > 100

  return (
    <Link className="pj-card" to={`/projects/${project.id}`}>
      <div className="pj-card-head">
        <span
          className="pj-swatch"
          style={{ background: project.color || 'var(--brand)' }}
          aria-hidden="true"
        />
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="pj-name">{project.name}</div>
          <div className="pj-sub">
            {[project.code, project.client_name].filter(Boolean).join(' · ') || 'No client'}
          </div>
        </div>
        <ProjectStatusPill value={project.status} />
      </div>

      <div className="pj-stats">
        <div>
          <span className="pj-stat-label">Tracked</span>
          <b>{duration(project.tracked_seconds)}</b>
        </div>
        <div>
          <span className="pj-stat-label">Billable</span>
          <b>{duration(project.billable_seconds)}</b>
        </div>
        <div>
          <span className="pj-stat-label">Tasks</span>
          <b>
            {project.open_task_count}
            <span className="pj-of">/{project.task_count}</span>
          </b>
        </div>
        <div>
          <span className="pj-stat-label">People</span>
          <b>{project.member_count}</b>
        </div>
      </div>

      {budgetPct !== null && (
        <div className="pj-budget">
          <div className="pj-budget-head">
            <span>Budget {Math.round(project.budget_minutes / 60)}h</span>
            {/* The number is stated, not only implied by bar length — an
                over-budget project must be readable without measuring. */}
            <b className={over ? 'pj-over' : undefined}>{budgetPct}%</b>
          </div>
          <span className="pj-budget-track">
            <span
              className={`pj-budget-fill ${over ? 'pj-budget-over' : ''}`}
              style={{ width: `${Math.min(100, Math.max(2, budgetPct))}%` }}
            />
          </span>
        </div>
      )}

      {!project.is_billable && <div className="pj-flag">Non-billable</div>}
    </Link>
  )
}

function NewProject({ onDone }: { onDone: () => void }) {
  const [form, setForm] = useState({
    name: '',
    code: '',
    client_name: '',
    status: 'active',
    is_billable: true,
    hourly_rate_rupees: 0,
    budget_hours: 0,
    manager_user_id: '',
    department_id: '',
    color: '#007392',
  })
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const fields = useFieldModes('project-form', PROJECT_FIELDS)
  const fm = fields.mode
  const rq = (key: string) => fm(key) === 'mandatory'
  const star = (key: string) => (rq(key) ? <span className="lf-req"> *</span> : null)

  const people = useQuery<User[]>('employees', () => api.get<User[]>('/admin/employees'))
  const departments = useQuery<Department[]>('departments', () =>
    api.get<Department[]>('/org/departments'),
  )

  async function submit(event: FormEvent) {
    event.preventDefault()
    const empty: Record<string, boolean> = {
      code: !form.code.trim(),
      client_name: !form.client_name.trim(),
      manager_user_id: !form.manager_user_id,
      department_id: !form.department_id,
      hourly_rate_rupees: !form.hourly_rate_rupees,
      budget_hours: !form.budget_hours,
    }
    if (Object.keys(empty).some((key) => rq(key) && empty[key])) {
      setError('Fill in the fields marked *.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      await api.post('/projects', {
        ...form,
        code: form.code || null,
        client_name: form.client_name || null,
        manager_user_id: form.manager_user_id || null,
        department_id: form.department_id || null,
      })
      onDone()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the project')
    } finally {
      setBusy(false)
    }
  }

  const fieldNodes: Record<string, ReactNode> = {
    name: (
        <label className="setting">
          Project name
          <input placeholder="e.g. Website Redesign" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required autoFocus />
        </label>
      ),
    code: fm('code') !== 'hide' && (
        <label className="setting">
          Code{star('code')}
          <input
            value={form.code}
            onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })}
            placeholder="ACME-WEB"
          />
          <span className="setting-hint">Short handle used in reports and rules.</span>
        </label>
      ),
    client_name: fm('client_name') !== 'hide' && (
        <label className="setting">
          Client{star('client_name')}
          <input placeholder="e.g. Acme Industries Pvt Ltd" value={form.client_name} onChange={(e) => setForm({ ...form, client_name: e.target.value })} />
        </label>
      ),
    manager_user_id: fm('manager_user_id') !== 'hide' && (
        <label className="setting">
          Project manager{star('manager_user_id')}
          <select value={form.manager_user_id} onChange={(e) => setForm({ ...form, manager_user_id: e.target.value })}>
            <option value="">Unassigned</option>
            {people.data?.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
          </select>
        </label>
      ),
    department_id: fm('department_id') !== 'hide' && (
        <label className="setting">
          Department{star('department_id')}
          <select value={form.department_id} onChange={(e) => setForm({ ...form, department_id: e.target.value })}>
            <option value="">None</option>
            {departments.data?.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </label>
      ),
    hourly_rate_rupees: fm('hourly_rate_rupees') !== 'hide' && (
        <label className="setting">
          Hourly rate (₹){star('hourly_rate_rupees')}
          <input placeholder="e.g. 1500"
            type="number"
            min={0}
            step="any"
            value={form.hourly_rate_rupees}
            onChange={(e) => setForm({ ...form, hourly_rate_rupees: Number(e.target.value) })}
          />
        </label>
      ),
    budget_hours: fm('budget_hours') !== 'hide' && (
        <label className="setting">
          Budget (hours){star('budget_hours')}
          <input placeholder="e.g. 120"
            type="number"
            min={0}
            step="any"
            value={form.budget_hours}
            onChange={(e) => setForm({ ...form, budget_hours: Number(e.target.value) })}
          />
          <span className="setting-hint">0 means no budget tracking.</span>
        </label>
      ),
    color: fm('color') !== 'hide' && (
        <label className="setting">
          Colour{star('color')}
          <input type="color" value={form.color} onChange={(e) => setForm({ ...form, color: e.target.value })} />
        </label>
      ),
    is_billable: fm('is_billable') !== 'hide' && (
        <div className="setting">
          <label className="switch-row">
            <input
              type="checkbox"
              checked={form.is_billable}
              onChange={(e) => setForm({ ...form, is_billable: e.target.checked })}
            />
            <span>Billable project</span>
          </label>
          <span className="setting-hint">
            Applies to time recorded from now on. Existing entries keep the flag they were saved with.
          </span>
        </div>
      ),
  }

  return (
    <form className="card" style={{ marginBottom: 16 }} onSubmit={submit}>
      <div className="card-head">
        <h2 className="card-title">New project</h2>
        <FieldSettings defs={PROJECT_FIELDS} sections={PROJECT_SECTIONS} modes={fields.modes} order={fields.order}
                       onSave={fields.save} onReset={fields.reset} title="Project fields" />
      </div>
      {error && <div style={{ marginBottom: 12 }}><ErrorNote>{error}</ErrorNote></div>}

      <div className="settings-grid">
        {fields.orderOf('project').map((key) => <Fragment key={key}>{fieldNodes[key]}</Fragment>)}
      </div>

      <div style={{ marginTop: 14 }}>
        <button className="btn btn-primary" disabled={busy}>
          {busy ? 'Creating…' : 'Create project'}
        </button>
      </div>
    </form>
  )
}

/* Roles & permissions — one role at a time, menu by menu.
 *
 * The roles sit in a row of tabs; the chosen one is edited below in two parts:
 *
 * **Details** — name, description, level and data scope. Level feeds the
 * coarse administrator / team checks; scope is how much of the company the role
 * sees. Kept apart from what it can do, because they are kept apart in the data
 * (a Finance Officer can see everybody and administer nothing).
 *
 * **Menus & permissions** — every menu in the app, grouped as the sidebar
 * groups it. Access shows the menu and opens its pages; Add / Edit / Delete are
 * enforced by the API on every write (core/menus.py); the chips under "Other
 * rights" are the older per-role switches — approving leave, seeing salaries —
 * placed on the menu they belong to and still enforced where they always were.
 *
 * A role nobody has limited by menu yet has `menu_rights: null` and reaches
 * every menu, so the screen shows it fully on and says so. The owner is never
 * limited. Saving changes what everybody holding the role can do immediately,
 * which is why the save bar names how many people that is.
 */

import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { api } from '../../../lib/api'
import { useQuery } from '../../../lib/useQuery'
import { ErrorNote, Loading } from '../../../components/ui'
import { ERP_PERMISSIONS, PERMISSIONS } from '../../../lib/employeeFields'
import type { MenuRight, MenuRights } from '../../../lib/types'
import {
  IconBuilding, IconCard, IconClock, IconDashboard, IconGear, IconGrid, IconLifebuoy, IconTruck,
  IconChevronDown, IconPlus, IconSearch, IconShield, IconStar, IconUsers,
} from '../../../components/Icons'
import '../../../styles/roles.css'
import '../../../styles/viewSettings.css'

export interface OrgRole {
  id: string
  name: string
  description: string | null
  base_role: string
  data_scope: string
  permissions: Record<string, boolean>
  menu_rights: MenuRights | null
  is_builtin: boolean
  member_count: number
}

interface MenuDef {
  key: string
  label: string
  parent: string | null
  note: string | null
  actions: Action[]
  rights: string[]
  /** Tabs a role can be limited to inside this screen (Approvals). */
  tabs?: Array<{ key: string; label: string }>
  /** The lowest level that can use the menu: team, admin, owner, or null for everybody. */
  level?: string | null
}

interface MenuGroup {
  key: string
  label: string
  description: string
  menus: MenuDef[]
}

type Action = 'add' | 'edit' | 'delete'
const ACTIONS: Action[] = ['add', 'edit', 'delete']

const BASE_ROLES = [
  { value: 'employee', label: 'Standard' },
  { value: 'manager', label: 'Manager' },
  { value: 'admin', label: 'Administrator' },
]

const SCOPES = [
  { value: 'self', label: 'Only themselves' },
  { value: 'team', label: 'Their team' },
  { value: 'department', label: 'Their department' },
  { value: 'company', label: 'The whole company' },
]

const LEVEL_LABEL: Record<string, string> = {
  owner: 'Owner', admin: 'Administrator', manager: 'Manager', employee: 'Standard',
}

const GROUP_ICON: Record<string, (p: { size?: number }) => JSX.Element> = {
  overview: IconDashboard, people: IconUsers, masters: IconGrid, hrms: IconUsers,
  time: IconClock, assets: IconBuilding, helpdesk: IconLifebuoy, crm: IconStar,
  erp: IconCard, dispatch: IconTruck, settings: IconGear,
}

/* Chip labels: the permission's own label is a sentence, too long for a chip.
   The full description stays in the chip's tooltip. */
const SHORT: Record<string, string> = {
  can_view_screenshots: 'View screenshots',
  can_approve_timesheets: 'Approve timesheets',
  can_export_data: 'Export data',
  can_manage_projects: 'Manage projects',
  can_approve_leave: 'Approve leave',
  can_approve_regularization: 'Approve regularisation',
  can_punch_anywhere: 'Punch from anywhere',
  can_manage_assets: 'Manage assets',
  can_manage_onboarding: 'Manage onboarding',
  can_manage_helpdesk: 'Manage helpdesk',
  can_manage_people: 'Manage people',
  can_issue_letters: 'Issue letters',
  can_approve_expenses: 'Approve expenses',
  can_reimburse_expenses: 'Reimburse',
  can_approve_loans: 'Approve loans',
  can_disburse_loans: 'Disburse loans',
  can_manage_payroll: 'Run payroll',
  can_manage_performance: 'Manage reviews',
  can_manage_engagement: 'Post announcements',
  can_manage_erp_masters: 'Maintain masters',
  can_verify_vendors: 'Verify vendors',
  can_manage_procurement: 'Run procurement',
  can_approve_purchases: 'Approve purchases',
  can_manage_inventory: 'Move stock',
  can_approve_stock: 'Approve stock',
  can_manage_sales_orders: 'Raise orders',
  can_approve_sales_orders: 'Approve orders',
  can_delete_sales_orders: 'Delete draft orders',
  can_manage_billing: 'Bill',
  can_approve_billing: 'Approve billing',
}

const DESCRIPTION: Record<string, string> = Object.fromEntries(
  [...PERMISSIONS, ...ERP_PERMISSIONS].map((p) => [p.key, p.description]),
)

interface Draft {
  name: string
  description: string
  base_role: string
  data_scope: string
  permissions: Record<string, boolean>
  rights: MenuRights
}

/** Switched off: the Roles screen restricts nothing. Turn it on to lock rows above a role's level again. */
const LOCK_BY_LEVEL = false as boolean

/** Why a role cannot use a menu, or null when it can. Ticking Access on a menu above the role's level would change
 *  nothing for its people: the page stays hidden and the server refuses its data. */
function whyBlocked(menu: MenuDef, baseRole: string, scope: string): string | null {
  // Nothing is locked: the administrator decides what each role gets, so every toggle is available on every row.
  if (LOCK_BY_LEVEL === false) return null
  if (!menu.level) return null
  const canTeam = baseRole === 'manager' || baseRole === 'admin' || scope !== 'self'
  if (menu.level === 'team') return canTeam ? null : 'Needs a Team or Company data scope, or the Manager level'
  if (menu.level === 'admin') return baseRole === 'admin' ? null : 'Administrator level only'
  return 'The account owner only'
}

/** Whether a role built on this level can use the menu at all: the lists a role would reach if nothing were limited. */
function levelAllows(menu: MenuDef, baseRole: string, scope: string): boolean {
  if (!menu.level) return true
  const canTeam = baseRole === 'manager' || baseRole === 'admin' || scope !== 'self'
  if (menu.level === 'team') return canTeam
  if (menu.level === 'admin') return baseRole === 'admin'
  return false
}

function allMenus(groups: MenuGroup[]): MenuDef[] {
  return groups.flatMap((g) => g.menus)
}

/** withTabs also sets every tab outright, for "All" and "None"; left off, a tab is
 *  left to its default. */
function fullRow(menu: MenuDef, on: boolean, withTabs = false): MenuRight {
  const row: MenuRight = { access: on }
  for (const a of menu.actions) row[a] = on
  if (withTabs) for (const t of menu.tabs ?? []) row[`tab_${t.key}`] = on
  return row
}

function draftOf(role: OrgRole | null, groups: MenuGroup[]): Draft {
  const menus = allMenus(groups)
  // Never limited by menu: it reaches everything, so that is what it shows.
  const rights: MenuRights = {}
  for (const m of menus) {
    rights[m.key] = role?.menu_rights
      ? { ...fullRow(m, false), ...role.menu_rights[m.key] }
      : fullRow(m, role !== null)
  }
  return {
    name: role?.name ?? '',
    description: role?.description ?? '',
    base_role: role?.base_role ?? 'employee',
    data_scope: role?.data_scope ?? 'self',
    permissions: { ...(role?.permissions ?? {}) },
    rights,
  }
}

export default function Roles() {
  const rolesQ = useQuery<OrgRole[]>('org-roles', () => api.get<OrgRole[]>('/roles'))
  const menusQ = useQuery<MenuGroup[]>('org-role-menus', () => api.get<MenuGroup[]>('/roles/menus'))
  const roles = rolesQ.data ?? []
  const groups = menusQ.data ?? []

  // 'new' while a role is being created.
  const [selected, setSelected] = useState<string | null>(null)
  const role = selected === 'new' ? null : roles.find((r) => r.id === selected) ?? roles[0] ?? null
  const creating = selected === 'new'

  const [draft, setDraft] = useState<Draft | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)

  const baseline = useMemo(
    () => (groups.length ? draftOf(creating ? null : role, groups) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [role?.id, role, creating, groups],
  )
  useEffect(() => { setDraft(baseline); setError(null) }, [baseline])

  const dirty = Boolean(draft && baseline && JSON.stringify(draft) !== JSON.stringify(baseline))
  const isOwner = !creating && role?.base_role === 'owner'

  /* The name, description, level and scope live in a dialog rather than on the
     page: they are set once when a role is made and rarely touched after, and
     the menu matrix is what this page is for. A new role opens straight into
     it, since a role cannot be saved without a name. */
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)

  function pick(id: string) {
    if (dirty && !window.confirm('Discard the changes you made to this role?')) return
    setSaved(false)
    setSelected(id)
    setDetailsOpen(id === 'new')
  }

  /** Saves the draft, or the one a drawer has just changed when state has not caught up. */
  async function save(next: Draft | null = null) {
    const d = next ?? draft
    if (!d) return
    setBusy(true)
    setError(null)
    try {
      const body: Record<string, unknown> = {
        name: d.name,
        description: d.description,
        base_role: d.base_role,
        data_scope: d.data_scope,
        permissions: d.permissions,
      }
      if (!isOwner) body.menu_rights = d.rights
      if (creating) {
        const made = await api.post<OrgRole>('/roles', body)
        setSelected(made.id)
      } else if (role) {
        await api.patch(`/roles/${role.id}`, body)
      }
      rolesQ.reload()
      setSaved(true)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the role.')
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    if (!role || role.is_builtin) return
    setConfirmDelete(false)
    setBusy(true)
    try {
      await api.del(`/roles/${role.id}`)
      setSelected(null)
      rolesQ.reload()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete the role.')
    } finally {
      setBusy(false)
    }
  }

  if (rolesQ.error || menusQ.error) return <ErrorNote>{rolesQ.error ?? menusQ.error}</ErrorNote>
  if ((rolesQ.loading && !rolesQ.data) || (menusQ.loading && !menusQ.data) || !draft) return <Loading />

  return (
    <div className="page rp">
      {/* No page heading: the module tab above already reads "Role &
          Permission", and the role tabs below are the first thing to act on. */}
      <nav className="rp-tabs" aria-label="Roles">
        {roles.map((r) => {
          const on = !creating && role?.id === r.id
          return (
            <button key={r.id} type="button" className={`rp-tab${on ? ' is-on' : ''}`}
                    aria-current={on ? 'true' : undefined} onClick={() => pick(r.id)}>
              <span className={`rp-tab-badge level-${r.base_role}`} aria-hidden>{r.name.charAt(0).toUpperCase()}</span>
              <span className="rp-tab-text">
                <span className="rp-tab-name">{r.name}</span>
                <span className="rp-tab-meta">{r.member_count} {r.member_count === 1 ? 'person' : 'people'}</span>
              </span>
            </button>
          )
        })}
        <button type="button" className={`rp-tab rp-tab-new${creating ? ' is-on' : ''}`} onClick={() => pick('new')}>
          <IconPlus size={15} /> New role
        </button>
        <button type="button" className="rp-tab rp-tab-details" onClick={() => setDetailsOpen(true)}>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
               strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" />
          </svg>
          Role details
        </button>
      </nav>

      {error && <div className="rp-error"><ErrorNote>{error}</ErrorNote></div>}

      {detailsOpen && (
        <Details draft={draft} setDraft={setDraft} role={role} creating={creating} busy={busy}
                 onDelete={() => { setDetailsOpen(false); setConfirmDelete(true) }}
                 onClose={() => setDetailsOpen(false)} />
      )}

      {confirmDelete && role && !role.is_builtin && (
        <DeleteRoleDialog role={role} busy={busy} onCancel={() => setConfirmDelete(false)} onConfirm={() => void remove()} />
      )}

      <MenuMatrix
        groups={groups}
        draft={draft}
        setDraft={setDraft}
        locked={isOwner || busy}
        /* The tabs drawer has its own Save, so it saves the role too; a role that does
           not exist yet has nothing to save to and waits for Create role. */
        onCommit={creating ? undefined : (next) => { if (next.name.trim()) void save(next) }}
      />

      {(dirty || saved) && (
        <div className={`rp-savebar${dirty ? '' : ' is-saved'}`} role="region" aria-label="Save changes">
          <span className="rp-savebar-text">
            {!dirty ? 'Saved.' : creating ? 'New role — not saved yet.'
              : role && role.member_count > 0
                ? `${role.member_count} ${role.member_count === 1 ? 'person holds' : 'people hold'} this role. Saving changes what they can do immediately.`
                : 'You have unsaved changes.'}
          </span>
          {dirty && (
            <>
              <button className="btn" disabled={busy} onClick={() => setDraft(baseline)}>Discard</button>
              <button className="btn btn-primary" disabled={busy || !draft.name.trim()} onClick={() => void save()}>
                {busy ? 'Saving…' : creating ? 'Create role' : 'Save changes'}
              </button>
            </>
          )}
        </div>
      )}
    </div>
  )
}

/* ------------------------------------------------------------- details --- */

function Details({
  draft, setDraft, role, creating, busy, onDelete, onClose,
}: {
  draft: Draft
  setDraft: (d: Draft) => void
  role: OrgRole | null
  creating: boolean
  busy: boolean
  onDelete: () => void
  onClose: () => void
}) {
  // A built-in's name and level are fixed; its rights and scope are not.
  const locked = !creating && Boolean(role?.is_builtin)
  const set = (patch: Partial<Draft>) => setDraft({ ...draft, ...patch })
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="rp-modal-backdrop" onMouseDown={onClose}>
    <section className="rp-modal" role="dialog" aria-modal="true" aria-label="Role details"
             onMouseDown={(e) => e.stopPropagation()}>
      <header className="rp-modal-head">
        <div>
          <h2 className="rp-modal-title">{creating ? 'New role' : 'Role details'}</h2>
          <p className="rp-modal-sub">
            {creating ? 'Name the role and decide how far it can see. Choose its menus after.'
              : 'Changes here are saved with the menu permissions, from the bar at the bottom.'}
          </p>
        </div>
        <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
               strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
      </header>
      <div className="rp-details-grid">
        <label className="rp-field">
          <span>Role name</span>
          <input value={draft.name} onChange={(e) => set({ name: e.target.value })}
                 disabled={locked || busy} maxLength={80} placeholder="Finance Officer" />
        </label>
        <label className="rp-field rp-field-wide">
          <span>Description</span>
          <input value={draft.description} onChange={(e) => set({ description: e.target.value })}
                 disabled={busy} maxLength={300} placeholder="Approves and pays expense claims company-wide." />
        </label>
        <label className="rp-field">
          <span>Level</span>
          {locked ? (
            <input value={LEVEL_LABEL[draft.base_role] ?? draft.base_role} disabled />
          ) : (
            <select value={draft.base_role} onChange={(e) => set({ base_role: e.target.value })} disabled={busy}>
              {BASE_ROLES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          )}
        </label>
        <label className="rp-field">
          <span>Can see</span>
          <select value={draft.data_scope} onChange={(e) => set({ data_scope: e.target.value })} disabled={busy}>
            {SCOPES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </label>
      </div>
      <div className="rp-details-foot">
        {role && !creating && (
          <span className="rp-details-tags">
            <span className="rp-chip-static">{LEVEL_LABEL[role.base_role] ?? role.base_role}</span>
            {role.is_builtin && <span className="rp-chip-static">Built-in · name and level fixed</span>}
          </span>
        )}
        {role && !creating && !role.is_builtin && (
          <button className="btn btn-sm rp-delete" disabled={busy} onClick={onDelete}>Delete role</button>
        )}
        <button className="btn btn-primary btn-sm rp-modal-done" onClick={onClose}
                disabled={creating && !draft.name.trim()}>
          {creating ? 'Continue to menus' : 'Done'}
        </button>
      </div>
    </section>
    </div>
  )
}

/* -------------------------------------------------------------- matrix --- */

/** The Master menu's lists, grouped as the cards on the Master page are, so a role can be given a whole
 *  family of lists (say every Inventory master) in one click. Keys not listed here show after the groups. */
const MASTER_SECTIONS: Array<{ key: string; label: string; menus: string[] }> = [
  { key: 'lead', label: 'Lead Master', menus: ['/masters/statuses', '/masters/sources', '/masters/industries', '/masters/requirement-types'] },
  { key: 'geography', label: 'Geography', menus: ['/masters/countries', '/masters/states', '/masters/districts', '/masters/cities', '/masters/erp/stations', '/masters/work-locations'] },
  { key: 'inventory', label: 'Inventory Masters', menus: ['/masters/erp/items', '/masters/erp/companies', '/masters/item-categories', '/masters/erp/subcategories', '/masters/erp/units', '/masters/erp/hsn', '/masters/erp/warehouses', '/masters/erp/racks'] },
  { key: 'ledger', label: 'Ledger Master', menus: ['/masters/erp/ledgers', '/masters/erp/accounts'] },
  { key: 'update', label: 'Update Master', menus: ['/masters/erp/ledger-openings', '/masters/erp/stock-openings'] },
  { key: 'service', label: 'Service Master', menus: ['/masters/dispositions', '/masters/visit-types'] },
  { key: 'organisation', label: 'Organisation Master', menus: ['/departments', '/designations', '/branches', '/locations', '/holidays'] },
  { key: 'dispatch', label: 'Dispatch Master', menus: ['/masters/dispatch-stock', '/masters/spare-categories'] },
]

/** The order groups show in the matrix. Groups not named here follow, in the server's order. */
const GROUP_ORDER = ['overview', 'people', 'masters', 'crm', 'hrms', 'erp', 'assets', 'dispatch']

function rank(key: string, groups: MenuGroup[]): number {
  const fixed = GROUP_ORDER.indexOf(key)
  return fixed >= 0 ? fixed : GROUP_ORDER.length + groups.findIndex((g) => g.key === key)
}

function MenuMatrix({
  groups, draft, setDraft, locked, onCommit,
}: {
  groups: MenuGroup[]
  draft: Draft
  setDraft: (d: Draft) => void
  locked: boolean
  onCommit?: (next: Draft) => void
}) {
  const [q, setQ] = useState('')
  /** Groups folded shut from the arrow in their header row. */
  const [closed, setClosed] = useState<Set<string>>(new Set())
  const fold = (key: string) => setClosed((now) => {
    const next = new Set(now)
    if (next.has(key)) next.delete(key); else next.add(key)
    return next
  })
  const menus = allMenus(groups)

  function setRow(menu: MenuDef, row: MenuRight, perms?: Record<string, boolean>) {
    setDraft({
      ...draft,
      rights: { ...draft.rights, [menu.key]: row },
      permissions: perms ? { ...draft.permissions, ...perms } : draft.permissions,
    })
  }

  /** A row changed from its own drawer: update the draft and save it. */
  function commitRow(menu: MenuDef, row: MenuRight) {
    const next = { ...draft, rights: { ...draft.rights, [menu.key]: row } }
    setDraft(next)
    onCommit?.(next)
  }

  /** Change several rows at once (a Master section): `change` gives each row's new value, or null to leave it. */
  function setMany(list: MenuDef[], change: (m: MenuDef, row: MenuRight) => { row: MenuRight; perms?: Record<string, boolean> } | null) {
    const rights = { ...draft.rights }
    const permissions = { ...draft.permissions }
    for (const m of list) {
      const out = change(m, rights[m.key] ?? { access: false })
      if (!out) continue
      rights[m.key] = out.row
      if (out.perms) Object.assign(permissions, out.perms)
    }
    setDraft({ ...draft, rights, permissions })
  }

  function setRowAll(menu: MenuDef, value: boolean) {
    if (value && whyBlocked(menu, draft.base_role, draft.data_scope)) return
    setRow(menu, fullRow(menu, value, true), Object.fromEntries(menu.rights.map((k) => [k, value])))
  }

  function setEverything(value: boolean) {
    const rights: MenuRights = {}
    const perms: Record<string, boolean> = { ...draft.permissions }
    for (const m of menus) {
      const on = value && !whyBlocked(m, draft.base_role, draft.data_scope)
      rights[m.key] = fullRow(m, on, true)
      for (const k of m.rights) perms[k] = on
    }
    setDraft({ ...draft, rights, permissions: perms })
  }

  /** Back to what the role's level normally gets: every menu it can use switched on, the ones above its level off. */
  function setDefault() {
    const rights: MenuRights = {}
    const perms: Record<string, boolean> = { ...draft.permissions }
    for (const m of menus) {
      const on = levelAllows(m, draft.base_role, draft.data_scope)
      rights[m.key] = fullRow(m, on, true)
      for (const k of m.rights) perms[k] = on
    }
    setDraft({ ...draft, rights, permissions: perms })
  }

  const needle = q.trim().toLowerCase()
  const matches = (m: MenuDef) =>
    !needle || m.label.toLowerCase().includes(needle) || m.key.includes(needle) ||
    m.rights.some((k) => (SHORT[k] ?? k).toLowerCase().includes(needle))
  // Master, CRM, HRMS, ERP, Asset Management, Dispatch first; the rest keep the server's order.
  const ordered = [...groups].sort((a, b) => rank(a.key, groups) - rank(b.key, groups))
  // Searching a group's name (HRMS, CRM…) or a Master family (Lead Master…) brings up all of it.
  const sectionOf = (key: string) => MASTER_SECTIONS.find((sec) => sec.menus.includes(key))?.label.toLowerCase() ?? ''
  const shown = ordered
    .map((g) => (needle && g.label.toLowerCase().includes(needle)
      ? g
      : { ...g, menus: g.menus.filter((m) => matches(m) || (needle !== '' && sectionOf(m.key).includes(needle))) }))
    .filter((g) => g.menus.length > 0)

  return (
    <section className="card rp-matrix">
      <div className="rp-matrix-head">
        <span className="rp-matrix-icon" aria-hidden><IconShield size={18} /></span>
        <div className="rp-matrix-titles">
          <h2>Menus &amp; permissions</h2>
        </div>
        <div className="rp-matrix-tools">
          <label className="rp-search">
            <IconSearch size={15} />
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)}
                   placeholder="Find a menu or permission" aria-label="Find a menu or permission" />
          </label>
          <button className="btn rp-outline" disabled={locked} onClick={() => setEverything(true)}>Allow all</button>
          <button className="btn rp-outline" disabled={locked} onClick={() => setEverything(false)}>Clear</button>
          <button className="btn rp-outline" disabled={locked} onClick={setDefault}
                  title="Switch on every menu this role's level can use, and leave the rest off">Default</button>
        </div>
      </div>


      <div className="rp-groups">
        {shown.length === 0 && <p className="rp-empty">No menu or permission matches “{q.trim()}”.</p>}
        {shown.map((g) => {
          const Icon = GROUP_ICON[g.key] ?? IconGrid
          const opened = g.menus.filter((m) => draft.rights[m.key]?.access).length
          return (
            <div className={`rp-group${closed.has(g.key) ? ' is-closed' : ' is-open'}`} key={g.key}>
              <div className="rp-group-title">
                <span className="rp-group-icon" aria-hidden><Icon size={16} /></span>
                <span className="rp-group-text">
                  <b>{g.label}</b>
                </span>
                <span className={`rp-group-count${opened === g.menus.length ? ' is-full' : opened === 0 ? ' is-none' : ''}`}>
                  {opened}/{g.menus.length} menus
                </span>
              </div>
              <div className="rp-table" role="table" aria-label={g.label}>
                <div className="rp-row rp-row-head" role="row">
                  <span role="columnheader">Menu</span>
                  <span role="columnheader" className="c">Access</span>
                  <span role="columnheader" className="c">View</span>
                  <span role="columnheader" className="c">Add</span>
                  <span role="columnheader" className="c">Edit</span>
                  <span role="columnheader" className="c">Delete</span>
                  <span role="columnheader">Other rights</span>
                  <span role="columnheader" className="r rp-head-last">
                    {(() => {
                      // Every row of this group that the role's level allows, fully ticked → the box is ticked.
                      const usable = g.menus.filter((m) => !whyBlocked(m, draft.base_role, draft.data_scope))
                      const full = (m: MenuDef) => {
                        const r = draft.rights[m.key]
                        return Boolean(r?.access) && m.actions.every((a) => r?.[a]) && m.rights.every((k) => draft.permissions[k])
                      }
                      const done = usable.filter(full).length
                      const all = usable.length > 0 && done === usable.length
                      const some = !all && usable.some((m) => draft.rights[m.key]?.access)
                      return (
                        <label className={`rp-selall${locked || usable.length === 0 ? ' is-off' : ''}`}
                               title={all ? `Unselect all of ${g.label}` : `Select all of ${g.label}`}>
                          <input type="checkbox" className="rp-check" checked={all} disabled={locked || usable.length === 0}
                                 ref={(el) => { if (el) el.indeterminate = some }}
                                 onChange={() => setMany(g.menus, (m) => {
                                   const on = !all
                                   if (on && whyBlocked(m, draft.base_role, draft.data_scope)) return null
                                   return { row: fullRow(m, on, true), perms: Object.fromEntries(m.rights.map((k) => [k, on])) }
                                 })} />
                          Select all
                        </label>
                      )
                    })()}
                    <button type="button" className="rp-fold" aria-expanded={!closed.has(g.key)}
                            aria-label={`${closed.has(g.key) ? 'Open' : 'Close'} ${g.label}`} title={closed.has(g.key) ? 'Open' : 'Close'}
                            onClick={() => fold(g.key)}><IconChevronDown size={14} /></button>
                  </span>
                </div>
                {(!closed.has(g.key) || needle !== '') && (() => {
                  const row = (m: MenuDef, deep = false) => (
                    <MenuRow key={m.key} baseRole={draft.base_role} scope={draft.data_scope} menu={m} icon={<Icon size={15} />} row={draft.rights[m.key] ?? { access: false }}
                             perms={draft.permissions} locked={locked} setRow={setRow} setRowAll={setRowAll} commitRow={commitRow} deep={deep} />
                  )
                  if (g.key !== 'masters') return g.menus.map((m) => row(m))
                  // Master: its page first, then each family of lists under its own heading row.
                  const byKey = new Map(g.menus.map((m) => [m.key, m]))
                  const placed = new Set<string>()
                  const sections = MASTER_SECTIONS.map((sec) => {
                    const list = sec.menus.map((k) => byKey.get(k)).filter((m): m is MenuDef => Boolean(m))
                    list.forEach((m) => placed.add(m.key))
                    return { ...sec, list }
                  }).filter((sec) => sec.list.length > 0)
                  const top = g.menus.filter((m) => !placed.has(m.key) && !m.parent)
                  const rest = g.menus.filter((m) => !placed.has(m.key) && m.parent)
                  return (
                    <>
                      {top.map((m) => row(m))}
                      {sections.map((sec) => (
                        <Fragment key={sec.key}>
                          <SectionRow label={sec.label} menus={sec.list} rights={draft.rights} baseRole={draft.base_role} scope={draft.data_scope}
                                      locked={locked} icon={<Icon size={15} />} setMany={setMany} />
                          {sec.list.map((m) => row(m, true))}
                        </Fragment>
                      ))}
                      {rest.map((m) => row(m))}
                    </>
                  )
                })()}
              </div>
            </div>
          )
        })}
      </div>
    </section>
  )
}

/** A heading row for one family of Master lists: its switch and ticks act on every list under it. A tick is
 *  shown ticked when every list that has that action has it, and half-ticked when only some do. */
function SectionRow({ label, menus, rights, baseRole, scope, locked, icon, setMany }: {
  label: string
  menus: MenuDef[]
  rights: MenuRights
  baseRole: string
  scope: string
  locked: boolean
  icon: ReactNode
  setMany: (list: MenuDef[], change: (m: MenuDef, row: MenuRight) => { row: MenuRight; perms?: Record<string, boolean> } | null) => void
}) {
  const open = menus.filter((m) => !whyBlocked(m, baseRole, scope))
  const rowOf = (m: MenuDef) => rights[m.key] ?? { access: false }
  const on = open.filter((m) => rowOf(m).access).length
  const allOn = open.length > 0 && on === open.length
  const someOn = on > 0 && !allOn
  const switchAll = (value: boolean) => setMany(menus, (m, r) => {
    if (value && whyBlocked(m, baseRole, scope)) return null
    return value ? { row: { ...r, access: true } } : { row: fullRow(m, false), perms: Object.fromEntries(m.rights.map((k) => [k, false])) }
  })
  const fillAll = (value: boolean) => setMany(menus, (m) => {
    if (value && whyBlocked(m, baseRole, scope)) return null
    return { row: fullRow(m, value, true), perms: Object.fromEntries(m.rights.map((k) => [k, value])) }
  })
  return (
    <div className={`rp-row is-child rp-section${on === 0 ? ' is-off' : ''}`} role="row">
      <span className="rp-menu" role="cell">
        <span className="rp-menu-icon" aria-hidden>{icon}</span>
        <span className="rp-menu-text">
          <span className="rp-menu-name">{label}</span>
          <span className="rp-menu-path">{on}/{menus.length} lists</span>
        </span>
      </span>
      <span className="c" role="cell">
        <button type="button" role="switch" aria-checked={allOn} aria-label={`Access to every ${label} list`}
                className={`rp-switch${allOn ? ' is-on' : someOn ? ' is-some' : ''}`} disabled={locked || open.length === 0}
                onClick={() => switchAll(!allOn)}>
          <span className="rp-switch-knob" />
        </button>
      </span>
      <span className="c" role="cell">
        <input type="checkbox" className="rp-check" checked={allOn} ref={(el) => { if (el) el.indeterminate = someOn }} disabled readOnly
               aria-label={`View every ${label} list`} title="Comes with Access" />
      </span>
      {ACTIONS.map((a) => {
        const has = open.filter((m) => m.actions.includes(a))
        const ticked = has.filter((m) => rowOf(m).access && rowOf(m)[a]).length
        if (has.length === 0) return <span className="c" role="cell" key={a}><span className="rp-na">—</span></span>
        return (
          <span className="c" role="cell" key={a}>
            <input type="checkbox" className="rp-check" checked={ticked === has.length}
                   ref={(el) => { if (el) el.indeterminate = ticked > 0 && ticked < has.length }}
                   disabled={locked || on === 0} aria-label={`${a} in every ${label} list`}
                   onChange={(e) => setMany(has, (_m, r) => (r.access ? { row: { ...r, [a]: e.target.checked } } : null))} />
          </span>
        )
      })}
      <span className="rp-rights" role="cell"><span className="rp-na">—</span></span>
      <span className="r rp-selectall" role="cell">
        <button type="button" className="rp-mini" disabled={locked || open.length === 0} onClick={() => fillAll(true)}>All</button>
        <button type="button" className="rp-mini" disabled={locked} onClick={() => fillAll(false)}>None</button>
      </span>
    </div>
  )
}

function MenuRow({
  menu, icon, row, perms, locked, setRow, setRowAll, commitRow, baseRole, scope, deep = false,
}: {
  /** A list under a Master section heading: indented one step further. */
  deep?: boolean
  baseRole: string
  scope: string
  commitRow: (menu: MenuDef, row: MenuRight) => void
  menu: MenuDef
  icon: ReactNode
  row: MenuRight
  perms: Record<string, boolean>
  locked: boolean
  setRow: (menu: MenuDef, row: MenuRight, perms?: Record<string, boolean>) => void
  setRowAll: (menu: MenuDef, value: boolean) => void
}) {
  const blockedWhy = whyBlocked(menu, baseRole, scope)
  const blocked = blockedWhy !== null
  // A menu above the role's level is shown off whatever was ticked before: it cannot take effect.
  const off = !row.access || blocked
  return (
    <div className={`rp-row${menu.parent ? ' is-child' : ''}${deep ? ' is-deep' : ''}${off ? ' is-off' : ''}${blocked ? ' is-blocked' : ''}`} role="row">
      <span className="rp-menu" role="cell">
        <span className="rp-menu-icon" aria-hidden>{icon}</span>
        <span className="rp-menu-text">
          <span className="rp-menu-name">{menu.label}</span>
          {menu.note && <span className="rp-menu-path">{menu.note}</span>}
          {blocked && <span className="rp-lock" title={blockedWhy ?? undefined}>{blockedWhy}</span>}
        </span>
      </span>

      <span className="c" role="cell">
        <button type="button" role="switch" aria-checked={row.access && !blocked} aria-label={`Access to ${menu.label}`}
                className={`rp-switch${row.access && !blocked ? ' is-on' : ''}`} disabled={locked || blocked} title={blockedWhy ?? undefined}
                onClick={() => {
                  // Closing a menu takes everything inside it with it.
                  if (row.access) setRow(menu, fullRow(menu, false), Object.fromEntries(menu.rights.map((k) => [k, false])))
                  else setRow(menu, { ...row, access: true })
                }}>
          <span className="rp-switch-knob" />
        </button>
      </span>

      {/* View is what Access grants: a menu you can open is one you can read. */}
      <span className="c" role="cell">
        <input type="checkbox" className="rp-check" checked={row.access} disabled readOnly
               aria-label={`View ${menu.label}`} title="Comes with Access" />
      </span>

      {ACTIONS.map((a) => (
        <span className="c" role="cell" key={a}>
          {menu.actions.includes(a) ? (
            <input type="checkbox" className="rp-check" checked={Boolean(row[a])} disabled={locked || off}
                   aria-label={`${a} in ${menu.label}`}
                   onChange={(e) => setRow(menu, { ...row, [a]: e.target.checked })} />
          ) : <span className="rp-na" title="Nothing to change on this menu">—</span>}
        </span>
      ))}

      <span className="rp-rights" role="cell">
        {menu.rights.length === 0 && !menu.tabs?.length && <span className="rp-na">—</span>}
        {menu.tabs && menu.tabs.length > 0 && (
          <TabsPicker menu={menu} row={row} baseRole={baseRole} disabled={locked || off}
                      onChange={(next) => commitRow(menu, next)} />
        )}
        {menu.rights.map((k) => (
          <button type="button" key={k} className={`rp-chip${perms[k] ? ' is-on' : ''}`}
                  aria-pressed={Boolean(perms[k])} disabled={locked || off} title={DESCRIPTION[k]}
                  onClick={() => setRow(menu, row, { [k]: !perms[k] })}>
            {SHORT[k] ?? k}
          </button>
        ))}
      </span>

      <span className="r rp-selectall" role="cell">
        <button type="button" className="rp-mini" disabled={locked || blocked} onClick={() => setRowAll(menu, true)}>All</button>
        <button type="button" className="rp-mini" disabled={locked} onClick={() => setRowAll(menu, false)}>None</button>
      </span>
    </div>
  )
}

/** Which tabs of a screen a role sees — a drawer from the right edge, opened from
 *  the menu's Other rights cell, like the Form Fields drawer elsewhere. Saved on
 *  the menu's row as `tab_<key>`. A tab never ticked either way follows its old
 *  rule, shown here as Show for lanes and, for Costsheet, for the roles that could
 *  always approve (owner, administrator, manager). */
function TabsPicker({
  menu, row, baseRole, disabled, onChange,
}: {
  menu: MenuDef
  row: MenuRight
  baseRole: string
  disabled: boolean
  onChange: (row: MenuRight) => void
}) {
  const tabs = menu.tabs ?? []
  const byDefault = (key: string) => (key === 'costsheet' ? ['owner', 'admin', 'manager'].includes(baseRole) : true)
  const current = (key: string) => row[`tab_${key}`] ?? byDefault(key)
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState<Record<string, boolean>>({})
  const [search, setSearch] = useState('')
  const shown = tabs.filter((t) => current(t.key)).length

  useEffect(() => {
    if (!open) return
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false) } }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [open])

  function openDrawer() {
    setDraft(Object.fromEntries(tabs.map((t) => [t.key, current(t.key)])))
    setSearch('')
    setOpen(true)
  }
  function save() {
    onChange({ ...row, ...Object.fromEntries(tabs.map((t) => [`tab_${t.key}`, draft[t.key]])) })
    setOpen(false)
  }
  const needle = search.trim().toLowerCase()
  const rows = tabs.filter((t) => !needle || t.label.toLowerCase().includes(needle))

  return (
    <>
      <button type="button" className={`rp-chip rp-tabs-btn${shown > 0 ? ' is-on' : ''}`}
              disabled={disabled} aria-haspopup="dialog" aria-expanded={open} onClick={openDrawer}
              title="Choose which tabs this role sees">
        {shown === tabs.length ? 'All tabs' : shown === 0 ? 'No tabs' : `${shown} of ${tabs.length} tabs`}
        <span aria-hidden> ▸</span>
      </button>
      {open && createPortal(
        <div className="vw-drawer-wrap">
          <div className="vw-drawer-backdrop" onMouseDown={() => setOpen(false)} />
          <aside className="vw-drawer" role="dialog" aria-label={`Tabs shown in ${menu.label}`}>
            <header className="vw-drawer-head">
              <h3>{menu.label} tabs</h3>
              <button type="button" className="vw-drawer-x" aria-label="Close" onClick={() => setOpen(false)}>×</button>
            </header>
            <div className="vw-drawer-search">
              <input type="search" value={search} onChange={(e) => setSearch(e.target.value)}
                     placeholder="Search here…" aria-label="Search tabs" />
            </div>
            <div className="vw-drawer-body">
              <p className="vw-note">
                Which tabs of {menu.label} this role sees. A role with only Costsheet set to Show opens
                {' '}{menu.label} with just that queue.
              </p>
              <h4 className="vw-sec">Tabs</h4>
              {rows.map((t) => (
                <div className="vw-row" key={t.key}>
                  <span className="vw-field-name">{t.label}</span>
                  <div className="vw-seg" role="radiogroup" aria-label={t.label}>
                    {([true, false] as const).map((value) => (
                      <button key={String(value)} type="button" role="radio" aria-checked={draft[t.key] === value}
                              className={draft[t.key] === value ? 'is-on' : undefined}
                              onClick={() => setDraft({ ...draft, [t.key]: value })}>
                        {value ? 'Show' : 'Hide'}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
              {rows.length === 0 && <p className="vw-note">No tab matches.</p>}
            </div>
            <footer className="vw-drawer-foot">
              <button type="button" className="vw-link"
                      onClick={() => setDraft(Object.fromEntries(tabs.map((t) => [t.key, byDefault(t.key)])))}>Default</button>
              <span className="vw-spacer" />
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen(false)}>Cancel</button>
              <button type="button" className="btn btn-primary btn-sm" onClick={save}>Save</button>
            </footer>
          </aside>
        </div>,
        document.body,
      )}
    </>
  )
}

/** Deleting a role is not undoable and changes what its people can do at once, so it says exactly that
 *  and asks for the role's name to be typed before the button wakes up. */
function DeleteRoleDialog({ role, busy, onCancel, onConfirm }: {
  role: OrgRole
  busy: boolean
  onCancel: () => void
  onConfirm: () => void
}) {
  const [typed, setTyped] = useState('')
  const peopleQ = useQuery<Array<{ id: string; full_name: string; role_id: string | null; is_active: boolean }>>(
    `rp-role-members:${role.id}`, () => api.get('/admin/employees'))
  const people = (peopleQ.data ?? []).filter((p) => p.role_id === role.id)
  const menus = Object.values(role.menu_rights ?? {}).filter((r) => r.access).length
  const scope = SCOPES.find((o) => o.value === role.data_scope)?.label ?? role.data_scope
  const level = LEVEL_LABEL[role.base_role] ?? role.base_role
  const held = role.member_count
  const ok = typed.trim().toLowerCase() === role.name.trim().toLowerCase()
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onCancel() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onCancel])
  return (
    <div className="rp-modal-backdrop" onMouseDown={onCancel}>
      <section className="rp-modal rp-del" role="alertdialog" aria-modal="true" aria-label={`Delete role ${role.name}`}
               onMouseDown={(e) => e.stopPropagation()}>
        <header className="rp-del-head">
          <i className="rp-del-ic" aria-hidden>!</i>
          <div>
            <h2 className="rp-modal-title">Delete the role “{role.name}”?</h2>
            <p className="rp-modal-sub">This cannot be undone. Please read what will happen.</p>
          </div>
        </header>
        <div className="rp-del-body">
          <h3>What will be removed</h3>
          <ul>
            <li>The role “{role.name}” itself ({level} level, can see {scope.toLowerCase()}).</li>
            <li>Its menu permissions{menus ? ` — ${menus} ${menus === 1 ? 'menu' : 'menus'} with access` : ''}, including add, edit, delete and other rights set on them.</li>
            <li>Its special permissions, such as approvals and payroll, that were ticked for this role.</li>
          </ul>
          <h3>What happens to its people</h3>
          {held === 0 ? (
            <p className="rp-del-ok">Nobody holds this role, so no one is affected.</p>
          ) : (
            <>
              <p className="rp-del-warn">
                {held} {held === 1 ? 'person holds' : 'people hold'} this role. They will lose everything it gave them right
                away and go back to their basic account level. They may no longer open pages, see their team's data or
                approve requests until you give them another role.
              </p>
              {people.length > 0 && (
                <div className="rp-del-people">
                  {people.map((p) => <span key={p.id} className="rp-chip-static">{p.full_name}</span>)}
                </div>
              )}
            </>
          )}
          <p className="rp-del-note">Their own records (attendance, leave, payslips, tickets and so on) are not deleted.</p>
          <label className="rp-field rp-del-type">
            <span>Type <b>{role.name}</b> to confirm</span>
            <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={role.name} autoFocus />
          </label>
        </div>
        <div className="rp-del-foot">
          <button className="btn btn-sm" onClick={onCancel} disabled={busy}>Cancel</button>
          <button className="btn btn-sm rp-del-btn" onClick={onConfirm} disabled={!ok || busy}>
            {busy ? 'Deleting…' : 'Delete role'}
          </button>
        </div>
      </section>
    </div>
  )
}

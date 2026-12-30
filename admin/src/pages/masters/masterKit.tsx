/* The master lists — every reference list the CRM's dropdowns are filled from,
 * declared once and rendered through one table.
 *
 * Ten-plus lists share a shape: a name, whether it is switched on, and one or
 * two fields of their own. The per-list differences are declared in `LISTS`
 * rather than written out per list, so adding a master is one entry here and
 * one on the server. `MASTER_GROUPS` says which card each list sits on in the
 * Master menu.
 *
 * Deleting a master that anything points at is refused by the server with a
 * sentence saying what is holding it. That refusal is rendered as-is: "42 leads
 * are in this stage" is an instruction, where "409 Conflict" is a puzzle.
 */

import { useState, type ReactNode } from 'react'
import '../../styles/crm.css'
import { useQuery } from '../../lib/useQuery'
import { EmptyState, ErrorNote, Loading } from '../../components/ui'
import { IconCheck, IconEdit, IconGlobe, IconPlus, IconSearch, IconShield, IconTrash } from '../../components/Icons'
import { RowMenu } from '../../components/RowMenu'
import { Pager, usePaged } from '../../components/Pager'
import { crm, crmError } from '../crm/api'
import {
  ColumnSettings, FieldSettings, useColumns, useFieldModes, useFormColumns,
  type ColumnDef, type FieldDef, type FieldSection,
} from '../../components/ViewSettings'
import { Dialog, Field, MasterSelect, OwnerSelect, useTeam } from '../crm/parts'
import { api } from '../../lib/api'

/* ---------------------------------------------------------- master shapes --- */

type FieldKind = 'text' | 'colour' | 'number' | 'check' | 'select' | 'parent' | 'date' | 'user' | 'states' | 'permission'

interface MasterField {
  key: string
  label: string
  kind: FieldKind
  options?: Array<{ value: string; label: string }>
  /** The master list a `parent` field picks from, and what its own parent is. */
  parentKind?: string
  parentOf?: string
  /** A `parent` field narrowed by another field's value — a city's district
   *  by the city's state. Changing that field clears this one. */
  dependsOn?: string
  /** A select that takes half the row instead of all of it. */
  half?: boolean
  hint?: string
  placeholder?: string
  /** Must be filled to save. A name is always required, with or without this. */
  required?: boolean
}

export interface ListDef {
  kind: string
  label: string
  description: string
  columns: Array<{ key: string; label: string }>
  fields: MasterField[]
  /** Filter the list by a parent chosen above it — states by country, and so on. */
  parent?: { kind: string; label: string; field: string }
  /** Keep "Master" in the name on cards and crumbs, where it is the list's
      own name rather than a suffix (Company Master). */
  keepMaster?: boolean
}


const FORECAST_CATEGORIES = [
  { value: 'commit', label: 'Commit' },
  { value: 'best_case', label: 'Best case' },
  { value: 'pipeline', label: 'Pipeline' },
  { value: 'upside', label: 'Upside' },
]

/** Stored values a cell shows by their human label instead. */
const VALUE_LABELS: Record<string, Record<string, string>> = {
  forecast_category: Object.fromEntries(FORECAST_CATEGORIES.map((o) => [o.value, o.label])),
  outcome: { lost: 'Lost', no_decision: 'No decision' },
}

export const LISTS: ListDef[] = [
  {
    kind: 'statuses',
    label: 'Lead Statuses',
    description:
      'Stages a lead moves through. New leads start at the default status; a Won or Lost stage takes the lead out of the pipeline and cancels what was owed on it.',
    columns: [
      { key: 'name', label: 'Status' },
      { key: 'behaviour', label: 'Behaviour' },
      { key: 'colour', label: 'Colour' },
      { key: 'lead_count', label: 'Leads' },
      { key: 'permission', label: 'Permission' },
    ],
    fields: [
      { key: 'name', label: 'Name', kind: 'text', placeholder: 'e.g. Qualified' },
      {
        key: 'behaviour',
        label: 'Behaviour',
        kind: 'select',
        half: true,
        hint: 'What this stage means to the funnel, whatever you call it.',
        options: [
          { value: 'default', label: 'Default — new leads land here' },
          { value: 'in_progress', label: 'In progress' },
          { value: 'won', label: 'Won — out of the pipeline' },
          { value: 'lost', label: 'Lost — out of the pipeline' },
        ],
      },
      { key: 'colour', label: 'Colour', kind: 'colour' },
      { key: 'sort_order', label: 'Order', kind: 'number', placeholder: '10' },
      { key: 'restricted', label: 'Who can move a lead to this status?', kind: 'permission' },
    ],
  },
  {
    kind: 'sources',
    label: 'Lead Sources',
    description: 'Where a lead came from. One source can be marked as the one captured leads land on.',
    columns: [
      { key: 'name', label: 'Source' },
      { key: 'is_intake_default', label: 'Capture default' },
    ],
    fields: [
      { key: 'name', label: 'Name', kind: 'text', placeholder: 'e.g. Website enquiry' },
      {
        key: 'is_intake_default',
        label: 'Captured leads land on this source',
        kind: 'check',
      },
    ],
  },
  {
    kind: 'countries',
    label: 'Country Master',
    description: 'Countries you sell into. States hang off these.',
    columns: [
      { key: 'name', label: 'Country' },
      { key: 'iso2', label: 'ISO' },
      { key: 'dial_code', label: 'Dial code' },
      { key: 'mobile_length', label: 'Mobile digits' },
    ],
    fields: [
      { key: 'name', label: 'Name', kind: 'text', placeholder: 'e.g. India' },
      { key: 'iso2', label: 'ISO code', kind: 'text', placeholder: 'IN' },
      { key: 'dial_code', label: 'Dial code', kind: 'text', placeholder: '+91', hint: 'A + and up to 4 digits.', required: true },
      { key: 'mobile_length', label: 'Mobile number length', kind: 'number', placeholder: '10', required: true,
        hint: 'Digits in a mobile number, without the dial code. Phone boxes stop at this.' },
    ],
  },
  {
    kind: 'states',
    label: 'State Master',
    description:
      'The GST code on a state is what decides CGST + SGST against IGST on a quotation, so it is set here rather than typed per document.',
    columns: [
      { key: 'name', label: 'State' },
      { key: 'country_name', label: 'Country' },
      { key: 'gst_code', label: 'GST code' },
    ],
    fields: [
      { key: 'name', label: 'Name', kind: 'text', placeholder: 'e.g. Maharashtra' },
      { key: 'country_id', label: 'Country', kind: 'parent', parentKind: 'countries' },
      { key: 'gst_code', label: 'GST state code', kind: 'text', placeholder: '27' },
    ],
    parent: { kind: 'countries', label: 'Country', field: 'country_id' },
  },
  {
    kind: 'districts',
    label: 'District Master',
    description: 'Districts, under their state. Cities can be filed under a district.',
    columns: [
      { key: 'name', label: 'District' },
      { key: 'state_name', label: 'State' },
    ],
    fields: [
      { key: 'name', label: 'Name', kind: 'text', placeholder: 'e.g. Pune' },
      { key: 'state_id', label: 'State', kind: 'parent', parentKind: 'states' },
    ],
    parent: { kind: 'states', label: 'State', field: 'state_id' },
  },
  {
    kind: 'cities',
    label: 'City Master',
    description: 'Cities, under the state they belong to. The district is optional and must be one of that state’s.',
    columns: [
      { key: 'name', label: 'City' },
      { key: 'district_name', label: 'District' },
      { key: 'state_name', label: 'State' },
    ],
    fields: [
      { key: 'name', label: 'Name', kind: 'text', placeholder: 'e.g. Mumbai' },
      { key: 'state_id', label: 'State', kind: 'parent', parentKind: 'states' },
      { key: 'district_id', label: 'District (optional)', kind: 'parent', parentKind: 'districts', dependsOn: 'state_id' },
      { key: 'pincode', label: 'PIN code', kind: 'text', placeholder: '6 digits' },
    ],
    parent: { kind: 'states', label: 'State', field: 'state_id' },
  },
  {
    kind: 'work-locations',
    label: 'Work Location Master',
    description: 'Where people work. Picked as Work location on the employee form.',
    columns: [{ key: 'name', label: 'Work location' }],
    fields: [{ key: 'name', label: 'Name', kind: 'text', placeholder: 'e.g. Jaipur' }],
  },
  {
    kind: 'industries',
    label: 'Industry / Vertical',
    description: 'What a lead or customer does, for segmenting the pipeline and setting vertical-wise targets.',
    columns: [{ key: 'name', label: 'Industry' }],
    fields: [{ key: 'name', label: 'Name', kind: 'text', placeholder: 'e.g. Manufacturing' }],
  },
  {
    kind: 'dispositions',
    label: 'Call Disposition',
    description:
      'What a logged call was about. A disposition marked as closing sets the call to Closed by default.',
    columns: [
      { key: 'name', label: 'Disposition' },
      { key: 'closes_interaction', label: 'Closes the call' },
    ],
    fields: [
      { key: 'name', label: 'Name', kind: 'text', placeholder: 'e.g. Call back later' },
      { key: 'closes_interaction', label: 'Choosing this closes the interaction', kind: 'check' },
      { key: 'sort_order', label: 'Order', kind: 'number', placeholder: '10' },
    ],
  },
  {
    kind: 'visit-types',
    label: 'Visit Master',
    description:
      'Kinds of field call. A type that requires an arrival code forces the employee to prove they were there before the visit can start.',
    columns: [
      { key: 'name', label: 'Visit type' },
      { key: 'requires_otp', label: 'Arrival code' },
      { key: 'colour', label: 'Colour' },
    ],
    fields: [
      { key: 'name', label: 'Name', kind: 'text', placeholder: 'e.g. Site visit' },
      { key: 'colour', label: 'Colour', kind: 'colour' },
      { key: 'requires_otp', label: 'Needs an arrival code', kind: 'check' },
      { key: 'sort_order', label: 'Order', kind: 'number', placeholder: '10' },
    ],
  },
  {
    kind: 'opportunity-stages',
    label: 'Opportunity Stages',
    description:
      'The deal pipeline a qualified lead converts into. Entering a stage sets its default win probability and forecast bucket; an opportunity left untouched longer than the stale limit is flagged. Closed stages are fixed at 100% (won) or 0%.',
    columns: [
      { key: 'name', label: 'Stage' },
      { key: 'behaviour', label: 'Behaviour' },
      { key: 'probability', label: 'Probability' },
      { key: 'forecast_category', label: 'Forecast' },
      { key: 'stale_after_days', label: 'Stale after' },
      { key: 'colour', label: 'Colour' },
    ],
    fields: [
      { key: 'name', label: 'Name', kind: 'text', placeholder: 'e.g. Proposal sent' },
      {
        key: 'behaviour',
        label: 'Behaviour',
        kind: 'select',
        options: [
          { value: 'open', label: 'Open — in the pipeline' },
          { value: 'won', label: 'Won' },
          { value: 'lost', label: 'Lost' },
          { value: 'no_decision', label: 'No decision — customer did not buy' },
        ],
      },
      { key: 'probability', label: 'Default probability (%)', kind: 'number', placeholder: '60' },
      {
        key: 'forecast_category',
        label: 'Default forecast category',
        kind: 'select',
        options: [{ value: '', label: '— none —' }, ...FORECAST_CATEGORIES],
      },
      { key: 'stale_after_days', label: 'Stale after (days)', kind: 'number', hint: '0 = never flagged.', placeholder: '14' },
      { key: 'colour', label: 'Colour', kind: 'colour' },
      { key: 'sort_order', label: 'Order', kind: 'number', placeholder: '10' },
    ],
  },
  {
    kind: 'requirement-types',
    label: 'Requirement Types',
    description: 'What a customer is asking for on an opportunity: a new purchase, an upgrade, a renewal.',
    columns: [
      { key: 'name', label: 'Requirement type' },
      { key: 'sort_order', label: 'Order' },
    ],
    fields: [
      { key: 'name', label: 'Name', kind: 'text', placeholder: 'e.g. Renewal / AMC' },
      { key: 'sort_order', label: 'Order', kind: 'number', placeholder: '10' },
    ],
  },
  {
    kind: 'lost-reasons',
    label: 'Lost Reasons',
    description:
      'The reasons a deal can be closed as Lost or No Decision. A reason that needs a competitor will not save without naming who won.',
    columns: [
      { key: 'name', label: 'Reason' },
      { key: 'outcome', label: 'Applies to' },
      { key: 'requires_competitor', label: 'Needs competitor' },
    ],
    fields: [
      { key: 'name', label: 'Name', kind: 'text', placeholder: 'e.g. Price too high' },
      {
        key: 'outcome',
        label: 'Applies to',
        kind: 'select',
        options: [
          { value: 'lost', label: 'Lost' },
          { value: 'no_decision', label: 'No decision' },
        ],
      },
      { key: 'requires_competitor', label: 'The competitor who won must be named', kind: 'check' },
      { key: 'sort_order', label: 'Order', kind: 'number', placeholder: '10' },
    ],
  },
  {
    kind: 'competitors',
    label: 'Competitors',
    description: 'Who you bid against or who is already installed at a customer, for win/loss analysis.',
    columns: [
      { key: 'name', label: 'Competitor' },
      { key: 'website', label: 'Website' },
    ],
    fields: [
      { key: 'name', label: 'Name', kind: 'text', placeholder: 'e.g. Acme Solutions' },
      { key: 'website', label: 'Website', kind: 'text', placeholder: 'https://' },
      { key: 'notes', label: 'Notes', kind: 'text', placeholder: 'Strengths, typical pricing…' },
    ],
  },
  {
    kind: 'territories',
    label: 'Territories',
    description:
      'Sales regions made of whole states. A state can be in one territory only, so a lead\'s state always answers which region it belongs to.',
    columns: [
      { key: 'name', label: 'Territory' },
      { key: 'code', label: 'Code' },
      { key: 'state_names', label: 'States' },
      { key: 'manager_name', label: 'Manager' },
    ],
    fields: [
      { key: 'name', label: 'Name', kind: 'text', placeholder: 'e.g. West Zone' },
      { key: 'code', label: 'Code', kind: 'text', placeholder: 'N' },
      { key: 'manager_id', label: 'Territory manager', kind: 'user' },
      { key: 'sort_order', label: 'Order', kind: 'number', placeholder: '10' },
      { key: 'state_ids', label: 'States', kind: 'states' },
    ],
  },
  {
    kind: 'item-categories',
    label: 'Item Categories',
    description: 'Groups for ERP items. The item form picks its category from this list.',
    columns: [{ key: 'name', label: 'Category' }],
    fields: [
      { key: 'name', label: 'Name', kind: 'text', placeholder: 'e.g. Electronics' },
      { key: 'sort_order', label: 'Order', kind: 'number', placeholder: '10' },
    ],
  },
  {
    kind: 'spare-categories',
    label: 'Category',
    description: 'Groups for Dispatch Master stock. The New stock table picks each spare\u2019s category from this list.',
    columns: [{ key: 'name', label: 'Category' }],
    fields: [
      { key: 'name', label: 'Name', kind: 'text', placeholder: 'e.g. Laptop' },
      { key: 'sort_order', label: 'Order', kind: 'number', placeholder: '10' },
    ],
  },
  {
    kind: 'item-companies',
    label: 'Company Master',
    keepMaster: true,
    description: 'Makes / OEMs whose products you stock. The item form picks its company from this list.',
    columns: [{ key: 'name', label: 'Company' }],
    fields: [
      { key: 'name', label: 'Name', kind: 'text', placeholder: 'e.g. Dell' },
      { key: 'sort_order', label: 'Order', kind: 'number', placeholder: '10' },
    ],
  },
  {
    kind: 'contact-designations',
    label: 'Contact Designations',
    description: 'Job titles of the people you deal with at a customer — not your own staff\'s designations.',
    columns: [{ key: 'name', label: 'Designation' }],
    fields: [
      { key: 'name', label: 'Name', kind: 'text', placeholder: 'e.g. Managing Director' },
      { key: 'sort_order', label: 'Order', kind: 'number', placeholder: '10' },
    ],
  },
]

/* ------------------------------------------------------ view settings defs --- */

/** The columns a master list can show: today's, then the list's other plain
 *  fields (hidden until chosen). The name is the row's identity and stays. */
function masterColumnDefs(list: ListDef): ColumnDef[] {
  const shown = new Set(list.columns.map((c) => c.key))
  const defs: ColumnDef[] = list.columns.map((c) => ({ key: c.key, label: c.label, locked: c.key === 'name' }))
  for (const f of list.fields) {
    if (shown.has(f.key) || f.kind === 'parent' || f.kind === 'user' || f.kind === 'states' || f.kind === 'permission') continue
    defs.push({ key: f.key, label: f.label, initial: false })
  }
  return defs
}

/** The form field a column shows: a picked record's column carries its name
 *  (state_name for state_id), the permission column the `restricted` field. */
function columnFieldKey(list: ListDef, key: string): string {
  for (const f of list.fields) {
    if (f.key === key) return key
    if (f.kind === 'permission' && key === 'permission') return f.key
    if ((f.kind === 'parent' || f.kind === 'user') && key === f.key.replace(/_id$/, '_name')) return f.key
    if (f.kind === 'states' && key === f.key.replace(/_ids$/, '_names')) return f.key
  }
  return key
}

const MASTER_SECTIONS: FieldSection[] = [{ id: 'main', label: 'Details' }]

/** What the server insists on stays fixed: the name, anything the list marks
 *  required, and the country / state a state, district or city hangs off. */
function masterFieldDefs(list: ListDef): FieldDef[] {
  return list.fields.map((f) => ({
    key: f.key,
    label: f.label,
    section: 'main',
    fixed: f.key === 'name' || !!f.required || (f.kind === 'parent' && (f.parentKind === 'countries' || f.parentKind === 'states')),
    optionalOnly: f.kind === 'check' || f.kind === 'select' || f.kind === 'colour' || f.kind === 'permission',
  }))
}

/* ------------------------------------------------------------ master table --- */

export function MasterTable({ list }: { list: ListDef }) {
  const [parentId, setParentId] = useState('')
  const [editing, setEditing] = useState<Record<string, unknown> | null>(null)
  const [adding, setAdding] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [status, setStatus] = useState<'' | 'active' | 'inactive'>('')
  // A field hidden on the form drops out of Columns too.
  const columnDefs = useFormColumns(
    'master:' + list.kind,
    masterFieldDefs(list),
    masterColumnDefs(list).map((c) => ({ ...c, key: columnFieldKey(list, c.key), def: c })),
    [],
    false,
  ).map((c) => c.def)
  const columns = useColumns('master:' + list.kind, columnDefs)

  const rows = useQuery<Array<Record<string, unknown>>>(
    `crm-master-table-${list.kind}-${parentId}`,
    () => crm.masters<Record<string, unknown>>(list.kind, parentId || undefined),
  )

  const data = (rows.data ?? []).filter((row) =>
    (q ? String(row.name ?? '').toLowerCase().includes(q.toLowerCase()) : true)
    && (!status || (status === 'active') === (row.is_active !== false)),
  )
  const { pageRows, pager } = usePaged(data, `${list.kind}|${parentId}|${q}|${status}`)

  /** Reload the table and tell the count tiles above it to recount. */
  const refresh = () => { rows.reload(); window.dispatchEvent(new Event('master-changed')) }

  async function remove(row: Record<string, unknown>) {
    setError(null)
    try {
      await crm.deleteMaster(list.kind, String(row.id))
      refresh()
    } catch (err) {
      setError(crmError(err, 'That entry could not be deleted'))
    }
  }

  async function toggleActive(row: Record<string, unknown>) {
    setError(null)
    try {
      await crm.updateMaster(list.kind, String(row.id), { ...row, is_active: !row.is_active })
      refresh()
    } catch (err) {
      setError(crmError(err, 'That entry could not be changed'))
    }
  }

  return (
    <section className="card mt-card">
      <div className="crm-panel-head">
        <div>
          <h2 className="crm-panel-title">{list.label}</h2>
          <p className="crm-field-hint" style={{ maxWidth: 640 }}>
            {list.description}
          </p>
        </div>
        <div className="crm-panel-link" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          {list.parent && (
            <MasterSelect
              kind={list.parent.kind}
              value={parentId}
              onChange={setParentId}
              placeholder={`All ${list.parent.label.toLowerCase()}s`}
            />
          )}
          <input
            type="search"
            value={q}
            onChange={(event) => setQ(event.target.value)}
            placeholder="Search…"
            aria-label={`Search ${list.label}`}
          />
          <select value={status} onChange={(event) => setStatus(event.target.value as typeof status)} aria-label={`Filter ${list.label} by status`}>
            <option value="">All status</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
          </select>
          <span className="crm-sub">{data.length}</span>
          <ColumnSettings defs={columnDefs} order={columns.pref.order} hidden={columns.pref.hidden}
                          onSave={columns.save} onReset={columns.reset} />
          <button className="btn btn-sm btn-primary" onClick={() => setAdding(true)}>
            <IconPlus size={14} /> Add
          </button>
        </div>
      </div>

      {error && (
        <div style={{ padding: '0 16px 12px' }}>
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}

      {rows.loading ? (
        <Loading />
      ) : data.length === 0 ? (
        <EmptyState
          title={`Nothing on the ${list.label.toLowerCase()} list`}
          body="Add the entries your team should be able to choose from."
          action={
            <button className="btn btn-primary" onClick={() => setAdding(true)}>
              Add the first one
            </button>
          }
        />
      ) : (
        <>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                {columns.visible.map((column) => (
                  <th key={column.key}>{column.label}</th>
                ))}
                <th>Active</th>
                <th style={{ textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.map((row) => (
                <tr key={String(row.id)} style={{ opacity: row.is_active === false ? 0.55 : 1 }}>
                  {columns.visible.map((column) => (
                    <td key={column.key}>{renderCell(column.key, row)}</td>
                  ))}
                  <td>
                    <label className="crm-check">
                      <input
                        type="checkbox"
                        checked={row.is_active !== false}
                        onChange={() => toggleActive(row)}
                      />
                      {row.is_active !== false ? 'On' : 'Off'}
                    </label>
                  </td>
                  <td>
                    <div className="crm-row-actions">
                      <RowMenu vertical label={`More actions for ${String(row.name ?? '')}`} items={[
                        { label: 'Edit', icon: <IconEdit size={14} />, onClick: () => setEditing(row) },
                        { label: 'Delete', icon: <IconTrash size={14} />, onClick: () => remove(row), danger: true },
                      ]} />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Pager pager={pager} noun="item" />
        </>
      )}

      {(adding || editing) && (
        <MasterForm
          list={list}
          row={editing}
          defaultParentId={parentId}
          onClose={() => {
            setAdding(false)
            setEditing(null)
          }}
          onSaved={() => {
            setAdding(false)
            setEditing(null)
            refresh()
          }}
        />
      )}
    </section>
  )
}

function renderCell(key: string, row: Record<string, unknown>): ReactNode {
  const value = row[key]
  if (key === 'colour' && typeof value === 'string') {
    return (
      <span className="crm-pill">
        <span className="crm-pill-dot" style={{ background: value }} />
        {value}
      </span>
    )
  }
  if (key === 'behaviour' && typeof value === 'string') {
    return <span className="crm-pill">{value.replace('_', ' ')}</span>
  }
  if (key === 'permission') {
    if (!row.restricted) return <span className="crm-muted">Everyone</span>
    const names = Array.isArray(row.allowed_names) ? (row.allowed_names as string[]) : []
    const shown = names.slice(0, 3).join(', ') + (names.length > 3 ? ` +${names.length - 3}` : '')
    return <span className="crm-pill" title={names.join(', ')}>🔒 {shown || 'Selected only'}</span>
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return <span className="crm-muted">—</span>
    const shown = value.slice(0, 4).join(', ')
    return value.length > 4 ? `${shown} +${value.length - 4}` : shown
  }
  if (key === 'probability' && typeof value === 'number') return `${value}%`
  if (key === 'stale_after_days' && typeof value === 'number') {
    return value ? `${value} days` : <span className="crm-muted">never</span>
  }
  if (typeof value === 'string' && VALUE_LABELS[key]?.[value]) return VALUE_LABELS[key][value]
  if (typeof value === 'boolean') {
    return value ? <IconCheck size={15} /> : <span className="crm-muted">—</span>
  }
  if (value === null || value === undefined || value === '') return <span className="crm-muted">—</span>
  if (key === 'name') return <span className="crm-strong">{String(value)}</span>
  return String(value)
}

export function MasterForm({
  list,
  row,
  defaultParentId,
  onClose,
  onSaved,
}: {
  list: ListDef
  row: Record<string, unknown> | null
  defaultParentId: string
  onClose: () => void
  /** With the entry the server saved, for a caller that wants to select it. */
  onSaved: (saved?: { name?: string }) => void
}) {
  const [values, setValues] = useState<Record<string, unknown>>(() => {
    const initial: Record<string, unknown> = { is_active: row?.is_active ?? true }
    for (const field of list.fields) {
      initial[field.key] =
        row?.[field.key] ??
        (field.kind === 'check'
          ? false
          : field.kind === 'states'
            ? []
            : field.kind === 'colour'
              ? '#3882F6'
              : field.kind === 'select'
                ? (field.options?.[0]?.value ?? '')
                : field.kind === 'parent' && list.parent?.field === field.key
                  ? defaultParentId
                  : field.kind === 'permission'
                    ? false
                    : '')
      if (field.kind === 'permission') {
        initial.allowed_role_ids = Array.isArray(row?.allowed_role_ids) ? row?.allowed_role_ids : []
        initial.allowed_user_ids = Array.isArray(row?.allowed_user_ids) ? row?.allowed_user_ids : []
      }
    }
    if (list.kind === 'statuses' && !row) initial.behaviour = 'in_progress'
    return initial
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fieldDefs = masterFieldDefs(list)
  const fields = useFieldModes('master:' + list.kind, fieldDefs)
  const fm = fields.mode
  const rq = (key: string) => fm(key) === 'mandatory'

  async function save() {
    setBusy(true)
    setError(null)
    const body: Record<string, unknown> = { is_active: values.is_active !== false }
    for (const field of list.fields) {
      const value = values[field.key]
      if (field.kind === 'number') {
        const blank = value === '' || value === null || value === undefined
        // A blank optional number is left out so the server's default applies
        // (Order -> 0); sending null is refused as "isn't valid".
        if (!blank) body[field.key] = Number(value)
        else if (field.required || fm(field.key) === 'mandatory') body[field.key] = null
      } else if (field.kind === 'check') {
        body[field.key] = Boolean(value)
      } else if (field.kind === 'states') {
        body[field.key] = Array.isArray(value) ? value : []
      } else if (field.kind === 'permission') {
        body[field.key] = Boolean(value)
        body.allowed_role_ids = value ? values.allowed_role_ids ?? [] : []
        body.allowed_user_ids = value ? values.allowed_user_ids ?? [] : []
      } else {
        body[field.key] = value === '' ? null : value
      }
    }
    // A required name is required; sending null would fail validation with a
    // message about the schema rather than about the form.
    if (!String(body.name ?? '').trim()) {
      setError('Give it a name.')
      setBusy(false)
      return
    }
    const missing = list.fields.find(
      (field) =>
        (field.required || fm(field.key) === 'mandatory') && fm(field.key) !== 'hide' &&
        (body[field.key] === null || String(body[field.key]).trim() === '' ||
          (Array.isArray(body[field.key]) && (body[field.key] as unknown[]).length === 0)),
    )
    if (missing) {
      setError(`Fill in ${missing.label}.`)
      setBusy(false)
      return
    }
    try {
      let saved: { name?: string } | undefined
      if (row) await crm.updateMaster(list.kind, String(row.id), body)
      else saved = await crm.createMaster<{ name?: string }>(list.kind, body)
      onSaved(saved)
    } catch (err) {
      setError(crmError(err, 'That entry could not be saved'))
      setBusy(false)
    }
  }

  return (
    <Dialog
      title={row ? `Edit ${String(row.name ?? '')}` : `Add to ${list.label}`}
      onClose={onClose}
      headAction={
        <FieldSettings defs={fieldDefs} sections={MASTER_SECTIONS} modes={fields.modes} order={fields.order}
                       onSave={fields.save} onReset={fields.reset} />
      }
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" onClick={save} disabled={busy}>
            {busy ? 'Saving…' : 'Save'}
          </button>
        </>
      }
    >
      <div className="crm-form">
        {error && (
          <div className="crm-form-wide">
            <ErrorNote>{error}</ErrorNote>
          </div>
        )}
        {fields.orderOf('main').map((key) => {
          const field = list.fields.find((f) => f.key === key)
          if (!field || fm(key) === 'hide') return null
          const value = values[field.key]
          const set = (next: unknown) =>
            setValues((current) => {
              const updated = { ...current, [field.key]: next }
              // A district chosen under the old state is not one of the new state's.
              for (const other of list.fields) {
                if (other.dependsOn === field.key && current[field.key] !== next) updated[other.key] = ''
              }
              return updated
            })
          if (field.kind === 'check') {
            return (
              <div className="crm-field crm-form-wide" key={field.key}>
                <label className="crm-check">
                  <input
                    type="checkbox"
                    checked={Boolean(value)}
                    onChange={(event) => set(event.target.checked)}
                  />
                  {field.label}
                </label>
                {field.hint && <span className="crm-field-hint">{field.hint}</span>}
              </div>
            )
          }
          if (field.kind === 'select') {
            return (
              <Field key={field.key} label={field.label} hint={field.hint} wide={!field.half}>
                <select value={String(value ?? '')} onChange={(event) => set(event.target.value)}>
                  {(field.options ?? []).map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </Field>
            )
          }
          if (field.kind === 'parent') {
            return (
              <Field key={field.key} label={field.label} hint={field.hint} required={rq(field.key)}>
                <MasterSelect
                  kind={field.parentKind!}
                  value={String(value ?? '')}
                  onChange={set}
                  parentId={field.dependsOn ? String(values[field.dependsOn] ?? '') : undefined}
                  placeholder="—"
                />
              </Field>
            )
          }
          if (field.kind === 'date') {
            return (
              <Field key={field.key} label={field.label} hint={field.hint} required={rq(field.key)}>
                <input type="date" value={String(value ?? '')} onChange={(event) => set(event.target.value)} />
              </Field>
            )
          }
          if (field.kind === 'user') {
            return (
              <Field key={field.key} label={field.label} hint={field.hint} required={rq(field.key)}>
                <OwnerSelect value={String(value ?? '')} onChange={set} placeholder="— nobody —" />
              </Field>
            )
          }
          if (field.kind === 'permission') {
            return (
              <Field key={field.key} label={field.label} wide>
                <PermissionPicker
                  restricted={Boolean(value)}
                  roleIds={(values.allowed_role_ids as string[]) ?? []}
                  userIds={(values.allowed_user_ids as string[]) ?? []}
                  onChange={(next) => setValues((current) => ({ ...current, ...next }))}
                />
              </Field>
            )
          }
          if (field.kind === 'states') {
            return (
              <Field key={field.key} label={field.label} hint={field.hint} wide required={rq(field.key)}>
                <StatePicker value={Array.isArray(value) ? (value as string[]) : []} onChange={set} />
              </Field>
            )
          }
          if (field.kind === 'colour') {
            return (
              <Field key={field.key} label={field.label} required={rq(field.key)}>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input
                    className="crm-swatch"
                    type="color"
                    value={String(value ?? '#3882F6')}
                    onChange={(event) => set(event.target.value)}
                    aria-label={field.label}
                  />
                  <input placeholder="#3882F6" value={String(value ?? '')} onChange={(event) => set(event.target.value)} />
                </div>
              </Field>
            )
          }
          return (
            <Field key={field.key} label={field.label} hint={field.hint} required={field.required || field.key === 'name' || rq(field.key)}>
              <input
                value={String(value ?? '')}
                onChange={(event) => set(event.target.value)}
                placeholder={field.placeholder}
                inputMode={field.kind === 'number' ? 'decimal' : undefined}
              />
            </Field>
          )
        })}
      </div>
    </Dialog>
  )
}

/** Everyone, or only the roles and people ticked here. */
function PermissionPicker({ restricted, roleIds, userIds, onChange }: {
  restricted: boolean
  roleIds: string[]
  userIds: string[]
  onChange: (next: { restricted?: boolean; allowed_role_ids?: string[]; allowed_user_ids?: string[] }) => void
}) {
  const roles = useQuery<Array<{ id: string; name: string }>>('org-roles', () => api.get('/roles'))
  const team = useTeam()
  const modes = [
    { on: false, title: 'Everyone', text: 'Anybody who works on the lead can move it here.', icon: <IconGlobe size={16} /> },
    { on: true, title: 'Only selected', text: 'Only the roles and people you tick below.', icon: <IconShield size={16} /> },
  ]
  return (
    <div className="mt-perm">
      <div className="mt-perm-modes" role="radiogroup">
        {modes.map((m) => (
          <button key={m.title} type="button" role="radio" aria-checked={restricted === m.on}
                  className={`mt-perm-mode${restricted === m.on ? ' is-on' : ''}`}
                  onClick={() => onChange({ restricted: m.on })}>
            <span className="mt-perm-icon">{m.icon}</span>
            <span className="mt-perm-text"><b>{m.title}</b><small>{m.text}</small></span>
            <span className="mt-perm-radio" aria-hidden />
          </button>
        ))}
      </div>
      {restricted && (
        <div className="mt-perm-lists">
          <PermList title="Roles" loading={roles.loading} failed={Boolean(roles.error)}
                    items={(roles.data ?? []).map((r) => ({ id: r.id, name: r.name }))}
                    chosen={roleIds} onChange={(ids) => onChange({ allowed_role_ids: ids })} />
          <PermList title="People" loading={!team.data} searchable
                    items={(team.data ?? []).map((u) => ({ id: u.id, name: u.full_name }))}
                    chosen={userIds} onChange={(ids) => onChange({ allowed_user_ids: ids })} />
        </div>
      )}
      <p className="mt-perm-note">
        Leads already in this status stay where they are. Only moving a lead here is limited, from every screen.
      </p>
    </div>
  )
}

/** One box of ticks in the permission picker: a head with the count and Clear,
 *  an optional search, and the list. */
function PermList({ title, items, chosen, onChange, loading, failed, searchable }: {
  title: string
  items: Array<{ id: string; name: string }>
  chosen: string[]
  onChange: (ids: string[]) => void
  loading?: boolean
  failed?: boolean
  searchable?: boolean
}) {
  const [q, setQ] = useState('')
  const shown = items.filter((i) => i.name.toLowerCase().includes(q.trim().toLowerCase()))
  const flip = (id: string) => onChange(chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id])
  return (
    <div className="mt-perm-col">
      <div className="mt-perm-head">
        <span>{title}</span>
        {chosen.length > 0 && <span className="mt-perm-count">{chosen.length} chosen</span>}
        {chosen.length > 0 && <button type="button" className="mt-perm-clear" onClick={() => onChange([])}>Clear</button>}
      </div>
      <div className="mt-perm-box">
        {searchable && (
          <div className="mt-perm-search">
            <IconSearch size={13} />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${title.toLowerCase()}…`} aria-label={`Search ${title}`} />
          </div>
        )}
        <div className="mt-perm-items">
          {loading ? <Loading /> : failed ? <span className="crm-muted">{title} could not be loaded.</span>
            : shown.length === 0 ? <span className="mt-perm-empty">No match</span>
            : shown.map((item) => (
              <label key={item.id} className={`mt-perm-row${chosen.includes(item.id) ? ' is-on' : ''}`}>
                <input type="checkbox" checked={chosen.includes(item.id)} onChange={() => flip(item.id)} />
                <span>{item.name}</span>
              </label>
            ))}
        </div>
      </div>
    </div>
  )
}

/** Tick the states a territory is made of. States already in another
 *  territory are still offered: the server refuses the clash with a sentence
 *  naming the other territory, which says more than a greyed-out box would. */
function StatePicker({ value, onChange }: { value: string[]; onChange: (next: string[]) => void }) {
  const states = useQuery<Array<{ id: string; name: string; is_active: boolean }>>(
    'crm-master-states-all',
    () => crm.masters('states'),
  )
  if (states.loading) return <Loading />
  const chosen = new Set(value)
  const toggle = (id: string) =>
    onChange(chosen.has(id) ? value.filter((v) => v !== id) : [...value, id])
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))', gap: 6, maxHeight: 240, overflowY: 'auto' }}>
      {(states.data ?? [])
        .filter((state) => state.is_active || chosen.has(state.id))
        .map((state) => (
          <label key={state.id} className="crm-check">
            <input type="checkbox" checked={chosen.has(state.id)} onChange={() => toggle(state.id)} />
            {state.name}
          </label>
        ))}
    </div>
  )
}

/* ------------------------------------------------------------ the cards --- */

export interface MasterGroup {
  key: string
  title: string
  description: string
  /** Master lists on this card, opened at /masters/<kind>. */
  kinds: string[]
  /** Masters that have their own screens elsewhere, linked rather than copied. */
  links?: Array<{ label: string; to: string }>
  /** The order the card's rows read in, by a link's `to` or a list's kind. Anything not named follows. */
  rowOrder?: string[]
  /** Set when the family has its own page and sidebar link instead of a card
      on the Master menu. Its lists open at `<path>/<kind>`. */
  path?: string
}

/** The Master menu's cards, in the order they are shown. */
export const MASTER_GROUPS: MasterGroup[] = [
  {
    key: 'geography',
    title: 'Geography',
    description: 'Where leads and customers are — and, through the state, which GST applies.',
    kinds: ['countries', 'states', 'districts', 'cities', 'work-locations'],
    links: [{ label: 'Stations', to: '/masters/erp/stations' }],
    rowOrder: ['countries', 'states', 'districts', 'cities', '/masters/erp/stations', 'work-locations'],
  },
  {
    key: 'lead',
    title: 'Lead Master',
    description: 'How a lead is described from the moment it is captured.',
    kinds: ['statuses', 'sources', 'industries', 'requirement-types'],
  },
  {
    key: 'inventory',
    title: 'Inventory Masters',
    description: 'Items and the lists an item is described from: companies, categories, units, tax codes, stores and racks.',
    kinds: ['item-categories'],
    links: [
      { label: 'Items', to: '/masters/erp/items' },
      { label: 'Companies', to: '/masters/erp/companies' },
      { label: 'Sub Categories', to: '/masters/erp/subcategories' },
      { label: 'Units', to: '/masters/erp/units' },
      { label: 'HSN / SAC', to: '/masters/erp/hsn' },
      { label: 'Stores', to: '/masters/erp/warehouses' },
      { label: 'Racks', to: '/masters/erp/racks' },
    ],
    rowOrder: [
      '/masters/erp/items', '/masters/erp/companies', 'item-categories', '/masters/erp/subcategories', '/masters/erp/units',
      '/masters/erp/hsn', '/masters/erp/warehouses', '/masters/erp/racks',
    ],
  },
  {
    key: 'ledger',
    title: 'Ledger Master',
    description: 'Ledgers and the chart of accounts they sit in.',
    kinds: [],
    links: [
      { label: 'Ledger', to: '/masters/erp/ledgers' },
      { label: 'List of accounts', to: '/masters/erp/accounts' },
    ],
  },
  {
    key: 'update',
    title: 'Update Master',
    description: 'Set many records at once: ledger openings and stock openings.',
    kinds: [],
    links: [
      { label: 'Ledger Openings', to: '/masters/erp/ledger-openings' },
      { label: 'Stock Openings', to: '/masters/erp/stock-openings' },
    ],
  },
  {
    key: 'sales',
    title: 'Sales Master',
    description: 'What the opportunity pipeline, forecast and win/loss analysis stand on.',
    kinds: ['opportunity-stages', 'lost-reasons', 'competitors', 'territories', 'contact-designations'],
    path: '/sales-master',
  },
  {
    key: 'service',
    title: 'Service Master',
    description: 'How support calls and field visits are classified.',
    kinds: ['dispositions', 'visit-types'],
  },
  {
    key: 'organisation',
    title: 'Organisation Master',
    description: 'Your own company’s structure — kept on its own screens.',
    kinds: [],
    links: [
      { label: 'Department', to: '/departments' },
      { label: 'Designation', to: '/designations' },
      { label: 'Branch', to: '/branches' },
      { label: 'Location', to: '/locations' },
      { label: 'Holiday', to: '/holidays' },
    ],
  },
  {
    key: 'dispatch',
    title: 'Dispatch Master',
    description: 'Fresh spares sent out — a register of its own.',
    kinds: ['spare-categories'],
    links: [{ label: 'Stock', to: '/masters/dispatch-stock' }],
    rowOrder: ['/masters/dispatch-stock', 'spare-categories'],
  },
]

/** A list's label without the trailing "Master", for use on a card. */
export function shortLabel(list: ListDef): string {
  return list.keepMaster ? list.label : list.label.replace(/\s+Master$/, '')
}

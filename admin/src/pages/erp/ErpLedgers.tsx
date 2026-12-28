/* Master -> ERP Master -> Ledger: a party's own account — name, group, station,
 * opening balance, credit terms, tax and bank details. Nothing posts to a ledger
 * yet, so its balance is its opening balance. */

import { Fragment, useState, type ReactNode } from 'react'
import { useQuery } from '../../lib/useQuery'
import { EmptyState, ErrorNote, Loading } from '../../components/ui'
import { Pager, usePaged } from '../../components/Pager'
import { IconBuilding, IconEdit, IconPlus, IconSearch, IconTrash } from '../../components/Icons'
import { ColumnSettings, FieldSettings, useColumns, useFieldModes, useFormColumns, type ColumnDef, type FieldDef, type FieldSection } from '../../components/ViewSettings'
import RowShare from '../../components/RowShare'
import ImportExport from '../../components/ImportExport'
import { dateCell, formIo, numCell, pickCell, type FormIo } from './ioFields'
import { IconSliders } from '../../components/Icons'
import { crm } from '../crm/api'
import TreeSelect from '../../components/TreeSelect'
import { DateText, Dialog, Field, SearchSelect, newestFirst, useAccess, useRun } from './parts'

import { erp, rupees, type AccountGroup, type Ledger, type Salesman } from './api'
import { SalesmanForm } from './ErpSalesmen'

/** The first list in the Account group dropdown: who the ledger is a party to. */
export const PARTY_GROUPS: Array<[string, string]> = [
  ['Sundry Debtors', 'Sundry Debtors — customer'],
  ['Sundry Creditors', 'Sundry Creditors — supplier'],
  ['Sundry Debtors & Creditors', 'Both — customer and supplier'],
]
const LEDGER_TYPES: Array<[Ledger['ledger_type'], string]> = [
  ['unregistered', 'Unregistered'], ['registered', 'Registered'], ['composition', 'Composition'],
  ['consumer', 'Consumer'], ['overseas', 'Overseas'],
]
const BILL_AT: Array<[Ledger['bill_at'], string]> = [
  ['sale_bill_setting', 'As Sale Bill Setting'], ['mrp', 'MRP'], ['retail', 'Retail rate'],
  ['wholesale', 'Wholesale rate'], ['special', 'Special rate'],
]

const BLANK = {
  code: '', name: '', account_group: 'Sundry Debtors', station: '', mail_to: '', address1: '', address2: '', address3: '',
  country: 'India', state: '', city: '', pincode: '', category: '', balancing_method: 'bill_by_bill',
  opening_balance: '', opening_type: 'dr', credit_days: '0', credit_limit: '', mobile: '', whatsapp: '', mobile1: '',
  ledger_type: 'unregistered', gstin: '', pan: '', contact_person: '', designation: '', email: '', dob: '',
  anniversary: '', website: '', bank_holder: '', bank_name: '', bank_account: '', ifsc: '', bank_branch: '',
  bill_at: 'sale_bill_setting', salesman: '', area_route: '', notes: '', is_active: true,
}
type Form = typeof BLANK

const balanceText = (l: Ledger) => {
  const n = Number(l.balance || 0)
  return n === 0 ? '—' : `${rupees(n)} ${l.balance_type === 'cr' ? 'Cr' : 'Dr'}`
}

const COLUMNS: Array<ColumnDef & { td: (l: Ledger) => ReactNode; className?: string }> = [
  { key: 'name', label: 'Ledger name', locked: true, td: (l) => (
    <>
      <b>{l.name}</b>
      {l.account_group && <span className="crm-sub"> · {l.account_group}</span>}
    </>
  ) },
  { key: 'code', label: 'Code', initial: false, td: (l) => <span className="crm-code">{l.code}</span> },
  { key: 'station', label: 'Station', td: (l) => l.station ?? '—' },
  { key: 'mobile', label: 'Mobile', initial: false, td: (l) => l.mobile ?? '—' },
  { key: 'whatsapp', label: 'WhatsApp no.', initial: false, td: (l) => l.whatsapp ?? '—' },
  { key: 'mobile1', label: 'Mobile no. 1', initial: false, td: (l) => l.mobile1 ?? '—' },
  { key: 'gstin', label: 'GSTIN', initial: false, td: (l) => l.gstin ?? '—' },
  { key: 'balance', label: '₹ Balance', className: 'crm-nowrap', td: (l) => balanceText(l) },
  { key: 'account_group', label: 'Account group', initial: false, td: (l) => l.account_group },
  { key: 'mail_to', label: 'Mail to', initial: false, td: (l) => l.mail_to ?? '—' },
  { key: 'address', label: 'Address', initial: false, td: (l) => [l.address1, l.address2, l.address3].filter(Boolean).join(', ') || '—' },
  { key: 'country', label: 'Country', initial: false, td: (l) => l.country ?? '—' },
  { key: 'state', label: 'State', initial: false, td: (l) => l.state ?? '—' },
  { key: 'city', label: 'City', initial: false, td: (l) => l.city ?? '—' },
  { key: 'pincode', label: 'PIN code', initial: false, td: (l) => l.pincode ?? '—' },
  { key: 'email', label: 'Email', initial: false, td: (l) => l.email ?? '—' },
  { key: 'pan', label: 'PAN', initial: false, td: (l) => l.pan ?? '—' },
  { key: 'ledger_type', label: 'Ledger type', initial: false, td: (l) => LEDGER_TYPES.find(([k]) => k === l.ledger_type)?.[1] ?? l.ledger_type },
  { key: 'contact_person', label: 'Contact person', initial: false, td: (l) => l.contact_person ?? '—' },
  { key: 'designation', label: 'Designation', initial: false, td: (l) => l.designation ?? '—' },
  { key: 'dob', label: 'Date of birth', initial: false, td: (l) => <DateText iso={l.dob} /> },
  { key: 'anniversary', label: 'Anniversary date', initial: false, td: (l) => <DateText iso={l.anniversary} /> },
  { key: 'website', label: 'Website', initial: false, td: (l) => l.website ?? '—' },
  { key: 'category', label: 'Category', initial: false, td: (l) => l.category ?? '—' },
  { key: 'balancing_method', label: 'Balancing method', initial: false, td: (l) => (l.balancing_method === 'on_account' ? 'On account' : 'Bill by bill') },
  { key: 'opening_balance', label: 'Opening balance', initial: false, className: 'crm-nowrap', td: (l) => (Number(l.opening_balance || 0) ? `${rupees(l.opening_balance)} ${l.opening_type === 'cr' ? 'Cr' : 'Dr'}` : '—') },
  { key: 'credit_days', label: 'Credit days', initial: false, className: 'crm-nowrap', td: (l) => String(l.credit_days) },
  { key: 'credit_limit', label: 'Credit limit', initial: false, className: 'crm-nowrap', td: (l) => (l.credit_limit ? rupees(l.credit_limit) : '—') },
  { key: 'bank_holder', label: 'Account holder name', initial: false, td: (l) => l.bank_holder ?? '—' },
  { key: 'bank_name', label: 'Bank name', initial: false, td: (l) => l.bank_name ?? '—' },
  { key: 'bank_account', label: 'Account no.', initial: false, td: (l) => l.bank_account ?? '—' },
  { key: 'ifsc', label: 'IFSC', initial: false, td: (l) => l.ifsc ?? '—' },
  { key: 'bank_branch', label: 'Branch', initial: false, td: (l) => l.bank_branch ?? '—' },
  { key: 'bill_at', label: 'Bill at', initial: false, td: (l) => BILL_AT.find(([k]) => k === l.bill_at)?.[1] ?? l.bill_at },
  { key: 'salesman', label: 'Salesman', initial: false, td: (l) => l.salesman ?? '—' },
  { key: 'area_route', label: 'Area / Route', initial: false, td: (l) => l.area_route ?? '—' },
  { key: 'notes', label: 'Notes', initial: false, td: (l) => l.notes ?? '—' },
  { key: 'status', label: 'Status', initial: false, td: (l) => (l.is_active ? 'Active' : 'Inactive') },
]

/** What the ledger form can show, make mandatory or hide. The name, group,
 *  station, state and mobile number are what the server needs. */
const LEDGER_SECTIONS: FieldSection[] = [
  { id: 'general', label: 'General info' },
  { id: 'balance', label: 'Balance' },
  { id: 'numbers', label: 'Contact numbers' },
  { id: 'tax', label: 'GST / Tax Details' },
  { id: 'contact', label: 'Contact Info' },
  { id: 'bank', label: 'Bank Details' },
  { id: 'others', label: 'Others' },
]
const LEDGER_FIELDS: FieldDef[] = [
  { key: 'name', label: 'Ledger name', section: 'general', fixed: true },
  { key: 'account_group', label: 'Account group', section: 'general', fixed: true },
  { key: 'station', label: 'Station', section: 'general', fixed: true },
  { key: 'mail_to', label: 'Mail to', section: 'general' },
  { key: 'address', label: 'Address', section: 'general' },
  { key: 'country', label: 'Country', section: 'general' },
  { key: 'state', label: 'State', section: 'general', fixed: true },
  { key: 'city', label: 'City', section: 'general' },
  { key: 'pincode', label: 'PIN code', section: 'general' },
  { key: 'category', label: 'Ledger category', section: 'general' },
  { key: 'status', label: 'Status', section: 'general', optionalOnly: true },
  { key: 'balancing_method', label: 'Balancing method', section: 'balance', optionalOnly: true },
  { key: 'opening_balance', label: 'Opening balance', section: 'balance' },
  { key: 'credit_days', label: 'Credit days', section: 'balance' },
  { key: 'credit_limit', label: 'Credit limit', section: 'balance' },
  { key: 'mobile', label: 'Mobile no.', section: 'numbers', fixed: true },
  { key: 'whatsapp', label: 'WhatsApp no.', section: 'numbers' },
  { key: 'mobile1', label: 'Mobile no. 1', section: 'numbers' },
  { key: 'ledger_type', label: 'Ledger type', section: 'tax', optionalOnly: true },
  { key: 'gstin', label: 'GSTIN', section: 'tax' },
  { key: 'pan', label: 'PAN', section: 'tax' },
  { key: 'contact_person', label: 'Contact person', section: 'contact' },
  { key: 'designation', label: 'Designation', section: 'contact' },
  { key: 'email', label: 'Email', section: 'contact' },
  { key: 'dob', label: 'Date of birth', section: 'contact' },
  { key: 'anniversary', label: 'Anniversary date', section: 'contact' },
  { key: 'website', label: 'Website', section: 'contact' },
  { key: 'bank_holder', label: 'Account holder name', section: 'bank' },
  { key: 'bank_name', label: 'Bank name', section: 'bank' },
  { key: 'bank_account', label: 'Account no.', section: 'bank' },
  { key: 'ifsc', label: 'IFSC', section: 'bank' },
  { key: 'bank_branch', label: 'Branch', section: 'bank' },
  { key: 'bill_at', label: 'Bill at', section: 'others', optionalOnly: true },
  { key: 'salesman', label: 'Salesman', section: 'others' },
  { key: 'area_route', label: 'Area / Route', section: 'others' },
  { key: 'notes', label: 'Notes', section: 'others' },
]

// Import / export: the ledger form's fields, in its order, with its labels.
const IO: FormIo<Ledger>[] = [
  { key: 'name', label: 'Ledger name', required: true, sample: 'Gupta Medical', get: (l) => l.name },
  { key: 'account_group', label: 'Account group', required: true, sample: 'Sundry Debtors', get: (l) => l.account_group },
  { key: 'station', label: 'Station', sample: 'Chittorgarh Town', get: (l) => l.station },
  { key: 'mail_to', label: 'Mail to', sample: 'Gupta Medical', get: (l) => l.mail_to },
  { key: 'address1', field: 'address', label: 'Address', sample: '12 Main Market', get: (l) => l.address1 },
  { key: 'address2', field: 'address', label: 'Address line 2', sample: 'Near Bus Stand', get: (l) => l.address2 },
  { key: 'address3', field: 'address', label: 'Address line 3', sample: 'Station Road', get: (l) => l.address3 },
  { key: 'country', label: 'Country', sample: 'India', get: (l) => l.country },
  { key: 'state', label: 'State', required: true, sample: 'Rajasthan', get: (l) => l.state },
  { key: 'city', label: 'City', sample: 'Chittorgarh', get: (l) => l.city },
  { key: 'pincode', label: 'PIN code', sample: '312001', get: (l) => l.pincode },
  { key: 'category', label: 'Ledger category', sample: 'Retail', get: (l) => l.category },
  { key: 'status', label: 'Status', sample: 'Active', get: (l) => (l.is_active ? 'Active' : 'Inactive') },
  { key: 'balancing_method', label: 'Balancing method', sample: 'Bill by bill', get: (l) => BALANCING.find(([k]) => k === l.balancing_method)?.[1] ?? l.balancing_method },
  { key: 'opening_balance', label: 'Opening balance', sample: '0', get: (l) => l.opening_balance },
  { key: 'opening_type', field: 'opening_balance', label: 'Dr / Cr', sample: 'Dr', get: (l) => (l.opening_type === 'cr' ? 'Cr' : 'Dr') },
  { key: 'credit_days', label: 'Credit days', sample: '0', get: (l) => l.credit_days },
  { key: 'credit_limit', label: 'Credit limit ₹', sample: '50000', get: (l) => l.credit_limit },
  { key: 'mobile', label: 'Mobile no.', required: true, sample: '9098789878', get: (l) => l.mobile },
  { key: 'whatsapp', label: 'WhatsApp no.', sample: '9876543210', get: (l) => l.whatsapp },
  { key: 'mobile1', label: 'Mobile no. 1', sample: '9876543211', get: (l) => l.mobile1 },
  { key: 'ledger_type', label: 'Ledger type', sample: 'Registered', get: (l) => LEDGER_TYPES.find(([k]) => k === l.ledger_type)?.[1] ?? l.ledger_type },
  { key: 'gstin', label: 'GSTIN', sample: '08ABCDE1234F1Z5', get: (l) => l.gstin },
  { key: 'pan', label: 'PAN', sample: 'ABCDE1234F', get: (l) => l.pan },
  { key: 'contact_person', label: 'Contact person', sample: 'Rahul Gupta', get: (l) => l.contact_person },
  { key: 'designation', label: 'Designation', sample: 'Owner', get: (l) => l.designation },
  { key: 'email', label: 'Email', sample: 'demo@example.com', get: (l) => l.email },
  { key: 'dob', label: 'Date of birth', sample: '1985-06-20', get: (l) => l.dob },
  { key: 'anniversary', label: 'Anniversary date', sample: '2010-02-14', get: (l) => l.anniversary },
  { key: 'website', label: 'Website', sample: 'www.example.com', get: (l) => l.website },
  { key: 'bank_holder', label: 'Account holder name', sample: 'Gupta Medical', get: (l) => l.bank_holder },
  { key: 'bank_name', label: 'Bank name', sample: 'HDFC Bank', get: (l) => l.bank_name },
  { key: 'bank_account', label: 'Account no.', sample: '50100123456789', get: (l) => l.bank_account },
  { key: 'ifsc', label: 'IFSC', sample: 'HDFC0001234', get: (l) => l.ifsc },
  { key: 'bank_branch', label: 'Branch', sample: 'Chittorgarh', get: (l) => l.bank_branch },
  { key: 'bill_at', label: 'Bill at', sample: 'As Sale Bill Setting', get: (l) => BILL_AT.find(([k]) => k === l.bill_at)?.[1] ?? l.bill_at },
  { key: 'salesman', label: 'Salesman', sample: 'Ramesh Kumar', get: (l) => l.salesman },
  { key: 'area_route', label: 'Area / Route', sample: 'Route 1', get: (l) => l.area_route },
  { key: 'notes', label: 'Notes', sample: 'Demo ledger', get: (l) => l.notes },
]
const BALANCING: Array<[string, string]> = [['bill_by_bill', 'Bill by bill'], ['on_account', 'On account']]

const buildFromRow = (r: Record<string, string>) => {
  const text = Object.fromEntries(Object.keys(BLANK).filter((k) => typeof (BLANK as Record<string, unknown>)[k] === 'string' && r[k] !== undefined).map((k) => [k, (r[k] ?? '').trim()]))
  return toBody({
    ...BLANK, ...text,
    country: text.country || BLANK.country,
    account_group: text.account_group || BLANK.account_group,
    opening_type: pickCell(r.opening_type, 'Dr / Cr', [['dr', 'Dr'], ['cr', 'Cr']], 'dr'),
    opening_balance: numCell(r.opening_balance, 'Opening balance', '0')!,
    credit_days: numCell(r.credit_days, 'Credit days', '0')!,
    credit_limit: numCell(r.credit_limit, 'Credit limit ₹', '') ?? '',
    balancing_method: pickCell(r.balancing_method, 'Balancing method', BALANCING, BLANK.balancing_method),
    ledger_type: pickCell(r.ledger_type, 'Ledger type', LEDGER_TYPES, BLANK.ledger_type),
    bill_at: pickCell(r.bill_at, 'Bill at', BILL_AT, BLANK.bill_at),
    dob: dateCell(r.dob, 'Date of birth') ?? '',
    anniversary: dateCell(r.anniversary, 'Anniversary date') ?? '',
    is_active: pickCell(r.status, 'Status', [['active', 'Active'], ['inactive', 'Inactive']], 'active') === 'active',
  } as Form)
}
const toBody = (f: Form) => ({
  code: f.code || null, name: f.name.trim(), account_group: f.account_group, station: f.station || null,
  mail_to: f.mail_to || null, address1: f.address1 || null, address2: f.address2 || null, address3: f.address3 || null,
  country: f.country || null, state: f.state || null, city: f.city || null, pincode: f.pincode || null,
  category: f.category || null, balancing_method: f.balancing_method,
  opening_balance: f.opening_balance === '' ? '0' : f.opening_balance, opening_type: f.opening_type,
  credit_days: Number(f.credit_days || 0), credit_limit: f.credit_limit === '' ? null : f.credit_limit,
  mobile: f.mobile || null, whatsapp: f.whatsapp || null, mobile1: f.mobile1 || null,
  ledger_type: f.ledger_type, gstin: f.gstin || null, pan: f.pan || null,
  contact_person: f.contact_person || null, designation: f.designation || null, email: f.email || null,
  dob: f.dob || null, anniversary: f.anniversary || null, website: f.website || null,
  bank_holder: f.bank_holder || null, bank_name: f.bank_name || null, bank_account: f.bank_account || null,
  ifsc: f.ifsc || null, bank_branch: f.bank_branch || null, bill_at: f.bill_at,
  salesman: f.salesman || null, area_route: f.area_route || null, notes: f.notes || null, is_active: f.is_active,
})

export default function Ledgers() {
  const { can } = useAccess()
  const manage = can('can_manage_erp_masters')
  const COLS = useFormColumns('erp-ledger-form', LEDGER_FIELDS, COLUMNS, [], false)
  const io = formIo(IO, useFieldModes('erp-ledger-form', LEDGER_FIELDS))
  const columns = useColumns('erp-ledgers', COLS)
  const [q, setQ] = useState('')
  const [editing, setEditing] = useState<Ledger | 'new' | null>(null)
  const [picked, setPicked] = useState<string | null>(null)
  const list = useQuery(`erp-ledgers-${q}`, () => erp.ledgers({ q: q.trim() || undefined }))
  const removing = useRun(() => list.reload())
  const [filters, setFilters] = useState<LedgerFilters>(NO_FILTERS)
  const [filtering, setFiltering] = useState(false)
  const all = list.data ?? []
  const extra = Object.entries(filters).filter(([k, v]) => v !== NO_FILTERS[k as keyof LedgerFilters]).length
  const rows = newestFirst(all).filter((l) => matches(l, filters))
  const { pageRows, pager } = usePaged(rows, `${q}|${JSON.stringify(filters)}`)
  const current = rows.find((l) => l.id === picked) ?? pageRows[0]

  function remove(l: Ledger) {
    if (!window.confirm(`Delete the ledger “${l.name}”? This cannot be undone.`)) return
    void removing.run(() => erp.deleteLedger(l.id), 'That ledger could not be deleted')
  }

  return (
    <>
      <div className="crm-bar itl-bar">
        <div className="crm-search">
          <IconSearch size={15} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, code, station, mobile, GSTIN" aria-label="Search ledgers" />
        </div>
        <button type="button" className={`btn${extra > 0 ? ' is-on' : ''}`} onClick={() => setFiltering(true)} aria-haspopup="dialog">
          <IconSliders size={15} /> Filter
          {extra > 0 && <span className="ml-filter-count">{extra}</span>}
        </button>
        {list.data && <span className="itl-count">Total no. of ledgers: {rows.length}</span>}
        <div className="crm-push" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <ImportExport excel name="ledgers" columns={io} rows={rows} canImport={manage} build={buildFromRow}
            save={(b) => erp.saveLedger(b)} onDone={() => list.reload()} />
          <ColumnSettings defs={COLS} order={columns.pref.order} hidden={columns.pref.hidden}
            onSave={columns.save} onReset={columns.reset} />
          {manage && <button className="btn btn-primary" onClick={() => setEditing('new')}><IconPlus size={15} /> Create</button>}
        </div>
      </div>
      {list.error && <ErrorNote>{list.error}</ErrorNote>}
      {removing.error && <div style={{ marginBottom: 10 }}><ErrorNote>{removing.error}</ErrorNote></div>}

      <section className="card itl-card">
        {list.error ? null : !list.data ? <Loading /> : rows.length === 0 ? (
          <EmptyState icon={<IconBuilding size={22} />} title={q ? 'Nothing matches' : 'No ledgers yet'}
            body={q ? 'Change the search.' : 'A ledger is a customer, supplier or any other account you keep books for.'} />
        ) : (
          <div className="table-wrap"><table className="itl">
            <thead><tr>
              {columns.visible.map((c) => <th key={c.key}>{c.label}</th>)}
              {manage && <th className="itl-c-act">Action</th>}
            </tr></thead>
            <tbody>
              {pageRows.map((l) => (
                <tr key={l.id} onClick={() => setPicked(l.id)} style={{ cursor: 'pointer' }}
                    className={l.id === current?.id ? 'is-picked' : undefined}>
                  {columns.visible.map((c) => {
                    const def = COLUMNS.find((d) => d.key === c.key)!
                    return <td key={c.key} className={def.className}>{def.td(l)}</td>
                  })}
                  {manage && (
                    <td className="itl-c-act" onClick={(e) => e.stopPropagation()}>
                      <div className="crm-row-actions itl-actions">
                        <RowShare name="ledger" title={l.name} columns={io} row={l} extra={[
                          { label: 'Edit', icon: <IconEdit size={14} />, onClick: () => setEditing(l) },
                          { label: 'Delete', icon: <IconTrash size={14} />, onClick: () => remove(l), danger: true, disabled: removing.busy },
                        ]} />
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
        {!list.error && list.data && <Pager pager={pager} noun="ledger" />}
      </section>

      {current && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 14, marginTop: 14 }}>
          <Panel title="Address">
            <Fact k="Mail to" v={current.mail_to || current.name} />
            <Fact k="Address" v={[current.address1, current.address2, current.address3].filter(Boolean).join(', ')} />
            <Fact k="Station" v={[current.station, current.pincode].filter(Boolean).join(' – ')} />
            <Fact k="Contact" v={current.mobile} />
            <Fact k="Email" v={current.email} />
            <Fact k="A/C group" v={current.account_group} />
          </Panel>
          <Panel title="Tax & other info">
            <Fact k="GSTIN" v={current.gstin} />
            <Fact k="PAN" v={current.pan} />
            <Fact k="Type" v={LEDGER_TYPES.find(([k]) => k === current.ledger_type)?.[1]} />
            <Fact k="State" v={current.state} />
            <Fact k="Cr. days" v={current.credit_days ? String(current.credit_days) : null} />
            <Fact k="Cr. limit" v={current.credit_limit ? rupees(current.credit_limit) : null} />
            <Fact k="Bill at" v={BILL_AT.find(([k]) => k === current.bill_at)?.[1]} />
          </Panel>
          <Panel title="Current status">
            <Fact k="Opening" v={balanceText({ ...current, balance: current.opening_balance, balance_type: current.opening_type })} />
            <Fact k="Balance" v={balanceText(current)} />
          </Panel>
        </div>
      )}

      {filtering && (
        <LedgerFilterDialog ledgers={all} value={filters} onClose={() => setFiltering(false)}
                            onApply={(f) => { setFilters(f); setFiltering(false) }} />
      )}
      {editing && (
        <LedgerForm ledger={editing === 'new' ? null : editing} known={rows.map((l) => l.account_group)} onClose={() => setEditing(null)}
                    onSaved={(l) => { setEditing(null); setPicked(l.id); list.reload() }} />
      )}
    </>
  )
}

/* ---------------------------------------------------------------------------- filter */

export interface LedgerFilters {
  status: 'all' | 'active' | 'inactive'; group: string; category: string; station: string; state: string; mail_to: string; address: string; pincode: string
  balancing: string; bill_at: string; salesman: string; area: string; days_from: string; days_to: string
  ledger_type: string; gstin: string; pan: string
  phone: string; email: string; contact: string; bank: string; notes: string
}
const NO_FILTERS: LedgerFilters = {
  status: 'all', group: '', category: '', station: '', state: '', mail_to: '', address: '', pincode: '', balancing: '', bill_at: '', salesman: '', area: '',
  days_from: '', days_to: '', ledger_type: '', gstin: '', pan: '', phone: '', email: '', contact: '', bank: '', notes: '',
}
const has = (hay: Array<string | null | undefined>, needle: string) => !needle.trim() || hay.some((x) => (x ?? '').toLowerCase().includes(needle.trim().toLowerCase()))

/** Every filled field must match; an empty one is ignored. */
function matches(l: Ledger, f: LedgerFilters): boolean {
  return (f.status === 'all' || (f.status === 'active') === l.is_active)
    && (!f.group || l.account_group === f.group) && (!f.category || l.category === f.category) && (!f.station || l.station === f.station)
    && (!f.state || l.state === f.state) && has([l.mail_to], f.mail_to) && has([l.address1, l.address2, l.address3, l.city], f.address) && has([l.pincode], f.pincode)
    && (!f.balancing || l.balancing_method === f.balancing) && (!f.bill_at || l.bill_at === f.bill_at) && (!f.salesman || l.salesman === f.salesman)
    && (!f.area || l.area_route === f.area) && (!f.days_from || l.credit_days >= Number(f.days_from)) && (!f.days_to || l.credit_days <= Number(f.days_to))
    && (!f.ledger_type || l.ledger_type === f.ledger_type) && has([l.gstin], f.gstin) && has([l.pan], f.pan)
    && has([l.mobile, l.whatsapp, l.mobile1], f.phone) && has([l.email], f.email) && has([l.contact_person], f.contact)
    && has([l.bank_holder, l.bank_name, l.bank_account, l.ifsc, l.bank_branch], f.bank) && has([l.notes], f.notes)
}

/** The Filter ledgers dialog: four groups of fields; Apply Filter keeps what is filled in. */
function LedgerFilterDialog({ ledgers, value, onClose, onApply }: { ledgers: Ledger[]; value: LedgerFilters; onClose: () => void; onApply: (f: LedgerFilters) => void }) {
  const [d, setD] = useState<LedgerFilters>(value)
  const set = <K extends keyof LedgerFilters>(k: K, v: LedgerFilters[K]) => setD((c) => ({ ...c, [k]: v }))
  const distinct = (pick: (l: Ledger) => string | null | undefined) => [...new Set(ledgers.map(pick).filter((x): x is string => !!x))].sort()
  const count = Object.entries(d).filter(([k, v]) => v !== NO_FILTERS[k as keyof LedgerFilters]).length

  const pickRow = (label: string, key: keyof LedgerFilters, options: Array<[string, string]>) => (
    <label key={key} style={rowStyle}>
      <span>{label}</span>
      <select value={d[key]} onChange={(e) => set(key, e.target.value as never)}>
        <option value="">Any</option>
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </label>
  )
  const textRow = (label: string, key: keyof LedgerFilters, placeholder = 'Contains…', inputMode?: 'numeric') => (
    <label key={key} style={rowStyle}>
      <span>{label}</span>
      <input value={d[key]} placeholder={placeholder} inputMode={inputMode}
             onChange={(e) => set(key, (inputMode === 'numeric' ? e.target.value.replace(/\D/g, '') : e.target.value) as never)} />
    </label>
  )
  const same = (xs: string[]): Array<[string, string]> => xs.map((x) => [x, x])

  return (
    <Dialog wide title="Filter ledgers" subtitle="Every field filled in must match. Leave a field empty to ignore it." onClose={onClose}
            footer={<>
              <span className="muted-sm">{count ? `${count} filter${count === 1 ? '' : 's'}` : 'No filter'}</span>
              <button type="button" className="vw-link" onClick={() => setD(NO_FILTERS)}>Clear all</button>
              <button className="btn crm-push" onClick={onClose}>Cancel</button>
              <button className="btn btn-primary" onClick={() => onApply(d)}>Apply Filter</button>
            </>}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 16, padding: '8px 24px 20px', overflowY: 'auto', minHeight: 0, flex: 1, alignContent: 'start' }}>
        <fieldset style={boxStyle}>
          <legend style={legendStyle}>General</legend>
          {pickRow('Status', 'status', [['active', 'Active'], ['inactive', 'Inactive']])}
          {pickRow('Account group', 'group', same(distinct((l) => l.account_group)))}
          {pickRow('Ledger category', 'category', same(distinct((l) => l.category)))}
          {pickRow('Station', 'station', same(distinct((l) => l.station)))}
          {pickRow('State', 'state', same(distinct((l) => l.state)))}
          {textRow('Mail to', 'mail_to')}
          {textRow('Address', 'address', 'Street, area or city')}
          {textRow('PIN code', 'pincode')}
        </fieldset>
        <fieldset style={boxStyle}>
          <legend style={legendStyle}>Billing</legend>
          {pickRow('Balancing method', 'balancing', [['bill_by_bill', 'Bill by bill'], ['on_account', 'On account']])}
          {pickRow('Bill at (rate)', 'bill_at', BILL_AT.map(([k, l]) => [k, l]))}
          {pickRow('Salesman', 'salesman', same(distinct((l) => l.salesman)))}
          {pickRow('Area / route', 'area', same(distinct((l) => l.area_route)))}
          {textRow('Credit days from', 'days_from', '0', 'numeric')}
          {textRow('Credit days to', 'days_to', '0', 'numeric')}
        </fieldset>
        <fieldset style={boxStyle}>
          <legend style={legendStyle}>GST and licence</legend>
          {pickRow('Ledger type', 'ledger_type', LEDGER_TYPES.map(([k, l]) => [k, l]))}
          {textRow('GSTIN', 'gstin')}
          {textRow('PAN', 'pan')}
        </fieldset>
        <fieldset style={boxStyle}>
          <legend style={legendStyle}>Contact and bank</legend>
          {textRow('Mobile / WhatsApp no.', 'phone')}
          {textRow('Email', 'email')}
          {textRow('Contact person', 'contact')}
          {textRow('Bank, account no. or IFSC', 'bank')}
          {textRow('Notes', 'notes')}
        </fieldset>
      </div>
    </Dialog>
  )
}
const rowStyle: React.CSSProperties = { display: 'grid', gridTemplateColumns: '170px 1fr', alignItems: 'center', gap: 10, fontSize: 13 }
const boxStyle: React.CSSProperties = { display: 'grid', gap: 10, alignContent: 'start', margin: 0, padding: '14px 16px', border: '1px solid var(--border)', borderRadius: 12, minWidth: 0 }
const legendStyle: React.CSSProperties = { padding: '0 8px', fontSize: 11, fontWeight: 700, letterSpacing: '.08em', textTransform: 'uppercase', color: 'var(--text-muted)' }

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="card" style={{ padding: 0, overflow: 'hidden' }}>
      <div style={{ padding: '10px 16px', fontWeight: 700, fontSize: 12, letterSpacing: '.06em', textTransform: 'uppercase', background: 'var(--surface-2)' }}>{title}</div>
      <dl style={{ margin: 0, padding: '10px 16px', display: 'grid', gap: 6 }}>{children}</dl>
    </section>
  )
}
function Fact({ k, v }: { k: string; v?: string | null }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '110px 1fr', gap: 8, fontSize: 13 }}>
      <dt className="muted-sm">{k}</dt><dd style={{ margin: 0 }}>{v || '—'}</dd>
    </div>
  )
}

/* ----------------------------------------------------------------------------- form */

type Tab = 'tax' | 'contact' | 'bank' | 'others'

export function LedgerForm({ ledger, known, initialGroup, onClose, onSaved }: { ledger: Ledger | null; known: string[]; initialGroup?: string; onClose: () => void; onSaved: (l: Ledger) => void }) {
  const [addingGroup, setAddingGroup] = useState(false)
  const groups = useQuery<AccountGroup[]>('erp-account-groups', () => erp.accountGroups())
  const [addingTown, setAddingTown] = useState(false)
  const [addingMan, setAddingMan] = useState(false)
  const men = useQuery<Salesman[]>('erp-ledger-salesmen', () => erp.salesmen({ active: true }))
  const towns = useQuery<Town[]>('erp-ledger-towns', () => crm.masters<Town>('cities'))
  const [f, setF] = useState<Form>(() => {
    if (!ledger) return initialGroup ? { ...BLANK, account_group: initialGroup } : BLANK
    const next: Record<string, unknown> = { ...BLANK }
    for (const k of Object.keys(BLANK)) {
      const v = (ledger as unknown as Record<string, unknown>)[k]
      next[k] = v === null || v === undefined ? (BLANK as Record<string, unknown>)[k] : typeof v === 'number' ? String(v) : v
    }
    return next as Form
  })
  const [tab, setTab] = useState<Tab>('tax')
  const [sameWa, setSameWa] = useState(!ledger || !ledger.whatsapp || ledger.whatsapp === ledger.mobile)
  const { busy, error, run } = useRun()
  const states = useQuery<Array<{ id: string; name: string; is_active?: boolean }>>('crm-master-states-all', () => crm.masters('states'))
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((cur) => ({ ...cur, [k]: v }))
  const text = (k: keyof Form) => String(f[k] ?? '')
  const digits = (s: string) => s.replace(/[\s\-()]/g, '').replace(/^\+91/, '')

  const problems: Record<string, string> = {}
  if (f.mobile && !/^\d{10}$/.test(digits(f.mobile))) problems.mobile = 'Enter a valid 10-digit mobile number.'
  if (!sameWa && f.whatsapp && !/^\d{10}$/.test(digits(f.whatsapp))) problems.whatsapp = 'Enter a valid 10-digit number.'
  if (f.mobile1 && !/^\d{10}$/.test(digits(f.mobile1))) problems.mobile1 = 'Enter a valid 10-digit number.'
  if (f.pincode && !/^\d{6}$/.test(f.pincode)) problems.pincode = 'PIN code must be 6 digits.'
  if (f.email && !/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(f.email)) problems.email = 'Enter a valid email address.'
  if (f.gstin && !/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(f.gstin)) problems.gstin = 'Not a valid GSTIN.'
  if (f.pan && !/^[A-Z]{5}\d{4}[A-Z]$/.test(f.pan)) problems.pan = 'Not a valid PAN.'
  if (f.ifsc && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(f.ifsc)) problems.ifsc = 'IFSC is 11 characters, like SBIN0001234.'
  /* Typing or picking a town that is on the geography list fills its state, city and PIN. */
  function pickTown(name: string) {
    const hit = (towns.data ?? []).find((t) => t.name.toLowerCase() === name.trim().toLowerCase())
    setF((cur) => ({
      ...cur, station: name,
      ...(hit ? { state: hit.state_name ?? cur.state, city: hit.name, pincode: hit.pincode ?? cur.pincode } : {}),
    }))
  }
  const groupRows = groups.data ?? []
  const groupNames = new Set([...PARTY_GROUPS.map(([v]) => v), ...groupRows.map((g) => g.name)])
  // A group a ledger already carries that is no longer on the list still has to show.
  const strays = [...new Set([...known, f.account_group])].filter((g) => g && !groupNames.has(g)).sort()
  const fields = useFieldModes('erp-ledger-form', LEDGER_FIELDS)
  const fm = fields.mode
  const rq = (k: string) => fm(k) === 'mandatory'
  const empty: Record<string, boolean> = {
    mail_to: !f.mail_to.trim(), address: !f.address1.trim(), country: !f.country.trim(), city: !f.city.trim(),
    pincode: !f.pincode.trim(), category: !f.category.trim(), opening_balance: f.opening_balance === '',
    credit_days: f.credit_days === '' || f.credit_days === '0', credit_limit: f.credit_limit === '',
    whatsapp: !sameWa && !f.whatsapp.trim(), mobile1: !f.mobile1.trim(), gstin: !f.gstin.trim(), pan: !f.pan.trim(),
    contact_person: !f.contact_person.trim(), designation: !f.designation.trim(), email: !f.email.trim(),
    dob: !f.dob, anniversary: !f.anniversary, website: !f.website.trim(), bank_holder: !f.bank_holder.trim(),
    bank_name: !f.bank_name.trim(), bank_account: !f.bank_account.trim(), ifsc: !f.ifsc.trim(),
    bank_branch: !f.bank_branch.trim(), salesman: !f.salesman.trim(), area_route: !f.area_route.trim(),
    notes: !f.notes.trim(),
  }
  const needed = Object.keys(empty).some((k) => rq(k) && fm(k) !== 'hide' && empty[k])
  const missing = !f.name.trim() || !f.account_group || !f.state || !f.station.trim() || !f.mobile.trim() || needed
  const invalid = Object.keys(problems).length > 0
  const err = (k: string): ReactNode => (problems[k] ? <span style={{ color: '#dc2626' }}>{problems[k]}</span> : undefined)

  function save() {
    const body = toBody({ ...f, whatsapp: sameWa ? f.mobile : f.whatsapp })
    void run(async () => onSaved(await erp.saveLedger(body, ledger?.id)), 'That ledger could not be saved')
  }

  const grid = (cols: string): React.CSSProperties => ({ display: 'grid', gridTemplateColumns: cols, gap: 14 })
  const wide: React.CSSProperties = { gridColumn: '1 / -1' }
  const phone = (k: 'mobile' | 'whatsapp' | 'mobile1') => (e: React.ChangeEvent<HTMLInputElement>) =>
    set(k, e.target.value.replace(/[^\d+\s\-()]/g, ''))

  /* Every field as an element, so the order a person arranged in Settings can
     place them. A hidden field is nothing at all. */
  const nodes: Record<string, ReactNode> = {
    name: (
      <div style={wide}><Field label="Ledger name" required>
        <input value={f.name} maxLength={200} autoFocus onChange={(e) => set('name', e.target.value)} placeholder="e.g. Gupta Medical Hall" />
      </Field></div>
    ),
    account_group: (
      <Field label="Account group" required hint={f.account_group.startsWith('Sundry') ? 'Each party keeps its own account under this group' : undefined}>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 8 }}>
          <TreeSelect value={f.account_group} onChange={(v) => set('account_group', v)} searchPlaceholder="Search account groups…"
                      options={[
                        { header: 'Party — customer or supplier' },
                        ...PARTY_GROUPS.map(([v, l]) => ({ key: v, label: l, bold: true })),
                        { header: 'Account groups' },
                        ...groupRows.map((g) => ({ key: g.name, label: g.name, depth: g.depth, bold: g.depth < 2 })),
                        ...(strays.length ? [{ header: 'Other' }, ...strays.map((g) => ({ key: g, label: g }))] : []),
                      ]} />
          <button type="button" className="btn vw-refresh" title="Add an account group" aria-label="Add an account group"
                  onClick={() => setAddingGroup(true)}>
            <IconPlus size={14} />
          </button>
        </div>
      </Field>
    ),
    station: (
      <Field label="Station" required hint="Town or city, from the geography master">
        <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 8 }}>
          <SearchSelect label="Station" value={f.station} onChange={pickTown}
            placeholder={towns.loading ? 'Loading…' : 'Choose station'}
            options={[
              // A station already on the ledger that is not on the list still has to show.
              ...(f.station && !(towns.data ?? []).some((x) => x.name === f.station) ? [{ value: f.station, label: f.station }] : []),
              ...(towns.data ?? []).filter((x) => x.is_active !== false).map((x) => ({ value: x.name, label: x.name })),
            ]} />
          <button type="button" className="btn vw-refresh" title="Add a town" aria-label="Add a town" onClick={() => setAddingTown(true)}>
            <IconPlus size={14} />
          </button>
        </div>
      </Field>
    ),
    mail_to: fm('mail_to') !== 'hide' && (
      <div style={wide}><Field label="Mail to" required={rq('mail_to')} hint="Name to print on letters and documents, if not the ledger name">
        <input value={f.mail_to} maxLength={200} placeholder="Name to print, if not the ledger name" onChange={(e) => set('mail_to', e.target.value)} />
      </Field></div>
    ),
    address: fm('address') !== 'hide' && (
      <div style={wide}><Field label="Address" required={rq('address')}>
        <div style={{ display: 'grid', gap: 8 }}>
          <input value={f.address1} maxLength={200} onChange={(e) => set('address1', e.target.value)} placeholder="Shop / building, street" />
          <input value={f.address2} maxLength={200} onChange={(e) => set('address2', e.target.value)} placeholder="Area, landmark" />
          <input value={f.address3} maxLength={200} onChange={(e) => set('address3', e.target.value)} placeholder="Line 3" />
        </div>
      </Field></div>
    ),
    country: fm('country') !== 'hide' && (
      <Field label="Country" required={rq('country')}>
        <input value={f.country} maxLength={80} placeholder="India" onChange={(e) => set('country', e.target.value)} />
      </Field>
    ),
    state: (
      <Field label="State" required>
        <select value={f.state} onChange={(e) => set('state', e.target.value)}>
          <option value="">{states.loading ? 'Loading…' : 'Choose state'}</option>
          {f.state && !(states.data ?? []).some((s) => s.name === f.state) && <option value={f.state}>{f.state}</option>}
          {(states.data ?? []).filter((s) => s.is_active !== false).map((s) => <option key={s.id} value={s.name}>{s.name}</option>)}
        </select>
      </Field>
    ),
    city: fm('city') !== 'hide' && (
      <Field label="City" required={rq('city')}>
        <input value={f.city} maxLength={120} placeholder="e.g. Jaipur" onChange={(e) => set('city', e.target.value)} />
      </Field>
    ),
    pincode: fm('pincode') !== 'hide' && (
      <Field label="PIN code" required={rq('pincode')} hint={err('pincode')}>
        <input value={f.pincode} maxLength={6} inputMode="numeric" placeholder="6-digit PIN code" onChange={(e) => set('pincode', e.target.value.replace(/\D/g, ''))} />
      </Field>
    ),
    category: fm('category') !== 'hide' && (
      <Field label="Ledger category" required={rq('category')} hint="Picks the company discount">
        <input value={f.category} maxLength={80} onChange={(e) => set('category', e.target.value)} placeholder="Others" />
      </Field>
    ),

    status: fm('status') !== 'hide' && (
      <Field label="Status" hint={f.is_active ? 'Shows in party lists' : 'Hidden from party lists; its history stays'}>
        <select value={f.is_active ? 'active' : 'inactive'} onChange={(e) => set('is_active', e.target.value === 'active')}>
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
        </select>
      </Field>
    ),

    balancing_method: fm('balancing_method') !== 'hide' && (
      <div style={wide}><Field label="Balancing method" hint={f.balancing_method === 'bill_by_bill' ? 'Receipts settle bills one by one' : 'Receipts are held on account'}>
        <select value={f.balancing_method} onChange={(e) => set('balancing_method', e.target.value)}>
          <option value="bill_by_bill">Bill by bill</option>
          <option value="on_account">On account</option>
        </select>
      </Field></div>
    ),
    opening_balance: fm('opening_balance') !== 'hide' && (
      <div style={wide}><Field label="Opening balance" required={rq('opening_balance')} hint={f.opening_type === 'dr' ? 'Dr — they owe you' : 'Cr — you owe them'}>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 80px', gap: 8 }}>
          <input value={f.opening_balance} inputMode="decimal" placeholder="0.00"
                 onChange={(e) => set('opening_balance', e.target.value.replace(/[^\d.]/g, ''))} />
          <select value={f.opening_type} onChange={(e) => set('opening_type', e.target.value)}>
            <option value="dr">Dr</option><option value="cr">Cr</option>
          </select>
        </div>
      </Field></div>
    ),
    credit_days: fm('credit_days') !== 'hide' && (
      <Field label="Credit days" required={rq('credit_days')}>
        <input value={f.credit_days} inputMode="numeric" placeholder="0" onChange={(e) => set('credit_days', e.target.value.replace(/\D/g, '').slice(0, 3))} />
      </Field>
    ),
    credit_limit: fm('credit_limit') !== 'hide' && (
      <Field label="Credit limit ₹" required={rq('credit_limit')}>
        <input value={f.credit_limit} inputMode="decimal" placeholder="No limit" onChange={(e) => set('credit_limit', e.target.value.replace(/[^\d.]/g, ''))} />
      </Field>
    ),

    mobile: (
      <Field label="Mobile no." required hint={err('mobile')}>
        <input value={f.mobile} inputMode="tel" maxLength={16} placeholder="9876543210" onChange={phone('mobile')} />
      </Field>
    ),
    whatsapp: fm('whatsapp') !== 'hide' && (
      <Field label="WhatsApp no." required={rq('whatsapp') && !sameWa} hint={err('whatsapp')}>
        <input value={sameWa ? f.mobile : f.whatsapp} disabled={sameWa} inputMode="tel" maxLength={16}
               onChange={phone('whatsapp')} placeholder="9876543210" />
        <label className="crm-check" style={{ marginTop: 6 }}>
          <input type="checkbox" checked={sameWa} onChange={(e) => setSameWa(e.target.checked)} /> Same as mobile
        </label>
      </Field>
    ),
    mobile1: fm('mobile1') !== 'hide' && (
      <Field label="Mobile no. 1" required={rq('mobile1')} hint={err('mobile1')}>
        <input value={f.mobile1} inputMode="tel" maxLength={16} placeholder="Another number" onChange={phone('mobile1')} />
      </Field>
    ),

    ledger_type: fm('ledger_type') !== 'hide' && (
      <Field label="Ledger type" hint="Decides B2B or B2C in GSTR-1">
        <select value={f.ledger_type} onChange={(e) => set('ledger_type', e.target.value)}>
          {LEDGER_TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </Field>
    ),
    gstin: fm('gstin') !== 'hide' && (
      <Field label="GSTIN" required={rq('gstin')} hint={err('gstin') ?? 'Leave empty if unregistered'}>
        <input value={f.gstin} maxLength={15} placeholder="27AAAAA0000A1Z5" onChange={(e) => set('gstin', e.target.value.toUpperCase())} />
      </Field>
    ),
    pan: fm('pan') !== 'hide' && (
      <Field label="PAN" required={rq('pan')} hint={err('pan')}>
        <input value={f.pan} maxLength={10} placeholder="AAAAA0000A" onChange={(e) => set('pan', e.target.value.toUpperCase())} />
      </Field>
    ),

    contact_person: fm('contact_person') !== 'hide' && (
      <Field label="Contact person" required={rq('contact_person')}><input value={f.contact_person} maxLength={60} placeholder="Full name" onChange={(e) => set('contact_person', e.target.value)} /></Field>
    ),
    designation: fm('designation') !== 'hide' && (
      <Field label="Designation" required={rq('designation')}><input value={f.designation} maxLength={80} onChange={(e) => set('designation', e.target.value)} placeholder="Proprietor" /></Field>
    ),
    email: fm('email') !== 'hide' && (
      <Field label="Email" required={rq('email')} hint={err('email')}><input value={text('email')} onChange={(e) => set('email', e.target.value)} inputMode="email" placeholder="accounts@example.com" /></Field>
    ),
    dob: fm('dob') !== 'hide' && (
      <Field label="Date of birth" required={rq('dob')} hint="For birthday wishes"><input type="date" value={f.dob} onChange={(e) => set('dob', e.target.value)} /></Field>
    ),
    anniversary: fm('anniversary') !== 'hide' && (
      <Field label="Anniversary date" required={rq('anniversary')} hint="For anniversary wishes"><input type="date" value={f.anniversary} onChange={(e) => set('anniversary', e.target.value)} /></Field>
    ),
    website: fm('website') !== 'hide' && (
      <Field label="Website" required={rq('website')}><input value={f.website} maxLength={200} onChange={(e) => set('website', e.target.value)} placeholder="www.example.com" /></Field>
    ),

    bank_holder: fm('bank_holder') !== 'hide' && (
      <Field label="Account holder name" required={rq('bank_holder')}><input value={f.bank_holder} maxLength={160} placeholder="Name on the account" onChange={(e) => set('bank_holder', e.target.value)} /></Field>
    ),
    bank_name: fm('bank_name') !== 'hide' && (
      <Field label="Bank name" required={rq('bank_name')}><input value={f.bank_name} maxLength={160} placeholder="e.g. State Bank of India" onChange={(e) => set('bank_name', e.target.value)} /></Field>
    ),
    bank_account: fm('bank_account') !== 'hide' && (
      <Field label="Account no." required={rq('bank_account')}><input value={f.bank_account} maxLength={40} inputMode="numeric" placeholder="Account number" onChange={(e) => set('bank_account', e.target.value.replace(/\D/g, ''))} /></Field>
    ),
    ifsc: fm('ifsc') !== 'hide' && (
      <Field label="IFSC" required={rq('ifsc')} hint={err('ifsc')}><input value={f.ifsc} maxLength={11} placeholder="SBIN0001234" onChange={(e) => set('ifsc', e.target.value.toUpperCase())} /></Field>
    ),
    bank_branch: fm('bank_branch') !== 'hide' && (
      <Field label="Branch" required={rq('bank_branch')}><input value={f.bank_branch} maxLength={160} placeholder="Branch name" onChange={(e) => set('bank_branch', e.target.value)} /></Field>
    ),

    bill_at: fm('bill_at') !== 'hide' && (
      <Field label="Bill at" hint="Follows Sale Bill Setting › Billing rate">
        <select value={f.bill_at} onChange={(e) => set('bill_at', e.target.value)}>
          {BILL_AT.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </Field>
    ),
    salesman: fm('salesman') !== 'hide' && (
      <Field label="Salesman" required={rq('salesman')} hint="Starts every new sale bill for this party">
        <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 8 }}>
          <select value={f.salesman} onChange={(e) => set('salesman', e.target.value)}>
            <option value="">— None —</option>
            {f.salesman && !(men.data ?? []).some((m) => m.name === f.salesman) && <option value={f.salesman}>{f.salesman}</option>}
            {(men.data ?? []).map((m) => <option key={m.id} value={m.name}>{m.name}</option>)}
          </select>
          <button type="button" className="btn vw-refresh" title="Add a salesman" aria-label="Add a salesman" onClick={() => setAddingMan(true)}>
            <IconPlus size={14} />
          </button>
        </div>
      </Field>
    ),
    area_route: fm('area_route') !== 'hide' && (
      <Field label="Area / Route" required={rq('area_route')}><input value={f.area_route} maxLength={120} placeholder="e.g. Sanganer, Tonk Road" onChange={(e) => set('area_route', e.target.value)} /></Field>
    ),
    notes: fm('notes') !== 'hide' && (
      <div style={wide}><Field label="Notes" required={rq('notes')}><textarea rows={2} value={f.notes} placeholder="Anything to remember about this party" onChange={(e) => set('notes', e.target.value)} /></Field></div>
    ),
  }
  const fieldsOf = (section: string) =>
    fields.orderOf(section).map((key) => <Fragment key={key}>{nodes[key]}</Fragment>)

  const tabs = ([['tax', 'GST / Tax Details'], ['contact', 'Contact Info'], ['bank', 'Bank Details'], ['others', 'Others']] as Array<[Tab, string]>)
    .filter(([k]) => LEDGER_FIELDS.some((d) => d.section === k && fm(d.key) !== 'hide'))
  const shownTab = tabs.some(([k]) => k === tab) ? tab : tabs[0]?.[0]

  return (
    <Dialog wide title={ledger ? `Edit ledger · ${ledger.code}` : 'Create ledger'}
            subtitle="A customer or supplier, with its own account in the books"
            onClose={onClose}
            headAction={<FieldSettings defs={LEDGER_FIELDS} sections={LEDGER_SECTIONS} modes={fields.modes} order={fields.order}
                                       onSave={fields.save} onReset={fields.reset} title="Ledger fields" />}
            footer={<>
              {error && <span className="error">{error}</span>}
              {!error && missing && <span className="lf-foot-note lf-foot-link">Fill in the fields marked <b className="lf-req">*</b></span>}
              {!error && !missing && invalid && <span className="lf-foot-note lf-foot-link">Check the fields marked in red</span>}
              <button className="btn crm-push" onClick={onClose}>Cancel</button>
              <button className="btn btn-primary" disabled={busy || missing || invalid} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
            </>}>
      <div style={{ display: 'grid', gap: 16, padding: '18px 24px 20px', overflowY: 'auto', minHeight: 0, flex: 1, alignContent: 'start' }}>
        <div style={grid('minmax(0,1.6fr) minmax(0,1fr)')}>
          <div style={{ display: 'grid', gap: 14, alignContent: 'start' }}>
            <h4 className="muted-sm" style={{ margin: 0, letterSpacing: '.06em', textTransform: 'uppercase' }}>General info</h4>
            <div style={grid('1fr 1fr')}>{fieldsOf('general')}</div>
          </div>
          <div style={{ display: 'grid', gap: 14, alignContent: 'start' }}>
            <h4 className="muted-sm" style={{ margin: 0, letterSpacing: '.06em', textTransform: 'uppercase' }}>Balance</h4>
            <div style={grid('1fr 1fr')}>{fieldsOf('balance')}</div>
            <h4 className="muted-sm" style={{ margin: '6px 0 0', letterSpacing: '.06em', textTransform: 'uppercase' }}>Contact numbers</h4>
            <div style={{ display: 'grid', gap: 14 }}>{fieldsOf('numbers')}</div>
          </div>
        </div>

        {tabs.length > 0 && (
          <div role="tablist" style={{ display: 'flex', gap: 18, borderBottom: '1px solid var(--border)' }}>
            {tabs.map(([k, label]) => (
              <button key={k} type="button" role="tab" aria-selected={shownTab === k} onClick={() => setTab(k)}
                      style={{ border: 0, background: 'none', padding: '8px 2px', cursor: 'pointer', font: 'inherit', fontWeight: shownTab === k ? 700 : 500,
                               color: shownTab === k ? 'var(--brand)' : 'var(--text-secondary)', borderBottom: shownTab === k ? '2px solid var(--brand)' : '2px solid transparent', marginBottom: -1 }}>
                {label}
              </button>
            ))}
          </div>
        )}
        {shownTab && <div style={grid('1fr 1fr 1fr')}>{fieldsOf(shownTab)}</div>}
      </div>
      {addingMan && (
        <SalesmanForm salesman={null} onClose={() => setAddingMan(false)}
                      onSaved={(m) => { setAddingMan(false); men.reload(); set('salesman', m.name); if (m.area_beat && !f.area_route) set('area_route', m.area_beat) }} />
      )}
      {addingTown && (
        <NewTownDialog onClose={() => setAddingTown(false)}
                       onAdded={(t) => { setAddingTown(false); towns.reload(); setF((cur) => ({ ...cur, station: t.name, city: t.name, state: t.state_name ?? cur.state, pincode: t.pincode ?? cur.pincode })) }} />
      )}
      {addingGroup && (
        <NewGroupDialog groups={groupRows} onClose={() => setAddingGroup(false)}
                        onAdded={(g) => { setAddingGroup(false); groups.reload(); set('account_group', g.name) }} />
      )}
    </Dialog>
  )
}

interface Town { id: string; name: string; state_id: string; state_name: string | null; district_id: string | null; district_name: string | null; pincode: string | null; is_active?: boolean }

/** A town or village ledgers can be at. Added to the geography master for this company only. */
function NewTownDialog({ onClose, onAdded }: { onClose: () => void; onAdded: (t: Town) => void }) {
  const [stateId, setStateId] = useState('')
  const [districtId, setDistrictId] = useState('')
  const [name, setName] = useState('')
  const [pin, setPin] = useState('')
  const states = useQuery<Array<{ id: string; name: string; is_active?: boolean }>>('crm-master-states-all', () => crm.masters('states'))
  const districts = useQuery<Array<{ id: string; name: string; state_id: string }>>('erp-town-districts', () => crm.masters('districts'))
  const { busy, error, run } = useRun()
  const shown = (districts.data ?? []).filter((d) => d.state_id === stateId)
  const pinBad = pin !== '' && !/^\d{6}$/.test(pin)
  return (
    <Dialog narrow title="New city / town" subtitle="A town or village your ledgers can be at; added for your organisation only" onClose={onClose}
            footer={<>
              {error && <span className="error">{error}</span>}
              <button className="btn crm-push" onClick={onClose}>Cancel</button>
              <button className="btn btn-primary" disabled={busy || !stateId || !name.trim() || pinBad}
                      onClick={() => void run(async () => onAdded(await crm.createMaster<Town>('cities', {
                        name: name.trim(), state_id: stateId, district_id: districtId || null, pincode: pin || null,
                      })), 'That town could not be added')}>
                <IconPlus size={14} /> {busy ? 'Adding…' : 'Add Town'}
              </button>
            </>}>
      <div style={{ display: 'grid', gap: 14, padding: '8px 24px 20px', overflowY: 'auto', minHeight: 0, flex: 1, alignContent: 'start' }}>
        <Field label="State" required>
          <select value={stateId} autoFocus onChange={(e) => { setStateId(e.target.value); setDistrictId('') }}>
            <option value="">Choose state</option>
            {(states.data ?? []).filter((s) => s.is_active !== false).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </Field>
        <Field label="District">
          <select value={districtId} disabled={!stateId} onChange={(e) => setDistrictId(e.target.value)}>
            <option value="">{stateId ? (shown.length ? 'Choose district' : 'No districts for this state') : 'Choose a state first'}</option>
            {shown.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </Field>
        <Field label="Town / Village name" required>
          <input value={name} maxLength={120} placeholder="Chomu" onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="PIN code" hint={pinBad ? <span style={{ color: '#dc2626' }}>PIN code must be 6 digits.</span> : undefined}>
          <input value={pin} maxLength={6} inputMode="numeric" placeholder="303702" onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} />
        </Field>
      </div>
    </Dialog>
  )
}

/** A heading ledgers sit under: its name, and the group it rolls up into. */
export function NewGroupDialog({ groups, initialParent, onClose, onAdded }: { groups: AccountGroup[]; initialParent?: string; onClose: () => void; onAdded: (g: AccountGroup) => void }) {
  const [name, setName] = useState('')
  const [parent, setParent] = useState(initialParent ?? '')
  const { busy, error, run } = useRun()
  return (
    <Dialog narrow title="New account group" subtitle="A heading ledgers sit under — it holds no postings itself" onClose={onClose}
            footer={<>
              {error && <span className="error">{error}</span>}
              <button className="btn crm-push" onClick={onClose}>Cancel</button>
              <button className="btn btn-primary" disabled={busy || !name.trim() || !parent}
                      onClick={() => void run(async () => onAdded(await erp.addAccountGroup({ name: name.trim(), parent_id: parent })), 'That group could not be added')}>
                <IconPlus size={14} /> {busy ? 'Adding…' : 'Add Group'}
              </button>
            </>}>
      <div style={{ display: 'grid', gap: 14, padding: '8px 24px 20px', overflowY: 'auto', minHeight: 0, flex: 1, alignContent: 'start' }}>
        <Field label="Group name" required>
          <input value={name} maxLength={80} autoFocus placeholder="Branch Expenses" onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Under" required hint="The group it rolls up into">
          <TreeSelect value={parent} onChange={setParent} placeholder="Choose a group" searchPlaceholder="Search account groups…"
                      options={groups.map((g) => ({ key: g.id, label: g.name, depth: g.depth, bold: g.depth < 2 }))} />
        </Field>
      </div>
    </Dialog>
  )
}

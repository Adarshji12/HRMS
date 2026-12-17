/* ERP settings — the thresholds the PRD says must be configurable, not coded.
 *
 * Approval chains are not here: they live in Workflow, beside every other
 * flow's, so "who approves purchase orders over ₹5 lakh" is answered on the
 * same screen as "who approves leave". */

import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '../../lib/useQuery'
import { canAdminister, useAuth } from '../../lib/auth'
import { ErrorNote, Loading } from '../../components/ui'
import { erp, erpError, type BankAccount, type ErpSettingsRow } from './api'
import { ErpPage, Field, Note, useRun } from './parts'
import BillSeriesPage from './ErpBillSeries'
import '../../styles/invoice.css'
import '../../styles/erpdash2.css'

export default function ErpSettingsPage() {
  const { user } = useAuth()
  const q = useQuery('erp-settings', () => erp.settings())
  const [form, setForm] = useState<ErpSettingsRow | null>(null)
  const [saved, setSaved] = useState(false)
  const [tab, setTab] = useState<'general' | 'numbering'>('general')
  const { busy, error, run } = useRun()
  useEffect(() => { if (q.data && !form) setForm(q.data) }, [q.data, form])
  const admin = canAdminister(user)
  if (q.error) return <ErpPage title="ERP settings"><ErrorNote>{erpError(q.cause, 'Could not load settings')}</ErrorNote></ErpPage>
  if (!form) return <ErpPage title="ERP settings"><Loading /></ErpPage>
  const set = <K extends keyof ErpSettingsRow>(k: K, v: ErpSettingsRow[K]) => { setForm({ ...form, [k]: v }); setSaved(false) }

  return (
    <ErpPage>
      <div className="erps-top">
      <div className="ed2-tabs" role="tablist" aria-label="Settings" style={{ width: 'fit-content' }}>
        <button type="button" role="tab" aria-selected={tab === 'general'} className={tab === 'general' ? 'is-on' : ''} onClick={() => setTab('general')}>General</button>
        <button type="button" role="tab" aria-selected={tab === 'numbering'} className={tab === 'numbering' ? 'is-on' : ''} onClick={() => setTab('numbering')}>Document numbers</button>
      </div>
      {tab === 'general' && (
        <div className="erps-links">
          <Link to="/settings/approvals">Approval workflow</Link>
          <Link to="/roles">Roles &amp; Permission</Link>
        </div>
      )}
      </div>
      {tab === 'numbering' ? <BillSeriesPage /> : <>
      {!admin && <Note>Only an administrator can change these.</Note>}
      <div className="erps-grid">
        <section className="card erps-card">
          <h3 className="erps-head">Sale</h3>
          <div className="crm-form">
            <Field label="Default customer credit days">
              <input placeholder="30" disabled={!admin} type="number" data-spin min={0} step={1} value={String(form.default_credit_days)} onChange={(e) => set('default_credit_days', Number(e.target.value) || 0)} />
            </Field>
            <Field label="Block orders if invoice overdue (days, 0 = off)">
              <input placeholder="60" disabled={!admin} type="number" data-spin min={0} step={1} value={String(form.block_orders_overdue_days)} onChange={(e) => set('block_orders_overdue_days', Number(e.target.value) || 0)} />
            </Field>
            <label className="crm-check crm-form-wide"><input disabled={!admin} type="checkbox" checked={form.invoice_maker_checker} onChange={(e) => set('invoice_maker_checker', e.target.checked)} /> Invoice must be posted by a different user than the one who drafted it</label>
            <Field label="Default invoice terms" wide>
              <textarea placeholder="e.g. Goods once sold will not be taken back" disabled={!admin} rows={3} value={form.invoice_terms ?? ''} onChange={(e) => set('invoice_terms', e.target.value)} />
            </Field>
          </div>
        </section>

        <section className="card erps-card">
          <h3 className="erps-head">Purchase</h3>
          <div className="crm-form">
            <Field label="Allowed extra on goods received (%)">
              <input placeholder="e.g. 5" disabled={!admin} type="number" data-spin min={0} step="any" value={form.grn_over_receipt_pct} onChange={(e) => set('grn_over_receipt_pct', e.target.value)} />
            </Field>
            <Field label="Default purchase order terms" wide>
              <textarea placeholder="e.g. Payment within 30 days of invoice" disabled={!admin} rows={3} value={form.po_terms ?? ''} onChange={(e) => set('po_terms', e.target.value)} />
            </Field>
          </div>
        </section>

        <section className="card erps-card">
          <h3 className="erps-head">Stock</h3>
          <label className="crm-check"><input disabled={!admin} type="checkbox" checked={form.allow_negative_stock} onChange={(e) => set('allow_negative_stock', e.target.checked)} /> Allow negative stock (not recommended)</label>
        </section>

        <section className="card erps-card">
          <BankAccounts admin={admin} rows={form.bank_accounts ?? []} onChange={(rows) => set('bank_accounts', rows)} />
        </section>
      </div>
      {admin && (
        <div style={{ marginTop: 14, display: 'flex', gap: 10, alignItems: 'center' }}>
          <button className="btn btn-primary" disabled={busy} onClick={() => void run(async () => { setForm(await erp.saveSettings(form)); setSaved(true) })}>Save settings</button>
          {saved && <span className="crm-muted">Saved</span>}
          {error && <span className="error">{error}</span>}
        </div>
      )}
      </>}
    </ErpPage>
  )
}

const BLANK_BANK: BankAccount = {
  label: '', bank_name: '', account_name: '', account_number: '', ifsc: '', branch: '', upi_id: '', is_default: false,
}

/** The company's own accounts — offered as "Recipient bank" on an invoice. */
function BankAccounts({ admin, rows, onChange }: {
  admin: boolean
  rows: BankAccount[]
  onChange: (rows: BankAccount[]) => void
}) {
  const edit = (i: number, patch: Partial<BankAccount>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)))
  const makeDefault = (i: number) => onChange(rows.map((r, j) => ({ ...r, is_default: j === i })))
  return (
    <div className="erp-banks">
      <div className="erp-banks-head">
        <h3>Company bank accounts</h3>
        {admin && rows.length < 10 && (
          <button type="button" className="btn btn-sm" onClick={() => onChange([...rows, { ...BLANK_BANK, is_default: rows.length === 0 }])}>
            + Add account
          </button>
        )}
      </div>
      {rows.length === 0 ? <p className="crm-muted erps-empty">No bank accounts yet.</p> : rows.map((r, i) => (
        <div className="erp-bank" key={r.id ?? i}>
          <Field label="Bank name *"><input disabled={!admin} value={r.bank_name} onChange={(e) => edit(i, { bank_name: e.target.value })} placeholder="HDFC Bank" /></Field>
          <Field label="Account name"><input disabled={!admin} value={r.account_name ?? ''} onChange={(e) => edit(i, { account_name: e.target.value })} placeholder="As on the account" /></Field>
          <Field label="Account number *"><input placeholder="e.g. 123456789012" disabled={!admin} value={r.account_number} onChange={(e) => edit(i, { account_number: e.target.value.replace(/\s/g, '') })} inputMode="numeric" /></Field>
          <Field label="IFSC"><input disabled={!admin} value={r.ifsc ?? ''} onChange={(e) => edit(i, { ifsc: e.target.value.toUpperCase() })} placeholder="HDFC0001234" maxLength={11} /></Field>
          <Field label="Branch"><input placeholder="e.g. Andheri East" disabled={!admin} value={r.branch ?? ''} onChange={(e) => edit(i, { branch: e.target.value })} /></Field>
          <Field label="UPI ID"><input disabled={!admin} value={r.upi_id ?? ''} onChange={(e) => edit(i, { upi_id: e.target.value })} placeholder="company@hdfcbank" /></Field>
          <div className="erp-bank-actions">
            <label className="crm-check"><input type="radio" disabled={!admin} checked={r.is_default} onChange={() => makeDefault(i)} /> Default</label>
            {admin && <button type="button" className="btn btn-sm btn-danger" onClick={() => onChange(rows.filter((_, j) => j !== i))}>Remove</button>}
          </div>
        </div>
      ))}
    </div>
  )
}

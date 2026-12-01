/* ERP Quotation: the CRM's quotations, listed where the ERP menu keeps them.
 *
 * A quotation is raised in the CRM (against a lead or a customer, with its own builder), so there is no second form
 * here: Create and every row open the CRM quotation. */

import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '../../lib/useQuery'
import { ErrorNote, Loading } from '../../components/ui'
import { IconDownload, IconPlus, IconSearch } from '../../components/Icons'
import { downloadCsv } from '../../lib/sheet'
import { crm, type QuotationRow } from '../crm/api'
import { rupees } from './api'
import { DateText } from './parts'
import '../../styles/sale-list.css'

const PAGE_SIZE = 14
const dash = <span className="sl-dim">—</span>
const label = (s: string) => s.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase())
const TONE: Record<string, string> = { accepted: 'good', sent: 'warn', draft: 'idle', rejected: 'bad', expired: 'bad', cancelled: 'idle' }

export default function ErpQuotations() {
  const navigate = useNavigate()
  const list = useQuery<QuotationRow[]>('erp-crm-quotations', () => crm.quotations({}))
  const [q, setQ] = useState('')
  const [page, setPage] = useState(0)
  const [cursor, setCursor] = useState(0)

  const rows = list.data ?? []
  const needle = q.trim().toLowerCase()
  const shown = useMemo(() => rows.filter((r) => !needle || [r.number, r.customer_name, r.company, r.status].some((x) => x && x.toLowerCase().includes(needle))), [rows, needle])
  const pages = Math.max(1, Math.ceil(shown.length / PAGE_SIZE))
  const safePage = Math.min(page, pages - 1)
  const pageRows = shown.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE)
  const current = pageRows[Math.min(cursor, Math.max(0, pageRows.length - 1))] ?? null
  const open = (r: QuotationRow) => navigate(`/crm/quotations/${r.id}`)

  function exportRows() {
    downloadCsv('quotations.csv', ['Quotation no.', 'Date', 'Party', 'Valid till', 'Status', 'Net amount', 'Created by'],
      shown.map((r) => [r.number, r.quote_date, r.company || r.customer_name || '', r.valid_until ?? '', r.status, r.grand_total, r.created_by_name ?? '']))
  }

  return (
    <div className="sl">
      <div className="sl-bar">
        <h1 className="sl-title">Quotation</h1>
        <label className="sl-search">
          <IconSearch size={15} />
          <input value={q} onChange={(e) => { setQ(e.target.value); setPage(0); setCursor(0) }} placeholder="No. or party" aria-label="Search quotations" />
        </label>
        <span className="sl-total">Total no. of quotations: {shown.length}</span>
        <div className="sl-tools">
          <button aria-label="Export" title="Export" type="button" className="sl-btn" onClick={exportRows} disabled={shown.length === 0}><IconDownload size={14} /></button>
          <button type="button" className="sl-btn sl-btn-primary" onClick={() => navigate('/crm/quotations/new')} title="Quotations are raised in the CRM">
            <IconPlus size={14} /> Create
          </button>
        </div>
      </div>

      <p className="sl-dim" style={{ margin: '0 2px' }}>Quotations come from the CRM. Create and every row open the CRM quotation.</p>
      {list.error && <ErrorNote>{list.error}</ErrorNote>}
      <div className="sl-table-wrap">
        <table className="sl-table">
          <thead><tr>
            <th className="sl-c">#</th><th>Quotation No.</th><th>Date</th><th>Party</th><th>Valid till</th><th>Status</th><th className="sl-r">Net Amount</th><th>Created by</th>
          </tr></thead>
          <tbody>
            {!list.data && !list.error ? (
              <tr><td colSpan={8} className="sl-empty"><Loading /></td></tr>
            ) : pageRows.length === 0 ? (
              <tr><td colSpan={8} className="sl-empty">No quotations yet. Raise one from the CRM with Create.</td></tr>
            ) : pageRows.map((r, i) => (
              <tr key={r.id} className={i === cursor ? 'is-cur' : undefined} onClick={() => setCursor(i)} onDoubleClick={() => open(r)} aria-selected={i === cursor}>
                <td className="sl-c sl-dim">{safePage * PAGE_SIZE + i + 1}</td>
                <td><button type="button" className="sl-link" onClick={() => open(r)}>{r.number}</button></td>
                <td><DateText iso={r.quote_date} /></td>
                <td className="sl-party">{r.company || r.customer_name || dash}</td>
                <td>{r.valid_until ? <DateText iso={r.valid_until} /> : dash}</td>
                <td><span className={`sl-pill sl-pill-${TONE[r.status] ?? 'idle'}`}>{label(r.status)}</span></td>
                <td className="sl-r sl-strong">{rupees(r.grand_total)}</td>
                <td>{r.created_by_name ?? dash}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <div className="sl-keys">
          <button type="button" className="sl-btn" disabled={safePage === 0} onClick={() => { setPage(safePage - 1); setCursor(0) }}>Previous</button>
          <span>Page {safePage + 1} of {pages}</span>
          <button type="button" className="sl-btn" disabled={safePage >= pages - 1} onClick={() => { setPage(safePage + 1); setCursor(0) }}>Next</button>
        </div>
      )}
      {current && (
        <div className="sl-details">
          <section>
            <h2>Quotation details</h2>
            <dl><dt>No.</dt><dd>{current.number}</dd><dt>Party</dt><dd>{current.company || current.customer_name || '—'}</dd><dt>Date</dt><dd><DateText iso={current.quote_date} /></dd></dl>
          </section>
          <section>
            <h2>Amounts</h2>
            <dl><dt>Net amount</dt><dd>{rupees(current.grand_total)}</dd><dt>Status</dt><dd>{label(current.status)}</dd></dl>
          </section>
          <section>
            <h2>Other details</h2>
            <dl><dt>Valid till</dt><dd>{current.valid_until ? <DateText iso={current.valid_until} /> : '—'}</dd><dt>Created by</dt><dd>{current.created_by_name ?? '—'}</dd></dl>
          </section>
        </div>
      )}
    </div>
  )
}

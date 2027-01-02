/* Letters: every letter on record, and a dialog to issue a new one from a template. */

import { Fragment, useState } from 'react'
import { api, openPrintable } from '../../../lib/api'
import { useQuery } from '../../../lib/useQuery'
import { Empty, ErrorNote, Loading } from '../../../components/ui'
import '../../../styles/payroll.css'
import { RowMenu } from '../../../components/RowMenu'
import { Pager, usePaged } from '../../../components/Pager'
import { IconCheck, IconClose, IconPrinter, IconSearch } from '../../../components/Icons'
import IssueLetterDialog from './IssueLetterDialog'

export interface LetterTemplate {
  id: string; name: string; letter_type: string; description: string | null; subject: string | null; body: string
  signatory_name: string | null; signatory_title: string | null; employee_requestable: boolean; is_active: boolean
}
interface Letter {
  id: string; user_id: string; letter_type: string; template_name: string | null; reference_no: string | null
  subject: string | null; body: string; status: string; issued_on: string | null; user_name: string | null
}

export const LETTER_TYPES: [string, string][] = [
  ['offer', 'Offer Letter'], ['appointment', 'Appointment Letter'], ['confirmation', 'Confirmation Letter'],
  ['probation_extension', 'Probation Extension'], ['experience', 'Experience Letter'], ['relieving', 'Relieving Letter'],
  ['salary_certificate', 'Salary Certificate'], ['address_proof', 'Address Proof'], ['warning', 'Warning Letter'], ['custom', 'Custom'],
]
export const typeName = (t: string) => LETTER_TYPES.find(([v]) => v === t)?.[1] ?? t

/** Plain letter text as paragraphs, with **bold** honoured. */
export function LetterText({ text }: { text: string }) {
  return (
    <>
      {text.split(/\n\s*\n/).filter((b) => b.trim()).map((block, i) => (
        <p key={i} style={{ margin: '0 0 12px', whiteSpace: 'pre-line' }}>
          {block.split(/(\*\*[^*]+\*\*)/).map((part, j) => part.startsWith('**') && part.endsWith('**')
            ? <strong key={j}>{part.slice(2, -2)}</strong> : <Fragment key={j}>{part}</Fragment>)}
        </p>
      ))}
    </>
  )
}

const today = () => new Date().toISOString().slice(0, 10)

export default function Letters() {
  const q = useQuery<Letter[]>('letters-all', () => api.get<Letter[]>('/letters'))
  const [search, setSearch] = useState('')
  const [type, setType] = useState('')
  const [dlg, setDlg] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())

  const rows = (q.data ?? []).filter((l) => (!type || l.letter_type === type)
    && (!search.trim() || `${l.user_name} ${l.reference_no} ${l.subject}`.toLowerCase().includes(search.trim().toLowerCase())))
  const { pageRows, pager } = usePaged(rows, `${search}|${type}`)

  async function act(l: Letter, what: 'issue' | 'revoke') {
    setError(null)
    try {
      if (what === 'issue') await api.post(`/letters/${l.id}/issue`, { issued_on: today() })
      else {
        const reason = window.prompt('Why is this letter being revoked?')
        if (!reason) return
        await api.post(`/letters/${l.id}/revoke`, { reason })
      }
      q.reload()
    } catch (caught) { setError((caught as Error).message) }
  }

  return (
    <div className="page">
      {error && <ErrorNote>{error}</ErrorNote>}
      <section className="card ltr-card">
        <div className="ltr-head">
          <div className="ltr-titles">
            <h2 className="card-title">Issued Letters</h2>
            <p className="muted-sm">{q.data?.length ?? 0} letters on record</p>
          </div>
          <div className="ltr-tools">
            <label className="ltr-search">
              <IconSearch size={14} />
              <input placeholder="Name, code, reference…" value={search} onChange={(e) => setSearch(e.target.value)} />
            </label>
            <select value={type} onChange={(e) => setType(e.target.value)}>
              <option value="">All types</option>
              {LETTER_TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
            <button className="btn btn-primary" onClick={() => setDlg(true)}>+ Issue Letter</button>
          </div>
        </div>
        {q.loading && !q.data ? <Loading /> : q.error ? <ErrorNote>{q.error}</ErrorNote> : rows.length === 0 ? (
          <Empty>
            <b>No letters issued yet</b>
            <span className="muted-sm" style={{ display: "block" }}>Offer, appointment, experience — eleven templates are ready to use.</span>
          </Empty>
        ) : (
          <>
          <div className="table-wrap">
            <table className="table ltr-table">
              <thead><tr>
                <th className="ltr-check"><input type="checkbox" aria-label="Select all" checked={selected.size === rows.length}
                  onChange={(e) => setSelected(e.target.checked ? new Set(rows.map((r) => r.id)) : new Set())} /></th>
                <th>Reference</th><th>Employee</th><th>Type</th><th>Issued</th><th>Status</th><th className="ltr-act">Actions</th></tr></thead>
              <tbody>
                {pageRows.map((l) => (
                  <tr key={l.id} className="ltr-row" title="Open letter"
                      onClick={(e) => {
                        // The checkbox and the ⋮ menu keep their own clicks.
                        if ((e.target as HTMLElement).closest('input, button, a, .row-actions')) return
                        void openPrintable(`/letters/${l.id}/print`).catch((c) => setError((c as Error).message))
                      }}>
                    <td className="ltr-check"><input type="checkbox" aria-label="Select" checked={selected.has(l.id)}
                               onChange={(e) => setSelected((p) => { const n = new Set(p); if (e.target.checked) n.add(l.id); else n.delete(l.id); return n })} /></td>
                    <td className="ltr-ref">{l.reference_no ?? <span className="muted">Draft</span>}</td>
                    <td className="ltr-name">{l.user_name}</td>
                    <td>{typeName(l.letter_type)}</td>
                    <td>{l.issued_on ?? '—'}</td>
                    <td><span className={`pr-status ${l.status === 'issued' ? 'pr-status-ok' : l.status === 'revoked' ? 'pr-status-bad' : 'pr-status-muted'}`}>{l.status.replace(/^./, (c) => c.toUpperCase())}</span></td>
                    <td className="row-actions ltr-act">
                      <RowMenu vertical label={`More actions for ${l.reference_no ?? l.user_name ?? 'letter'}`} items={[
                        { label: 'View', icon: <IconPrinter size={14} />, onClick: () => void openPrintable(`/letters/${l.id}/print`).catch((c) => setError((c as Error).message)) },
                        ...(l.status === 'draft' ? [{ label: 'Issue', icon: <IconCheck size={14} />, onClick: () => void act(l, 'issue') }] : []),
                        ...(l.status === 'issued' ? [{ label: 'Revoke', icon: <IconClose size={14} />, onClick: () => void act(l, 'revoke'), danger: true }] : []),
                      ]} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager pager={pager} noun="letter" />
          </>
        )}
      </section>
      {dlg && <IssueLetterDialog onClose={() => setDlg(false)} onDone={() => { setDlg(false); q.reload() }} />}
    </div>
  )
}

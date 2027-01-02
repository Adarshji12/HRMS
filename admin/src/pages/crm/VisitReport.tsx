/* A completed visit as a one-page report for the customer or the file: who was
 * visited, when, how long, and what was done there. Saved as a PDF through
 * the browser, on the same letterhead as quotations. */

import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import '../../styles/invoice-print.css'
import { useQuery } from '../../lib/useQuery'
import { IconClose, IconPrinter } from '../../components/Icons'
import { useImage } from '../erp/InvoicePrint'
import { crm, type Visit } from './api'

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—')

function onSite(v: Visit): string {
  if (!v.started_at || !v.completed_at) return '—'
  const mins = Math.max(0, Math.round((new Date(v.completed_at).getTime() - new Date(v.started_at).getTime()) / 60000))
  const h = Math.floor(mins / 60), m = mins % 60
  return h ? `${h}h ${m}m` : `${m}m`
}

/** The Complete Visit dialog writes the outcome as lines: the work first,
 *  then "Label: value" lines. Split them back apart for the report. */
const LABELS = ['Issue / complaint', 'Resolution', 'Parts / items used', 'Payment received', 'Location'] as const
function readOutcome(text: string | null) {
  const facts: Record<string, string> = {}
  const work: string[] = []
  let signed = false
  for (const line of (text ?? '').split('\n')) {
    const label = LABELS.find((l) => line.startsWith(`${l}: `))
    if (label) facts[label] = line.slice(label.length + 2).trim()
    else if (line.trim() === 'Customer signature taken on site') signed = true
    else work.push(line)
  }
  return { work: work.join('\n').trim(), facts, signed }
}

export default function VisitReport({ visit: v, onClose }: { visit: Visit; onClose: () => void }) {
  const defaults = useQuery('crm-quotation-defaults', () => crm.quotationDefaults())
  const s = defaults.data?.setup ?? null
  const logo = useImage('logo', s?.has_logo, s?.images_version)
  const stamp = useImage('stamp', s?.has_stamp, s?.images_version)
  const company = s?.company_name || 'Your company'
  const out = readOutcome(v.outcome)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', onKey)
    document.body.classList.add('ip-open')
    return () => { document.removeEventListener('keydown', onKey); document.body.classList.remove('ip-open') }
  }, [onClose])

  function print() {
    const before = document.title
    document.title = `Visit Report ${v.visit_no}${v.customer_name ? ` ${v.customer_name}` : ''}`.replace(/[/\\]/g, '-')
    window.print()
    document.title = before
  }

  const left: Array<[string, string]> = [
    ['Visit no.', v.visit_no],
    ['Visit type', v.visit_type_name ?? '—'],
    ['Priority', v.priority.charAt(0).toUpperCase() + v.priority.slice(1)],
    ['Visited by', v.employee_name ?? '—'],
  ]
  const right: Array<[string, string]> = [
    ['Scheduled', when(v.scheduled_at)],
    ['Started', when(v.started_at)],
    ['Completed', when(v.completed_at)],
    ['Time on site', onSite(v)],
  ]
  const factList = (rows: Array<[string, string]>) => (
    <dl>{rows.map(([k, val]) => <div key={k}><dt>{k}</dt><dd className={k === 'Visit no.' ? 'ip-strong' : undefined}>{val}</dd></div>)}</dl>
  )
  const details: Array<[string, string]> = [
    ['Purpose', v.purpose ?? ''],
    ['Issue / complaint', out.facts['Issue / complaint'] ?? ''],
    ['Work done', out.work],
    ['Resolution', out.facts['Resolution'] ?? ''],
    ['Parts / items used', out.facts['Parts / items used'] ?? ''],
    ['Payment received', out.facts['Payment received'] ?? ''],
    ['OTP check', v.otp_required ? (v.otp_verified ? 'Verified' : 'Not verified') : 'Not required'],
    ['Location', out.facts['Location'] ?? ''],
    ['Notes', v.notes ?? ''],
  ].filter(([, val]) => val) as Array<[string, string]>

  return createPortal(
    <div className="ip-backdrop" role="dialog" aria-modal="true" aria-label="Visit report">
      <div className="ip-bar">
        <b>Visit Report · {v.visit_no}</b>
        <span className="ip-gap" />
        <button className="btn btn-primary" onClick={print}><IconPrinter size={15} /> Print / Save as PDF</button>
        <button className="btn" onClick={onClose}><IconClose size={15} /> Close</button>
      </div>
      <div className="ip-scroll">
        <article className="ip-sheet" style={s?.accent_color ? { ['--ip-accent' as string]: s.accent_color } : undefined}>
          <header className="ip-head">
            <div className="ip-org">
              {logo && <img className="ip-logo" src={logo} alt="" />}
              <div>
                <div className="ip-org-name">{company}</div>
                {s?.address && <div className="ip-org-line ip-pre">{s.address}</div>}
                <div className="ip-org-line">{[s?.phone && `Ph: ${s.phone}`, s?.email].filter(Boolean).join(' · ')}</div>
              </div>
            </div>
            <div className="ip-title"><h1>Visit Report</h1></div>
          </header>

          <section className="ip-meta">
            {factList(left)}
            {factList(right)}
          </section>

          <section className="ip-parties">
            <div>
              <h4>{v.subject_kind === 'lead' ? 'Lead' : 'Customer'}</h4>
              <b>{v.customer_name ?? '—'}</b>
              {v.address && <p className="ip-pre">{v.address}</p>}
              <p>{[v.contact_person && `Contact: ${v.contact_person}`, v.mobile ?? v.customer_mobile].filter(Boolean).join(' · ')}</p>
            </div>
            <div>
              <h4>Visited by</h4>
              <b>{v.employee_name ?? '—'}</b>
              <p>For {company}</p>
            </div>
          </section>

          <table className="ip-lines">
            <colgroup><col style={{ width: '26%' }} /><col /></colgroup>
            <thead><tr><th className="ip-desc">Item</th><th className="ip-desc">Details</th></tr></thead>
            <tbody>
              {details.length ? details.map(([k, val]) => (
                <tr key={k}><td className="ip-desc"><b>{k}</b></td><td className="ip-desc ip-pre">{val}</td></tr>
              )) : <tr><td className="ip-desc" colSpan={2}>No activity was written up for this visit.</td></tr>}
            </tbody>
          </table>

          <section className="ip-foot">
            <div className="ip-sign">
              <div>Customer's signature</div>
              <div className="ip-stamp">{out.signed && <small>Signed on site</small>}</div>
              <div className="ip-sign-line">{v.contact_person || v.customer_name || 'Customer'}</div>
            </div>
            <div className="ip-sign">
              <div>For <b>{company}</b></div>
              <div className="ip-stamp">{stamp && <img src={stamp} alt="" />}</div>
              <div className="ip-sign-line">{v.employee_name || s?.signatory || 'Authorised signatory'}</div>
            </div>
          </section>
        </article>
      </div>
    </div>,
    document.body,
  )
}

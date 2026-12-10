/* Quotation detail: the document as the customer receives it, plus actions. */
import { useEffect, useState } from 'react'
import { Bar, Badge, Btn, Confirm, IconBtn, Section, KV, useAsync, useToast } from '../../kit'
import { ActionMenu, ErrorBox, Spinner, fmtDate, fmtDateTime, useLoad } from '../../ui'
import { fetchBlobUrl } from '../../api'
import { useNav } from '../../nav'
import '../quotations.css'
import { crmq, isDecided, plain, rs, statusLabel, statusTone, STATUSES, type Quotation, type QuotationSetup } from './model'
import QuotationEditor from './Editor'
import QuotationEmail from './Email'

function useImage(kind: 'logo' | 'stamp', present?: boolean, version?: string | null) {
  const [src, setSrc] = useState<string | null>(null)
  useEffect(() => {
    if (!present) { setSrc(null); return }
    let url: string | null = null, dead = false
    fetchBlobUrl(`/crm/settings/quotation-images/${kind}?v=${encodeURIComponent(version ?? '')}`)
      .then((u) => { if (dead) URL.revokeObjectURL(u); else { url = u; setSrc(u) } }).catch(() => !dead && setSrc(null))
    return () => { dead = true; if (url) URL.revokeObjectURL(url) }
  }, [kind, present, version])
  return src
}

export default function QuotationDetail({ id, onChanged }: { id: string; onChanged?: () => void }) {
  const { push, pop } = useNav()
  const toast = useToast()
  const run = useAsync()
  const q = useLoad(async () => ({ quote: await crmq.get(id), defaults: await crmq.defaults().catch(() => null) }), [id])
  const [sheet, setSheet] = useState<null | 'status' | 'email' | 'delete'>(null)
  const setup = q.data?.defaults?.setup ?? null
  const logo = useImage('logo', setup?.has_logo, setup?.images_version)
  const stamp = useImage('stamp', setup?.has_stamp, setup?.images_version)

  const refresh = async () => { await q.reload(); onChanged?.() }
  if (q.loading && !q.data) return (<><Bar title="Quotation" /><Spinner /></>)
  if (!q.data) return (<><Bar title="Quotation" /><ErrorBox text={q.error ?? 'Could not open'} retry={q.reload} /></>)
  const d = q.data.quote
  const decided = isDecided(d.status)

  async function setStatus(s: string) {
    setSheet(null)
    if (await run(() => crmq.setStatus(d.id, s), `Marked ${statusLabel(s)}`)) await refresh()
  }
  async function copy() {
    const c = await (async () => { try { return await crmq.duplicate(d.id) } catch (e) { toast(e instanceof Error ? e.message : 'Could not copy', 'err'); return null } })()
    if (!c) return
    toast(`Copied as ${c.number}`); onChanged?.()
    push(<QuotationDetail id={c.id} onChanged={onChanged} />)
  }
  async function openEmail() {
    // Like desktop's Save & Send: it is marked Sent, then the email opens.
    if (d.status !== 'sent' && !decided) { if (!(await run(() => crmq.setStatus(d.id, 'sent')))) return; await refresh() }
    setSheet('email')
  }

  return (
    <>
      <Bar title={d.number} sub={d.customer_name ?? d.company ?? undefined} right={<IconBtn icon="refresh" label="Refresh" onClick={() => void q.reload()} />} />
      <main className="list">
        <div className="qt-statusrow"><Badge tone={statusTone(d.status)}>{statusLabel(d.status)}</Badge><small className="muted">{d.style === 'detailed' ? 'Detailed / Proposal' : 'Simple'} quotation</small>
          <span className="qt-actwrap">
            <ActionMenu>
              {!decided && <Btn kind="primary" onClick={() => push(<QuotationEditor id={d.id} onDone={() => void refresh()} />)}>Edit</Btn>}
              <Btn onClick={() => void openEmail()} icon="mail">Email</Btn>
              <Btn onClick={() => setSheet('status')}>Mark as…</Btn>
              <Btn onClick={() => void copy()}>Copy</Btn>
              {d.status === 'draft' && <Btn kind="danger" onClick={() => setSheet('delete')}>Delete</Btn>}
            </ActionMenu>
          </span>
        </div>
        {decided && <div className="qt-note">This quotation has been answered, so it can no longer be edited. Copy it to send a revision.</div>}

        <Document d={d} s={setup} logo={logo} stamp={stamp} />

        <Section title="Record" collapsible>
          <KV label="Created by" value={d.created_by_name} />
          <KV label="Created" value={fmtDateTime(d.created_at)} />
          <KV label="Sent" value={d.sent_at ? fmtDateTime(d.sent_at) : null} />
          <KV label="Answered" value={d.decided_at ? fmtDateTime(d.decided_at) : null} />
          <KV label="Lead" value={d.lead_id ? 'Linked' : null} />
          <KV label="Customer" value={d.customer_id ? 'Linked' : null} />
          <KV label="Internal notes" value={d.notes} />
          <KV label="WhatsApp" value={d.whatsapp} href={d.whatsapp ? `tel:${d.whatsapp}` : undefined} />
        </Section>
        <small className="muted qt-pdfnote">PDF: the server offers no PDF endpoint for quotations; the desktop prints this document from the browser. Use Email to send it.</small>
      </main>

      {sheet === 'status' && (
        <div className="scrim" onClick={() => setSheet(null)}><div className="sheet" onClick={(e) => e.stopPropagation()}>
          <div className="sheet-head"><b>Mark as</b><button className="link" onClick={() => setSheet(null)}>Close</button></div>
          <div className="qt-picklist">{STATUSES.filter((s) => s.value !== 'draft' && s.value !== d.status).map((s) => (
            <button type="button" key={s.value} onClick={() => void setStatus(s.value)}><b>{s.value === 'failed' ? 'Failed to send' : s.label}</b></button>
          ))}</div>
        </div></div>
      )}
      {sheet === 'email' && <QuotationEmail quotation={d} onClose={() => setSheet(null)} onSent={() => void refresh()} />}
      {sheet === 'delete' && <Confirm title="Delete quotation" danger confirmLabel="Delete" message={`Delete draft ${d.number}? This cannot be undone.`} onClose={() => setSheet(null)}
        onConfirm={async () => { if (await run(() => crmq.remove(d.id), 'Deleted')) { setSheet(null); onChanged?.(); pop() } }} />}
    </>
  )
}

function Document({ d, s, logo, stamp }: { d: Quotation; s: QuotationSetup | null; logo: string | null; stamp: string | null }) {
  const detailed = d.style === 'detailed'
  const fill = (t: string | null | undefined) => (t ?? '')
    .replace(/\{customer\}/g, d.customer_name ?? 'Sir / Madam').replace(/\{company\}/g, s?.company_name ?? '')
    .replace(/\{number\}/g, d.number).replace(/\{date\}/g, fmtDate(d.quote_date))
  const place = [d.city, d.state, d.pincode].filter(Boolean).join(', ')
  const terms: [string, string | null][] = detailed
    ? [['Payment terms', d.payment_terms], ['Delivery terms', d.delivery_terms], ['Warranty', d.warranty_terms], ['Terms & conditions', d.terms]]
    : [['Terms & conditions', d.terms]]
  const accent = detailed ? s?.accent_color ?? '#0b3a66' : '#1f2937'
  const hasDiscount = d.lines.some((l) => Number(l.discount) > 0)
  return (
    <div className="qt-doc" style={{ ['--qt-accent' as string]: accent }}>
      <div className={`qt-head ${s?.letterhead_align === 'center' ? 'center' : ''}`}>
        {logo && <img className="qt-logo" src={logo} alt="" />}
        <div>
          <div className="qt-org">{s?.company_name || 'Your company'}</div>
          {detailed && s?.tagline && <div className="qt-orgl">{s.tagline}</div>}
          {s?.address && <div className="qt-orgl">{s.address}</div>}
          {[s?.phone, s?.email, s?.website].some(Boolean) && <div className="qt-orgl">{[s?.phone, s?.email, s?.website].filter(Boolean).join(' · ')}</div>}
          {s?.gstin && (!detailed || s.show_gstin_in_header) && (
            <div className="qt-orgl">GSTIN {s.gstin}{detailed && s.pan ? ` · PAN ${s.pan}` : ''}{detailed && s.cin ? ` · CIN ${s.cin}` : ''}</div>)}
        </div>
      </div>
      <div className="qt-title"><b>QUOTATION</b>
        <div className="qt-meta"><span>No.</span><b>{d.number}</b><span>Date</span><b>{fmtDate(d.quote_date)}</b><span>Valid till</span><b>{fmtDate(d.valid_until)}</b></div>
      </div>

      <div className="qt-block"><div className="qt-lbl">Bill to</div>
        <b>{d.customer_name || '—'}</b>
        {d.company && <div>{d.company}</div>}
        {d.billing_address && <div className="qt-pre">{d.billing_address}</div>}
        {place && <div>{place}</div>}
        {(d.mobile || d.email) && <div>{[d.mobile, d.email].filter(Boolean).join(' · ')}</div>}
        {d.whatsapp && d.whatsapp !== d.mobile && <div>WhatsApp {d.whatsapp}</div>}
        {d.gstin && <div>GSTIN {d.gstin}</div>}
      </div>
      {d.shipping_address && <div className="qt-block"><div className="qt-lbl">Ship to</div><div className="qt-pre">{d.shipping_address}</div></div>}

      {detailed && (d.subject || d.letter_body) && (
        <div className="qt-block">
          {d.subject && <p><b>Subject:</b> {fill(d.subject)}</p>}
          <p>{fill(s?.letter_greeting) || `Dear ${d.customer_name ?? 'Sir / Madam'},`}</p>
          {d.letter_body && <p className="qt-pre">{fill(d.letter_body)}</p>}
        </div>
      )}

      <div className="qt-items">
        {d.lines.length === 0 && <div className="qt-muted">No items yet</div>}
        {d.lines.map((l, i) => (
          <div className="qt-it" key={l.id ?? i}>
            <div className="between"><b>{i + 1}. {l.name}</b><b>{rs(l.amount ?? '0')}</b></div>
            {l.description && <div className="qt-muted">{l.description}</div>}
            <div className="qt-muted">
              {plain(l.quantity)} × {rs(l.rate)}
              {hasDiscount && Number(l.discount) > 0 ? ` · disc ${l.discount_is_percent ? `${plain(l.discount)}%` : rs(l.discount)}` : ''}
              {` · GST ${plain(l.gst_percent)}%`}{l.hsn_sac ? ` · HSN/SAC ${l.hsn_sac}` : ''}
            </div>
          </div>
        ))}
      </div>

      <div className="qt-totals">
        <div><span>Sub total</span><b>{rs(d.sub_total)}</b></div>
        {Number(d.discount_total) > 0 && <div><span>Discount</span><b>− {rs(d.discount_total)}</b></div>}
        <div><span>Taxable value</span><b>{rs(d.taxable_value)}</b></div>
        {d.is_interstate ? <div><span>IGST</span><b>{rs(d.igst)}</b></div>
          : <><div><span>CGST</span><b>{rs(d.cgst)}</b></div><div><span>SGST</span><b>{rs(d.sgst)}</b></div></>}
        <div className="grand"><span>Grand total</span><b>{rs(d.grand_total)}</b></div>
      </div>

      {s?.bank_enabled && s.account_number && (
        <div className="qt-block"><div className="qt-lbl">Bank details</div>
          <div>{s.account_name}</div><div>{s.bank_name}{s.branch ? `, ${s.branch}` : ''}</div>
          <div>A/c {s.account_number}{s.ifsc ? ` · IFSC ${s.ifsc}` : ''}</div></div>
      )}
      {s?.upi_enabled && s.upi_id && <div className="qt-block"><div className="qt-lbl">UPI</div><div>{s.upi_id}{s.upi_name ? ` (${s.upi_name})` : ''}</div></div>}
      {terms.filter(([, t]) => t).map(([label, t]) => <div className="qt-block" key={label}><div className="qt-lbl">{label}</div><div className="qt-pre">{t}</div></div>)}

      {(detailed && s?.letter_closing) && <div className="qt-block qt-pre">{fill(s.letter_closing)}</div>}
      {s?.footer && <div className="qt-block qt-pre qt-muted">{fill(s.footer)}</div>}
      <div className="qt-sign"><div>For {s?.company_name || 'the company'}</div>{stamp && <img src={stamp} alt="" />}<b>{s?.signatory || 'Authorised signatory'}</b></div>
    </div>
  )
}

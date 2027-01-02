/* One lead: every field, tabs for activity / follow-ups / opportunities / quotations, and the actions
   (ports LeadDetail.tsx + the opportunity actions of the lead page). */
import { useState } from 'react'
import { fetchBlobUrl } from '../../api'
import { ActionBar, Badge, Bar, Btn, Confirm, IconBtn, KV, SelectField, Section, Tabs, TextArea, useToast, type Tone } from '../../kit'
import { useNav } from '../../nav'
import { Empty, ErrorBox, Spinner, fmtDate, fmtDateTime, useLoad } from '../../ui'
import DeleteWithReason from '../DeleteWithReason'
import {
  crmError, inr, leadCalls, toDate,
  type FollowUp, type LeadDetailData, type Opportunity, type OpportunityStage,
} from './data'
import QuotationDetail from '../quotations/Detail'
import QuotationEditor from '../quotations/Editor'
import { STAGES } from './Deal'
import LeadForm from './LeadForm'
import OpportunityForm from './OpportunityForm'
import { AssignSheet, CompleteFollowUpSheet, ConvertSheet, EmailSheet, FollowUpSheet, LostSheet, StatusSheet, WhatsAppSheet } from './Sheets'
import { useMe } from './pickers'
import { accessFor } from '../../approvals/model'
import { notifyApprovalsChanged } from '../../approvals/events'
import '../leads.css'
import { saveUrl } from '../../files'

type Tab = 'details' | 'activity' | 'followups' | 'deals' | 'quotes'
type Dlg = null | 'status' | 'assign' | 'convert' | 'email' | 'whatsapp' | 'delete' | 'followup' | { complete: FollowUp } | { edit: FollowUp } | { cancel: FollowUp } | { lost: Opportunity } | { dropDeal: Opportunity }

export const statusTone = (b: string | null): Tone => (b === 'won' ? 'good' : b === 'lost' ? 'bad' : b === 'in_progress' ? 'info' : 'mute')
export function StatusBadge({ name, colour, behaviour }: { name: string | null; colour: string | null; behaviour: string | null }) {
  if (!name) return null
  return colour
    ? <span className="badge2" style={{ background: `${colour}22`, color: colour }}>{name}</span>
    : <Badge tone={statusTone(behaviour)}>{name}</Badge>
}

const COSTSHEET: Record<Opportunity['costsheet_status'], string | null> = { none: null, pending: 'Pending approval', approved: 'Approved', rejected: 'Rejected' }
const FU_TONE: Record<string, Tone> = { pending: 'warn', done: 'good', cancelled: 'mute' }

export default function LeadDetail({ id, onChanged }: { id: string; onChanged?: () => void }) {
  const { push, pop } = useNav()
  const toast = useToast()
  const detail = useLoad(() => leadCalls.lead(id), [id])
  const deals = useLoad(() => leadCalls.opportunities(id), [id])
  const [tab, setTab] = useState<Tab>('details')
  const [dlg, setDlg] = useState<Dlg>(null)
  const [note, setNote] = useState('')
  const [noteBusy, setNoteBusy] = useState(false)
  const [noteErr, setNoteErr] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const lead = detail.data
  const me = useMe().data
  const canDecide = Boolean(me && accessFor(me).lanes.has('costsheet'))

  const reloadAll = () => { void detail.reload(); void deals.reload(); onChanged?.() }
  const close = () => setDlg(null)
  async function act(key: string, fn: () => Promise<unknown>, ok?: string) {
    if (busy) return
    setBusy(key); setErr(null)
    try { await fn(); if (ok) toast(ok); reloadAll() } catch (e) { setErr(crmError(e)) } finally { setBusy(null) }
  }
  async function openFile(oppId: string, which: 'costsheet' | 'quotation', name: string) {
    try {
      const url = await fetchBlobUrl(`/crm/opportunities/${oppId}/files/${which}`)
      await saveUrl(url, name)
    } catch (e) { toast(crmError(e), 'err') }
  }
  async function addNote(kind: 'note' | 'call') {
    if (!note.trim()) return
    setNoteBusy(true); setNoteErr(null)
    try { await leadCalls.addActivity(id, { body: note.trim(), kind }); setNote(''); void detail.reload(); onChanged?.() }
    catch (e) { setNoteErr(crmError(e)) } finally { setNoteBusy(false) }
  }
  async function moveStage(o: Opportunity, stage: OpportunityStage, reason?: string) {
    if (o.stage === stage) return
    if (stage === 'lost' && !reason) { setDlg({ lost: o }); return }
    await act(`opp-${o.id}`, () => leadCalls.setStage(o.id, stage, reason), 'Stage updated')
  }

  if (!lead) {
    return (<><Bar title="Lead" right={<IconBtn icon="refresh" label="Refresh" onClick={() => void detail.reload()} />} />
      <main className="list">{detail.error ? <ErrorBox text={detail.error} retry={detail.reload} /> : <Spinner />}</main></>)
  }
  const dealList = deals.data ?? []
  const pending = lead.follow_ups.filter((f) => f.status === 'pending').length

  return (
    <>
      <Bar title={lead.name} sub={`#${lead.code}`} right={<IconBtn icon="refresh" label="Refresh" onClick={reloadAll} />} />
      <main className="list ld-detail">
        <div className="ld-headcard">
          <div className="between">
            <StatusBadge name={lead.status_name} colour={lead.status_colour} behaviour={lead.status_behaviour} />
            {lead.next_follow_up_at && <small className={toDate(lead.next_follow_up_at) < new Date() ? 'red' : 'muted'}>Next follow-up {fmtDateTime(lead.next_follow_up_at)}</small>}
          </div>
          {lead.company && <div className="muted">{lead.company}</div>}
          <div className="muted">Assigned to {lead.owner_name ?? 'nobody'}</div>
        </div>
        {lead.customer_id && <div className="ld-note ok">Converted {lead.converted_at ? fmtDate(lead.converted_at) : ''} — this lead is now a customer.</div>}
        {lead.lost_reason && <div className="ld-note warn">Lost: {lead.lost_reason}</div>}
        {err && <div className="err">{err}</div>}

        <ActionBar>
          <Btn href={`tel:${lead.mobile}`}>Call</Btn>
          <Btn onClick={() => setDlg('whatsapp')}>WhatsApp</Btn>
          <Btn onClick={() => setDlg('email')}>Email</Btn>
        </ActionBar>
        <ActionBar>
          <Btn kind="primary" onClick={() => push(<LeadForm lead={lead} onDone={reloadAll} />)}>Edit</Btn>
          <Btn onClick={() => setDlg('status')}>Change status</Btn>
          <Btn onClick={() => setDlg('assign')}>Assign</Btn>
        </ActionBar>
        <ActionBar>
          {!lead.customer_id && <Btn onClick={() => setDlg('convert')}>Convert to customer</Btn>}
          <Btn kind="danger" onClick={() => setDlg('delete')}>Delete</Btn>
        </ActionBar>

        <Tabs<Tab> value={tab} onChange={setTab} tabs={[
          { value: 'details', label: 'Details' },
          { value: 'activity', label: 'Activity', count: lead.activities.length },
          { value: 'followups', label: 'Follow-ups', count: pending },
          { value: 'deals', label: 'Opportunities', count: dealList.length },
          { value: 'quotes', label: 'Quotations', count: lead.quotations.length },
        ]} />

        {tab === 'details' && (
          <>
            <Section title="Contact">
              <KV label="Mobile" value={lead.mobile} href={`tel:${lead.mobile}`} />
              <KV label="WhatsApp" value={lead.whatsapp ?? lead.mobile} />
              <KV label="Email" value={lead.email} href={lead.email ? `mailto:${lead.email}` : undefined} />
              <KV label="Company" value={lead.company} />
            </Section>
            <Section title="Lead information">
              <KV label="Lead source" value={lead.source_name} />
              <KV label="Lead owner" value={lead.owner_name} />
              <KV label="Industry" value={lead.industry_name} />
              <KV label="Item" value={lead.product_name} />
              <KV label="Expected revenue" value={lead.value ? inr(lead.value, 2) : null} />
              <KV label="Stage" value={lead.status_name} />
              <KV label="Lost reason" value={lead.lost_reason} />
              <KV label="Added by" value={lead.created_by_name} />
            </Section>
            <Section title="Address">
              <KV label="State" value={lead.state_name} />
              <KV label="City" value={lead.city_name} />
              <KV label="Pincode" value={lead.pincode} />
              <KV label="Address" value={lead.address} />
            </Section>
            <Section title="History">
              <KV label="Created" value={fmtDateTime(lead.created_at)} />
              <KV label="Last contacted" value={lead.last_contacted_at ? fmtDateTime(lead.last_contacted_at) : null} />
              <KV label="Next follow-up" value={lead.next_follow_up_at ? fmtDateTime(lead.next_follow_up_at) : null} />
              <KV label="Converted on" value={lead.converted_at ? fmtDate(lead.converted_at) : null} />
              <KV label="Updated" value={fmtDateTime(lead.updated_at)} />
            </Section>
            {lead.notes && <Section title="Notes"><p className="ld-pre">{lead.notes}</p></Section>}
            {dealList.length === 0
              ? <Section title="Deal details"><Empty text="No deal yet. Add one from the Opportunities tab." /></Section>
              : dealList.map((o) => <DealCard key={o.id} o={o} compact />)}
          </>
        )}

        {tab === 'activity' && (
          <div className="ld-pad">
            <TextArea label="Add a note" rows={3} value={note} onChange={setNote} placeholder="Add a note — what was said, what was agreed…" />
            {noteErr && <div className="err">{noteErr}</div>}
            <div className="two">
              <Btn busy={noteBusy} disabled={!note.trim()} onClick={() => void addNote('call')}>Log as call</Btn>
              <Btn kind="primary" busy={noteBusy} disabled={!note.trim()} onClick={() => void addNote('note')}>Add note</Btn>
            </div>
            {lead.activities.length === 0 ? <Empty text="Nothing recorded yet." /> : (
              <div className="ld-timeline">
                {lead.activities.map((a) => (
                  <div key={a.id} className={`ld-event ld-k-${a.kind}`}>
                    <span className="ld-dot" />
                    <div><div>{a.body}</div><small className="muted">{a.actor_name ?? 'System'} · {fmtDateTime(a.created_at)} · {a.kind}</small></div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === 'followups' && (
          <div className="ld-pad">
            <Btn kind="primary" onClick={() => setDlg('followup')}>Book follow-up</Btn>
            {lead.follow_ups.length === 0 && <Empty text="No follow-ups yet." />}
            {lead.follow_ups.map((f) => {
              const late = f.status === 'pending' && f.is_overdue
              return (
                <div key={f.id} className="rcard">
                  <div className="between"><b className="rtitle">{fmtDateTime(f.due_at)}</b><Badge tone={late ? 'bad' : FU_TONE[f.status] ?? 'mute'}>{late ? 'Overdue' : f.status}</Badge></div>
                  <div className="rline">{f.purpose ?? 'Follow-up'}</div>
                  {(f.outcome || f.notes) && <div className="rline">{f.outcome ?? f.notes}</div>}
                  <div className="rline">Assigned to {f.owner_name ?? '—'}{f.completed_at ? ` · done ${fmtDateTime(f.completed_at)}` : ''}</div>
                  {f.status === 'pending' && (
                    <div className="actions">
                      <Btn kind="primary" onClick={() => setDlg({ complete: f })}>Done</Btn>
                      <Btn onClick={() => setDlg({ edit: f })}>Reschedule</Btn>
                      <Btn kind="danger" onClick={() => setDlg({ cancel: f })}>Cancel</Btn>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}

        {tab === 'deals' && (
          <div className="ld-pad">
            <Btn kind="primary" onClick={() => push(<OpportunityForm lead={lead} onDone={reloadAll} />)}>New opportunity</Btn>
            {deals.loading && !deals.data ? <Spinner /> : dealList.length === 0 ? <Empty text="No opportunities yet." /> : dealList.map((o) => (
              <DealCard key={o.id} o={o} busy={busy === `opp-${o.id}`}
                onStage={(s) => void moveStage(o, s)}
                onEdit={() => push(<OpportunityForm lead={lead} opportunity={o} onDone={reloadAll} />)}
                onDelete={() => setDlg({ dropDeal: o })}
                onFile={(w, n) => void openFile(o.id, w, n)}
                onDecide={canDecide ? (d) => void act(`opp-${o.id}`, async () => { await leadCalls.decideCostsheet(o.id, d); notifyApprovalsChanged() }, d === 'approved' ? 'Costsheet approved' : 'Costsheet rejected') : undefined} />
            ))}
          </div>
        )}

        {tab === 'quotes' && (
          <div className="ld-pad">
            <Btn kind="primary" onClick={() => push(<QuotationEditor leadId={lead.id} onDone={reloadAll} />)}>Add quotation</Btn>
            {lead.quotations.length === 0 ? <Empty text="No quotation yet." /> : lead.quotations.map((q) => (
              <div key={q.id} className="rcard tap" onClick={() => push(<QuotationDetail id={q.id} onChanged={reloadAll} />)}>
                <div className="between"><b className="rtitle">{q.number ?? 'Draft'}</b><Badge tone={q.status === 'accepted' ? 'good' : q.status === 'rejected' || q.status === 'failed' ? 'bad' : q.status === 'sent' ? 'info' : 'mute'}>{q.status}</Badge></div>
                <div className="rline">{fmtDate(q.quote_date)}{q.valid_until ? ` · valid until ${fmtDate(q.valid_until)}` : ''}</div>
                <div className="rline">{inr(q.grand_total, 2)}{q.created_by_name ? ` · ${q.created_by_name}` : ''}</div>
              </div>
            ))}
          </div>
        )}
      </main>

      {dlg === 'status' && <StatusSheet lead={lead} onClose={close} onDone={reloadAll} />}
      {dlg === 'assign' && <AssignSheet current={lead.owner_id} onClose={close} onSubmit={async (o) => { await leadCalls.patchLead(lead.id, { owner_id: o }); reloadAll() }} />}
      {dlg === 'convert' && <ConvertSheet lead={lead} onClose={close} onDone={reloadAll} />}
      {dlg === 'email' && <EmailSheet lead={lead} onClose={close} onDone={reloadAll} />}
      {dlg === 'whatsapp' && <WhatsAppSheet lead={lead} onClose={close} />}
      {dlg === 'followup' && <FollowUpSheet leadId={lead.id} onClose={close} onDone={reloadAll} />}
      {dlg && typeof dlg === 'object' && 'complete' in dlg && <CompleteFollowUpSheet followUp={dlg.complete} onClose={close} onDone={reloadAll} />}
      {dlg && typeof dlg === 'object' && 'edit' in dlg && <FollowUpSheet leadId={lead.id} existing={dlg.edit} onClose={close} onDone={reloadAll} />}
      {dlg && typeof dlg === 'object' && 'lost' in dlg && <LostSheet opp={dlg.lost} onClose={close} onConfirm={async (r) => { await leadCalls.setStage(dlg.lost.id, 'lost', r); toast('Stage updated'); reloadAll() }} />}
      {dlg && typeof dlg === 'object' && 'cancel' in dlg && (
        <Confirm title="Cancel follow-up" message="Cancel this follow-up?" confirmLabel="Cancel follow-up" danger onClose={close}
          onConfirm={async () => { close(); await act('fu', () => leadCalls.cancelFollowUp(dlg.cancel.id), 'Follow-up cancelled') }} />
      )}
      {dlg && typeof dlg === 'object' && 'dropDeal' in dlg && (
        <Confirm title="Delete opportunity" message="Delete this opportunity? This cannot be undone." confirmLabel="Delete" danger onClose={close}
          onConfirm={async () => { close(); await act('deal', () => leadCalls.deleteOpportunity(dlg.dropDeal.id), 'Opportunity deleted') }} />
      )}
      {dlg === 'delete' && (
        <DeleteWithReason title="Delete lead" placeholder="Why is this lead being deleted?"
          warning={`The lead “${lead.name}”, with its activity history, follow-ups, visits and opportunities, will be removed from all lists and reports. Quotations made for it are kept.`} onDelete={(reason) => leadCalls.deleteLead(lead.id, reason)}
          onClose={close} onDone={() => { toast('Lead deleted'); onChanged?.(); pop() }} />
      )}
    </>
  )
}

/** One opportunity with every field. With handlers it also carries the actions. */
function DealCard({ o, compact, busy, onStage, onEdit, onDelete, onFile, onDecide }: {
  o: Opportunity; compact?: boolean; busy?: boolean
  onStage?: (s: OpportunityStage) => void; onEdit?: () => void; onDelete?: () => void
  onFile?: (w: 'costsheet' | 'quotation', name: string) => void; onDecide?: (d: 'approved' | 'rejected') => void
}) {
  const [decision, setDecision] = useState<'approved' | 'rejected' | null>(null)
  const file = (w: 'costsheet' | 'quotation') => o[w] && (onFile
    ? <button type="button" className="link" onClick={() => onFile(w, o[w]!.name)}>{o[w]!.name}</button> : o[w]!.name)
  return (
    <Section title={o.title} right={<Badge tone={o.stage === 'won' ? 'good' : o.stage === 'lost' ? 'bad' : 'info'}>{o.stage}</Badge>}>
      <KV label="Deal value" value={inr(o.expected_revenue, 2)} />
      <KV label="Probability" value={`${o.probability}%`} />
      <KV label="Expected closing" value={o.expected_closing ? fmtDate(o.expected_closing) : null} />
      {o.stage === 'lost' && <KV label="Reason lost" value={o.lost_reason} />}
      <KV label="Existing customer" value={o.customer_name} />
      <KV label="Currency" value="INR (₹)" />
      <KV label="Tags" value={o.tags.length ? o.tags.join(', ') : null} />
      <KV label="Requirement type" value={o.requirement_type_name} />
      <KV label="OEM" value={o.oem_name} />
      <KV label="Raw cost" value={o.raw_cost ? inr(o.raw_cost, 2) : null} />
      <KV label="Sales team" value={o.team_name} />
      <KV label="Margin" value={o.margin ? inr(o.margin, 2) : null} />
      <KV label="Margin %" value={o.margin_percent != null ? `${Number(o.margin_percent).toFixed(2)}%` : null} />
      <KV label="Costsheet" value={file('costsheet')} />
      <KV label="Costsheet approval" value={COSTSHEET[o.costsheet_status]} />
      <KV label="Quotation" value={file('quotation')} />
      <KV label="Mail sent to customer" value={o.is_mail_send ? 'Yes' : 'No'} />
      <KV label="Salesperson" value={o.owner_name} />
      <KV label="Internal notes" value={o.notes} />
      {!compact && (
        <>
          <SelectField label="Stage" value={o.stage} placeholder="Stage" options={STAGES} onChange={(v) => v && onStage?.(v as OpportunityStage)} />
          {o.costsheet_status === 'pending' && onDecide && (
            decision ? (
              <div className="two">
                <Btn onClick={() => setDecision(null)}>Back</Btn>
                <Btn kind={decision === 'approved' ? 'primary' : 'danger'} busy={busy} onClick={() => { onDecide(decision); setDecision(null) }}>Confirm {decision === 'approved' ? 'approve' : 'reject'}</Btn>
              </div>
            ) : (
              <div className="two">
                <Btn kind="primary" disabled={busy} onClick={() => setDecision('approved')}>Approve costsheet</Btn>
                <Btn kind="danger" disabled={busy} onClick={() => setDecision('rejected')}>Reject costsheet</Btn>
              </div>
            )
          )}
          <div className="two"><Btn onClick={onEdit}>Edit</Btn><Btn kind="danger" onClick={onDelete}>Delete</Btn></div>
        </>
      )}
    </Section>
  )
}

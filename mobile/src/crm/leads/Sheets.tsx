/* Bottom sheets used on the lead screens: status, follow-up, convert, email, WhatsApp, assign, lost reason. */
import { useState } from 'react'
import { Btn, CheckField, DateField, TextArea, TextField, useToast } from '../../kit'
import { Sheet } from '../../ui'
import {
  crmError, isoToLocalInput, leadCalls, leadDetailsText, localToISO, todayISO, whatsappLink,
  type FollowUp, type Lead, type LeadDetailData, type LeadStatus, type Opportunity,
} from './data'
import { clearPickerCache, ItemField, LostReasonField, MasterField, OwnerField, useMaster } from './pickers'

const Err = ({ text }: { text: string | null }) => (text ? <div className="err">{text}</div> : null)

/** Run an async action inside a sheet: busy flag + inline error + close on success. */
function useSubmit(onClose: () => void, ok?: string) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const toast = useToast()
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true); setErr(null)
    try { await fn(); if (ok) toast(ok); onClose() } catch (e) { setErr(crmError(e)); setBusy(false) }
  }
  return { busy, err, run, setErr }
}

/* ------------------------------------------------------------- lead status -- */
export function StatusSheet({ lead, onClose, onDone }: { lead: Lead; onClose: () => void; onDone: () => void }) {
  const statuses = useMaster<LeadStatus>('statuses')
  const [statusId, setStatusId] = useState(lead.status_id ?? '')
  const [remark, setRemark] = useState('')
  const [reason, setReason] = useState('')
  const s = useSubmit(onClose, 'Status saved')
  const target = statuses.data.find((x) => x.id === statusId)
  const lost = target?.behaviour === 'lost'
  const changed = statusId !== (lead.status_id ?? '')
  return (
    <Sheet title="Update lead status" onClose={onClose}>
      <Err text={s.err} />
      <MasterField label="Lead status" kind="statuses" guarded current={lead.status_id} value={statusId} onChange={setStatusId} />
      {lost && <LostReasonField label="Reason lost" required value={reason} onChange={setReason} />}
      <TextArea label="Remarks" rows={2} value={remark} placeholder="Add a remark for this status change…" onChange={(v) => setRemark(v.slice(0, 300))} />
      <div className="two">
        <Btn onClick={onClose}>Cancel</Btn>
        <Btn kind="primary" busy={s.busy} disabled={!changed || (lost && !reason)} onClick={() => void s.run(() => {
          const note = lost ? [reason, remark.trim()].filter(Boolean).join(' — ') : remark.trim()
          return leadCalls.moveLead(lead.id, { status_id: statusId, note: note.slice(0, 300) || null }).then(onDone)
        })}>Save status</Btn>
      </div>
    </Sheet>
  )
}

/* --------------------------------------------------------------- follow-up -- */
/** Book a follow-up (no `existing`) or reschedule/edit one that is pending. */
export function FollowUpSheet({ leadId, existing, onClose, onDone }: { leadId: string; existing?: FollowUp; onClose: () => void; onDone: () => void }) {
  const tomorrow = () => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(10, 0, 0, 0); return isoToLocalInput(d.toISOString()) }
  const [due, setDue] = useState(existing ? isoToLocalInput(existing.due_at) : tomorrow())
  const [purpose, setPurpose] = useState(existing?.purpose ?? '')
  const [notes, setNotes] = useState(existing?.notes ?? '')
  const [ownerId, setOwnerId] = useState(existing?.owner_id ?? '')
  const s = useSubmit(onClose, existing ? 'Follow-up updated' : 'Follow-up booked')
  return (
    <Sheet title={existing ? 'Reschedule follow-up' : 'Book a follow-up'} onClose={onClose}>
      <Err text={s.err} />
      <DateField label="When" type="datetime-local" required value={due} onChange={setDue} />
      <OwnerField label="Assign to" value={ownerId} onChange={setOwnerId} placeholder="Whoever owns the lead" />
      <TextField label="Purpose" value={purpose} onChange={(v) => setPurpose(v.slice(0, 300))} placeholder="Call, send pricing, confirm the demo…" />
      <TextArea label="Remarks" rows={2} value={notes} onChange={setNotes} placeholder="What's the plan for this follow-up?" />
      <div className="two">
        <Btn onClick={onClose}>Cancel</Btn>
        <Btn kind="primary" busy={s.busy} disabled={!due} onClick={() => void s.run(async () => {
          const body = { due_at: localToISO(due), purpose: purpose.trim() || null, notes: notes.trim() || null, owner_id: ownerId || null }
          if (existing) await leadCalls.updateFollowUp(existing.id, body)
          else await leadCalls.createFollowUp({ ...body, lead_id: leadId })
          onDone()
        })}>{existing ? 'Save' : 'Book follow-up'}</Btn>
      </div>
    </Sheet>
  )
}

export function CompleteFollowUpSheet({ followUp, onClose, onDone }: { followUp: FollowUp; onClose: () => void; onDone: () => void }) {
  const [outcome, setOutcome] = useState('')
  const [next, setNext] = useState('')
  const [nextPurpose, setNextPurpose] = useState('')
  const [statusId, setStatusId] = useState('')
  const s = useSubmit(onClose, 'Follow-up done')
  return (
    <Sheet title="Mark follow-up done" onClose={onClose}>
      <Err text={s.err} />
      <TextArea label="Outcome" rows={2} value={outcome} onChange={setOutcome} placeholder="What happened on this follow-up?" />
      <DateField label="Book the next one (optional)" type="datetime-local" value={next} onChange={setNext} />
      {next && <TextField label="Next purpose" value={nextPurpose} onChange={(v) => setNextPurpose(v.slice(0, 300))} />}
      <MasterField label="Move the lead to (optional)" kind="statuses" guarded value={statusId} onChange={setStatusId} placeholder="Keep the current stage" />
      <div className="two">
        <Btn onClick={onClose}>Cancel</Btn>
        <Btn kind="primary" busy={s.busy} onClick={() => void s.run(async () => {
          await leadCalls.completeFollowUp(followUp.id, {
            outcome: outcome.trim() || null, next_due_at: next ? localToISO(next) : null,
            next_purpose: next ? nextPurpose.trim() || null : null, status_id: statusId || null,
          })
          onDone()
        })}>Mark done</Btn>
      </div>
    </Sheet>
  )
}

/* ----------------------------------------------------------------- convert -- */
export function ConvertSheet({ lead, onClose, onDone }: { lead: LeadDetailData; onClose: () => void; onDone: () => void }) {
  const [code, setCode] = useState('')
  const [managerId, setManagerId] = useState(lead.owner_id ?? '')
  const [gstin, setGstin] = useState('')
  const [withPlan, setWithPlan] = useState(Boolean(lead.product_id))
  const [itemErr, setItemErr] = useState<string | null>(null)
  const [productId, setProductId] = useState(lead.product_id ?? '')
  const [startOn, setStartOn] = useState(todayISO())
  const [amount, setAmount] = useState('')
  const [typed, setTyped] = useState(false)
  const s = useSubmit(onClose, 'Converted to customer')
  return (
    <Sheet title={`Convert ${lead.name}`} onClose={onClose}>
      <Err text={s.err} />
      <TextField label="Customer ID" value={code} onChange={setCode} placeholder="e.g. CUST-0001" />
      <OwnerField label="Account manager" value={managerId} onChange={setManagerId} />
      <TextField label="GSTIN" value={gstin} onChange={setGstin} placeholder="27AAAAA0000A1Z5" />
      <CheckField value={withPlan} onChange={setWithPlan} label="Record a plan now (what they bought)" />
      {withPlan && (
        <>
          <ItemField label="Item" required value={productId} error={itemErr} onChange={(v) => { setProductId(v); setItemErr(null) }} onPick={(i) => { if (!typed) setAmount(i ? i.sale_price : '') }} />
          <DateField label="Starts on" value={startOn} onChange={setStartOn} />
          <TextField label="Amount" inputMode="decimal" value={amount} placeholder="0.00" onChange={(v) => { setAmount(v); setTyped(v !== '') }} />
        </>
      )}
      <div className="two">
        <Btn onClick={onClose}>Cancel</Btn>
        <Btn kind="primary" busy={s.busy} onClick={() => {
          if (withPlan && !productId) { setItemErr('Choose the item they bought'); return }
          void s.run(async () => {
          await leadCalls.convertLead(lead.id, {
            code: code || null, manager_id: managerId || null, gstin: gstin || null,
            plan: withPlan ? { product_id: productId || null, start_on: startOn, amount: amount || '0' } : null,
          })
          clearPickerCache('customers')
          onDone()
        }) }}>Convert to customer</Btn>
      </div>
    </Sheet>
  )
}

/* ------------------------------------------------------------------- email -- */
const ADDRESS = /^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]{2,}$/
export function EmailSheet({ lead, onClose, onDone }: { lead: Lead; onClose: () => void; onDone: () => void }) {
  const [to, setTo] = useState(lead.email ?? '')
  const [name, setName] = useState(lead.name)
  const [subject, setSubject] = useState('')
  const [bcc, setBcc] = useState('')
  const [body, setBody] = useState('')
  const s = useSubmit(onClose)
  const toast = useToast()
  const bccList = [...new Set(bcc.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean))]
  const badBcc = bccList.find((a) => !ADDRESS.test(a))
  const toBad = to.trim() !== '' && !ADDRESS.test(to.trim())
  const ready = ADDRESS.test(to.trim()) && subject.trim() !== '' && body.trim() !== '' && !badBcc
  return (
    <Sheet title="Send email" onClose={onClose}>
      <small className="muted">To {lead.name} · {lead.code}</small>
      <Err text={s.err} />
      <TextField label="Name" value={name} onChange={setName} />
      <TextField label="To" required type="email" inputMode="email" value={to} onChange={setTo} placeholder="name@company.com"
        error={toBad ? 'Enter a valid email address' : null} hint={!lead.email && !to.trim() ? 'This lead has no email address on file. Enter one to send.' : undefined} />
      <TextField label="Subject" required value={subject} onChange={(v) => setSubject(v.slice(0, 200))} />
      <TextField label="BCC" value={bcc} onChange={setBcc} placeholder="manager@company.com, accounts@company.com"
        error={badBcc ? `${badBcc} is not a valid email address` : null} hint="Separate several addresses with a comma." />
      <TextArea label="Message" required rows={7} value={body} onChange={setBody} placeholder={`Hi ${name.trim().split(' ')[0] || 'there'},`} />
      <div className="two">
        <Btn onClick={onClose}>Cancel</Btn>
        <Btn kind="primary" busy={s.busy} disabled={!ready} onClick={() => void s.run(async () => {
          await leadCalls.emailLead(lead.id, { to: to.trim(), name: name.trim() || null, subject: subject.trim(), body: body.trim(), bcc: bccList })
          toast(`Email sent to ${to.trim()}.`); onDone()
        })}>Send email</Btn>
      </div>
    </Sheet>
  )
}

/* ---------------------------------------------------------------- whatsapp -- */
export function WhatsAppSheet({ lead, onClose }: { lead: Lead; onClose: () => void }) {
  const chat = whatsappLink(lead.whatsapp ?? lead.mobile)
  return (
    <Sheet title="WhatsApp" onClose={onClose}>
      <div className="ld-stack">
        <Btn href={chat ?? undefined} disabled={!chat} kind="primary">{chat ? `Message ${lead.name.split(' ')[0]}` : 'No valid WhatsApp number'}</Btn>
        <Btn href={`https://wa.me/?text=${encodeURIComponent(leadDetailsText(lead))}`}>Share lead details with anyone</Btn>
      </div>
    </Sheet>
  )
}

/* ------------------------------------------------------------------ assign -- */
export function AssignSheet({ title = 'Assign lead', current, count, onClose, onSubmit }: { title?: string; current?: string | null; count?: number; onClose: () => void; onSubmit: (ownerId: string | null) => Promise<unknown> }) {
  const [owner, setOwner] = useState(current ?? '')
  const s = useSubmit(onClose)
  return (
    <Sheet title={title} onClose={onClose}>
      {count !== undefined && <small className="muted">{count} lead{count === 1 ? '' : 's'} selected</small>}
      <Err text={s.err} />
      <OwnerField label="Assigned to" value={owner} onChange={setOwner} placeholder="Return to the unassigned pool" />
      <div className="two">
        <Btn onClick={onClose}>Cancel</Btn>
        <Btn kind="primary" busy={s.busy} onClick={() => void s.run(() => onSubmit(owner || null))}>Assign</Btn>
      </div>
    </Sheet>
  )
}

/* ------------------------------------------------------- opportunity: lost -- */
export function LostSheet({ opp, onClose, onConfirm }: { opp: Opportunity; onClose: () => void; onConfirm: (reason: string) => Promise<unknown> }) {
  const [reason, setReason] = useState('')
  const s = useSubmit(onClose)
  return (
    <Sheet title="Mark as lost" onClose={onClose}>
      <small className="muted">{opp.title}</small>
      <Err text={s.err} />
      <LostReasonField label="Reason lost" required value={reason} onChange={setReason} />
      <div className="two">
        <Btn onClick={onClose}>Cancel</Btn>
        <Btn kind="primary" busy={s.busy} disabled={!reason} onClick={() => void s.run(() => onConfirm(reason))}>Mark lost</Btn>
      </div>
    </Sheet>
  )
}


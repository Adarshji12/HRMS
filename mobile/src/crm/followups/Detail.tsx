import { useState } from 'react'
import { api, qs } from '../../api'
import { Badge, Bar, Btn, CheckField, Confirm, DateField, IconBtn, KV, Section, TextArea, TextField, useAsync, useToast, type Tone } from '../../kit'
import { useNav } from '../../nav'
import { ActionMenu, Sheet } from '../../ui'
import FollowUpForm from './Form'
import { MasterField, fmtWhen, inDays, localToISO, relativeTime, telLink, waLink, type FollowUp } from './common'

export const FU_TONE: Record<FollowUp['status'], Tone> = { pending: 'warn', done: 'good', cancelled: 'mute' }
export const FU_LABEL: Record<FollowUp['status'], string> = { pending: 'Pending', done: 'Completed', cancelled: 'Cancelled' }

export default function FollowUpDetail({ initial, onChanged }: { initial: FollowUp; onChanged: () => void }) {
  const { push, pop } = useNav()
  const run = useAsync()
  const toast = useToast()
  const [row, setRow] = useState(initial)
  const [sheet, setSheet] = useState<null | 'complete' | 'cancel' | 'delete'>(null)

  async function reload() {
    const rows = await api.get<FollowUp[]>(`/crm/follow-ups${qs({ status: 'all' })}`)
    const r = rows.find((x) => x.id === row.id)
    if (r) setRow(r)
    onChanged()
  }
  const late = row.status === 'pending' && row.is_overdue

  return (
    <>
      <Bar title={row.subject_name ?? 'Follow-up'} sub={row.subject_kind === 'customer' ? 'Customer follow-up' : 'Lead follow-up'} right={<IconBtn icon="refresh" label="Refresh" onClick={() => void run(reload)} />} />
      <main className="list">
        <div className="card">
          <div className="between"><b className={late ? 'red' : ''}>{fmtWhen(row.due_at)}</b><Badge tone={FU_TONE[row.status]}>{FU_LABEL[row.status]}</Badge></div>
          <small className={late ? 'red' : 'muted'}>{row.status === 'pending' ? `${late ? 'Overdue · ' : ''}${relativeTime(row.due_at)}` : row.status === 'done' ? `Completed ${fmtWhen(row.completed_at)}` : 'Cancelled'}</small>
          {row.purpose && <p>{row.purpose}</p>}
        </div>
        <ActionMenu>
          {row.subject_mobile && <Btn href={telLink(row.subject_mobile)}>Call</Btn>}
          {waLink(row.subject_mobile) && <a className="btn" href={waLink(row.subject_mobile)} target="_blank" rel="noreferrer">WhatsApp</a>}
        {row.status === 'pending' && (
          <>
            <Btn kind="primary" onClick={() => setSheet('complete')}>Complete</Btn>
            <Btn onClick={() => push(<FollowUpForm existing={row} onDone={() => void run(reload)} />)}>Edit / Reschedule</Btn>
            <Btn onClick={() => setSheet('cancel')}>Cancel</Btn>
          </>
        )}
        </ActionMenu>

        <Section title="Contact">
          <KV label="Name" value={row.subject_name} />
          <KV label="Type" value={row.subject_kind === 'customer' ? 'Customer' : 'Lead'} />
          <KV label="Mobile" value={row.subject_mobile} href={telLink(row.subject_mobile)} />
        </Section>
        <Section title="Follow-up">
          <KV label="Due" value={fmtWhen(row.due_at)} />
          <KV label="Status" value={FU_LABEL[row.status]} />
          <KV label="Purpose" value={row.purpose} />
          <KV label="Notes" value={row.notes} />
          <KV label="Outcome" value={row.outcome} />
          <KV label="Owner" value={row.owner_name ?? 'Unassigned'} />
          <KV label="Booked on" value={fmtWhen(row.created_at)} />
          <KV label="Completed on" value={row.completed_at ? fmtWhen(row.completed_at) : null} />
        </Section>
        <Btn kind="danger" onClick={() => setSheet('delete')}>Delete follow-up</Btn>
      </main>

      {sheet === 'complete' && <CompleteSheet row={row} onClose={() => setSheet(null)} onDone={() => { setSheet(null); toast('Follow-up completed'); void run(reload) }} />}
      {sheet === 'cancel' && (
        <Confirm title="Cancel follow-up" message="Cancel this follow-up? It stays in the history as cancelled." confirmLabel="Cancel follow-up" danger
          onClose={() => setSheet(null)}
          onConfirm={async () => { if (await run(() => api.del(`/crm/follow-ups/${row.id}`), 'Follow-up cancelled')) { setSheet(null); await run(reload) } }} />
      )}
      {sheet === 'delete' && (
        <Confirm title="Delete follow-up" message="Delete this follow-up? It will not stay in the history." confirmLabel="Delete" danger
          onClose={() => setSheet(null)}
          onConfirm={async () => { if (await run(() => api.del(`/crm/follow-ups/${row.id}?permanent=true`), 'Follow-up deleted')) { setSheet(null); onChanged(); pop() } }} />
      )}
    </>
  )
}

/** Close one follow-up and, in the same action, move the lead's stage and book the next call. */
function CompleteSheet({ row, onClose, onDone }: { row: FollowUp; onClose: () => void; onDone: () => void }) {
  const [outcome, setOutcome] = useState('')
  const [statusId, setStatusId] = useState('')
  const [bookNext, setBookNext] = useState(false)
  const [nextDue, setNextDue] = useState(inDays(3))
  const [nextPurpose, setNextPurpose] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  async function save() {
    setBusy(true); setErr(null)
    try {
      await api.post(`/crm/follow-ups/${row.id}/complete`, {
        outcome: outcome || null,
        next_due_at: bookNext ? localToISO(nextDue) : null,
        next_purpose: bookNext ? nextPurpose || null : null,
        status_id: statusId || null,
      })
      onDone()
    } catch (e) { setErr(e instanceof Error ? e.message : 'That follow-up could not be closed'); setBusy(false) }
  }
  return (
    <Sheet title={`Complete: ${row.subject_name ?? 'follow-up'}`} onClose={onClose}>
      {err && <div className="err">{err}</div>}
      <TextArea label="What happened?" value={outcome} onChange={setOutcome} rows={3} placeholder="Spoke to the owner, wants a quotation by Friday…" />
      {row.lead_id && <MasterField kind="statuses" label="Move the lead to" value={statusId} onChange={setStatusId} placeholder="No change" hint="Leave it alone if the stage has not changed." />}
      <CheckField label="Book the next follow-up now" value={bookNext} onChange={setBookNext} />
      {bookNext && (
        <>
          <DateField label="When" type="datetime-local" value={nextDue} onChange={setNextDue} />
          <TextField label="Purpose" value={nextPurpose} onChange={setNextPurpose} placeholder="Send the quotation" />
        </>
      )}
      <div className="two"><Btn onClick={onClose}>Cancel</Btn><Btn kind="primary" busy={busy} onClick={() => void save()}>Mark complete</Btn></div>
    </Sheet>
  )
}


import { useState } from 'react'
import { api, errText } from '../../api'
import { Badge, Btn, Confirm, DateField, FormGroup, FormScreen, RecordCard, SelectField, TextField, need, useToast } from '../../kit'
import { useNav } from '../../nav'
import { today, useLoad } from '../../ui'
import { STATUS_TEXT, STATUS_TONE, rangeLabel } from './shared'

/* Short leave: a couple of hours at the start or end of one day, a few a month, approved by a manager. */

export interface ShortLeaveItem {
  id: string; user_id: string; user_name: string | null; date: string
  kind: 'late_arrival' | 'early_leaving'; minutes: number; reason: string | null
  status: 'pending' | 'approved' | 'rejected' | 'cancelled'; decision_note: string | null; created_at: string
}
interface Mine { enabled: boolean; per_month: number; minutes: number; used_this_month: number; items: ShortLeaveItem[] }

const hours = (m: number) => { const h = m / 60; return `${Number.isInteger(h) ? h : h.toFixed(1)}h` }
export const kindLabel = (kind: string, minutes: number) => `${kind === 'late_arrival' ? 'Late arrival' : 'Early leaving'} (${hours(minutes)})`
const dayText = (d: string) => rangeLabel(d, d)

function ApplyShortLeave({ minutes, onDone }: { minutes: number; onDone: () => void }) {
  const [day, setDay] = useState(today())
  const [kind, setKind] = useState('late_arrival')
  const [reason, setReason] = useState('')
  async function submit() {
    need(day, 'Choose a date.')
    need(reason, 'Enter a reason.')
    await api.post('/leave/short', { date: day, kind, reason: reason.trim() })
  }
  return (
    <FormScreen title="Short leave" submitLabel="Apply" onSubmit={submit} onDone={onDone}>
      <FormGroup>
        <DateField label="Date" required value={day} onChange={setDay} />
        <SelectField label="Type" required value={kind} onChange={(v) => setKind(v || 'late_arrival')}
          options={[{ value: 'late_arrival', label: kindLabel('late_arrival', minutes) }, { value: 'early_leaving', label: kindLabel('early_leaving', minutes) }]} />
        <TextField label="Reason" required value={reason} onChange={setReason} maxLength={500} placeholder="Doctor appointment" />
      </FormGroup>
    </FormScreen>
  )
}

/** My leave: the month's count, the button, and the recent ones. Shown only while short leave is on. */
export function ShortLeaveCard() {
  const { push } = useNav()
  const toast = useToast()
  const q = useLoad(() => api.get<Mine>('/leave/short'), [])
  const [ask, setAsk] = useState<ShortLeaveItem | null>(null)
  const mine = q.data
  if (!mine || !mine.enabled) return null
  const full = mine.used_this_month >= mine.per_month
  const t = today()
  return (
    <>
      <h2>Short leave <small className="muted">· {mine.used_this_month} / {mine.per_month} this month</small></h2>
      <div className="lv-pad"><Btn kind="primary" disabled={full} onClick={() => push(<ApplyShortLeave minutes={mine.minutes} onDone={() => void q.reload()} />)}>Apply short leave</Btn></div>
      {mine.items.length > 0 && (
        <div className="lv-pad lv-stack">
          {mine.items.slice(0, 10).map((r) => {
            const cancellable = r.status === 'pending' || (r.status === 'approved' && r.date >= t)
            return (
              <RecordCard key={r.id} title={`${kindLabel(r.kind, r.minutes)} · ${dayText(r.date)}`}
                badge={<Badge tone={STATUS_TONE[r.status]}>{STATUS_TEXT[r.status] ?? r.status}</Badge>}
                lines={[r.reason, r.decision_note]}
                foot={cancellable ? <Btn onClick={() => setAsk(r)}>Cancel</Btn> : undefined} />
            )
          })}
        </div>
      )}
      {ask && <Confirm title="Cancel short leave" message={`Cancel the short leave on ${dayText(ask.date)}?`} confirmLabel="Cancel it" danger
        onClose={() => setAsk(null)}
        onConfirm={async () => {
          try { await api.post(`/leave/short/${ask.id}/cancel`, {}); toast('Short leave cancelled'); await q.reload() }
          catch (e) { toast(errText(e)) }
          finally { setAsk(null) }
        }} />}
    </>
  )
}

/** Leave approvals: short leaves waiting for a decision. Renders nothing when there are none. */
export function ShortLeaveQueue({ selfId, owner }: { selfId: string; owner: boolean }) {
  const toast = useToast()
  const q = useLoad(() => api.get<ShortLeaveItem[]>('/leave/short/review'), [])
  const [busy, setBusy] = useState<string | null>(null)
  const rows = q.data ?? []
  if (!rows.length) return null
  async function decide(id: string, approve: boolean) {
    setBusy(id)
    try { await api.post(`/leave/short/${id}/decision`, { approve }); toast(approve ? 'Short leave approved' : 'Short leave rejected'); await q.reload() }
    catch (e) { toast(errText(e)) }
    finally { setBusy(null) }
  }
  return (
    <>
      <h2>Short leave <small className="muted">· {rows.length} pending</small></h2>
      {rows.map((r) => (
        <RecordCard key={r.id} title={r.user_name ?? 'Employee'} badge={<Badge tone="warn">Pending</Badge>}
          lines={[`${kindLabel(r.kind, r.minutes)} · ${dayText(r.date)}`, r.reason]}
          foot={r.user_id === selfId && !owner ? undefined : (
            <div className="two">
              <Btn kind="danger" busy={busy === r.id} onClick={() => void decide(r.id, false)}>Reject</Btn>
              <Btn kind="primary" busy={busy === r.id} onClick={() => void decide(r.id, true)}>Approve</Btn>
            </div>
          )} />
      ))}
    </>
  )
}

import { useState, type FormEvent } from 'react'
import '../../../styles/leavedesk.css'
import { api } from '../../../lib/api'
import { useQuery } from '../../../lib/useQuery'
import { todayISO } from '../../../lib/format'
import { Empty, ErrorNote, Identity } from '../../../components/ui'
import { Dialog } from '../../crm/parts'
import { Pager, usePaged } from '../../../components/Pager'
import { errorText, StatusPill } from './MyLeave'

/* Short leave: a couple of hours at the start or end of one day, a few a month, approved by a manager. */

export interface ShortLeaveItem {
  id: string
  user_id: string
  user_name: string | null
  date: string
  kind: 'late_arrival' | 'early_leaving'
  minutes: number
  reason: string | null
  status: 'pending' | 'approved' | 'rejected' | 'cancelled'
  decision_note: string | null
  created_at: string
}

interface Mine { enabled: boolean; per_month: number; minutes: number; used_this_month: number; items: ShortLeaveItem[] }

const hours = (minutes: number) => {
  const h = minutes / 60
  return `${Number.isInteger(h) ? h : h.toFixed(1)}h`
}
export const kindLabel = (kind: string, minutes: number) =>
  kind === 'late_arrival' ? `Late arrival (${hours(minutes)})` : `Early leaving (${hours(minutes)})`
const dateLabel = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })

/** My leave: the month's count, the button, and the last few. Shown only while short leave is on. */
export function ShortLeaveCard({ reloadKey, onDone }: { reloadKey: number; onDone: (message: string) => void }) {
  const [applying, setApplying] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const q = useQuery<Mine>(`short-leave-mine:${reloadKey}`, () => api.get<Mine>('/leave/short'))
  const mine = q.data
  if (!mine || !mine.enabled) return null
  const full = mine.used_this_month >= mine.per_month

  async function cancel(id: string) {
    setError(null)
    try {
      await api.post(`/leave/short/${id}/cancel`, {})
      onDone('Short leave cancelled.')
    } catch (err) {
      setError(errorText(err))
    }
  }

  return (
    <section className="card" style={{ marginBottom: 14 }}>
      <div className="card-head">
        <h2 className="card-title">Short leave</h2>
        <div className="lv-head-right">
          <span className="card-note">This month: {mine.used_this_month} / {mine.per_month}</span>
          <button className="btn btn-primary btn-sm lv-new" disabled={full} onClick={() => setApplying(true)}>
            + Short leave
          </button>
        </div>
      </div>
      {error && <ErrorNote>{error}</ErrorNote>}
      {mine.items.length === 0 ? (
        <Empty>No short leave yet.</Empty>
      ) : (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Date</th><th>Type</th><th>Reason</th><th>Status</th><th /></tr></thead>
            <tbody>
              {mine.items.slice(0, 10).map((row) => (
                <tr key={row.id}>
                  <td>{dateLabel(row.date)}</td>
                  <td>{kindLabel(row.kind, row.minutes)}</td>
                  <td>{row.reason ?? '—'}</td>
                  <td><StatusPill status={row.status} /></td>
                  <td className="num">
                    {(row.status === 'pending' || (row.status === 'approved' && row.date >= todayISO())) && (
                      <button className="btn btn-sm" onClick={() => void cancel(row.id)}>Cancel</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {applying && (
        <ApplyShortLeave
          minutes={mine.minutes}
          onClose={() => setApplying(false)}
          onDone={(message) => { setApplying(false); onDone(message) }}
        />
      )}
    </section>
  )
}

function ApplyShortLeave({ minutes, onClose, onDone }: { minutes: number; onClose: () => void; onDone: (message: string) => void }) {
  const [day, setDay] = useState(todayISO())
  const [kind, setKind] = useState<'late_arrival' | 'early_leaving'>('late_arrival')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!reason.trim()) { setError('Enter a reason.'); return }
    setBusy(true); setError(null)
    try {
      await api.post('/leave/short', { date: day, kind, reason: reason.trim() })
      onDone('Short leave applied. It goes to your manager for approval.')
    } catch (err) {
      setError(errorText(err))
    } finally { setBusy(false) }
  }

  return (
    <Dialog title="Short leave" onClose={onClose}
            footer={<><button className="btn" type="button" onClick={onClose}>Cancel</button>
              <button className="btn btn-primary" form="sl-apply" disabled={busy || !day}>{busy ? 'Applying…' : 'Apply'}</button></>}>
      <form id="sl-apply" className="ld-form" onSubmit={submit}>
        <div className="ld-two">
          <label><span className="ld-lbl">Date <i className="lf-req">*</i></span>
            <input type="date" value={day} onChange={(e) => setDay(e.target.value)} /></label>
          <label><span className="ld-lbl">Type <i className="lf-req">*</i></span>
            <select value={kind} onChange={(e) => setKind(e.target.value as 'late_arrival' | 'early_leaving')}>
              <option value="late_arrival">{kindLabel('late_arrival', minutes)}</option>
              <option value="early_leaving">{kindLabel('early_leaving', minutes)}</option>
            </select></label>
        </div>
        <label><span className="ld-lbl">Reason <i className="lf-req">*</i></span>
          <input value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} placeholder="Doctor appointment" /></label>
        {error && <ErrorNote>{error}</ErrorNote>}
      </form>
    </Dialog>
  )
}

/** Team leave: short leaves waiting for a decision. Renders nothing when there are none. */
export function ShortLeaveQueue({ onDone, showEmpty = false }: { onDone?: (message: string) => void; showEmpty?: boolean }) {
  const [reloadKey, setReloadKey] = useState(0)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const q = useQuery<ShortLeaveItem[]>(`short-leave-queue:${reloadKey}`, () => api.get<ShortLeaveItem[]>('/leave/short/review'))
  const rows = q.data ?? []
  const { pageRows, pager } = usePaged(rows)
  if (rows.length === 0 && !error && !(showEmpty && q.data)) return null

  async function decide(id: string, approve: boolean) {
    setBusy(id); setError(null)
    try {
      await api.post(`/leave/short/${id}/decision`, { approve })
      setReloadKey((n) => n + 1)
      onDone?.(approve ? 'Short leave approved.' : 'Short leave rejected.')
    } catch (err) {
      setError(errorText(err))
    } finally { setBusy(null) }
  }

  return (
    <section className="card" style={{ marginBottom: 14 }}>
      <div className="card-head">
        <h2 className="card-title">Short leave requests</h2>
        <span className="card-note">{rows.length} pending</span>
      </div>
      {error && <ErrorNote>{error}</ErrorNote>}
      {rows.length === 0 ? <Empty>No short leave waiting for a decision.</Empty> : (
      <div className="table-wrap">
        <table>
          <thead><tr><th>Employee</th><th>Date</th><th>Type</th><th>Reason</th><th /></tr></thead>
          <tbody>
            {pageRows.map((row) => (
              <tr key={row.id}>
                <td><Identity name={row.user_name ?? '—'} /></td>
                <td>{dateLabel(row.date)}</td>
                <td>{kindLabel(row.kind, row.minutes)}</td>
                <td>{row.reason ?? '—'}</td>
                <td className="num" style={{ whiteSpace: 'nowrap' }}>
                  <button className="btn btn-sm" disabled={busy === row.id} onClick={() => void decide(row.id, false)}>Reject</button>{' '}
                  <button className="btn btn-primary btn-sm" disabled={busy === row.id} onClick={() => void decide(row.id, true)}>Approve</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      )}
      <Pager pager={pager} noun="request" />
    </section>
  )
}

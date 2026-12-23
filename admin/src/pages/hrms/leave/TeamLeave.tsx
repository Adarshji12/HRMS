import { useMemo, useState, type ReactNode } from 'react'
import { api } from '../../../lib/api'
import { useQuery } from '../../../lib/useQuery'
import { canViewTeam, useAuth } from '../../../lib/auth'
import { dateTime } from '../../../lib/format'
import { Empty, EmptyState, ErrorNote, Identity, Loading, StatTile } from '../../../components/ui'
import {
  StatusPill,
  dayLabel,
  days,
  errorText,
  overlaps,
  rangeLabel,
  type LeaveApplication,
  type LeaveStatus,
} from './MyLeave'
import { ShortLeaveQueue } from './ShortLeave'
import '../../../styles/leave.css'

/**
 * The leave approvals queue for this manager's reporting subtree.
 *
 * Scope is the server's: `/leave/applications/review` filters by
 * `hierarchy.visible_user_ids`, which is the one answer in this codebase to
 * "whose data may this manager see". Nothing here re-derives it.
 */

/* `can_approve_leave` is a real column on `users` and it is what
   `require_leave_approver` gates this page's endpoints on. It is **not** on
   `UserOut` (app/schemas/common.py), so `/auth/me` never sends it and it is not
   on `lib/types.ts` either — see the report. Read it off the auth user anyway,
   so the page starts working the moment the lead adds the field, and fall back
   to the role check meanwhile.

   Permission flags only ever restrict, so the fallback cannot widen anyone's
   access: the server still refuses a manager whose flag is off, and it refuses
   with a sentence we render. */
function canApproveLeave(user: unknown): boolean {
  const flag = (user as { can_approve_leave?: unknown } | null)?.can_approve_leave
  if (typeof flag === 'boolean') return flag
  return canViewTeam(user as Parameters<typeof canViewTeam>[0])
}

type QueueView = Extract<LeaveStatus, 'pending' | 'approved' | 'rejected'>

const VIEWS: Array<{ id: QueueView; label: string }> = [
  { id: 'pending', label: 'Awaiting you' },
  { id: 'approved', label: 'Approved' },
  { id: 'rejected', label: 'Rejected' },
]

export default function TeamLeave() {
  const { user } = useAuth()
  const [view, setView] = useState<QueueView>('pending')
  const [reloadKey, setReloadKey] = useState(0)
  const [notice, setNotice] = useState<ReactNode>(null)

  const mayApprove = canApproveLeave(user)

  const queue = useQuery<LeaveApplication[]>(
    `leave-review:${view}:${reloadKey}`,
    () => api.get<LeaveApplication[]>(`/leave/applications/review?status=${view}`),
    { enabled: mayApprove },
  )
  /* Context, not content: to decide one request a manager has to know who else
     on the team is already off in the same window. The same endpoint answers
     it — same scope, same rules — so there is no second definition of "the
     team" on this page. */
  const booked = useQuery<LeaveApplication[]>(
    `leave-review-approved:${reloadKey}`,
    () => api.get<LeaveApplication[]>('/leave/applications/review?status=approved'),
    { enabled: mayApprove },
  )

  const pendingRows = view === 'pending' ? queue.data : undefined
  const cover = useMemo(
    () => [...(booked.data ?? []), ...(pendingRows ?? [])],
    [booked.data, pendingRows],
  )

  if (!mayApprove) {
    return (
      <div>
        <div className="page-head">
          <h1 className="page-title">Team Leave</h1>
        </div>
        <section className="card">
          <EmptyState
            title="You do not approve leave"
            body="Ask an administrator to turn on leave approval for you."
          />
        </section>
      </div>
    )
  }

  if (queue.error) return <ErrorNote>{errorText(queue.error)}</ErrorNote>
  if (queue.loading || !queue.data) return <Loading />

  const rows = queue.data
  const oldest = rows.reduce<string | null>(
    (acc, row) => (acc === null || row.applied_at < acc ? row.applied_at : acc),
    null,
  )
  const requested = rows.reduce((sum, row) => sum + row.duration_milli_days, 0)
  const wouldGoNegative = rows.filter(
    (row) => row.balance_after_milli_days !== null && row.balance_after_milli_days < 0,
  ).length

  return (
    <div>

      {notice && <div className="notice notice-ok" style={{ marginBottom: 14 }}>{notice}</div>}

      {view === 'pending' && (
        <div className="grid grid-tiles lv-tiles" style={{ marginBottom: 12 }}>
          <StatTile label="Awaiting you" value={String(rows.length)} />
          <StatTile label="Days requested" value={days(requested)} />
          <StatTile label="Oldest request" value={oldest ? dateTime(oldest).split(',')[0] : '—'} />
          <StatTile
            label="Would go negative"
            value={String(wouldGoNegative)}
            accent={wouldGoNegative ? 'var(--unprod)' : undefined}
          />
        </div>
      )}

      {view === 'pending' && <ShortLeaveQueue onDone={(message) => setNotice(message)} />}

      <section className="card lvq-card">
        <div className="lvq-card-head">
          <h2 className="card-title">
            {view === 'pending' ? 'Requests' : view === 'approved' ? 'Approved leave' : 'Rejected requests'}
          </h2>
          <span className="lvq-count">{rows.length}</span>
          <div className="lvq-seg" role="group" aria-label="Queue">
            {VIEWS.map((v) => (
              <button
                key={v.id}
                className={`lvq-seg-btn${view === v.id ? ' is-on' : ''}`}
                onClick={() => { setView(v.id); setNotice(null) }}
                aria-pressed={view === v.id}
              >
                {v.label}
              </button>
            ))}
          </div>
        </div>

        {rows.length === 0 ? (
          <Empty>
            {view === 'pending'
              ? 'No requests waiting.'
              : view === 'approved'
                ? 'No approved leave yet.'
                : 'No rejected requests.'}
          </Empty>
        ) : (
          <div className={`lv-queue${queue.refetching ? ' refetching' : ''}`}>
            {rows.map((row) => (
              <QueueItem
                key={row.id}
                application={row}
                cover={cover}
                /* Self-approval defeats the point of approval, and here it
                   spends a balance. The owner is exempt because in a small
                   company there may be nobody above them — the server draws
                   the line in exactly the same place. */
                decidable={
                  view === 'pending' && (row.user_id !== user?.id || user?.role === 'owner')
                }
                selfFiled={row.user_id === user?.id && user?.role !== 'owner'}
                onDecided={(message) => {
                  setNotice(message)
                  setReloadKey((n) => n + 1)
                }}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  )
}

/* ----------------------------------------------------------------- item --- */

function QueueItem({
  application,
  cover,
  decidable,
  selfFiled,
  onDecided,
}: {
  application: LeaveApplication
  cover: LeaveApplication[]
  decidable: boolean
  selfFiled: boolean
  onDecided: (message: ReactNode) => void
}) {
  const [rejecting, setRejecting] = useState(false)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState<'approve' | 'reject' | null>(null)
  const [error, setError] = useState<string | null>(null)

  const after = application.balance_after_milli_days
  const negative = after !== null && after < 0

  /* Everyone else in scope whose leave touches this window. Approved leave is
     cover already lost; another pending request is a decision this one should
     probably not be made in isolation from. */
  const clashes = useMemo(
    () =>
      cover
        .filter(
          (other) =>
            other.id !== application.id &&
            other.user_id !== application.user_id &&
            overlaps(application.start_date, application.end_date, other.start_date, other.end_date),
        )
        .sort((a, b) => a.start_date.localeCompare(b.start_date)),
    [cover, application],
  )

  async function decide(approve: boolean) {
    if (!approve && !note.trim()) return
    setBusy(approve ? 'approve' : 'reject')
    setError(null)
    try {
      const updated = await api.post<LeaveApplication>(
        `/leave/applications/${application.id}/decision`,
        { approve, note: note.trim() || null },
      )
      onDecided(
        approve ? (
          <>
            <b>Approved</b> {dayLabel(updated.duration_milli_days)} for{' '}
            {updated.user_name ?? 'that employee'} ({rangeLabel(updated.start_date, updated.end_date)}).
          </>
        ) : (
          <>
            <b>Rejected</b> {updated.user_name ?? 'that request'}’s{' '}
            {rangeLabel(updated.start_date, updated.end_date)}.
          </>
        ),
      )
    } catch (err) {
      setError(errorText(err, 'Could not record that decision'))
    } finally {
      setBusy(null)
    }
  }

  const half = application.is_half_day
    ? application.half_day_session === 'first_half' ? 'First half' : 'Second half'
    : null

  return (
    <article className="lvq-item">
      <header className="lvq-head">
        <Identity
          name={application.user_name ?? 'Unknown employee'}
          meta={application.leave_type_name ?? 'Leave'}
        />
        <StatusPill status={application.status} />
      </header>

      <dl className="lvq-facts">
        <div>
          <dt>Dates</dt>
          <dd>
            {rangeLabel(application.start_date, application.end_date)}
            {half && <span className="lvq-tag">{half}</span>}
          </dd>
        </div>
        <div>
          <dt>Duration</dt>
          <dd>{dayLabel(application.duration_milli_days)}</dd>
        </div>
        {after !== null && (
          <div>
            <dt>Balance after</dt>
            <dd className={negative ? 'lv-after-bad' : 'lv-after-ok'}>{days(after)}</dd>
          </div>
        )}
        <div>
          <dt>Applied on</dt>
          <dd>{dateTime(application.applied_at)}</dd>
        </div>
        {application.status === 'approved' && application.reviewed_by_name && (
          <div>
            <dt>Approved by</dt>
            <dd>{application.reviewed_by_name}</dd>
          </div>
        )}
      </dl>

      {application.reason && (
        <div className="lvq-reason">
          <span>Reason</span>
          <p>{application.reason}</p>
        </div>
      )}
      {application.status === 'rejected' && application.review_note && (
        <div className="lvq-reason lvq-reason-bad">
          <span>Rejection reason</span>
          <p>{application.review_note}</p>
        </div>
      )}

      {decidable && (
        clashes.length === 0 ? null : (
          <div className="lvq-clash">
            <b>{clashes.length} other {clashes.length === 1 ? 'person is' : 'people are'} off on these dates</b>
            <div className="lv-chips">
              {clashes.map((other) => (
                <span className="badge" key={other.id}>
                  {other.user_name ?? 'Someone'} · {rangeLabel(other.start_date, other.end_date)}
                  {other.status === 'pending' && ' (pending)'}
                </span>
              ))}
            </div>
          </div>
        )
      )}

      {selfFiled && application.status === 'pending' && (
        <div className="lvq-clash">This is your own request — someone else has to approve it.</div>
      )}

      {decidable && (
        <div className="lvq-decide">
          {error && <ErrorNote>{error}</ErrorNote>}
          {rejecting ? (
            <label className="lvq-field">
              <span>Reason for rejection <b className="lf-req">*</b></span>
              <textarea
                value={note}
                maxLength={2000}
                rows={2}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Tell the employee why"
                autoFocus
              />
            </label>
          ) : (
            <label className="lvq-field">
              <span>Note</span>
              <input
                placeholder="Optional"
                value={note}
                maxLength={2000}
                onChange={(e) => setNote(e.target.value)}
              />
            </label>
          )}
          <div className="lvq-actions">
            {rejecting ? (
              <>
                <button className="btn btn-sm btn-ghost" disabled={busy !== null} onClick={() => setRejecting(false)}>
                  Cancel
                </button>
                <button
                  className="btn btn-sm lvq-reject"
                  disabled={busy !== null || !note.trim()}
                  onClick={() => decide(false)}
                >
                  {busy === 'reject' ? 'Rejecting…' : 'Confirm rejection'}
                </button>
              </>
            ) : (
              <>
                <button className="btn btn-sm lvq-reject" disabled={busy !== null} onClick={() => setRejecting(true)}>
                  Reject
                </button>
                <button className="btn btn-primary btn-sm" disabled={busy !== null} onClick={() => decide(true)}>
                  {busy === 'approve' ? 'Approving…' : 'Approve'}
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </article>
  )
}

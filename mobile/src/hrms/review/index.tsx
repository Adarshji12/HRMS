import { useEffect, useState } from 'react'
import { api, errText, type User } from '../../api'
import { ActionBar, Badge, Bar, Btn, Confirm, IconBtn, KV, RecordCard, Section, useToast, type Tone } from '../../kit'
import { useNav } from '../../nav'
import { Empty, ErrorBox, Spinner, fmtDate, fmtDateTime, useLoad } from '../../ui'
import './review.css'

/* ------------------------------------------------------------------ types -- */
interface Cycle {
  id: string; name: string; description: string | null
  period_start: string; period_end: string
  self_review_closes: string | null; manager_review_closes: string | null
  status: string; rating_max: number; rating_labels: string[] | null
  requires_self_review: boolean; weights_must_total: boolean
}
interface Goal {
  id: string; title: string; description: string | null; target: string | null
  weight_bps: number; self_rating: number | null; manager_rating: number | null
  self_comment: string | null; manager_comment: string | null; sort_order: number
}
interface CompRating {
  id: string; competency_id: string; competency_name: string
  self_rating: number | null; manager_rating: number | null; comment: string | null
}
interface Review {
  id: string; cycle_id: string; status: string
  self_comment: string | null; self_submitted_at: string | null
  reviewed_at: string | null; review_note: string | null
  overall_rating: number | null; final_comment: string | null
  score_centi: number | null; rating_max: number | null
  finalised_at: string | null; shared_at: string | null
  manager_name: string | null; cycle_name: string | null
  cycle_rating_max: number; rating_labels: string[] | null
  goals: Goal[]; competencies: CompRating[]
  rating_visible: boolean
}

/* ---------------------------------------------------------------- helpers -- */
const STATUS: Record<string, { label: string; tone: Tone }> = {
  draft: { label: 'Not started', tone: 'mute' },
  self_submitted: { label: 'With your manager', tone: 'info' },
  manager_submitted: { label: 'With HR', tone: 'info' },
  returned: { label: 'Sent back to you', tone: 'warn' },
  finalised: { label: 'Complete', tone: 'good' },
}
const CYCLE_TONE: Record<string, Tone> = { open: 'good', closed: 'mute', draft: 'mute' }
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
const weight = (bps: number) => `${(bps / 100).toFixed(bps % 100 === 0 ? 0 : 1)}%`
const rating = (centi: number | null | undefined) => (centi === null || centi === undefined ? '—' : (centi / 100).toFixed(2))
const labelFor = (v: number | null, labels: string[] | null) =>
  v === null || !labels || v < 1 || v > labels.length ? null : labels[v - 1]
const GOAL_COMMENT_MAX = 8000
const OVERALL_MAX = 16000

function StatusBadge({ status }: { status: string }) {
  const s = STATUS[status] ?? { label: status, tone: 'mute' as Tone }
  return <Badge tone={s.tone}>{s.label}</Badge>
}

function RatingPicker({ value, max, labels, disabled, onPick }: { value: number | null; max: number; labels: string[] | null; disabled?: boolean; onPick: (v: number | null) => void }) {
  return (
    <div className="rv-scale">
      {Array.from({ length: max }, (_, i) => i + 1).map((p) => (
        <button key={p} type="button" disabled={disabled} className={`rv-point${value === p ? ' on' : ''}`}
          aria-label={labelFor(p, labels) ?? String(p)} onClick={() => onPick(value === p ? null : p)}>{p}</button>
      ))}
      <span className="rv-scale-label">{value === null ? 'Not rated' : labelFor(value, labels) ?? ''}</span>
    </div>
  )
}

/* ------------------------------------------------------------------ entry -- */
export default function MyReview({ user: _user }: { user: User }) {
  const { push } = useNav()
  const q = useLoad(async () => {
    const all = await api.get<Cycle[]>('/performance/cycles')
    const cycles = all.filter((c) => c.status !== 'draft')
    const mine = await Promise.all(cycles.map((c) =>
      api.get<Review | null>(`/performance/cycles/${c.id}/mine`).catch(() => null)))
    return cycles.map((c, i) => ({ cycle: c, review: mine[i] }))
  }, [])
  const rows = q.data ?? []
  const refresh = <IconBtn icon="refresh" label="Refresh" onClick={() => void q.reload()} />

  if (q.data && !q.error && rows.length === 1) {
    return <ReviewScreen cycle={rows[0].cycle} root onChanged={() => void q.reload()} />
  }

  return (
    <>
      <Bar title="My Review" right={refresh} />
      {q.loading && !q.data ? <Spinner />
        : q.error ? <ErrorBox text={q.error} retry={() => void q.reload()} />
        : !rows.length ? <Empty text="No appraisal cycle" />
        : (
          <div className="list">
            {rows.map(({ cycle, review }) => (
              <RecordCard key={cycle.id} title={cycle.name}
                badge={review ? <StatusBadge status={review.status} /> : <Badge tone={CYCLE_TONE[cycle.status] ?? 'mute'}>{cap(cycle.status)}</Badge>}
                lines={[
                  `${fmtDate(cycle.period_start)} – ${fmtDate(cycle.period_end)}`,
                  cycle.self_review_closes && `Self-review closes ${fmtDate(cycle.self_review_closes)}`,
                  review && `Cycle: ${cap(cycle.status)}`,
                ]}
                onClick={() => push(<ReviewScreen cycle={cycle} onChanged={() => void q.reload()} />)} />
            ))}
          </div>
        )}
    </>
  )
}

/* ---------------------------------------------------------------- review -- */
function ReviewScreen({ cycle, root, onChanged }: { cycle: Cycle; root?: boolean; onChanged: () => void }) {
  const toast = useToast()
  const q = useLoad(() => api.get<Review | null>(`/performance/cycles/${cycle.id}/mine`), [cycle.id])
  const review = q.data
  const [ratings, setRatings] = useState<Record<string, number | null>>({})
  const [comments, setComments] = useState<Record<string, string>>({})
  const [overall, setOverall] = useState('')
  const [cRatings, setCRatings] = useState<Record<string, number | null>>({})
  const [cComments, setCComments] = useState<Record<string, string>>({})
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState<'save' | 'submit' | null>(null)
  const [confirm, setConfirm] = useState(false)

  useEffect(() => {
    if (!review) return
    setRatings(Object.fromEntries(review.goals.map((g) => [g.id, g.self_rating])))
    setComments(Object.fromEntries(review.goals.map((g) => [g.id, g.self_comment ?? ''])))
    setOverall(review.self_comment ?? '')
    setCRatings(Object.fromEntries(review.competencies.map((c) => [c.competency_id, c.self_rating])))
    setCComments(Object.fromEntries(review.competencies.map((c) => [c.competency_id, c.comment ?? ''])))
  }, [review])

  const reload = () => { void q.reload(); onChanged() }
  const bar = <Bar title={root ? 'My Review' : review?.cycle_name ?? cycle.name} right={<IconBtn icon="refresh" label="Refresh" onClick={reload} />} />

  if (q.loading && !q.data) return <>{bar}<Spinner /></>
  if (q.error) return <>{bar}<ErrorBox text={q.error} retry={() => void q.reload()} /></>
  if (!review) return <>{bar}<CycleInfo cycle={cycle} /><Empty text="Your review has not been opened yet" /></>

  const max = review.rating_max ?? review.cycle_rating_max ?? cycle.rating_max
  const labels = review.rating_labels ?? cycle.rating_labels
  const editable = (review.status === 'draft' || review.status === 'returned') && cycle.status === 'open'
  const totalWeight = review.goals.reduce((s, g) => s + g.weight_bps, 0)
  const weightsBad = cycle.weights_must_total && review.goals.length > 0 && totalWeight !== 10000
  const unrated = review.goals.filter((g) => (ratings[g.id] ?? null) === null).length

  function validate() {
    for (const g of review!.goals) {
      if ((comments[g.id] ?? '').length > GOAL_COMMENT_MAX) throw new Error(`Comment on “${g.title}” is longer than ${GOAL_COMMENT_MAX} characters`)
    }
    for (const c of review!.competencies) {
      if ((cComments[c.competency_id] ?? '').length > GOAL_COMMENT_MAX) throw new Error(`Comment on “${c.competency_name}” is longer than ${GOAL_COMMENT_MAX} characters`)
    }
    if (overall.length > OVERALL_MAX) throw new Error(`Overall comment is longer than ${OVERALL_MAX} characters`)
  }
  const save = () => api.post(`/performance/reviews/${review!.id}/self`, {
    goals: review!.goals.map((g) => ({ goal_id: g.id, rating: ratings[g.id] ?? null, comment: comments[g.id] || null })),
    competencies: review!.competencies.map((c) => ({ competency_id: c.competency_id, rating: cRatings[c.competency_id] ?? null, comment: cComments[c.competency_id] ?? '' })),
    comment: overall || null,
  })

  async function onSave() {
    setErr(null); setBusy('save')
    try { validate(); await save(); toast('Draft saved'); reload() }
    catch (e) { setErr(errText(e)) }
    finally { setBusy(null) }
  }
  async function onSubmit() {
    setErr(null); setBusy('submit')
    try {
      validate()
      await save()
      await api.post(`/performance/reviews/${review!.id}/self/submit`, {})
      toast('Submitted to your manager')
      setConfirm(false)
      reload()
    } catch (e) { setErr(errText(e)); setConfirm(false); void q.reload() }
    finally { setBusy(null) }
  }

  return (
    <>
      {bar}
      {err && <div className="rv-err"><ErrorBox text={err} /></div>}

      <Section title="Status" right={<StatusBadge status={review.status} />}>
        {root && <KV label="Cycle" value={review.cycle_name ?? cycle.name} />}
        <KV label="Period" value={`${fmtDate(cycle.period_start)} – ${fmtDate(cycle.period_end)}`} />
        <KV label="Cycle status" value={cap(cycle.status)} />
        {cycle.self_review_closes && <KV label="Self-review closes" value={fmtDate(cycle.self_review_closes)} />}
        <KV label="Manager" value={review.manager_name} />
        {review.self_submitted_at && <KV label="Submitted" value={fmtDateTime(review.self_submitted_at)} />}
        {review.finalised_at && <KV label="Finalised" value={fmtDateTime(review.finalised_at)} />}
        {review.status === 'returned' && review.review_note && <KV label="Sent back" value={review.review_note} />}
        {cycle.description && <p className="rv-note">{cycle.description}</p>}
      </Section>

      {weightsBad && <div className="rv-err"><ErrorBox text={`Goal weights total ${weight(totalWeight)} and must come to 100%`} /></div>}

      <h3 className="rv-h">Goals</h3>
      {!review.goals.length ? <Empty text="No goals set" /> : (
        <div className="rv-goals">
          {review.goals.map((g) => (
            <div className="rv-goal" key={g.id}>
              <div className="rv-goal-head">
                <div>
                  <div className="rv-goal-title">{g.title}</div>
                  {g.description && <p className="rv-goal-desc">{g.description}</p>}
                  {g.target && <p className="rv-goal-desc"><b>Target:</b> {g.target}</p>}
                </div>
                <span className="rv-weight">{weight(g.weight_bps)}</span>
              </div>
              <RatingPicker value={ratings[g.id] ?? null} max={max} labels={labels} disabled={!editable}
                onPick={(v) => setRatings((p) => ({ ...p, [g.id]: v }))} />
              {editable || comments[g.id] ? (
                <label className="rv-field"><span>Comment</span>
                  <textarea className="rv-text" rows={2} disabled={!editable} maxLength={GOAL_COMMENT_MAX}
                    value={comments[g.id] ?? ''} onChange={(e) => setComments((p) => ({ ...p, [g.id]: e.target.value }))} />
                </label>
              ) : null}
              {g.manager_rating !== null && (
                <div className="rv-mgr">
                  <b>Manager: {g.manager_rating}{labelFor(g.manager_rating, labels) ? ` · ${labelFor(g.manager_rating, labels)}` : ''}</b>
                  {g.manager_comment && <div>{g.manager_comment}</div>}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {review.competencies.length > 0 && (editable ? (
        <>
          <h3 className="rv-h">Competencies</h3>
          <div className="rv-goals">
            {review.competencies.map((c) => (
              <div className="rv-goal" key={c.id}>
                <div className="rv-goal-head"><div><div className="rv-goal-title">{c.competency_name}</div></div></div>
                <RatingPicker value={cRatings[c.competency_id] ?? null} max={max} labels={labels}
                  onPick={(v) => setCRatings((p) => ({ ...p, [c.competency_id]: v }))} />
                <label className="rv-field"><span>Comment</span>
                  <textarea className="rv-text" rows={2} maxLength={GOAL_COMMENT_MAX}
                    value={cComments[c.competency_id] ?? ''} onChange={(e) => setCComments((p) => ({ ...p, [c.competency_id]: e.target.value }))} />
                </label>
                {c.manager_rating !== null && (
                  <div className="rv-mgr"><b>Manager: {c.manager_rating}{labelFor(c.manager_rating, labels) ? ` · ${labelFor(c.manager_rating, labels)}` : ''}</b></div>
                )}
              </div>
            ))}
          </div>
        </>
      ) : (
        <Section title="Competencies">
          {review.competencies.map((c) => (
            <KV key={c.id} label={c.competency_name}
              value={[c.self_rating !== null ? `Self ${c.self_rating}` : null, c.manager_rating !== null ? `Manager ${c.manager_rating}` : null].filter(Boolean).join(' · ') || 'Not rated'} />
          ))}
        </Section>
      ))}

      <Section title="Overall comment">
        {editable ? (
          <label className="rv-field">
            <textarea className="rv-text" rows={4} maxLength={OVERALL_MAX} value={overall} onChange={(e) => setOverall(e.target.value)} />
          </label>
        ) : <p className="rv-note">{overall || '—'}</p>}
      </Section>

      {review.status === 'finalised' && (
        <Section title="Outcome">
          {review.rating_visible ? (
            <>
              <div className="rv-final">
                <b>{review.overall_rating ?? '—'}</b>
                <span>of {max}{labelFor(review.overall_rating, labels) ? ` · ${labelFor(review.overall_rating, labels)}` : ''}</span>
              </div>
              <KV label="Weighted score" value={rating(review.score_centi)} />
              {review.shared_at && <KV label="Shared" value={fmtDateTime(review.shared_at)} />}
              {review.final_comment && <p className="rv-note">{review.final_comment}</p>}
            </>
          ) : <KV label="Rating" value="Not released yet" />}
        </Section>
      )}

      {editable && (
        <>
          {unrated > 0 && review.goals.length > 0 && <div className="rv-err"><small className="muted">{unrated} goal{unrated === 1 ? '' : 's'} unrated</small></div>}
          <ActionBar>
            <Btn busy={busy === 'save'} disabled={!!busy} onClick={() => void onSave()}>Save draft</Btn>
            <Btn kind="primary" disabled={!!busy || unrated > 0} onClick={() => { setErr(null); setConfirm(true) }}>Submit</Btn>
          </ActionBar>
        </>
      )}

      {confirm && (
        <Confirm title="Submit review" message="Submit your self-review to your manager? You cannot edit it afterwards."
          confirmLabel="Submit" onConfirm={onSubmit} onClose={() => setConfirm(false)} />
      )}
    </>
  )
}

function CycleInfo({ cycle }: { cycle: Cycle }) {
  return (
    <Section title={cycle.name} right={<Badge tone={CYCLE_TONE[cycle.status] ?? 'mute'}>{cap(cycle.status)}</Badge>}>
      <KV label="Period" value={`${fmtDate(cycle.period_start)} – ${fmtDate(cycle.period_end)}`} />
      {cycle.self_review_closes && <KV label="Self-review closes" value={fmtDate(cycle.self_review_closes)} />}
    </Section>
  )
}

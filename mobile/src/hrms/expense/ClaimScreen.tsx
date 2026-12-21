import { useEffect, useState } from 'react'
import { api, fetchBlobUrl } from '../../api'
import { notifyApprovalsChanged } from '../../approvals/events'
import { ActionBar, Bar, Btn, Confirm, FormScreen, KV, Section, TextArea, TextField, need, useToast } from '../../kit'
import { useNav } from '../../nav'
import { ErrorBox, Sheet, Spinner, fmtDate, fmtDateTime, money, useLoad } from '../../ui'
import { HtmlView } from '../payroll/common'
import { StatusBadge, type ClaimDetail, type Line } from './common'
import { GeneralLineForm, JourneyForm } from './LineForm'
import { saveUrl } from '../../files'

interface Project { id: string; name: string }

function EditClaim({ claim, onDone }: { claim: ClaimDetail; onDone: () => void }) {
  const [title, setTitle] = useState(claim.title); const [note, setNote] = useState(claim.note ?? ''); const [project, setProject] = useState(claim.project_id ?? '')
  const [grade, setGrade] = useState(claim.employee_grade ?? ''); const [loc, setLoc] = useState(claim.work_location ?? ''); const [pl, setPl] = useState(claim.project_label ?? '')
  const projects = useLoad(() => api.get<Project[]>('/projects').catch(() => [] as Project[]), [])
  return (
    <FormScreen title="Edit claim" onDone={onDone} onSubmit={async () => {
      need(title.trim(), 'Give the claim a name')
      await api.patch(`/expenses/${claim.id}`, { title: title.trim(), note: note.trim() || null, project_id: project || null, employee_grade: grade.trim() || null, work_location: loc.trim() || null, project_label: pl.trim() || null })
    }}>
      <TextField label="Claim name" required value={title} onChange={setTitle} />
      <label className="ff"><span className="fl">Project</span><select value={project} onChange={(e) => setProject(e.target.value)}><option value="">No project</option>{(projects.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      <TextArea label="Note" value={note} onChange={setNote} />
      {claim.claim_type === 'conveyance' && (<><TextField label="Grade" value={grade} onChange={setGrade} /><TextField label="Work location" value={loc} onChange={setLoc} /><TextField label="Project (free text)" value={pl} onChange={setPl} /></>)}
    </FormScreen>
  )
}

export function Receipt({ line, onClose }: { line: Line; onClose: () => void }) {
  const [src, setSrc] = useState<string | null>(null); const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    fetchBlobUrl(`/expenses/lines/${line.id}/receipt`).then(async (u) => {
      const t = (await (await fetch(u)).blob()).type
      if (t.startsWith('image/')) setSrc(u)
      else { await saveUrl(u, line.receipt_name || 'receipt'); onClose() }
    }).catch((e) => setErr(e instanceof Error ? e.message : 'Could not open the receipt'))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [line.id])
  return (
    <Sheet title={line.receipt_name || 'Receipt'} onClose={onClose}>
      {err ? <div className="err">{err}</div> : !src ? <Spinner /> : (<><img className="ex-recv" src={src} alt="Receipt" /><button type="button" className="btn" onClick={() => void saveUrl(src, line.receipt_name || 'receipt').catch((e) => setErr(e instanceof Error ? e.message : 'Could not save'))}>Download</button></>)}
    </Sheet>
  )
}

export default function ClaimScreen({ id, onChanged }: { id: string; onChanged: () => void }) {
  const { push, pop } = useNav(); const toast = useToast()
  const q = useLoad(() => api.get<ClaimDetail>(`/expenses/${id}`), [id])
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null)
  const [note, setNote] = useState(''); const [ref, setRef] = useState('')
  const [ask, setAsk] = useState<null | { kind: 'cancel' | 'delete' | 'line'; line?: Line }>(null)
  const [view, setView] = useState<Line | null>(null)
  if (q.loading && !q.data) return <><Bar title="Claim" /><Spinner /></>
  if (q.error || !q.data) return <><Bar title="Claim" /><ErrorBox text={q.error ?? 'Not found'} retry={q.reload} /></>
  const c = q.data; const cur = c.currency; const conv = c.claim_type === 'conveyance'
  const refresh = () => { void q.reload(); onChanged() }
  async function act(fn: () => Promise<unknown>, ok?: string, leave?: boolean) {
    setBusy(true); setErr(null)
    try { await fn(); notifyApprovalsChanged(); if (ok) toast(ok); refresh(); if (leave) pop() } catch (e) { setErr(e instanceof Error ? e.message : 'Failed') } finally { setBusy(false) }
  }
  function upload(line: Line, file: File | undefined) {
    if (!file) return
    const f = new FormData(); f.append('file', file)
    void act(() => api.upload(`/expenses/lines/${line.id}/receipt`, f), 'Receipt uploaded')
  }
  const lines = conv ? [...c.lines].sort((a, b) => (a.spent_on + (a.start_time ?? '')).localeCompare(b.spent_on + (b.start_time ?? ''))) : c.lines
  const sum = (pick: (l: Line) => number | null | undefined) => c.lines.reduce((n, l) => n + (pick(l) ?? 0), 0)
  return (
    <>
      <Bar title={c.title} sub={c.user_name ?? undefined} right={<StatusBadge status={c.status} />} />
      <div style={{ paddingBottom: 24 }}>
        {err && <div className="err" style={{ margin: '0 16px 10px' }}>{err}</div>}
        {c.review_note && <p className={`ex-pad ${c.status === 'rejected' ? 'ex-warn' : 'muted'}`}>{c.reviewer_name ? `${c.reviewer_name}: ` : ''}{c.review_note}</p>}
        {c.status === 'reimbursed' && <p className="ex-pad ex-ok">Paid{c.reimbursed_at ? ` on ${fmtDate(c.reimbursed_at)}` : ''}{c.payment_reference ? ` · ${c.payment_reference}` : ''}</p>}
        <Section title="Claim">
          <KV label="Type" value={conv ? 'Local conveyance' : 'General expense'} />
          <KV label="Total" value={<b>{money(c.total_amount, cur)}</b>} />
          {c.approved_amount !== null && <KV label="Approved amount" value={money(c.approved_amount, cur)} />}
          <KV label="Employee" value={c.user_name ? `${c.user_name}${c.user_code ? ` (${c.user_code})` : ''}` : null} />
          <KV label="Grade" value={c.employee_grade || c.user_designation} />
          <KV label="Department" value={c.user_department} />
          <KV label="Location" value={c.work_location || c.user_location} />
          <KV label="Project" value={c.project_name || c.project_label} />
          <KV label="Note" value={c.note} />
          <KV label="Filed by" value={c.created_by_name} />
          <KV label="Created" value={fmtDateTime(c.created_at)} />
          <KV label="Submitted" value={c.submitted_at ? fmtDateTime(c.submitted_at) : null} />
        </Section>
        <Section title="History">
          <KV label="Reviewed by" value={c.reviewer_name} />
          <KV label="Reviewed at" value={c.reviewed_at ? fmtDateTime(c.reviewed_at) : null} />
          <KV label="Review note" value={c.review_note} />
          <KV label="Paid by" value={c.reimbursed_by_name} />
          <KV label="Paid at" value={c.reimbursed_at ? fmtDateTime(c.reimbursed_at) : null} />
          <KV label="Payment reference" value={c.payment_reference} />
        </Section>
        <Section title={conv ? `Journeys (${lines.length})` : `Lines (${lines.length})`}>
          {!lines.length && <small className="muted">{conv ? 'No journeys yet.' : 'Nothing on this claim yet.'}</small>}
          {lines.map((l) => (
            <div className="ex-line" key={l.id}>
              {conv ? (
                <>
                  <div className="top"><b>{fmtDate(l.spent_on)}{l.start_time || l.end_time ? ` · ${[l.start_time, l.end_time].filter(Boolean).join(' - ')}` : ''}</b><b>{money(l.amount, cur)}</b></div>
                  <span>{l.from_location} → {l.to_location}</span>
                  <small>{[l.conveyance_mode, l.customer_name && `Customer ${l.customer_name}`, l.so_number && `SO ${l.so_number}`, l.distance_km != null && `${l.distance_km} km`, l.rate_per_km ? `@ ${money(l.rate_per_km, cur)}/km` : null].filter(Boolean).join(' · ')}</small>
                  <small>Fare {money(l.conveyance_amount ?? 0, cur)}{l.food_amount ? ` · Food ${money(l.food_amount, cur)}` : ''}{l.parking_amount ? ` · Parking ${money(l.parking_amount, cur)}` : ''}</small>
                  {l.remarks && <small>{l.remarks}</small>}
                </>
              ) : (
                <>
                  <div className="top"><b>{l.description}</b><b>{money(l.amount, cur)}</b></div>
                  <small>{fmtDate(l.spent_on)} · {l.category_name}{l.merchant ? ` · ${l.merchant}` : ''}</small>
                  <small>{l.has_receipt ? `Receipt: ${l.receipt_name || 'attached'}` : l.receipt_required ? <span className="ex-warn">Receipt required</span> : 'No receipt'}</small>
                </>
              )}
              <div className="acts">
                {l.has_receipt && <Btn onClick={() => setView(l)}>View receipt</Btn>}
                {c.can_edit && (
                  <>
                    <label className={`btn ex-file ${busy ? 'is-disabled' : ''}`}>{l.has_receipt ? 'Replace receipt' : 'Attach receipt'}<input type="file" accept="image/*,application/pdf" disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; upload(l, f) }} /></label>
                    {!conv && <Btn onClick={() => push(<GeneralLineForm claimId={c.id} line={l} onDone={refresh} />)}>Edit</Btn>}
                    <Btn kind="danger" onClick={() => setAsk({ kind: 'line', line: l })}>Remove</Btn>
                  </>
                )}
              </div>
            </div>
          ))}
          {conv && c.lines.length > 0 && (
            <>
              <KV label="Fare total" value={money(sum((l) => l.conveyance_amount), cur)} />
              <KV label="Food total" value={money(sum((l) => l.food_amount), cur)} />
              <KV label="Parking total" value={money(sum((l) => l.parking_amount), cur)} />
            </>
          )}
          <div className="pr-line strong" style={{ display: 'flex', justifyContent: 'space-between', paddingTop: 8 }}><span>Total</span><b>{money(c.total_amount, cur)}</b></div>
          {c.can_edit && <Btn kind="primary" onClick={() => push(conv ? <JourneyForm claimId={c.id} onDone={refresh} /> : <GeneralLineForm claimId={c.id} onDone={refresh} />)}>{conv ? '+ Add journey' : '+ Add line'}</Btn>}
        </Section>

        {c.can_review && c.status === 'submitted' && (
          <Section title="Decision">
            <TextField label="Note — required to reject, optional to approve" value={note} onChange={setNote} />
            <div className="two">
              <Btn kind="primary" busy={busy} onClick={() => void act(() => api.post(`/expenses/${c.id}/review`, { status: 'approved', review_note: note.trim() || null }), 'Approved')}>Approve</Btn>
              <Btn kind="danger" busy={busy} disabled={!note.trim()} onClick={() => void act(() => api.post(`/expenses/${c.id}/review`, { status: 'rejected', review_note: note.trim() }), 'Rejected')}>Reject</Btn>
            </div>
          </Section>
        )}
        {c.can_reimburse && c.status === 'approved' && (
          <Section title="Record payment">
            <TextField label="Reference — UTR, payroll cycle, cheque number" value={ref} onChange={setRef} />
            <Btn kind="primary" busy={busy} onClick={() => void act(() => api.post(`/expenses/${c.id}/reimburse`, { payment_reference: ref.trim() || null }), 'Marked as paid')}>Mark as paid</Btn>
          </Section>
        )}

        <ActionBar>
          {c.can_submit && <Btn kind="primary" busy={busy} onClick={() => void act(() => api.post(`/expenses/${c.id}/submit`), 'Submitted for approval')}>Submit for approval</Btn>}
          {c.can_edit && <Btn onClick={() => push(<EditClaim claim={c} onDone={refresh} />)}>Edit claim</Btn>}
          <Btn onClick={() => push(<HtmlView title="Claim form" path={`/expenses/${c.id}/print`} fileName={`claim-${c.id}.html`} />)}>Print claim form</Btn>
          {c.can_cancel && <Btn onClick={() => setAsk({ kind: 'cancel' })}>{c.status === 'draft' ? 'Cancel claim' : 'Withdraw'}</Btn>}
          {c.can_edit && <Btn kind="danger" onClick={() => setAsk({ kind: 'delete' })}>Delete draft</Btn>}
        </ActionBar>
      </div>
      {view && <Receipt line={view} onClose={() => setView(null)} />}
      {ask?.kind === 'cancel' && <Confirm title={c.status === 'draft' ? 'Cancel claim' : 'Withdraw claim'} message="This claim will be withdrawn." confirmLabel="Confirm" onClose={() => setAsk(null)} onConfirm={async () => { setAsk(null); await act(() => api.post(`/expenses/${c.id}/cancel`), 'Cancelled') }} />}
      {ask?.kind === 'delete' && <Confirm danger title="Delete draft" message="Delete this draft claim and its lines?" confirmLabel="Delete" onClose={() => setAsk(null)} onConfirm={async () => { setAsk(null); await act(() => api.del(`/expenses/${c.id}`), 'Deleted', true) }} />}
      {ask?.kind === 'line' && ask.line && <Confirm danger title="Remove line" message={`Remove ${ask.line.description || 'this journey'} (${money(ask.line.amount, cur)})?`} confirmLabel="Remove" onClose={() => setAsk(null)} onConfirm={async () => { const l = ask.line!; setAsk(null); await act(() => api.del(`/expenses/lines/${l.id}`), 'Removed') }} />}
    </>
  )
}

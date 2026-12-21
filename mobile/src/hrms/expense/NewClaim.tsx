import { useRef, useState } from 'react'
import { api } from '../../api'
import { notifyApprovalsChanged } from '../../approvals/events'
import { Btn, FormGroup, FormScreen, SelectField, TextArea, TextField, need } from '../../kit'
import { money, useLoad } from '../../ui'
import { isoToday, type ClaimDetail } from './common'
import { JourneyFields, blankRow, journeyPayload, rowAmounts, rowBad, rowFilled, type JRow } from './Journey'

interface Project { id: string; name: string }

/** New claim: local conveyance (journey cards, filed and submitted in one go) or a general claim (lines added afterwards). */
export default function NewClaim({ onDone }: { onDone: () => void }) {
  const today = isoToday()
  const month = new Date().toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })
  const [type, setType] = useState<'conveyance' | 'general'>('conveyance')
  const [title, setTitle] = useState(''); const [note, setNote] = useState(''); const [project, setProject] = useState('')
  const [grade, setGrade] = useState(''); const [loc, setLoc] = useState(''); const [plabel, setPlabel] = useState('')
  const [rows, setRows] = useState<JRow[]>([blankRow(today)])
  const projects = useLoad(() => api.get<Project[]>('/projects').catch(() => [] as Project[]), [])
  const filled = rows.filter(rowFilled)
  const total = filled.reduce((n, r) => n + rowAmounts(r).grand, 0)
  // What a failed attempt already created, so Save again only does the remaining steps.
  const made = useRef<{ id: string; lines: number } | null>(null)
  const setRow = (i: number, p: Partial<JRow>) => setRows((rs) => rs.map((r, k) => (k === i ? { ...r, ...p } : r)))
  return (
    <FormScreen title="New claim" submitLabel={type === 'conveyance' ? 'Create & submit' : 'Create draft'} onDone={onDone} onSubmit={async () => {
      const finalTitle = title.trim() || (type === 'conveyance' ? `Local conveyance - ${month}` : '')
      need(finalTitle, 'Give the claim a name')
      if (type === 'conveyance') { need(filled.length > 0, 'Add at least one journey'); need(!filled.some(rowBad), 'Every journey needs a from, a to and an amount.') }
      if (!made.current) {
        const claim = await api.post<ClaimDetail>('/expenses', {
          title: finalTitle, note: note.trim() || null, project_id: project || null, claim_type: type,
          employee_grade: grade.trim() || null, work_location: loc.trim() || null, project_label: plabel.trim() || null,
        })
        made.current = { id: claim.id, lines: 0 }
      }
      const m = made.current
      if (type !== 'conveyance') return
      const fail = (msg: string) => { onDone(); return new Error(msg) }
      for (let i = m.lines; i < filled.length; i++) {
        try { await api.post(`/expenses/${m.id}/lines`, journeyPayload(filled[i])); m.lines = i + 1 }
        catch (e) { throw fail(`The claim was created as a draft, but journey ${i + 1} could not be added: ${e instanceof Error ? e.message : 'failed'}`) }
      }
      try { await api.post(`/expenses/${m.id}/submit`); notifyApprovalsChanged() }
      catch (e) { throw fail(`The claim was created but could not be submitted for approval: ${e instanceof Error ? e.message : 'failed'}`) }
    }}>
      <FormGroup title="Claim">
        <SelectField label="Claim type" required value={type} onChange={(v) => setType(v as 'conveyance' | 'general')} placeholder="Type" options={[{ value: 'conveyance', label: 'Local conveyance (journeys)' }, { value: 'general', label: 'General expense (categories & receipts)' }]} />
        <TextField label="Claim name" required={type === 'general'} value={title} onChange={setTitle} placeholder={type === 'conveyance' ? `Local conveyance - ${month}` : 'e.g. Client visit, Mumbai'} />
        <SelectField label="Project" value={project} onChange={setProject} placeholder="No project" options={(projects.data ?? []).map((p) => ({ value: p.id, label: p.name }))} />
        <TextArea label="Note" value={note} onChange={setNote} />
        {type === 'conveyance' && (
          <>
            <TextField label="Grade" value={grade} onChange={setGrade} />
            <TextField label="Work location" value={loc} onChange={setLoc} />
            <TextField label="Project (free text)" value={plabel} onChange={setPlabel} />
          </>
        )}
      </FormGroup>
      {type === 'conveyance' ? (
        <>
          {rows.map((r, i) => (
            <div className="ex-jcard" key={i}>
              <header><span>Journey {i + 1}</span><span>{rowAmounts(r).grand ? money(rowAmounts(r).grand) : ''}{rows.length > 1 && <button type="button" className="link" style={{ marginLeft: 10 }} onClick={() => setRows((rs) => rs.filter((_, k) => k !== i))}>Remove</button>}</span></header>
              <JourneyFields r={r} today={today} onChange={(p) => setRow(i, p)} />
            </div>
          ))}
          <Btn onClick={() => setRows((rs) => [...rs, blankRow(rs[rs.length - 1]?.spent_on ?? today, rs[rs.length - 1]?.mode)])}>+ Add journey</Btn>
          <p><b>Total claim {money(total)}</b></p>
        </>
      ) : null}
    </FormScreen>
  )
}

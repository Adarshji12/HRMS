import { useState } from 'react'
import { api } from '../../api'
import { Bar, Btn, FormGroup, useToast } from '../../kit'
import { useNav } from '../../nav'
import { OwnerField } from './common'

/** Split one CSV line, honouring quotes. */
function splitCsvLine(line: string): string[] {
  const out: string[] = []
  let cur = '', q = false
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (q) { if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++ } else q = false } else cur += c }
    else if (c === '"') q = true
    else if (c === ',') { out.push(cur); cur = '' }
    else cur += c
  }
  out.push(cur)
  return out
}

/** "2026-11-03", "03-11-2026" or "03/11/2026" plus an optional "15:00" -> ISO instant. */
function parseDue(day: string, at: string): string | null {
  const iso = day.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/)
  const dmy = day.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/)
  const [y, m, d] = iso ? [iso[1], iso[2], iso[3]] : dmy ? [dmy[3], dmy[2], dmy[1]] : []
  if (!y) return null
  const time = (at || '10:00').match(/^(\d{1,2}):(\d{2})/)
  if (!time) return null
  const when = new Date(Number(y), Number(m) - 1, Number(d), Number(time[1]), Number(time[2]))
  return Number.isNaN(when.getTime()) || when.getDate() !== Number(d) ? null : when.toISOString()
}

/** CSV import, parsed on the phone and posted as rows; the server matches each contact by Lead ID, customer code or mobile. */
export default function ImportFollowUps({ onDone }: { onDone: () => void }) {
  const { pop } = useNav()
  const toast = useToast()
  const [rows, setRows] = useState<Array<Record<string, string>>>([])
  const [fileName, setFileName] = useState('')
  const [ownerId, setOwnerId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<{ created: number; errors: string[] } | null>(null)

  async function readFile(file: File) {
    setError(null); setResult(null)
    const lines = (await file.text()).split(/\r?\n/).filter((l) => l.trim())
    if (lines.length < 2) { setError('That file has a header but no rows.'); return }
    const header = splitCsvLine(lines[0]).map((c) => c.trim().toLowerCase())
    setRows(lines.slice(1).map((line) => {
      const cells = splitCsvLine(line)
      const row: Record<string, string> = {}
      header.forEach((col, i) => { row[col] = (cells[i] ?? '').trim().replace(/^="?(.*?)"?$/, '$1') })
      return row
    }))
    setFileName(file.name)
  }

  const parsed = rows.map((row) => {
    const contact = row.contact || row['lead id'] || row['customer code'] || row.mobile || ''
    const due = parseDue(row['due date'] || row.date || row.due || '', row.time || '')
    const kind = row['follow-up type'] || row['follow up type'] || row.type || ''
    const purpose = [kind, row.purpose || ''].filter(Boolean).join(': ').slice(0, 300)
    return { contact, due, purpose, notes: row.notes || '', owner: row.owner || row['assigned to'] || '' }
  })
  const usable = parsed.filter((r) => r.contact && r.due)

  async function run() {
    setBusy(true); setError(null)
    try {
      const out = await api.post<{ created: number; errors: string[] }>('/crm/follow-ups/import', {
        rows: usable.map((r) => ({ contact: r.contact, due_at: r.due, purpose: r.purpose || null, notes: r.notes || null, owner: r.owner || null })),
        owner_id: ownerId || null,
      })
      onDone()
      if (out.errors.length === 0) { toast(`${out.created} follow-ups imported`); pop(); return }
      setResult(out)
    } catch (e) { setError(e instanceof Error ? e.message : 'The import failed') }
    setBusy(false)
  }

  function sample() {
    const csv = 'Contact,Contact name,Due date,Time,Follow-up type,Purpose,Owner,Notes\n"=""L-0001""",Asha Traders,"=""2026-11-03""",10:30,Call,Send the quotation,,Asked for annual pricing\n'
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }))
    const a = document.createElement('a'); a.href = url; a.download = 'follow-ups-sample.csv'; a.click()
  }

  return (
    <>
      <Bar title="Import follow-ups" />
      <div className="form">
        <p className="muted">A CSV with a header row: Contact (Lead ID, customer code or mobile), Due date, and optionally Time, Follow-up type, Purpose, Owner, Notes.</p>
        {error && <div className="err">{error}</div>}
        <FormGroup>
          <label className="ff"><span className="fl">File</span>
            <input type="file" accept=".csv,text/csv" onChange={(e) => { const f = e.target.files?.[0]; if (f) void readFile(f) }} /></label>
          <button type="button" className="link" onClick={sample}>Download a sample file</button>
          <OwnerField ownOnly label="Owner" placeholder="Record's owner" value={ownerId} onChange={setOwnerId} />
        </FormGroup>
        {result && (
          <div className="err" style={{ display: 'block' }}>
            {result.created} added. {result.errors.length} row{result.errors.length === 1 ? ' was' : 's were'} refused:
            <ul>{result.errors.slice(0, 8).map((l) => <li key={l}>{l}</li>)}</ul>
          </div>
        )}
        {fileName && !result && (
          <FormGroup title={`${fileName} — ${usable.length} usable`}>
            {parsed.length !== usable.length && <small className="muted">{parsed.length - usable.length} skipped for a missing contact or an unreadable date</small>}
            {usable.slice(0, 25).map((r, i) => (
              <div key={`${r.contact}-${i}`} className="kv"><span>{r.contact}</span><b>{new Date(r.due!).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}{r.purpose ? ` · ${r.purpose}` : ''}</b></div>
            ))}
          </FormGroup>
        )}
        <div className="formbar">
          <Btn onClick={pop}>{result ? 'Close' : 'Cancel'}</Btn>
          {!result && <Btn kind="primary" busy={busy} disabled={usable.length === 0} onClick={() => void run()}>{`Import ${usable.length}`}</Btn>}
        </div>
      </div>
    </>
  )
}

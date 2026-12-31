import { useEffect, useState } from 'react'
import { api, download } from '../lib/api'
import { Dialog } from '../pages/crm/parts'
import { ErrorNote } from './ui'
import { missingRequired, remember, startingMatch, type FileColumn, type Mapping, type MatchField } from './import/columnMatch'
import { ImportStepper, MatchColumns, MatchNote, ReviewTable, UploadStep, type ReviewColumn, type ReviewRow } from './import/parts'
import '../styles/crm.css'

/* Import employees from any Excel or CSV file, in the three steps every import has (./import):
 *  1. Upload — the sample file is one click away, but any layout will do.
 *  2. Match columns — every field of Add employee, by section, with a drop-down of the file's own
 *     columns. Here the server reads the file and suggests the match ("Town" is City, "Mail ID" is
 *     Work email); what the person picks is remembered for the next file with the same headers.
 *  3. Review & import — the server checks every row, writing nothing, then creates only the ready
 *     ones. The check is not optional: forty people with three bad rows should say so before
 *     anybody is created.
 */

interface ImportRow {
  row: number
  name: string
  email: string
  state: ReviewRow['state']
  messages: string[]
  employee_code?: string
  phone?: string
  department?: string
  designation?: string
  joined_on?: string
  /** The reporting manager the row names, and how they were found. */
  manager?: string
  manager_via?: string
}

interface ImportResult {
  rows: ImportRow[]
  ready: number
  /** Employees already in the company whose reporting manager the file sets. */
  update: number
  errors: number
  skipped: number
  created: number
  updated: number
}

/** HR Settings: how the Reporting manager column is read. */
type ManagerMatch = 'auto' | 'code' | 'email' | 'name'
const MANAGER_MATCH: Array<{ value: ManagerMatch; label: string }> = [
  { value: 'auto', label: 'Auto: Employee ID, email or name' },
  { value: 'code', label: 'Employee ID only' },
  { value: 'email', label: 'Work email only' },
  { value: 'name', label: 'Full name only' },
]

interface FileInfo {
  header_row: number
  rows: number
  columns: FileColumn[]
  fields: MatchField[]
  suggested: Record<string, number>
}

const MEMORY = 'employees'
const FULL_NAME = 'full_name'
/** A Full name column stands in for First name. */
const COVERED = { first_name: FULL_NAME }

function firstMatch(info: FileInfo): Mapping {
  const out = startingMatch(MEMORY, info.fields, info.columns, info.suggested)
  if (out.first_name !== undefined) delete out[FULL_NAME]
  return out
}

/** 2026-12-01 as 01 Dec 2026; anything else as the file has it. */
function fmtDate(v: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v)
  if (!m) return v
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
    .toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
}

const REVIEW_COLUMNS: ReviewColumn[] = [
  {
    key: 'name', label: 'Employee', width: 200,
    render: (r) => (
      <div className="eim-who">
        <b title={r.values.name}>{r.values.name || '—'}</b>
        <span title={r.values.email}>{r.values.email || '—'}{r.values.employee_code ? ` · ${r.values.employee_code}` : ''}</span>
      </div>
    ),
  },
  { key: 'phone', label: 'Mobile', width: 108 },
  { key: 'department', label: 'Department', width: 118 },
  { key: 'designation', label: 'Designation', width: 118 },
  { key: 'joined_on', label: 'Joining', width: 100, render: (r) => (r.values.joined_on ? fmtDate(r.values.joined_on) : <span className="crm-muted">—</span>) },
  {
    key: 'manager', label: 'Reporting manager', width: 150,
    render: (r) => (r.values.manager ? (
      <div className="eim-who">
        <b title={r.values.manager}>{r.values.manager}</b>
        <span>by {r.values.manager_via}</span>
      </div>
    ) : <span className="crm-muted">—</span>),
  },
]

const asReview = (r: ImportRow): ReviewRow => ({
  row: r.row, state: r.state, messages: r.messages,
  values: {
    name: r.name, email: r.email, employee_code: r.employee_code ?? '', phone: r.phone ?? '',
    department: r.department ?? '', designation: r.designation ?? '', joined_on: r.joined_on ?? '',
    manager: r.manager ?? '', manager_via: r.manager_via ?? '',
  },
})

export default function EmployeeImport({ onClose, onImported }: { onClose: () => void; onImported: () => void }) {
  const [file, setFile] = useState<File | null>(null)
  const [info, setInfo] = useState<FileInfo | null>(null)
  const [mapping, setMapping] = useState<Mapping>({})
  const [checked, setChecked] = useState<ImportResult | null>(null)
  const [done, setDone] = useState<ImportResult | null>(null)
  const [busy, setBusy] = useState<'sample' | 'read' | 'check' | 'import' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [match, setMatch] = useState<ManagerMatch>('auto')
  const [matchSaving, setMatchSaving] = useState(false)

  useEffect(() => {
    api.get<{ manager_match: ManagerMatch }>('/admin/employees/import/settings')
      .then((r) => setMatch(r.manager_match))
      .catch(() => undefined)
  }, [])

  async function saveMatch(next: ManagerMatch) {
    const was = match
    setMatch(next)
    setMatchSaving(true)
    setError(null)
    try {
      const r = await api.put<{ manager_match: ManagerMatch }>('/admin/employees/import/settings', { manager_match: next })
      setMatch(r.manager_match)
    } catch (err) {
      setMatch(was)
      setError(err instanceof Error ? err.message : 'The setting could not be saved.')
    } finally {
      setMatchSaving(false)
    }
  }

  const step = checked || done ? 2 : info ? 1 : 0

  async function read(next: File) {
    setFile(next)
    setInfo(null)
    setChecked(null)
    setDone(null)
    setError(null)
    setBusy('read')
    try {
      const form = new FormData()
      form.append('file', next)
      const result = await api.upload<FileInfo>('/admin/employees/import/columns', form)
      setInfo(result)
      setMapping(firstMatch(result))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That file could not be read.')
    } finally {
      setBusy(null)
    }
  }

  async function send(commit: boolean) {
    if (!file || !info) return
    setBusy(commit ? 'import' : 'check')
    setError(null)
    try {
      const form = new FormData()
      form.append('file', file)
      form.append('mapping', JSON.stringify(mapping))
      form.append('header_row', String(info.header_row))
      const result = await api.upload<ImportResult>(`/admin/employees/import?commit=${commit}`, form)
      if (commit) {
        setDone(result)
        if (result.created > 0 || result.updated > 0) onImported()
      } else {
        remember(MEMORY, info.columns, mapping)
        setChecked(result)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That file could not be read.')
    } finally {
      setBusy(null)
    }
  }

  async function sample() {
    setBusy('sample')
    setError(null)
    try {
      await download('/admin/employees/template.xlsx', 'employees-import-sample.xlsx')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The sample file could not be downloaded.')
    } finally {
      setBusy(null)
    }
  }

  function restart() {
    setFile(null)
    setInfo(null)
    setChecked(null)
    setDone(null)
    setError(null)
  }

  const missing = info ? missingRequired(info.fields, mapping, COVERED) : []
  const result = done ?? checked
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
  const importLabel = !checked ? '' : checked.ready > 0 && checked.update > 0
    ? `Import ${plural(checked.ready, 'employee', 'employees')}, update ${plural(checked.update, 'manager', 'managers')}`
    : checked.update > 0
      ? `Update ${plural(checked.update, 'manager', 'managers')}`
      : `Import ${plural(checked.ready, 'employee', 'employees')}`

  const importing = busy === 'import'
  const importCount = checked ? checked.ready + checked.update : 0

  const footer = importing ? (
    <button className="btn btn-primary" disabled>Importing…</button>
  ) : done ? (
    <button className="btn btn-primary" onClick={onClose}>Done</button>
  ) : checked ? (
    <>
      <button className="btn" onClick={() => setChecked(null)}>Back to columns</button>
      <button className="btn btn-primary" disabled={busy !== null || checked.ready + checked.update === 0} onClick={() => void send(true)}>
        {importLabel}
      </button>
    </>
  ) : info ? (
    <>
      <MatchNote missing={missing} />
      <button className="btn" onClick={restart}>Choose another file</button>
      <button className="btn btn-primary" disabled={busy !== null || missing.length > 0} onClick={() => void send(false)}>
        {busy === 'check' ? 'Checking…' : `Check ${info.rows} row${info.rows === 1 ? '' : 's'}`}
      </button>
    </>
  ) : (
    <button className="btn" onClick={onClose}>Cancel</button>
  )

  return (
    <div className="crm">
      <Dialog title="Import employees" onClose={importing ? () => undefined : onClose} footer={footer} wide className="eim-dialog">
        <div className="ei">
          <ImportStepper step={step} />
          {error && <ErrorNote>{error}</ErrorNote>}

          {step === 0 && (
            <UploadStep onFile={(f) => void read(f)} onTemplate={() => void sample()} reading={busy === 'read'}
                        fileName={file?.name} templateBusy={busy === 'sample'}
                        templateText="The sample file has every column, with drop-downs of your departments, designations and roles."
                        hint={<>Needed: <b>Work email</b> and <b>First name</b> (or one <b>Full name</b> column). Leave Employee ID
                          out to issue IDs from HR Settings. <b>Reporting manager</b> can be their Employee ID, email or name;
                          for people already added, only the manager is updated. Up to 1,000 employees per file.</>} />
          )}

          {step === 1 && info && file && (
            <div className="eim-mm">
              <label htmlFor="eim-mm">Reporting manager matched by</label>
              <select id="eim-mm" value={match} disabled={matchSaving} onChange={(e) => void saveMatch(e.target.value as ManagerMatch)}>
                {MANAGER_MATCH.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </div>
          )}

          {step === 1 && info && file && (
            <MatchColumns fileName={file.name} rows={info.rows} columns={info.columns} fields={info.fields}
                          mapping={mapping} onChange={setMapping} onReset={() => setMapping(firstMatch(info))}
                          covered={COVERED} coveredText={{ first_name: 'From Full name' }} />
          )}

          {importing && (
            <div className="eim-loading" role="status" aria-live="polite">
              <span className="eim-spinner" aria-hidden="true" />
              <p className="eim-loading-title">Importing {plural(importCount, 'employee', 'employees')}…</p>
              <p className="eim-loading-sub">Please wait, this takes a moment. Don't close this window.</p>
              <div className="eim-bar" aria-hidden="true"><span /></div>
            </div>
          )}

          {!importing && step === 2 && result && (
            <ReviewTable rows={result.rows.map(asReview)} columns={REVIEW_COLUMNS} done={!!done}
                         note={done
                           ? done.errors ? 'Fix the rows below in the file and import it again. People already added will only get their reporting manager.' : 'Everyone in the file is now on the Employees list.'
                           : undefined} />
          )}
        </div>
      </Dialog>
    </div>
  )
}

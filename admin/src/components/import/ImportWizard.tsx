/* An import in three steps, the way Import employees works:
 *  1. Upload — any Excel or CSV, the template one click away.
 *  2. Match columns — each field gets a column of the file (suggested from the headers, remembered next time).
 *  3. Review & import — every row checked first (`check`, nothing saved), then the ready ones imported (`run`).
 * The page that opens it only says what the fields are, how a row is checked and how the ready rows are saved. */

import { useState, type ReactNode } from 'react'
import { Dialog } from '../../pages/crm/parts'
import { ErrorNote } from '../ui'
import {
  missingRequired, readColumns, readSheet, recordsOf, remember, startingMatch,
  type ImportRecord, type Mapping, type MatchField, type ReadFile,
} from './columnMatch'
import {
  ImportStepper, MatchColumns, MatchNote, ReviewTable, UploadStep, reviewColumnsOf, reviewCounts,
  type ReviewColumn, type ReviewRow,
} from './parts'
import '../../styles/crm.css'

export interface ImportWizardProps {
  /** Remembers the column match per import, e.g. "items". */
  id: string
  title: string
  /** What is imported, plural and singular: "items" / "item". */
  noun: [string, string]
  fields: MatchField[]
  onTemplate: () => void | Promise<void>
  templateText?: string
  hint?: ReactNode
  /** Anything else asked on the upload step. */
  extra?: ReactNode
  /** Every row as ready, needing fixing (with why) or skipped. Nothing is saved. */
  check: (records: ImportRecord[]) => ReviewRow[] | Promise<ReviewRow[]>
  /** Saves the ready rows; returns every row with its outcome. */
  run: (rows: ReviewRow[]) => Promise<ReviewRow[]>
  /** The review table's columns; the first few matched fields when not given. */
  reviewColumns?: (mapping: Mapping) => ReviewColumn[]
  covered?: Record<string, string>
  coveredText?: Record<string, string>
  onClose: () => void
  /** Called once something was imported. */
  onImported?: () => void
}

export default function ImportWizard(p: ImportWizardProps) {
  const [fileName, setFileName] = useState('')
  const [file, setFile] = useState<ReadFile | null>(null)
  const [mapping, setMapping] = useState<Mapping>({})
  const [rows, setRows] = useState<ReviewRow[] | null>(null)
  const [done, setDone] = useState(false)
  const [busy, setBusy] = useState<'read' | 'template' | 'check' | 'import' | null>(null)
  const [error, setError] = useState<string | null>(null)

  const step = rows ? 2 : file ? 1 : 0

  async function read(next: File) {
    setFileName(next.name)
    setFile(null)
    setRows(null)
    setDone(false)
    setError(null)
    setBusy('read')
    try {
      const read = readColumns(await readSheet(next), p.fields)
      setFile(read)
      setMapping(startingMatch(p.id, p.fields, read.columns))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That file could not be read.')
    } finally {
      setBusy(null)
    }
  }

  async function template() {
    setBusy('template')
    setError(null)
    try {
      await p.onTemplate()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The template could not be downloaded.')
    } finally {
      setBusy(null)
    }
  }

  async function check() {
    if (!file) return
    setBusy('check')
    setError(null)
    try {
      remember(p.id, file.columns, mapping)
      setRows(await p.check(recordsOf(file, mapping)))
      setDone(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The file could not be checked.')
    } finally {
      setBusy(null)
    }
  }

  async function run() {
    if (!rows) return
    setBusy('import')
    setError(null)
    try {
      const out = await p.run(rows)
      setRows(out)
      setDone(true)
      if (reviewCounts(out).created > 0) p.onImported?.()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The import failed.')
    } finally {
      setBusy(null)
    }
  }

  function restart() {
    setFile(null)
    setFileName('')
    setRows(null)
    setDone(false)
    setError(null)
  }

  const missing = file ? missingRequired(p.fields, mapping, p.covered) : []
  const ready = rows ? reviewCounts(rows).ready : 0
  const [many, one] = p.noun

  const footer = done ? (
    <button className="btn btn-primary" onClick={p.onClose}>Done</button>
  ) : rows ? (
    <>
      <button className="btn" onClick={() => setRows(null)}>Back to columns</button>
      <button className="btn btn-primary" disabled={busy !== null || ready === 0} onClick={() => void run()}>
        {busy === 'import' ? 'Importing…' : `Import ${ready} ${ready === 1 ? one : many}`}
      </button>
    </>
  ) : file ? (
    <>
      <MatchNote missing={missing} />
      <button className="btn" onClick={restart}>Choose another file</button>
      <button className="btn btn-primary" disabled={busy !== null || missing.length > 0} onClick={() => void check()}>
        {busy === 'check' ? 'Checking…' : `Check ${file.rows} row${file.rows === 1 ? '' : 's'}`}
      </button>
    </>
  ) : (
    <button className="btn" onClick={p.onClose}>Cancel</button>
  )

  return (
    <div className="crm">
      <Dialog title={p.title} onClose={p.onClose} footer={footer} wide className="eim-dialog">
        <div className="ei">
          <ImportStepper step={step} />
          {error && <ErrorNote>{error}</ErrorNote>}

          {step === 0 && (
            <UploadStep onFile={(f) => void read(f)} onTemplate={() => void template()} reading={busy === 'read'}
                        fileName={fileName} templateBusy={busy === 'template'} templateText={p.templateText}
                        hint={p.hint} extra={p.extra} />
          )}

          {step === 1 && file && (
            <MatchColumns fileName={fileName} rows={file.rows} columns={file.columns} fields={p.fields}
                          mapping={mapping} onChange={setMapping} covered={p.covered} coveredText={p.coveredText}
                          onReset={() => setMapping(startingMatch(p.id, p.fields, file.columns))} />
          )}

          {step === 2 && rows && (
            <ReviewTable rows={rows} done={done}
                         columns={p.reviewColumns ? p.reviewColumns(mapping) : reviewColumnsOf(p.fields, mapping)} />
          )}
        </div>
      </Dialog>
    </div>
  )
}

/** A row as ready, or needing fixing when a required field is blank. */
export function requiredCheck(fields: MatchField[], r: ImportRecord): ReviewRow {
  const lacking = fields.filter((f) => f.required && !(r.values[f.key] ?? '').trim()).map((f) => f.label)
  return {
    row: r.row, values: r.values,
    state: lacking.length ? 'error' : 'ready',
    messages: lacking.length ? [`${lacking.join(', ')} ${lacking.length === 1 ? 'is' : 'are'} required.`] : [],
  }
}

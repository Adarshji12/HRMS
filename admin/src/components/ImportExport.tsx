/**
 * Import and Export buttons for a list page.
 *
 * Export writes the rows the list is showing (so a filtered list exports the
 * filtered rows) as a CSV that opens in Excel. Import takes any Excel or CSV:
 * its columns are matched to the fields (./import/ImportWizard), every row is
 * checked through the page's own `build`, and the ready ones are created one at
 * a time through the page's own save call — so the same rules the form enforces
 * apply to an import, and one bad row never blocks the good ones.
 */

import { useState } from 'react'
import { downloadCsv, downloadTemplate, type Cell } from '../lib/sheet'
import ImportWizard, { requiredCheck } from './import/ImportWizard'
import type { ImportRecord, MatchField } from './import/columnMatch'
import type { ReviewRow } from './import/parts'

export interface IoColumn<T> {
  /** The key the import hands to `build`. */
  key: string
  /** The CSV heading, in both the export and the import template. */
  label: string
  /** The value in the export. */
  get: (row: T) => Cell
  /** An example cell for the template. */
  sample?: string
  /** An import row without it is rejected. */
  required?: boolean
}

const Arrow = ({ up }: { up?: boolean }) => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
       strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {up ? <path d="M12 3v12M7 10l5 5 5-5M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4" /> : <path d="M12 15V3M7 8l5-5 5 5M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4" />}
  </svg>
)

export default function ImportExport<T>({
  name, columns, rows, build, save, onDone, canImport = true, excel = false,
}: {
  /** The template is an Excel file with sized, text-formatted columns, and an .xlsx can be imported as well as a CSV. */
  excel?: boolean
  /** File name stem and the word used in messages, e.g. "items". */
  name: string
  columns: IoColumn<T>[]
  rows: T[]
  /** Turns one CSV row (keyed by column key) into the body to save; throw to reject the row. */
  build: (record: Record<string, string>) => Record<string, unknown>
  save: (body: Record<string, unknown>) => Promise<unknown>
  onDone: () => void
  canImport?: boolean
}) {
  const [open, setOpen] = useState(false)
  function exportRows() {
    downloadCsv(`${name}-${new Date().toISOString().slice(0, 10)}.csv`, columns.map((c) => c.label),
      rows.map((r) => columns.map((c) => c.get(r))))
  }

  return (
    <>
      {canImport && (
        <button type="button" className="btn vw-refresh" onClick={() => setOpen(true)} title={`Import ${name} from a CSV file`} aria-label={`Import ${name}`}>
          <Arrow up />
        </button>
      )}
      <button type="button" className="btn vw-refresh" onClick={exportRows} disabled={rows.length === 0} aria-label={`Export ${name}`}
              title={rows.length ? `Download ${rows.length} ${name} as CSV` : `No ${name} to export`}>
        <Arrow />
      </button>
      {open && (
        <ImportDialog name={name} columns={columns} build={build} save={save} excel={excel}
                      onClose={() => setOpen(false)} onDone={onDone} />
      )}
    </>
  )
}

export function ImportDialog<T>({ name, columns, build, save, onClose, onDone, excel = false }: {
  name: string
  excel?: boolean
  columns: IoColumn<T>[]
  build: (record: Record<string, string>) => Record<string, unknown>
  save: (body: Record<string, unknown>) => Promise<unknown>
  onClose: () => void
  onDone: () => void
}) {
  const shown = name.replace(/-/g, ' ').replace(/\btrc\b/i, 'TRC')
  const one = shown.endsWith('ies') ? `${shown.slice(0, -3)}y` : shown.replace(/s$/, '')
  const title = `Import ${shown.replace(/^./, (c) => c.toUpperCase())}`
  const fields: MatchField[] = columns.map((c) => ({
    key: c.key, label: c.label, required: c.required,
    help: c.sample ? `For example: ${c.sample.replace(/^="(.*)"$/, '$1')}` : undefined,
  }))

  function template() {
    const header = columns.map((c) => c.label)
    const sample = [columns.map((c) => c.sample ?? '')]
    if (excel) downloadTemplate(`${name}-import-template.xlsx`, header, sample)
    else downloadCsv(`${name}-import-template.csv`, header, sample)
  }

  /* Each row is built the way its save will be, so a value the page refuses (a bad date, an unknown unit)
     shows on the review, before anything is saved. */
  function check(records: ImportRecord[]): ReviewRow[] {
    return records.map((r) => {
      const row = requiredCheck(fields, r)
      if (row.state !== 'ready') return row
      try {
        build(r.values)
        return row
      } catch (err) {
        return { ...row, state: 'error', messages: [err instanceof Error ? err.message : String(err)] }
      }
    })
  }

  async function run(rows: ReviewRow[]): Promise<ReviewRow[]> {
    const out: ReviewRow[] = []
    for (const r of rows) {
      if (r.state !== 'ready') { out.push(r); continue }
      try {
        await save(build(r.values))
        out.push({ ...r, state: 'created', messages: [] })
      } catch (err) {
        out.push({ ...r, state: 'error', messages: [err instanceof Error ? err.message : String(err)] })
      }
    }
    return out
  }

  return (
    <ImportWizard id={name} title={title} noun={[shown, one]} fields={fields} onTemplate={template}
                  check={check} run={run} onClose={onClose} onImported={onDone}
                  hint={<>Needed: {fields.filter((f) => f.required).map((f, i) => <span key={f.key}>{i ? ', ' : ''}<b>{f.label}</b></span>)}
                    {fields.some((f) => f.required) ? '. ' : ''}Every row is checked before anything is saved.</>} />
  )
}

/* The pieces every import is built from, so they all look and work the same:
 * the three-step header, the upload step, the Match columns step and the review table.
 * Styles: the "eim-" rules in styles/crm.css. */

import { useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { IconAlert, IconCheck, IconChevronDown, IconChevronRight, IconDownload, IconInfo, IconSheet, IconUpload } from '../Icons'
import type { FileColumn, Mapping, MatchField } from './columnMatch'

export const IMPORT_STEPS = ['Upload file', 'Match columns', 'Review & import']

export function ImportStepper({ step }: { step: number }) {
  return (
    <ol className="eim-stepper" aria-label="Import steps">
      {IMPORT_STEPS.map((label, i) => (
        <li key={label} className={i < step ? 'is-done' : i === step ? 'is-current' : ''} aria-current={i === step ? 'step' : undefined}>
          <span className="eim-stepper-dot">{i < step ? <IconCheck size={12} /> : i + 1}</span>
          <span>{label}</span>
        </li>
      ))}
    </ol>
  )
}

/** Step 1: drop or choose a file, with the template one click away. */
export function UploadStep({ onFile, onTemplate, reading, fileName, templateBusy, templateText, hint, extra, accept = '.xlsx,.xlsm,.csv' }: {
  onFile: (file: File) => void
  onTemplate: () => void
  reading?: boolean
  fileName?: string
  templateBusy?: boolean
  /** What the template has, under "Starting from scratch?". */
  templateText?: string
  hint?: ReactNode
  /** Anything else the import asks before the file (e.g. who the leads go to). */
  extra?: ReactNode
  accept?: string
}) {
  const input = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  function onDrop(e: DragEvent) {
    e.preventDefault()
    setOver(false)
    const dropped = e.dataTransfer.files?.[0]
    if (dropped) onFile(dropped)
  }
  return (
    <>
      <div className={`eim-drop${over ? ' is-over' : ''}`}
           onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)} onDrop={onDrop}>
        <span className="eim-drop-icon"><IconUpload size={22} /></span>
        <b>{reading ? `Reading ${fileName ?? 'the file'}…` : 'Drop your Excel or CSV file here'}</b>
        <span>Any layout works: you will match its columns in the next step.</span>
        <button type="button" className="btn btn-primary btn-sm" disabled={reading} onClick={() => input.current?.click()}>
          <IconUpload size={14} /> Choose file
        </button>
        <input ref={input} type="file" accept={accept} hidden
               onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onFile(f) }} />
      </div>
      <div className="ei-step">
        <span className="ei-step-num"><IconSheet size={14} /></span>
        <div className="ei-step-body">
          <b>Starting from scratch?</b>
          <span>{templateText ?? 'The template has every column, with one example row.'}</span>
        </div>
        <button type="button" className="btn btn-sm" disabled={templateBusy} onClick={onTemplate}>
          <IconDownload size={14} /> {templateBusy ? 'Preparing…' : 'Template'}
        </button>
      </div>
      {extra}
      {hint && (
        <div className="ei-hint">
          <IconInfo size={16} />
          <span>{hint}</span>
        </div>
      )}
    </>
  )
}

/** The note at the left of the Match columns step's footer. */
export function MatchNote({ missing }: { missing: string[] }) {
  return (
    <span className="eim-foot-note">
      {missing.length
        ? <><IconAlert size={14} /> Match {missing.join(', ')} to continue</>
        : <><IconCheck size={14} /> All required fields are matched</>}
    </span>
  )
}

type Filter = 'all' | 'matched' | 'open'

/** Step 2: every field, by section, with a drop-down of the file's columns and the first value of the one picked.
 *  `covered` names a field another stands in for: { first_name: 'full_name' } when a Full name column fills First name. */
export function MatchColumns({ fileName, rows, columns, fields, mapping, onChange, onReset, covered = {}, coveredText = {} }: {
  fileName: string
  rows: number
  columns: FileColumn[]
  fields: MatchField[]
  mapping: Mapping
  onChange: (next: Mapping) => void
  onReset: () => void
  covered?: Record<string, string>
  coveredText?: Record<string, string>
}) {
  const [filter, setFilter] = useState<Filter>('all')
  const groups = useMemo(() => {
    const out: Array<{ name: string; fields: MatchField[] }> = []
    for (const f of fields) {
      const name = f.group ?? 'Fields'
      const g = out.find((x) => x.name === name)
      if (g) g.fields.push(f)
      else out.push({ name, fields: [f] })
    }
    return out
  }, [fields])
  // Closed to start, so the sections and their counts read at a glance; a single section is simply open.
  const [open, setOpen] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(groups.map((g) => [g.name, groups.length === 1])))
  const allOpen = groups.every((g) => open[g.name])

  const byIndex = new Map(columns.map((c) => [c.index, c]))
  const fieldOf = new Map<number, string[]>()
  for (const [key, index] of Object.entries(mapping)) fieldOf.set(index, [...(fieldOf.get(index) ?? []), key])
  const label = (key: string) => fields.find((f) => f.key === key)?.label ?? key
  const matched = fields.filter((f) => mapping[f.key] !== undefined).length
  const unused = columns.filter((c) => !fieldOf.has(c.index))

  function set(key: string, value: string) {
    const next = { ...mapping }
    if (value === '') delete next[key]
    else next[key] = Number(value)
    onChange(next)
  }

  const shown = (f: MatchField) =>
    filter === 'all' || (filter === 'matched' ? mapping[f.key] !== undefined : mapping[f.key] === undefined)

  return (
    <div className="eim">
      <div className="eim-file">
        <span className="eim-file-icon"><IconSheet size={18} /></span>
        <div className="eim-file-body">
          <b title={fileName}>{fileName}</b>
          <span>{rows} row{rows === 1 ? '' : 's'} · {columns.length} column{columns.length === 1 ? '' : 's'}</span>
        </div>
        <div className="eim-meter" aria-label={`${matched} of ${fields.length} fields matched`}>
          <span className="eim-meter-num"><b>{matched}</b>/{fields.length} matched</span>
          <span className="eim-bar"><i style={{ width: `${(matched / Math.max(1, fields.length)) * 100}%` }} /></span>
        </div>
      </div>

      <div className="eim-tools">
        <div className="eim-seg" role="tablist" aria-label="Show fields">
          {([['all', 'All fields'], ['matched', 'Matched'], ['open', 'Not matched']] as Array<[Filter, string]>).map(([k, l]) => (
            <button key={k} type="button" role="tab" aria-selected={filter === k} className={filter === k ? 'is-on' : ''}
                    onClick={() => setFilter(k)}>{l}</button>
          ))}
        </div>
        <span className="eim-tools-gap" />
        {groups.length > 1 && (
          <button type="button" className="btn btn-sm" onClick={() => setOpen(Object.fromEntries(groups.map((g) => [g.name, !allOpen])))}>
            {allOpen ? 'Collapse all' : 'Expand all'}
          </button>
        )}
        <button type="button" className="btn btn-sm" onClick={onReset}>Auto-match</button>
        <button type="button" className="btn btn-sm" onClick={() => onChange({})}>Clear all</button>
      </div>

      <div className="eim-groups">
        {groups.map((g) => {
          const list = g.fields.filter(shown)
          if (!list.length) return null
          const done = g.fields.filter((f) => mapping[f.key] !== undefined).length
          const isOpen = open[g.name] || filter !== 'all'
          return (
            <section key={g.name} className={`eim-group${isOpen ? ' is-open' : ''}`}>
              <button type="button" className="eim-group-head" aria-expanded={isOpen}
                      onClick={() => setOpen((o) => ({ ...o, [g.name]: !isOpen }))}>
                {isOpen ? <IconChevronDown size={14} /> : <IconChevronRight size={14} />}
                <span className="eim-group-name">{g.name}</span>
                <span className="eim-bar"><i style={{ width: `${(done / g.fields.length) * 100}%` }} /></span>
                <span className="eim-group-count">{done}/{g.fields.length}</span>
              </button>
              {isOpen && (
                <div className="eim-grid">
                  {list.map((f) => {
                    const index = mapping[f.key]
                    const col = index === undefined ? undefined : byIndex.get(index)
                    const others = index === undefined ? [] : (fieldOf.get(index) ?? []).filter((k) => k !== f.key)
                    const isCovered = index === undefined && !!covered[f.key] && mapping[covered[f.key]] !== undefined
                    const needed = !!f.required && index === undefined && !isCovered
                    const state = index !== undefined ? 'is-matched' : needed ? 'is-needed' : isCovered ? 'is-covered' : ''
                    return (
                      <div key={f.key} className={`eim-row ${state}`}>
                        <span className="eim-row-mark" aria-hidden>
                          {index !== undefined || isCovered ? <IconCheck size={12} /> : needed ? <IconAlert size={12} /> : null}
                        </span>
                        <div className="eim-row-label">
                          <span className="eim-row-name" title={f.label}>{f.label}</span>
                          {f.required && <span className="eim-req">Required</span>}
                          {f.help && <span className="eim-help" title={f.help} aria-label={f.help}><IconInfo size={13} /></span>}
                        </div>
                        <select value={index === undefined ? '' : String(index)} onChange={(e) => set(f.key, e.target.value)}
                                aria-label={`File column for ${f.label}`} className={needed ? 'is-bad' : ''}>
                          <option value="">— Not in file —</option>
                          {columns.map((c) => <option key={c.index} value={c.index}>{c.letter} · {c.header}</option>)}
                        </select>
                        <span className={`eim-sample${col?.samples[0] ? '' : ' is-blank'}`} title={col?.samples.join('\n') || undefined}>
                          {isCovered ? (coveredText[f.key] ?? `From ${label(covered[f.key])}`) : col ? (col.samples[0] ?? 'Blank') : '—'}
                        </span>
                        {others.length > 0 && (
                          <span className="eim-row-warn"><IconAlert size={12} /> Same column as {others.map(label).join(', ')}</span>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </section>
          )
        })}
      </div>

      {unused.length > 0 && (
        <div className="eim-unused">
          <span className="eim-unused-title">Not imported ({unused.length}):</span>
          {unused.map((c) => <span key={c.index} className="eim-tag" title={c.samples.join('\n') || undefined}>{c.letter} · {c.header}</span>)}
        </div>
      )}
    </div>
  )
}

/* ------------------------------------------------------------ review --- */

/** `update` / `updated`: an employee already in the company, whose reporting manager the row sets. */
export type ReviewState = 'ready' | 'error' | 'skipped' | 'created' | 'update' | 'updated'
export interface ReviewRow {
  row: number
  state: ReviewState
  messages: string[]
  values: Record<string, string>
}
export interface ReviewColumn {
  key: string
  label: string
  /** Column width in px; the Details column takes what is left. */
  width?: number
  render?: (r: ReviewRow) => ReactNode
}

export const REVIEW_LABEL: Record<ReviewState, string> = {
  ready: 'Ready', error: 'Needs fixing', skipped: 'Skipped', created: 'Imported',
  update: 'Update manager', updated: 'Manager updated',
}

export function reviewCounts(rows: ReviewRow[]) {
  const n = (s: ReviewState) => rows.filter((r) => r.state === s).length
  return { ready: n('ready'), errors: n('error'), skipped: n('skipped'), created: n('created'),
    update: n('update'), updated: n('updated') }
}

/** Step 3's summary chips and table: one line a row of the file, its status and what is wrong with it. */
export function ReviewTable({ rows, columns, done, note }: {
  rows: ReviewRow[]
  columns: ReviewColumn[]
  /** The import has run: count what was imported, not what is ready. */
  done?: boolean
  note?: ReactNode
}) {
  const c = reviewCounts(rows)
  const dash = <span className="crm-muted">—</span>
  return (
    <>
      <div className="ei-summary">
        {done
          ? (c.created > 0 || c.updated === 0) && <span className={`ei-chip ${c.created ? 'is-good' : 'is-bad'}`}><IconCheck size={14} /> {c.created} imported</span>
          : (c.ready > 0 || c.update === 0) && <span className="ei-chip is-good">{c.ready} ready</span>}
        {done
          ? c.updated > 0 && <span className="ei-chip is-info"><IconCheck size={14} /> {c.updated} manager{c.updated === 1 ? '' : 's'} updated</span>
          : c.update > 0 && <span className="ei-chip is-info">{c.update} manager update{c.update === 1 ? '' : 's'}</span>}
        {c.errors > 0 && <span className="ei-chip is-bad">{c.errors} {done ? 'not imported' : 'need fixing'}</span>}
        {c.skipped > 0 && <span className="ei-chip">{c.skipped} skipped</span>}
        <span className="ei-summary-note">
          {note ?? (done
            ? c.errors ? 'Fix the rows below in the file and import it again.' : 'Everything in the file is imported.'
            : c.errors ? 'Rows that need fixing are left out. Fix them in the file or the column match, or import the ready ones now.' : 'Nothing has been saved yet.')}
        </span>
      </div>
      <div className="ei-table table-wrap">
        <table className="eim-review" style={{ minWidth: 48 + columns.reduce((t, col) => t + (col.width ?? 130), 0) + 122 + 220 }}>
          <colgroup>
            <col style={{ width: 48 }} />
            {columns.map((col) => <col key={col.key} style={{ width: col.width ?? 130 }} />)}
            <col style={{ width: 122 }} /><col />
          </colgroup>
          <thead>
            <tr><th>Row</th>{columns.map((col) => <th key={col.key}>{col.label}</th>)}<th>Status</th><th>Details</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.row} className={`is-${r.state}`}>
                <td className="crm-sub">{r.row}</td>
                {columns.map((col) => (
                  <td key={col.key} title={r.values[col.key] || undefined}>
                    {col.render ? col.render(r) : r.values[col.key] || dash}
                  </td>
                ))}
                <td><span className={`ei-state is-${r.state}`}>{REVIEW_LABEL[r.state]}</span></td>
                <td className="ei-msg">{r.messages.length ? <ul>{r.messages.map((m) => <li key={m}>{m}</li>)}</ul> : dash}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}

/** The review table's first columns: the first few matched fields, in the fields' order. */
export function reviewColumnsOf(fields: MatchField[], mapping: Mapping, max = 4, widths: Record<string, number> = {}): ReviewColumn[] {
  return fields.filter((f) => mapping[f.key] !== undefined).slice(0, max)
    .map((f, i) => ({ key: f.key, label: f.label, width: widths[f.key] ?? (i === 0 ? 180 : 140) }))
}

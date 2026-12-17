import { useState } from 'react'
import { Dialog } from '../pages/crm/parts'
import { ErrorNote } from './ui'
import '../styles/employee-report.css'

/**
 * Export with a column picker: tick the columns you want, put them in order,
 * download. The same popup on every list that has an export arrow, so the file
 * holds only what the reader asked for. The choice is remembered per list on
 * this browser.
 */
export default function ColumnExport({
  title,
  columns,
  storageKey,
  count,
  format,
  onDownload,
  onClose,
}: {
  title: string
  /** Every column the file can carry, in its natural order. */
  columns: string[]
  /** Where this list's last choice is remembered. */
  storageKey: string
  /** Rows that will go in the file. */
  count: number
  format: 'Excel' | 'CSV'
  /** Produce the file with just these columns, in this order. */
  onDownload: (picked: string[]) => Promise<void>
  onClose: () => void
}) {
  const key = `hrdesktimesol.export.${storageKey}`
  const [picked, setPicked] = useState<string[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(key) ?? 'null')
      if (Array.isArray(saved)) {
        const kept = saved.filter((c: unknown): c is string => typeof c === 'string' && columns.includes(c))
        if (kept.length) return kept
      }
    } catch { /* a bad value just means every column */ }
    return [...columns]
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const toggle = (c: string) => setPicked((p) => (p.includes(c) ? p.filter((x) => x !== c) : [...p, c]))
  const move = (c: string, by: -1 | 1) => setPicked((p) => {
    const list = [...p]
    const i = list.indexOf(c)
    const j = i + by
    if (i < 0 || j < 0 || j >= list.length) return list
    ;[list[i], list[j]] = [list[j], list[i]]
    return list
  })

  async function run() {
    setBusy(true)
    setError(null)
    try {
      localStorage.setItem(key, JSON.stringify(picked))
      await onDownload(picked)
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The export could not be produced')
    } finally {
      setBusy(false)
    }
  }

  const footer = (
    <>
      <span className="erp-foot-note">
        {picked.length} column{picked.length === 1 ? '' : 's'} · {count} row{count === 1 ? '' : 's'} · {format}
      </span>
      <button type="button" className="btn" onClick={onClose}>Cancel</button>
      <button type="button" className="btn btn-primary" disabled={busy || picked.length === 0 || count === 0} onClick={run}>
        {busy ? 'Preparing…' : 'Download'}
      </button>
    </>
  )

  return (
    <div className="crm">
      <Dialog title={title} onClose={onClose} footer={footer} wide>
        <div className="er">
          <div className="er-pick">
            <div className="er-pick-bar">
              <button type="button" className="link-btn" onClick={() => setPicked([...columns])}>Select all</button>
              <button type="button" className="link-btn" onClick={() => setPicked([])}>Clear</button>
            </div>
            <fieldset className="er-group">
              <legend>Columns</legend>
              <div className="er-checks">
                {columns.map((c) => (
                  <label key={c} className={picked.includes(c) ? 'is-on' : ''}>
                    <input type="checkbox" checked={picked.includes(c)} onChange={() => toggle(c)} />
                    {c}
                  </label>
                ))}
              </div>
            </fieldset>
          </div>

          <aside className="er-side">
            <h4>Columns in the file</h4>
            {picked.length === 0 ? <p className="er-none">Nothing picked yet.</p> : (
              <ol className="er-order">
                {picked.map((c, i) => (
                  <li key={c}>
                    <span className="er-n">{i + 1}</span>
                    <span className="er-name">{c}</span>
                    <button type="button" aria-label="Move up" disabled={i === 0} onClick={() => move(c, -1)}>↑</button>
                    <button type="button" aria-label="Move down" disabled={i === picked.length - 1} onClick={() => move(c, 1)}>↓</button>
                    <button type="button" aria-label="Remove" onClick={() => toggle(c)}>×</button>
                  </li>
                ))}
              </ol>
            )}
            {error && <ErrorNote>{error}</ErrorNote>}
          </aside>
        </div>
      </Dialog>
    </div>
  )
}

/** `columns=A&columns=B` appended to a path that may already carry a query. */
export function withColumns(path: string, picked: string[]): string {
  const params = new URLSearchParams()
  for (const c of picked) params.append('columns', c)
  const extra = params.toString()
  if (!extra) return path
  return path + (path.includes('?') ? '&' : '?') + extra
}

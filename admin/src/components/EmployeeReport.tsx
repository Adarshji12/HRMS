import { useEffect, useMemo, useRef, useState } from 'react'
import { api, download, downloadPost } from '../lib/api'
import { useQuery } from '../lib/useQuery'
import { Dialog } from '../pages/crm/parts'
import { ErrorNote, Loading } from './ui'
import { IconFilter } from './Icons'
import type { User } from '../lib/types'
import '../styles/employee-report.css'

/**
 * Employee report: pick the columns you need (say name and PF number), and the
 * file holds only those, in the order picked. The choice is remembered on this
 * browser so the next report starts from it.
 */
interface ReportColumn { key: string; label: string; group: string }

const STORE = 'hrdesktimesol.employee-report'
const DEFAULT = ['full_name', 'employee_code']
/** The role a person is shown under: their named role (HR, Accounts…) or the built-in one. */
const roleOf = (u: User) => u.role_name || (u.role ? u.role.charAt(0).toUpperCase() + u.role.slice(1) : 'Employee')

function remembered(): { columns: string[]; format: 'xlsx' | 'csv' } {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) ?? 'null')
    if (saved && Array.isArray(saved.columns)) return { columns: saved.columns, format: saved.format === 'csv' ? 'csv' : 'xlsx' }
  } catch { /* a bad value just means the defaults */ }
  return { columns: DEFAULT, format: 'xlsx' }
}

export default function EmployeeReport({ people, listedIds, onClose }: {
  /** Everyone the reader can see. */
  people: User[]
  /** The people in the list as it is filtered on screen. */
  listedIds: string[]
  onClose: () => void
}) {
  const catalog = useQuery<ReportColumn[]>('employee-report-columns', () => api.get<ReportColumn[]>('/admin/employees/report/columns'))
  const start = useMemo(remembered, [])
  const [picked, setPicked] = useState<string[]>(start.columns)
  const [format, setFormat] = useState<'xlsx' | 'csv'>(start.format)
  const [scope, setScope] = useState<'listed' | 'all'>('listed')
  /** 'pick': only the chosen columns. 'full': every column, in the import's own format (the old Export to Excel). */
  const [mode, setMode] = useState<'pick' | 'full'>('pick')
  /** Only these roles; empty means every role. */
  const [roles, setRoles] = useState<string[]>([])
  const [filterOpen, setFilterOpen] = useState(false)
  const filterRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!filterOpen) return
    const away = (e: MouseEvent) => { if (!filterRef.current?.contains(e.target as Node)) setFilterOpen(false) }
    document.addEventListener('mousedown', away)
    return () => document.removeEventListener('mousedown', away)
  }, [filterOpen])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const columns = catalog.data ?? []
  const known = new Set(columns.map((c) => c.key))
  const chosen = picked.filter((k) => known.size === 0 || known.has(k))
  const byKey = new Map(columns.map((c) => [c.key, c]))
  const groups = [...new Set(columns.map((c) => c.group))]

  const listed = new Set(listedIds)
  const base = scope === 'listed' ? people.filter((u) => listed.has(u.id)) : people
  const roleCounts = new Map<string, number>()
  for (const u of base) roleCounts.set(roleOf(u), (roleCounts.get(roleOf(u)) ?? 0) + 1)
  const roleList = [...roleCounts.keys()].sort()
  const targets = roles.length ? base.filter((u) => roles.includes(roleOf(u))) : base
  /** null = no narrowing at all, so the server takes everyone the reader may see. */
  const ids = scope === 'all' && roles.length === 0 ? null : targets.map((u) => u.id)
  const toggleRole = (r: string) => setRoles((x) => (x.includes(r) ? x.filter((y) => y !== r) : [...x, r]))

  const toggle = (key: string) => setPicked((p) => (p.includes(key) ? p.filter((k) => k !== key) : [...p, key]))
  const setGroup = (group: string, on: boolean) => {
    const keys = columns.filter((c) => c.group === group).map((c) => c.key)
    setPicked((p) => (on ? [...p, ...keys.filter((k) => !p.includes(k))] : p.filter((k) => !keys.includes(k))))
  }
  const move = (key: string, by: -1 | 1) => setPicked((p) => {
    const list = p.filter((k) => known.has(k))
    const i = list.indexOf(key)
    const j = i + by
    if (i < 0 || j < 0 || j >= list.length) return list
    ;[list[i], list[j]] = [list[j], list[i]]
    return list
  })

  async function run() {
    setBusy(true)
    setError(null)
    try {
      if (mode === 'full') {
        if (ids === null) await download('/admin/employees/export.xlsx', 'employees.xlsx')
        else await downloadPost('/admin/employees/export', 'employees.xlsx', { ids })
        onClose()
        return
      }
      localStorage.setItem(STORE, JSON.stringify({ columns: chosen, format }))
      await downloadPost('/admin/employees/report', `employee-report.${format}`, {
        columns: chosen, format, ids,
      })
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The report could not be made')
    } finally {
      setBusy(false)
    }
  }

  const footer = (
    <>
      <span className="erp-foot-note">{mode === 'full' ? 'All columns' : `${chosen.length} column${chosen.length === 1 ? '' : 's'}`} · {targets.length} employee{targets.length === 1 ? '' : 's'}{roles.length ? ` (${roles.join(', ')})` : ''}{mode === 'full' ? ' · Excel' : ''}</span>
      <button type="button" className="btn" onClick={onClose}>Cancel</button>
      <button type="button" className="btn btn-primary" disabled={busy || targets.length === 0 || (mode === 'pick' && chosen.length === 0)} onClick={run}>
        {busy ? 'Preparing…' : 'Download'}
      </button>
    </>
  )

  return (
    <div className="crm">
      <Dialog title="Export employees" subtitle="Choose the columns you need, or download all the data."
              onClose={onClose} footer={footer} wide>
        <div className="er-bar">
          <div className="er-seg2" role="tablist" aria-label="What to export">
            <button type="button" role="tab" aria-selected={mode === 'pick'} className={mode === 'pick' ? 'is-on' : ''} onClick={() => setMode('pick')}>Choose columns</button>
            <button type="button" role="tab" aria-selected={mode === 'full'} className={mode === 'full' ? 'is-on' : ''} onClick={() => setMode('full')}>All data</button>
          </div>
          <span className="er-count">{targets.length} employee{targets.length === 1 ? '' : 's'}</span>
          <div className="er-filter" ref={filterRef}>
            <button type="button" className={`er-filter-btn${roles.length || scope === 'all' ? ' is-set' : ''}`} aria-expanded={filterOpen} onClick={() => setFilterOpen((o) => !o)}>
              <IconFilter size={14} /> Filter{roles.length > 0 && <em>{roles.length}</em>}
            </button>
            {filterOpen && (
              <div className="er-pop" role="dialog" aria-label="Filter employees">
                <h5>Employees</h5>
                <label><input type="radio" checked={scope === 'listed'} onChange={() => setScope('listed')} /> As listed now <small>{listedIds.length}</small></label>
                <label><input type="radio" checked={scope === 'all'} onChange={() => setScope('all')} /> Everyone <small>{people.length}</small></label>
                <h5>Role</h5>
                {roleList.map((r) => (
                  <label key={r}><input type="checkbox" checked={roles.includes(r)} onChange={() => toggleRole(r)} /> {r} <small>{roleCounts.get(r)}</small></label>
                ))}
                <div className="er-pop-foot">
                  <button type="button" className="link-btn" onClick={() => { setRoles([]); setScope('listed') }}>Reset</button>
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => setFilterOpen(false)}>Done</button>
                </div>
              </div>
            )}
          </div>
        </div>
        {mode === 'full' ? (
          <div className="er-full">
            <p><b>Every employee field</b>: basic details, personal, address, statutory, bank, employment and attendance.</p>
            <p>The file is in the import format, so it can be edited and imported back. PAN, Aadhaar and account number are left blank.</p>
            {error && <ErrorNote>{error}</ErrorNote>}
          </div>
        ) : catalog.loading ? <Loading /> : catalog.error ? <ErrorNote>{catalog.error}</ErrorNote> : (
          <div className="er">
            <div className="er-pick">
              <div className="er-pick-bar">
                <button type="button" className="link-btn" onClick={() => setPicked(columns.map((c) => c.key))}>Select all</button>
                <button type="button" className="link-btn" onClick={() => setPicked([])}>Clear</button>
              </div>
              {groups.map((g) => {
                const inGroup = columns.filter((c) => c.group === g)
                const all = inGroup.every((c) => chosen.includes(c.key))
                return (
                  <fieldset key={g} className="er-group">
                    <legend>
                      <label><input type="checkbox" checked={all} onChange={(e) => setGroup(g, e.target.checked)} /> {g}</label>
                    </legend>
                    <div className="er-checks">
                      {inGroup.map((c) => (
                        <label key={c.key} className={chosen.includes(c.key) ? 'is-on' : ''}>
                          <input type="checkbox" checked={chosen.includes(c.key)} onChange={() => toggle(c.key)} />
                          {c.label}
                        </label>
                      ))}
                    </div>
                  </fieldset>
                )
              })}
            </div>

            <aside className="er-side">
              <h4>Columns in the file</h4>
              {chosen.length === 0 ? <p className="er-none">Nothing picked yet.</p> : (
                <ol className="er-order">
                  {chosen.map((k, i) => (
                    <li key={k}>
                      <span className="er-n">{i + 1}</span>
                      <span className="er-name">{byKey.get(k)?.label ?? k}</span>
                      <button type="button" aria-label="Move up" disabled={i === 0} onClick={() => move(k, -1)}>↑</button>
                      <button type="button" aria-label="Move down" disabled={i === chosen.length - 1} onClick={() => move(k, 1)}>↓</button>
                      <button type="button" aria-label="Remove" onClick={() => toggle(k)}>×</button>
                    </li>
                  ))}
                </ol>
              )}

              <h4>Format</h4>
              <div className="er-seg" role="radiogroup" aria-label="Format">
                <label><input type="radio" checked={format === 'xlsx'} onChange={() => setFormat('xlsx')} /> Excel (.xlsx)</label>
                <label><input type="radio" checked={format === 'csv'} onChange={() => setFormat('csv')} /> CSV</label>
              </div>
              <p className="er-note">PAN, Aadhaar and account number come masked (last 4 only).</p>
              {error && <ErrorNote>{error}</ErrorNote>}
            </aside>
          </div>
        )}
      </Dialog>
    </div>
  )
}

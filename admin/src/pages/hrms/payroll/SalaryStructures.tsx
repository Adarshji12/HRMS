/* Salary structures — one person's pay, and the history of it.

   Four server truths this file is built around:

   1. **A revision is a new row, never an edit.** There is no edit control on an
      existing structure — not a disabled one, none at all — because the API has
      no such route. The history below the form is the point of the screen.

   2. **The server resolves the components.** This file never computes an
      amount. `Preview` posts the choices and renders what comes back, so the
      figures an administrator approves are the same ones that get stored.

   3. **Percentages have no amount input.** Only a `fixed` component takes one.
      An input beside "40% of basic" would let somebody type a number that
      contradicts the rule printed next to it.

   4. **Amounts are integer paise, monthly.** `money()` formats at the very edge
      and `toPaise()` parses at the other; the annual figure is presented, never
      entered. */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { api } from '../../../lib/api'
import { useQuery } from '../../../lib/useQuery'
import { money, toPaise } from '../../../lib/format'
import { Avatar, Empty, ErrorNote, Loading } from '../../../components/ui'
import { IconClock, IconEdit, IconPlus, IconSearch } from '../../../components/Icons'
import { Pager, usePaged } from '../../../components/Pager'
import type {
  PayComponent,
  SalaryStructure,
} from '../../../lib/types'
import { Dialog } from '../../crm/parts'
import type { RichPreview, SalaryTemplate } from './SalarySetup'
import '../../../styles/payroll.css'

/** Basis points as a percentage: 4000 → "40%". */
export function pct(bps: number): string {
  return `${(bps / 100).toFixed(bps % 100 ? 2 : 0)}%`
}

export function ruleOf(component: { calculation: string; rate_bps: number }): string {
  switch (component.calculation) {
    case 'percent_of_basic': return `${pct(component.rate_bps)} of basic`
    case 'percent_of_gross': return `${pct(component.rate_bps)} of gross`
    case 'balance': return 'balance of gross'
    default: return 'fixed amount'
  }
}

interface RosterRow {
  user_id: string; full_name: string; employee_code: string | null; designation: string | null
  department: string | null; gross_monthly: number | null; effective_from: string | null
}

export default function SalaryStructures() {
  const rosterQ = useQuery<RosterRow[]>('payroll-roster', () => api.get<RosterRow[]>('/payroll/roster'))
  const componentsQ = useQuery<PayComponent[]>('pay-components-active', () =>
    api.get<PayComponent[]>('/payroll/components?active_only=true'),
  )
  const [search, setSearch] = useState('')
  const [setting, setSetting] = useState<RosterRow | null>(null)
  const [history, setHistory] = useState<RosterRow | null>(null)
  const [error, setError] = useState<string | null>(null)

  const rows = rosterQ.data ?? []
  const q = search.trim().toLowerCase()
  const shown = rows.filter((r) => !q || r.full_name.toLowerCase().includes(q) || (r.employee_code ?? '').toLowerCase().includes(q))
  const onSalary = rows.filter((r) => r.gross_monthly != null).length
  const { pageRows, pager } = usePaged(shown, q)

  if (history) {
    return (
      <div className="page sh-page">
        <header className="sh-head">
          <div className="sh-who">
            <Avatar name={history.full_name} />
            <div>
              <h1>{history.full_name}</h1>
              <p>{[history.employee_code, history.designation, 'Salary history'].filter(Boolean).join(' · ')}</p>
            </div>
          </div>
          <button className="btn btn-sm" onClick={() => { setHistory(null); rosterQ.reload() }}>← Employee salaries</button>
        </header>
        {error && <ErrorNote>{error}</ErrorNote>}
        <Person userId={history.user_id} person={history} onChanged={() => rosterQ.reload()} onError={setError} />
      </div>
    )
  }

  return (
    <div className="page">
      {error && <ErrorNote>{error}</ErrorNote>}
      <section className="card ess-card">
        <div className="ess-head">
          <div className="ess-title">
            <h2 className="card-title">Employee Salaries</h2>
            <div className="ess-chips">
              <span className="ess-chip">{rows.length} employees</span>
              <span className="ess-chip is-good">{onSalary} on salary</span>
              {rows.length - onSalary > 0 && <span className="ess-chip is-warn">{rows.length - onSalary} not set</span>}
            </div>
          </div>
          <label className="ess-search">
            <IconSearch size={15} />
            <input placeholder="Search employee or code…" value={search} onChange={(e) => setSearch(e.target.value)} />
          </label>
        </div>
        {rosterQ.error ? <ErrorNote>{rosterQ.error}</ErrorNote> : rosterQ.loading && !rosterQ.data ? <Loading /> : (
          <>
          <div className="table-wrap">
            <table className="table ess-table">
              <thead>
                <tr><th>Employee</th><th>Department</th><th className="num">Monthly CTC</th><th className="num">Annual</th><th>Effective</th><th /></tr>
              </thead>
              <tbody>
                {pageRows.map((r) => (
                  <tr key={r.user_id}>
                    <td>
                      <div className="ess-person">
                        <Avatar name={r.full_name} small />
                        <div className="ess-person-text">
                          <b>{r.full_name}</b>
                          {(r.employee_code || r.designation) && (
                            <span className="muted-sm">{[r.employee_code, r.designation].filter(Boolean).join(' · ')}</span>
                          )}
                        </div>
                      </div>
                    </td>
                    <td>{r.department ?? <span className="muted">—</span>}</td>
                    <td className="num">{r.gross_monthly != null ? <b>{money(r.gross_monthly)}</b> : <span className="ess-notset">Not set</span>}</td>
                    <td className="num">{r.gross_monthly != null ? money(r.gross_monthly * 12) : <span className="muted">—</span>}</td>
                    <td>{r.effective_from ?? <span className="muted">—</span>}</td>
                    <td className="row-actions">
                      {/* A plain button rather than a ⋮ menu: setting a salary is the one thing this row is for. */}
                      <div className="pr-row-btns">
                        {r.gross_monthly != null && (
                          <button className="btn btn-sm" onClick={() => setHistory(r)} title={`Salary history of ${r.full_name}`}>
                            <IconClock size={14} /> History
                          </button>
                        )}
                        <button className={`btn btn-sm${r.gross_monthly != null ? '' : ' btn-primary'}`} onClick={() => setSetting(r)}
                                title={r.gross_monthly != null ? `Revise the salary of ${r.full_name}` : `Set the salary of ${r.full_name}`}>
                          <IconEdit size={14} /> {r.gross_monthly != null ? 'Revise' : 'Set'}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
                {shown.length === 0 && <tr><td colSpan={6}><Empty>Nobody matches that search.</Empty></td></tr>}
              </tbody>
            </table>
          </div>
          <Pager pager={pager} noun="employee" />
          </>
        )}
      </section>
      {setting && (
        <SalaryDialog person={setting} components={componentsQ.data ?? []}
                      onClose={() => setSetting(null)} onSaved={() => { setSetting(null); rosterQ.reload() }} />
      )}
    </div>
  )
}

/** Set or revise one person's pay: CTC, fixed amounts, and a live monthly breakdown beside it. */
function SalaryDialog({ person, components, onClose, onSaved }: {
  person: RosterRow; components: PayComponent[]; onClose: () => void; onSaved: () => void
}) {
  const [gross, setGross] = useState(person.gross_monthly != null ? String(person.gross_monthly / 100) : '')
  const [effective, setEffective] = useState(() => {
    const now = new Date()
    return new Date(now.getFullYear(), now.getMonth() + 1, 1).toISOString().slice(0, 10)
  })
  const [amounts, setAmounts] = useState<Record<string, string>>({})
  const [remarks, setRemarks] = useState('')
  const revising = person.gross_monthly != null
  // A revision starts from what is in force: the fixed amounts already set for this person come back filled in.
  const currentQ = useQuery<SalaryStructure[]>(`payroll-structures-${person.user_id}`, () => api.get<SalaryStructure[]>(`/payroll/${person.user_id}`), { enabled: revising })
  const [seeded, setSeeded] = useState(false)
  useEffect(() => {
    if (seeded || !currentQ.data) return
    const now = currentQ.data.find((row) => row.is_current)
    if (now) {
      const filled: Record<string, string> = {}
      for (const c of now.components) if (c.calculation === 'fixed' && c.amount) filled[c.component_id] = String(c.amount / 100)
      setAmounts((prev) => ({ ...filled, ...prev }))
    }
    setSeeded(true)
  }, [currentQ.data, seeded])
  const templatesQ = useQuery<SalaryTemplate[]>('salary-templates', () => api.get<SalaryTemplate[]>('/payroll/templates'))
  const templates = (templatesQ.data ?? []).filter((t) => t.is_active)
  const [templateId, setTemplateId] = useState<string | null>(null)
  const chosenId = templateId ?? templates.find((t) => t.is_default)?.id ?? ''
  const chosen = templates.find((t) => t.id === chosenId)
  const [preview, setPreview] = useState<RichPreview | null>(null)
  const [busy, setBusy] = useState(false)
  const [fail, setFail] = useState<string | null>(null)
  const grossPaise = toPaise(gross)
  const earnings = useMemo(
    () => components.filter((c) => c.kind === 'earning' && (!chosen || chosen.component_ids.includes(c.id))),
    [components, chosen],
  )
  const fixed = earnings.filter((c) => (chosen?.rules?.[c.id]?.calculation ?? c.calculation) === 'fixed')

  const lines = useCallback(() => earnings.map((c) => ({
    component_id: c.id,
    // A fixed amount left blank means nothing of it this month, not an error.
    amount: (chosen?.rules?.[c.id]?.calculation ?? c.calculation) === 'fixed' ? (toPaise(amounts[c.id] ?? '') ?? 0) : null,
    ...(chosen?.rules?.[c.id]?.calculation ? { calculation: chosen.rules[c.id].calculation, rate_bps: chosen.rules[c.id].rate_bps } : {}),
  })), [earnings, amounts, chosen])

  useEffect(() => {
    if (!grossPaise) { setPreview(null); return }
    const t = setTimeout(async () => {
      try {
        setPreview(await api.post<RichPreview>('/payroll/preview', { gross_monthly: grossPaise, components: lines() }))
        setFail(null)
      } catch (caught) { setPreview(null); setFail((caught as Error).message) }
    }, 350)
    return () => clearTimeout(t)
  }, [grossPaise, lines])

  async function save() {
    setBusy(true); setFail(null)
    try {
      await api.post(`/payroll/${person.user_id}`, {
        effective_from: effective, gross_monthly: grossPaise, components: lines(), reason: remarks.trim() || null,
      })
      onSaved()
    } catch (caught) { setFail((caught as Error).message) } finally { setBusy(false) }
  }

  return (
    <Dialog title={`${revising ? 'Revise' : 'Set'} salary — ${person.full_name}`} wide onClose={onClose}
            footer={<>
              <button className="btn" onClick={onClose}>Cancel</button>
              <button className="btn btn-primary" disabled={!grossPaise || !preview || busy || !effective} onClick={save}>
                {busy ? 'Saving…' : 'Save salary'}
              </button>
            </>}>
      <div className="sd-body">
        <div className="sd-form">
          <div className="sd-row3">
            <label className="sd-field"><span className="sd-label">Monthly CTC (₹)</span>
              <input type="number" data-spin min={0} step="any" placeholder="50000" value={gross} onChange={(e) => setGross(e.target.value)} />
            </label>
            <label className="sd-field"><span className="sd-label">Structure</span>
              <select value={chosenId} onChange={(e) => setTemplateId(e.target.value)}>
                <option value="">— Every active</option>
                {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </label>
            <label className="sd-field"><span className="sd-label">Effective from</span>
              <input type="date" value={effective} onChange={(e) => setEffective(e.target.value)} />
              <span className="sd-hint">A revision starts a new row</span>
            </label>
          </div>
          {fixed.length > 0 && (
            <div className="sd-box">
              <div className="sd-box-title">Fixed amounts for this person</div>
              <div className="sd-row2">
                {fixed.map((c) => (
                  <label key={c.id} className="sd-field"><span className="sd-label">{c.name} (₹)</span>
                    <input inputMode="decimal" placeholder="0" value={amounts[c.id] ?? ''} onChange={(e) => setAmounts((p) => ({ ...p, [c.id]: e.target.value }))} />
                  </label>
                ))}
              </div>
            </div>
          )}
          <label className="sd-field"><span className="sd-label">Remarks</span>
            <input value={remarks} placeholder="Annual increment" onChange={(e) => setRemarks(e.target.value)} />
            <span className="sd-hint">Why the revision — it stays on the record</span>
          </label>
          {fail && <ErrorNote>{fail}</ErrorNote>}
        </div>
        <aside className="sd-breakdown">
          <div className="sd-box-title">Monthly breakdown</div>
          {!preview ? <p className="sd-empty">Enter a CTC to see the breakdown.</p> : (
            <dl className="sd-lines">
              {preview.components.map((l) => (
                <div key={l.component_id}><dt>{l.name}</dt><dd>{money(l.amount)}</dd></div>
              ))}
              <div className="is-total"><dt>Gross</dt><dd>{money(preview.gross_monthly)}</dd></div>
              {preview.deductions.map((l) => <div key={l.code}><dt>{l.name}</dt><dd className="is-minus">-{money(l.amount)}</dd></div>)}
              <div className="is-total"><dt>Take home</dt><dd className="is-net">{money(preview.net_monthly)}</dd></div>
            </dl>
          )}
          {preview?.notes.map((n, i) => <p key={i} className="sd-note">{n}</p>)}
        </aside>
      </div>
    </Dialog>
  )
}

function Person({
  userId,
  person,
  onChanged,
  onError,
}: {
  userId: string
  person: RosterRow
  onChanged: () => void
  onError: (message: string) => void
}) {
  const historyQ = useQuery<SalaryStructure[]>(`payroll-${userId}`, () =>
    api.get<SalaryStructure[]>(`/payroll/${userId}`),
  )
  const componentsQ = useQuery<PayComponent[]>('pay-components-active', () =>
    api.get<PayComponent[]>('/payroll/components?active_only=true'),
  )
  const [adding, setAdding] = useState(false)

  const reload = useCallback(() => {
    historyQ.reload()
    onChanged()
  }, [historyQ, onChanged])

  if (historyQ.loading) return <Loading />
  if (historyQ.error) return <ErrorNote>{historyQ.error}</ErrorNote>

  const history = historyQ.data ?? []
  const current = history.find((row) => row.is_current)

  return (
    <>
      {current && (
        <div className="pr-tiles">
          <Tile label="Monthly gross" value={money(current.gross_monthly)}
                meta={`from ${current.effective_from}`} />
          <Tile label="Annual" value={money(current.annual_gross)}
                meta="twelve months" />
          <Tile label="PF wages" value={money(current.pf_wage_monthly)}
                meta="monthly" />
          <Tile label="Taxable" value={money(current.taxable_monthly)}
                meta="monthly" />
        </div>
      )}

      <div className="pr-head-row">
        <h2 className="card-title">
          {history.length ? 'Revisions' : 'No salary set yet'}
        </h2>
        <button className="btn btn-sm btn-primary sh-new" onClick={() => setAdding(true)}>
          <IconPlus size={14} /> {history.length ? 'New revision' : 'Set salary'}
        </button>
      </div>

      {adding && (
        <SalaryDialog person={{ ...person, gross_monthly: current?.gross_monthly ?? null }}
                      components={componentsQ.data ?? []}
                      onClose={() => setAdding(false)}
                      onSaved={() => { setAdding(false); reload() }} />
      )}

      {!history.length ? (
        <Empty>Nothing on file for this person.</Empty>
      ) : (
        history.map((row) => (
          <Revision key={row.id} structure={row} onChanged={reload} onError={onError} />
        ))
      )}
    </>
  )
}

function Tile({ label, value, meta }: { label: string; value: string; meta: string }) {
  return (
    <div className="pr-tile">
      <div className="pr-tile-label">{label}</div>
      <div className="pr-tile-value">{value}</div>
      <div className="pr-tile-meta">{meta}</div>
    </div>
  )
}

function Revision({
  structure,
  onChanged,
  onError,
}: {
  structure: SalaryStructure
  onChanged: () => void
  onError: (message: string) => void
}) {
  const [busy, setBusy] = useState(false)

  async function remove() {
    setBusy(true)
    try {
      await api.del(`/payroll/structures/${structure.id}`)
      onChanged()
    } catch (caught) {
      onError((caught as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className={`card pr-revision${structure.is_current ? ' is-current' : ''}`}>
      <div className="pr-revision-head">
        <div>
          <div className="pr-title">
            {money(structure.gross_monthly)} a month
            {structure.is_current && <span className="pr-pill">Current</span>}
          </div>
          <div className="muted">
            {structure.effective_from} — {structure.effective_to ?? 'ongoing'}
            {structure.reason ? ` · ${structure.reason}` : ''}
            {structure.created_by_name ? ` · by ${structure.created_by_name}` : ''}
          </div>
        </div>
        {/* No edit control anywhere: the API has no route for one, because a
            revision that could be edited is a pay run that cannot be
            reproduced. Deleting exists only while no pay run has used it. */}
        <button className="btn small danger" disabled={busy} onClick={remove}>
          Delete revision
        </button>
      </div>

      <div className="table-wrap">
        <table className="table pr-components">
          <thead>
            <tr>
              <th>Component</th><th>How</th><th className="c">PF</th><th className="c">ESI</th><th className="c">Tax</th>
              <th className="num">Monthly</th><th className="num">Annual</th>
            </tr>
          </thead>
          <tbody>
            {structure.components.map((line) => (
              <tr key={line.id}>
                <td>
                  <div className="sh-comp">{line.name}</div>
                  <div className="sh-code">{line.code}</div>
                </td>
                <td><span className="sh-rule">{ruleOf(line)}</span></td>
                <td className="c">{line.is_pf_wage ? <span className="sh-yes">✓</span> : <span className="sh-no">—</span>}</td>
                <td className="c">{line.is_esi_wage ? <span className="sh-yes">✓</span> : <span className="sh-no">—</span>}</td>
                <td className="c">{line.is_taxable ? <span className="sh-yes">✓</span> : <span className="sh-no">—</span>}</td>
                <td className="num">{money(line.amount)}</td>
                <td className="num muted">{money(line.amount * 12)}</td>
              </tr>
            ))}
            <tr className="pr-total-row">
              <td colSpan={5}>Gross</td>
              <td className="num">{money(structure.gross_monthly)}</td>
              <td className="num">{money(structure.annual_gross)}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  )
}

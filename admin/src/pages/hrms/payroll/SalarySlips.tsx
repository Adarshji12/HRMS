/* Salary slips, for administrators: everyone's payslip for a month, or one person's across months. */

import { useState, type ReactNode } from 'react'
import { api, openPrintable } from '../../../lib/api'
import { useQuery } from '../../../lib/useQuery'
import { money } from '../../../lib/format'
import { Empty, ErrorNote, Loading } from '../../../components/ui'
import { RowMenu } from '../../../components/RowMenu'
import { Pager, usePaged } from '../../../components/Pager'
import { IconSearch, IconSheet } from '../../../components/Icons'
import type { PayRun, PayRunDetail, Payslip, User } from '../../../lib/types'
import '../../../styles/salaryslips.css'

type Mode = 'month' | 'employee'

export default function SalarySlips() {
  const [mode, setMode] = useState<Mode>('month')
  const modeSwitch = (
    <div className="ts-toggle" role="group" aria-label="View">
      <button className={`ts-toggle-btn ${mode === 'month' ? 'ts-toggle-on' : ''}`} onClick={() => setMode('month')} aria-pressed={mode === 'month'}>By month</button>
      <button className={`ts-toggle-btn ${mode === 'employee' ? 'ts-toggle-on' : ''}`} onClick={() => setMode('employee')} aria-pressed={mode === 'employee'}>By employee</button>
    </div>
  )
  return (
    <div className="page ssl">
      {mode === 'month' ? <ByMonth modeSwitch={modeSwitch} /> : <ByEmployee modeSwitch={modeSwitch} />}
    </div>
  )
}

function initials(name: string | null) {
  return (name ?? '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || '?'
}

function StatusPill({ status }: { status: string | null }) {
  if (!status) return null
  return <span className={`ssl-pill ssl-pill-${status}`}>{status[0].toUpperCase() + status.slice(1)}</span>
}


function SlipTable({ slips, showEmployee, showPeriod, resetKey = '' }: { slips: Payslip[]; showEmployee: boolean; showPeriod: boolean; resetKey?: string }) {
  const { pageRows, pager } = usePaged(slips, resetKey)
  return (
    <>
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            {showEmployee && <th>Employee</th>}
            {showPeriod && <th>Period</th>}
            <th className="num">Gross</th><th className="num">Deductions</th><th className="num">Net</th><th>Status</th><th />
          </tr>
        </thead>
        <tbody>
          {pageRows.map((s) => <SlipRow key={s.id} slip={s} showEmployee={showEmployee} showPeriod={showPeriod} />)}
        </tbody>
      </table>
    </div>
    <Pager pager={pager} noun="payslip" />
    </>
  )
}

/** View opens the payslip itself, laid out with the company's payslip design, in a new tab to read, print or save as PDF. */
function SlipRow({ slip, showEmployee, showPeriod }: { slip: Payslip; showEmployee: boolean; showPeriod: boolean }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function view() {
    setBusy(true)
    setError(null)
    try { await openPrintable(`/payruns/payslips/${slip.id}/print`) }
    catch (caught) { setError((caught as Error).message) }
    finally { setBusy(false) }
  }
  return (
    <>
      <tr>
        {showEmployee && (
          <td>
            <div className="ssl-who">
              <span className="ssl-avatar" aria-hidden>{initials(slip.user_name)}</span>
              <div><b>{slip.user_name}</b>{slip.employee_code && <div className="muted-sm">{slip.employee_code}</div>}</div>
            </div>
          </td>
        )}
        {showPeriod && <td>{slip.period_label}</td>}
        <td className="num">{money(slip.gross)}</td>
        <td className="num">{money(slip.total_deductions)}</td>
        <td className="num"><strong>{money(slip.net)}</strong></td>
        <td><StatusPill status={slip.run_status} /></td>
        <td className="row-actions">
          <RowMenu vertical label={`More actions for ${slip.period_label}`} items={[
            { label: busy ? 'Opening…' : 'View', icon: <IconSheet size={14} />, disabled: busy, onClick: () => void view() },
          ]} />
        </td>
      </tr>
      {error && <tr><td colSpan={7}><ErrorNote>{error}</ErrorNote></td></tr>}
    </>
  )
}

function ByMonth({ modeSwitch }: { modeSwitch: ReactNode }) {
  const runs = useQuery<PayRun[]>('salary-slips-runs', () => api.get<PayRun[]>('/payruns'))
  const [runId, setRunId] = useState('')
  const [search, setSearch] = useState('')
  const usable = (runs.data ?? []).filter((r) => r.status !== 'cancelled')
  const chosen = runId || usable[0]?.id || ''
  const detail = useQuery<PayRunDetail>(`salary-slips-run-${chosen}`, () => api.get<PayRunDetail>(`/payruns/${chosen}`), { enabled: Boolean(chosen) })

  const q = search.trim().toLowerCase()
  const slips = (detail.data?.payslips ?? []).filter((s) => !q || (s.user_name ?? '').toLowerCase().includes(q) || (s.employee_code ?? '').toLowerCase().includes(q))
  return (
    <section className="card ssl-card">
      <div className="ssl-bar">
        <div className="ssl-bar-left">
          {modeSwitch}
          {usable.length > 0 && (
            <label className="ssl-search">
              <IconSearch size={15} />
              <input type="search" placeholder="Search employee or code" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search employee" />
            </label>
          )}
        </div>
        {usable.length > 0 && (
          <select className="ssl-select" value={chosen} onChange={(e) => setRunId(e.target.value)} aria-label="Pay month">
            {usable.map((r) => <option key={r.id} value={r.id}>{r.period_label} · {r.status}</option>)}
          </select>
        )}
      </div>
      {runs.error ? <ErrorNote>{runs.error}</ErrorNote>
        : runs.loading && !runs.data ? <Loading />
        : usable.length === 0 ? <Empty>No pay runs yet. Create one under Pay runs, then compute it to build payslips.</Empty>
        : detail.error ? <ErrorNote>{detail.error}</ErrorNote>
        : !detail.data ? <Loading />
        : (
          <>
            {slips.length === 0
              ? <Empty>{detail.data.payslips.length === 0 ? 'Nothing computed for this month yet.' : 'Nobody matches that search.'}</Empty>
              : <SlipTable slips={slips} showEmployee showPeriod={false} resetKey={`${chosen}|${search}`} />}
          </>
        )}
    </section>
  )
}

function ByEmployee({ modeSwitch }: { modeSwitch: ReactNode }) {
  const people = useQuery<User[]>('salary-slips-people', () => api.get<User[]>('/admin/employees'))
  const [userId, setUserId] = useState('')
  const slips = useQuery<Payslip[]>(`salary-slips-of-${userId}`, () => api.get<Payslip[]>(`/payruns/payslips/of/${userId}`), { enabled: Boolean(userId) })
  return (
    <section className="card ssl-card">
      <div className="ssl-bar">
        <div className="ssl-bar-left">
          {modeSwitch}
          <select className="ssl-select ssl-person" value={userId} onChange={(e) => setUserId(e.target.value)} aria-label="Employee">
            <option value="">Choose an employee</option>
            {(people.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
          </select>
        </div>
      </div>
      {!userId ? <Empty>Choose an employee to see their payslips for every month.</Empty>
        : slips.error ? <ErrorNote>{slips.error}</ErrorNote>
        : !slips.data ? <Loading />
        : slips.data.length === 0 ? <Empty>No payslips for this person yet.</Empty>
        : <SlipTable slips={slips.data} showEmployee={false} showPeriod resetKey={userId} />}
    </section>
  )
}

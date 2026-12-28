/* Payroll: the month, the payslips in it, and the outputs that come off it.
   Also the employee's own "My payslips", which shares the payslip card.

   The four server truths this file is built around are stated on the page
   component below, where the state machine they describe is actually rendered. */

import { useCallback, useState } from 'react'
import { api, download, downloadPost, fetchPrintableHtml, openPrintable } from '../../../lib/api'
import { useQuery } from '../../../lib/useQuery'
import { money } from '../../../lib/format'
import { Empty, ErrorNote, Loading } from '../../../components/ui'
import { RowMenu } from '../../../components/RowMenu'
import { IconBuilding, IconChart, IconDownload, IconFolder, IconPrinter, IconSheet, IconShield, IconTrash } from '../../../components/Icons'
import type { PayRun, PayRunDetail, PayrollRegister, Payslip } from '../../../lib/types'
import { FieldSettings, useFieldModes, type FieldDef, type FieldSection } from '../../../components/ViewSettings'
import { Dialog } from '../../crm/parts'
import { Pager, usePaged } from '../../../components/Pager'
import '../../../styles/payroll.css'

/** Days paid, half days included: "29.5". */
const paidDays = (slip: { payable_days: number; payable_milli_days?: number; month_days: number; lop_milli_days: number }) =>
  String((slip.payable_milli_days ?? slip.payable_days * 1000) / 1000)

// Opening a month: the server takes the period alone, the pay date is optional.
const OPEN_FIELDS: FieldDef[] = [
  { key: 'pay_date', label: 'Pay date', section: 'run' },
]
const OPEN_SECTIONS: FieldSection[] = [{ id: 'run', label: 'Pay run' }]

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]

export function periodName(run: { period_year: number; period_month: number }): string {
  return `${MONTHS[run.period_month - 1]} ${run.period_year}`
}

function StatusPill({ status }: { status: string }) {
  const tone =
    status === 'paid' ? 'ok'
      : status === 'approved' ? 'go'
        : status === 'computed' ? 'warn'
          : status === 'cancelled' ? 'bad'
            : 'muted'
  return (
    <span className={`pr-status pr-status-${tone}`}>
      {status.replace(/^./, (c) => c.toUpperCase())}
    </span>
  )
}

/**
 * The payroll month.
 *
 * This page was a list of runs you expanded one at a time, which is the wrong
 * shape for how payroll is actually done. Nobody browses pay runs. They work
 * *one month* — the current one — from end to end, and the only other months
 * that matter are the one behind it and the one in front. A list made the month
 * something you had to find before you could start.
 *
 * So the month is the page: a strip of the financial year across the top, one
 * month selected, and everything below it about that month. The four server
 * truths the old page was built around are unchanged and still govern
 * everything here:
 *
 * 1. **Compute is a replace.** Pressing it again rebuilds every payslip from
 *    current data. The control says "Recompute" once a run has been computed.
 * 2. **Approval freezes.** After it there is no compute control at all.
 * 3. **Paying moves money elsewhere** — loan instalments settle and expense
 *    claims reimburse on that transition, and the confirmation says so.
 * 4. **Skipped employees are shown.** People with no salary structure are left
 *    out of the run, and the omission is visible rather than silent.
 *
 * One thing this page deliberately does NOT have: lock/unlock and release/hold
 * switches over inputs and payslips. Those are a different product's state
 * machine. This server's is `draft → computed → approved → paid`, and the
 * stage rows below render exactly that — the real transitions, with the real
 * `can_*` flags the server resolved, rather than switches that would look
 * authoritative and toggle nothing.
 */

const MONTH_SHORT = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
]

/** Last day of a month, so the strip can print the period it covers. */
function monthEnd(year: number, month: number): number {
  return new Date(year, month, 0).getDate()
}

/**
 * The twelve cells of an Indian financial year, April to March.
 *
 * April rather than January because that is the year payroll is run against —
 * tax declarations, Form 16 and the statutory returns all break there, and a
 * strip that ran January to December would put the two halves of one payroll
 * year on two different screens.
 */
function financialYear(startYear: number): Array<{ year: number; month: number }> {
  return Array.from({ length: 12 }, (_, index) => {
    const month = ((index + 3) % 12) + 1
    return { year: month >= 4 ? startYear : startYear + 1, month }
  })
}

/** Which financial year a date falls in — April starts it. */
function fyOf(year: number, month: number): number {
  return month >= 4 ? year : year - 1
}

/** The line under a run's month: the last thing that happened to it, when and by whom. */
function runNote(r: PayRun): string {
  const on = (iso: string | null) => iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : ''
  const by = (name: string | null) => name ? ` by ${name}` : ''
  if (r.status === 'paid') return `Paid ${on(r.paid_at)}${by(r.paid_by_name)}`
  if (r.status === 'approved') return `Approved ${on(r.approved_at)}${by(r.approved_by_name)} · awaiting payment`
  if (r.status === 'computed') return `Computed ${on(r.computed_at)}${by(r.computed_by_name)} · awaiting approval`
  if (r.status === 'cancelled') return 'Cancelled'
  return 'Draft · not computed yet'
}

/** The runs list: one row a month, and a dialog to run a new one. */
function RunsList({ runs, loading, error, onOpen, onReload }: {
  runs: PayRun[]; loading: boolean; error: string | null
  onOpen: (year: number, month: number) => void; onReload: () => void
}) {
  const now = new Date()
  const [dlg, setDlg] = useState(false)
  const [month, setMonth] = useState(now.getMonth() === 0 ? 12 : now.getMonth())
  const [year, setYear] = useState(now.getMonth() === 0 ? now.getFullYear() - 1 : now.getFullYear())
  const [busy, setBusy] = useState(false)
  const [fail, setFail] = useState<string | null>(null)
  const [removing, setRemoving] = useState<PayRun | null>(null)
  const years = [now.getFullYear() - 2, now.getFullYear() - 1, now.getFullYear(), now.getFullYear() + 1]

  async function generate() {
    setBusy(true); setFail(null)
    try {
      let run = runs.find((r) => r.period_year === year && r.period_month === month)
      // A cancelled month is opened afresh by the server, so it can be run again.
      if (!run || run.status === 'cancelled') run = await api.post<PayRun>('/payruns', { period_year: year, period_month: month, pay_date: null })
      if (run.status === 'draft' || run.status === 'computed') {
        await api.post(`/payruns/${run.id}/compute`, { overrides: [] })
      }
      setDlg(false)
      onReload()
      onOpen(year, month)
    } catch (caught) {
      setFail((caught as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const paidRuns = runs.filter((r) => r.status === 'paid')
  const openRuns = runs.filter((r) => r.status === 'draft' || r.status === 'computed' || r.status === 'approved')
  const lastPaid = [...paidRuns].sort((a, b) => b.period_year - a.period_year || b.period_month - a.period_month)[0] ?? null
  const fyNow = fyOf(now.getFullYear(), now.getMonth() + 1)
  const paidThisFy = paidRuns.filter((r) => fyOf(r.period_year, r.period_month) === fyNow).reduce((sum, r) => sum + r.total_net, 0)
  const { pageRows: runRows, pager } = usePaged(runs)

  return (
    <div className="page pr-page">
      {error && <ErrorNote>{error}</ErrorNote>}
      <section className="card prl">
        <div className="prl-head">
          <div className="prl-title">
            <h2>Payroll Runs</h2>
            {runs.length > 0 && (
              <div className="prl-chips">
                <span className="prl-chip">{runs.length} run{runs.length === 1 ? '' : 's'}</span>
                {paidRuns.length > 0 && <span className="prl-chip is-ok">{paidRuns.length} paid</span>}
                {openRuns.length > 0 && <span className="prl-chip is-warn">{openRuns.length} in progress</span>}
              </div>
            )}
          </div>
          <button className="btn btn-primary prl-run" onClick={() => setDlg(true)}>+ Run Payroll</button>
        </div>

        {runs.length > 0 && (
          <div className="prl-stats">
            <div className="prl-stat">
              <span>Last paid</span>
              <b>{lastPaid ? money(lastPaid.total_net) : '—'}</b>
              <small>{lastPaid ? `${periodName(lastPaid)} · ${lastPaid.employee_count} employee${lastPaid.employee_count === 1 ? '' : 's'}` : 'No run paid yet'}</small>
            </div>
            <div className="prl-stat">
              <span>Paid this financial year</span>
              <b>{money(paidThisFy)}</b>
              <small>FY {fyNow}–{String(fyNow + 1).slice(2)}</small>
            </div>
            <div className="prl-stat">
              <span>Waiting for action</span>
              <b>{openRuns.length}</b>
              <small>{openRuns.length ? openRuns.map((r) => MONTH_SHORT[r.period_month - 1] + ' ' + r.period_year).slice(0, 3).join(', ') + (openRuns.length > 3 ? '…' : '') : 'Everything is settled'}</small>
            </div>
          </div>
        )}

        {loading ? <Loading /> : runs.length === 0 ? (
          <Empty>No payroll has been run. Set salaries first, then run a month.</Empty>
        ) : (
          <div className="table-wrap prl-table-wrap">
            <table className="table prl-table">
              <thead><tr>
                <th>Period</th><th className="num">Employees</th><th className="num">Gross</th>
                <th className="num">Deductions</th><th className="num">Net pay</th><th>Status</th><th aria-label="Open" />
              </tr></thead>
              <tbody>
                {runRows.map((r) => (
                  <tr key={r.id} className={r.employee_count === 0 ? 'is-empty' : undefined}
                      onClick={() => onOpen(r.period_year, r.period_month)}>
                    <td>
                      <div className="prl-period">{periodName(r)}</div>
                      <div className="prl-sub">{runNote(r)}</div>
                    </td>
                    <td className="num">{r.employee_count}</td>
                    <td className="num">{money(r.total_gross)}</td>
                    <td className={`num${r.total_deductions ? ' prl-ded' : ''}`}>{r.total_deductions ? `−${money(r.total_deductions)}` : money(0)}</td>
                    <td className="num"><strong>{money(r.total_net)}</strong></td>
                    <td><StatusPill status={r.status} /></td>
                    <td className="prl-go" onClick={(e) => e.stopPropagation()}>
                      {r.can_delete ? (
                        <RowMenu label={`Actions for ${periodName(r)}`} vertical items={[
                          { label: 'Open', icon: <IconFolder size={15} />, onClick: () => onOpen(r.period_year, r.period_month) },
                          { label: 'Delete', icon: <IconTrash size={15} />, danger: true, onClick: () => setRemoving(r) },
                        ]} />
                      ) : <span aria-hidden>›</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pager pager={pager} noun="pay run" />
      </section>
      {dlg && (
        <Dialog title="Run payroll" narrow onClose={() => setDlg(false)}
                footer={<>
                  <button className="btn" onClick={() => setDlg(false)}>Cancel</button>
                  <button className="btn btn-primary" disabled={busy} onClick={generate}>{busy ? 'Generating…' : 'Generate'}</button>
                </>}>
          <div style={{ padding: '8px 24px 20px', display: 'grid', gap: 16 }}>
          <div className="pr-row" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
            <label className="pr-field"><span className="pr-field-label">Month</span>
              <select value={month} onChange={(e) => setMonth(Number(e.target.value))}>
                {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
              </select>
            </label>
            <label className="pr-field"><span className="pr-field-label">Year</span>
              <select value={year} onChange={(e) => setYear(Number(e.target.value))}>
                {years.map((y) => <option key={y} value={y}>{y}</option>)}
              </select>
            </label>
          </div>
          <p className="muted-sm" style={{ margin: 0 }}>Paid days come from the attendance register — approved leave, week offs and holidays are already accounted for. Running an existing draft again regenerates it.</p>
          {fail && <ErrorNote>{fail}</ErrorNote>}
          </div>
        </Dialog>
      )}
      {removing && <DeleteRunDialog run={removing} onClose={() => setRemoving(null)} onDeleted={() => { setRemoving(null); onReload() }} />}
    </div>
  )
}

/** What deleting this run undoes, in the words of its state. */
function deleteWarning(r: PayRun): string {
  const base = 'The run and every payslip in it go for good. Leave deducted for late marks, absence and half days in this month is given back.'
  if (r.status === 'paid') return `${base} Loan instalments, expense claims and incentives this run paid become due again. The salary already credited to bank accounts is not reversed, and payslips already sent cannot be recalled. Run the month again to rebuild it from attendance.`
  if (r.status === 'approved') return `${base} The month opens again for leave and attendance changes. Run the month again to rebuild it from attendance.`
  if (r.status === 'cancelled') return 'The cancelled run is removed from the list for good.'
  return `${base} Run the month again to rebuild it from attendance.`
}

/** Deleting a run needs an OTP: mailed to the address under Payroll settings, or the temporary code until mail is set up. */
function DeleteRunDialog({ run, onClose, onDeleted }: { run: PayRun; onClose: () => void; onDeleted: () => void }) {
  const [busy, setBusy] = useState(false)
  const [fail, setFail] = useState<string | null>(null)
  const [sent, setSent] = useState<{ mode: 'email' | 'fixed'; sent_to: string | null } | null>(null)
  const [sending, setSending] = useState(false)
  const [otp, setOtp] = useState('')
  async function sendOtp() {
    setSending(true); setFail(null)
    try {
      setSent(await api.post<{ mode: 'email' | 'fixed'; sent_to: string | null }>(`/payruns/${run.id}/delete-otp`, {}))
      setOtp('')
    } catch (caught) {
      setFail((caught as Error).message)
    }
    setSending(false)
  }
  async function remove() {
    if (!otp.trim()) { setFail('Enter the OTP.'); return }
    setBusy(true); setFail(null)
    try {
      await api.post(`/payruns/${run.id}/delete`, { otp: otp.trim() })
      onDeleted()
    } catch (caught) {
      setFail((caught as Error).message)
      setBusy(false)
    }
  }
  return (
    <Dialog title="Delete this payroll run?" narrow onClose={() => { if (!busy) onClose() }}
            footer={<>
              <button className="btn" disabled={busy} onClick={onClose}>Cancel</button>
              <button className="btn btn-danger" disabled={busy || !sent || !otp.trim()} onClick={() => void remove()}>
                <IconTrash size={15} /> {busy ? 'Deleting…' : 'Delete permanently'}
              </button>
            </>}>
      <div className="prl-del">
        <div className="prl-del-run">
          <b>{periodName(run)}</b>
          <StatusPill status={run.status} />
          <span>{run.employee_count} employee{run.employee_count === 1 ? '' : 's'}</span>
          {run.total_net > 0 && <span>· {money(run.total_net)}</span>}
        </div>
        <div className="prl-del-warn" role="alert">
          <span aria-hidden>⚠</span>
          <p>{deleteWarning(run)}</p>
        </div>
        <div className="prl-del-otp">
          <label htmlFor="prl-del-otp">OTP</label>
          {sent ? (
            <div className="prl-del-otp-row">
              <input id="prl-del-otp" value={otp} inputMode="numeric" autoComplete="one-time-code" maxLength={6} autoFocus
                     placeholder={sent.mode === 'email' ? '6-digit OTP' : 'OTP'} disabled={busy}
                     onChange={(e) => { setOtp(e.target.value.replace(/\D/g, '')); setFail(null) }}
                     onKeyDown={(e) => { if (e.key === 'Enter') void remove() }} />
              <button type="button" className="btn" disabled={sending || busy} onClick={() => void sendOtp()}>
                {sending ? 'Sending…' : 'Resend'}
              </button>
            </div>
          ) : (
            <button type="button" className="btn" disabled={sending} onClick={() => void sendOtp()}>
              {sending ? 'Sending…' : 'Send OTP'}
            </button>
          )}
          {sent && (
            <span className="muted-sm">
              {sent.mode === 'email' ? `Sent to ${sent.sent_to}. Valid for 10 minutes.` : 'Email is not set up yet. Enter the temporary OTP.'}
            </span>
          )}
        </div>
        {fail && <ErrorNote>{fail}</ErrorNote>}
      </div>
    </Dialog>
  )
}

export default function PayRuns() {
  const runsQ = useQuery<PayRun[]>('pay-runs', () => api.get<PayRun[]>('/payruns'))
  const [error, setError] = useState<string | null>(null)
  const [view, setView] = useState<'list' | 'month'>('list')

  const now = new Date()
  const thisYear = now.getFullYear()
  const thisMonth = now.getMonth() + 1

  const [fy, setFy] = useState(() => fyOf(thisYear, thisMonth))
  const [picked, setPicked] = useState(() => ({ year: thisYear, month: thisMonth }))

  if (view === 'list') {
    return (
      <RunsList runs={runsQ.data ?? []} loading={runsQ.loading && !runsQ.data} error={runsQ.error ?? error}
                onReload={runsQ.reload}
                onOpen={(y, m) => { setPicked({ year: y, month: m }); setFy(fyOf(y, m)); setView('month') }} />
    )
  }

  const months = financialYear(fy)
  const runs = runsQ.data ?? []
  /* Keyed lookup rather than a find per cell: the strip renders twelve cells and
     a company with three years of history has thirty-six runs. */
  const byPeriod = new Map(runs.map((run) => [`${run.period_year}-${run.period_month}`, run]))
  const run = byPeriod.get(`${picked.year}-${picked.month}`) ?? null

  const periodLabel = `${MONTH_SHORT[picked.month - 1]} ${picked.year}`
  const longLabel = `${['January', 'February', 'March', 'April', 'May', 'June', 'July',
    'August', 'September', 'October', 'November', 'December'][picked.month - 1]} ${picked.year}`

  function step(delta: number) {
    setFy((year) => year + delta)
  }

  return (
    <div className="page pr-page">
      {error && <ErrorNote>{error}</ErrorNote>}

      {/* ------------------------------------------------------- the strip -- */}
      {/* The page title, the financial year and the way back to the list sit inside the strip's card, on its top row. */}
      <section className="card pr-strip-card">
        <div className="pr-strip-head">
          <div className="pr-strip-title">
            <h1 className="page-title">Payroll</h1>
            <span className="pr-strip-fy">Financial year {fy}–{String(fy + 1).slice(2)}</span>
          </div>
          <button className="btn btn-sm pr-head-back" onClick={() => setView('list')}>← All payroll runs</button>
        </div>
        <div className="pr-strip">
          <button
            className="pr-strip-step"
            onClick={() => step(-1)}
            aria-label={`Financial year ${fy - 1}–${String(fy).slice(2)}`}
            title="Previous financial year"
          >
            ‹
          </button>

          <div className="pr-strip-months" role="tablist" aria-label="Payroll month">
            {months.map((cell) => {
              const cellRun = byPeriod.get(`${cell.year}-${cell.month}`)
              const on = cell.year === picked.year && cell.month === picked.month
              const current = cell.year === thisYear && cell.month === thisMonth
              return (
                <button
                  key={`${cell.year}-${cell.month}`}
                  role="tab"
                  aria-selected={on}
                  className={`pr-month${on ? ' is-on' : ''}${cellRun ? ' has-run' : ''}`}
                  onClick={() => setPicked(cell)}
                >
                  <span className="pr-month-name">{MONTH_SHORT[cell.month - 1]}</span>
                  <span className="pr-month-year">{cell.year}</span>
                  {/* The status of the month's run, as a word rather than a
                      colour on its own — a dot alone cannot tell "computed"
                      from "approved", which is the distinction that matters. */}
                  {cellRun && <span className="pr-month-state">{cellRun.status}</span>}
                  {current && !cellRun && <span className="pr-month-now">now</span>}
                </button>
              )
            })}
          </div>

          <button
            className="pr-strip-step"
            onClick={() => step(1)}
            aria-label={`Financial year ${fy + 1}–${String(fy + 2).slice(2)}`}
            title="Next financial year"
          >
            ›
          </button>
        </div>
      </section>

      {/* ------------------------------------------------------ the period -- */}
      <section className="card pr-period">
        <div className="pr-period-id">
          <h2 className="pr-period-name">{longLabel}</h2>
          <p className="pr-period-meta">
            Covers 1 {periodLabel} to {monthEnd(picked.year, picked.month)} {periodLabel}
            {run?.pay_date ? ` · pay date ${run.pay_date}` : ''}
          </p>
        </div>
        {run ? <StatusPill status={run.status} /> : <span className="pr-period-none">Not opened</span>}
      </section>

      {runsQ.loading ? (
        <Loading />
      ) : runsQ.error ? (
        <ErrorNote>{runsQ.error}</ErrorNote>
      ) : run ? (
        <>
          <div className="pr-overview">
            <section className="card pr-panel">
              <h3 className="card-title">Payout details</h3>
              <div className="pr-figure">
                <span className="pr-figure-value">{money(run.total_net)}</span>
                <span className="pr-figure-label">Net pay</span>
              </div>
              <dl className="pr-facts">
                <div>
                  <dt>Gross pay</dt>
                  <dd>{money(run.total_gross)}</dd>
                </div>
                <div>
                  <dt>Deductions</dt>
                  <dd>{money(run.total_deductions)}</dd>
                </div>
                <div>
                  <dt>Pay date</dt>
                  <dd>{run.pay_date ?? 'not set'}</dd>
                </div>
              </dl>
            </section>

            <section className="card pr-panel">
              <h3 className="card-title">Employee details</h3>
              <div className="pr-figure">
                <span className="pr-figure-value">{run.employee_count}</span>
                <span className="pr-figure-label">
                  {run.employee_count === 1 ? 'payslip in this run' : 'payslips in this run'}
                </span>
              </div>
              <dl className="pr-facts">
                <div>
                  <dt>Computed</dt>
                  <dd>{run.computed_by_name ?? (run.computed_at ? 'yes' : 'not yet')}</dd>
                </div>
                <div>
                  <dt>Approved</dt>
                  <dd>{run.approved_by_name ?? (run.approved_at ? 'yes' : 'not yet')}</dd>
                </div>
                <div>
                  <dt>Paid</dt>
                  <dd>{run.paid_by_name ?? (run.paid_at ? 'yes' : 'not yet')}</dd>
                </div>
              </dl>
            </section>

            <section className="card pr-panel">
              <h3 className="card-title">Stage</h3>
              {/* The server's own state machine, read off the run rather than
                  re-derived here. A stage the run has passed reads as done; the
                  one it is at reads as next; the rest are simply not yet. */}
              <ul className="pr-stages">
                <Stage name="Opened" done meta="The month exists and can be computed." />
                <Stage
                  name="Computed"
                  done={Boolean(run.computed_at)}
                  next={run.can_compute && !run.computed_at}
                  meta={
                    run.computed_at
                      ? `${run.employee_count} payslips built.`
                      : 'Builds a payslip for everyone with a salary structure.'
                  }
                />
                <Stage
                  name="Approved"
                  done={Boolean(run.approved_at)}
                  next={run.can_approve}
                  meta={run.approved_at ? 'Figures are frozen.' : 'Freezes the figures for good.'}
                />
                <Stage
                  name="Paid"
                  done={Boolean(run.paid_at)}
                  next={run.can_pay}
                  meta={
                    run.paid_at
                      ? run.payment_reference ?? 'Recorded.'
                      : 'Settles loan instalments and expense claims.'
                  }
                />
              </ul>
            </section>
          </div>

          <RunBody runId={run.id} onChanged={runsQ.reload} onError={setError} />
        </>
      ) : (
        <OpenMonth
          year={picked.year}
          month={picked.month}
          label={longLabel}
          onDone={() => runsQ.reload()}
          onError={setError}
        />
      )}
    </div>
  )
}

function Stage({
  name,
  done,
  next,
  meta,
}: {
  name: string
  done?: boolean
  next?: boolean
  meta: string
}) {
  return (
    <li className={`pr-stage${done ? ' is-done' : ''}${next ? ' is-next' : ''}`}>
      <span className="pr-stage-mark" aria-hidden="true" />
      <span className="pr-stage-body">
        <span className="pr-stage-name">
          {name}
          {/* The word, not only the tint. */}
          <span className="pr-stage-state">{done ? 'done' : next ? 'next' : 'waiting'}</span>
        </span>
        <span className="pr-stage-meta">{meta}</span>
      </span>
    </li>
  )
}

/**
 * Opening the month that is on screen.
 *
 * The period is not a field any more. It was a month input beside a submit
 * button, which meant the month you had chosen at the top of the page and the
 * month you were about to open were two separate answers that could disagree.
 * Only the pay date is asked for, because only the pay date is unknown.
 */
function OpenMonth({
  year,
  month,
  label,
  onDone,
  onError,
}: {
  year: number
  month: number
  label: string
  onDone: () => void
  onError: (message: string) => void
}) {
  const [payDate, setPayDate] = useState('')
  const [busy, setBusy] = useState(false)
  const fields = useFieldModes('payrun-open-form', OPEN_FIELDS)
  const fm = fields.mode
  const missing = fm('pay_date') === 'mandatory' && !payDate

  async function create() {
    setBusy(true)
    try {
      await api.post<PayRun>('/payruns', {
        period_year: year,
        period_month: month,
        pay_date: payDate || null,
      })
      onDone()
    } catch (caught) {
      onError((caught as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="card pr-open pr-open2">
      <div className="pr-open2-head">
        <span className="pr-open2-icon" aria-hidden="true"><IconSheet size={18} /></span>
        <div className="pr-open2-titles">
          <h2 className="card-title">{label} is not open yet</h2>
          <p className="pr-open-note">Open the month to start its payroll run.</p>
        </div>
        <div className="lf-settings pr-open2-settings">
          <FieldSettings defs={OPEN_FIELDS} sections={OPEN_SECTIONS} modes={fields.modes} order={fields.order}
                         onSave={fields.save} onReset={fields.reset} />
        </div>
      </div>
      <div className="pr-open2-row">
        {fm('pay_date') !== 'hide' && (
          <label className="pr-field">
            <span className="pr-field-label">Pay date{fm('pay_date') === 'mandatory' ? <span className="lf-req"> *</span> : null}</span>
            <input type="date" value={payDate} onChange={(e) => setPayDate(e.target.value)} />
          </label>
        )}
        <button className="btn btn-primary" disabled={busy || missing} onClick={create}>
          {busy ? 'Opening…' : `Open ${label}`}
        </button>
        {missing && <span className="muted">Fill in the fields marked <b className="lf-req">*</b>.</span>}
      </div>
    </section>
  )
}


function RunBody({
  runId,
  onChanged,
  onError,
}: {
  runId: string
  onChanged: () => void
  onError: (message: string) => void
}) {
  const detailQ = useQuery<PayRunDetail>(`pay-run-${runId}`, () =>
    api.get<PayRunDetail>(`/payruns/${runId}`),
  )
  const [busy, setBusy] = useState(false)
  const [reference, setReference] = useState('')
  const [openSlip, setOpenSlip] = useState<string | null>(null)
  // A refusal is also shown beside the buttons: the page-level banner is at the top, out of sight when this is scrolled.
  const [actionError, setActionError] = useState<string | null>(null)

  const act = useCallback(
    async (run: () => Promise<unknown>) => {
      setBusy(true)
      setActionError(null)
      try {
        await run()
        detailQ.reload()
        onChanged()
      } catch (caught) {
        setActionError((caught as Error).message)
        onError((caught as Error).message)
      } finally {
        setBusy(false)
      }
    },
    [detailQ, onChanged, onError],
  )
  const { pageRows: slipRows, pager: slipPager } = usePaged(detailQ.data?.payslips, runId)

  if (detailQ.loading) return <div className="pr-run-body"><Loading /></div>
  if (detailQ.error) return <div className="pr-run-body"><ErrorNote>{detailQ.error}</ErrorNote></div>
  if (!detailQ.data) return null
  const run = detailQ.data

  return (
    <div className="pr-run-body">
      {/* No gross/deductions/net tiles here any more. The payout panel at the
          top of the page carries those three figures, and repeating them 200px
          lower made the page look like it held two different totals. */}

      {/* The checklist belongs before the compute, and goes away after it: once
          payslips exist, the question stops being "is the month ready" and
          becomes "is the run right", which is what the two panels below answer. */}
      {run.payslips.length === 0 && <Readiness runId={run.id} />}

      <Exceptions run={run} />

      {/* Variance is the pre-approval check. Shown while a decision is still
          open — after payment it is history, and the register is the better
          place to read history. */}
      {run.payslips.length > 0 && run.status !== 'paid' && <Variance runId={run.id} />}

      {!run.payslips.length ? (
        <section className="card pr-empty-run">
          <span className="pr-empty-run-icon" aria-hidden="true"><IconSheet size={20} /></span>
          <div className="pr-empty-run-text">
            <h3>No payslips yet</h3>
            <p>Compute builds a payslip for everyone with a salary structure this month.</p>
          </div>
          {run.can_cancel && (
            <button className="btn danger pr-cancel" disabled={busy}
                    onClick={() => act(() => api.post(`/payruns/${run.id}/cancel`))}>
              Cancel run
            </button>
          )}
          {run.can_compute && (
            <button className="btn btn-primary" disabled={busy}
                    onClick={() => act(() => api.post(`/payruns/${run.id}/compute`, { overrides: [] }))}>
              {busy ? 'Computing…' : 'Compute payslips'}
            </button>
          )}
        </section>
      ) : (
        <>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Employee</th><th className="num">Days</th>
                <th className="num">Gross</th><th className="num">Deductions</th>
                <th className="num">Net</th><th />
              </tr>
            </thead>
            <tbody>
              {slipRows.map((slip) => (
                <tr key={slip.id}>
                  <td>
                    <div className="pr-title">{slip.user_name}</div>
                    {slip.employee_code && <div className="muted">{slip.employee_code}</div>}
                  </td>
                  <td className="num">
                    {paidDays(slip)}/{slip.month_days}
                    {slip.lop_milli_days > 0 && (
                      <div className="pr-warn" title={slip.note ?? undefined}>
                        {(slip.lop_milli_days / 1000).toFixed(1)}d LOP
                      </div>
                    )}
                  </td>
                  <td className="num">
                    {money(slip.gross)}
                    {slip.gross !== slip.full_gross && (
                      <div className="muted">of {money(slip.full_gross)}</div>
                    )}
                  </td>
                  <td className="num">{money(slip.total_deductions)}</td>
                  <td className="num"><strong>{money(slip.net)}</strong></td>
                  <td className="row-actions">
                    <RowMenu vertical label={`More actions for ${slip.user_name}`} items={[
                      {
                        label: 'Payslip', icon: <IconSheet size={14} />,
                        onClick: () => setOpenSlip(slip.id),
                      },
                      {
                        label: 'Print', icon: <IconPrinter size={14} />,
                        onClick: () => void openPrintable(`/payruns/payslips/${slip.id}/print`)
                          .catch((caught) => onError((caught as Error).message)),
                      },
                    ]} />
                    {/* Read from the payslip, not from the run's status: filing
                        is a separate step after approval, so "approved" does
                        not mean the employee has a copy. */}
                    {slip.document_id && <span className="pr-filed">Filed</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Pager pager={slipPager} noun="payslip" />
        </>
      )}

      {openSlip && (
        <Dialog wide title={`Payslip · ${run.payslips.find((slip) => slip.id === openSlip)?.user_name ?? ''}`} onClose={() => setOpenSlip(null)}
          footer={<>
            <button className="btn" onClick={() => setOpenSlip(null)}>Close</button>
            <button className="btn btn-primary" onClick={() => void openPrintable(`/payruns/payslips/${openSlip}/print`)
              .catch((caught) => onError((caught as Error).message))}>Print</button>
          </>}>
          <PayslipDetail payslipId={openSlip} onError={onError} />
        </Dialog>
      )}

      <div className="pr-actions">
        {actionError && <ErrorNote>{actionError}</ErrorNote>}
        <div className="pr-actions-row">
          {run.can_compute && run.payslips.length > 0 && (
            <button className="btn primary" disabled={busy}
                    onClick={() => act(() =>
                      api.post(`/payruns/${run.id}/compute`, { overrides: [] }))}>
              {run.payslips.length ? 'Recompute' : 'Compute'}
            </button>
          )}
          {run.can_approve && (
            <button className="btn primary" disabled={busy}
                    onClick={() => act(() => api.post(`/payruns/${run.id}/approve`))}>
              Approve
            </button>
          )}
          {run.can_pay && (
            <>
              <input className="pr-ref" placeholder="Payment reference" value={reference}
                     onChange={(e) => setReference(e.target.value)} />
              <button className="btn primary" disabled={busy}
                      onClick={() => act(() => api.post(`/payruns/${run.id}/pay`, {
                        payment_reference: reference || null,
                      }))}>
                Mark as paid
              </button>
            </>
          )}
          {run.can_cancel && run.payslips.length > 0 && (
            <button className="btn danger pr-cancel" disabled={busy}
                    onClick={() => act(() => api.post(`/payruns/${run.id}/cancel`))}>
              Cancel run
            </button>
          )}
        </div>
        {run.can_pay && (
          <p className="muted-sm pr-note">
            Marking as paid also settles the loan instalments and expense claims on these payslips.
          </p>
        )}
        {run.status === 'approved' && (
          <p className="muted-sm pr-note">
            Approved{run.approved_by_name ? ` by ${run.approved_by_name}` : ''} —
            the figures are fixed and cannot be recomputed.
          </p>
        )}
      </div>

      {(run.status === 'approved' || run.status === 'paid') && (
        <Outputs run={run} busy={busy} act={act} onError={onError} />
      )}
    </div>
  )
}

/**
 * The four things about a month that somebody has to act on.
 *
 * Every one is derived from the payslips already on screen — no extra request,
 * and no count read out of a field the server does not send (D-026). They are
 * cards rather than a paragraph because they are *lists*: "three people were
 * left out" is not actionable, and "these three people were left out" is.
 *
 * A card with nothing in it still renders, saying so. That is the point of the
 * grid: an empty "Zero or negative net" is a fact worth being told before you
 * approve a run, and a card that vanished when it was clean would leave you
 * wondering whether it had been checked at all.
 */
/* ------------------------------------------------- before and after ------ */

interface Check {
  key: string
  title: string
  severity: 'blocking' | 'warning' | 'info'
  detail: string
  count: number
  names: string[]
}

interface VarianceRow {
  user_id: string
  name: string
  previous_net: number
  current_net: number
  previous_gross: number
  current_gross: number
  delta: number
  percent: number
  reasons: string[]
}

interface VarianceReport {
  previous_period: string | null
  threshold_percent: number
  moved: VarianceRow[]
  unchanged: number
  total_delta: number
}

/**
 * The pre-payroll checklist.
 *
 * Everything that has to be true before a month is computed, and **nothing here
 * blocks anything**: each check has a legitimate "yes, I know" — a consultant
 * with no bank row, somebody who genuinely earned nothing. A hard gate on any
 * of them would be a gate people learn to work around, so this reports and the
 * payroll manager decides.
 *
 * Blocking checks are listed first and open by default; the rest stay shut,
 * because a checklist where everything shouts is one nobody reads.
 */
function Readiness({ runId }: { runId: string }) {
  const checksQ = useQuery<Check[]>(`pay-readiness-${runId}`, () =>
    api.get<Check[]>(`/payruns/${runId}/readiness`),
  )
  const [open, setOpen] = useState<string | null>(null)

  if (checksQ.loading) return <Loading label="Checking the month…" />
  if (checksQ.error) return <ErrorNote>{checksQ.error}</ErrorNote>

  const checks = checksQ.data ?? []
  const blocking = checks.filter((c) => c.severity === 'blocking' && c.count > 0)
  const warnings = checks.filter((c) => c.severity === 'warning' && c.count > 0)
  const info = checks.filter((c) => c.severity === 'info' && c.count > 0)
  const clear = checks.filter((c) => c.count === 0)

  return (
    <section className="card pr-checks">
      <div className="pr-checks-head">
        <div>
          <h2 className="card-title">Before you compute</h2>
          <p className="pr-checks-sub">
            {blocking.length === 0 && warnings.length === 0
              ? 'Nothing needs attention. Compute when you are ready.'
              : `${blocking.length} to fix, ${warnings.length} to look at. None of it stops you computing.`}
          </p>
        </div>
        <span className={`pr-checks-badge${blocking.length ? ' is-blocking' : warnings.length ? ' is-warning' : ' is-clear'}`}>
          {blocking.length ? `${blocking.length} blocking` : warnings.length ? `${warnings.length} to review` : 'Ready'}
        </span>
      </div>

      <ul className="pr-check-list">
        {[...blocking, ...warnings, ...info].map((check) => (
          <li key={check.key} className={`pr-check is-${check.severity}`}>
            <button
              className="pr-check-head"
              onClick={() => setOpen((current) => (current === check.key ? null : check.key))}
              aria-expanded={open === check.key}
            >
              <span className="pr-check-mark" aria-hidden="true" />
              <span className="pr-check-title">{check.title}</span>
              <span className="pr-check-count">{check.count}</span>
            </button>
            {open === check.key && (
              <div className="pr-check-body">
                <p className="pr-check-detail">{check.detail}</p>
                <ul className="pr-check-names">
                  {check.names.map((name) => (
                    <li key={name}>{name}</li>
                  ))}
                  {check.count > check.names.length && (
                    <li className="muted">
                      …and {check.count - check.names.length} more
                    </li>
                  )}
                </ul>
              </div>
            )}
          </li>
        ))}

        {clear.length > 0 && (
          <li className="pr-check is-clear">
            <span className="pr-check-head">
              <span className="pr-check-mark" aria-hidden="true" />
              <span className="pr-check-title">
                {clear.length} check{clear.length === 1 ? '' : 's'} clear
              </span>
              <span className="pr-check-count">✓</span>
            </span>
          </li>
        )}
      </ul>
    </section>
  )
}

/**
 * What moved since last month, and why.
 *
 * The check a payroll manager actually runs before approving. The exceptions
 * list answers "is anything wrong with this run"; this answers the different
 * and more useful question — "is anything *different* from last month, and do I
 * know why". A salary revision, a joiner, a month of unpaid leave and a
 * fat-fingered override all look identical in a register and obvious here.
 */
function Variance({ runId }: { runId: string }) {
  const [threshold, setThreshold] = useState(10)
  const reportQ = useQuery<VarianceReport>(`pay-variance-${runId}-${threshold}`, () =>
    api.get<VarianceReport>(`/payruns/${runId}/variance?threshold_percent=${threshold}`),
  )

  if (reportQ.loading) return <Loading label="Comparing with last month…" />
  if (reportQ.error) return <ErrorNote>{reportQ.error}</ErrorNote>
  const report = reportQ.data
  if (!report) return null

  return (
    <section className="card pr-variance">
      <div className="pr-checks-head">
        <div>
          <h2 className="card-title">What changed since last month</h2>
          <p className="pr-checks-sub">
            {report.previous_period
              ? `Compared with ${report.previous_period}. ${report.unchanged} unchanged.`
              : 'No earlier run to compare against — everybody here is new.'}
          </p>
        </div>
        <label className="pr-field pr-threshold">
          <span className="pr-field-label">Flag moves over</span>
          <select value={threshold} onChange={(e) => setThreshold(Number(e.target.value))}>
            {[0, 5, 10, 20, 50].map((value) => (
              <option key={value} value={value}>
                {value === 0 ? 'anything' : `${value}%`}
              </option>
            ))}
          </select>
        </label>
      </div>

      {report.moved.length === 0 ? (
        <Empty>
          Nobody moved by more than {report.threshold_percent}%. That is the answer you want
          on an ordinary month.
        </Empty>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Employee</th>
                <th className="num">Last month</th>
                <th className="num">This month</th>
                <th className="num">Change</th>
                <th>Why</th>
              </tr>
            </thead>
            <tbody>
              {report.moved.map((row) => (
                <tr key={row.user_id}>
                  <td className="pr-title">{row.name}</td>
                  <td className="num">
                    {row.previous_net ? money(row.previous_net) : <span className="muted">—</span>}
                  </td>
                  <td className="num">{money(row.current_net)}</td>
                  <td className={`num ${row.delta < 0 ? 'pr-down' : 'pr-up'}`}>
                    {row.delta >= 0 ? '+' : '−'}
                    {money(Math.abs(row.delta))}
                    {row.previous_net > 0 && <div className="muted">{row.percent}%</div>}
                  </td>
                  <td>
                    <ul className="pr-reasons">
                      {row.reasons.map((reason) => (
                        <li key={reason}>{reason}</li>
                      ))}
                    </ul>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

function Exceptions({ run }: { run: PayRunDetail }) {
  const lop = run.payslips.filter((slip) => slip.lop_milli_days > 0)
  /* Zero and negative are one card, not two: both mean "this person's
     deductions ate their pay", and the fix is the same conversation. */
  const nothing = run.payslips.filter((slip) => slip.net <= 0)
  const unfiled = run.payslips.filter((slip) => !slip.document_id)
  const filedStage = run.status === 'approved' || run.status === 'paid'

  return (
    <div className="pr-exceptions">
      <ExceptionCard
        title="No salary structure"
        count={run.skipped.length}
        empty="Everybody active has a salary structure covering this month."
        note="Left out of the run. Set their salary, then recompute."
        names={run.skipped.map((row) => String(row.full_name))}
      />
      <ExceptionCard
        title="Loss of pay"
        count={lop.length}
        empty="Nobody lost a day this month."
        note="Unpaid days have prorated these payslips."
        names={lop.map((slip) => `${slip.user_name} · ${(slip.lop_milli_days / 1000).toFixed(1)}d`)}
      />
      <ExceptionCard
        title="Zero or negative net"
        count={nothing.length}
        empty="Every payslip pays out something."
        note="Deductions have taken the whole of the pay. Check before approving."
        names={nothing.map((slip) => `${slip.user_name} · ${money(slip.net)}`)}
        alarming
      />
      <ExceptionCard
        title="Payslip not filed"
        count={filedStage ? unfiled.length : 0}
        empty={
          filedStage
            ? 'Every payslip is filed to its employee record.'
            : 'Filing happens after approval.'
        }
        note="Approved, but no copy in the employee's documents yet."
        names={filedStage ? unfiled.map((slip) => String(slip.user_name)) : []}
      />
    </div>
  )
}

function ExceptionCard({
  title,
  count,
  empty,
  note,
  names,
  alarming,
}: {
  title: string
  count: number
  empty: string
  note: string
  names: string[]
  alarming?: boolean
}) {
  /* Five, then a count. A card that lists forty names stops being a summary and
     the table below it is the place to read forty names. */
  const shown = names.slice(0, 5)
  return (
    <section className={`pr-exception${count > 0 && alarming ? ' is-alarming' : ''}`}>
      <div className="pr-exception-head">
        <h3 className="pr-exception-title">{title}</h3>
        <span className="pr-exception-count">{count}</span>
      </div>
      {count === 0 ? (
        <p className="pr-exception-empty">{empty}</p>
      ) : (
        <>
          <ul className="pr-exception-list">
            {shown.map((name) => (
              <li key={name}>{name}</li>
            ))}
          </ul>
          {names.length > shown.length && (
            <p className="pr-exception-more">and {names.length - shown.length} more.</p>
          )}
          <p className="pr-exception-note">{note}</p>
        </>
      )}
    </section>
  )
}

function PayslipDetail({
  payslipId,
  onError,
}: {
  payslipId: string
  onError: (message: string) => void
}) {
  const slipQ = useQuery<Payslip>(`payslip-${payslipId}`, () =>
    api.get<Payslip>(`/payruns/payslips/${payslipId}`),
  )
  if (slipQ.loading) return <Loading />
  if (slipQ.error) {
    onError(slipQ.error)
    return null
  }
  if (!slipQ.data) return null
  return <PayslipCard slip={slipQ.data} />
}

/** The payslip itself. Shared with the employee's own view. */
export function PayslipCard({ slip }: { slip: Payslip }) {
  const earnings = slip.lines.filter((line) => line.kind === 'earning')
  const deductions = slip.lines.filter((line) => line.kind === 'deduction')
  /* Employer contributions are a third kind: nobody is paid them and nobody has
     them taken away, so they sit apart from both columns and touch neither
     gross nor net. They are shown because they are the other half of what this
     person costs. */
  const employer = slip.lines.filter((line) => line.kind === 'employer')

  const days = paidDays(slip) !== String(slip.month_days) ? `${paidDays(slip)} of ${slip.month_days} days paid` : `${slip.month_days} days paid`
  /* Loss of pay is already taken off the earnings above, so it is shown on its
     own and is not added to the deductions total. */
  const cut = Math.max(0, (slip.full_gross ?? slip.gross) - slip.gross)
  const lopDays = slip.lop_milli_days / 1000
  const notEmployed = slip.not_employed_days ?? 0
  const lopAmount = !cut ? 0 : notEmployed ? Math.round((slip.full_gross * lopDays) / slip.month_days) : cut
  const joinAmount = cut - lopAmount
  const lines = (rows: typeof earnings, tone: 'earn' | 'deduct' | 'employer') => rows.map((line) => (
    <div key={line.id} className="psl-line">
      <div className="psl-line-name">
        <span>{line.name}</span>
        <span className="psl-line-code">{line.code}{line.detail ? ` · ${line.detail}` : ''}</span>
      </div>
      <span className={`psl-line-amt is-${tone}`}>{tone === 'deduct' ? '−' : ''}{money(line.amount)}</span>
    </div>
  ))

  return (
    <div className="psl">
      <div className="psl-head">
        <div>
          <div className="psl-name">{slip.user_name}</div>
          <div className="psl-period">
            {slipPeriod(slip.period_label)} · {days}{slip.note ? ` · ${slip.note}` : ''}
          </div>
        </div>
      </div>

      <div className="psl-stats">
        <div className="psl-stat"><span>Gross earnings</span><b>{money(slip.gross)}</b>{cut > 0 && <small className="psl-stat-of">of {money(slip.full_gross)}</small>}</div>
        <div className="psl-stat"><span>Deductions</span><b className={slip.total_deductions ? 'is-deduct' : undefined}>{slip.total_deductions ? `−${money(slip.total_deductions)}` : money(0)}</b></div>
        <div className="psl-stat is-net"><span>Net pay</span><b>{money(slip.net)}</b></div>
        {slip.employer_contributions > 0 && (
          <div className="psl-stat"><span>Cost to company</span><b>{money(slip.gross + slip.employer_contributions)}</b></div>
        )}
      </div>

      <div className="psl-cols">
        <section className="psl-panel">
          <header className="psl-panel-head"><span>Earnings</span><b>{money(slip.gross)}</b></header>
          {lines(earnings, 'earn')}
        </section>
        <section className="psl-panel">
          <header className="psl-panel-head"><span>Deductions</span><b className={slip.total_deductions ? 'is-deduct' : undefined}>{money(slip.total_deductions)}</b></header>
          {deductions.length ? lines(deductions, 'deduct') : <p className="psl-empty">Nothing deducted this month.</p>}
          {cut > 0 && (
            <>
              <header className="psl-panel-head is-sub"><span>Loss of pay</span><b className="is-deduct">{money(cut)}</b></header>
              {lopAmount > 0 && (
                <div className="psl-line">
                  <div className="psl-line-name">
                    <span>Loss of pay (LOP)</span>
                    <span className="psl-line-code">LOP · {lopDays % 1 ? lopDays.toFixed(1) : lopDays} day{lopDays === 1 ? '' : 's'} unpaid</span>
                  </div>
                  <span className="psl-line-amt is-deduct">−{money(lopAmount)}</span>
                </div>
              )}
              {joinAmount > 0 && (
                <div className="psl-line">
                  <div className="psl-line-name">
                    <span>Before joining</span>
                    <span className="psl-line-code">{notEmployed} day{notEmployed === 1 ? '' : 's'} not employed</span>
                  </div>
                  <span className="psl-line-amt is-deduct">−{money(joinAmount)}</span>
                </div>
              )}
            </>
          )}
          {employer.length > 0 && (
            <>
              <header className="psl-panel-head is-sub"><span>Paid by the company</span><b>{money(slip.employer_contributions)}</b></header>
              {lines(employer, 'employer')}
            </>
          )}
        </section>
      </div>

      <p className="psl-foot">Income tax (TDS) is not computed yet. This payslip is gross less the deductions shown.</p>
    </div>
  )
}

/** "2026-12" → "December 2026"; anything else is shown as it came. */
function slipPeriod(label: string | null): string {
  const m = /^(\d{4})-(\d{1,2})$/.exec(label ?? "")
  return m ? periodName({ period_year: Number(m[1]), period_month: Number(m[2]) }) : (label ?? "")
}

/** Everything a signed-off run produces.
 *
 *  Only shown once the run is frozen, because that is when the server will
 *  produce any of it — a register or a filing from a draft would be figures
 *  nobody signed off, and offering buttons that always fail is worse than not
 *  offering them.
 *
 *  The bank file is a POST, not a link: it decrypts every account on the run and
 *  writes an audit row, and a GET would be prefetched and logged. */
function Outputs({
  run,
  busy,
  act,
  onError,
}: {
  run: PayRunDetail
  busy: boolean
  act: (fn: () => Promise<unknown>) => Promise<void>
  onError: (message: string) => void
}) {
  const [showRegister, setShowRegister] = useState(false)
  const stamp = run.period_label

  function fail(caught: unknown) {
    onError((caught as Error).message)
  }

  return (
    <>
      <section className="card pr-outputs2">
        <div className="pr-outputs2-head">
          <h3>Reports &amp; files</h3>
        </div>
        <div className="pr-outputs2-grid">
          <button className="pr-out" onClick={() => setShowRegister(true)}>
            <span className="pr-out-icon"><IconChart size={16} /></span>
            <span className="pr-out-text"><b>Register</b><small>View on screen</small></span>
          </button>
          <button className="pr-out"
                  onClick={() =>
                    download(`/payruns/${run.id}/register.csv`,
                             `payroll-register-${stamp}.csv`).catch(fail)}>
            <span className="pr-out-icon"><IconDownload size={16} /></span>
            <span className="pr-out-text"><b>Register CSV</b><small>Download</small></span>
          </button>
          <button className="pr-out"
                  onClick={() =>
                    downloadPost(`/payruns/${run.id}/bank-file`,
                                 `bank-transfer-${stamp}.csv`).catch(fail)}>
            <span className="pr-out-icon"><IconBuilding size={16} /></span>
            <span className="pr-out-text"><b>Bank file</b><small>Salary transfer</small></span>
          </button>
          <button className="pr-out"
                  onClick={() =>
                    download(`/payruns/${run.id}/pf-ecr`, `pf-ecr-${stamp}.txt`)
                      .catch(fail)}>
            <span className="pr-out-icon"><IconSheet size={16} /></span>
            <span className="pr-out-text"><b>PF ECR</b><small>Download</small></span>
          </button>
          <button className="pr-out"
                  onClick={() =>
                    download(`/payruns/${run.id}/esi-return`, `esi-${stamp}.csv`)
                      .catch(fail)}>
            <span className="pr-out-icon"><IconShield size={16} /></span>
            <span className="pr-out-text"><b>ESI return</b><small>Download</small></span>
          </button>
          <button className="pr-out" disabled={busy}
                  onClick={() => act(() =>
                    api.post(`/payruns/${run.id}/file-payslips`))}>
            <span className="pr-out-icon"><IconFolder size={16} /></span>
            <span className="pr-out-text"><b>File payslips</b><small>To employee documents</small></span>
          </button>
        </div>
      </section>

      {showRegister && (
        <Dialog wide className="dlg-register" title={`Payroll register · ${run.period_label}`} onClose={() => setShowRegister(false)}
          footer={<>
            <button className="btn" onClick={() => setShowRegister(false)}>Close</button>
            <button className="btn btn-primary"
                    onClick={() => download(`/payruns/${run.id}/register.csv`, `payroll-register-${stamp}.csv`).catch(fail)}>
              Download CSV
            </button>
          </>}>
          <div className="pr-register-pop">
            <RegisterTable runId={run.id} onError={onError} />
          </div>
        </Dialog>
      )}
    </>
  )
}

function RegisterTable({
  runId,
  onError,
}: {
  runId: string
  onError: (message: string) => void
}) {
  const registerQ = useQuery<PayrollRegister>(`register-${runId}`, () =>
    api.get<PayrollRegister>(`/payruns/${runId}/register`),
  )

  if (registerQ.loading) return <Loading />
  if (registerQ.error) {
    onError(registerQ.error)
    return null
  }
  if (!registerQ.data) return null
  const reg = registerQ.data

  const cell = (value: number) => (value ? money(value) : <span className="muted">—</span>)

  return (
    <>
      {reg.discrepancies.length > 0 && (
        <ErrorNote>
          The register does not agree with the run’s stored totals:{' '}
          {reg.discrepancies.join('; ')}. The register is summed from the
          payslips, so trust it over the summary above and investigate.
        </ErrorNote>
      )}
      <div className="table-wrap pr-register">
        <table className="table">
          <thead>
            <tr>
              <th>Employee</th><th className="num">Days</th>
              {reg.earning_codes.map((code) => <th key={code} className="num">{code.replace(/_/g, ' ')}</th>)}
              <th className="num">Gross</th>
              {reg.deduction_codes.map((code) => <th key={code} className="num">{code.replace(/_/g, ' ')}</th>)}
              <th className="num">Deductions</th><th className="num">Net</th>
              {reg.employer_codes.map((code) => (
                <th key={code} className="num is-employer">{code.replace(/_/g, " ")}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {reg.rows.map((row) => (
              <tr key={row.user_id}>
                <td>
                  <div className="pr-title">{row.name}</div>
                  {row.employee_code && <div className="muted">{row.employee_code}</div>}
                </td>
                <td className="num">{row.payable_days}/{row.month_days}</td>
                {reg.earning_codes.map((code) => (
                  <td key={code} className="num">{cell(row.earnings[code] ?? 0)}</td>
                ))}
                <td className="num">{money(row.gross)}</td>
                {reg.deduction_codes.map((code) => (
                  <td key={code} className="num">{cell(row.deductions[code] ?? 0)}</td>
                ))}
                <td className="num">{money(row.total_deductions)}</td>
                <td className="num"><strong>{money(row.net)}</strong></td>
                {reg.employer_codes.map((code) => (
                  <td key={code} className="num is-employer">
                    {cell(row.employer[code] ?? 0)}
                  </td>
                ))}
              </tr>
            ))}
            <tr className="pr-total-row">
              <td>Total</td><td />
              {reg.earning_codes.map((code) => (
                <td key={code} className="num">{money(reg.totals.earnings[code] ?? 0)}</td>
              ))}
              <td className="num">{money(reg.totals.gross)}</td>
              {reg.deduction_codes.map((code) => (
                <td key={code} className="num">{money(reg.totals.deductions[code] ?? 0)}</td>
              ))}
              <td className="num">{money(reg.totals.total_deductions)}</td>
              <td className="num">{money(reg.totals.net)}</td>
              {reg.employer_codes.map((code) => (
                <td key={code} className="num is-employer">
                  {money(reg.totals.employer[code] ?? 0)}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
    </>
  )
}


/* --- employee self-service ------------------------------------------------ */

/** "My payslips" — approved and paid runs only. A draft is a working figure. */
export function MyPayslips() {
  const slipsQ = useQuery<Payslip[]>('my-payslips', () =>
    api.get<Payslip[]>('/payruns/payslips/mine'),
  )
  const [open, setOpen] = useState<string | null>(null)
  const [html, setHtml] = useState<string | null>(null)
  const [viewError, setViewError] = useState<string | null>(null)
  const { pageRows: mineRows, pager: minePager } = usePaged(slipsQ.data)

  /** View shows the payslip exactly as Print lays it out, in a window over the page. */
  async function view(id: string) {
    setViewError(null)
    setOpen(id)
    setHtml(null)
    try { setHtml(await fetchPrintableHtml(`/payruns/payslips/${id}/print`)) }
    catch (caught) { setViewError((caught as Error).message) }
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>My payslips</h1>
          <p className="muted">Every month that has been signed off.</p>
        </div>
      </header>

      {slipsQ.loading ? (
        <Loading />
      ) : slipsQ.error ? (
        <ErrorNote>{slipsQ.error}</ErrorNote>
      ) : !slipsQ.data?.length ? (
        <Empty>No payslips yet.</Empty>
      ) : (
        <>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Period</th><th className="num">Gross</th>
                  <th className="num">Deductions</th><th className="num">Net</th><th />
                </tr>
              </thead>
              <tbody>
                {mineRows.map((slip) => (
                  <tr key={slip.id}>
                    <td>{slip.period_label}</td>
                    <td className="num">{money(slip.gross)}</td>
                    <td className="num">{money(slip.total_deductions)}</td>
                    <td className="num"><strong>{money(slip.net)}</strong></td>
                    <td className="row-actions">
                      <RowMenu vertical label={`More actions for ${slip.period_label}`} items={[
                        { label: 'View', icon: <IconSheet size={14} />, onClick: () => void view(slip.id) },
                        {
                          label: 'Print', icon: <IconPrinter size={14} />,
                          onClick: () => void openPrintable(`/payruns/payslips/${slip.id}/print`).catch(() => undefined),
                        },
                      ]} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager pager={minePager} noun="payslip" />
          {open && (
            <Dialog wide title={`Payslip ${slipsQ.data.find((slip) => slip.id === open)?.period_label ?? ''}`} onClose={() => { setOpen(null); setHtml(null) }}
              footer={<>
                <button className="btn" onClick={() => { setOpen(null); setHtml(null) }}>Close</button>
                <button className="btn btn-primary" onClick={() => openPrintable(`/payruns/payslips/${open}/print`).catch(() => undefined)}>Print</button>
              </>}>
              {viewError ? <ErrorNote>{viewError}</ErrorNote> : html === null ? <Loading />
                : <iframe title="Payslip" srcDoc={html} style={{ width: '100%', height: '70vh', border: 0, background: '#fff' }} />}
            </Dialog>
          )}
        </>
      )}
    </div>
  )
}

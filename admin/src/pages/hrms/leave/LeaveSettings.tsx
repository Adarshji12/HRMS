import { Fragment, useState, type FormEvent, type ReactNode } from 'react'
import { api } from '../../../lib/api'
import { useQuery } from '../../../lib/useQuery'
import { canAdminister, useAuth } from '../../../lib/auth'
import { shortDate, todayISO } from '../../../lib/format'
import { Empty, EmptyState, ErrorNote, Loading } from '../../../components/ui'
import { RowMenu } from '../../../components/RowMenu'
import { IconEdit } from '../../../components/Icons'
import Tabs, { TabPanel } from '../../../components/Tabs'
import {
  MILLI_DAYS_PER_DAY,
  MONTHS,
  days,
  errorText,
  type Holiday,
  type LeaveSettingsOut,
  type LeaveType,
} from './MyLeave'
import {
  ColumnSettings, FieldSettings, useColumns, useFieldModes, useFormColumns,
  type ColumnDef, type FieldDef, type FieldSection,
} from '../../../components/ViewSettings'
import '../../../styles/leave.css'

/**
 * Leave Settings — leave types, the holiday calendar, and the leave year.
 *
 * Two zeroes on this screen mean opposite things, and both are labelled in
 * words next to the input rather than left to the reader's memory:
 *
 *   * `carry_forward_limit_milli_days = 0` — carry **nothing**. Use it or lose
 *     it. "Carry everything" is a separate boolean, not a very large number.
 *   * `optional_holiday_quota = 0` — **unlimited**. An employee may opt into
 *     every optional holiday there is.
 *
 * `max_balance_milli_days = 0` is a third zero and means uncapped, which is at
 * least on the same side as the quota. All three are echoed live.
 */

type Section = 'types' | 'holidays' | 'year'

/** Which policy year a date falls in. Mirrors `svc.policy_year_for`: an org on
 *  an April start books March 2027 as year 2026, and reading it as the year the
 *  policy year *ends* in is an off-by-one worth somebody's whole balance. */
function policyYearFor(iso: string, startMonth: number): number {
  const year = Number(iso.slice(0, 4))
  const month = Number(iso.slice(5, 7))
  return month >= startMonth ? year : year - 1
}

function policyYearLabel(year: number, startMonth: number): string {
  if (startMonth === 1) return `${year}`
  return `${MONTHS[startMonth - 1]} ${year} – ${MONTHS[(startMonth + 10) % 12]} ${year + 1}`
}

/** Days typed in a form → integer milli-days on the wire.
 *
 *  The float lives only inside the number input, because "1.5 days" is how a
 *  policy is written down. It is rounded to an integer once, here, and never
 *  arithmetic'd afterwards — same shape as the hours→minutes conversion in
 *  `Timesheets.tsx`. */
function toMilli(value: number): number {
  if (!Number.isFinite(value) || value < 0) return 0
  return Math.round(value * MILLI_DAYS_PER_DAY)
}

/** Integer milli-days → the number to put back in a days input. Display only. */
function toDaysInput(milli: number): number {
  return milli / MILLI_DAYS_PER_DAY
}

export default function LeaveSettings() {
  const { user } = useAuth()
  const isAdmin = canAdminister(user)
  // Home's Leave card links straight to the holiday calendar with ?section=holidays.
  const [section, setSection] = useState<Section>(() => {
    const asked = new URLSearchParams(window.location.search).get('section')
    return asked === 'holidays' || asked === 'year' ? asked : 'types'
  })
  const [reloadKey, setReloadKey] = useState(0)
  const [notice, setNotice] = useState<ReactNode>(null)

  const settings = useQuery<LeaveSettingsOut>(`leave-settings:${reloadKey}`, () =>
    api.get<LeaveSettingsOut>('/leave/settings'),
  )
  const types = useQuery<LeaveType[]>(`leave-types-all:${reloadKey}`, () =>
    api.get<LeaveType[]>('/leave/types?include_inactive=true'),
  )

  function done(message: ReactNode) {
    setNotice(message)
    setReloadKey((n) => n + 1)
  }

  if (!isAdmin) {
    return (
      <div>
        <div className="page-head">
          <h1 className="page-title">Leave Settings</h1>
        </div>
        <section className="card">
          <EmptyState
            title="Administrators only"
            body="Leave types, the holiday calendar and the leave year are org-wide policy. Your own balances and applications are on My Leave."
          />
        </section>
      </div>
    )
  }

  const error = settings.error ?? types.error
  if (error) return <ErrorNote>{errorText(error)}</ErrorNote>
  if (settings.loading || types.loading || !settings.data || !types.data) return <Loading />

  const resolved = settings.data

  return (
    <div>
      <div className="page-head">
        <div>
          <h1 className="page-title">Leave Settings</h1>
          <p className="page-sub">
            What leave exists, when the days are, and when the year turns over.
          </p>
        </div>
      </div>

      {notice && <div className="notice notice-ok" style={{ marginBottom: 14 }}>{notice}</div>}

      <Tabs<Section>
        label="Leave settings"
        value={section}
        onChange={(id) => { setSection(id); setNotice(null) }}
        items={[
          { id: 'types', label: 'Leave types', badge: types.data.filter((t) => t.is_active).length },
          { id: 'holidays', label: 'Holiday calendar' },
          { id: 'year', label: 'Leave year', badge: resolved.is_configured ? undefined : 'unset' },
        ]}
      />

      <div className="lv-tab-body">
        {section === 'types' && (
          <TabPanel id="types">
            <TypesPanel types={types.data} onDone={done} />
          </TabPanel>
        )}
        {section === 'holidays' && (
          <TabPanel id="holidays">
            <HolidaysPanel settings={resolved} onDone={done} />
          </TabPanel>
        )}
        {section === 'year' && (
          <TabPanel id="year">
            <YearPanel settings={resolved} onDone={done} />
          </TabPanel>
        )}
      </div>
    </div>
  )
}

/* ------------------------------------------------------------ leave year -- */

function YearPanel({
  settings,
  onDone,
}: {
  settings: LeaveSettingsOut
  onDone: (message: ReactNode) => void
}) {
  const [month, setMonth] = useState(settings.leave_year_start_month)
  const [quota, setQuota] = useState(settings.optional_holiday_quota)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const thisYear = policyYearFor(todayISO(), month)

  async function save(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await api.put<LeaveSettingsOut>('/leave/settings', {
        leave_year_start_month: month,
        optional_holiday_quota: quota,
      })
      onDone(
        <>
          <b>Leave year saved.</b> Balances now open in {MONTHS[month - 1]}, and optional-holiday
          opt-ins are{' '}
          {quota === 0 ? 'unlimited' : `capped at ${quota} per employee`}. This is a recorded
          decision now, not a default.
        </>,
      )
    } catch (err) {
      setError(errorText(err, 'Could not save the leave year'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="card">
      {!settings.is_configured && (
        <div className="lv-unset">
          <b>Nobody has set this yet.</b> There is no leave-settings record for this organisation,
          which is a legal state and means the defaults are in force: the leave year opens in{' '}
          <b>January</b>, and optional-holiday opt-ins are <b>unlimited</b>. Those are fallbacks,
          not choices somebody made. Saving below turns them into a decision — including saving
          them exactly as they are.
        </div>
      )}
      {settings.is_configured && (
        <div className="notice" style={{ marginBottom: 16 }}>
          <b>Configured.</b> An administrator chose these values; they are not the fallbacks.
        </div>
      )}

      <form onSubmit={save}>
        <div className="settings-grid">
          <label className="setting">
            Leave year starts in
            <select value={month} onChange={(e) => setMonth(Number(e.target.value))}>
              {MONTHS.map((name, index) => (
                <option key={name} value={index + 1}>{name}</option>
              ))}
            </select>
            <span className="setting-hint">
              This is the month a balance year <i>opens</i> in. Many organisations run April to
              March; the default is a plain calendar year.
            </span>
            <div className="lv-year-preview">
              Today falls in policy year <b>{thisYear}</b> — {policyYearLabel(thisYear, month)}.
              {month !== 1 && (
                <>
                  {' '}
                  Note that {MONTHS[(month + 10) % 12]} {thisYear + 1} is booked as year{' '}
                  <b>{thisYear}</b>, not {thisYear + 1}.
                </>
              )}
            </div>
          </label>

          <label className="setting">
            Optional holidays each employee may take
            <input placeholder="12"
              type="number"
              min={0}
              max={50}
              step={1}
              value={quota}
              onChange={(e) => setQuota(Math.max(0, Math.min(50, Number(e.target.value) || 0)))}
            />
            <div className={`lv-zero${quota === 0 ? ' lv-zero-strong' : ''}`}>
              {quota === 0 ? (
                <>
                  <b>0 here means UNLIMITED</b> — every employee may opt into every optional
                  holiday on the calendar. It does not mean “none”. To allow none, mark no
                  holiday as optional.
                </>
              ) : (
                <>Each employee may opt into at most <b>{quota}</b> of the optional holidays.</>
              )}
            </div>
            <span className="setting-hint">
              An optional holiday is only a day off for the employees who chose it; everyone else
              is expected in. They pick their set on their own calendar, all at once.
            </span>
          </label>
        </div>

        {error && <div style={{ marginTop: 14 }}><ErrorNote>{error}</ErrorNote></div>}

        <div style={{ marginTop: 16 }}>
          <button className="btn btn-primary" disabled={busy}>
            {busy ? 'Saving…' : settings.is_configured ? 'Save leave year' : 'Record these as chosen'}
          </button>
        </div>
      </form>
    </section>
  )
}

/* ----------------------------------------------------------- leave types -- */

interface TypeDraft {
  name: string
  code: string
  description: string
  is_paid: boolean
  accrual_type: 'monthly' | 'yearly' | 'none'
  accrual_rate_days: number
  max_balance_days: number
  carry_forward_days: number
  carry_forward_all: boolean
  min_notice_days: number
  requires_approval: boolean
  allow_half_day: boolean
  is_comp_off: boolean
  is_encashable: boolean
  max_encash_days: number
  is_active: boolean
}

const BLANK_TYPE: TypeDraft = {
  name: '',
  code: '',
  description: '',
  is_paid: true,
  accrual_type: 'monthly',
  accrual_rate_days: 1.5,
  max_balance_days: 0,
  carry_forward_days: 0,
  carry_forward_all: false,
  min_notice_days: 0,
  requires_approval: true,
  allow_half_day: true,
  is_comp_off: false,
  is_encashable: false,
  max_encash_days: 0,
  is_active: true,
}

function formFor(leaveType: LeaveType): TypeDraft {
  return {
    name: leaveType.name,
    code: leaveType.code ?? '',
    description: leaveType.description ?? '',
    is_paid: leaveType.is_paid,
    accrual_type: leaveType.accrual_type,
    accrual_rate_days: toDaysInput(leaveType.accrual_rate_milli_days),
    max_balance_days: toDaysInput(leaveType.max_balance_milli_days),
    carry_forward_days: toDaysInput(leaveType.carry_forward_limit_milli_days),
    carry_forward_all: leaveType.carry_forward_all,
    min_notice_days: leaveType.min_notice_days,
    requires_approval: leaveType.requires_approval,
    allow_half_day: leaveType.allow_half_day,
    is_comp_off: leaveType.is_comp_off,
    is_encashable: leaveType.is_encashable,
    max_encash_days: toDaysInput(leaveType.max_encash_milli_days ?? 0),
    is_active: leaveType.is_active,
  }
}

/** In words, because the number alone is ambiguous in both directions. */
function carryForwardText(leaveType: LeaveType): string {
  if (leaveType.carry_forward_all) return 'Everything carries over'
  if (leaveType.carry_forward_limit_milli_days === 0) return 'Nothing — use it or lose it'
  return `Up to ${days(leaveType.carry_forward_limit_milli_days)} days`
}

type TypeColumn = ColumnDef & { td: (row: LeaveType) => ReactNode; className?: string; thClass?: string }

const TYPE_COLUMNS: TypeColumn[] = [
  { key: 'name', label: 'Type', locked: true, td: (leaveType) => (
    <>
      <b>{leaveType.name}</b>
      {leaveType.code && <span className="badge" style={{ marginLeft: 8 }}>{leaveType.code}</span>}
      <div className="lv-sub">
        {leaveType.is_paid ? 'Paid' : 'Unpaid'}
        {leaveType.is_comp_off && ' · comp-off'}
        {leaveType.is_encashable && ' · encashable'}
        {!leaveType.requires_approval && ' · no approval needed'}
        {!leaveType.is_active && ' · inactive'}
      </div>
    </>
  ) },
  { key: 'code', label: 'Short code', initial: false, td: (leaveType) => leaveType.code || '—' },
  { key: 'accrual', label: 'Accrual', td: (leaveType) => (
    leaveType.is_comp_off ? (
      <span className="lv-sub">From comp-off credits only</span>
    ) : leaveType.accrual_type === 'none' ? (
      <span className="lv-sub">Granted by hand</span>
    ) : (
      <>
        {days(leaveType.accrual_rate_milli_days)} / {leaveType.accrual_type === 'monthly' ? 'month' : 'year'}
      </>
    )
  ) },
  { key: 'max_balance_days', label: 'Max balance', td: (leaveType) => (
    leaveType.max_balance_milli_days === 0 ? (
      <span className="lv-sub">Uncapped (0)</span>
    ) : (
      `${days(leaveType.max_balance_milli_days)} days`
    )
  ) },
  { key: 'carry_forward', label: 'Carry-forward', td: (leaveType) => carryForwardText(leaveType) },
  { key: 'min_notice_days', label: 'Notice', className: 'num lv-mono', td: (leaveType) => leaveType.min_notice_days || '—' },
  { key: 'allow_half_day', label: 'Half day', td: (leaveType) => (leaveType.allow_half_day ? 'Allowed' : 'No') },
  { key: 'is_paid', label: 'Paid', initial: false, td: (leaveType) => (leaveType.is_paid ? 'Paid' : 'Unpaid') },
  { key: 'requires_approval', label: 'Needs approval', initial: false, td: (leaveType) => (leaveType.requires_approval ? 'Yes' : 'No') },
  { key: 'is_comp_off', label: 'This is the comp-off type', initial: false, td: (leaveType) => (leaveType.is_comp_off ? 'Yes' : 'No') },
  { key: 'is_encashable', label: 'Encashable', initial: false, td: (leaveType) => (leaveType.is_encashable ? 'Yes' : 'No') },
  { key: 'max_encash_days', label: 'Max encash days', initial: false, className: 'num lv-mono', thClass: 'num',
    td: (leaveType) => (leaveType.max_encash_milli_days ? days(leaveType.max_encash_milli_days) : '—') },
  { key: 'is_active', label: 'Active', initial: false, td: (leaveType) => (leaveType.is_active ? 'Yes' : 'No') },
  { key: 'description', label: 'Description', initial: false, td: (leaveType) => leaveType.description || '—' },
]

/* Name, accrual type and rate are fixed: the server needs a name, and refuses a
   monthly or yearly type without a positive rate, so those cannot be hidden. */
const TYPE_FIELDS: FieldDef[] = [
  { key: 'name', label: 'Name', section: 'basics', fixed: true },
  { key: 'code', label: 'Short code', section: 'basics' },
  { key: 'accrual_type', label: 'Accrues', section: 'basics', fixed: true },
  { key: 'accrual_rate_days', label: 'Accrual rate', section: 'basics', fixed: true },
  { key: 'max_balance_days', label: 'Maximum balance', section: 'basics', optionalOnly: true },
  { key: 'carry_forward', label: 'Carry-forward', section: 'basics', optionalOnly: true },
  { key: 'min_notice_days', label: 'Notice required', section: 'basics', optionalOnly: true },
  { key: 'is_paid', label: 'Paid', section: 'options', optionalOnly: true },
  { key: 'requires_approval', label: 'Needs approval', section: 'options', optionalOnly: true },
  { key: 'allow_half_day', label: 'Half days allowed', section: 'options', optionalOnly: true },
  { key: 'is_comp_off', label: 'This is the comp-off type', section: 'options', optionalOnly: true },
  { key: 'is_encashable', label: 'Encashable on exit', section: 'options', optionalOnly: true },
  { key: 'max_encash_days', label: 'Max encash days', section: 'options', optionalOnly: true },
  { key: 'is_active', label: 'Active', section: 'options', optionalOnly: true },
  { key: 'description', label: 'Description', section: 'description' },
]
const TYPE_SECTIONS: FieldSection[] = [
  { id: 'basics', label: 'Leave type' },
  { id: 'options', label: 'Options' },
  { id: 'description', label: 'Description' },
]

type HolidayColumn = ColumnDef & { td: (row: Holiday) => ReactNode; className?: string; thClass?: string }

const HOLIDAY_COLUMNS: HolidayColumn[] = [
  { key: 'holiday_date', label: 'Date', locked: true, className: 'lv-mono', td: (holiday) => (
    <>
      <b>{shortDate(holiday.holiday_date)}</b>
      <div className="lv-sub">{holiday.holiday_date}</div>
    </>
  ) },
  { key: 'name', label: 'Holiday', td: (holiday) => (
    <>
      {holiday.name}
      {holiday.description && <div className="lv-sub">{holiday.description}</div>}
    </>
  ) },
  { key: 'kind', label: 'Kind', td: (holiday) => (
    <>
      {holiday.is_optional ? (
        <span className="badge badge-warn">Optional</span>
      ) : (
        <span className="badge">Everyone</span>
      )}
      {!holiday.is_active && <span className="badge" style={{ marginLeft: 6 }}>Inactive</span>}
    </>
  ) },
  { key: 'opted', label: 'Opted in', className: 'num lv-mono', thClass: 'num', td: (holiday) => (
    holiday.is_optional ? (holiday.opt_in_count ?? 0) : '—'
  ) },
  { key: 'description', label: 'Description', initial: false, td: (holiday) => holiday.description || '—' },
  { key: 'is_optional', label: 'Optional — employees opt in', initial: false, td: (holiday) => (holiday.is_optional ? 'Yes' : 'No') },
  { key: 'is_active', label: 'Active', initial: false, td: (holiday) => (holiday.is_active ? 'Yes' : 'No') },
  { key: 'weekday', label: 'Weekday', initial: false, td: (holiday) => new Date(`${holiday.holiday_date}T12:00:00`).toLocaleDateString(undefined, { weekday: 'long' }) },
]

const HOLIDAY_FIELDS: FieldDef[] = [
  { key: 'holiday_date', label: 'Date', section: 'holiday', fixed: true },
  { key: 'name', label: 'Name', section: 'holiday', fixed: true },
  { key: 'description', label: 'Description', section: 'holiday' },
  { key: 'is_optional', label: 'Optional — employees opt in', section: 'options', optionalOnly: true },
  { key: 'is_active', label: 'Active', section: 'options', optionalOnly: true },
]
const HOLIDAY_SECTIONS: FieldSection[] = [
  { id: 'holiday', label: 'Holiday' },
  { id: 'options', label: 'Options' },
]

const star = (on: boolean) => (on ? <span className="lf-req"> *</span> : null)

function TypesPanel({
  types,
  onDone,
}: {
  types: LeaveType[]
  onDone: (message: ReactNode) => void
}) {
  const [editing, setEditing] = useState<string | 'new' | null>(null)
  const hasCompOff = types.some((t) => t.is_comp_off)
  const typeCols = useFormColumns('leave-type-form', TYPE_FIELDS, TYPE_COLUMNS, [], false)
  const columns = useColumns('leave-types', typeCols)

  return (
    <section className="card">
      <div className="card-head">
        <h2 className="card-title">Leave types</h2>
        <div className="card-tools">
          <ColumnSettings defs={typeCols} order={columns.pref.order} hidden={columns.pref.hidden}
                          onSave={columns.save} onReset={columns.reset} />
          <button className="btn btn-sm" onClick={() => setEditing(editing === 'new' ? null : 'new')}>
            {editing === 'new' ? 'Cancel' : 'New leave type'}
          </button>
        </div>
      </div>

      {editing === 'new' && (
        <TypeForm
          initial={BLANK_TYPE}
          compOffTaken={hasCompOff}
          onCancel={() => setEditing(null)}
          onSaved={(name) => {
            setEditing(null)
            onDone(<><b>{name}</b> created. Employees can apply for it straight away.</>)
          }}
        />
      )}

      {types.length === 0 ? (
        <EmptyState
          title="No leave types yet"
          body={
            <>
              Nothing works until at least one exists — no balances, no applications, no
              approvals. Most organisations start with three: <b>Casual Leave</b> and{' '}
              <b>Sick Leave</b> accruing monthly, and <b>Earned Leave</b> accruing yearly with a
              carry-forward limit. Add a comp-off type later if you grant days back for weekend
              work.
            </>
          }
        />
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                {columns.visible.map((col) => (
                  <th key={col.key} className={(col as TypeColumn).thClass}>{col.label}</th>
                ))}
                <th />
              </tr>
            </thead>
            <tbody>
              {types.map((leaveType) => [
                <tr key={leaveType.id} className={leaveType.is_active ? undefined : 'lv-past'}>
                  {columns.visible.map((col) => (
                    <td key={col.key} className={(col as TypeColumn).className}>{(col as TypeColumn).td(leaveType)}</td>
                  ))}
                  <td className="num">
                    <RowMenu vertical label={`More actions for ${leaveType.name}`} items={[
                      {
                        label: editing === leaveType.id ? 'Close' : 'Edit', icon: <IconEdit size={14} />,
                        onClick: () => setEditing(editing === leaveType.id ? null : leaveType.id),
                      },
                    ]} />
                  </td>
                </tr>,
                editing === leaveType.id ? (
                  <tr key={`${leaveType.id}-edit`}>
                    <td colSpan={columns.visible.length + 1}>
                      <TypeForm
                        initial={formFor(leaveType)}
                        id={leaveType.id}
                        compOffTaken={hasCompOff && !leaveType.is_comp_off}
                        onCancel={() => setEditing(null)}
                        onSaved={(name) => {
                          setEditing(null)
                          onDone(
                            <>
                              <b>{name}</b> updated. Leave already applied for keeps the duration
                              it was frozen with.
                            </>,
                          )
                        }}
                      />
                    </td>
                  </tr>
                ) : null,
              ])}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

function TypeForm({
  initial,
  id,
  compOffTaken,
  onCancel,
  onSaved,
}: {
  initial: TypeDraft
  id?: string
  compOffTaken: boolean
  onCancel: () => void
  onSaved: (name: string) => void
}) {
  const [form, setForm] = useState<TypeDraft>(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fields = useFieldModes('leave-type-form', TYPE_FIELDS)
  const fm = fields.mode
  const rq = (key: string) => fm(key) === 'mandatory'

  function patch(next: Partial<TypeDraft>) {
    setForm((prev) => {
      const merged = { ...prev, ...next }
      /* A comp-off type never accrues on a schedule — its balance is a
         projection of the credit ledger, and a second writer is exactly what
         D-022 exists to prevent. The server refuses this combination with a
         422; the form should not offer it. */
      if (merged.is_comp_off) merged.accrual_type = 'none'
      return merged
    })
  }

  const rateNeeded = form.accrual_type !== 'none'
  const rateMissing = rateNeeded && form.accrual_rate_days <= 0

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (rateMissing) {
      setError(
        'A monthly or yearly type must accrue something. Set a rate, or choose “granted by hand” ' +
          'if it is topped up manually — a scheduled type with a zero rate looks to the employee ' +
          'exactly like a broken accrual job.',
      )
      return
    }
    if ((rq('code') && !form.code.trim()) || (rq('description') && !form.description.trim())) {
      setError('Fill in the fields marked *.')
      return
    }
    setBusy(true)
    setError(null)
    const payload = {
      name: form.name.trim(),
      code: form.code.trim() || null,
      description: form.description.trim() || null,
      is_paid: form.is_paid,
      accrual_type: form.accrual_type,
      accrual_rate_milli_days: form.accrual_type === 'none' ? 0 : toMilli(form.accrual_rate_days),
      max_balance_milli_days: toMilli(form.max_balance_days),
      carry_forward_limit_milli_days: toMilli(form.carry_forward_days),
      carry_forward_all: form.carry_forward_all,
      min_notice_days: Math.max(0, Math.round(form.min_notice_days)),
      requires_approval: form.requires_approval,
      allow_half_day: form.allow_half_day,
      is_comp_off: form.is_comp_off,
      is_encashable: form.is_encashable,
      max_encash_milli_days: form.is_encashable ? toMilli(form.max_encash_days) : 0,
      is_active: form.is_active,
    }
    try {
      if (id) await api.put<LeaveType>(`/leave/types/${id}`, payload)
      else await api.post<LeaveType>('/leave/types', payload)
      onSaved(payload.name)
    } catch (err) {
      setError(errorText(err, 'Could not save that leave type'))
    } finally {
      setBusy(false)
    }
  }

  const fieldNodes: Record<string, ReactNode> = {
    name: (
      <label className="setting">
        Name
        <input
          value={form.name}
          maxLength={120}
          required
          onChange={(e) => patch({ name: e.target.value })}
          placeholder="Casual Leave"
        />
      </label>
    ),
    code: fm('code') !== 'hide' && (
      <label className="setting">
        Short code{star(rq('code'))} <span className="setting-hint">{rq('code') ? 'Shows next to the balance.' : 'Optional. Shows next to the balance.'}</span>
        <input
          value={form.code}
          maxLength={16}
          onChange={(e) => patch({ code: e.target.value })}
          placeholder="CL"
        />
      </label>
    ),
    accrual_type: (
      <label className="setting">
        Accrues
        <select
          value={form.accrual_type}
          disabled={form.is_comp_off}
          onChange={(e) => patch({ accrual_type: e.target.value as TypeDraft['accrual_type'] })}
        >
          <option value="monthly">Monthly</option>
          <option value="yearly">Yearly</option>
          <option value="none">Not on a schedule — granted by hand</option>
        </select>
        {form.is_comp_off && (
          <span className="setting-hint">
            Fixed for a comp-off type: its balance comes from comp-off credits, which are its
            only writer.
          </span>
        )}
      </label>
    ),
    accrual_rate_days: rateNeeded && (
      <label className="setting">
        Rate, in days per {form.accrual_type === 'monthly' ? 'month' : 'year'}
        <input placeholder="1.5"
          type="number"
          min={0}
          step={0.25}
          value={form.accrual_rate_days}
          onChange={(e) => patch({ accrual_rate_days: Number(e.target.value) })}
        />
        <span className="setting-hint">
          Stored as {toMilli(form.accrual_rate_days)} milli-days — a thousandth of a day, so
          half days are exact.
        </span>
      </label>
    ),
    max_balance_days: fm('max_balance_days') !== 'hide' && (
      <label className="setting">
        Maximum balance, in days
        <input placeholder="30"
          type="number"
          min={0}
          step={0.5}
          value={form.max_balance_days}
          onChange={(e) => patch({ max_balance_days: Number(e.target.value) })}
        />
        <div className={`lv-zero${form.max_balance_days === 0 ? ' lv-zero-strong' : ''}`}>
          {form.max_balance_days === 0
            ? '0 here means UNCAPPED — the balance keeps accruing with no ceiling.'
            : `Accrual stops once the balance reaches ${form.max_balance_days} days.`}
        </div>
      </label>
    ),
    carry_forward: fm('carry_forward') !== 'hide' && (
      <div className="setting">
        Carry-forward at the end of the leave year
        <label className="check-field" style={{ marginBottom: 6 }}>
          <input
            type="checkbox"
            checked={form.carry_forward_all}
            onChange={(e) => patch({ carry_forward_all: e.target.checked })}
          />
          <span>Carry everything over</span>
        </label>
        {!form.carry_forward_all && (
          <>
            <input placeholder="10"
              type="number"
              min={0}
              step={0.5}
              value={form.carry_forward_days}
              onChange={(e) => patch({ carry_forward_days: Number(e.target.value) })}
            />
            <div className={`lv-zero${form.carry_forward_days === 0 ? ' lv-zero-strong' : ''}`}>
              {form.carry_forward_days === 0 ? (
                <>
                  <b>0 here means NOTHING carries over</b> — use it or lose it. This is the
                  opposite of the zero on “maximum balance”. To carry everything, tick the box
                  above rather than typing a large number.
                </>
              ) : (
                <>At most <b>{form.carry_forward_days}</b> days follow the employee into the next leave year; the rest lapses.</>
              )}
            </div>
          </>
        )}
      </div>
    ),
    min_notice_days: fm('min_notice_days') !== 'hide' && (
      <label className="setting">
        Notice required, in days
        <input placeholder="3"
          type="number"
          min={0}
          max={365}
          step={1}
          value={form.min_notice_days}
          onChange={(e) => patch({ min_notice_days: Number(e.target.value) })}
        />
        <span className="setting-hint">
          Enforced on the employee, waived for anyone filing on their behalf — HR back-filling
          last month from a spreadsheet has to be possible. 0 for no notice.
        </span>
      </label>
    ),
    is_paid: fm('is_paid') !== 'hide' && (
      <label className="check-field">
        <input type="checkbox" checked={form.is_paid} onChange={(e) => patch({ is_paid: e.target.checked })} />
        <span>Paid</span>
      </label>
    ),
    requires_approval: fm('requires_approval') !== 'hide' && (
      <label className="check-field">
        <input
          type="checkbox"
          checked={form.requires_approval}
          onChange={(e) => patch({ requires_approval: e.target.checked })}
        />
        <span>Needs approval</span>
      </label>
    ),
    allow_half_day: fm('allow_half_day') !== 'hide' && (
      <label className="check-field">
        <input
          type="checkbox"
          checked={form.allow_half_day}
          onChange={(e) => patch({ allow_half_day: e.target.checked })}
        />
        <span>Half days allowed</span>
      </label>
    ),
    is_comp_off: fm('is_comp_off') !== 'hide' && (
      <label className="check-field">
        <input
          type="checkbox"
          checked={form.is_comp_off}
          disabled={compOffTaken}
          onChange={(e) => patch({ is_comp_off: e.target.checked })}
        />
        <span>This is the comp-off type</span>
      </label>
    ),
    is_encashable: fm('is_encashable') !== 'hide' && (
      <label className="check-field">
        <input
          type="checkbox"
          checked={form.is_encashable}
          onChange={(e) => patch({ is_encashable: e.target.checked })}
        />
        <span>Encashable on exit</span>
      </label>
    ),
    max_encash_days: form.is_encashable && fm('max_encash_days') !== 'hide' && (
      <label className="setting">
        Max encash days
        <input placeholder="30" type="number" min={0} step={0.5} value={form.max_encash_days}
          onChange={(e) => patch({ max_encash_days: Number(e.target.value) })} />
        <div className="lv-zero">{form.max_encash_days === 0 ? '0 = the whole balance is paid.' : `At most ${form.max_encash_days} days are paid in Full & Final.`}</div>
      </label>
    ),
    is_active: fm('is_active') !== 'hide' && (
      <label className="check-field">
        <input type="checkbox" checked={form.is_active} onChange={(e) => patch({ is_active: e.target.checked })} />
        <span>Active</span>
      </label>
    ),
    description: fm('description') !== 'hide' && (
      <label className="setting" style={{ marginTop: 14 }}>
        Description{star(rq('description'))} <span className="setting-hint">{rq('description') ? 'Shown to employees.' : 'Optional. Shown to employees.'}</span>
        <textarea placeholder="e.g. Paid leave for personal or family needs"
          className="set-textarea"
          value={form.description}
          maxLength={2000}
          onChange={(e) => patch({ description: e.target.value })}
        />
      </label>
    ),
  }
  const fieldsOf = (section: string) =>
    fields.orderOf(section).map((key) => <Fragment key={key}>{fieldNodes[key]}</Fragment>)

  return (
    <form className="lv-form" onSubmit={submit}>
      <div className="lf-settings">
        <FieldSettings defs={TYPE_FIELDS} sections={TYPE_SECTIONS} modes={fields.modes} order={fields.order}
                       onSave={fields.save} onReset={fields.reset} title="Leave type fields" />
      </div>
      {error && <div style={{ marginBottom: 12 }}><ErrorNote>{error}</ErrorNote></div>}

      <div className="settings-grid">
        {fieldsOf('basics')}
      </div>

      <div className="filter-row" style={{ marginTop: 14, marginBottom: 0 }}>
        {fieldsOf('options')}
      </div>

      {compOffTaken && (
        <p className="setting-hint" style={{ marginTop: 8 }}>
          This organisation already has a comp-off type, and there can only be one — two would
          give the credit ledger two balances to keep in step.
        </p>
      )}
      {form.is_encashable && (
        <p className="setting-hint" style={{ marginTop: 8 }}>
          An unused balance of this type is paid out in the full-and-final settlement, at
          basic ÷ 26 by default. Earned leave is normally encashable; casual and sick leave
          normally are not.
        </p>
      )}
      {!form.requires_approval && (
        <p className="setting-hint" style={{ marginTop: 8 }}>
          Without approval this type is a declaration: applying debits the balance immediately and
          nothing lands in a manager’s queue.
        </p>
      )}

      {fieldsOf('description')}

      <div className="lv-actions" style={{ marginTop: 14 }}>
        <button className="btn btn-primary" disabled={busy || !form.name.trim()}>
          {busy ? 'Saving…' : id ? 'Save changes' : 'Create leave type'}
        </button>
        <button type="button" className="btn" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </form>
  )
}

/* ------------------------------------------------------- holiday calendar -- */

interface HolidayDraft {
  holiday_date: string
  name: string
  description: string
  is_optional: boolean
  is_active: boolean
}

function HolidaysPanel({
  settings,
  onDone,
}: {
  settings: LeaveSettingsOut
  onDone: (message: ReactNode) => void
}) {
  const currentYear = policyYearFor(todayISO(), settings.leave_year_start_month)
  const [year, setYear] = useState(currentYear)
  const [editing, setEditing] = useState<string | 'new' | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const holidayCols = useFormColumns('leave-holiday-form', HOLIDAY_FIELDS, HOLIDAY_COLUMNS, [], false)
  const columns = useColumns('leave-holidays', holidayCols)

  const holidays = useQuery<Holiday[]>(`leave-holidays:${year}:${reloadKey}`, () =>
    api.get<Holiday[]>(`/leave/holidays?year=${year}&include_inactive=true`),
  )

  function done(message: ReactNode) {
    setEditing(null)
    setReloadKey((n) => n + 1)
    onDone(message)
  }

  const rows = holidays.data ?? []
  const optional = rows.filter((h) => h.is_optional && h.is_active)

  return (
    <section className="card">
      <div className="card-head">
        <h2 className="card-title">Holiday calendar</h2>
        <div className="card-tools">
          <label className="field">
            Policy year
            <select value={year} onChange={(e) => setYear(Number(e.target.value))}>
              {[currentYear - 1, currentYear, currentYear + 1].map((y) => (
                <option key={y} value={y}>{policyYearLabel(y, settings.leave_year_start_month)}</option>
              ))}
            </select>
          </label>
          <ColumnSettings defs={holidayCols} order={columns.pref.order} hidden={columns.pref.hidden}
                          onSave={columns.save} onReset={columns.reset} />
          <button className="btn btn-sm" onClick={() => setEditing(editing === 'new' ? null : 'new')}>
            {editing === 'new' ? 'Cancel' : 'Add holiday'}
          </button>
        </div>
      </div>

      <p className="lv-note" style={{ marginTop: -4, marginBottom: 14 }}>
        A holiday inside a leave range is skipped, so it does not spend balance. Editing this
        calendar changes what <i>future</i> applications cost and nothing else — anything already
        applied for keeps the duration frozen onto it.
        {optional.length > 0 && (
          <>
            {' '}
            {optional.length} of these are optional, and{' '}
            {settings.optional_holidays_are_unlimited ? (
              <b>each employee may opt into all of them (quota 0 = unlimited)</b>
            ) : (
              <b>each employee may opt into {settings.optional_holiday_quota} of them</b>
            )}
            . An optional holiday is not a day off for anyone who did not choose it.
          </>
        )}
      </p>

      {editing === 'new' && (
        <HolidayForm
          initial={{
            holiday_date: todayISO(),
            name: '',
            description: '',
            is_optional: false,
            is_active: true,
          }}
          onCancel={() => setEditing(null)}
          onSaved={(name) => done(<><b>{name}</b> added to the calendar.</>)}
        />
      )}

      {holidays.loading ? (
        <Loading />
      ) : holidays.error ? (
        <ErrorNote>{errorText(holidays.error)}</ErrorNote>
      ) : rows.length === 0 ? (
        <EmptyState
          title={`No holidays in ${policyYearLabel(year, settings.leave_year_start_month)}`}
          body={
            <>
              A new organisation starts with an empty calendar, which means every date costs
              balance. Add the public holidays for this year first, then mark any restricted or
              festival days as <b>optional</b> so employees can choose between them.
            </>
          }
        />
      ) : (
        <div className={`table-wrap${holidays.refetching ? ' refetching' : ''}`}>
          <table>
            <thead>
              <tr>
                {columns.visible.map((col) => (
                  <th key={col.key} className={(col as HolidayColumn).thClass}>{col.label}</th>
                ))}
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((holiday) => [
                <tr
                  key={holiday.id}
                  className={
                    !holiday.is_active
                      ? 'lv-past'
                      : holiday.is_optional
                        ? 'lv-holiday-optional'
                        : undefined
                  }
                >
                  {columns.visible.map((col) => (
                    <td key={col.key} className={(col as HolidayColumn).className}>{(col as HolidayColumn).td(holiday)}</td>
                  ))}
                  <td className="num">
                    <RowMenu vertical label={`More actions for ${holiday.name}`} items={[
                      {
                        label: editing === holiday.id ? 'Close' : 'Edit', icon: <IconEdit size={14} />,
                        onClick: () => setEditing(editing === holiday.id ? null : holiday.id),
                      },
                    ]} />
                  </td>
                </tr>,
                editing === holiday.id ? (
                  <tr key={`${holiday.id}-edit`}>
                    <td colSpan={columns.visible.length + 1}>
                      <HolidayForm
                        id={holiday.id}
                        initial={{
                          holiday_date: holiday.holiday_date,
                          name: holiday.name,
                          description: holiday.description ?? '',
                          is_optional: holiday.is_optional,
                          is_active: holiday.is_active,
                        }}
                        optInCount={holiday.opt_in_count ?? 0}
                        onCancel={() => setEditing(null)}
                        onSaved={(name) => done(<><b>{name}</b> updated.</>)}
                        onDeleted={(name) => done(<><b>{name}</b> removed from the calendar.</>)}
                      />
                    </td>
                  </tr>
                ) : null,
              ])}
            </tbody>
          </table>
        </div>
      )}

      {rows.length > 0 && optional.length === 0 && (
        <Empty>
          No optional holidays this year. Mark a holiday optional when it is one of several
          festival days people choose between rather than a day the whole company is closed.
        </Empty>
      )}
    </section>
  )
}

function HolidayForm({
  initial,
  id,
  optInCount = 0,
  onCancel,
  onSaved,
  onDeleted,
}: {
  initial: HolidayDraft
  id?: string
  optInCount?: number
  onCancel: () => void
  onSaved: (name: string) => void
  onDeleted?: (name: string) => void
}) {
  const [form, setForm] = useState<HolidayDraft>(initial)
  const [busy, setBusy] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fields = useFieldModes('leave-holiday-form', HOLIDAY_FIELDS)
  const fm = fields.mode
  const rq = (key: string) => fm(key) === 'mandatory'

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (rq('description') && !form.description.trim()) {
      setError('Fill in the fields marked *.')
      return
    }
    setBusy(true)
    setError(null)
    const payload = {
      holiday_date: form.holiday_date,
      name: form.name.trim(),
      description: form.description.trim() || null,
      is_optional: form.is_optional,
      is_active: form.is_active,
    }
    try {
      if (id) await api.put<Holiday>(`/leave/holidays/${id}`, payload)
      else await api.post<Holiday>('/leave/holidays', payload)
      onSaved(payload.name)
    } catch (err) {
      setError(errorText(err, 'Could not save that holiday'))
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    if (!id) return
    setBusy(true)
    setError(null)
    try {
      await api.del(`/leave/holidays/${id}`)
      onDeleted?.(form.name)
    } catch (err) {
      setError(errorText(err, 'Could not remove that holiday'))
    } finally {
      setBusy(false)
    }
  }

  const fieldNodes: Record<string, ReactNode> = {
    holiday_date: (
      <label className="setting">
        Date
        <input
          type="date"
          value={form.holiday_date}
          required
          onChange={(e) => setForm({ ...form, holiday_date: e.target.value })}
        />
      </label>
    ),
    name: (
      <label className="setting">
        Name
        <input
          value={form.name}
          maxLength={160}
          required
          onChange={(e) => setForm({ ...form, name: e.target.value })}
          placeholder="Republic Day"
        />
      </label>
    ),
    description: fm('description') !== 'hide' && (
      <label className="setting">
        Description{star(rq('description'))} {!rq('description') && <span className="setting-hint">Optional.</span>}
        <input placeholder="e.g. Applies to the 1st and 3rd Saturday"
          value={form.description}
          maxLength={2000}
          onChange={(e) => setForm({ ...form, description: e.target.value })}
        />
      </label>
    ),
    is_optional: fm('is_optional') !== 'hide' && (
      <label className="check-field">
        <input
          type="checkbox"
          checked={form.is_optional}
          onChange={(e) => setForm({ ...form, is_optional: e.target.checked })}
        />
        <span>Optional — employees opt in</span>
      </label>
    ),
    is_active: fm('is_active') !== 'hide' && (
      <label className="check-field">
        <input
          type="checkbox"
          checked={form.is_active}
          onChange={(e) => setForm({ ...form, is_active: e.target.checked })}
        />
        <span>Active</span>
      </label>
    ),
  }
  const fieldsOf = (section: string) =>
    fields.orderOf(section).map((key) => <Fragment key={key}>{fieldNodes[key]}</Fragment>)

  return (
    <form className="lv-form" onSubmit={submit}>
      <div className="lf-settings">
        <FieldSettings defs={HOLIDAY_FIELDS} sections={HOLIDAY_SECTIONS} modes={fields.modes} order={fields.order}
                       onSave={fields.save} onReset={fields.reset} title="Holiday fields" />
      </div>
      {error && <div style={{ marginBottom: 12 }}><ErrorNote>{error}</ErrorNote></div>}
      <div className="settings-grid">
        {fieldsOf('holiday')}
      </div>

      <div className="filter-row" style={{ marginTop: 14, marginBottom: 0 }}>
        {fieldsOf('options')}
      </div>

      {form.is_optional && (
        <p className="setting-hint" style={{ marginTop: 8 }}>
          Only the employees who opt in are off; everyone else is expected at work and spends
          balance if they take it.
          {optInCount > 0 && <> {optInCount} {optInCount === 1 ? 'person has' : 'people have'} opted in so far.</>}
        </p>
      )}

      <div className="lv-actions" style={{ marginTop: 14 }}>
        <button className="btn btn-primary" disabled={busy || !form.name.trim()}>
          {busy ? 'Saving…' : id ? 'Save holiday' : 'Add holiday'}
        </button>
        <button type="button" className="btn" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
        {id && onDeleted && !confirmDelete && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConfirmDelete(true)} disabled={busy}>
            Remove…
          </button>
        )}
        {id && onDeleted && confirmDelete && (
          <>
            <button type="button" className="btn btn-sm" onClick={remove} disabled={busy}>
              {busy ? 'Removing…' : 'Yes, remove it'}
            </button>
            <span className="setting-hint">
              Removing it deletes any opt-ins. Leave already applied for keeps its frozen
              duration; only future applications change. To stop it applying without losing the
              record, untick <b>Active</b> instead.
            </span>
          </>
        )}
      </div>
    </form>
  )
}

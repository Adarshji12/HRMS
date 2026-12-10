import { useState } from 'react'
import { api } from '../../api'
import { Badge, Chips, RecordCard, SelectField } from '../../kit'
import { Empty, ErrorBox, Spinner, useLoad } from '../../ui'

/** Port of WorkforceOverview: one company's leave across a year (GET /leave/overview). Read-only, team viewers only. */
interface Overview {
  year: number; month: number; headcount: number
  by_type: { leave_type_id: string; code: string | null; name: string; milli_days: number }[]
  by_month: { month: number; milli_days: number }[]
  optional_holidays: { holiday_id: string; name: string; holiday_date: string; employees: number }[]
  on_leave: { user_id: string; user_name: string; employee_code: string | null; leave_type_name: string; start_date: string; end_date: string; milli_days: number; is_half_day: boolean }[]
  window_start: string; window_end: string
}
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const MONTH_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const D = (milli: number) => Math.round(milli / 100) / 10
const label = (milli: number) => `${D(milli)} ${D(milli) === 1 ? 'day' : 'days'}`
const COLORS = ['#4f46e5', '#f59e0b', '#0d9488', '#f43f5e', '#16a34a']

type Win = 'week' | 'next' | 'month'
const iso = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10)
function windowRange(kind: Win) {
  const t = new Date()
  const monday = new Date(t); monday.setDate(t.getDate() - ((t.getDay() + 6) % 7))
  if (kind === 'month') return { start: iso(new Date(t.getFullYear(), t.getMonth(), 1)), end: iso(new Date(t.getFullYear(), t.getMonth() + 1, 0)) }
  const s = new Date(monday); if (kind === 'next') s.setDate(monday.getDate() + 7)
  const e = new Date(s); e.setDate(s.getDate() + 6)
  return { start: iso(s), end: iso(e) }
}

export default function Workforce({ selfId }: { selfId: string }) {
  const now = new Date()
  const [year, setYear] = useState(now.getFullYear())
  const [month, setMonth] = useState(now.getMonth() + 1)
  const [win, setWin] = useState<Win>('week')
  const r = windowRange(win)
  const q = useLoad(() => api.get<Overview>(`/leave/overview?year=${year}&month=${month}&window_start=${r.start}&window_end=${r.end}`), [year, month, win])
  const d = q.data
  if (q.error) return <ErrorBox text={q.error} retry={q.reload} />
  if (!d) return <Spinner />

  const monthDays = MONTHS.map((_, i) => D(d.by_month[i]?.milli_days ?? 0))
  const yearTotal = monthDays.reduce((n, v) => n + v, 0)
  const monthTotal = monthDays[month - 1] ?? 0
  const peak = Math.max(0, ...monthDays)
  const peakIdx = peak > 0 ? monthDays.indexOf(peak) : -1
  const used = d.by_type.filter((t) => t.milli_days > 0)
  const typeTotal = used.reduce((n, t) => n + t.milli_days, 0)
  const colorOf = (id: string) => { const i = d.by_type.findIndex((t) => t.leave_type_id === id); return i >= 0 && i < COLORS.length ? COLORS[i] : '#94a3b8' }
  const rsvp = d.optional_holidays.reduce((n, h) => n + h.employees, 0)
  const top = d.optional_holidays.reduce<typeof d.optional_holidays[number] | null>((b, h) => (h.employees > 0 && (!b || h.employees > b.employees) ? h : b), null)
  const away = new Set(d.on_leave.map((x) => x.user_id)).size

  return (
    <div className="ov-stack">
      <SelectField label="Year" value={String(year)} onChange={(v) => setYear(Number(v) || year)} placeholder="Year"
        options={[now.getFullYear() + 1, now.getFullYear(), now.getFullYear() - 1, now.getFullYear() - 2].map((y) => ({ value: String(y), label: `Jan ${y} – Dec ${y}` }))} />
      <div className="grid2">
        <div className="card"><small className="muted">Selected period</small><p className="big">{MONTHS[month - 1]} {year}</p><small className="muted">{d.headcount} people in view</small></div>
        <div className="card"><small className="muted">Monthly leave taken</small><p className="big">{monthTotal} {monthTotal === 1 ? 'day' : 'days'}</p><small className="muted">{monthTotal === 0 ? 'Zero absences logged' : `Approved leave in ${MONTH_LONG[month - 1]}`}</small></div>
        <div className="card"><small className="muted">{year} annual utilization</small><p className="big">{yearTotal} {yearTotal === 1 ? 'day' : 'days'}</p><small className="muted">{peakIdx >= 0 ? `Peak in ${MONTHS[peakIdx]}` : 'No approved leave yet'}</small></div>
        <div className="card"><small className="muted">Optional holiday RSVPs</small><p className="big">{rsvp} {rsvp === 1 ? 'person' : 'people'}</p><small className="muted">{top ? top.name : d.optional_holidays.length === 0 ? 'No optional holidays' : 'Nobody has opted in'}</small></div>
      </div>

      <h2>Leave velocity · {year}</h2>
      <Chips options={MONTHS.map((m, i) => ({ value: String(i + 1), label: `${m}${monthDays[i] > 0 ? ` ${monthDays[i]}d` : ''}` }))} value={String(month)} onChange={(v) => setMonth(Number(v))} />
      <div className="card ov-bars">
        {yearTotal === 0 && <small className="muted">No approved leave this year.</small>}
        {monthDays.map((v, i) => (
          <div key={i} className={`ov-bar ${month === i + 1 ? 'sel' : ''}`} onClick={() => setMonth(i + 1)}>
            <span>{MONTHS[i]}</span><i><b style={{ width: `${peak > 0 ? (v / peak) * 100 : 0}%` }} /></i><em>{v}</em>
          </div>
        ))}
      </div>

      <h2>Leave composition · {MONTH_LONG[month - 1]} {year}</h2>
      {d.by_type.length === 0 ? <Empty text="No leave types yet. An administrator sets these up in Leave settings on the web." /> : (
        <div className="card">
          <p className="big">{D(typeTotal)} {D(typeTotal) === 1 ? 'day taken' : 'days taken'}</p>
          {d.by_type.map((t) => {
            const pct = typeTotal > 0 ? Math.round((t.milli_days / typeTotal) * 100) : 0
            return (
              <div key={t.leave_type_id} className="ov-type">
                <div className="between"><span><i className="ov-sw" style={{ background: colorOf(t.leave_type_id) }} /><b>{t.code ?? t.name}</b> <small className="muted">{t.name}</small></span><span>{D(t.milli_days)} · {pct}%</span></div>
                <div className="ov-meter"><span style={{ width: `${pct}%`, background: colorOf(t.leave_type_id) }} /></div>
              </div>
            )
          })}
        </div>
      )}

      <h2>Optional holiday participation</h2>
      {d.optional_holidays.length === 0 ? <Empty text="No optional holidays. A fixed holiday is a holiday for everybody, so only optional ones are counted here." /> :
        d.optional_holidays.map((h) => (
          <RecordCard key={h.holiday_id} title={h.name} badge={<Badge tone="good">{h.holiday_date}</Badge>}
            lines={[`${h.employees} ${h.employees === 1 ? 'team member' : 'team members'} opted in`,
              <div key="m" className="ov-meter"><span style={{ width: `${d.headcount > 0 ? Math.min(100, (h.employees / d.headcount) * 100) : 0}%` }} /></div>,
              <small key="s" className="muted">{h.employees} / {d.headcount} people</small>]} />
        ))}

      <h2>Away {away === 0 ? <Badge tone="good">Full team present</Badge> : <Badge tone="warn">{away} away</Badge>}</h2>
      <Chips options={[{ value: 'week', label: 'This week' }, { value: 'next', label: 'Next week' }, { value: 'month', label: 'This month' }]} value={win} onChange={setWin} />
      <small className="muted">{d.window_start} to {d.window_end}</small>
      {d.on_leave.length === 0 ? <Empty text="Nobody is away. Everyone you can see is expected in for this period." /> :
        d.on_leave.map((x) => (
          <RecordCard key={`${x.user_id}-${x.start_date}`} title={x.user_id === selfId ? `${x.user_name} (you)` : x.user_name}
            badge={<Badge>{label(x.milli_days)}</Badge>}
            lines={[x.employee_code, x.leave_type_name, `${x.start_date === x.end_date ? x.start_date : `${x.start_date} → ${x.end_date}`}${x.is_half_day ? ' · half day' : ''}`]} />
        ))}
    </div>
  )
}

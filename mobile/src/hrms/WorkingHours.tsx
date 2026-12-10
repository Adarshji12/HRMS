import { useState } from 'react'
import { api, qs, type User } from '../api'
import { Bar, Btn, IconBtn, Section, Tabs } from '../kit'
import { Empty, ErrorBox, Sheet, Spinner, useLoad } from '../ui'
import { hm, isoDate } from './attendance/common'
import './workinghours/wh.css'

interface Totals { tracked_s: number; active_s: number; idle_s?: number; productive_s?: number; unproductive_s?: number; neutral_s?: number; productivity_pct: number; efficiency_pct: number }
interface Row extends Totals { user_id?: string; full_name?: string; team?: string | null; members?: number }
interface Summary {
  start: string; end: string; timezone?: string; totals: Totals
  daily: (Totals & { date: string })[]
  by_user?: (Row & { user_id: string; full_name: string })[]
  by_team?: (Row & { team: string })[]
  top_apps: { label: string; duration_s: number }[]
  top_domains?: { label: string; duration_s: number }[]
}
const dur = (s: number) => hm(Math.round(s / 60))
const daysAgo = (n: number) => { const d = new Date(); d.setDate(d.getDate() - n); return isoDate(d) }
const PRESETS = [{ k: '7', label: '7 days', n: 6 }, { k: '14', label: '14 days', n: 13 }, { k: '30', label: '30 days', n: 29 }]
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0)

export default function WorkingHours({ user: _user }: { user: User }) {
  const [start, setStart] = useState(daysAgo(6))
  const [end, setEnd] = useState(isoDate(new Date()))
  const [preset, setPreset] = useState('7')
  const [picker, setPicker] = useState(false)
  const [tab, setTab] = useState<'overview' | 'people' | 'teams' | 'apps'>('overview')
  const q = useLoad(() => api.get<Summary>(`/admin/reports/summary${qs({ start, end })}`), [start, end])
  const d = q.data

  function applyPreset(k: string) { const p = PRESETS.find((x) => x.k === k)!; setPreset(k); setStart(daysAgo(p.n)); setEnd(isoDate(new Date())) }
  const peak = Math.max(1, ...(d?.daily ?? []).map((x) => x.tracked_s))
  const worked = (d?.daily ?? []).filter((x) => x.tracked_s > 0).length

  return (
    <>
      <Bar title="Working Hours" sub={d ? `${d.start} → ${d.end}${d.timezone ? ` · ${d.timezone}` : ''}` : 'Team hours worked'} right={<IconBtn icon="refresh" label="Refresh" onClick={() => void q.reload()} />} />
      <div className="chips">
        {PRESETS.map((p) => <button key={p.k} className={`chip ${preset === p.k ? 'on' : ''}`} onClick={() => applyPreset(p.k)}>{p.label}</button>)}
        <button className={`chip ${preset === 'custom' ? 'on' : ''}`} onClick={() => setPicker(true)}>Custom range</button>
      </div>
      {picker && (
        <Sheet title="Date range" onClose={() => setPicker(false)}>
          <label className="ff"><span className="fl">From</span><input type="date" value={start} max={end} onChange={(e) => e.target.value && setStart(e.target.value)} /></label>
          <label className="ff"><span className="fl">To</span><input type="date" value={end} min={start} max={isoDate(new Date())} onChange={(e) => e.target.value && setEnd(e.target.value)} /></label>
          <small className="muted block">Ranges longer than the server limit are refused with a message.</small>
          <Btn kind="primary" onClick={() => { setPreset('custom'); setPicker(false) }}>Apply</Btn>
        </Sheet>
      )}
      <Tabs tabs={[{ value: 'overview', label: 'Overview' }, { value: 'people', label: 'People', count: d?.by_user?.length }, { value: 'teams', label: 'Teams', count: d?.by_team?.length }, { value: 'apps', label: 'Apps & sites' }]} value={tab} onChange={setTab} />
      <div className="wh-pad">
        {q.error && <ErrorBox text={q.error} retry={q.reload} />}
        {q.loading && !d && <Spinner />}
        {d && tab === 'overview' && (
          <>
            <div className="wh-tiles">
              <Tile label="Tracked" value={dur(d.totals.tracked_s)} meta={`${worked} of ${d.daily.length} days had activity`} />
              <Tile label="Active" value={dur(d.totals.active_s)} meta={d.totals.tracked_s ? `${pct(d.totals.active_s, d.totals.tracked_s)}% of tracked` : 'nothing tracked'} />
              <Tile label="Idle" value={dur(d.totals.idle_s ?? Math.max(0, d.totals.tracked_s - d.totals.active_s))} />
              <Tile label="Productivity" value={`${d.totals.productivity_pct.toFixed(1)}%`} meta="of tracked time" />
              <Tile label="Efficiency" value={`${d.totals.efficiency_pct.toFixed(1)}%`} meta="active against tracked" />
              <Tile label="Productive" value={dur(d.totals.productive_s ?? 0)} />
              <Tile label="Unproductive" value={dur(d.totals.unproductive_s ?? 0)} />
              <Tile label="Neutral" value={dur(d.totals.neutral_s ?? 0)} />
            </div>
            <Section title="Tracked per day" right={<small className="muted">Oldest on the left</small>}>
              {worked === 0 && <small className="muted block">No activity was tracked in this range.</small>}
              <div className="wh-scroll">
                <div className="wh-days" style={{ minWidth: Math.max(0, d.daily.length * 26) }}>
                  {d.daily.map((x) => (
                    <div className="wh-day" key={x.date} title={`${x.date} — ${dur(x.tracked_s)}`}>
                      <div className="wh-bar" style={{ height: `${Math.max(3, (x.tracked_s / peak) * 100)}%` }}><i style={{ height: `${x.tracked_s ? pct(x.active_s, x.tracked_s) : 0}%` }} /></div>
                      <span className="wh-lab">{x.date.slice(5)}</span>
                    </div>
                  ))}
                </div>
              </div>
              <small className="muted block">Light fill = active share of the tracked time.</small>
            </Section>
            <Section title="Per day" collapsible defaultOpen={false}>
              {[...d.daily].reverse().map((x) => (
                <div className="wh-row" key={x.date}>
                  <div className="t"><b>{x.date}</b><span>{dur(x.tracked_s)} tracked · {dur(x.active_s)} active</span></div>
                  <small className="muted">Productivity {x.productivity_pct.toFixed(1)}% · Efficiency {x.efficiency_pct.toFixed(1)}%</small>
                </div>
              ))}
            </Section>
          </>
        )}
        {d && tab === 'people' && (
          <Section title="Per person">
            {!d.by_user?.length ? <Empty text="No tracked time for anybody in this range." /> : d.by_user.map((u) => <BreakRow key={u.user_id} name={u.full_name} sub={u.team ?? 'Unassigned'} r={u} max={d.by_user![0].tracked_s} />)}
          </Section>
        )}
        {d && tab === 'teams' && (
          <Section title="Per team">
            {!d.by_team?.length ? <Empty text="No team data in this range." /> : d.by_team.map((t) => <BreakRow key={t.team} name={t.team} sub={`${t.members ?? 0} member${t.members === 1 ? '' : 's'}`} r={t} max={d.by_team![0].tracked_s} />)}
          </Section>
        )}
        {d && tab === 'apps' && (
          <>
            <Section title="Top applications">{!d.top_apps.length ? <Empty text="No applications tracked." /> : <Bars items={d.top_apps} />}</Section>
            <Section title="Top websites">{!d.top_domains?.length ? <Empty text="No websites tracked." /> : <Bars items={d.top_domains} />}</Section>
          </>
        )}
      </div>
    </>
  )
}

const Tile = ({ label, value, meta }: { label: string; value: string; meta?: string }) => <div className="wh-tile"><b>{value}</b><small>{label}</small>{meta && <small>{meta}</small>}</div>

function BreakRow({ name, sub, r, max }: { name: string; sub: string; r: Row; max: number }) {
  const total = r.tracked_s || 1
  return (
    <div className="wh-row">
      <div className="t"><b>{name}</b><span>{dur(r.tracked_s)}</span></div>
      <small className="muted">{sub} · active {dur(r.active_s)} · productivity {r.productivity_pct.toFixed(0)}% · efficiency {r.efficiency_pct.toFixed(0)}%</small>
      <div className="wh-track" style={{ width: `${Math.max(4, (r.tracked_s / (max || 1)) * 100)}%` }}>
        <span className="wh-g" style={{ width: `${((r.productive_s ?? 0) / total) * 100}%` }} />
        <span className="wh-r" style={{ width: `${((r.unproductive_s ?? 0) / total) * 100}%` }} />
        <span className="wh-n" style={{ width: `${((r.neutral_s ?? 0) / total) * 100}%` }} />
      </div>
    </div>
  )
}
function Bars({ items }: { items: { label: string; duration_s: number }[] }) {
  const max = Math.max(1, ...items.map((i) => i.duration_s))
  return <>{items.map((a) => (
    <div className="wh-row" key={a.label}><div className="t"><span>{a.label}</span><b>{dur(a.duration_s)}</b></div>
      <div className="wh-track"><span className="wh-a" style={{ width: `${(a.duration_s / max) * 100}%` }} /></div></div>
  ))}</>
}

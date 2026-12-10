import { Icon } from '../../Icons'
import { useState, type ReactNode } from 'react'

export interface TrendPoint { day: string; new_leads: number; converted: number }
export interface DashboardData {
  total_leads: number; total_leads_all_time: number; new_leads: number; todays_leads: number
  follow_ups_due_today: number; pending_follow_ups: number; overdue_follow_ups: number
  qualified_leads: number; converted_leads: number; lost_leads: number; conversion_rate: number
  trend: TrendPoint[]
  funnel: { status_id: string | null; name: string; colour: string; behaviour: string; count: number; percent: number }[]
  sources: { name: string; count: number; converted: number; conversion_rate: number }[]
  owners: { owner_id: string | null; name: string; total: number; converted: number; pending_follow_ups: number; conversion_rate: number }[]
}

const compact = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 })
export const fmt = (n: number) => (Math.abs(n) >= 10000 ? compact.format(n) : n.toLocaleString())
export const ymd = (offset: number) => {
  const d = new Date(); d.setDate(d.getDate() + offset)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const dayLabel = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })

export function KpiGrid({ d, rangeLabel }: { d: DashboardData; rangeLabel: string }) {
  const k: { icon: string; label: string; value: string; hint: string; tone: string }[] = [
    { icon: 'crm', label: 'Total leads', value: fmt(d.total_leads), hint: `${fmt(d.total_leads_all_time)} all time`, tone: 'brand' },
    { icon: 'plus', label: 'New leads', value: fmt(d.new_leads), hint: `Created · ${rangeLabel}`, tone: 'good' },
    { icon: 'target', label: 'Converted', value: fmt(d.converted_leads), hint: `${fmt(d.qualified_leads)} qualified`, tone: 'good' },
    { icon: 'target', label: 'Conversion rate', value: `${d.conversion_rate}%`, hint: `${fmt(d.converted_leads)} of ${fmt(d.total_leads)} leads`, tone: 'brand' },
    { icon: 'clock', label: 'Overdue follow-ups', value: fmt(d.overdue_follow_ups), hint: 'Past their due time', tone: d.overdue_follow_ups > 0 ? 'bad' : 'idle' },
    { icon: 'calendar', label: 'Due today', value: fmt(d.follow_ups_due_today), hint: 'Follow-ups for today', tone: d.follow_ups_due_today > 0 ? 'warn' : 'idle' },
    { icon: 'followup', label: 'Pending follow-ups', value: fmt(d.pending_follow_ups), hint: 'Open, not yet done', tone: 'idle' },
    { icon: 'user', label: 'Leads today', value: fmt(d.todays_leads), hint: 'Created since midnight', tone: 'brand' },
  ]
  return <div className="db-kpis">{k.map((x) => <div key={x.label} className={`db-kpi t-${x.tone}`}><div className="db-kh"><small>{x.label}</small><i className="db-ki"><Icon name={x.icon} size={16} /></i></div><b>{x.value}</b><span>{x.hint}</span></div>)}</div>
}

export function Panel({ title, note, action, children }: { title: string; note?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="db-panel">
      <div className="db-ph"><div><h3>{title}</h3>{note && <p>{note}</p>}</div>{action}</div>
      {children}
    </section>
  )
}

export function Outcome({ label, value, total, tone }: { label: string; value: number; total: number; tone: 'good' | 'bad' | 'neutral' }) {
  const share = total > 0 ? Math.round((value / total) * 1000) / 10 : 0
  return (
    <div className={`db-out t-${tone}`}>
      <div className="db-row"><span>{label}</span><b>{fmt(value)}</b></div>
      <div className="db-meterrow"><span className="db-meter"><span style={{ width: `${Math.min(100, share)}%` }} /></span><em>{share}%</em></div>
    </div>
  )
}

export function Bars({ rows }: { rows: { key: string; label: string; dot?: string; width: number; value: string; note: string }[] }) {
  return (
    <div className="db-bars">
      {rows.map((r) => (
        <div className="db-bar" key={r.key}>
          <div className="db-row"><span className="db-lab">{r.dot && <i style={{ background: r.dot }} />}{r.label}</span><span><b>{r.value}</b> <em>{r.note}</em></span></div>
          <span className="db-track"><span style={{ width: `${r.width}%` }} /></span>
        </div>
      ))}
    </div>
  )
}

export function TeamList({ owners }: { owners: DashboardData['owners'] }) {
  return (
    <div className="db-team">
      {owners.map((o, i) => (
        <div className="db-person" key={o.owner_id ?? 'unassigned'}>
          <div className="db-row"><span className="db-lab"><i className={`db-rank${i < 3 && o.owner_id ? ' top' : ''}`}>{i + 1}</i><span className={o.owner_id ? '' : 'muted'}>{o.name}</span></span><em>{o.conversion_rate}%</em></div>
          <span className="db-meter"><span style={{ width: `${Math.min(100, o.conversion_rate)}%` }} /></span>
          <div className="db-stats"><span>Leads <b>{fmt(o.total)}</b></span><span>Converted <b>{fmt(o.converted)}</b></span><span>Pending F/U <b className={o.pending_follow_ups > 0 ? 'pend' : ''}>{o.pending_follow_ups > 0 ? fmt(o.pending_follow_ups) : '—'}</b></span></div>
        </div>
      ))}
    </div>
  )
}

/** Two series over the same days, drawn in SVG; tap a day for its values. */
export function TrendCard({ points }: { points: TrendPoint[] }) {
  const [view, setView] = useState<'chart' | 'table'>('chart')
  const [sel, setSel] = useState<number | null>(null)
  const totals = points.reduce((s, p) => ({ a: s.a + p.new_leads, w: s.w + p.converted }), { a: 0, w: 0 })
  const empty = totals.a + totals.w === 0
  const W = 320, H = 180, pl = 30, pr = 10, pt = 12, pb = 26
  const pw = W - pl - pr, ph = H - pt - pb
  const peak = Math.max(...points.map((p) => Math.max(p.new_leads, p.converted)), 0)
  const unit = peak <= 4 ? 1 : Math.pow(10, Math.floor(Math.log10(peak)))
  const max = Math.max(4, Math.ceil(peak / unit) * unit)
  const step = points.length > 1 ? pw / (points.length - 1) : pw
  const x = (i: number) => pl + i * step
  const y = (v: number) => pt + ph - (v / max) * ph
  const line = (pick: (p: TrendPoint) => number) => points.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)} ${y(pick(p)).toFixed(1)}`).join(' ')
  const ticks = [...new Set([0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(max * f)))]
  const every = Math.max(1, Math.ceil(points.length / 5))
  const cur = sel !== null ? points[sel] : null
  return (
    <Panel title="Lead trend" note="New and converted leads per day" action={
      <div className="db-seg sm">{(['chart', 'table'] as const).map((v) => <button key={v} className={view === v ? 'on' : ''} onClick={() => setView(v)}>{v === 'chart' ? 'Chart' : 'Table'}</button>)}</div>}>
      <div className="db-legend"><span><i className="n" />New leads <b>{fmt(totals.a)}</b></span><span><i className="w" />Converted <b>{fmt(totals.w)}</b></span></div>
      {view === 'chart' ? (points.length === 0 ? <p className="db-none">No days in this range.</p> : (
        <>
          <svg viewBox={`0 0 ${W} ${H}`} className="db-svg" role="img" aria-label="New and converted leads per day">
            {ticks.map((t) => <g key={t}><line x1={pl} x2={W - pr} y1={y(t)} y2={y(t)} className={t === 0 ? 'base' : 'grid'} /><text x={pl - 5} y={y(t) + 3} textAnchor="end" className="ax">{t}</text></g>)}
            {!empty && <>
              <path d={`${line((p) => p.new_leads)} L${x(points.length - 1)} ${pt + ph} L${pl} ${pt + ph} Z`} className="area" />
              <path d={line((p) => p.new_leads)} className="ln n" /><path d={line((p) => p.converted)} className="ln w" />
              {points.map((p, i) => <rect key={p.day} x={x(i) - Math.max(4, step / 2)} y={pt} width={Math.max(8, step)} height={ph} fill="transparent" onClick={() => setSel(i)} />)}
              {sel !== null && <><line x1={x(sel)} x2={x(sel)} y1={pt} y2={pt + ph} className="grid" /><circle cx={x(sel)} cy={y(points[sel].new_leads)} r={3.5} className="dn" /><circle cx={x(sel)} cy={y(points[sel].converted)} r={3.5} className="dw" /></>}
            </>}
            {points.map((p, i) => i % every === 0 && <text key={p.day} x={x(i)} y={H - 8} textAnchor="middle" className="ax">{dayLabel(p.day)}</text>)}
          </svg>
          {empty ? <p className="db-none">No leads in this range. New and converted leads will draw here day by day.</p>
            : <p className="db-tip">{cur ? <><b>{dayLabel(cur.day)}</b> · New {cur.new_leads} · Converted {cur.converted}</> : 'Tap the chart for a day’s numbers'}</p>}
        </>
      )) : (
        <table className="db-table"><thead><tr><th>Day</th><th>New</th><th>Converted</th></tr></thead>
          <tbody>{[...points].reverse().map((p) => <tr key={p.day}><td>{dayLabel(p.day)}</td><td>{p.new_leads}</td><td>{p.converted}</td></tr>)}</tbody></table>
      )}
    </Panel>
  )
}

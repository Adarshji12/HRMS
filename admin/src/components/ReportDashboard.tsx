/* A Reports head's dashboard: figure tiles and charts, each worked out on the server from one of the head's
 * reports, so every number here opens the report it came from. */

import type { CSSProperties, ReactNode } from 'react'
import { useTooltip } from './Tooltip'
import { duration } from '../lib/format'
import {
  IconBriefcase, IconBuilding, IconCalendar, IconCard, IconChart, IconCheck, IconChevronRight, IconClock, IconFolder,
  IconPin, IconPlus, IconReturn, IconSheet, IconSliders, IconStar, IconTruck, IconUsers,
} from './Icons'

export interface DashTile {
  key: string
  label: string
  report: string
  tone: string
  icon: string
  unit: string
  type: string
  value: number
  prev: number | null
  spark: number[] | null
}

export interface DashPoint {
  key: string
  label: string
  title?: string
  value: number
}

export interface DashChart {
  key: string
  title: string
  report: string
  kind: 'trend' | 'donut' | 'bars'
  type: string
  unit: string
  wide: boolean
  points: DashPoint[]
  total: number
}

export interface DashboardData {
  head: string
  title: string
  start: string
  end: string
  prev_start: string
  prev_end: string
  tiles: DashTile[]
  charts: DashChart[]
}

const ICONS: Record<string, ReactNode> = {
  users: <IconUsers size={17} />, plus: <IconPlus size={17} />, clock: <IconClock size={17} />,
  calendar: <IconCalendar size={17} />, return: <IconReturn size={17} />, card: <IconCard size={17} />,
  check: <IconCheck size={17} />, building: <IconBuilding size={17} />, sheet: <IconSheet size={17} />,
  star: <IconStar size={17} />, map: <IconPin size={17} />, chart: <IconChart size={17} />,
  briefcase: <IconBriefcase size={17} />, folder: <IconFolder size={17} />, truck: <IconTruck size={17} />,
  settings: <IconSliders size={17} />,
}

/** Categorical slots in fixed order (the validated default palette); the last is kept for "Other". */
const SLICE = ['var(--rd-c1)', 'var(--rd-c2)', 'var(--rd-c3)', 'var(--rd-c4)', 'var(--rd-c5)', 'var(--rd-c6)']

/** Money in lakh / crore, as an Indian reader counts it. Values arrive in paise. */
function money(paise: number, short = true): string {
  const r = paise / 100
  const sign = r < 0 ? '−' : ''
  const a = Math.abs(r)
  if (short && a >= 1e7) return `${sign}₹${(a / 1e7).toFixed(2)} Cr`
  if (short && a >= 1e5) return `${sign}₹${(a / 1e5).toFixed(2)} L`
  if (short && a >= 1e3) return `${sign}₹${(a / 1e3).toFixed(1)} K`
  return `${sign}₹${a.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`
}

export function fmt(value: number, type: string, unit = '', short = true): string {
  if (type === 'money') return money(value, short)
  if (type === 'duration') return duration(value)
  if (type === 'percent') return `${value}%`
  const n = Number(value) || 0
  const text = n.toLocaleString('en-IN', { maximumFractionDigits: 1 })
  return unit ? `${text} ${unit}` : text
}

function Spark({ values }: { values: number[] }) {
  if (values.length < 2 || !values.some((v) => v)) return null
  const W = 96
  const H = 30
  const max = Math.max(...values, 1)
  const PAD = 2 // keeps the round line ends inside the box
  const step = (W - PAD * 2) / (values.length - 1)
  const pts = values.map((v, i) => `${(PAD + i * step).toFixed(1)},${(H - 2 - (v / max) * (H - 4)).toFixed(1)}`)
  return (
    <svg className="rd-spark" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMaxYMax meet" aria-hidden>
      <polyline points={`${PAD},${H} ${pts.join(' ')} ${W - PAD},${H}`} className="rd-spark-area" />
      <polyline points={pts.join(' ')} className="rd-spark-line" />
    </svg>
  )
}

function Delta({ value, prev }: { value: number; prev: number | null }) {
  if (prev === null) return <span className="rd-delta">As on today</span>
  if (!prev) return value ? <span className="rd-delta is-up">New this period</span> : <span className="rd-delta">No change</span>
  const pct = Math.round(((value - prev) / Math.abs(prev)) * 100)
  if (pct === 0) return <span className="rd-delta">No change</span>
  return <span className={`rd-delta ${pct > 0 ? 'is-up' : 'is-down'}`}>{pct > 0 ? '▲' : '▼'} {Math.abs(pct)}% <small>vs previous</small></span>
}

function Tile({ tile, onOpen }: { tile: DashTile; onOpen: () => void }) {
  return (
    <button type="button" className={`rd-tile tone-${tile.tone}`} onClick={onOpen}>
      <span className="rd-tile-head">
        <span className="rd-tile-icon" aria-hidden>{ICONS[tile.icon] ?? <IconChart size={17} />}</span>
        <span className="rd-tile-label">{tile.label}</span>
      </span>
      <span className="rd-tile-body">
        <span className={`rd-tile-value${tile.value < 0 ? ' is-neg' : ''}`} title={fmt(tile.value, tile.type, tile.unit, false)}>
          {fmt(tile.value, tile.type, tile.unit)}
        </span>
        {tile.spark && <Spark values={tile.spark} />}
      </span>
      <Delta value={tile.value} prev={tile.prev} />
    </button>
  )
}

/** Columns over time, one series: the sequential blue, values labelled on the bars that have one. */
function Trend({ chart }: { chart: DashChart }) {
  const tooltip = useTooltip()
  const pts = chart.points
  const W = 760
  const H = 250
  const padL = 56
  const padR = 10
  const padT = 22
  const padB = 28
  const plotW = W - padL - padR
  const plotH = H - padT - padB
  const peak = Math.max(0, ...pts.map((p) => p.value))
  const max = peak > 0 ? niceStep(peak / 4) * 4 : 4
  const slot = plotW / Math.max(pts.length, 1)
  const barW = Math.max(4, Math.min(38, slot * 0.62))
  const everyLabel = Math.ceil(pts.length / 16)
  const labelled = pts.length <= 16 || pts.filter((p) => p.value > 0).length <= 12
  return (
    <svg className="rd-trend" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={chart.title}>
      {[0, 0.25, 0.5, 0.75, 1].map((f) => {
        const y = padT + plotH - f * plotH
        return (
          <g key={f}>
            <line className={f === 0 ? 'rd-base' : 'rd-grid'} x1={padL} x2={W - padR} y1={y} y2={y} />
            <text className="rd-axis" x={padL - 8} y={y + 3.5} textAnchor="end">{fmt(max * f, chart.type, '')}</text>
          </g>
        )
      })}
      {pts.map((p, i) => {
        const h = (p.value / max) * plotH
        const x = padL + i * slot + (slot - barW) / 2
        const y = padT + plotH - h
        return (
          <g
            key={p.key}
            onMouseMove={(e) => tooltip.show(e, { title: p.title ?? p.label, rows: [[chart.title, fmt(p.value, chart.type, chart.unit, false)]] })}
            onMouseLeave={tooltip.hide}
          >
            <rect x={padL + i * slot} y={padT} width={slot} height={plotH} fill="transparent" />
            {p.value > 0 && (
              <>
                <path d={bar(x, y, barW, Math.max(2, h))} className="rd-bar" />
                {labelled && (
                  <text className="rd-val" x={x + barW / 2} y={y - 6} textAnchor="middle">{fmt(p.value, chart.type, '')}</text>
                )}
              </>
            )}
            {i % everyLabel === 0 && (
              <text className="rd-axis" x={padL + i * slot + slot / 2} y={H - 9} textAnchor="middle">{p.label}</text>
            )}
          </g>
        )
      })}
    </svg>
  )
}

/** A round tick step (1, 2, 2.5 or 5 times a power of ten), so the four gridlines read as plain numbers. */
function niceStep(v: number): number {
  const mag = 10 ** Math.floor(Math.log10(v))
  const n = v / mag
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * mag
}

function bar(x: number, y: number, w: number, h: number, r = 4): string {
  const rr = Math.max(0, Math.min(r, w / 2, h))
  return `M${x},${y + h}L${x},${y + rr}Q${x},${y} ${x + rr},${y}L${x + w - rr},${y}Q${x + w},${y} ${x + w},${y + rr}L${x + w},${y + h}Z`
}

function Donut({ chart }: { chart: DashChart }) {
  const tooltip = useTooltip()
  const size = 168
  const stroke = 24
  const r = (size - stroke) / 2
  const c = 2 * Math.PI * r
  const sum = chart.points.reduce((n, p) => n + Math.max(p.value, 0), 0)
  const color = (i: number, p: DashPoint) => (p.key === 'other' ? 'var(--rd-other)' : SLICE[i % SLICE.length])
  let offset = 0
  return (
    <div className="rd-donut">
      <div className="rd-donut-ring">
        <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size} role="img" aria-label={chart.title}>
          <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} className="rd-ring-track" />
          {sum > 0 && chart.points.map((p, i) => {
            const share = (Math.max(p.value, 0) / sum) * c
            const gap = chart.points.length > 1 ? 2 : 0
            const node = (
              <circle
                key={p.key}
                cx={size / 2}
                cy={size / 2}
                r={r}
                fill="none"
                stroke={color(i, p)}
                strokeWidth={stroke}
                strokeDasharray={`${Math.max(0, share - gap)} ${c}`}
                strokeDashoffset={-offset}
                transform={`rotate(-90 ${size / 2} ${size / 2})`}
                onMouseMove={(e) => tooltip.show(e, { title: p.label, rows: [['Value', fmt(p.value, chart.type, chart.unit, false)], ['Share', `${Math.round((p.value / sum) * 100)}%`]] })}
                onMouseLeave={tooltip.hide}
              />
            )
            offset += share
            return node
          })}
        </svg>
        <div className="rd-donut-mid">
          <strong>{fmt(chart.total, chart.type, '')}</strong>
          <span>Total</span>
        </div>
      </div>
      <ul className="rd-legend">
        {chart.points.map((p, i) => (
          <li key={p.key}>
            <i style={{ background: color(i, p) }} />
            <span className="rd-legend-name" title={p.label}>{p.label}</span>
            <span className="rd-legend-val">{fmt(p.value, chart.type, chart.unit)}</span>
            <b>{sum ? Math.round((p.value / sum) * 100) : 0}%</b>
          </li>
        ))}
      </ul>
    </div>
  )
}

function Bars({ chart }: { chart: DashChart }) {
  const max = Math.max(1, ...chart.points.map((p) => p.value))
  return (
    <ol className="rd-bars">
      {chart.points.map((p, i) => (
        <li key={p.key}>
          <span className="rd-bars-rank">{i + 1}</span>
          <span className="rd-bars-name" title={p.label}>{p.label}</span>
          <span className="rd-bars-val">{fmt(p.value, chart.type, chart.unit)}</span>
          <span className="rd-bars-track"><span style={{ width: `${Math.max(2, (p.value / max) * 100)}%` }} /></span>
        </li>
      ))}
    </ol>
  )
}

function ChartBox({ chart, onOpen }: { chart: DashChart; onOpen: () => void }) {
  const empty = !chart.points.some((p) => p.value)
  return (
    <section className={`rd-card${chart.wide ? ' is-wide' : ''}`}>
      <header className="rd-card-head">
        <h3>{chart.title}</h3>
        {chart.kind === 'trend' && !empty && <span className="rd-card-total">{fmt(chart.total, chart.type, chart.unit)}</span>}
        <button type="button" className="rd-open" onClick={onOpen} aria-label={`Open ${chart.title} report`} title="Open report">
          <IconChevronRight size={15} />
        </button>
      </header>
      {empty ? (
        <div className="rd-empty"><IconChart size={24} /><span>No data for the selected period</span></div>
      ) : chart.kind === 'trend' ? <Trend chart={chart} /> : chart.kind === 'donut' ? <Donut chart={chart} /> : <Bars chart={chart} />}
    </section>
  )
}

export function ReportDashboard({ data, onOpen }: { data: DashboardData; onOpen: (report: string) => void }) {
  return (
    <div className="rd">
      <div className="rd-tiles" style={{ '--n': data.tiles.length } as CSSProperties}>
        {data.tiles.map((t) => <Tile key={t.key} tile={t} onOpen={() => onOpen(t.report)} />)}
      </div>
      <div className="rd-charts">
        {data.charts.map((c) => <ChartBox key={c.key} chart={c} onOpen={() => onOpen(c.report)} />)}
      </div>
    </div>
  )
}

import { useEffect, useMemo, useState } from 'react'
import { api, qs, type User } from '../api'
import { Bar, Btn, IconBtn, Section, Tabs } from '../kit'
import { Empty, ErrorBox, Spinner, useLoad } from '../ui'
import { isoDate } from './attendance/common'
import { mapsPoint, mapsRoute } from './tracking/maps'
import './tracking/tracking.css'

interface Person { id: string; name: string }
interface LivePerson { user_id: string; name: string; lat: number; lng: number; at: string; state: 'reporting' | 'earlier'; moving: boolean }
interface Live { now: string; reporting: number; earlier: number; moving: number; people: LivePerson[] }
interface Route {
  points: { lat: number; lng: number; at: string }[]
  punches: { kind: 'in' | 'out'; lat: number; lng: number; at: string }[]
  distance_km: number; first_at: string | null; last_at: string | null
}
const tm = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true })
const PARTS = [
  { key: 'all', label: 'All day', from: '00:00', to: '23:59' }, { key: 'morning', label: 'Morning', from: '05:00', to: '11:59' },
  { key: 'afternoon', label: 'Afternoon', from: '12:00', to: '16:59' }, { key: 'evening', label: 'Evening', from: '17:00', to: '23:59' },
]
const open = (url: string) => { window.open(url, '_blank') }

export default function Tracking({ user: _user }: { user: User }) {
  const [tab, setTab] = useState<'live' | 'route'>('live')
  return (
    <>
      <Bar title="Employee Tracking" sub="Where the team is now, and the route on any day" />
      <Tabs tabs={[{ value: 'live', label: 'Live Tracking' }, { value: 'route', label: 'Route History' }]} value={tab} onChange={setTab} />
      <div style={{ display: tab === 'live' ? 'block' : 'none' }}><LiveTab active={tab === 'live'} /></div>
      <div style={{ display: tab === 'route' ? 'block' : 'none' }}><RouteTab /></div>
    </>
  )
}

function LiveTab({ active }: { active: boolean }) {
  const live = useLoad(() => api.get<Live>('/tracking/live'), [])
  useEffect(() => { if (!active) return; const id = window.setInterval(() => void live.reload(), 30000); return () => window.clearInterval(id) }, [active, live])
  const d = live.data
  if (live.error && !d) return <div className="tr-pad"><ErrorBox text={live.error} retry={live.reload} /></div>
  if (!d) return <Spinner />
  return (
    <>
      <div className="tr-stats">
        <div className="tr-stat"><b>{d.reporting}</b><small>Reporting now</small></div>
        <div className="tr-stat"><b>{d.earlier}</b><small>Last seen earlier</small></div>
        <div className="tr-stat"><b>{d.moving}</b><small>Moving</small></div>
        <div className="tr-stat"><b>{tm(d.now)}</b><small>Refreshed · every 30s</small></div>
      </div>
      <div className="tr-pad" style={{ flexDirection: 'row', alignItems: 'center', paddingBottom: 8 }}>
        <small className="muted grow">Positions older than 15 min are “last seen”. Nobody shared in the last 12 hours is not listed.</small>
        <IconBtn icon="refresh" label="Refresh" onClick={() => void live.reload()} />
      </div>
      {d.people.length === 0 ? <Empty text="Nobody has reported a position in the last 12 hours." /> : d.people.map((p) => (
        <button key={p.user_id} className="tr-person" style={{ font: 'inherit', color: 'inherit', textAlign: 'left', width: 'calc(100% - 32px)' }} onClick={() => open(mapsPoint(p.lat, p.lng))}>
          <span className={`tr-dot ${p.state === 'reporting' ? 'on' : ''}`} />
          <span className="tr-who"><b>{p.name}</b><small>{p.state === 'reporting' ? (p.moving ? 'Moving' : 'Reporting') : 'Last seen'} · {tm(p.at)} · {p.lat.toFixed(4)}, {p.lng.toFixed(4)}</small></span>
          <span className="link">Maps ↗</span>
        </button>
      ))}
    </>
  )
}

function RouteTab() {
  const today = isoDate(new Date())
  const people = useLoad(() => api.get<Person[]>('/tracking/people'), [])
  const [userId, setUserId] = useState('')
  const [day, setDay] = useState(today)
  const [part, setPart] = useState('all')
  const [custom, setCustom] = useState(false)
  const [from, setFrom] = useState('09:00')
  const [to, setTo] = useState('18:00')
  const range = custom ? { from, to } : PARTS.find((p) => p.key === part)!
  const route = useLoad(() => (userId ? api.get<Route>(`/tracking/route${qs({ user_id: userId, date: day, start: range.from, end: range.to })}`) : Promise.resolve(null)), [userId, day, range.from, range.to])
  const shift = (by: number) => { const d = new Date(`${day}T12:00:00`); d.setDate(d.getDate() + by); setDay(isoDate(d)) }
  const r = route.data
  const has = Boolean(r && (r.points.length || r.punches.length))
  const all = useMemo(() => (r ? [...r.points] : []), [r])

  return (
    <div className="tr-pad">
      <label className="ff"><span className="fl">Employee</span>
        <select value={userId} onChange={(e) => setUserId(e.target.value)}>
          <option value="">Choose an employee ({people.data?.length ?? 0})</option>
          {(people.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      <div className="tr-date">
        <button className="btn sm" onClick={() => shift(-1)} aria-label="Previous day">‹</button>
        <input type="date" value={day} max={today} onChange={(e) => e.target.value && setDay(e.target.value)} />
        <button className="btn sm" disabled={day >= today} onClick={() => shift(1)} aria-label="Next day">›</button>
        <button className="btn sm" disabled={day === today} onClick={() => setDay(today)}>Today</button>
      </div>
      {custom ? (
        <div className="tr-date"><input type="time" value={from} onChange={(e) => setFrom(e.target.value)} /><span>to</span><input type="time" value={to} onChange={(e) => setTo(e.target.value)} />
          <button className="btn sm" onClick={() => setCustom(false)}>Presets</button></div>
      ) : (
        <div className="chips" style={{ padding: 0 }}>
          {PARTS.map((p) => <button key={p.key} className={`chip ${part === p.key ? 'on' : ''}`} onClick={() => setPart(p.key)}>{p.label}</button>)}
          <button className="chip" onClick={() => setCustom(true)}>Custom</button>
        </div>
      )}
      {!userId ? <Empty text="Choose an employee and a date to draw their route." /> : route.error ? <ErrorBox text={route.error} retry={route.reload} />
        : route.loading && !r ? <Spinner /> : !has || !r ? <Empty text="No positions were shared by this person in that window." /> : (
          <>
            <div className="tr-stats" style={{ padding: 0 }}>
              <div className="tr-stat"><b>{r.distance_km} km</b><small>Distance</small></div>
              <div className="tr-stat"><b>{r.points.length}</b><small>Positions</small></div>
              <div className="tr-stat"><b>{r.first_at ? tm(r.first_at) : '—'}</b><small>First</small></div>
              <div className="tr-stat"><b>{r.last_at ? tm(r.last_at) : '—'}</b><small>Last</small></div>
            </div>
            <RouteSvg route={r} />
            <div className="two" style={{ marginTop: 0 }}>
              {all.length > 0 && <Btn kind="primary" onClick={() => open(mapsRoute(all))}>Open route in Maps</Btn>}
              {all.length > 0 && <Btn onClick={() => open(mapsPoint(all[all.length - 1].lat, all[all.length - 1].lng))}>Latest position</Btn>}
            </div>
            {r.punches.length > 0 && (
              <Section title="Punches">
                {r.punches.map((p, i) => <div key={i} className="tr-pt"><time>{tm(p.at)}</time><span>Punched {p.kind} · {p.lat.toFixed(5)}, {p.lng.toFixed(5)}</span><a className="link" href={mapsPoint(p.lat, p.lng)} target="_blank" rel="noreferrer">Maps</a></div>)}
              </Section>
            )}
            <Section title={`Positions (${r.points.length})`} collapsible defaultOpen={r.points.length <= 40}>
              {r.points.map((p, i) => <div key={i} className="tr-pt"><time>{tm(p.at)}</time><span>{p.lat.toFixed(5)}, {p.lng.toFixed(5)}</span><a className="link" href={mapsPoint(p.lat, p.lng)} target="_blank" rel="noreferrer">Maps</a></div>)}
            </Section>
          </>
        )}
    </div>
  )
}

/** Plain SVG sketch of the path (equirectangular, fitted to the box) with start / end / punch markers. */
function RouteSvg({ route }: { route: Route }) {
  const pts = [...route.points, ...route.punches]
  if (!pts.length) return null
  const lats = pts.map((p) => p.lat), lngs = pts.map((p) => p.lng)
  const minLat = Math.min(...lats), maxLat = Math.max(...lats), minLng = Math.min(...lngs), maxLng = Math.max(...lngs)
  const k = Math.cos(((minLat + maxLat) / 2) * Math.PI / 180)
  const w = Math.max((maxLng - minLng) * k, 1e-5), h = Math.max(maxLat - minLat, 1e-5)
  const W = 320, H = 240, pad = 18, s = Math.min((W - 2 * pad) / w, (H - 2 * pad) / h)
  const ox = (W - w * s) / 2, oy = (H - h * s) / 2
  const X = (lng: number) => ox + (lng - minLng) * k * s
  const Y = (lat: number) => oy + (maxLat - lat) * s
  const path = route.points.map((p) => `${X(p.lng).toFixed(1)},${Y(p.lat).toFixed(1)}`).join(' ')
  const a = route.points[0], b = route.points[route.points.length - 1]
  return (
    <svg className="tr-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Route sketch">
      {route.points.length > 1 && <polyline points={path} fill="none" stroke="var(--action)" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />}
      {route.points.map((p, i) => <circle key={i} cx={X(p.lng)} cy={Y(p.lat)} r="2" fill="var(--action)" />)}
      {a && <circle cx={X(a.lng)} cy={Y(a.lat)} r="6" fill="#16a34a" stroke="#fff" strokeWidth="2" />}
      {b && route.points.length > 1 && <circle cx={X(b.lng)} cy={Y(b.lat)} r="6" fill="#dc2626" stroke="#fff" strokeWidth="2" />}
      {route.punches.map((p, i) => <rect key={i} x={X(p.lng) - 5} y={Y(p.lat) - 5} width="10" height="10" fill={p.kind === 'in' ? '#0ea5e9' : '#d97706'} stroke="#fff" strokeWidth="2" />)}
    </svg>
  )
}

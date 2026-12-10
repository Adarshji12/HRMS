import { useState } from 'react'
import { api, qs } from '../api'
import { Bar, Btn, IconBtn, SelectField } from '../kit'
import { Empty, ErrorBox, Sheet, Spinner, useLoad } from '../ui'
import { masterOpts, useAssignees, useMaster } from './customers/shared'
import { Bars, KpiGrid, Outcome, Panel, TeamList, TrendCard, fmt, ymd, type DashboardData } from './dashboard/parts'
import './customers.css'
import './dashboard.css'

const RANGES = [
  { key: '7', short: '7D', label: 'Last 7 days', days: 6 }, { key: '30', short: '30D', label: 'Last 30 days', days: 29 },
  { key: '90', short: '90D', label: 'Last 90 days', days: 89 }, { key: '365', short: '12M', label: 'Last 12 months', days: 364 },
]
const dayLabel = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })

export default function Dashboard() {
  const [range, setRange] = useState('30')
  const [ownerId, setOwnerId] = useState('')
  const [sourceId, setSourceId] = useState('')
  const [statusId, setStatusId] = useState('')
  const [sheet, setSheet] = useState(false)
  const [draft, setDraft] = useState({ o: '', s: '', t: '' })
  const sel = RANGES.find((r) => r.key === range) ?? RANGES[1]
  const to = ymd(0), from = ymd(-sel.days)
  const { data: d, error, loading, reload } = useLoad(() => api.get<DashboardData>(`/crm/dashboard${qs({ date_from: from, date_to: to, owner_id: ownerId || undefined, source_id: sourceId || undefined, status_id: statusId || undefined })}`), [range, ownerId, sourceId, statusId])
  const statuses = useMaster('statuses'); const sources = useMaster('sources'); const team = useAssignees()
  const n = [ownerId, sourceId, statusId].filter(Boolean).length

  return (
    <>
      <Bar title="Lead Dashboard" sub={`${dayLabel(from)} – ${dayLabel(to)}`} right={<><IconBtn icon="refresh" label="Refresh" onClick={() => void reload()} /></>} />
      <div className="db-tools">
        <div className="db-seg" role="radiogroup" aria-label="Date range">
          {RANGES.map((r) => <button key={r.key} role="radio" aria-checked={r.key === range} className={r.key === range ? 'on' : ''} title={r.label} onClick={() => setRange(r.key)}>{r.short}</button>)}
        </div>
        <button className="filterbtn db-fb" onClick={() => { setDraft({ o: ownerId, s: sourceId, t: statusId }); setSheet(true) }}>Filter{n > 0 && <i>{n}</i>}</button>
      </div>
      {loading && !d ? <Spinner /> : error ? <ErrorBox text={error} retry={reload} /> : d && (
        <div className="db" style={{ opacity: loading ? 0.55 : 1 }}>
          <KpiGrid d={d} rangeLabel={sel.label.toLowerCase()} />
          <TrendCard points={d.trend} />
          <Panel title="Outcomes" note={`Share of ${fmt(d.total_leads)} leads`}>
            <Outcome label="Qualified" value={d.qualified_leads} total={d.total_leads} tone="neutral" />
            <Outcome label="Converted" value={d.converted_leads} total={d.total_leads} tone="good" />
            <Outcome label="Lost" value={d.lost_leads} total={d.total_leads} tone="bad" />
          </Panel>
          <Panel title="Lead status funnel" note="Where the range's leads stand">
            {d.funnel.length === 0 ? <Empty text="No stages configured yet." /> : <Bars rows={d.funnel.map((s) => ({ key: s.status_id ?? s.name, label: s.name, dot: s.colour, width: s.count > 0 ? Math.max(2, s.percent) : 0, value: fmt(s.count), note: `${s.percent}%` }))} />}
          </Panel>
          <Panel title="Lead sources" note="Where the range's leads came from · conversion">
            {d.sources.length === 0 ? <Empty text="No leads came in during this range." /> : (() => {
              const peak = Math.max(...d.sources.map((s) => s.count), 1)
              return <Bars rows={d.sources.map((s) => ({ key: s.name, label: s.name, width: s.count > 0 ? Math.max(2, (s.count / peak) * 100) : 0, value: fmt(s.count), note: `${s.conversion_rate}%` }))} />
            })()}
          </Panel>
          <Panel title="Team performance" note="Across the whole pipeline, not the range">
            {d.owners.length === 0 ? <Empty text="Nobody owns a lead yet." /> : <TeamList owners={d.owners} />}
          </Panel>
        </div>
      )}
      {sheet && (
        <Sheet title="Filter dashboard" onClose={() => setSheet(false)}>
          <div className="cu-fsheet">
            <SelectField label="Status" value={draft.t} onChange={(v) => setDraft({ ...draft, t: v })} options={masterOpts(statuses.data)} placeholder="All statuses" />
            <SelectField label="Source" value={draft.s} onChange={(v) => setDraft({ ...draft, s: v })} options={masterOpts(sources.data)} placeholder="All sources" />
            <SelectField label="User" value={draft.o} onChange={(v) => setDraft({ ...draft, o: v })} options={(team.data ?? []).map((p) => ({ value: p.id, label: p.full_name }))} placeholder="All users" />
          </div>
          <div className="two"><Btn onClick={() => setDraft({ o: '', s: '', t: '' })}>Clear</Btn><Btn kind="primary" onClick={() => { setOwnerId(draft.o); setSourceId(draft.s); setStatusId(draft.t); setSheet(false) }}>Apply</Btn></div>
        </Sheet>
      )}
    </>
  )
}

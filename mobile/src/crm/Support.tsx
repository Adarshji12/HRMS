import { useMemo, useState } from 'react'
import { api } from '../api'
import { Badge, Bar, Btn, Chips, Fab, IconBtn, LoadMore, RecordCard, SearchBar, SelectField, DateField, useDebounced } from '../kit'
import { useNav } from '../nav'
import { Empty, ErrorBox, Sheet, Spinner, fmtDateTime, today, useLoad } from '../ui'
import { masterOpts, parseTs, toneOf, useMaster, type Interaction } from './customers/shared'
import CustomerDesk from './support/CustomerDesk'
import LogForm from './support/LogForm'
import TicketDetail from './support/TicketDetail'
import './support.css'
import './customers.css'

const PAGE = 25
interface F { dir: string; disp: string; staff: string; period: string; from: string; to: string }
const NONE: F = { dir: '', disp: '', staff: '', period: 'all', from: '', to: '' }

function inPeriod(iso: string, f: F) {
  const when = parseTs(iso)
  const start = new Date(); start.setHours(0, 0, 0, 0)
  if (f.period === '7d') start.setDate(start.getDate() - 6)
  else if (f.period === '30d') start.setDate(start.getDate() - 29)
  if (f.period === 'today' || f.period === '7d' || f.period === '30d') return when >= start
  if (f.period === 'custom') {
    const d = `${when.getFullYear()}-${String(when.getMonth() + 1).padStart(2, '0')}-${String(when.getDate()).padStart(2, '0')}`
    return (!f.from || d >= f.from) && (!f.to || d <= f.to)
  }
  return true
}

export default function Support() {
  const { push } = useNav()
  const [q, setQ] = useState('')
  const dq = useDebounced(q.trim().toLowerCase())
  const [state, setState] = useState<'all' | 'open' | 'closed'>('open')
  const [f, setF] = useState<F>(NONE)
  const [draft, setDraft] = useState<F>(NONE)
  const [sheet, setSheet] = useState(false)
  const [shown, setShown] = useState(PAGE)

  const summary = useLoad(() => api.get<{ logged_today: number; open: number; closed: number }>('/crm/interactions/summary'), [])
  const list = useLoad(() => api.get<Interaction[]>('/crm/interactions?limit=500'), [])
  const disps = useMaster('dispositions')
  const reload = () => { void list.reload(); void summary.reload() }

  const staff = useMemo(() => {
    const m = new Map<string, string>()
    ;(list.data ?? []).forEach((i) => i.staff_id && i.staff_name && m.set(i.staff_id, i.staff_name))
    return [...m].map(([value, label]) => ({ value, label }))
  }, [list.data])

  const rows = useMemo(() => (list.data ?? []).filter((i) =>
    (state === 'all' || i.status === state) && (!f.dir || i.direction === f.dir) && (!f.disp || i.disposition_id === f.disp) &&
    (!f.staff || i.staff_id === f.staff) && inPeriod(i.created_at, f) &&
    (!dq || `${i.ticket_no} ${i.customer_name ?? ''} ${i.remarks ?? ''} ${i.disposition_name ?? ''} ${i.staff_name ?? ''}`.toLowerCase().includes(dq)),
  ), [list.data, state, f, dq])
  const count = [f.dir, f.disp, f.staff, f.period !== 'all' ? f.period : ''].filter(Boolean).length
  const s = summary.data
  const set = (k: keyof F) => (v: string) => setDraft((d) => ({ ...d, [k]: v }))

  return (
    <>
      <Bar title="My Support Desk" sub={s ? `${s.logged_today} logged today` : undefined} right={<IconBtn icon="refresh" label="Refresh" onClick={reload} />} />
      <div className="sp-sum">
        <div><small>Logged today</small><b>{s?.logged_today ?? '—'}</b></div>
        <div><small>Open</small><b className="o">{s?.open ?? '—'}</b></div>
        <div><small>Closed</small><b className="c">{s?.closed ?? '—'}</b></div>
      </div>
      <SearchBar value={q} onChange={(v) => { setQ(v); setShown(PAGE) }} placeholder="Search ticket, customer, remarks…" filterCount={count} onFilter={() => { setDraft(f); setSheet(true) }} />
      <Chips value={state} onChange={(v) => { setState(v); setShown(PAGE) }} options={[{ value: 'open', label: 'Open' }, { value: 'closed', label: 'Closed' }, { value: 'all', label: 'All' }]} />
      {list.loading && !list.data ? <Spinner /> : list.error ? <ErrorBox text={list.error} retry={list.reload} /> : rows.length === 0 ? <Empty text="No support calls match." /> : (
        <>
          {rows.slice(0, shown).map((i) => (
            <RecordCard key={i.id} title={`${i.ticket_no} · ${i.customer_name ?? 'Customer'}`} onClick={() => push(<TicketDetail ticket={i} onChanged={reload} />)}
              badge={<Badge tone={toneOf(i.status)}>{i.status}</Badge>}
              lines={[`${fmtDateTime(i.created_at)} · ${i.direction === 'inbound' ? '↓ Inbound' : '↑ Outbound'}`, i.disposition_name, i.remarks, i.staff_name && `Staff ${i.staff_name}`,
                i.follow_up_due_at && `Follow-up ${fmtDateTime(i.follow_up_due_at)}`]}
              foot={<div className="actions"><button className="btn sm" onClick={(e) => { e.stopPropagation(); push(<CustomerDesk customerId={i.customer_id} onChanged={reload} />) }}>Customer desk</button></div>} />
          ))}
          <LoadMore shown={Math.min(shown, rows.length)} total={rows.length} onMore={() => setShown((n) => n + PAGE)} />
        </>
      )}
      <Fab label="Log interaction" onClick={() => push(<LogForm onDone={reload} />)} />

      {sheet && (
        <Sheet title="Filter calls" onClose={() => setSheet(false)}>
          <div className="cu-fsheet">
            <SelectField label="Period" value={draft.period} onChange={set('period')} placeholder="All time"
              options={[{ value: 'today', label: 'Today' }, { value: '7d', label: 'Last 7 days' }, { value: '30d', label: 'Last 30 days' }, { value: 'custom', label: 'Custom dates' }]} />
            {draft.period === 'custom' && <><DateField label="From" value={draft.from} onChange={set('from')} max={today()} /><DateField label="To" value={draft.to} onChange={set('to')} max={today()} /></>}
            <SelectField label="Direction" value={draft.dir} onChange={set('dir')} placeholder="Both" options={[{ value: 'inbound', label: 'Inbound' }, { value: 'outbound', label: 'Outbound' }]} />
            <SelectField label="Disposition" value={draft.disp} onChange={set('disp')} placeholder="All dispositions" options={masterOpts(disps.data)} />
            <SelectField label="Staff" value={draft.staff} onChange={set('staff')} placeholder="All staff" options={staff} />
          </div>
          <div className="two"><Btn onClick={() => setDraft(NONE)}>Reset</Btn><Btn kind="primary" onClick={() => { setF({ ...draft, period: draft.period || 'all' }); setShown(PAGE); setSheet(false) }}>Apply</Btn></div>
        </Sheet>
      )}
    </>
  )
}

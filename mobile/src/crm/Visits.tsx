import { useMemo, useState } from 'react'
import { api, errText, qs } from '../api'
import { Badge, Bar, Btn, Chips, DateField, Fab, IconBtn, LoadMore, RecordCard, SearchBar, SelectField, useDebounced, useToast } from '../kit'
import { Icon } from '../Icons'
import { useNav } from '../nav'
import { Empty, ErrorBox, Sheet, Spinner, useLoad } from '../ui'
import { MasterField, OwnerField, downloadCsv, fmtWhen, parseISO, todayISO, type Visit } from './followups/common'
import VisitDetail, { PR_TONE, VS_LABEL, VS_TONE, mapsLink } from './visits/Detail'
import VisitForm, { PRIORITIES } from './visits/Form'
import './visits.css'

interface Summary { today: number; pending: number; in_progress: number; completed: number; overdue: number; cancelled: number }
type Sort = 'sched_desc' | 'sched_asc' | 'name' | 'booked'
const PAGE = 20

export default function Visits() {
  const { push } = useNav()
  const toast = useToast()
  const [q, setQ] = useState('')
  const dq = useDebounced(q.trim())
  const [status, setStatus] = useState('')
  const [typeId, setTypeId] = useState('')
  const [employeeId, setEmployeeId] = useState('')
  const [priority, setPriority] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [sort, setSort] = useState<Sort>('sched_desc')
  const [shown, setShown] = useState(PAGE)
  const [filters, setFilters] = useState(false)

  const query = { q: dq || undefined, status: status || undefined, visit_type_id: typeId || undefined, employee_id: employeeId || undefined, priority: priority || undefined, date_from: from || undefined, date_to: to || undefined }
  const visits = useLoad(() => { setShown(PAGE); return api.get<Visit[]>(`/crm/visits${qs(query)}`) }, [dq, status, typeId, employeeId, priority, from, to])
  const summary = useLoad(() => api.get<Summary>('/crm/visits/summary'), [])
  const s = summary.data
  const reloadAll = () => { void visits.reload(); void summary.reload() }

  const sorted = useMemo(() => {
    const l = [...(visits.data ?? [])]
    const t = (v: Visit) => parseISO(v.scheduled_at).getTime()
    if (sort === 'sched_desc') l.sort((a, b) => t(b) - t(a))
    else if (sort === 'sched_asc') l.sort((a, b) => t(a) - t(b))
    else if (sort === 'name') l.sort((a, b) => (a.customer_name ?? '').localeCompare(b.customer_name ?? ''))
    else l.sort((a, b) => parseISO(b.created_at).getTime() - parseISO(a.created_at).getTime())
    return l
  }, [visits.data, sort])

  const isToday = Boolean(from) && from === to && from === todayISO() && !status
  const quick = isToday ? 'today' : status
  const n = (v: number | undefined) => (v === undefined ? '' : ` (${v})`)
  const extra = [typeId, employeeId, priority, sort !== 'sched_desc' ? sort : '', !isToday ? from : '', !isToday ? to : ''].filter(Boolean).length
  const filtered = Boolean(dq || status || typeId || employeeId || priority || from || to)

  function pick(v: string) {
    if (v === 'today') { const t = todayISO(); setFrom(t); setTo(t); setStatus('') }
    else { if (isToday) { setFrom(''); setTo('') } setStatus(v) }
  }
  const QUICK: Record<string, string> = { '': 'All visits', today: 'Today', scheduled: 'Pending', in_progress: 'In progress', completed: 'Completed', cancelled: 'Cancelled' }
  const lineText = `${QUICK[quick] ?? 'Visits'} · ${sorted.length} ${sorted.length === 1 ? 'visit' : 'visits'}`
  const open = (v: Visit) => push(<VisitDetail initial={v} onChanged={reloadAll} />)

  return (
    <>
      <Bar title="My Visit" sub={s?.overdue ? `${s.overdue} overdue (scheduled, never started)` : undefined}
        right={<IconBtn icon="refresh" label="Refresh" onClick={reloadAll} />} />
      <SearchBar value={q} onChange={setQ} placeholder="Search visit no, customer, mobile, purpose…" onFilter={() => setFilters(true)} filterCount={extra} />
      <div className="fu-bar">
        <span className="fu-sum">{lineText}</span>
        <div className="ld-tools">
          <button className="ld-ico" aria-label="Export visits" title="Export" disabled={sorted.length === 0} onClick={() => void downloadCsv(`/crm/visits/export${qs(query)}`, `visits-${todayISO()}.csv`).catch((e) => toast(errText(e), 'err'))}><Icon name="download" size={18} /></button>
        </div>
      </div>
      <main className="list">
        {visits.loading && !visits.data ? <Spinner /> : visits.error ? <ErrorBox text={visits.error} retry={visits.reload} /> : sorted.length === 0 ?
          <Empty text={filtered ? 'No visits match these filters.' : 'No visits booked. Tap + to book a field call against a lead or customer.'} /> :
          <>
            {sorted.slice(0, shown).map((v) => {
              const late = v.status === 'scheduled' && parseISO(v.scheduled_at).getTime() < Date.now()
              return (
                <div key={v.id} className={late ? 'vs-late' : ''}>
                  <RecordCard title={v.customer_name ?? v.visit_no} onClick={() => open(v)}
                    badge={<Badge tone={VS_TONE[v.status]}>{VS_LABEL[v.status]}</Badge>}
                    lines={[
                      <span key="a" className="fu-contact"><i>{v.visit_no}</i><b>{v.visit_type_name ?? 'No type'}{v.subject_kind === 'lead' ? ' · Lead' : ''}</b></span>,
                      <span key="b" className={`fu-due ${late ? 'late' : ''}`}>{fmtWhen(v.scheduled_at)}{late ? ' · overdue' : ''}</span>,
                      v.purpose && <span key="p" className="fu-purpose">{v.purpose}</span>,
                      v.address,
                      (v.mobile ?? v.customer_mobile) && <span key="m" className="vs-mob">{v.mobile ?? v.customer_mobile}</span>,
                      v.otp_required && (v.otp_verified ? 'Arrival verified' : 'Needs arrival code'),
                      <span key="o" className="fu-owner">{v.employee_name ?? 'Unassigned'}{v.duration_minutes !== null ? ` · ${v.duration_minutes} min` : ''}</span>,
                    ]}
                    foot={<div className="between"><Badge tone={PR_TONE[v.priority]}>{v.priority}</Badge>
                      <span onClick={(e) => e.stopPropagation()}>
                        {(v.mobile ?? v.customer_mobile) && <a className="btn sm" href={`tel:${(v.mobile ?? v.customer_mobile ?? '').replace(/[^\d+]/g, '')}`}>Call</a>}{' '}
                        {mapsLink(v.address) && <a className="btn sm" href={mapsLink(v.address)} target="_blank" rel="noreferrer">Directions</a>}
                      </span></div>} />
                </div>
              )
            })}
            <LoadMore shown={Math.min(shown, sorted.length)} total={sorted.length} onMore={() => setShown((c) => c + PAGE)} />
          </>}
      </main>
      <Fab onClick={() => push(<VisitForm onDone={(created) => { reloadAll(); if (created) toast(`Visit ${created.visit_no} is scheduled`) }} />)} label="New visit" />
      {filters && (
        <Sheet title="Filter visits" onClose={() => setFilters(false)}>
          <div className="fu-chips">
            <small className="muted">Show</small>
            <Chips value={quick} onChange={pick} options={[
        { value: '', label: 'All' }, { value: 'today', label: `Today${n(s?.today)}` }, { value: 'scheduled', label: `Pending${n(s?.pending)}` },
        { value: 'in_progress', label: `In progress${n(s?.in_progress)}` }, { value: 'completed', label: `Completed${n(s?.completed)}` }, { value: 'cancelled', label: `Cancelled${n(s?.cancelled)}` },
            ]} />
          </div>
          <MasterField kind="visit-types" label="Visit type" placeholder="All visit types" value={typeId} onChange={setTypeId} />
          <OwnerField label="Assigned employee" placeholder="Everyone" value={employeeId} onChange={setEmployeeId} />
          <SelectField label="Priority" value={priority} onChange={setPriority} placeholder="Any priority" options={PRIORITIES} />
          <DateField label="Scheduled from" value={from} max={to || undefined} onChange={setFrom} />
          <DateField label="Scheduled to" value={to} min={from || undefined} onChange={setTo} />
          <SelectField label="Sort by" value={sort} onChange={(v) => setSort((v || 'sched_desc') as Sort)} placeholder="Newest scheduled first"
            options={[{ value: 'sched_asc', label: 'Oldest scheduled first' }, { value: 'name', label: 'Customer name' }, { value: 'booked', label: 'Recently booked' }]} />
          <div className="two">
            <Btn onClick={() => { setStatus(''); setTypeId(''); setEmployeeId(''); setPriority(''); setFrom(''); setTo(''); setSort('sched_desc') }}>Reset</Btn>
            <Btn kind="primary" onClick={() => setFilters(false)}>Show {sorted.length}</Btn>
          </div>
        </Sheet>
      )}
    </>
  )
}

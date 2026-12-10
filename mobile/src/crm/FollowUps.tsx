import { useMemo, useState } from 'react'
import { api, errText, qs } from '../api'
import { Badge, Bar, Btn, Chips, DateField, Fab, IconBtn, LoadMore, RecordCard, SearchBar, SelectField, useDebounced, useToast } from '../kit'
import { Icon } from '../Icons'
import { useNav } from '../nav'
import { Empty, ErrorBox, Sheet, Spinner, useLoad } from '../ui'
import FollowUpDetail, { FU_LABEL, FU_TONE } from './followups/Detail'
import FollowUpForm from './followups/Form'
import ImportFollowUps from './followups/Import'
import Reminders from './followups/Reminders'
import { OwnerField, downloadCsv, fmtWhen, parseISO, relativeTime, todayISO, type FollowUp } from './followups/common'
import './followups.css'

type Win = '' | 'overdue' | 'today' | 'week' | 'upcoming'
type Status = 'all' | 'pending' | 'done' | 'cancelled'
type Kind = '' | 'lead' | 'customer'
type Sort = 'due_asc' | 'due_desc' | 'name' | 'booked'
const PAGE = 20

/** The same windows the server filters by, counted from one unfiltered pending list. */
function countWindows(rows: FollowUp[]) {
  const now = new Date()
  const weekEnd = new Date(now); weekEnd.setDate(weekEnd.getDate() + 7); weekEnd.setHours(23, 59, 59, 999)
  let overdue = 0, today = 0, week = 0, upcoming = 0
  for (const r of rows) {
    const due = parseISO(r.due_at)
    if (r.is_overdue || due < now) overdue++; else upcoming++
    if (due.toDateString() === now.toDateString()) today++
    if (due <= weekEnd) week++
  }
  return { all: rows.length, overdue, today, week, upcoming }
}
const dayStart = (d: string) => new Date(`${d}T00:00:00`).toISOString()
const dayEnd = (d: string) => new Date(`${d}T23:59:59.999`).toISOString()

export default function FollowUps() {
  const { push } = useNav()
  const toast = useToast()
  const [q, setQ] = useState('')
  const dq = useDebounced(q.trim())
  const [status, setStatus] = useState<Status>('pending')
  const [win, setWin] = useState<Win>('')
  const [ownerId, setOwnerId] = useState('')
  const [kind, setKind] = useState<Kind>('')
  const [dueFrom, setDueFrom] = useState('')
  const [dueTo, setDueTo] = useState('')
  const [sort, setSort] = useState<Sort>('due_asc')
  const [shown, setShown] = useState(PAGE)
  const [filters, setFilters] = useState(false)

  const query = {
    status, window: win || undefined, owner_id: ownerId || undefined, q: dq || undefined, kind: kind || undefined,
    due_from: dueFrom ? dayStart(dueFrom) : undefined, due_to: dueTo ? dayEnd(dueTo) : undefined,
  }
  const rows = useLoad(() => { setShown(PAGE); return api.get<FollowUp[]>(`/crm/follow-ups${qs(query)}`) },
    [status, win, ownerId, dq, kind, dueFrom, dueTo])
  const pending = useLoad(() => api.get<FollowUp[]>(`/crm/follow-ups${qs({ status: 'pending', owner_id: ownerId || undefined })}`), [ownerId])
  const c = countWindows(pending.data ?? [])
  const reloadAll = () => { void rows.reload(); void pending.reload() }

  const sorted = useMemo(() => {
    const l = [...(rows.data ?? [])]
    const t = (r: FollowUp) => parseISO(r.due_at).getTime()
    if (sort === 'due_asc') l.sort((a, b) => t(a) - t(b))
    else if (sort === 'due_desc') l.sort((a, b) => t(b) - t(a))
    else if (sort === 'name') l.sort((a, b) => (a.subject_name ?? '').localeCompare(b.subject_name ?? ''))
    else l.sort((a, b) => parseISO(b.created_at).getTime() - parseISO(a.created_at).getTime())
    return l
  }, [rows.data, sort])

  const extra = [status !== 'pending' ? status : '', ownerId, kind, dueFrom, dueTo, sort !== 'due_asc' ? sort : ''].filter(Boolean).length
  const windows: { value: Win; label: string }[] = [
    { value: '', label: `All pending (${c.all})` }, { value: 'overdue', label: `Overdue (${c.overdue})` }, { value: 'today', label: `Today (${c.today})` },
    { value: 'week', label: `Next 7 days (${c.week})` }, { value: 'upcoming', label: `Upcoming (${c.upcoming})` },
  ]
  const open = (r: FollowUp) => push(<FollowUpDetail initial={r} onChanged={reloadAll} />)

  return (
    <>
      <Bar title="My Follow-ups" sub={c.overdue ? `${c.overdue} overdue` : undefined}
        right={<>
          <IconBtn icon="calendar" label="Daily reminders" onClick={() => push(<Reminders />)} />
          <IconBtn icon="refresh" label="Refresh" onClick={reloadAll} />
        </>} />
      <SearchBar value={q} onChange={setQ} placeholder="Search lead, mobile or purpose…" onFilter={() => setFilters(true)} filterCount={extra} />
      <div className="fu-bar">
        <span className="fu-sum">{[status === 'pending' ? 'Pending' : status === 'done' ? 'Completed' : status === 'cancelled' ? 'Cancelled' : 'All statuses', win && windows.find((w) => w.value === win)?.label.replace(/ \(\d+\)$/, '')].filter(Boolean).join(' · ')} · {sorted.length} {sorted.length === 1 ? 'follow-up' : 'follow-ups'}</span>
        <div className="ld-tools">
          <button className="ld-ico" aria-label="Import follow-ups" title="Import" onClick={() => push(<ImportFollowUps onDone={reloadAll} />)}><Icon name="upload" size={18} /></button>
          <button className="ld-ico" aria-label="Export follow-ups" title="Export" disabled={sorted.length === 0} onClick={() => void downloadCsv(`/crm/follow-ups/export${qs(query)}`, `follow-ups-${todayISO()}.csv`).catch((e) => toast(errText(e), 'err'))}><Icon name="download" size={18} /></button>
        </div>
      </div>
      <main className="list">
        {rows.loading && !rows.data ? <Spinner /> : rows.error ? <ErrorBox text={rows.error} retry={rows.reload} /> : sorted.length === 0 ?
          <Empty text={q || win || extra ? 'No follow-ups match these filters.' : status === 'pending' ? 'Nothing is owed right now.' : 'Nothing here.'} /> :
          <>
            {sorted.slice(0, shown).map((r) => {
              const late = r.status === 'pending' && r.is_overdue
              return (
                <div key={r.id} className={late ? 'fu-late' : ''}>
                  <RecordCard title={r.subject_name ?? '—'} onClick={() => open(r)}
                    badge={<Badge tone={late ? 'bad' : FU_TONE[r.status]}>{late ? 'Overdue' : FU_LABEL[r.status]}</Badge>}
                    lines={[
                      <span key="c" className="fu-contact"><i>{r.subject_kind === 'customer' ? 'Customer' : 'Lead'}</i>{r.subject_mobile && <b>{r.subject_mobile}</b>}</span>,
                      <span key="d" className={`fu-due ${late ? 'late' : ''}`}>{fmtWhen(r.due_at)}{r.status === 'pending' ? ` · ${relativeTime(r.due_at)}` : ''}</span>,
                      r.purpose && <span key="p" className="fu-purpose">{r.purpose}</span>,
                      r.notes,
                      r.outcome && `Outcome: ${r.outcome}`,
                      <span key="o" className="fu-owner">{r.owner_name ?? 'Unassigned'}</span>,
                    ]} />
                </div>
              )
            })}
            <LoadMore shown={Math.min(shown, sorted.length)} total={sorted.length} onMore={() => setShown((n) => n + PAGE)} />
          </>}
      </main>
      <Fab onClick={() => push(<FollowUpForm onDone={reloadAll} />)} label="Add follow-up" />
      {filters && (
        <Sheet title="Filter follow-ups" onClose={() => setFilters(false)}>
          <div className="fu-chips">
            <small className="muted">Status</small>
            <Chips options={[{ value: 'pending', label: 'Pending' }, { value: 'done', label: 'Completed' }, { value: 'cancelled', label: 'Cancelled' }, { value: 'all', label: 'All' }] as { value: Status; label: string }[]}
              value={status} onChange={(s) => { setStatus(s); if (s !== 'pending') setWin('') }} />
            {status === 'pending' && <><small className="muted">Due</small><Chips options={windows} value={win} onChange={setWin} /></>}
          </div>
          <SelectField label="Contact" value={kind} onChange={(v) => setKind(v as Kind)} placeholder="Leads and customers" options={[{ value: 'lead', label: 'Leads only' }, { value: 'customer', label: 'Customers only' }]} />
          <OwnerField label="Owner" placeholder="Any owner" value={ownerId} onChange={setOwnerId} />
          <DateField label="Due from" value={dueFrom} max={dueTo || undefined} onChange={setDueFrom} />
          <DateField label="Due to" value={dueTo} min={dueFrom || undefined} onChange={setDueTo} />
          <SelectField label="Sort by" value={sort} onChange={(v) => setSort((v || 'due_asc') as Sort)} placeholder="Due soonest first"
            options={[{ value: 'due_desc', label: 'Due latest first' }, { value: 'name', label: 'Contact name' }, { value: 'booked', label: 'Recently booked' }]} />
          <div className="two">
            <Btn onClick={() => { setStatus('pending'); setWin(''); setOwnerId(''); setKind(''); setDueFrom(''); setDueTo(''); setSort('due_asc') }}>Reset</Btn>
            <Btn kind="primary" onClick={() => setFilters(false)}>Show {sorted.length}</Btn>
          </div>
        </Sheet>
      )}
    </>
  )
}

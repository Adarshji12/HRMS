import { useMemo, useState } from 'react'
import { api, qs, type User } from '../../api'
import { Btn, RecordCard, SearchBar, Section, KV, Tabs, IconBtn, useToast } from '../../kit'
import { Empty, ErrorBox, Sheet, Spinner, useLoad } from '../../ui'
import {
  type AttendanceDay, type AttendanceStatus, type RegRequest, type RegStatus, type TypedFailure,
  DayFlags, DaySheet, RequestCard, STATUS, StatusBadge, WORK_MODE_LABEL, addDays, askedLabel, canApproveReg, clockTime, filerLabel, hm, isAdmin, longDate,
  minutesBetween, orgToday, since, supersededIds, typedError,
} from './common'

const DETAIL_DAYS = 30

export default function TeamTab({ user, tz, panel }: { user: User; tz: string | undefined; panel: 'muster' | 'queue' }) {
  const today = orgToday(tz)
  const [day, setDay] = useState('')
  const date = day || today
  const [status, setStatus] = useState('')
  const [dept, setDept] = useState('')
  const [q, setQ] = useState('')
  const [filters, setFilters] = useState(false)
  const [subject, setSubject] = useState<{ id: string; name: string } | null>(null)
  const [openRow, setOpenRow] = useState<AttendanceDay | null>(null)
  const admin = isAdmin(user)

  const muster = useLoad(() => api.get<AttendanceDay[]>(`/attendance/team${qs({ start: date, end: date })}`), [date])
  // Department per person is only readable by admins (GET /admin/employees); managers get no department filter, as on desktop.
  const emp = useLoad(() => (admin ? api.get<{ id: string; department_name: string | null }[]>('/admin/employees').catch(() => []) : Promise.resolve([])), [admin])
  const deptOf = useMemo(() => new Map((emp.data ?? []).map((e) => [e.id, e.department_name ?? ''])), [emp.data])
  const depts = useMemo(() => [...new Set([...deptOf.values()].filter(Boolean))].sort(), [deptOf])

  const data = muster.data
  const counts = useMemo(() => {
    const o: Record<string, number> = {}; let late = 0, missing = 0, worked = 0
    for (const r of data ?? []) { o[r.status] = (o[r.status] ?? 0) + 1; if (r.is_late) late++; if (r.is_missing_punch) missing++; worked += r.worked_minutes }
    return { o, late, missing, worked }
  }, [data])
  const rows = useMemo(() => {
    const n = q.trim().toLowerCase()
    return (data ?? []).filter((r) => (status ? r.status === status : true))
      .filter((r) => (dept ? deptOf.get(r.user_id ?? '') === dept : true))
      .filter((r) => (n ? (r.user_name ?? '').toLowerCase().includes(n) : true))
      .sort((a, b) => (a.user_name ?? '').localeCompare(b.user_name ?? ''))
  }, [data, status, dept, q, deptOf])

  if (panel === 'queue') return <Queue user={user} tz={tz} />
  if (subject) return <PersonHistory user={user} id={subject.id} name={subject.name} end={date} tz={tz} onBack={() => setSubject(null)} />

  const fc = (date !== today ? 1 : 0) + (status ? 1 : 0) + (dept ? 1 : 0)
  return (
    <>
      <SearchBar value={q} onChange={setQ} placeholder="Search name…" onFilter={() => setFilters(true)} filterCount={fc} />
      <div className="at-list" style={{ paddingBottom: 6 }}><b>{longDate(date)}</b> <IconBtn icon="refresh" label="Refresh" onClick={() => void muster.reload()} /></div>
      {muster.error && <div style={{ padding: '0 16px' }}><ErrorBox text={muster.error} retry={muster.reload} /></div>}
      {muster.loading && !data && <Spinner />}
      {data && (
        <>
          <div className="at-kpis">
            <div className="at-kpi"><b>{data.length}</b><small>Records</small></div>
            <div className="at-kpi"><b>{counts.o.present ?? 0}</b><small>Present</small></div>
            <div className="at-kpi"><b>{counts.o.absent ?? 0}</b><small>Absent</small></div>
            <div className="at-kpi"><b>{counts.o.half_day ?? 0} / {counts.o.on_leave ?? 0}</b><small>Half day / leave</small></div>
            <div className="at-kpi"><b>{counts.late}</b><small>Late{counts.missing ? ` · ${counts.missing} no out` : ''}</small></div>
            <div className="at-kpi"><b>{hm(counts.worked)}</b><small>Worked (team)</small></div>
          </div>
          <p className="muted" style={{ padding: '0 16px', margin: '0 0 8px', fontSize: 12.5 }}>
            {date >= today ? 'Today is still running. Only people who already have a record appear — absences and weekly offs are written after the day ends.' : 'One row per person with a record on this date.'}
          </p>
          {data.length === 0 ? <Empty text="No attendance for this day." /> : rows.length === 0 ? <Empty text="No one matches that filter." /> : rows.map((r) => (
            <RecordCard key={r.user_id ?? r.date} title={r.user_name ?? 'Unnamed'} badge={<StatusBadge status={r.status} />} onClick={() => setOpenRow(r)}
              lines={[
                r.check_in_at ? `In ${clockTime(r.check_in_at, tz)} · Out ${r.check_out_at ? clockTime(r.check_out_at, tz) : '—'} · ${hm(r.worked_minutes)}` : 'No punches',
                r.shift_name ? `${r.shift_name} ${r.shift_start_time ?? ''}–${r.shift_end_time ?? ''}` : 'Shift unassigned',
                deptOf.get(r.user_id ?? '') || null,
              ]}
              foot={<DayFlags day={r} />} />
          ))}
        </>
      )}
      {filters && (
        <Sheet title="Filters" onClose={() => setFilters(false)}>
          <label className="ff"><span className="fl">Date</span><input type="date" value={date} onChange={(e) => setDay(e.target.value)} /></label>
          <div className="two"><Btn onClick={() => setDay(addDays(date, -1))}>Previous day</Btn><Btn onClick={() => setDay('')} disabled={date === today}>Today</Btn></div>
          <label className="ff"><span className="fl">Status</span>
            <select value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All statuses</option>
              {(Object.keys(STATUS) as AttendanceStatus[]).map((k) => <option key={k} value={k}>{STATUS[k].label}</option>)}</select></label>
          {depts.length > 0 && <label className="ff"><span className="fl">Department</span>
            <select value={dept} onChange={(e) => setDept(e.target.value)}><option value="">All departments</option>{depts.map((d) => <option key={d} value={d}>{d}</option>)}</select></label>}
          <div className="two"><Btn onClick={() => { setDay(''); setStatus(''); setDept('') }}>Reset</Btn><Btn kind="primary" onClick={() => setFilters(false)}>Apply</Btn></div>
        </Sheet>
      )}
      {openRow && (
        <Sheet title={openRow.user_name ?? 'Employee'} onClose={() => setOpenRow(null)}>
          <div className="at-sheetbody">
            <div className="at-sheet-status"><b>{longDate(openRow.date)}</b><StatusBadge status={openRow.status} /><DayFlags day={openRow} /></div>
            <Section title="Details">
              <KV label="Department" value={deptOf.get(openRow.user_id ?? '')} />
              <KV label="Shift" value={openRow.shift_name ? `${openRow.shift_name} ${openRow.shift_start_time}–${openRow.shift_end_time}` : 'Unassigned'} />
              <KV label="In" value={clockTime(openRow.check_in_at, tz)} /><KV label="Out" value={clockTime(openRow.check_out_at, tz)} />
              <KV label="Worked" value={hm(openRow.worked_minutes)} />
              <KV label="Work mode" value={openRow.work_mode ? WORK_MODE_LABEL[openRow.work_mode] : null} />
              <KV label="Late by" value={openRow.is_late ? hm(openRow.late_minutes) : '—'} />
              <KV label="Early out by" value={openRow.is_early_out ? hm(openRow.early_out_minutes) : '—'} />
              <KV label="Source" value={[openRow.check_in_source, openRow.check_out_source].filter(Boolean).join(' / ')} />
              <KV label="Geo verified" value={openRow.check_in_at ? `in ${openRow.is_geo_verified_in ? 'yes' : 'no'}${openRow.check_out_at ? ` · out ${openRow.is_geo_verified_out ? 'yes' : 'no'}` : ''}` : null} />
              <KV label="Note" value={openRow.note} />
            </Section>
            <div style={{ padding: '0 12px 12px' }}>
              <Btn kind="primary" onClick={() => { if (openRow.user_id) setSubject({ id: openRow.user_id, name: openRow.user_name ?? 'Employee' }); setOpenRow(null) }}>Last {DETAIL_DAYS} days</Btn>
            </div>
          </div>
        </Sheet>
      )}
    </>
  )
}

function PersonHistory({ user, id, name, end, tz, onBack }: { user: User; id: string; name: string; end: string; tz: string | undefined; onBack: () => void }) {
  const start = addDays(end, -(DETAIL_DAYS - 1))
  const [open, setOpen] = useState<string | null>(null)
  const hist = useLoad(() => api.get<AttendanceDay[]>(`/attendance/team${qs({ user_id: id, start, end })}`), [id, end])
  const regs = useLoad(() => api.get<RegRequest[]>(`/regularization${qs({ user_id: id })}`), [id])
  const data = hist.data
  const openDay = open ? (data ?? []).find((r) => r.date === open) ?? null : null
  const t = useMemo(() => {
    let worked = 0, late = 0, lateMin = 0, missing = 0, present = 0
    for (const r of data ?? []) { worked += r.worked_minutes; if (r.is_late) { late++; lateMin += r.late_minutes } if (r.is_missing_punch) missing++; if (r.status === 'present') present++ }
    return { worked, late, lateMin, missing, present }
  }, [data])
  return (
    <>
      <div className="at-list" style={{ paddingBottom: 8 }}>
        <button className="link" onClick={onBack}>← Back to the muster</button>
        <h2 style={{ margin: '6px 0 0' }}>{name}</h2><small className="muted">{start} → {end} · stored records only</small>
      </div>
      {hist.error && <div style={{ padding: '0 16px' }}><ErrorBox text={hist.error} retry={hist.reload} /></div>}
      {hist.loading && !data && <Spinner />}
      {data && (
        <>
          <div className="at-kpis">
            <div className="at-kpi"><b>{t.present}</b><small>Present</small></div>
            <div className="at-kpi"><b>{hm(t.worked)}</b><small>Worked</small></div>
            <div className="at-kpi"><b>{t.late}</b><small>{t.late ? `Late · ${hm(t.lateMin)}` : 'Never late'}</small></div>
            <div className="at-kpi"><b>{t.missing}</b><small>No check-out</small></div>
          </div>
          {data.length === 0 ? <Empty text="No records in this window. This person may not have punched, or has moved out of your reporting line." /> :
            <div className="at-list">{[...data].reverse().map((r) => (
              <div key={r.date} className="rcard tap" style={{ margin: '0 0 10px' }} role="button" onClick={() => setOpen(r.date)}>
                <div className="between"><b className="rtitle">{longDate(r.date)}</b><StatusBadge status={r.status} /></div>
                <div className="rline">{r.shift_name ?? 'Unassigned'} · {clockTime(r.check_in_at, tz)} – {clockTime(r.check_out_at, tz)} · {hm(r.worked_minutes)}</div>
                <DayFlags day={r} />
              </div>))}</div>}
        </>
      )}
      {open && openDay && (
        <DaySheet date={open} day={openDay} tz={tz} name={name} onClose={() => setOpen(null)} requests={regs.data ?? undefined}
          canFile={canApproveReg(user)} onBehalf={id === user.id ? null : { userId: id, name }}
          onFiled={() => { void regs.reload(); void hist.reload() }} />
      )}
    </>
  )
}

/* ------------------------------------------------------- review queue -- */
function ReviewCard({ row, tz, user, onDone }: { row: RegRequest; tz: string | undefined; user: User; onDone: () => void }) {
  const [rejecting, setRejecting] = useState(false)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState<RegStatus | null>(null)
  const [fail, setFail] = useState<TypedFailure | null>(null)
  const toast = useToast()
  const blocked = row.user_id === user.id && user.role !== 'owner'
  const filer = filerLabel(row)
  const span = minutesBetween(row.requested_check_in, row.requested_check_out)
  async function decide(status: RegStatus) {
    if (status === 'rejected' && !note.trim()) return
    setBusy(status); setFail(null)
    try {
      await api.post(`/regularization/${row.id}/review`, { status, review_note: note.trim() || null })
      toast(status === 'approved' ? `Approved — ${row.user_name ?? 'record'} now reads ${askedLabel(row, tz)}` : 'Rejected. The attendance record was not touched.')
      onDone()
    } catch (e) {
      const f = typedError(e); setFail(f)
      if (f.reason === 'already_decided' || f.reason === 'not_found') onDone()
    } finally { setBusy(null) }
  }
  return (
    <div className="at-req">
      <div className="between"><b>{row.user_name ?? 'Unnamed'}</b><small className="muted">waiting {since(row.created_at)}</small></div>
      <small className="muted">{longDate(row.date)}{filer ? ` · filed by ${filer}` : ''}</small>
      <div className="at-asked">{askedLabel(row, tz)}{span !== null && span > 0 ? <small className="muted"> · {hm(span)} worked</small> : null}</div>
      <div className="at-quote">“{row.reason}”</div>
      {fail && <div className="err">{fail.message}</div>}
      {blocked ? <small className="muted">This is your own request. Somebody above you has to decide it.</small> : (
        <>
          <label className="ff"><span className="fl">{rejecting ? 'Why are you rejecting it? *' : 'Note (optional)'}</span>
            {rejecting ? <textarea rows={2} maxLength={2000} value={note} disabled={!!busy} onChange={(e) => setNote(e.target.value)} placeholder="The gate log has you arriving at 09:40, not 08:30." />
              : <input value={note} maxLength={2000} disabled={!!busy} onChange={(e) => setNote(e.target.value)} placeholder="Confirmed against the visitor book." />}
            <small>{rejecting ? 'Required — without it the same request arrives again tomorrow.' : 'Shown to the employee, and it becomes the day’s note on the record.'}</small></label>
          <div className="two">
            <Btn kind="primary" busy={busy === 'approved'} disabled={!!busy || rejecting} onClick={() => void decide('approved')}>Approve</Btn>
            {rejecting ? <Btn kind="danger" busy={busy === 'rejected'} disabled={!!busy || !note.trim()} onClick={() => void decide('rejected')}>Confirm rejection</Btn>
              : <Btn disabled={!!busy} onClick={() => setRejecting(true)}>Reject…</Btn>}
          </div>
          {rejecting && <button className="link" onClick={() => setRejecting(false)}>Back</button>}
          <small className="muted">Approving overwrites only the halves asked for, re-classifies the day and clears the location evidence on the punches it moves. Rejecting changes nothing.</small>
        </>
      )}
    </div>
  )
}

function Queue({ user, tz }: { user: User; tz: string | undefined }) {
  const [view, setView] = useState<RegStatus>('pending')
  const q = useLoad(() => api.get<RegRequest[]>(`/regularization/review${qs({ status: view })}`), [view])
  const rows = q.data ?? []
  const sup = useMemo(() => supersededIds(rows), [rows])
  const oldest = rows.reduce<string | null>((a, r) => (a === null || r.created_at < a ? r.created_at : a), null)
  const people = new Set(rows.map((r) => r.user_id)).size
  return (
    <>
      <Tabs tabs={[{ value: 'pending', label: 'Awaiting you' }, { value: 'approved', label: 'Approved' }, { value: 'rejected', label: 'Rejected' }]} value={view} onChange={(v) => setView(v as RegStatus)} />
      <div className="at-kpis" style={{ gridTemplateColumns: '1fr 1fr' }}>
        <div className="at-kpi"><b>{rows.length}</b><small>{view === 'pending' ? 'Awaiting you' : `${view} by your line`} · {people} {people === 1 ? 'person' : 'people'}</small></div>
        <div className="at-kpi"><b>{oldest ? since(oldest) : '—'}</b><small>{view === 'pending' ? 'Oldest waiting' : 'Oldest filed'}</small></div>
      </div>
      <div className="at-list">
        {q.error && <ErrorBox text={q.error} retry={q.reload} />}
        {q.loading && !q.data && <Spinner />}
        {q.data && rows.length === 0 && <Empty text={view === 'pending' ? 'Nothing waiting on you. Corrections filed by anyone in your reporting line land here.' : `No ${view} corrections.`} />}
        {rows.map((r) => view === 'pending'
          ? <ReviewCard key={r.id} row={r} tz={tz} user={user} onDone={() => void q.reload()} />
          : <RequestCard key={r.id} row={r} tz={tz} supersededBy={sup.get(r.id)} showName />)}
      </div>
    </>
  )
}

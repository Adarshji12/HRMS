import { useMemo, useState } from 'react'
import { api } from '../../api'
import { Chips } from '../../kit'
import { Empty, ErrorBox, Spinner, useLoad } from '../../ui'
import { DaySheet, RequestCard, supersededIds, type AttendanceDay, type RegRequest } from './common'

type Load = ReturnType<typeof useLoad<RegRequest[]>>

/** Every correction I have asked for, with outcome; opens the day to file another. */
export default function RegsTab({ tz, regs }: { tz: string | undefined; regs: Load }) {
  const [view, setView] = useState<'all' | 'pending' | 'approved' | 'rejected'>('all')
  const [open, setOpen] = useState<string | null>(null)
  const rows = regs.data ?? []
  const sup = useMemo(() => supersededIds(rows), [rows])
  const shown = rows.filter((r) => view === 'all' || r.status === view)
  const pend = rows.filter((r) => r.status === 'pending').length
  const day = useLoad(() => (open ? api.get<AttendanceDay[]>(`/attendance/me?start=${open}&end=${open}`) : Promise.resolve(null)), [open])
  return (
    <>
      <p className="muted" style={{ padding: '0 16px', margin: '0 0 8px', fontSize: 13 }}>Ask for a fix when a punch is missing or wrong. A manager decides each one — pick a day on My attendance, or open one below. A pending request is decided by your manager; ask them to reject it if it is wrong, then file again.</p>
      <Chips options={[{ value: 'all', label: 'All' }, { value: 'pending', label: `Pending${pend ? ` ${pend}` : ''}` }, { value: 'approved', label: 'Approved' }, { value: 'rejected', label: 'Rejected' }]} value={view} onChange={setView} />
      <div className="at-list">
        {regs.error && <ErrorBox text={regs.error} retry={regs.reload} />}
        {regs.loading && !regs.data && <Spinner />}
        {regs.data && rows.length === 0 && <Empty text="No correction requests yet. To ask for one, pick a day on My attendance." />}
        {regs.data && rows.length > 0 && shown.length === 0 && <Empty text="Nothing with that status." />}
        {shown.map((r) => <RequestCard key={r.id} row={r} tz={tz} supersededBy={sup.get(r.id)} onOpenDay={() => setOpen(r.date)} />)}
      </div>
      {open && (day.loading && !day.data ? null :
        <DaySheet date={open} day={day.data?.[0] ?? null} tz={tz} onClose={() => setOpen(null)} requests={regs.data ?? undefined} onBehalf={null}
          onFiled={() => { void regs.reload(); void day.reload() }} />)}
    </>
  )
}

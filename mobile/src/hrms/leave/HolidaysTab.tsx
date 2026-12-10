import { useState } from 'react'
import { api, errText } from '../../api'
import { Badge, Btn, Chips, RecordCard, useToast } from '../../kit'
import { Empty, ErrorBox, Spinner, today, useLoad } from '../../ui'
import type { Holiday } from './shared'

interface Settings { optional_holiday_quota: number; optional_holidays_are_unlimited: boolean }
const dmy = (iso: string) => new Date(iso + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })

/** Holiday calendar with this employee's optional-holiday choices (GET /leave/holidays, PUT /leave/holidays/opt-ins). */
export default function HolidaysTab() {
  const toast = useToast()
  const [view, setView] = useState('upcoming')
  const [busy, setBusy] = useState<string | null>(null)
  const q = useLoad(() => api.get<Holiday[]>('/leave/holidays'), [])
  const settings = useLoad(() => api.get<Settings>('/leave/settings').catch(() => null), [])
  if (q.error) return <ErrorBox text={q.error} retry={q.reload} />
  if (q.loading && !q.data) return <Spinner />
  const t0 = today()
  const all = q.data ?? []
  const rows = all.filter((h) => view === 'all' || h.holiday_date >= t0)
  const chosen = all.filter((h) => h.is_optional && h.opted_in)
  const quota = settings.data?.optional_holiday_quota ?? 0
  const unlimited = settings.data ? (settings.data.optional_holidays_are_unlimited || quota === 0) : true
  const optionalCount = all.filter((h) => h.is_optional).length

  async function toggle(h: Holiday) {
    const ids = new Set(chosen.map((x) => x.id))
    if (h.opted_in) ids.delete(h.id); else ids.add(h.id)
    setBusy(h.id)
    try {
      await api.put('/leave/holidays/opt-ins', { holiday_ids: [...ids] })
      toast(h.opted_in ? `${h.name} removed from your holidays` : `${h.name} added to your holidays`)
      await q.reload()
    } catch (e) { toast(errText(e), 'err') } finally { setBusy(null) }
  }

  return (
    <>
      <Chips options={[{ value: 'upcoming', label: 'Upcoming' }, { value: 'all', label: 'Whole year' }]} value={view} onChange={setView} />
      {optionalCount > 0 && <p className="lv-hint">Optional holidays: you have chosen {chosen.length}{unlimited ? '' : ` of ${quota}`}. An optional holiday is a day off only for people who choose it.</p>}
      <div className="lv-pad lv-stack">
        {rows.length === 0 ? <Empty text="No holidays to show." /> : rows.map((h) => (
          <RecordCard key={h.id} title={h.name}
            badge={h.is_optional ? (h.opted_in ? <Badge tone="good">Opted in</Badge> : <Badge tone="info">Optional</Badge>) : <Badge>{h.holiday_type ?? 'public'}</Badge>}
            lines={[dmy(h.holiday_date), h.description, h.branch_name && `Branch: ${h.branch_name}`, h.is_optional && h.holiday_type && `Type: ${h.holiday_type}`]}
            foot={h.is_optional && h.holiday_date >= t0 ? <div className="actions"><Btn busy={busy === h.id} kind={h.opted_in ? 'default' : 'primary'} onClick={() => void toggle(h)}>{h.opted_in ? 'Remove from my holidays' : 'Take this holiday'}</Btn></div> : undefined} />
        ))}
      </div>
    </>
  )
}

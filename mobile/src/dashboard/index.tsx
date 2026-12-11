import type { ReactNode } from 'react'
import { api, openFull, qs, type User } from '../api'
import { Bar, IconBtn } from '../kit'
import { useNav } from '../nav'
import { Icon } from '../Icons'
import { Spinner, useLoad } from '../ui'
import Dashboard from '../crm/Dashboard'
import HrDashboard from '../hrms/HrDashboard'
import { Bars } from '../crm/dashboard/parts'
import '../crm/dashboard.css'
import './dashboard.css'

/** Company Overview — the desktop's main Dashboard: a headline strip, then HR, desk monitor, CRM and ERP bands. */

type Tone = 'brand' | 'good' | 'warn' | 'bad' | 'idle'
const soft = <T,>(run: () => Promise<T>) => run().catch(() => null)
const fmt = (n: number | string | null | undefined) => (n === null || n === undefined ? '—' : Number(n).toLocaleString('en-IN'))
const inr = (v: number | string | null | undefined) => {
  const n = Number(v ?? 0)
  if (!Number.isFinite(n)) return '₹0'
  if (Math.abs(n) >= 1e7) return `₹${(n / 1e7).toFixed(1)}Cr`
  if (Math.abs(n) >= 1e5) return `₹${(n / 1e5).toFixed(1)}L`
  return `₹${Math.round(n).toLocaleString('en-IN')}`
}
const hours = (s: number) => `${(s / 3600).toFixed(s >= 36000 ? 0 : 1)}h`
const owed = (v: number | string | null | undefined, tone: Tone): Tone => (Number(v ?? 0) > 0 ? tone : 'idle')
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

interface Emp { is_active: boolean; status?: string | null; joined_on?: string | null }
interface Dept { id: string; name: string; is_active: boolean; member_count: number }
interface DayRow { status: string; is_late: boolean }
interface Counts { leave: number; regularization: number; total: number }
interface Monitor { online_count: number; offline_count: number; working_count: number; employee_count: number; totals: { tracked_s: number; active_s: number; productivity_pct: number; efficiency_pct: number } }
interface Leads { total_leads: number; total_leads_all_time: number; new_leads: number; todays_leads: number; conversion_rate: number; converted_leads: number; lost_leads: number; follow_ups_due_today: number; overdue_follow_ups: number; funnel: { status_id: string | null; name: string; colour: string; count: number }[] }
type Num = Record<string, number | string>
interface Erp { procurement: Num; inventory: Num & { low_stock_items: { id: string; code: string; name: string; available: string; reorder_level: string }[] }; sales: Num; billing: Num }

function Kpi({ label, value, hint, tone, icon }: { label: string; value: ReactNode; hint: string; tone: Tone; icon: string }) {
  return (
    <div className={`db-kpi t-${tone}`}>
      <div className="db-kh"><small>{label}</small><i className="db-ki"><Icon name={icon} size={16} /></i></div>
      <b>{value}</b><span>{hint}</span>
    </div>
  )
}

function Band({ icon, title, note, onOpen, openLabel, children }: { icon: string; title: string; note: string; onOpen: () => void; openLabel: string; children: ReactNode }) {
  return (
    <section className="co-band">
      <header className="co-head">
        <span className="co-ic"><Icon name={icon} size={20} /></span>
        <div className="co-tx"><h2>{title}</h2><p>{note}</p></div>
        <button className="co-open" onClick={onOpen}>{openLabel} ›</button>
      </header>
      {children}
    </section>
  )
}

function Panel({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return <div className="db-panel"><div className="db-ph"><div><h3>{title}</h3>{note && <p>{note}</p>}</div></div>{children}</div>
}

export default function CompanyOverview({ user }: { user: User }) {
  const { push } = useNav()
  const today = ymd(new Date())
  const from30 = ymd(new Date(Date.now() - 30 * 86_400_000))

  const all = useLoad(async () => {
    const mods = await soft(() => api.get<{ modules: Record<string, { enabled: boolean }> }>('/org/modules'))
    const on = (k: string) => (mods ? Boolean(mods.modules?.[k]?.enabled) : true)
    const [emps, depts, att, appr, mon, leads, erp] = await Promise.all([
      soft(() => api.get<Emp[]>('/admin/employees')),
      soft(() => api.get<Dept[]>('/org/departments')),
      soft(() => api.get<DayRow[]>(`/attendance/team${qs({ start: today, end: today })}`)),
      soft(() => api.get<Counts>('/approvals/counts')),
      soft(() => api.get<Monitor>(`/admin/dashboard${qs({ day: today })}`)),
      on('crm') ? soft(() => api.get<Leads>(`/crm/dashboard${qs({ date_from: from30, date_to: today })}`)) : Promise.resolve(null),
      on('erp') ? soft(() => api.get<Erp>('/erp/dashboard')) : Promise.resolve(null),
    ])
    return { emps, depts, att, appr, mon, leads, erp, showCrm: on('crm'), showErp: on('erp') }
  }, [user.id])

  const d = all.data
  let body: ReactNode = <Spinner />
  if (all.error) body = <div className="err">{all.error}</div>
  else if (d) {
    const people = d.emps ?? []
    const active = people.filter((p) => p.is_active && (p.status ?? 'active') !== 'inactive')
    const headcount = active.length
    const joiners = people.filter((p) => p.joined_on?.startsWith(today.slice(0, 7))).length
    const rows = d.att
    const present = rows ? rows.filter((r) => r.status === 'present' || r.status === 'half_day') : []
    const late = present.filter((r) => r.is_late).length
    const onLeave = rows ? rows.filter((r) => r.status === 'on_leave').length : 0
    const absent = rows ? rows.filter((r) => r.status === 'absent').length : 0
    const notMarked = Math.max(0, headcount - present.length - onLeave - absent)
    const depts = [...(d.depts ?? [])].filter((x) => x.is_active).sort((a, b) => b.member_count - a.member_count)
    const deptMax = Math.max(1, ...depts.map((x) => x.member_count))
    const m = d.mon, c = d.leads, e = d.erp, ap = d.appr
    const funnel = (c?.funnel ?? []).filter((f) => f.count > 0)
    const funnelMax = Math.max(1, ...funnel.map((f) => f.count))
    const seg = [
      { k: 'p', label: 'Present', v: present.length - late, color: 'var(--green)' },
      { k: 'l', label: 'Late', v: late, color: '#d97706' },
      { k: 'v', label: 'On leave', v: onLeave, color: 'var(--brand-highlight)' },
      { k: 'a', label: 'Absent', v: absent, color: 'var(--red)' },
      { k: 'n', label: 'Not marked', v: notMarked, color: 'var(--line)' },
    ]
    const segTotal = Math.max(1, seg.reduce((s, x) => s + x.v, 0))

    body = (
      <div className="co">
        <section className="co-hero">
          <div className="co-hero-top"><div><b>Company at a glance</b><small>{new Date().toLocaleDateString('en-GB', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' })}</small></div><Icon name="approvals" size={22} /></div>
          <div className="co-hero-grid">
            <div><b>{fmt(headcount)}</b><small>Employees</small></div>
            <div><b>{rows ? fmt(present.length) : '—'}</b><small>Present today</small></div>
            <div><b>{m ? fmt(m.online_count) : '—'}</b><small>Online now</small></div>
            <div className={Number(ap?.total ?? 0) > 0 ? 'alert' : ''}><b>{fmt(ap?.total)}</b><small>Pending approvals</small></div>
            {d.showCrm && <div><b>{c ? fmt(c.new_leads) : '—'}</b><small>New leads · 30d</small></div>}
          </div>
        </section>

        <Band icon="hrms" title="HR" note="Headcount, attendance and people waiting on you" openLabel="HR dashboard" onOpen={() => push(<HrDashboard user={user} />)}>
          <div className="db-kpis">
            <Kpi label="Headcount" value={fmt(headcount)} hint={`${depts.length} departments`} tone="brand" icon="hrms" />
            <Kpi label="New joiners" value={fmt(joiners)} hint="This month" tone="good" icon="plus" />
            <Kpi label="On leave today" value={rows ? fmt(onLeave) : '—'} hint={rows ? `${absent} absent` : 'No attendance data'} tone={owed(onLeave, 'warn')} icon="leave" />
            <Kpi label="Leave requests" value={fmt(ap?.leave)} hint={`${fmt(ap?.regularization)} attendance corrections`} tone={owed(ap?.leave, 'warn')} icon="calendar" />
          </div>
          <Panel title="Today’s attendance" note={rows ? `${present.length + onLeave + absent} of ${headcount} accounted for` : undefined}>
            {!rows ? <p className="db-none">Not available.</p> : (
              <>
                <div className="co-stack">{seg.filter((s) => s.v > 0).map((s) => <span key={s.k} style={{ width: `${(s.v / segTotal) * 100}%`, background: s.color }} />)}</div>
                <ul className="co-legend">{seg.map((s) => <li key={s.k}><i style={{ background: s.color }} /><span>{s.label}</span><b>{s.v}</b></li>)}</ul>
              </>
            )}
          </Panel>
          <Panel title="Headcount by department" note={depts.length ? `Top ${Math.min(depts.length, 7)} of ${depts.length}` : undefined}>
            {!d.depts ? <p className="db-none">Not available.</p> : depts.length === 0 ? <p className="db-none">No departments yet.</p> : (
              <Bars rows={depts.slice(0, 7).map((x) => ({ key: x.id, label: x.name, width: (x.member_count / deptMax) * 100, value: String(x.member_count), note: '' }))} />
            )}
          </Panel>
        </Band>

        <Band icon="pin" title="Desk monitor" note="Who is at their desk today" openLabel="Open on web" onOpen={() => void openFull('/dashboards/monitor')}>
          <div className="db-kpis">
            <Kpi label="Online now" value={m ? fmt(m.online_count) : '—'} hint={m ? `${m.offline_count} offline` : 'No tracking data'} tone="good" icon="pin" />
            <Kpi label="Working today" value={m ? fmt(m.working_count) : '—'} hint={m ? `of ${m.employee_count} tracked` : '—'} tone="brand" icon="hrms" />
            <Kpi label="Time tracked" value={m ? hours(m.totals.tracked_s) : '—'} hint={m ? `${hours(m.totals.active_s)} active` : '—'} tone="idle" icon="clock" />
            <Kpi label="Productivity" value={m ? `${Math.round(m.totals.productivity_pct)}%` : '—'} hint={m ? `${Math.round(m.totals.efficiency_pct)}% efficiency` : '—'} tone={m && m.totals.productivity_pct < 50 ? 'warn' : 'good'} icon="target" />
          </div>
        </Band>

        {d.showCrm && (
          <Band icon="crm" title="CRM" note="The last 30 days of the sales pipeline" openLabel="CRM dashboard" onOpen={() => push(<Dashboard />)}>
            <div className="db-kpis">
              <Kpi label="Total leads" value={c ? fmt(c.total_leads) : '—'} hint={c ? `${fmt(c.total_leads_all_time)} all time` : '—'} tone="brand" icon="crm" />
              <Kpi label="New leads" value={c ? fmt(c.new_leads) : '—'} hint={c ? `${fmt(c.todays_leads)} today` : '—'} tone="good" icon="plus" />
              <Kpi label="Conversion" value={c ? `${c.conversion_rate}%` : '—'} hint={c ? `${fmt(c.converted_leads)} converted · ${fmt(c.lost_leads)} lost` : '—'} tone="brand" icon="target" />
              <Kpi label="Follow-ups due" value={c ? fmt(c.follow_ups_due_today) : '—'} hint={c ? `${fmt(c.overdue_follow_ups)} overdue` : '—'} tone={owed(c?.overdue_follow_ups, 'bad')} icon="followup" />
            </div>
            <Panel title="Pipeline by stage">
              {!c ? <p className="db-none">Not available.</p> : funnel.length === 0 ? <p className="db-none">No leads in this period.</p> : (
                <Bars rows={funnel.slice(0, 7).map((f) => ({ key: f.status_id ?? f.name, label: f.name, dot: f.colour || undefined, width: (f.count / funnelMax) * 100, value: String(f.count), note: '' }))} />
              )}
            </Panel>
          </Band>
        )}

        {d.showErp && (
          <Band icon="card" title="ERP" note="Money owed, stock on hand and orders in flight" openLabel="Open on web" onOpen={() => void openFull('/dashboards/erp')}>
            {!e ? <p className="db-none">Not available — you may not have an ERP role yet.</p> : (
              <>
                <div className="db-kpis">
                  <Kpi label="Billed this month" value={inr(e.billing.billed_this_month)} hint={`${fmt(e.billing.drafts)} drafts`} tone="good" icon="wallet" />
                  <Kpi label="Sales backlog" value={inr(e.sales.backlog_value)} hint={`${fmt(e.sales.orders_open)} open orders`} tone="brand" icon="quote" />
                  <Kpi label="Stock value" value={inr(e.inventory.stock_value)} hint={`${fmt(e.inventory.transfers_in_transit)} in transit`} tone="good" icon="building" />
                  <Kpi label="Open POs" value={fmt(e.procurement.pos_open)} hint={`${inr(e.procurement.open_po_value)} · ${fmt(e.procurement.pos_overdue)} late`} tone={owed(e.procurement.pos_overdue, 'warn')} icon="card" />
                  <Kpi label="Low stock" value={fmt(e.inventory.low_stock)} hint="Below reorder level" tone={owed(e.inventory.low_stock, 'bad')} icon="clock" />
                </div>
                <Panel title="Waiting on approval" note="Across procurement, stock and sales">
                  <ul className="co-list">
                    {[['Requisitions', e.procurement.requisitions_pending], ['Purchase orders', e.procurement.pos_pending], ['Vendors', e.procurement.vendors_pending],
                      ['Stock adjustments', e.inventory.adjustments_pending], ['Sales orders', e.sales.orders_pending], ['Credit notes', e.billing.credit_notes_pending]].map(([l, v]) => (
                      <li key={l as string}><span>{l}</span><b className={Number(v) > 0 ? 'hot' : ''}>{fmt(v as number)}</b></li>
                    ))}
                  </ul>
                </Panel>
                <Panel title="Low stock items" note="Available below the reorder level">
                  {e.inventory.low_stock_items.length === 0 ? <p className="db-none">Every item is above its reorder level.</p> : (
                    <ul className="co-list">
                      {e.inventory.low_stock_items.slice(0, 6).map((it) => (
                        <li key={it.id}><span>{it.name}<small>{it.code} · reorder at {fmt(it.reorder_level)}</small></span><b className="hot">{fmt(it.available)} left</b></li>
                      ))}
                    </ul>
                  )}
                </Panel>
              </>
            )}
          </Band>
        )}
        <p className="db-none">Figures refresh when the page opens.</p>
      </div>
    )
  }

  return (
    <>
      <Bar title="Dashboard" sub="Company overview" right={<IconBtn icon="refresh" label="Refresh" onClick={() => void all.reload()} />} />
      <main className="list">{body}</main>
    </>
  )
}

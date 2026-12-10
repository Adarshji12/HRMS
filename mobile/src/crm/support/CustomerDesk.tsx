import { useMemo, useState } from 'react'
import { api } from '../../api'
import { Badge, Bar, Btn, IconBtn, KV, RecordCard, Section, Tabs } from '../../kit'
import { useNav } from '../../nav'
import { Empty, ErrorBox, Spinner, fmtDate, fmtDateTime, rupees, useLoad } from '../../ui'
import LogForm from './LogForm'
import TicketDetail from './TicketDetail'
import { dueTone, inDays, label, toneOf, waLink, type CustomerDetailData } from '../customers/shared'
import '../support.css'

interface Item { id: string; name: string; description: string | null; sale_price: string; is_active: boolean }
type Tab = 'plans' | 'visits' | 'cross' | 'history'

/** The desk's view of one customer: who they are, what they hold, what to offer, every call. */
export default function CustomerDesk({ customerId, onChanged }: { customerId: string; onChanged?: () => void }) {
  const { push } = useNav()
  const { data: c, error, loading, reload } = useLoad(() => api.get<CustomerDetailData>(`/crm/customers/${customerId}`), [customerId])
  const [tab, setTab] = useState<Tab>('history')
  const items = useLoad(() => (tab === 'cross' ? api.get<Item[]>('/erp/items?active_only=true').catch(() => [] as Item[]) : Promise.resolve(null)), [tab])
  const owned = useMemo(() => new Set((c?.plans ?? []).map((p) => p.product_id).filter(Boolean) as string[]), [c])
  const refresh = () => { void reload(); onChanged?.() }

  if (!c) return <><Bar title="Customer" /><main className="list">{loading ? <Spinner /> : <ErrorBox text={error ?? 'Not found'} retry={reload} />}</main></>
  const active = c.plans.filter((p) => p.status === 'active').length
  const next = c.plans.filter((p) => p.renewal_on && p.days_to_renewal !== null).sort((a, b) => (a.days_to_renewal ?? 0) - (b.days_to_renewal ?? 0))[0]
  const open = c.interactions.filter((i) => i.status === 'open').length
  const wa = waLink(c.whatsapp ?? c.mobile)
  const rest = (items.data ?? []).filter((i) => i.is_active && !owned.has(i.id))

  return (
    <>
      <Bar title={c.name} sub={`${c.code}${c.company ? ` · ${c.company}` : ''}`} right={<IconBtn icon="refresh" label="Refresh" onClick={() => void reload()} />} />
      <div className="cu-head"><Badge tone={toneOf(c.status)}>{label(c.status)}</Badge></div>
      <div className="sp-quick">
        <div><small>Active plans</small><b>{active}</b></div>
        <div className={next && (next.days_to_renewal ?? 0) < 0 ? 'late' : ''}><small>Next renewal</small><b>{next ? `${fmtDate(next.renewal_on)}` : '—'}</b>{next && <small>{inDays(next.days_to_renewal)}</small>}</div>
        <div className={open > 0 ? 'warn' : ''}><small>Open tickets</small><b>{open}</b></div>
      </div>
      <div className="sp-actions">
        <Btn kind="primary" onClick={() => push(<LogForm customer={c} onDone={refresh} />)}>Log interaction</Btn>
        <Btn icon="crm" href={`tel:${c.mobile}`}>Call</Btn>
        {wa && <Btn href={wa}>WhatsApp</Btn>}
      </div>
      <Section title="Contact" collapsible defaultOpen={false}>
        <KV label="Mobile" value={c.mobile} href={`tel:${c.mobile}`} /><KV label="Email" value={c.email} href={c.email ? `mailto:${c.email}` : undefined} />
        <KV label="Account manager" value={c.manager_name} /><KV label="Location" value={[c.city_name, c.state_name].filter(Boolean).join(', ')} />
      </Section>
      <div className="sp-tabs"><Tabs value={tab} onChange={setTab} tabs={[{ value: 'history', label: 'History', count: c.interactions.length }, { value: 'plans', label: 'Plans', count: c.plans.length },
        { value: 'visits', label: 'Visits', count: c.visits.length }, { value: 'cross', label: 'Cross-sell' }]} /></div>
      {tab === 'history' && (c.interactions.length === 0 ? <Empty text="No support calls yet." /> : c.interactions.map((i) => (
        <RecordCard key={i.id} title={i.ticket_no} onClick={() => push(<TicketDetail ticket={i} onChanged={refresh} />)} badge={<Badge tone={toneOf(i.status)}>{i.status}</Badge>}
          lines={[`${fmtDateTime(i.created_at)} · ${i.direction === 'inbound' ? '↓ Inbound' : '↑ Outbound'}`, i.disposition_name, i.remarks, i.staff_name && `Staff ${i.staff_name}`, i.follow_up_due_at && `Follow-up ${fmtDateTime(i.follow_up_due_at)}`]} />
      )))}
      {tab === 'plans' && (c.plans.length === 0 ? <Empty text="No plans recorded. Add one on their record." /> : c.plans.map((p) => (
        <RecordCard key={p.id} title={p.product_name} badge={<Badge tone={toneOf(p.status)}>{p.status}</Badge>}
          lines={[p.plan_name, `${fmtDate(p.start_on)} → ${p.end_on ? fmtDate(p.end_on) : '—'}`,
            p.renewal_on ? <span className={dueTone(p.days_to_renewal) === 'bad' ? 'red' : undefined}>Renewal {fmtDate(p.renewal_on)} · {inDays(p.days_to_renewal)}</span> : null, `${rupees(p.amount)} · ${p.payment_status}`]} />
      )))}
      {tab === 'visits' && (c.visits.length === 0 ? <Empty text="No field visits booked with this customer." /> : c.visits.map((v) => (
        <RecordCard key={v.id} title={v.visit_no} badge={<Badge tone={toneOf(v.status)}>{label(v.status)}</Badge>}
          lines={[fmtDateTime(v.scheduled_at), v.visit_type_name, v.employee_name ?? 'Unassigned', v.outcome]} />
      )))}
      {tab === 'cross' && (items.loading && !items.data ? <Spinner /> : rest.length === 0 ? <Empty text={(items.data ?? []).length ? 'This customer already has every item.' : 'No items yet. Add them under ERP → Items.'} /> : rest.map((i) => (
        <RecordCard key={i.id} title={i.name} badge={<Badge tone="info">{rupees(i.sale_price)}</Badge>} lines={[i.description]} />
      )))}
    </>
  )
}

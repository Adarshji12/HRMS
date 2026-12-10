import { useState } from 'react'
import { api } from '../../api'
import { Badge, Bar, Btn, Confirm, IconBtn, KV, RecordCard, Section, Tabs, useAsync } from '../../kit'
import { useNav } from '../../nav'
import { ActionMenu, Empty, ErrorBox, Spinner, fmtDate, fmtDateTime, rupees, useLoad } from '../../ui'
import LogForm from '../support/LogForm'
import CustomerForm from './CustomerForm'
import FollowUpForm from './FollowUpForm'
import PlanForm from './PlanForm'
import { dueTone, inDays, label, toneOf, waLink, type CustomerDetailData, type CustomerPlan } from './shared'

type Tab = 'customer' | 'items' | 'support' | 'followups' | 'visits' | 'quotations'

export default function CustomerDetail({ id, onChanged }: { id: string; onChanged: () => void }) {
  const { push, pop } = useNav()
  const run = useAsync()
  const { data: c, error, loading, reload } = useLoad(() => api.get<CustomerDetailData>(`/crm/customers/${id}`), [id])
  const [tab, setTab] = useState<Tab>('customer')
  const [confirm, setConfirm] = useState<null | { title: string; message: string; label: string; fn: () => Promise<void> }>(null)
  const refresh = () => { void reload(); onChanged() }

  if (!c) return <><Bar title="Customer" right={<IconBtn icon="refresh" label="Refresh" onClick={() => void reload()} />} /><main className="list">{loading ? <Spinner /> : <ErrorBox text={error ?? 'Not found'} retry={reload} />}</main></>

  const wa = waLink(c.whatsapp ?? c.mobile)
  const openFu = c.follow_ups.filter((f) => f.status === 'pending')
  const askPlanDelete = (p: CustomerPlan) => setConfirm({ title: 'Remove item', message: `Remove ${p.product_name} from ${c.name}?`, label: 'Remove',
    fn: async () => { if (await run(() => api.del(`/crm/plans/${p.id}`), 'Item removed')) { setConfirm(null); refresh() } } })

  return (
    <>
      <Bar title={c.name} sub={`${c.code}${c.company ? ` · ${c.company}` : ''}`} right={<IconBtn icon="refresh" label="Refresh" onClick={() => void reload()} />} />
      <div className="cu-head"><Badge tone={toneOf(c.status)}>{label(c.status)}</Badge>
        {c.converted_from_lead_id && <Badge tone="info">Converted from lead</Badge>}
        {c.primary_plan?.days_to_renewal !== null && c.primary_plan?.days_to_renewal !== undefined && <Badge tone={dueTone(c.primary_plan.days_to_renewal)}>Renewal {inDays(c.primary_plan.days_to_renewal)}</Badge>}</div>
      <div className="sp-actions cu-acts">
        <Btn href={`tel:${c.mobile}`}>Call</Btn>
        {wa && <Btn href={wa}>WhatsApp</Btn>}
        {c.email && <Btn href={`mailto:${c.email}`}>Email</Btn>}
        <ActionMenu>
          <Btn kind="primary" onClick={() => push(<LogForm customer={c} onDone={refresh} />)}>Log interaction</Btn>
          <Btn onClick={() => push(<FollowUpForm customerId={c.id} onDone={refresh} />)}>Add follow-up</Btn>
          <Btn onClick={() => push(<PlanForm customerId={c.id} onDone={refresh} />)}>Add item</Btn>
          <Btn onClick={() => push(<CustomerForm customer={c} onDone={refresh} />)}>Edit</Btn>
          <Btn kind="danger" onClick={() => setConfirm({ title: 'Delete customer', message: `Delete the customer “${c.name}” with its plans, follow-ups and visits? This cannot be undone.`, label: 'Delete',
            fn: async () => { if (await run(() => api.del(`/crm/customers/${c.id}`), 'Customer deleted')) { setConfirm(null); onChanged(); pop() } } })}>Delete</Btn>
        </ActionMenu>
      </div>
      <div className="sp-tabs"><Tabs value={tab} onChange={setTab} tabs={[
        { value: 'customer', label: 'Customer' }, { value: 'items', label: 'Items', count: c.plans.length },
        { value: 'support', label: 'Support', count: c.interactions.length }, { value: 'followups', label: 'Follow-ups', count: c.follow_ups.length },
        { value: 'visits', label: 'Visits', count: c.visits.length }, { value: 'quotations', label: 'Quotations', count: c.quotations.length }]} /></div>

      {tab === 'customer' && (
        <>
          <Section title="Customer">
            <KV label="Customer name" value={c.name} /><KV label="Company name" value={c.company} /><KV label="Customer ID" value={c.code} />
            <KV label="Customer type" value={c.customer_type} /><KV label="Status" value={label(c.status)} />
            <KV label="Customer since" value={fmtDate(c.created_at)} /><KV label="Added by" value={c.created_by_name} />
          </Section>
          <Section title="Contact">
            <KV label="Mobile number" value={c.mobile} href={`tel:${c.mobile}`} />
            <KV label="WhatsApp number" value={c.whatsapp ?? c.mobile} href={wa} />
            <KV label="Email" value={c.email} href={c.email ? `mailto:${c.email}` : undefined} />
          </Section>
          <Section title="Business">
            <KV label="Industry" value={c.industry_name} /><KV label="Lead source" value={c.source_name} />
            <KV label="Account manager" value={c.manager_name} /><KV label="GSTIN" value={c.gstin} />
          </Section>
          <Section title="Location">
            <KV label="State" value={c.state_name} /><KV label="City" value={c.city_name} /><KV label="Pincode" value={c.pincode} /><KV label="Address" value={c.address} />
          </Section>
          <Section title="Notes"><KV label="Notes" value={c.notes} /></Section>
        </>
      )}

      {tab === 'items' && (c.plans.length === 0 ? <Empty text="Nothing assigned yet. Add an item to start the renewal clock." /> : c.plans.map((p) => (
        <RecordCard key={p.id} title={p.product_name} badge={<Badge tone={toneOf(p.payment_status)}>{p.payment_status}</Badge>}
          lines={[`${fmtDate(p.start_on)} → ${p.end_on ? fmtDate(p.end_on) : 'Perpetual'}`,
            p.renewal_on ? `Renewal ${fmtDate(p.renewal_on)} (${inDays(p.days_to_renewal)})` : null, `Amount ${rupees(p.amount)} · ${label(p.status)}`, p.plan_name, p.notes]}
          foot={<div className="actions"><Btn onClick={() => push(<PlanForm customerId={c.id} plan={p} onDone={refresh} />)}>Edit</Btn><Btn kind="danger" onClick={() => askPlanDelete(p)}>Remove</Btn></div>} />
      )))}

      {tab === 'support' && (c.interactions.length === 0 ? <Empty text="No calls logged yet." /> : c.interactions.map((i) => (
        <RecordCard key={i.id} title={i.ticket_no} badge={<Badge tone={toneOf(i.status)}>{i.status}</Badge>}
          lines={[fmtDateTime(i.created_at), `${i.direction === 'inbound' ? 'Inbound' : 'Outbound'}${i.disposition_name ? ` · ${i.disposition_name}` : ''}`, i.remarks,
            i.staff_name ? `Handled by ${i.staff_name}` : null, i.follow_up_due_at ? `Follow-up ${fmtDateTime(i.follow_up_due_at)}` : null]} />
      )))}

      {tab === 'followups' && (c.follow_ups.length === 0 ? <Empty text="No follow-ups yet." /> : (
        <>
          {openFu.length > 0 && <small className="muted cu-pad">{openFu.length} open</small>}
          {c.follow_ups.map((f) => (
            <RecordCard key={f.id} title={`${f.is_overdue && f.status === 'pending' ? 'Overdue · ' : ''}${fmtDateTime(f.due_at)}`}
              badge={<Badge tone={f.status === 'pending' ? (f.is_overdue ? 'bad' : 'warn') : toneOf(f.status)}>{f.status}</Badge>}
              lines={[f.purpose, f.outcome ?? f.notes, `${f.owner_name ?? 'Unassigned'}${f.completed_at ? ` · done ${fmtDateTime(f.completed_at)}` : ''}`]}
              foot={<div className="actions">
                {f.status === 'pending' && <Btn kind="primary" onClick={() => void run(() => api.post(`/crm/follow-ups/${f.id}/complete`, {}), 'Follow-up done').then((ok) => ok && refresh())}>Mark done</Btn>}
                <Btn kind="danger" onClick={() => setConfirm({ title: 'Delete follow-up', message: 'Delete this follow-up?', label: 'Delete',
                  fn: async () => { if (await run(() => api.del(`/crm/follow-ups/${f.id}?permanent=true`), 'Deleted')) { setConfirm(null); refresh() } } })}>Delete</Btn>
              </div>} />
          ))}
        </>
      ))}

      {tab === 'visits' && (c.visits.length === 0 ? <Empty text="No visits recorded yet." /> : c.visits.map((v) => (
        <RecordCard key={v.id} title={v.visit_no} badge={<Badge tone={toneOf(v.status)}>{label(v.status)}</Badge>}
          lines={[fmtDateTime(v.scheduled_at), v.visit_type_name, v.purpose, v.employee_name ? `Assigned to ${v.employee_name}` : null, v.outcome ? `Outcome: ${v.outcome}` : null]} />
      )))}

      {tab === 'quotations' && (c.quotations.length === 0 ? <Empty text="No quotations yet." /> : c.quotations.map((q) => (
        <RecordCard key={q.id} title={q.number ?? 'Draft'} badge={<Badge tone={toneOf(q.status)}>{q.status}</Badge>}
          lines={[`${rupees(q.grand_total)} · ${fmtDate(q.quote_date)}`, q.valid_until ? `Valid until ${fmtDate(q.valid_until)}` : null, q.created_by_name ? `Prepared by ${q.created_by_name}` : null]} />
      )))}

      {confirm && <Confirm title={confirm.title} message={confirm.message} confirmLabel={confirm.label} danger onConfirm={confirm.fn} onClose={() => setConfirm(null)} />}
    </>
  )
}

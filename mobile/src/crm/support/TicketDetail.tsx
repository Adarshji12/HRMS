import { useState } from 'react'
import { api } from '../../api'
import { ActionBar, Badge, Bar, Btn, Confirm, IconBtn, KV, Section, useAsync } from '../../kit'
import { useNav } from '../../nav'
import { fmtDateTime } from '../../ui'
import { toneOf, type Interaction } from '../customers/shared'
import CustomerDesk from './CustomerDesk'

export default function TicketDetail({ ticket, onChanged }: { ticket: Interaction; onChanged: () => void }) {
  const { push } = useNav()
  const run = useAsync()
  const [t, setT] = useState(ticket)
  const [ask, setAsk] = useState(false)
  async function close() {
    const out = await api.post<Interaction>(`/crm/interactions/${t.id}/close`)
    setT(out); setAsk(false); onChanged()
  }
  return (
    <>
      <Bar title={t.ticket_no} sub={t.customer_name ?? undefined} right={<IconBtn icon="refresh" label="Reload" onClick={() => void run(async () => { const rows = await api.get<Interaction[]>(`/crm/interactions?customer_id=${t.customer_id}&limit=500`); const r = rows.find((x) => x.id === t.id); if (r) setT(r) })} />} />
      <div className="cu-head"><Badge tone={toneOf(t.status)}>{t.status === 'open' ? 'Open' : 'Closed'}</Badge><Badge tone="info">{t.direction === 'inbound' ? 'Inbound' : 'Outbound'}</Badge></div>
      <ActionBar>
        <Btn onClick={() => push(<CustomerDesk customerId={t.customer_id} />)}>Open customer</Btn>
        {t.status === 'open' && <Btn kind="primary" onClick={() => setAsk(true)}>Close ticket</Btn>}
      </ActionBar>
      <Section title="Ticket">
        <KV label="Ticket" value={t.ticket_no} /><KV label="Customer" value={t.customer_name} />
        <KV label="Type" value={t.direction === 'inbound' ? 'Inbound' : 'Outbound'} /><KV label="Disposition" value={t.disposition_name} />
        <KV label="Status" value={t.status === 'open' ? 'Open' : 'Closed'} /><KV label="Handled by" value={t.staff_name} />
        <KV label="Logged" value={fmtDateTime(t.created_at)} /><KV label="Closed" value={t.closed_at ? fmtDateTime(t.closed_at) : null} />
        <KV label="Follow-up" value={t.follow_up_due_at ? fmtDateTime(t.follow_up_due_at) : null} />
      </Section>
      <Section title="Remarks"><p className="cu-remarks">{t.remarks || '—'}</p></Section>
      {ask && <Confirm title="Close ticket" message={`Close ${t.ticket_no}?`} confirmLabel="Close ticket" onConfirm={async () => { await run(close, 'Ticket closed') }} onClose={() => setAsk(false)} />}
    </>
  )
}

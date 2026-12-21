/* Costsheet approvals: opportunities whose costsheet was sent for a decision. */
import { useState } from 'react'
import { Bar, Badge, Btn, IconBtn, RecordCard, useAsync, type Tone } from '../../kit'
import { Empty, ErrorBox, Spinner, fmtDateTime, useLoad } from '../../ui'
import { fetchBlobUrl } from '../../api'
import { crmq, rs, type Opportunity } from './model'
import { accessFor } from '../../approvals/model'
import { notifyApprovalsChanged } from '../../approvals/events'
import { useMe } from '../leads/pickers'
import { saveUrl } from '../../files'

const tone = (s: string): Tone => (s === 'approved' ? 'good' : s === 'rejected' ? 'bad' : s === 'pending' ? 'warn' : 'mute')

export default function CostsheetApprovals() {
  const q = useLoad(() => crmq.costsheets(), [])
  const run = useAsync()
  const [busy, setBusy] = useState<string | null>(null)
  const rows = q.data ?? []
  const me = useMe().data
  const canDecide = Boolean(me && accessFor(me).lanes.has('costsheet'))

  async function decide(r: Opportunity, d: 'approved' | 'rejected') {
    if (r.costsheet_status === d || busy) return
    setBusy(r.id)
    const ok = await run(() => crmq.decideCostsheet(r.id, d), d === 'approved' ? 'Costsheet approved' : 'Costsheet rejected')
    setBusy(null)
    if (ok) { notifyApprovalsChanged(); await q.reload() }
  }
  async function download(r: Opportunity) {
    await run(async () => {
      const url = await fetchBlobUrl(`/crm/opportunities/${r.id}/files/costsheet`)
      await saveUrl(url, r.costsheet?.name ?? 'costsheet')
    })
  }
  return (
    <>
      <Bar title="Costsheet approvals" right={<IconBtn icon="refresh" label="Refresh" onClick={() => void q.reload()} />} />
      <main className="list">
        {q.loading && !q.data ? <Spinner /> : q.error ? <ErrorBox text={q.error} retry={q.reload} /> : rows.length === 0 ? <Empty text="No costsheet sent for approval" /> :
          rows.map((r) => (
            <RecordCard key={r.id} title={r.title} badge={<Badge tone={tone(r.costsheet_status)}>{r.costsheet_status}</Badge>}
              lines={[
                `Lead: ${r.lead_name ?? '—'}${r.lead_code ? ` #${r.lead_code}` : ''}`,
                r.customer_name && `Customer: ${r.customer_name}`,
                `Salesperson: ${r.owner_name ?? 'Unassigned'}`,
                `Revenue ${rs(r.expected_revenue)} · Margin ${r.margin_percent === null ? '—' : `${r.margin_percent}%`}`,
                `Created ${fmtDateTime(r.created_at)}`,
              ]}
              foot={<div className="qt-foot">
                {r.costsheet ? <Btn kind="ghost" onClick={() => void download(r)}>{r.costsheet.name}</Btn> : <small className="muted">No file</small>}
                {canDecide && r.costsheet_status === 'pending' && <div className="two">
                  <Btn busy={busy === r.id} onClick={() => void decide(r, 'approved')}>Approve</Btn>
                  <Btn busy={busy === r.id} onClick={() => void decide(r, 'rejected')}>Reject</Btn>
                </div>}
              </div>} />
          ))}
      </main>
    </>
  )
}

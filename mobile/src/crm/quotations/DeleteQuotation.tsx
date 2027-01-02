/* Deleting a quotation: the warning names everything it is tied to, then asks why. */
import { useLoad } from '../../ui'
import DeleteWithReason from '../DeleteWithReason'
import { crmq, rs, statusLabel } from './model'

export default function DeleteQuotation({ q, onClose, onDone }: { q: { id: string; number: string; status: string; grand_total: string }; onClose: () => void; onDone: () => void }) {
  const links = useLoad(() => crmq.links(q.id), [q.id])
  const l = links.data
  const seen = ['sent', 'accepted', 'rejected', 'expired'].includes(q.status)
  const points: string[] = l ? [
    l.lead_name ? `It will be removed from the lead “${l.lead_name}” and its quotation history.` : '',
    l.customer_name ? `It will be removed from the customer “${l.customer_name}” and its quotation history.` : '',
    ...l.sales_orders.map((so) => `Sales order ${so} was made from this quotation. The order stays, but it will no longer show which quotation it came from.`),
    seen ? 'It has already been shared with the customer, so the copy they hold will no longer match any record here.' : '',
    'Its amount will no longer count in quotation reports and dashboard totals.',
  ].filter(Boolean) : []
  return (
    <DeleteWithReason title="Delete quotation" placeholder="Why is this quotation being deleted?"
      warning={<>
        Quotation <b>{q.number}</b> ({statusLabel(q.status)} · {rs(q.grand_total)}{l ? ` · ${l.line_count} item${l.line_count === 1 ? '' : 's'}` : ''}) will be deleted with all its item lines.
        {l ? <ul>{points.map((p) => <li key={p}>{p}</li>)}</ul> : <div>{links.error ? 'Could not check what this quotation is linked to.' : 'Checking what this quotation is linked to…'}</div>}
      </>}
      onDelete={(reason) => crmq.remove(q.id, reason)} onClose={onClose} onDone={onDone} />
  )
}

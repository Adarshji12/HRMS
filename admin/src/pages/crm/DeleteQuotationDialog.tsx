/* Deleting a quotation: the warning names everything it is tied to (the lead
 * or customer, sales orders made from it, a copy the customer already has),
 * then asks why. */

import { useQuery } from '../../lib/useQuery'
import { crm, rupees, type QuotationRow } from './api'
import DeleteWithReason from './DeleteWithReason'

const STATUS: Record<string, string> = { draft: 'Draft', sent: 'Sent', failed: 'Failed to send', accepted: 'Accepted', rejected: 'Rejected', expired: 'Expired' }

export default function DeleteQuotationDialog({ quotation, onClose, onDone }: { quotation: QuotationRow; onClose: () => void; onDone: () => void }) {
  const links = useQuery(`crm-quotation-links-${quotation.id}`, () => crm.quotationLinks(quotation.id))
  const l = links.data
  const seen = ['sent', 'accepted', 'rejected', 'expired'].includes(quotation.status)
  const points: string[] = l ? [
    l.lead_name ? `It will be removed from the lead “${l.lead_name}” and its quotation history.` : '',
    l.customer_name ? `It will be removed from the customer “${l.customer_name}” and its quotation history.` : '',
    ...l.sales_orders.map((so) => `Sales order ${so} was made from this quotation. The order stays, but it will no longer show which quotation it came from.`),
    seen ? 'It has already been shared with the customer, so the copy they hold will no longer match any record here.' : '',
    'Its amount will no longer count in quotation reports and dashboard totals.',
  ].filter(Boolean) : []

  return (
    <DeleteWithReason
      title="Delete Quotation"
      subtitle={[quotation.number, quotation.customer_name].filter(Boolean).join(' · ')}
      warning={
        <>
          Quotation <b>{quotation.number}</b> ({STATUS[quotation.status] ?? quotation.status} · {rupees(quotation.grand_total)}
          {l ? ` · ${l.line_count} item${l.line_count === 1 ? '' : 's'}` : ''}) will be deleted with all its item lines.
          {l ? <ul>{points.map((p) => <li key={p}>{p}</li>)}</ul> : <div className="vx-loading">{links.error ? 'Could not check what this quotation is linked to.' : 'Checking what this quotation is linked to…'}</div>}
        </>
      }
      placeholder="Why is this quotation being deleted?"
      onDelete={(reason) => crm.deleteQuotation(quotation.id, reason)}
      onClose={onClose}
      onDone={onDone}
    />
  )
}

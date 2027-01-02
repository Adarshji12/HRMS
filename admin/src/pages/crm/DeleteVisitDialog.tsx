/* Deleting a visit: warns what goes with it and asks why. */

import { crm, type Visit } from './api'
import DeleteWithReason from './DeleteWithReason'

export default function DeleteVisitDialog({ visit, onClose, onDone }: { visit: Visit; onClose: () => void; onDone: () => void }) {
  return (
    <DeleteWithReason
      title="Delete Visit"
      subtitle={`${visit.visit_no}${visit.customer_name ? ` · ${visit.customer_name}` : ''}`}
      warning={`Visit ${visit.visit_no}${visit.customer_name ? ` for ${visit.customer_name}` : ''}, along with its check-in details, activity and notes, will be removed from all lists and reports.`}
      placeholder="Why is this visit being deleted?"
      onDelete={(reason) => crm.deleteVisit(visit.id, reason)}
      onClose={onClose}
      onDone={onDone}
    />
  )
}

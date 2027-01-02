/* Cancelling a visit asks why first. The reason is kept in the visit's notes. */

import { useState } from 'react'
import { ErrorNote } from '../../components/ui'
import { crm, crmError, type Visit } from './api'
import { Dialog, Field } from './parts'

export default function CancelVisitDialog({ visit, onClose, onDone }: { visit: Visit; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit() {
    setBusy(true); setError(null)
    try { await crm.cancelVisit(visit.id, reason.trim()); onDone() } catch (e) { setError(crmError(e, 'The visit could not be cancelled')); setBusy(false) }
  }

  return (
    <Dialog title="Cancel Visit" subtitle={`${visit.visit_no}${visit.customer_name ? ` · ${visit.customer_name}` : ''}`} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Keep visit</button>
        <button className="btn btn-danger" disabled={busy || !reason.trim()} onClick={() => void submit()}>{busy ? 'Cancelling…' : 'Cancel visit'}</button></>}>
      <div className="crm-form" style={{ padding: '4px 26px 8px' }}>
        {error && <div className="crm-form-wide"><ErrorNote>{error}</ErrorNote></div>}
        <Field label="Why are you cancelling this visit?" required wide>
          <textarea rows={4} autoFocus maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason for cancelling" />
        </Field>
      </div>
    </Dialog>
  )
}

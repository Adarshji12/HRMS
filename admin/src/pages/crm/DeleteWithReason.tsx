/* A delete that warns what goes with the record and asks why. The reason is
 * kept in the audit log, since the record itself is gone. */

import { useState, type ReactNode } from 'react'
import '../../styles/delete-dialog.css'
import { ErrorNote } from '../../components/ui'
import { IconAlert, IconTrash } from '../../components/Icons'
import { crmError } from './api'
import { Dialog, Field } from './parts'

export default function DeleteWithReason({ title, subtitle, warning, placeholder, onDelete, onClose, onDone }: {
  title: string
  subtitle?: string
  /** What goes with it, in a sentence. */
  warning: ReactNode
  placeholder: string
  onDelete: (reason: string) => Promise<unknown>
  onClose: () => void
  onDone: () => void
}) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit() {
    setBusy(true); setError(null)
    try { await onDelete(reason.trim()); onDone() } catch (e) { setError(crmError(e, 'That could not be deleted')); setBusy(false) }
  }

  return (
    <Dialog title={title} subtitle={subtitle} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Keep it</button>
        <button className="btn btn-danger" disabled={busy || !reason.trim()} onClick={() => void submit()}><IconTrash size={14} /> {busy ? 'Deleting…' : 'Delete permanently'}</button></>}>
      <div className="crm-form" style={{ padding: '4px 26px 8px' }}>
        <div className="crm-form-wide vx-danger" role="alert">
          <IconAlert size={18} />
          <div>
            <b>This will be permanently deleted.</b>
            <div className="vx-text">{warning} <em>This action cannot be undone.</em></div>
          </div>
        </div>
        {error && <div className="crm-form-wide"><ErrorNote>{error}</ErrorNote></div>}
        <Field label="Reason for deleting" required wide>
          <textarea rows={3} autoFocus maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={placeholder} />
        </Field>
      </div>
    </Dialog>
  )
}

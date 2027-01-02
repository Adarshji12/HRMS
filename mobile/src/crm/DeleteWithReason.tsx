/* A delete that warns what goes with the record and asks why. The server
 * keeps the reason in its audit log. */

import { useState, type ReactNode } from 'react'
import { Btn, TextArea } from '../kit'
import { Sheet } from '../ui'
import { crmError } from './leads/data'
import './delete-sheet.css'

export default function DeleteWithReason({ title, warning, placeholder, onDelete, onClose, onDone }: {
  title: string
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
    try { await onDelete(reason.trim()); onDone() } catch (e) { setError(crmError(e)); setBusy(false) }
  }
  return (
    <Sheet title={title} onClose={onClose}>
      <div className="vx-danger" role="alert">
        <b>This will be permanently deleted.</b>
        <div className="vx-text">{warning} <em>This cannot be undone.</em></div>
      </div>
      {error && <div className="err">{error}</div>}
      <TextArea label="Reason for deleting" required rows={3} value={reason} onChange={setReason} placeholder={placeholder} />
      <div className="two"><Btn onClick={onClose}>Keep it</Btn>
        <Btn kind="danger" busy={busy} disabled={!reason.trim()} onClick={() => void submit()}>Delete permanently</Btn></div>
    </Sheet>
  )
}

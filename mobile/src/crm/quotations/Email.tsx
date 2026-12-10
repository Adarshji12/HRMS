/* "Send by email": from the company's own mail connector, via the server. */
import { useState } from 'react'
import { Btn, TextArea, TextField } from '../../kit'
import { Sheet } from '../../ui'
import { errText } from '../../api'
import { crmq, looksLikeEmail, type Quotation } from './model'

export default function QuotationEmail({ quotation: q, onClose, onSent }: { quotation: Quotation; onClose: () => void; onSent?: () => void }) {
  const who = q.customer_name || q.company || 'there'
  const [to, setTo] = useState(q.email ?? '')
  const [cc, setCc] = useState('')
  const [subject, setSubject] = useState(`Quotation ${q.number}`)
  const [message, setMessage] = useState(`Hello ${who},\n\nPlease find our quotation ${q.number} below. Let us know if you have any questions. Thank you.`)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  const ready = looksLikeEmail(to) && (!cc.trim() || looksLikeEmail(cc)) && subject.trim() !== '' && message.trim() !== ''

  async function send() {
    setBusy(true); setErr(null)
    try {
      await crmq.email(q.id, { to: to.trim(), cc: cc.trim() || null, subject: subject.trim(), message })
      setDone(true); onSent?.()
    } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  return (
    <Sheet title="Send by email" onClose={onClose}>
      <small className="muted">{q.number}{q.customer_name || q.company ? ` · ${q.customer_name || q.company}` : ''}</small>
      {err && <div className="err">{err}</div>}
      {done && <div className="qt-ok">Sent to {to.trim()}.</div>}
      <TextField label="To" type="email" inputMode="email" value={to} onChange={setTo} placeholder="customer@company.com"
        error={to.trim() !== '' && !looksLikeEmail(to) ? 'That is not an email address yet.' : null} />
      <TextField label="Copy to (optional)" type="email" inputMode="email" value={cc} onChange={setCc} placeholder="you@company.com"
        error={cc.trim() !== '' && !looksLikeEmail(cc) ? 'That is not an email address yet.' : null} />
      <TextField label="Subject" value={subject} onChange={setSubject} maxLength={200} />
      <TextArea label="Message" value={message} onChange={setMessage} rows={7} />
      <small className="muted">The email shows the full quotation, as in the preview, under this message.</small>
      <div className="two">
        <Btn onClick={onClose}>{done ? 'Close' : 'Cancel'}</Btn>
        {!done && <Btn kind="primary" busy={busy} disabled={!ready} onClick={() => void send()}>Send email</Btn>}
      </div>
    </Sheet>
  )
}

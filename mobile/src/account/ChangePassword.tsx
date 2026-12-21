/* Change password for a signed-in person.
 * The server has no "current + new password" endpoint for company accounts, so this uses the same
 * reset flow as "Forgot password": a link is mailed to the account's own address, scoped to this
 * company (the request carries the company of the current session). */
import { useState } from 'react'
import { api, errText, type User } from '../api'
import { Bar, Btn } from '../kit'

export default function ChangePassword({ user }: { user: User }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sent, setSent] = useState<{ devUrl: string | null } | null>(null)

  async function send() {
    setBusy(true); setError(null)
    try {
      const out = await api.post<{ ok: boolean; dev_reset_url: string | null }>('/auth/forgot-password', { email: user.email })
      setSent({ devUrl: out.dev_reset_url })
    } catch (e) { setError(errText(e)) } finally { setBusy(false) }
  }

  return (
    <>
      <Bar title="Change password" />
      <main className="list">
        <div className="card">
          {error && <div className="err">{error}</div>}
          {sent ? (
            <>
              <b>Link sent</b>
              <p className="muted">Open the link sent to {user.email} to set a new password.</p>
              {sent.devUrl && <a className="link" href={sent.devUrl} target="_blank" rel="noreferrer">Open reset link (test server)</a>}
              <div className="two" style={{ gridTemplateColumns: '1fr' }}><Btn busy={busy} onClick={() => void send()}>Send again</Btn></div>
            </>
          ) : (
            <>
              <p className="muted">A link to set a new password will be sent to {user.email}.</p>
              <div className="two" style={{ gridTemplateColumns: '1fr' }}><Btn kind="primary" busy={busy} onClick={() => void send()}>Send link</Btn></div>
            </>
          )}
        </div>
      </main>
    </>
  )
}

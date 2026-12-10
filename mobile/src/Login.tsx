import { useState, type FormEvent } from 'react'
import { Capacitor } from '@capacitor/core'
import { api, ApiError, BUILT_IN_SERVER, errText, getServer, setServer, setSlug, setToken, type User } from './api'

type Workspace = { slug: string; name: string }

// Only the installed app on a phone needs to be told where the API is, and only when none was built in.
const ASK_SERVER = Capacitor.isNativePlatform() && !BUILT_IN_SERVER

export default function Login({ onDone }: { onDone: (u: User) => void }) {
  const [server, setSrv] = useState(getServer())
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [company, setCompany] = useState('')
  const [askCompany, setAskCompany] = useState(false)
  const [choices, setChoices] = useState<Workspace[] | null>(null)

  async function signIn(slug?: string) {
    setBusy(true); setError(null)
    try {
      if (ASK_SERVER) setServer(server)
      setSlug(slug ?? (company.trim().toLowerCase() || null))
      const r = await api.post<{ access_token: string; organization: { slug: string } }>('/auth/login', { email: email.trim(), password })
      setSlug(r.organization.slug)
      setToken(r.access_token)
      onDone(await api.get<User>('/auth/me'))
    } catch (e) {
      setSlug(null)
      if (e instanceof ApiError && (e.reason === 'no_tenant' || e.reason === 'unknown_tenant')) {
        // The server wants to know which company this is (it is not on a company address).
        setChoices(null); setAskCompany(true)
        setError(company.trim() ? 'We could not find that company code. Check it with your administrator.' : 'Enter your company code to continue.')
      } else if (e instanceof ApiError && e.reason === 'choose_workspace') setChoices((e.detail?.workspaces as Workspace[]) ?? [])
      else { setChoices(null); setError(errText(e)) }
    } finally { setBusy(false) }
  }
  const submit = (ev: FormEvent) => { ev.preventDefault(); void signIn() }

  return (
    <div className="login">
      <div className="login-brand"><img className="logo" src="./lrs-logo.png" alt="LRS Services" /><h1>LRS Workforce</h1><p>One platform for approvals, CRM and HR</p></div>
      <form className="card" onSubmit={submit}>
        <h2>Sign in</h2><p className="sub">Welcome back. Sign in to pick up where you left off.</p>
        {error && <div className="err">{error}</div>}
        {choices && (
          <div className="field">
            <span>Your account is in more than one company</span>
            {choices.map((w) => <button type="button" key={w.slug} className="choice" disabled={busy} onClick={() => void signIn(w.slug)}>{w.name}</button>)}
          </div>
        )}
        {ASK_SERVER && (
        <label className="field"><span>Server address</span>
          <input value={server} onChange={(e) => setSrv(e.target.value)} placeholder="https://your-company-server.com" autoCapitalize="none" autoCorrect="off" inputMode="url" required={ASK_SERVER} />
        </label>
        )}
        {askCompany && (
          <label className="field"><span>Company code</span>
            <span className="inp"><svg className="lead" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 21V5a1 1 0 011-1h8a1 1 0 011 1v16M14 9h5a1 1 0 011 1v11M3 21h18M8 8h2M8 12h2M8 16h2" /></svg>
              <input value={company} onChange={(e) => setCompany(e.target.value)} placeholder="e.g. acme" autoCapitalize="none" autoCorrect="off" required />
            </span>
          </label>
        )}
        <label className="field"><span>Work email</span>
          <span className="inp"><svg className="lead" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 7l9 6 9-6" /></svg><input type="email" value={email} onChange={(e) => { setEmail(e.target.value); setChoices(null) }} placeholder="you@company.com" autoCapitalize="none" required /></span>
        </label>
        <label className="field"><span>Password</span>
          <span className="pw inp"><svg className="lead" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="4" y="11" width="16" height="9" rx="2" /><path d="M8 11V8a4 4 0 018 0v3" /></svg>
            <input type={show ? 'text' : 'password'} value={password} onChange={(e) => { setPassword(e.target.value); setChoices(null) }} autoComplete="current-password" required />
            <button type="button" className="eye" onClick={() => setShow(!show)} aria-label={show ? 'Hide password' : 'Show password'}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" />
                <circle cx="12" cy="12" r="3" />
                {!show && <path d="M3 3l18 18" />}
              </svg>
            </button>
          </span>
        </label>
        <button className="btn primary" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
      <div className="login-foot">Your session stays signed in on this device.</div>
    </div>
  )
}

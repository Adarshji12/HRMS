import { useEffect, useState } from 'react'
import { api, getServer, getToken, setExpiredHandler, setToken, type User } from './api'
import Login from './Login'
import Approvals from './approvals'
import Crm from './crm'
import Hrms, { isTeam } from './hrms'
import CompanyOverview from './dashboard'
import { NavHost } from './nav'
import { accessFor, loadPending } from './approvals/model'
import { Bar, ToastHost } from './kit'
import { Icon } from './Icons'
import { Spinner, useLoad } from './ui'

type Tab = 'dashboard' | 'approvals' | 'crm' | 'hrms' | 'me'

function More({ user, onLogout }: { user: User; onLogout: () => void }) {
  return (
    <>
      <Bar title="Account" sub={user.email} />
      <main className="list">
        <div className="card"><b>{user.full_name}</b><p className="muted">{user.email}</p><p className="muted">Role: {user.role}</p><p className="muted">Server: {getServer()}</p></div>
        <button className="btn danger" onClick={onLogout}><Icon name="logout" size={18} />&nbsp;Sign out</button>
      </main>
    </>
  )
}

function Shell({ user, onLogout }: { user: User; onLogout: () => void }) {
  const showDash = isTeam(user) || accessFor(user).lanes.size > 0 || user.role !== 'employee'
  const [view, setView] = useState<{ tab: Tab; n: number }>({ tab: showDash ? 'dashboard' : 'approvals', n: 0 })
  const count = useLoad(async () => { try { const acc = accessFor(user); if (!acc.lanes.size) return 0; return (await loadPending(user, acc)).items.length } catch { return 0 } }, [user.id])
  const go = (tab: Tab) => setView((v) => ({ tab, n: v.n + 1 }))
  const items: [Tab, string, string][] = [...(showDash ? [['dashboard', 'home', 'Dashboard'] as [Tab, string, string]] : []), ['approvals', 'approvals', 'Approvals'], ['crm', 'crm', 'CRM'], ['hrms', 'hrms', 'My HR'], ['me', 'user', 'Account']]
  const key = `${view.tab}:${view.n}`
  return (
    <div className="app">
      <div className="screen">
        {view.tab === 'dashboard' && <NavHost key={key} root={<CompanyOverview user={user} />} />}
        {view.tab === 'approvals' && <NavHost key={key} root={<Approvals user={user} />} />}
        {view.tab === 'crm' && <NavHost key={key} root={<Crm />} />}
        {view.tab === 'hrms' && <NavHost key={key} root={<Hrms user={user} />} />}
        {view.tab === 'me' && <More user={user} onLogout={onLogout} />}
      </div>
      <nav className="tabs">
        {items.map(([k, icon, label]) => (
          <button key={k} className={view.tab === k ? 'on' : ''} onClick={() => go(k)}>
            <span className="ti"><Icon name={icon} size={22} />{k === 'approvals' && count.data ? <i className="badge">{count.data}</i> : null}</span>
            {label}
          </button>
        ))}
      </nav>
    </div>
  )
}

export default function App() {
  const [user, setUser] = useState<User | null>(null)
  const [ready, setReady] = useState(false)
  const logout = () => { setToken(null); setUser(null) }

  useEffect(() => {
    setExpiredHandler(() => setUser(null))
    if (!getToken() || !getServer()) { setReady(true); return }
    api.get<User>('/auth/me').then(setUser).catch(() => setToken(null)).finally(() => setReady(true))
  }, [])

  if (!ready) return <Spinner />
  return <ToastHost>{user ? <Shell user={user} onLogout={logout} /> : <Login onDone={setUser} />}</ToastHost>
}

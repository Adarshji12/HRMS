import { Component, useEffect, useState, type ReactNode } from 'react'
import { ApiError, api, getServer, getToken, setExpiredHandler, setToken, type User } from './api'
import Login from './Login'
import Approvals from './approvals'
import Crm from './crm'
import Hrms, { isTeam } from './hrms'
import CompanyOverview from './dashboard'
import { NavHost, useNav } from './nav'
import { accessFor, loadPending } from './approvals/model'
import { Bar, ToastHost } from './kit'
import { Icon } from './Icons'
import { Spinner, useLoad } from './ui'
import { endDutyTrackingOnSignOut, suspendDutyTracking, syncDutyTracking } from './hrms/attendance/dutyTracking'
import Notifications from './notifications'
import { onNotificationTap, resetNotifications, startNotifications, syncNotificationsNow, useUnreadCount } from './notifications/service'
import { onApprovalsChanged } from './approvals/events'
import { resetCrmCaches } from './crm/reset'
import FollowUps from './crm/FollowUps'
import MyProfile from './hrms/profile'
import ChangePassword from './account/ChangePassword'

type Tab = 'dashboard' | 'approvals' | 'crm' | 'hrms' | 'me'

type Open = (target: 'approvals' | 'followups') => void

function Account({ user, onLogout, onOpen }: { user: User; onLogout: () => void; onOpen: Open }) {
  const { push } = useNav()
  const unread = useUnreadCount()
  const row = (label: string, icon: string, onClick: () => void, badge?: number) => (
    <button className="card acc-row" onClick={onClick}>
      <Icon name={icon} size={20} /><b className="grow">{label}</b>{badge ? <i className="badge acc-badge">{badge}</i> : null}<span className="muted">›</span>
    </button>
  )
  return (
    <>
      <Bar title="Account" />
      <main className="list">
        <div className="card"><b>{user.full_name}</b><p className="muted">{user.email}</p><p className="muted">Role: {user.role}</p><p className="muted">Server: {getServer()}</p></div>
        {row('My Profile', 'user', () => push(<MyProfile user={user} />))}
        {row('Notifications', 'bell', () => push(<Notifications user={user} onOpen={onOpen} />), unread)}
        {row('Change password', 'lock', () => push(<ChangePassword user={user} />))}
        <button className="btn danger" onClick={onLogout}><Icon name="logout" size={18} />&nbsp;Sign out</button>
      </main>
    </>
  )
}

function Shell({ user, onLogout }: { user: User; onLogout: () => void }) {
  // Company overview is for people who manage others; an approval right alone does not open it.
  const showDash = isTeam(user) || user.role !== 'employee'
  const [view, setView] = useState<{ tab: Tab; n: number; start?: 'followups' | 'notifications' }>({ tab: showDash ? 'dashboard' : 'approvals', n: 0 })
  const unread = useUnreadCount()
  const count = useLoad(async () => { try { const acc = accessFor(user); if (!acc.lanes.size) return 0; return (await loadPending(user, acc)).items.filter((i) => i.canDecide).length } catch { return 0 } }, [user.id])
  // Badge follows every decision (Approvals, Leave, Expense, Costsheets…), app resume, and a slow poll.
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined
    const refresh = () => { clearTimeout(t); t = setTimeout(() => { void count.reload(); void syncNotificationsNow() }, 600) }
    const off = onApprovalsChanged(refresh)
    const poll = setInterval(() => void count.reload(), 5 * 60_000)
    let offResume: (() => void) | undefined
    import('@capacitor/app').then(({ App: CapApp }) => CapApp.addListener('resume', refresh).then((h) => { offResume = () => void h.remove() })).catch(() => undefined)
    return () => { off(); clearInterval(poll); clearTimeout(t); offResume?.() }
  }, [user.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const go = (tab: Tab, start?: 'followups' | 'notifications') => setView((v) => ({ tab, n: v.n + 1, start }))
  const open: Open = (target) => (target === 'approvals' ? go('approvals') : go('crm', 'followups'))
  // Phone notifications (leave decided, new approvals, follow-ups due): start polling, and route a tap.
  useEffect(() => {
    startNotifications(user)
    return onNotificationTap((t) => (t === 'approvals' ? go('approvals') : t === 'followups' ? go('crm', 'followups') : go('me', 'notifications')))
  }, [user.id])
  const items: [Tab, string, string][] = [...(showDash ? [['dashboard', 'home', 'Dashboard'] as [Tab, string, string]] : []), ['approvals', 'approvals', 'Approvals'], ['crm', 'crm', 'CRM'], ['hrms', 'hrms', 'My HR'], ['me', 'user', 'Account']]
  const key = `${view.tab}:${view.n}`
  // Duty-time location tracking (Android app): resume it if this person is still punched in,
  // and check again whenever the app comes back to the foreground.
  useEffect(() => {
    void syncDutyTracking(user.id)
    let off: (() => void) | undefined
    import('@capacitor/app').then(({ App: CapApp }) =>
      CapApp.addListener('resume', () => void syncDutyTracking(user.id)).then((h) => { off = () => void h.remove() }),
    ).catch(() => undefined)
    return () => off?.()
  }, [user.id])
  return (
    <div className="app">
      <div className="screen">
        {view.tab === 'dashboard' && <NavHost key={key} root={<CompanyOverview user={user} />} />}
        {view.tab === 'approvals' && <NavHost key={key} root={<Approvals user={user} />} />}
        {view.tab === 'crm' && <NavHost key={key} root={view.start === 'followups' ? <FollowUps /> : <Crm />} />}
        {view.tab === 'hrms' && <NavHost key={key} root={<Hrms user={user} />} />}
        {view.tab === 'me' && <NavHost key={key} root={view.start === 'notifications' ? <Notifications user={user} onOpen={open} /> : <Account user={user} onLogout={onLogout} onOpen={open} />} />}
      </div>
      <nav className="tabs">
        {items.map(([k, icon, label]) => (
          <button key={k} className={view.tab === k ? 'on' : ''} onClick={() => go(k)}>
            <span className="ti"><Icon name={icon} size={22} />{k === 'approvals' && count.data ? <i className="badge">{count.data}</i> : k === 'me' && unread ? <i className="badge">{unread}</i> : null}</span>
            {label}
          </button>
        ))}
      </nav>
    </div>
  )
}

/* Last signed-in profile, so the app still opens with no signal (screens then show their own retry). */
const USER_KEY = 'lrs.user'
const rememberUser = (u: User | null) => { try { if (u) localStorage.setItem(USER_KEY, JSON.stringify(u)); else localStorage.removeItem(USER_KEY) } catch { /* storage blocked */ } }
const rememberedUser = (): User | null => { try { return JSON.parse(localStorage.getItem(USER_KEY) ?? 'null') as User | null } catch { return null } }

/** A screen that throws shows this instead of a blank app. */
class CrashGuard extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div className="app"><main className="list" style={{ paddingTop: 48 }}>
        <div className="card"><b>Something went wrong</b>
          <button className="btn primary" style={{ marginTop: 12 }} onClick={() => this.setState({ failed: false })}>Try again</button>
        </div>
      </main></div>
    )
  }
}

export default function App() {
  const [user, setUserState] = useState<User | null>(null)
  const [ready, setReady] = useState(false)
  const [offline, setOffline] = useState(false)
  const setUser = (u: User | null) => { rememberUser(u); setUserState(u) }
  const signedOut = () => { resetCrmCaches(); void resetNotifications() }
  const logout = () => { void endDutyTrackingOnSignOut(); signedOut(); setToken(null); setUser(null) }

  const loadMe = () => {
    setOffline(false); setReady(false)
    api.get<User>('/auth/me').then(setUser).catch((e) => {
      // Only a refused session signs out. No signal or a server hiccup keeps the person signed in.
      if (e instanceof ApiError && (e.status === 401 || e.status === 403)) { setToken(null); setUser(null); return }
      const last = rememberedUser()
      if (last) setUserState(last); else setOffline(true)
    }).finally(() => setReady(true))
  }
  useEffect(() => {
    setExpiredHandler(() => { void suspendDutyTracking(); signedOut(); setUser(null) })
    if (!getToken() || !getServer()) { setReady(true); return }
    loadMe()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  if (!ready) return <Spinner />
  if (offline && !user) return (
    <div className="app"><main className="list" style={{ paddingTop: 48 }}>
      <div className="card"><b>No internet connection</b>
        <button className="btn primary" style={{ marginTop: 12 }} onClick={loadMe}>Retry</button>
      </div>
    </main></div>
  )
  return <ToastHost><CrashGuard>{user ? <Shell key={user.id} user={user} onLogout={logout} /> : <Login onDone={setUser} />}</CrashGuard></ToastHost>
}

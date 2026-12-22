import { api, type User } from '../api'
import { Bar } from '../kit'
import { useNav } from '../nav'
import { Icon } from '../Icons'
import { Tiles, fmtTime, useLoad } from '../ui'
import Overview from './Overview'
import HrDashboard from './HrDashboard'
import Attendance from './Attendance'
import Tracking from './Tracking'
import Leave from './Leave'
import WorkingHours from './WorkingHours'
import Payroll from './Payroll'
import Expense from './Expense'
import MyProfile from './profile'
import MyLetters from './letters'
import MyReview from './review'
import HelpDesk from './helpdesk'

interface Day { check_in_at: string | null; check_out_at: string | null; worked_minutes: number }
const hm = (m: number) => `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`
export const isTeam = (u: User) => (u.data_scope ? u.data_scope !== 'self' : ['owner', 'admin', 'manager'].includes(u.role))
export const isAdmin = (u: User) => u.role === 'owner' || u.role === 'admin'

export default function Hrms({ user }: { user: User }) {
  const { push } = useNav()
  const t = useLoad(() => api.get<Day | null>('/attendance/me/today'), [])
  const d = t.data
  const status = !d?.check_in_at ? 'Not checked in' : d.check_out_at ? 'Day complete' : 'You are checked in'
  const team = isTeam(user)
  // Help Desk only when the company runs it and the role's menu rights do not hide it.
  const helpdesk = useLoad(async () => {
    const rights = (user as unknown as { menu_rights?: Record<string, { access?: boolean }> | null }).menu_rights
    if (rights?.['/helpdesk'] && rights['/helpdesk'].access === false) return false
    try { const m = await api.get<{ modules: Record<string, { enabled: boolean }> }>('/org/modules'); return m.modules?.helpdesk ? m.modules.helpdesk.enabled : true }
    catch { return true }
  }, [user.id])
  return (
    <>
      <Bar title="My HR" />
      <main className="list">
        <div className="card status">
          <div className="status-top">
            <span className="status-ic"><Icon name="clock" size={26} /></span>
            <div className="grow"><b>{status}</b>{d?.check_in_at && <small className="block">{`Since ${fmtTime(d.check_in_at)}`}</small>}</div>
            {d?.check_in_at && !d.check_out_at && <span className="pill pending">No check-out</span>}
          </div>
          <div className="status-grid">
            <div><b className="g">{d?.check_in_at ? fmtTime(d.check_in_at) : '—'}</b><small>Check in</small></div>
            <div><b>{d?.check_out_at ? fmtTime(d.check_out_at) : '—'}</b><small>Check out</small></div>
            <div><b>{d?.check_in_at ? hm(d.worked_minutes) : '—'}</b><small>Working hours</small></div>
          </div>
        </div>
        <Tiles items={[
          { label: 'Overview', icon: 'target', tone: 'cyan', onClick: () => push(<Overview user={user} />) },
          ...(team ? [{ label: 'HR Dashboard', icon: 'hrms', tone: 'navy', onClick: () => push(<HrDashboard user={user} />) }] : []),
          { label: 'Attendance', icon: 'clock', tone: 'cyan', onClick: () => push(<Attendance user={user} />) },
          ...(team ? [{ label: 'Employee Tracking', icon: 'pin', tone: 'teal', onClick: () => push(<Tracking user={user} />) }] : []),
          { label: 'Leave', icon: 'leave', tone: 'navy', onClick: () => push(<Leave user={user} />) },
          ...(team ? [{ label: 'Working Hours', icon: 'clock', tone: 'teal', onClick: () => push(<WorkingHours user={user} />) }] : []),
          { label: 'Payroll', icon: 'wallet', tone: 'cyan', onClick: () => push(<Payroll user={user} />) },
          { label: 'Expense', icon: 'card', tone: 'navy', onClick: () => push(<Expense user={user} />) },
          { label: 'My Profile', icon: 'user', tone: 'teal', onClick: () => push(<MyProfile user={user} />) },
          { label: 'My Letters', icon: 'doc', tone: 'cyan', onClick: () => push(<MyLetters user={user} />) },
          { label: 'My Review', icon: 'star', tone: 'navy', onClick: () => push(<MyReview user={user} />) },
          ...(helpdesk.data ? [{ label: 'Help Desk', icon: 'support', tone: 'teal', onClick: () => push(<HelpDesk user={user} />) }] : []),
        ]} />
      </main>
    </>
  )
}

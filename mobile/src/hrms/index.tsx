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
  return (
    <>
      <Bar title="My HR" sub="Attendance, leave, payroll & expenses" />
      <main className="list">
        <div className="card status">
          <div className="status-top">
            <span className="status-ic"><Icon name="clock" size={26} /></span>
            <div className="grow"><b>{status}</b><small className="block">{d?.check_in_at ? `Since ${fmtTime(d.check_in_at)}` : 'Punch in from Attendance'}</small></div>
            {d?.check_in_at && !d.check_out_at && <span className="pill pending">No check-out</span>}
          </div>
          <div className="status-grid">
            <div><b className="g">{d?.check_in_at ? fmtTime(d.check_in_at) : '—'}</b><small>Check in</small></div>
            <div><b>{d?.check_out_at ? fmtTime(d.check_out_at) : '—'}</b><small>Check out</small></div>
            <div><b>{d?.check_in_at ? hm(d.worked_minutes) : '—'}</b><small>Working hours</small></div>
          </div>
        </div>
        <Tiles items={[
          { label: 'Overview', sub: 'Your day at a glance', icon: 'target', tone: 'cyan', onClick: () => push(<Overview user={user} />) },
          ...(team ? [{ label: 'HR Dashboard', sub: 'Team insights', icon: 'hrms', tone: 'navy', onClick: () => push(<HrDashboard user={user} />) }] : []),
          { label: 'Attendance', sub: 'Check-in & history', icon: 'clock', tone: 'cyan', onClick: () => push(<Attendance user={user} />) },
          ...(team ? [{ label: 'Employee Tracking', sub: 'Live team location', icon: 'pin', tone: 'teal', onClick: () => push(<Tracking user={user} />) }] : []),
          { label: 'Leave', sub: 'Balances & requests', icon: 'leave', tone: 'navy', onClick: () => push(<Leave user={user} />) },
          ...(team ? [{ label: 'Working Hours', sub: 'Timesheets', icon: 'clock', tone: 'teal', onClick: () => push(<WorkingHours user={user} />) }] : []),
          { label: 'Payroll', sub: 'Payslips & loans', icon: 'wallet', tone: 'cyan', onClick: () => push(<Payroll user={user} />) },
          { label: 'Expense', sub: 'Claims & receipts', icon: 'card', tone: 'navy', onClick: () => push(<Expense user={user} />) },
        ]} />
        <p className="foot">HR settings are managed on the web.</p>
      </main>
    </>
  )
}

import { useState } from 'react'
import { type User } from '../api'
import { Bar, Tabs } from '../kit'
import HolidaysTab from './leave/HolidaysTab'
import MyLeaveTab from './leave/MyLeaveTab'
import { ApprovalsTab, BalancesTab, CalendarTab, RequestsTab } from './leave/TeamTabs'
import { canApproveLeave, isTeam } from './leave/shared'
import './leave/leave.css'

type Tab = 'mine' | 'approvals' | 'requests' | 'balances' | 'calendar' | 'holidays'

/**
 * HRMS → Leave. Mirrors desktop: My leave (MyLeave / LeaveDesk mine), Approvals (TeamLeave, needs
 * can_approve_leave), Requests / Balances / Calendar (LeaveDesk for people in scope), Holidays.
 * Leave settings and leave-type master are admin configuration and stay on the web.
 */
export default function Leave({ user }: { user: User }) {
  const team = isTeam(user)
  const approver = team && canApproveLeave(user)
  const [tab, setTab] = useState<Tab>('mine')
  const [key, setKey] = useState(0)
  const bump = () => setKey((n) => n + 1)
  const tabs: { value: Tab; label: string }[] = [
    { value: 'mine', label: 'My leave' },
    ...(approver ? [{ value: 'approvals' as Tab, label: 'Approvals' }] : []),
    ...(team ? [{ value: 'requests' as Tab, label: 'Requests' }, { value: 'balances' as Tab, label: 'Balances' }] : []),
    { value: 'calendar', label: 'Calendar' },
    { value: 'holidays', label: 'Holidays' },
  ]
  return (
    <>
      <Bar title="Leave" sub="Balances, applications, approvals and holidays" />
      <Tabs tabs={tabs} value={tab} onChange={setTab} />
      <main className="list">
        {tab === 'mine' && <MyLeaveTab key={`m${key}`} user={user} onChanged={bump} />}
        {tab === 'approvals' && <ApprovalsTab key={`a${key}`} user={user} onChanged={bump} />}
        {tab === 'requests' && <RequestsTab user={user} refreshKey={key} onChanged={bump} />}
        {tab === 'balances' && <BalancesTab key={`b${key}`} user={user} />}
        {tab === 'calendar' && <CalendarTab key={`c${key}`} mine={!team} />}
        {tab === 'holidays' && <HolidaysTab />}
      </main>
    </>
  )
}

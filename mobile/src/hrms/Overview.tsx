import { useState } from 'react'
import type { User } from '../api'
import { Bar, Tabs } from '../kit'
import Home from './overview/Home'
import Workforce from './overview/Workforce'
import './overview/overview.css'

// Same predicates as hrms/index.tsx (copied locally to avoid an import cycle).
const isTeam = (u: User) => (u.data_scope ? u.data_scope !== 'self' : ['owner', 'admin', 'manager'].includes(u.role))
const isAdmin = (u: User) => u.role === 'owner' || u.role === 'admin'

/**
 * HRMS → Overview. Everyone gets the welcome/home panel (today, my month, balances, holidays,
 * announcements). Team viewers also get Workforce Management (leave across the people they see,
 * desktop WorkforceOverview) and the company figures of the HR hub; admins see headcount,
 * payroll run and birthdays, exactly as the desktop gates them.
 */
export default function Overview({ user }: { user: User }) {
  const team = isTeam(user)
  const [tab, setTab] = useState<'home' | 'workforce'>('home')
  return (
    <>
      <Bar title="Overview" sub="Your day, leave and the company at a glance" />
      {team && <Tabs tabs={[{ value: 'home', label: 'Home' }, { value: 'workforce', label: 'Workforce leave' }]} value={tab} onChange={setTab} />}
      <main className="list">
        {tab === 'home' || !team ? <Home user={user} team={team} admin={isAdmin(user)} /> : <Workforce selfId={user.id} />}
      </main>
    </>
  )
}

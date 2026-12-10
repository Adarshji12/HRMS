import { useState } from 'react'
import { api, type User } from '../api'
import { Bar, Tabs } from '../kit'
import { useLoad } from '../ui'
import MyTab from './attendance/My'
import RegsTab from './attendance/Regs'
import TeamTab from './attendance/Team'
import { canApproveReg, isTeam, useOrgTz, type RegRequest } from './attendance/common'

type Tab = 'my' | 'reg' | 'team' | 'queue'

export default function Attendance({ user }: { user: User }) {
  const tz = useOrgTz()
  const team = isTeam(user)
  const decide = team && canApproveReg(user)
  const [tab, setTab] = useState<Tab>('my')
  const [seen, setSeen] = useState<Set<Tab>>(new Set(['my']))
  const regs = useLoad(() => api.get<RegRequest[]>('/regularization'), [])
  const pend = (regs.data ?? []).filter((r) => r.status === 'pending').length
  const go = (t: Tab) => { setTab(t); setSeen((s) => new Set(s).add(t)) }
  const tabs = [
    { value: 'my' as Tab, label: 'My attendance' },
    { value: 'reg' as Tab, label: 'Regularization', count: pend || undefined },
    ...(team ? [{ value: 'team' as Tab, label: 'Team' }] : []),
    ...(decide ? [{ value: 'queue' as Tab, label: 'Review' }] : []),
  ]
  const show = (t: Tab) => ({ display: tab === t ? 'block' : 'none' })
  return (
    <>
      <Bar title="Attendance" sub={tz ? `Times in ${tz}` : undefined} />
      <Tabs tabs={tabs} value={tab} onChange={go} />
      <div style={show('my')}><MyTab tz={tz} requests={regs.data ?? undefined} reloadRegs={() => void regs.reload()} /></div>
      {seen.has('reg') && <div style={show('reg')}><RegsTab tz={tz} regs={regs} /></div>}
      {team && seen.has('team') && <div style={show('team')}><TeamTab user={user} tz={tz} panel="muster" /></div>}
      {decide && seen.has('queue') && <div style={show('queue')}><TeamTab user={user} tz={tz} panel="queue" /></div>}
    </>
  )
}

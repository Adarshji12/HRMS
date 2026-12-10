import { api, qs } from '../api'
import { Bar } from '../kit'
import { useNav } from '../nav'
import { Icon } from '../Icons'
import { Tiles, useLoad } from '../ui'
import Dashboard from './Dashboard'
import Leads from './Leads'
import FollowUps from './FollowUps'
import Visits from './Visits'
import Support from './Support'
import Customers from './Customers'
import Quotations from './Quotations'

export default function Crm() {
  const { push } = useNav()
  const leads = useLoad(() => api.get<{ total: number }>(`/crm/leads${qs({ page_size: 1 })}`), [])
  const fups = useLoad(() => api.get<{ is_overdue: boolean }[]>(`/crm/follow-ups${qs({ status: 'pending' })}`), [])
  const visits = useLoad(() => api.get<{ status: string }[]>(`/crm/visits${qs({})}`), [])
  const overdue = fups.data?.filter((f) => f.is_overdue).length ?? 0
  const upcoming = visits.data?.filter((v) => v.status === 'scheduled' || v.status === 'in_progress').length
  const n = (v: number | undefined) => (v === undefined ? '—' : String(v))
  return (
    <>
      <Bar title="CRM" sub="Leads, follow-ups, visits & customers" />
      <main className="list">
        <div className="card status">
          <div className="status-top">
            <span className="status-ic"><Icon name="crm" size={26} /></span>
            <div className="grow"><b>Your pipeline</b><small className="block">Today at a glance</small></div>
            {overdue > 0 && <span className="pill pending">{overdue} overdue</span>}
          </div>
          <div className="status-grid">
            <div><b className="g">{n(leads.data?.total)}</b><small>Leads</small></div>
            <div><b className={overdue ? 'r' : ''}>{n(fups.data?.length)}</b><small>Follow-ups</small></div>
            <div><b>{n(upcoming)}</b><small>Visits</small></div>
          </div>
        </div>
        <Tiles items={[
          { label: 'Lead Dashboard', sub: 'Pipeline & trends', icon: 'target', tone: 'cyan', onClick: () => push(<Dashboard />) },
          { label: 'My Leads', sub: 'Track and convert', icon: 'crm', tone: 'navy', onClick: () => push(<Leads />) },
          { label: 'My Follow-ups', sub: 'Calls due & overdue', icon: 'followup', tone: 'cyan', onClick: () => push(<FollowUps />) },
          { label: 'My Visit', sub: 'Field visits', icon: 'pin', tone: 'teal', onClick: () => push(<Visits />) },
          { label: 'My Support Desk', sub: 'Calls & tickets', icon: 'support', tone: 'navy', onClick: () => push(<Support />) },
          { label: 'My Customers', sub: 'Accounts & plans', icon: 'building', tone: 'teal', onClick: () => push(<Customers />) },
          { label: 'Quotation', sub: 'Quotes & costsheets', icon: 'quote', tone: 'cyan', onClick: () => push(<Quotations />) },
        ]} />
        <p className="foot">CRM settings are managed on the web.</p>
      </main>
    </>
  )
}

/** CRM quotation / ERP quotation: the two quotation registers, one tab apart. */

import { NavLink } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { menuOpen } from '../lib/nav'
import { IconBuilding, IconSheet } from './Icons'
import '../styles/quotation-switch.css'

export default function QuotationSwitch({ active }: { active: 'crm' | 'erp' }) {
  const { user } = useAuth()
  const erpOpen = menuOpen('/erp/invoices', user?.menu_rights ?? null)
  const crmOpen = menuOpen('/crm/quotations', user?.menu_rights ?? null)
  const row = user?.menu_rights?.['/crm/quotations']
  const crmTab = !row || row.tab_crm !== false
  const erpTab = !row || row.tab_erp !== false
  if (!erpOpen || !crmOpen || !crmTab || !erpTab) return null
  return (
    <nav className="qsw" aria-label="Quotation type">
      <NavLink to="/crm/quotations" className={`qsw-tab${active === 'crm' ? ' is-on' : ''}`} aria-current={active === 'crm' ? 'page' : undefined}>
        <IconSheet size={15} /> CRM quotation
      </NavLink>
      <NavLink to="/erp/quotation" className={`qsw-tab${active === 'erp' ? ' is-on' : ''}`} aria-current={active === 'erp' ? 'page' : undefined}>
        <IconBuilding size={15} /> ERP quotation
      </NavLink>
    </nav>
  )
}

/** The quotation tab bar. It held CRM quotation / ERP quotation; the ERP tab has been removed. */

import { NavLink } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { menuOpen } from '../lib/nav'
import { IconSheet } from './Icons'
import '../styles/quotation-switch.css'

export default function QuotationSwitch({ active }: { active: 'crm' | 'erp' }) {
  const { user } = useAuth()
  const erpOpen = menuOpen('/erp/invoices', user?.menu_rights ?? null)
  const crmOpen = menuOpen('/crm/quotations', user?.menu_rights ?? null)
  const row = user?.menu_rights?.['/crm/quotations']
  const crmTab = !row || row.tab_crm !== false
  const erpTab = !row || row.tab_erp !== false
  // The ERP quotation tab is gone, so the ERP quotation screen shows no switch at all.
  if (active === 'erp' || !erpOpen || !crmOpen || !crmTab || !erpTab) return null
  return (
    <nav className="qsw" aria-label="Quotation type">
      <NavLink to="/crm/quotations" className={`qsw-tab${active === 'crm' ? ' is-on' : ''}`} aria-current={active === 'crm' ? 'page' : undefined}>
        <IconSheet size={15} /> CRM quotation
      </NavLink>
    </nav>
  )
}

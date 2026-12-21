import { useState } from 'react'
import type { User } from '../api'
import { Bar, Tabs } from '../kit'
import type { PUser } from './payroll/common'
import Salary from './payroll/Salary'
import Payslips from './payroll/Payslips'
import Tax from './payroll/Tax'
import MyForm16 from './payroll/Form16'
import Loans from './payroll/Loans'
import PayrollAdmin from './payroll/Admin'

type T = 'salary' | 'slips' | 'tax' | 'form16' | 'loans' | 'admin'

export default function Payroll({ user }: { user: User }) {
  const [tab, setTab] = useState<T>('salary')
  // Same rule as the server (payroll.can_manage): the owner, or an admin with payroll rights.
  const admin = user.role === 'owner' || (user.role === 'admin' && user.can_manage_payroll === true)
  return (
    <>
      <Bar title="Payroll" />
      <Tabs value={tab} onChange={setTab} tabs={[
        { value: 'salary', label: 'Salary' }, { value: 'slips', label: 'Payslips' }, { value: 'tax', label: 'Tax' },
        { value: 'form16', label: 'Form 16' }, { value: 'loans', label: 'Loans' }, ...(admin ? [{ value: 'admin' as const, label: 'Admin' }] : []),
      ]} />
      <div style={{ paddingBottom: 90 }}>
        {tab === 'salary' && <Salary />}
        {tab === 'slips' && <Payslips />}
        {tab === 'tax' && <Tax />}
        {tab === 'form16' && <MyForm16 />}
        {tab === 'loans' && <Loans user={user as PUser} />}
        {tab === 'admin' && admin && <PayrollAdmin />}
      </div>
    </>
  )
}

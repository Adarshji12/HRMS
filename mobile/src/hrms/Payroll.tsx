import type { User } from '../api'
import { Bar } from '../kit'
import Payslips from './payroll/Payslips'

/* The app shows payroll as the viewer's own payslips only; everything else stays on the web. */
export default function Payroll(_props: { user: User }) {
  return (
    <>
      <Bar title="Payslips" />
      <div style={{ paddingBottom: 90 }}>
        <Payslips />
      </div>
    </>
  )
}

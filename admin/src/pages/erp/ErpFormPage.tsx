/* A create / edit form shown as a page of its own, under the list it came from.
 * The form itself is the one the popups used; its own top bar carries the way back. */

import type { ReactNode } from 'react'
import '../../styles/erp-form-page.css'

export default function ErpFormPage({ children }: { title?: string; backLabel?: string; onBack?: () => void; children: ReactNode }) {
  return (
    <div className="efp">
      <div className="efp-body">{children}</div>
    </div>
  )
}

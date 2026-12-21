import { clearPickerCache } from './leads/pickers'
import { resetMe } from './followups/common'

/** Forget everything CRM cached for the signed-in user. */
export function resetCrmCaches(): void {
  clearPickerCache()
  resetMe()
}

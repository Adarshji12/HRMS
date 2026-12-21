/* One signal for "an approval was decided or raised somewhere": the Approvals tab badge and the
   notifications store listen and refresh. Call notifyApprovalsChanged() after any approve/reject/
   withdraw, wherever it happens (Approvals tab, Leave, Expense, Costsheets…). */
const listeners = new Set<() => void>()

export function notifyApprovalsChanged() {
  listeners.forEach((l) => { try { l() } catch { /* a listener must not break the caller */ } })
}

export function onApprovalsChanged(fn: () => void): () => void {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

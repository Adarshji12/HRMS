/* Android hardware back closes the top-most popup (sheet, confirm, camera) before it leaves a screen. */
import { useEffect, useRef } from 'react'

const stack: { close: () => void }[] = []

/** Closes the newest open popup; false when none is open. */
export function closeTopOverlay(): boolean {
  const top = stack[stack.length - 1]
  if (!top) return false
  top.close()
  return true
}

/** Register a popup while it is mounted; hardware back calls onClose. */
export function useBackClose(onClose: () => void) {
  const latest = useRef(onClose)
  latest.current = onClose
  useEffect(() => {
    const entry = { close: () => latest.current() }
    stack.push(entry)
    return () => { const i = stack.indexOf(entry); if (i >= 0) stack.splice(i, 1) }
  }, [])
}

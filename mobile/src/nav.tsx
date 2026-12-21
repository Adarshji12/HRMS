import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { closeTopOverlay } from './back'

/**
 * Stack navigation. Every screen pushed on the stack stays mounted underneath
 * (hidden), so going back returns to the list exactly as it was left — search
 * text, filters, scroll position and loaded pages included.
 */
interface NavApi { push: (node: ReactNode) => void; pop: () => void; replace: (node: ReactNode) => void; depth: number }
const NavCtx = createContext<NavApi>({ push() {}, pop() {}, replace() {}, depth: 1 })
export const useNav = () => useContext(NavCtx)

interface Layer { id: number; node: ReactNode }

export function NavHost({ root }: { root: ReactNode }) {
  const [stack, setStack] = useState<Layer[]>([{ id: 0, node: root }])
  const seq = useRef(1)
  const size = useRef(1)
  size.current = stack.length

  const push = useCallback((node: ReactNode) => setStack((s) => [...s, { id: seq.current++, node }]), [])
  const pop = useCallback(() => setStack((s) => (s.length > 1 ? s.slice(0, -1) : s)), [])
  const replace = useCallback((node: ReactNode) => setStack((s) => [...s.slice(0, -1), { id: seq.current++, node }]), [])

  // Android hardware back: close an open popup, else pop a screen, or leave the app from the first one.
  useEffect(() => {
    let remove: (() => void) | undefined
    let dead = false
    import('@capacitor/app').then(({ App }) =>
      App.addListener('backButton', () => { if (closeTopOverlay()) return; if (size.current > 1) pop(); else void App.minimizeApp() }).then((h) => {
        if (dead) void h.remove(); else remove = () => void h.remove()
      })).catch(() => {})
    return () => { dead = true; remove?.() }
  }, [pop])

  return (
    <>
      {stack.map((l, i) => (
        <NavCtx.Provider key={l.id} value={{ push, pop, replace, depth: i + 1 }}>
          <div className="layer" style={{ display: i === stack.length - 1 ? 'block' : 'none' }}>{l.node}</div>
        </NavCtx.Provider>
      ))}
    </>
  )
}

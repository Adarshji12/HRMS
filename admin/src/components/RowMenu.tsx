import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import '../styles/invoice.css'

export type RowAction = { label: string; icon: ReactNode; onClick: () => void; disabled?: boolean; danger?: boolean; hint?: string }

/** The ⋯ button on a list row and the menu it opens. Placed with fixed
 *  coordinates so a table that scrolls or clips cannot cut it off. */
export function RowMenu({ label, items, vertical }: { label: string; items: RowAction[]; vertical?: boolean }) {
  const [at, setAt] = useState<{ top: number; right: number; up: boolean } | null>(null)
  const btn = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!at) return
    const close = () => setAt(null)
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    document.addEventListener('mousedown', close)
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', close)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
      document.removeEventListener('keydown', onKey)
    }
  }, [at])
  function toggle() {
    if (at) { setAt(null); return }
    const r = btn.current!.getBoundingClientRect()
    const up = window.innerHeight - r.bottom < 220
    setAt({ top: up ? r.top - 6 : r.bottom + 6, right: window.innerWidth - r.right, up })
  }
  return (
    <>
      <button ref={btn} className={`crm-icon-btn${at ? ' is-open' : ''}`} title="More" aria-label={label}
        aria-haspopup="menu" aria-expanded={Boolean(at)} onClick={toggle}>
        {vertical ? (
          <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden>
            <circle cx="8" cy="3" r="1.6" /><circle cx="8" cy="8" r="1.6" /><circle cx="8" cy="13" r="1.6" />
          </svg>
        ) : <span className="ivl-dots" aria-hidden>⋯</span>}
      </button>
      {at && createPortal(
        <div className={`ivl-menu${at.up ? ' is-up' : ''}`} role="menu" style={{ top: at.top, right: at.right }}
          onMouseDown={(e) => e.stopPropagation()}>
          {items.map((it) => (
            <button key={it.label} role="menuitem" className={it.danger ? 'is-danger' : ''} disabled={it.disabled}
              title={it.hint} onClick={() => { setAt(null); it.onClick() }}>
              {it.icon}<span>{it.label}</span>
            </button>
          ))}
        </div>,
        document.body,
      )}
    </>
  )
}

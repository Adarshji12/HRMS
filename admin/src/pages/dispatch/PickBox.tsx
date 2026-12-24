/* A text box with a list of known values under it, for the Dispatch Management forms
 * (Pick Up Challan, D.C Number, RMA No, Incident ID, Serial Number).
 *
 * The list opens on a click or once something is typed — not on focus, so arrows can move
 * through a line table — and shows five values until something is typed, then every match.
 * ↑ ↓ and Enter pick while it is open; Escape closes it. Anything may still be typed:
 * `invalid` marks a value the form will not accept, with `invalidText` as its tooltip. */

import { useEffect, useRef, useState } from 'react'
import { IconChevronDown } from '../../components/Icons'

export interface PickItem {
  value: string
  /** A line under the value, e.g. the company and the spare. */
  hint?: string
  /** A small tag on the right, e.g. "3 spares". */
  tag?: string
}

export function PickBox({ value, items, onChange, onPick, onLeave, placeholder, label, autoFocus, invalid, invalidText, empty = 'Nothing matches' }: {
  value: string
  items: PickItem[]
  onChange: (v: string) => void
  /** A value chosen from the list (after onChange). */
  onPick?: (v: string) => void
  /** The box was left, or Enter pressed with the list closed. */
  onLeave?: () => void
  placeholder?: string
  label: string
  autoFocus?: boolean
  invalid?: boolean
  invalidText?: string
  empty?: string
}) {
  const [open, setOpen] = useState(false)
  const [at, setAt] = useState(0)
  const [typed, setTyped] = useState(false)
  const list = useRef<HTMLUListElement>(null)
  const needle = typed ? value.trim().toLowerCase() : ''
  const matched = items.filter((i) => !needle || `${i.value} ${i.hint ?? ''}`.toLowerCase().includes(needle))
  const shown = needle ? matched.slice(0, 50) : matched.slice(0, 5)
  useEffect(() => { list.current?.querySelector('.is-at')?.scrollIntoView({ block: 'nearest' }) }, [at, open])

  function pick(v: string) {
    onChange(v); setOpen(false); setTyped(false)
    onPick?.(v)
  }

  return (
    <div className={`spl-ac spl-ac-arrow${open ? ' is-open' : ''}`}>
      <input value={value} placeholder={placeholder} aria-label={label} autoFocus={autoFocus} autoComplete="off"
             className={invalid ? 'is-bad' : undefined} aria-invalid={invalid || undefined} title={invalid ? invalidText : undefined}
             onClick={() => { if (!open) { setOpen(true); setAt(0); setTyped(false) } }}
             onChange={(e) => { onChange(e.target.value); setTyped(true); setOpen(true); setAt(0) }}
             onBlur={() => { setOpen(false); onLeave?.() }}
             onKeyDown={(e) => {
               if (!open) {
                 if (e.key === 'Enter') { e.preventDefault(); onLeave?.() }
                 return
               }
               if (e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); setAt((n) => Math.min(shown.length - 1, n + 1)) }
               else if (e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); setAt((n) => Math.max(0, n - 1)) }
               else if (e.key === 'Enter') {
                 e.preventDefault(); e.stopPropagation()
                 if (shown[at] && (typed || at > 0 || !value.trim())) pick(shown[at].value)
                 else { setOpen(false); onLeave?.() }
               } else if (e.key === 'Escape') { e.stopPropagation(); setOpen(false) }
             }} />
      <IconChevronDown size={16} className="spl-ac-caret" aria-hidden />
      {open && (
        <ul className="ss-list spl-ac-list" role="listbox" ref={list}>
          {shown.length === 0 ? <li className="ss-empty">{empty}</li> : shown.map((i, n) => (
            <li key={i.value} role="option" aria-selected={n === at} className={n === at ? 'is-at' : ''}
                onMouseEnter={() => setAt(n)} onMouseDown={(e) => { e.preventDefault(); pick(i.value) }}>
              <span className="ss-opt"><b>{i.value}</b>{i.hint && <small>{i.hint}</small>}</span>
              {i.tag && <em className="ss-tag">{i.tag}</em>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** The distinct values of `key` in these rows, newest first, each with a hint from its first (newest) row and a count. */
export function itemsOf<T extends Record<string, unknown>>(rows: T[], key: keyof T, hint: (r: T) => string, noun = 'spare'): PickItem[] {
  const seen = new Map<string, { item: PickItem; n: number }>()
  for (const r of rows) {
    const v = String(r[key] ?? '').trim()
    if (!v) continue
    const k = v.toLowerCase()
    const got = seen.get(k)
    if (got) got.n += 1
    else seen.set(k, { item: { value: v, hint: hint(r) || undefined }, n: 1 })
  }
  return [...seen.values()].map(({ item, n }) => ({ ...item, tag: `${n} ${noun}${n === 1 ? '' : 's'}` }))
}

/**
 * View settings: which columns a table shows and in what order, and which
 * fields a form shows, makes mandatory or hides.
 *
 * Table columns are per person, kept in the browser keyed by the signed-in user.
 * Form fields are the company's: an administrator sets a form up once and it
 * applies to everybody (see useFieldModes).
 *
 * What a form may hide is limited by what the server requires. A field marked
 * `fixed` (the name and mobile number of a lead) is always shown and always
 * mandatory; its row is shown, greyed, so the reason is visible.
 */

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { IconCog } from './Icons'
import '../styles/viewSettings.css'
import { canAdminister, useAuth } from '../lib/auth'
import { api } from '../lib/api'
import { useDeveloperFlags } from '../lib/developer'

/* ------------------------------------------------------------------ storage -- */

function useStored<T>(key: string, fallback: T): [T, (next: T | null) => void] {
  const { user } = useAuth()
  const storageKey = `hrms:view:${user?.id ?? 'anon'}:${key}`
  const read = (): T => {
    try {
      const raw = window.localStorage.getItem(storageKey)
      return raw ? (JSON.parse(raw) as T) : fallback
    } catch {
      return fallback
    }
  }
  const [value, setValue] = useState<T>(read)
  // The person can change between renders (sign out, sign in as somebody else).
  useEffect(() => { setValue(read()) /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [storageKey])
  function save(next: T | null) {
    try {
      if (next === null) window.localStorage.removeItem(storageKey)
      else window.localStorage.setItem(storageKey, JSON.stringify(next))
    } catch { /* storage blocked: the choice lasts until the page is closed */ }
    setValue(next === null ? fallback : next)
  }
  return [value, save]
}

/* ------------------------------------------------------------------ popover -- */

/** The popover is drawn on the page itself, not inside the button's parent: a
 *  form or dialog that scrolls would clip it, and a table toolbar would push it
 *  off the edge. It is placed under the button, right-aligned, and kept on screen. */
function usePopover(width: number) {
  const [open, setOpenState] = useState(false)
  const [style, setStyle] = useState<CSSProperties>({})
  const ref = useRef<HTMLDivElement>(null)
  const popRef = useRef<HTMLDivElement>(null)

  function setOpen(next: boolean) {
    if (next && ref.current) {
      const box = ref.current.getBoundingClientRect()
      const w = Math.min(width, window.innerWidth - 16)
      const top = box.bottom + 8
      setStyle({
        top,
        left: Math.max(8, Math.min(box.right - w, window.innerWidth - w - 8)),
        width: w,
        maxHeight: Math.min(480, Math.max(240, window.innerHeight - top - 12)),
      })
    }
    setOpenState(next)
  }

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      const inside = (el: HTMLElement | null) => el?.contains(e.target as Node)
      if (!inside(ref.current) && !inside(popRef.current)) setOpenState(false)
    }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpenState(false) }
    const close = () => setOpenState(false)
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    window.addEventListener('resize', close)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
      window.removeEventListener('resize', close)
    }
  }, [open])

  const render = (className: string, label: string, children: ReactNode) =>
    open
      ? createPortal(
          <div className={className} role="dialog" aria-label={label} ref={popRef} style={style}>
            {children}
          </div>,
          document.body,
        )
      : null
  return { open, setOpen, ref, render }
}

const Grip = () => (
  <span className="vw-grip" aria-hidden>
    <i /><i /><i /><i /><i /><i />
  </span>
)

/* ------------------------------------------------------------------ columns -- */

export interface ColumnDef {
  key: string
  label: string
  /** Always shown (the row's identity); can still be dragged. */
  locked?: boolean
  /** Shown until the person hides it. */
  initial?: boolean
}

interface ColumnPref { order: string[]; hidden: string[] }

/** The saved choice laid over today's column list: a column added since the
 *  choice was saved appears at the end, one that no longer exists is dropped. */
function settle(defs: ColumnDef[], pref: ColumnPref | null) {
  const known = new Set(defs.map((d) => d.key))
  const order = pref ? pref.order.filter((k) => known.has(k)) : []
  for (const d of defs) if (!order.includes(d.key)) order.push(d.key)
  const hidden = new Set(
    pref ? pref.hidden.filter((k) => known.has(k)) : defs.filter((d) => d.initial === false).map((d) => d.key),
  )
  // A column added after the choice was saved follows its own default.
  if (pref) for (const d of defs) if (!pref.order.includes(d.key) && d.initial === false) hidden.add(d.key)
  for (const d of defs) if (d.locked) hidden.delete(d.key)
  return { order, hidden }
}

/** The columns to draw, in order. */
export function useColumns(tableKey: string, defs: ColumnDef[]) {
  const [pref, save] = useStored<ColumnPref | null>(`cols:${tableKey}`, null)
  const { order, hidden } = settle(defs, pref)
  const byKey = new Map(defs.map((d) => [d.key, d]))
  const visible = order.filter((k) => !hidden.has(k)).map((k) => byKey.get(k)!)
  return {
    visible,
    pref: { order, hidden: [...hidden] },
    save: (next: ColumnPref) => save(next),
    reset: () => save(null),
  }
}

export function ColumnSettings({
  defs, order, hidden, onSave, onReset,
}: {
  defs: ColumnDef[]
  order: string[]
  hidden: string[]
  onSave: (pref: ColumnPref) => void
  onReset: () => void
}) {
  const { open, setOpen, ref, render } = usePopover(340)
  // Arranging columns is an administrator's tool; everybody else gets the refresh button alone.
  const admin = canAdminister(useAuth().user)
  const [list, setList] = useState(order)
  const [off, setOff] = useState(new Set(hidden))
  const [dragging, setDragging] = useState<number | null>(null)
  const byKey = new Map(defs.map((d) => [d.key, d]))

  function openPopover() {
    setList(order)
    setOff(new Set(hidden))
    setOpen(!open)
  }
  const defaultState = () => {
    const base = settle(defs, null)
    setList(base.order)
    setOff(new Set(base.hidden))
  }
  function drop(to: number) {
    if (dragging === null || dragging === to) return
    const next = [...list]
    const [moved] = next.splice(dragging, 1)
    next.splice(to, 0, moved)
    setList(next)
    setDragging(null)
  }

  const [spinning, setSpinning] = useState(false)
  function refresh() {
    window.dispatchEvent(new Event('app:refresh'))
    setSpinning(true)
    window.setTimeout(() => setSpinning(false), 700)
  }

  return (
    <>
    <button type="button" className={`btn vw-btn vw-refresh${spinning ? ' is-spinning' : ''}`} onClick={refresh}
            aria-label="Refresh" title="Refresh">
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
           strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M20 11a8 8 0 0 0-14.9-3M4 4v4h4M4 13a8 8 0 0 0 14.9 3M20 20v-4h-4" />
      </svg>
    </button>
    {admin && <div className="vw-wrap" ref={ref}>
      <button type="button" className={`btn vw-btn${open ? ' is-open' : ''}`} aria-haspopup="dialog" aria-expanded={open}
              onClick={openPopover}>
        <IconCog size={14} /> Columns
      </button>
      {render('vw-pop', 'Show, hide and reorder columns', <>
          <div className="vw-head">
            <span>Show / hide &amp; reorder columns</span>
            <button type="button" className="vw-link" onClick={defaultState}>Reset</button>
          </div>
          <ul className="vw-list">
            {list.map((key, index) => {
              const def = byKey.get(key)
              if (!def) return null
              return (
                <li key={key} className={dragging === index ? 'is-dragging' : undefined} draggable
                    onDragStart={() => setDragging(index)} onDragEnd={() => setDragging(null)}
                    onDragOver={(e) => e.preventDefault()} onDrop={() => drop(index)}>
                  <Grip />
                  <label>
                    <input type="checkbox" checked={def.locked || !off.has(key)} disabled={def.locked}
                           onChange={(e) => {
                             const next = new Set(off)
                             if (e.target.checked) next.delete(key)
                             else next.add(key)
                             setOff(next)
                           }} />
                    {def.label}
                  </label>
                </li>
              )
            })}
          </ul>
          <div className="vw-foot">
            <button type="button" className="vw-link" onClick={() => { onReset(); setOpen(false) }}>Default</button>
            <button type="button" className="btn btn-primary btn-sm"
                    onClick={() => { onSave({ order: list, hidden: [...off] }); setOpen(false) }}>
              Save
            </button>
          </div>
      </>)}
    </div>}
    </>
  )
}

/* ------------------------------------------------------------------- fields -- */

export type FieldMode = 'show' | 'mandatory' | 'hide'

export interface FieldSection { id: string; label: string }

export interface FieldDef {
  key: string
  label: string
  /** Which part of the form it sits in; order is arranged within a part. */
  section: string
  /** The server needs it: always shown, always mandatory (it can still be moved). */
  fixed?: boolean
  /** Starts mandatory rather than merely shown. */
  initial?: FieldMode
  /** Cannot be made mandatory: a tick box or a worked-out figure is never empty. */
  optionalOnly?: boolean
}

export interface FieldPref {
  modes: Record<string, FieldMode>
  order: string[]
  /** A field moved to another part of the form (only forms that allow it): key → part. */
  sections?: Record<string, string>
}

/** Where each field sits: the part it was moved to, if that part is still one it may go to, else its own. */
function settleSections(defs: FieldDef[], saved: Record<string, string> | undefined, groups?: string[][]): Record<string, string> {
  const out: Record<string, string> = {}
  for (const d of defs) {
    const to = saved?.[d.key]
    const ok = to && to !== d.section && groups?.some((g) => g.includes(d.section) && g.includes(to))
    out[d.key] = ok ? to : d.section
  }
  return out
}

/** The saved order laid over today's fields: a field added since appears at the
 *  end of its part, one that no longer exists is dropped. */
function settleOrder(defs: FieldDef[], saved: string[] | undefined): string[] {
  const known = new Set(defs.map((d) => d.key))
  const order = (saved ?? []).filter((k) => known.has(k))
  for (const d of defs) if (!order.includes(d.key)) order.push(d.key)
  return order
}

/** How each field of a form is treated for this person: shown, mandatory or
 *  hidden, and where it sits within its part of the form. */
/**
 * How one form is set up: a mode per field and their order.
 *
 * Unlike a table's columns this is the company's choice, not the person's: an
 * administrator sets a form up once (Settings on the form) and everybody gets
 * that form, mandatory fields included. It is kept on the server; the last copy
 * is also kept in the browser so the form opens set up rather than flashing the
 * defaults while the server answers.
 */
export function useFieldModes(formKey: string, defs: FieldDef[], moveGroups?: string[][]) {
  const { user } = useAuth()
  const admin = canAdminister(user)
  const path = `/org/form-settings/${encodeURIComponent(formKey)}`
  const cacheKey = `hrms:form:${user?.id ?? 'anon'}:${formKey}`
  const readCache = (): FieldPref | null => {
    try { const raw = window.localStorage.getItem(cacheKey); return raw ? (JSON.parse(raw) as FieldPref) : null } catch { return null }
  }
  const [saved, setSaved] = useState<FieldPref | null>(readCache)
  const keep = (next: FieldPref | null) => {
    setSaved(next)
    try {
      if (next === null) window.localStorage.removeItem(cacheKey)
      else window.localStorage.setItem(cacheKey, JSON.stringify(next))
    } catch { /* storage blocked: the server copy still applies */ }
  }

  useEffect(() => {
    if (!user) return
    let live = true
    setSaved(readCache())
    api.get<FieldPref | null>(path).then(async (server) => {
      if (!live) return
      // Before this was shared, an administrator's setup lived only in their
      // own browser. Carry it over once, so it is not lost and need not be redone.
      const legacyKey = `hrms:view:${user.id}:fields:${formKey}`
      const legacy = (() => { try { const raw = window.localStorage.getItem(legacyKey); return raw ? (JSON.parse(raw) as FieldPref) : null } catch { return null } })()
      if (server === null && admin && legacy) {
        try {
          const stored = await api.put<FieldPref>(path, legacy)
          window.localStorage.removeItem(legacyKey)
          if (live) keep(stored)
          return
        } catch { /* left for next time */ }
      }
      keep(server)
    }).catch(() => { /* offline: the cached copy stays */ })
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, user?.id])

  const modes: Record<string, FieldMode> = {}
  for (const d of defs) {
    const chosen = saved?.modes?.[d.key] ?? d.initial ?? 'show'
    modes[d.key] = d.fixed ? 'mandatory' : d.optionalOnly && chosen === 'mandatory' ? 'show' : chosen
  }
  const order = settleOrder(defs, saved?.order)
  const sections = settleSections(defs, saved?.sections, moveGroups)
  return {
    mode: (key: string): FieldMode => modes[key] ?? 'show',
    /** The keys of one part of the form, in the order the company arranged them. */
    orderOf: (section: string): string[] => order.filter((k) => sections[k] === section),
    modes,
    order,
    sections,
    save: (next: FieldPref) => {
      const before = saved
      keep(next)
      api.put<FieldPref>(path, next).then(keep).catch(() => {
        keep(before)
        window.alert('The form settings could not be saved. Please try again.')
      })
    },
    reset: () => {
      const before = saved
      keep(null)
      api.del(path).catch(() => {
        keep(before)
        window.alert('The form settings could not be reset. Please try again.')
      })
    },
  }
}

/** The form's field settings: a button, and a drawer from the right with Show /
 *  Hide and Arrange. Nothing changes on the form until Save. */
export function FieldSettings({
  defs, sections, modes, order, onSave, onReset, title = 'Form Fields', noArrange, moveGroups, placed,
}: {
  defs: FieldDef[]
  sections: FieldSection[]
  modes: Record<string, FieldMode>
  order: string[]
  onSave: (pref: FieldPref) => void
  onReset: () => void
  title?: string
  /** Only Show / Hide: for a form whose layout is fixed. */
  noArrange?: boolean
  /** Parts of the form a field may be moved between (each list is one set). Without it a field stays in its own part. */
  moveGroups?: string[][]
  /** Where each field sits now (useFieldModes().sections). */
  placed?: Record<string, string>
}) {
  const admin = canAdminister(useAuth().user)
  const dev = useDeveloperFlags()
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState<'show' | 'arrange'>('show')
  const [draft, setDraft] = useState(modes)
  const [list, setList] = useState(order)
  const ownPlace = () => Object.fromEntries(defs.map((d) => [d.key, d.section]))
  const [place, setPlace] = useState<Record<string, string>>(placed ?? ownPlace())
  const [drag, setDrag] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const byKey = new Map(defs.map((d) => [d.key, d]))
  const standardOrder = defs.map((d) => d.key)
  const needle = search.trim().toLowerCase()

  useEffect(() => {
    if (!open) return
    // Captured and stopped: Escape closes the drawer only, not the dialog under it.
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false) } }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [open])

  const sectionOf = (key: string) => place[key] ?? byKey.get(key)?.section
  /** The other parts a field may be moved to. */
  const targetsOf = (key: string): FieldSection[] => {
    const own = byKey.get(key)?.section
    const group = moveGroups?.find((g) => own && g.includes(own))
    return group ? sections.filter((s) => group.includes(s.id) && s.id !== sectionOf(key)) : []
  }
  /** Move a field into another part: onto a field's place there, or at its end. */
  function moveTo(key: string, section: string, beforeKey: string | null = null) {
    if (!targetsOf(key).some((s) => s.id === section)) return
    const next = list.filter((k) => k !== key)
    let at = beforeKey ? next.indexOf(beforeKey) : -1
    if (at < 0) {
      // After the last field of that part, or where the part's first field would be.
      const last = next.map((k, i) => (sectionOf(k) === section ? i : -1)).filter((i) => i >= 0).pop()
      at = last !== undefined ? last + 1 : next.length
    }
    next.splice(at, 0, key)
    setList(next)
    setPlace({ ...place, [key]: section })
  }
  /** Move a field within its own part: onto another field's place, or by one step. */
  function move(key: string, toKey: string | null, step = 0) {
    if (toKey && sectionOf(toKey) !== sectionOf(key)) { moveTo(key, sectionOf(toKey)!, toKey); return }
    const section = sectionOf(key)
    const part = list.filter((k) => sectionOf(k) === section)
    const from = part.indexOf(key)
    const to = toKey ? part.indexOf(toKey) : from + step
    if (from < 0 || to < 0 || to >= part.length || to === from) return
    part.splice(to, 0, part.splice(from, 1)[0])
    // Put the part back where its fields were, leaving the other parts alone.
    let i = 0
    setList(list.map((k) => (sectionOf(k) === section ? part[i++] : k)))
  }

  const drawer = open
    ? createPortal(
        <div className="vw-drawer-wrap">
          <div className="vw-drawer-backdrop" onMouseDown={() => setOpen(false)} />
          <aside className="vw-drawer" role="dialog" aria-label={title}>
            <header className="vw-drawer-head">
              <h3><IconCog size={16} /> {title}</h3>
              <button type="button" className="vw-drawer-x" aria-label="Close" onClick={() => setOpen(false)}>×</button>
            </header>
            <div className="vw-drawer-search">
              <input type="search" value={search} onChange={(e) => setSearch(e.target.value)}
                     placeholder="Search here…" aria-label="Search fields" />
            </div>

            <div className="vw-drawer-body">
              <div className="vw-tabs" role="tablist">
                <button type="button" role="tab" aria-selected={tab === 'show'} className={tab === 'show' ? 'is-on' : undefined}
                        onClick={() => setTab('show')}>Show / Hide</button>
                {!noArrange && (
                <button type="button" role="tab" aria-selected={tab === 'arrange'} className={tab === 'arrange' ? 'is-on' : undefined}
                        onClick={() => setTab('arrange')}>Arrange</button>
                )}
              </div>

              {tab === 'show' ? (
                <>
                  <p className="vw-note">
                    Which fields the form shows, and which it insists on.
                    {defs.some((d) => d.fixed) && <> {defs.filter((d) => d.fixed).map((d) => d.label).join(' and ')} can
                    be made neither optional nor hidden.</>}
                  </p>
                  {sections.map((sec) => {
                    const rows = defs.filter((d) => sectionOf(d.key) === sec.id && (!needle || d.label.toLowerCase().includes(needle)))
                    if (rows.length === 0) return null
                    return (
                      <section key={sec.id}>
                        <h4 className="vw-sec">{sec.label}</h4>
                        {rows.map((d) => (
                          <div className="vw-row" key={d.key}>
                            <span className="vw-field-name">{d.label}</span>
                            <div className="vw-seg" role="radiogroup" aria-label={d.label}>
                              {(['show', 'mandatory', 'hide'] as FieldMode[]).map((m) => {
                                const on = (d.fixed ? 'mandatory' : draft[d.key]) === m
                                return (
                                  <button key={m} type="button" role="radio" aria-checked={on} disabled={d.fixed || (d.optionalOnly && m === 'mandatory')}
                                          className={on ? 'is-on' : undefined}
                                          title={d.fixed ? 'Always needed, so it cannot be hidden or made optional.' : undefined}
                                          onClick={() => setDraft({ ...draft, [d.key]: m })}>
                                    {m === 'show' ? 'Show' : m === 'mandatory' ? 'Mandatory' : 'Hide'}
                                  </button>
                                )
                              })}
                            </div>
                          </div>
                        ))}
                      </section>
                    )
                  })}
                </>
              ) : (
                <>
                  <div className="vw-arrange-head">
                    <p className="vw-note">
                      Which field comes first in each part of the form, and the order Tab follows.
                      Drag a row, or use its arrows.{moveGroups && ' A row can be dragged into another part of the same step, or moved with ⇄.'}
                    </p>
                    <button type="button" className="vw-link" onClick={() => { setList(standardOrder); setPlace(ownPlace()) }}>Standard order</button>
                  </div>
                  <div className="vw-cols">
                    {sections.map((sec) => {
                      const part = list.filter((k) => sectionOf(k) === sec.id)
                      return (
                        <div className="vw-col" key={sec.id}
                             onDragOver={(e) => { if (drag && targetsOf(drag).some((s) => s.id === sec.id)) e.preventDefault() }}
                             onDrop={() => { if (drag && sectionOf(drag) !== sec.id) moveTo(drag, sec.id); setDrag(null) }}>
                          <h4 className="vw-sec">{sec.label} <span className="vw-count">{part.length}</span></h4>
                          {part.map((key, i) => {
                            const d = byKey.get(key)!
                            return (
                              <div key={key} className={`vw-card${drag === key ? ' is-dragging' : ''}`} draggable
                                   onDragStart={() => setDrag(key)} onDragEnd={() => setDrag(null)}
                                   onDragOver={(e) => e.preventDefault()}
                                   onDrop={(e) => { e.stopPropagation(); if (drag && drag !== key) move(drag, key); setDrag(null) }}>
                                <Grip />
                                <span className="vw-idx">{i + 1}</span>
                                <span className="vw-card-name">
                                  {d.label}
                                  {d.fixed && <em className="vw-badge">Always</em>}
                                  {!d.fixed && draft[key] === 'hide' && <em className="vw-badge is-muted">Hidden</em>}
                                </span>
                                <button type="button" className="vw-arrow" aria-label={`Move ${d.label} up`}
                                        disabled={i === 0} onClick={() => move(key, null, -1)}>↑</button>
                                <button type="button" className="vw-arrow" aria-label={`Move ${d.label} down`}
                                        disabled={i === part.length - 1} onClick={() => move(key, null, 1)}>↓</button>
                                {targetsOf(key).length > 0 && (
                                  <select className="vw-move" aria-label={`Move ${d.label} to another part`} title="Move to another part"
                                          value="" onChange={(e) => { if (e.target.value) moveTo(key, e.target.value) }}>
                                    <option value="">⇄</option>
                                    {targetsOf(key).map((s) => <option key={s.id} value={s.id}>{s.label.split(' · ').pop()}</option>)}
                                  </select>
                                )}
                              </div>
                            )
                          })}
                        </div>
                      )
                    })}
                  </div>
                </>
              )}
            </div>

            <footer className="vw-drawer-foot">
              <button type="button" className="vw-link" onClick={() => { onReset(); setOpen(false) }}>Default</button>
              <span className="vw-spacer" />
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen(false)}>Cancel</button>
              <button type="button" className="btn btn-primary btn-sm"
                      onClick={() => {
                        const moved = Object.fromEntries(Object.entries(place).filter(([k, s]) => byKey.get(k)?.section !== s))
                        onSave({ modes: draft, order: list, ...(moveGroups ? { sections: moved } : {}) })
                        setOpen(false)
                      }}>
                Save
              </button>
            </footer>
          </aside>
        </div>,
        document.body,
      )
    : null

  // Arranging a form is an administrator's tool; for everybody else the form simply has no settings button.
  // Settings > Developer can switch the button off for the whole company; the saved setup of each form still applies.
  if (!admin || !dev.on('form_settings')) return null

  return (
    <>
      <button type="button" className={`btn btn-sm vw-btn${open ? ' is-open' : ''}`} aria-haspopup="dialog" aria-expanded={open}
              onClick={() => { setDraft(modes); setList(order); setPlace(placed ?? ownPlace()); setTab('show'); setSearch(''); setOpen(true) }}>
        <IconCog size={14} /> Settings
      </button>
      {drawer}
    </>
  )
}

/** A list's columns cut to its form: a column of a form field drops out while that field is hidden on the form
 *  (form Settings). With `strict`, columns that are not form fields go too, except those named in `extra`. */
export function useFormColumns<T extends { key: string }>(formKey: string, form: FieldDef[], cols: T[], extra: string[] = [], strict = true): T[] {
  const f = useFieldModes(formKey, form)
  const inForm = new Set(form.map((d) => d.key))
  return cols.filter((c) => (inForm.has(c.key) ? f.mode(c.key) !== 'hide' : !strict || extra.includes(c.key)))
}

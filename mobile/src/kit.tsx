/**
 * Mobile UI kit. Every module screen is built from these so the whole app
 * shares one look. Do not restyle per module — add a variant here instead.
 */
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { Icon } from './Icons'
import { useNav } from './nav'
import { Sheet } from './ui'

/* ---------------------------------------------------------------- toast -- */
const ToastCtx = createContext<(msg: string, kind?: 'ok' | 'err') => void>(() => {})
export const useToast = () => useContext(ToastCtx)
export function ToastHost({ children }: { children: ReactNode }) {
  const [t, setT] = useState<{ msg: string; kind: 'ok' | 'err' } | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const show = useCallback((msg: string, kind: 'ok' | 'err' = 'ok') => {
    clearTimeout(timer.current) // a newer message gets its full time on screen
    setT({ msg, kind }); timer.current = setTimeout(() => setT(null), 3200)
  }, [])
  return <ToastCtx.Provider value={show}>{children}{t && <div className={`toast ${t.kind}`}>{t.msg}</div>}</ToastCtx.Provider>
}

/* --------------------------------------------------------------- screen -- */
/** Page header with automatic back button when the screen is not the first in its stack. */
export function Bar({ title, sub, right }: { title: string; sub?: string; right?: ReactNode }) {
  const { depth, pop } = useNav()
  return (
    <header className="top">
      {depth > 1 && <button className="hbtn" onClick={pop} aria-label="Back"><Icon name="back" /></button>}
      <div className="grow"><h1>{title}</h1>{sub && <p>{sub}</p>}</div>
      {right}
    </header>
  )
}
export const IconBtn = ({ icon, label, onClick }: { icon: string; label: string; onClick: () => void }) => (
  <button className="hbtn" onClick={onClick} aria-label={label}><Icon name={icon} /></button>
)
/** Round + button pinned above the tab bar. */
export const Fab = ({ onClick, label = 'Add' }: { onClick: () => void; label?: string }) => (
  <button className="fab" onClick={onClick} aria-label={label}><Icon name="plus" size={26} /></button>
)

/* ----------------------------------------------------------- list bits -- */
export function SearchBar({ value, onChange, onSubmit, placeholder = 'Search', onFilter, filterCount = 0 }:
  { value: string; onChange: (v: string) => void; onSubmit?: () => void; placeholder?: string; onFilter?: () => void; filterCount?: number }) {
  return (
    <form className="searchbar" onSubmit={(e) => { e.preventDefault(); onSubmit?.() }}>
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} enterKeyHint="search" />
      {onFilter && <button type="button" className="filterbtn" onClick={onFilter} aria-label="Filters">Filter{filterCount > 0 && <i>{filterCount}</i>}</button>}
    </form>
  )
}
export function Chips<T extends string>({ options, value, onChange }: { options: { value: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  return <div className="chips">{options.map((o) => <button key={o.value} className={`chip ${o.value === value ? 'on' : ''}`} onClick={() => onChange(o.value)}>{o.label}</button>)}</div>
}
export type Tone = 'good' | 'bad' | 'warn' | 'info' | 'mute'
export const Badge = ({ tone = 'mute', children }: { tone?: Tone; children: ReactNode }) => <span className={`badge2 ${tone}`}>{children}</span>
/** A tappable record card: title line, optional badge, up to a few detail lines. */
export function RecordCard({ title, badge, lines, onClick, foot }: { title: string; badge?: ReactNode; lines?: (ReactNode | null | undefined | false)[]; onClick?: () => void; foot?: ReactNode }) {
  return (
    <div className={`rcard ${onClick ? 'tap' : ''}`} onClick={onClick} role={onClick ? 'button' : undefined}>
      <div className="between"><b className="rtitle">{title}</b>{badge}</div>
      {lines?.filter(Boolean).map((l, i) => <div key={i} className="rline">{l}</div>)}
      {foot}
    </div>
  )
}
export function LoadMore({ shown, total, loading, onMore }: { shown: number; total: number; loading?: boolean; onMore: () => void }) {
  return (
    <div className="loadmore">
      <small className="muted">Showing {shown} of {total}</small>
      {shown < total && <button className="btn sm" disabled={loading} onClick={onMore}>{loading ? 'Loading…' : 'Load more'}</button>}
    </div>
  )
}

/* ------------------------------------------------------------ detail bits -- */
export function Section({ title, children, collapsible, defaultOpen = true, right }: { title: string; children: ReactNode; collapsible?: boolean; defaultOpen?: boolean; right?: ReactNode }) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <section className="sec">
      <div className="sec-head" onClick={collapsible ? () => setOpen(!open) : undefined}>
        <h3>{title}</h3>{right}{collapsible && <span className={`chev ${open ? 'up' : ''}`}>›</span>}
      </div>
      {open && <div className="sec-body">{children}</div>}
    </section>
  )
}
/** Label / value row. Empty values render an em dash so no field silently disappears. */
export function KV({ label, value, href }: { label: string; value: ReactNode; href?: string }) {
  const empty = value === null || value === undefined || value === ''
  return (
    <div className="kv"><span>{label}</span>
      <b>{empty ? '—' : href ? <a href={href}>{value}</a> : value}</b></div>
  )
}
export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { value: T; label: string; count?: number }[]; value: T; onChange: (v: T) => void }) {
  return <div className="tabs2">{tabs.map((t) => <button key={t.value} className={t.value === value ? 'on' : ''} onClick={() => onChange(t.value)}>{t.label}{t.count !== undefined && <i>{t.count}</i>}</button>)}</div>
}
export const ActionBar = ({ children }: { children: ReactNode }) => <div className="actionbar">{children}</div>
export function Btn({ children, onClick, kind = 'default', busy, disabled, icon, href }: { children: ReactNode; onClick?: () => void; kind?: 'default' | 'primary' | 'danger' | 'ghost'; busy?: boolean; disabled?: boolean; icon?: string; href?: string }) {
  const cls = `btn ${kind === 'default' ? '' : kind}`
  if (href) return <a className={cls} href={href}>{icon && <Icon name={icon} size={17} />}{children}</a>
  return <button type="button" className={cls} disabled={busy || disabled} onClick={onClick}>{icon && <Icon name={icon} size={17} />}{busy ? 'Please wait…' : children}</button>
}
export function Confirm({ title, message, confirmLabel = 'Confirm', danger, onConfirm, onClose }: { title: string; message: string; confirmLabel?: string; danger?: boolean; onConfirm: () => Promise<void> | void; onClose: () => void }) {
  const [busy, setBusy] = useState(false)
  return (
    <Sheet title={title} onClose={onClose}>
      <p>{message}</p>
      <div className="two">
        <Btn onClick={onClose}>Cancel</Btn>
        <Btn kind={danger ? 'danger' : 'primary'} busy={busy} onClick={async () => { if (busy) return; setBusy(true); try { await onConfirm() } finally { setBusy(false) } }}>{confirmLabel}</Btn>
      </div>
    </Sheet>
  )
}

/* ---------------------------------------------------------------- forms -- */
interface FieldBase { label: string; required?: boolean; error?: string | null; hint?: string }
const Wrap = ({ label, required, error, hint, children }: FieldBase & { children: ReactNode }) => (
  <label className={`ff ${error ? 'bad' : ''}`}><span className="fl">{label}{required && <em> *</em>}</span>{children}{hint && !error && <small>{hint}</small>}{error && <small className="fe">{error}</small>}</label>
)
export const TextField = ({ value, onChange, type = 'text', placeholder, inputMode, maxLength, ...f }: FieldBase & { value: string; onChange: (v: string) => void; type?: string; placeholder?: string; inputMode?: 'text' | 'numeric' | 'decimal' | 'tel' | 'email'; maxLength?: number }) => (
  <Wrap {...f}><input type={type} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} inputMode={inputMode} maxLength={maxLength} /></Wrap>
)
export const TextArea = ({ value, onChange, rows = 3, placeholder, ...f }: FieldBase & { value: string; onChange: (v: string) => void; rows?: number; placeholder?: string }) => (
  <Wrap {...f}><textarea rows={rows} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} /></Wrap>
)
export const DateField = ({ value, onChange, type = 'date', min, max, ...f }: FieldBase & { value: string; onChange: (v: string) => void; type?: 'date' | 'datetime-local' | 'time'; min?: string; max?: string }) => (
  <Wrap {...f}><input type={type} value={value} min={min} max={max} onChange={(e) => onChange(e.target.value)} /></Wrap>
)
export const SelectField = ({ value, onChange, options, placeholder = 'Select…', ...f }: FieldBase & { value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; placeholder?: string }) => (
  <Wrap {...f}><select value={value} onChange={(e) => onChange(e.target.value)}><option value="">{placeholder}</option>{options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></Wrap>
)
export const CheckField = ({ value, onChange, label }: { value: boolean; onChange: (v: boolean) => void; label: string }) => (
  <label className="check"><input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} /> {label}</label>
)
/**
 * Full-screen form: scrollable body plus a pinned Save / Cancel footer.
 * `onSubmit` should throw (or return a message) on failure; the form shows it.
 */
export function FormScreen({ title, sub, children, onSubmit, submitLabel = 'Save', onDone }: { title: string; sub?: string; children: ReactNode; onSubmit: () => Promise<void>; submitLabel?: string; onDone?: () => void }) {
  const { pop } = useNav()
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const running = useRef(false) // blocks a second tap or keyboard Enter before the first save returns
  async function go() {
    if (running.current) return
    running.current = true
    setBusy(true); setErr(null)
    try { await onSubmit(); toast('Saved'); onDone?.(); pop() }
    catch (e) { setErr(e instanceof Error ? e.message : 'Could not save'); document.querySelector('.layer:not([style*="none"])')?.scrollTo({ top: 0, behavior: 'smooth' }) }
    finally { running.current = false; setBusy(false) }
  }
  return (
    <>
      <Bar title={title} sub={sub} />
      <form className="form" onSubmit={(e) => { e.preventDefault(); void go() }} noValidate>
        {err && <div className="err">{err}</div>}
        {children}
        <div className="formbar">
          <Btn onClick={pop}>Cancel</Btn>
          <Btn kind="primary" busy={busy} onClick={() => void go()}>{submitLabel}</Btn>
        </div>
      </form>
    </>
  )
}
export const FormGroup = ({ title, children }: { title?: string; children: ReactNode }) => <div className="fgroup">{title && <h4>{title}</h4>}{children}</div>
/** Throw if a required value is missing — use in onSubmit before calling the API. */
export function need(cond: unknown, message: string) { if (!cond || (typeof cond === 'string' && !cond.trim())) throw new Error(message) }

/* Confirm-then-run helper for row actions (delete, cancel…). */
export function useAsync() {
  const toast = useToast()
  return useCallback(async (fn: () => Promise<unknown>, okMsg?: string) => {
    try { await fn(); if (okMsg) toast(okMsg); return true } catch (e) { toast(e instanceof Error ? e.message : 'Something went wrong', 'err'); return false }
  }, [toast])
}
export function useDebounced<T>(v: T, ms = 350) { const [d, setD] = useState(v); useEffect(() => { const t = setTimeout(() => setD(v), ms); return () => clearTimeout(t) }, [v, ms]); return d }

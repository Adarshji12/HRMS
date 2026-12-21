import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { errText } from './api'
import { Icon } from './Icons'
import { useNav } from './nav'
import { useBackClose } from './back'

export function useLoad<T>(fn: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const run = useCallback(async () => {
    setLoading(true); setError(null)
    try { setData(await fn()) } catch (e) { setError(errText(e)) } finally { setLoading(false) }
  }, deps)
  useEffect(() => { void run() }, [run])
  return { data, error, loading, reload: run }
}

export const Spinner = () => <div className="center"><span className="spin" /></div>
export const Empty = ({ text }: { text: string }) => <div className="empty">{text}</div>
export const ErrorBox = ({ text, retry }: { text: string; retry?: () => void }) => (
  <div className="err">{text}{retry && <button className="link" onClick={retry}>Retry</button>}</div>
)

export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useBackClose(onClose)
  return (
    <div className="scrim" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head"><b>{title}</b><button className="link" onClick={onClose}>Close</button></div>
        {children}
      </div>
    </div>
  )
}

/** One tidy "Actions" button; every action lives in the popup it opens. Tapping an action closes the popup first. */
export function ActionMenu({ children, label = 'Actions' }: { children: ReactNode; label?: string }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" className="btn primary actions-btn" onClick={() => setOpen(true)}>{label}<span aria-hidden>▾</span></button>
      {open && (
        <Sheet title={label} onClose={() => setOpen(false)}>
          <div className="actionlist" onClick={() => setOpen(false)}>{children}</div>
        </Sheet>
      )}
    </>
  )
}

export function Header({ title, sub, back, right }: { title: string; sub?: string; back?: () => void; right?: ReactNode }) {
  const nav = useNav()
  back = back ?? (nav.depth > 1 ? nav.pop : undefined)
  return (
    <header className="top">
      {back && <button className="hbtn" onClick={back} aria-label="Back"><Icon name="back" /></button>}
      <div className="grow"><h1>{title}</h1>{sub && <p>{sub}</p>}</div>
      {right}
    </header>
  )
}

/** Server amounts are integer paise. */
export const money = (paise: number, cur = 'INR') => {
  try { return new Intl.NumberFormat('en-IN', { style: 'currency', currency: cur || 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(paise / 100) }
  catch { return String(paise / 100) }
}
/** Amounts the CRM sends as rupee strings. */
export const rupees = (v: string | number | null | undefined) =>
  v === null || v === undefined || v === '' ? '—' : new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(v))
/** Server timestamps are UTC; some servers (SQLite) send them without a zone, which must not read as local time. */
export const instant = (s: string) => new Date(/^\d{4}-\d{2}-\d{2}$/.test(s) ? s + 'T00:00:00' : /T.*(?:Z|[+-]\d{2}:?\d{2})$/.test(s) || !s.includes('T') ? s : s + 'Z')
export const fmtDate = (s: string | null | undefined) =>
  s ? instant(s).toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '—'
export const fmtDateTime = (s: string | null | undefined) =>
  s ? instant(s).toLocaleString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true }) : '—'
export const fmtTime = (s: string | null | undefined) =>
  s ? instant(s).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : '—'
export const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
export const days = (milli: number) => { const d = milli / 1000; return `${Number.isInteger(d) ? d : d.toFixed(1)} day${d === 1 ? '' : 's'}` }

export function Tiles({ items }: { items: { label: string; sub?: string; icon: string; tone: string; onClick: () => void }[] }) {
  return (
    <>
      <h2 className="qa">Quick access</h2>
      <div className="tiles">
        {items.map((t) => (
          <button key={t.label} className="tile" onClick={t.onClick}>
            <span className={`tic ${t.tone}`}><Icon name={t.icon} size={22} /></span>
            <span className="tt"><b>{t.label}</b>{t.sub && <small>{t.sub}</small>}</span>
            <span className="tgo">›</span>
          </button>
        ))}
      </div>
    </>
  )
}


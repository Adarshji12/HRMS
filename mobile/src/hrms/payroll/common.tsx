import { useEffect, useRef, useState, type ReactNode } from 'react'
import { fetchBlobUrl, type User } from '../../api'
import { Bar, Btn, useToast } from '../../kit'
import { Empty, ErrorBox, Spinner, money } from '../../ui'
import './payroll.css'

/** /auth/me may carry menu_rights (desktop `granted()` reads it). */
export type PUser = User & { menu_rights?: Record<string, { access?: boolean }> | null }
export const isAdmin = (u: User) => u.role === 'owner' || u.role === 'admin'
export const isTeam = (u: User) => (u.data_scope ? u.data_scope !== 'self' : ['owner', 'admin', 'manager'].includes(u.role))
export const granted = (u: PUser, path: string) => isAdmin(u) || u.menu_rights?.[path]?.access === true

export const label = (v: string) => v.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())
export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

/** Rupee text typed by a person -> integer paise (same rule as the desktop). */
export function toPaise(input: string): number | null {
  const cleaned = input.replace(/[,\s₹]/g, '')
  if (!cleaned || !/^\d*\.?\d*$/.test(cleaned)) return null
  const value = Number(cleaned)
  return Number.isFinite(value) ? Math.round(value * 100) : null
}
export const fyLabel = (y: number) => `FY ${y}-${String(y + 1).slice(-2)}`
export function currentFy() { const n = new Date(); return n.getMonth() + 1 >= 4 ? n.getFullYear() : n.getFullYear() - 1 }

/** Loading / error / empty wrapper for useLoad results. */
export function Async<T>({ q, empty, children }: { q: { data: T | null; error: string | null; loading: boolean; reload: () => void }; empty?: string; children: (d: T) => ReactNode }) {
  if (q.loading && !q.data) return <Spinner />
  if (q.error) return <ErrorBox text={q.error} retry={q.reload} />
  if (!q.data || (Array.isArray(q.data) && q.data.length === 0)) return <Empty text={empty ?? 'Nothing to show'} />
  return <>{children(q.data)}</>
}

export function Tiles2({ items }: { items: { label: string; value: string; meta?: string; tone?: string }[] }) {
  return (
    <div className="pr-tiles">
      {items.map((t) => (
        <div className="pr-tile" key={t.label}><small>{t.label}</small><b className={t.tone ?? ''}>{t.value}</b>{t.meta && <small>{t.meta}</small>}</div>
      ))}
    </div>
  )
}

/** One money line: name (+ detail) on the left, amount on the right. */
export function Line({ name, sub, amount, strong, neg }: { name: string; sub?: string | null; amount: number; strong?: boolean; neg?: boolean }) {
  return (
    <div className={`pr-line ${strong ? 'strong' : ''}`}>
      <div><span>{name}</span>{sub && <small>{sub}</small>}</div>
      <b>{neg ? '−' : ''}{money(amount)}</b>
    </div>
  )
}

export async function fetchText(path: string): Promise<string> {
  const url = await fetchBlobUrl(path)
  try { return await (await fetch(url)).text() } finally { URL.revokeObjectURL(url) }
}
export async function saveFile(path: string, name: string) {
  const url = await fetchBlobUrl(path)
  const a = document.createElement('a')
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

/** Full-screen viewer for a server-rendered HTML document (payslip, Form 16, claim form). */
export function HtmlView({ title, path, fileName }: { title: string; path: string; fileName: string }) {
  const toast = useToast()
  const [html, setHtml] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const frame = useRef<HTMLIFrameElement>(null)
  useEffect(() => { fetchText(path).then(setHtml).catch((e) => setErr(e instanceof Error ? e.message : 'Could not open')) }, [path])
  return (
    <>
      <Bar title={title} />
      <main className="list">
        {err ? <ErrorBox text={err} /> : html === null ? <Spinner /> : (
          <>
            <iframe ref={frame} title={title} srcDoc={html} className="pr-frame" />
            <div className="two">
              <Btn onClick={() => frame.current?.contentWindow?.print()}>Print</Btn>
              <Btn onClick={() => { const b = new Blob([html], { type: 'text/html' }); const u = URL.createObjectURL(b); const a = document.createElement('a'); a.href = u; a.download = fileName; a.click(); setTimeout(() => URL.revokeObjectURL(u), 30_000); toast('Saved') }}>Download</Btn>
            </div>
          </>
        )}
      </main>
    </>
  )
}

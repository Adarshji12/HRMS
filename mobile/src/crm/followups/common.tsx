/** Shared types, helpers and pickers for My Follow-ups and My Visit (both modules use this file). */
import { useEffect, useState, type ReactNode } from 'react'
import { api, fetchBlobUrl, qs, type User } from '../../api'
import { SelectField, useDebounced } from '../../kit'
import { Spinner, useLoad } from '../../ui'
import '../followups.css'
import { saveUrl } from '../../files'

/* ---------------------------------------------------------------- types -- */
export interface Master { id: string; name: string; is_active: boolean }
export interface Country extends Master { dial_code: string | null; mobile_length: number }
export interface Pickable { id: string; name: string; code: string; mobile: string; company: string | null; owner_id?: string | null; manager_id?: string | null }
export interface FollowUp {
  id: string; lead_id: string | null; customer_id: string | null
  subject_name: string | null; subject_mobile: string | null; subject_kind: 'lead' | 'customer'
  owner_id: string | null; owner_name: string | null
  due_at: string; purpose: string | null; notes: string | null
  status: 'pending' | 'done' | 'cancelled'; outcome: string | null
  completed_at: string | null; created_at: string; is_overdue: boolean
}
export interface Visit {
  id: string; visit_no: string; customer_id: string | null; lead_id: string | null
  subject_kind: 'lead' | 'customer'; customer_name: string | null; customer_mobile: string | null
  visit_type_id: string | null; visit_type_name: string | null
  contact_person: string | null; mobile: string | null; address: string | null
  priority: 'low' | 'medium' | 'high' | 'urgent'; purpose: string | null; notes: string | null
  assigned_to: string | null; employee_name: string | null; created_by_name?: string | null
  scheduled_at: string; started_at: string | null; completed_at: string | null
  status: 'scheduled' | 'in_progress' | 'completed' | 'cancelled'
  outcome: string | null; duration_minutes: number | null
  otp_required: boolean; otp_verified: boolean; created_at: string
}

/* -------------------------------------------------------------- helpers -- */
export const parseISO = (iso: string) => new Date(/(?:Z|[+-]\d{2}:?\d{2})$/.test(iso) ? iso : `${iso}Z`)
export const fmtWhen = (iso: string | null | undefined) =>
  iso ? parseISO(iso).toLocaleString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true }) : '—'
export const fmtDay = (iso: string | null | undefined) =>
  iso ? parseISO(iso).toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '—'

export function localToISO(value: string): string | null {
  if (!value) return null
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}
export function isoToLocalInput(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = parseISO(iso)
  if (Number.isNaN(d.getTime())) return ''
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}
/** A local date-time input value for `days` days from now at `hour`:00. */
export function inDays(days: number, hour = 10) {
  const d = new Date(); d.setDate(d.getDate() + days); d.setHours(hour, 0, 0, 0)
  return isoToLocalInput(d.toISOString())
}
export const todayISO = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
export function relativeTime(iso: string) {
  const diff = parseISO(iso).getTime() - Date.now()
  const mins = Math.round(Math.abs(diff) / 60000)
  const t = mins < 60 ? `${mins} min` : mins < 1440 ? `${Math.round(mins / 60)} h` : `${Math.round(mins / 1440)} day${Math.round(mins / 1440) === 1 ? '' : 's'}`
  return diff < 0 ? `${t} ago` : `in ${t}`
}
export function waLink(mobile: string | null | undefined): string | undefined {
  let d = (mobile ?? '').replace(/\D/g, '')
  if (d.startsWith('00')) d = d.slice(2)
  else if (d.length === 11 && d.startsWith('0')) d = d.slice(1)
  if (d.length === 10) d = '91' + d
  return d.length >= 11 ? `https://wa.me/${d}` : undefined
}
export const telLink = (m: string | null | undefined) => (m ? `tel:${m.replace(/[^\d+]/g, '')}` : undefined)
export const onlyDigits = (raw: string, max: number) => raw.replace(/\D/g, '').slice(0, max)
export function nationalDigits(stored: string | null | undefined, dial: string, length: number): string {
  const all = (stored ?? '').replace(/\D/g, '')
  const code = dial.replace(/\D/g, '')
  const rest = code && all.startsWith(code) && all.length > length ? all.slice(code.length) : all
  return rest.length > length ? rest.slice(-length) : rest
}

/** Download an authenticated CSV export. */
export async function downloadCsv(path: string, filename: string) {
  const url = await fetchBlobUrl(path)
  try { await saveUrl(url, filename) } finally { setTimeout(() => URL.revokeObjectURL(url), 30000) }
}

/* ------------------------------------------------------------ the viewer -- */
let mePromise: Promise<User | null> | null = null
export function resetMe() { mePromise = null }
export function useMe() {
  const [me, setMe] = useState<User | null>(null)
  useEffect(() => {
    mePromise ??= api.get<User>('/auth/me').catch(() => { mePromise = null; return null })
    void mePromise.then(setMe)
  }, [])
  return me
}
/** Mirrors the desktop's canAdminister(). */
export const canAdminister = (u: User | null) => u?.role === 'owner' || u?.role === 'admin'

/* -------------------------------------------------------------- pickers -- */
export function useMasters(kind: string) {
  return useLoad(() => api.get<Master[]>(`/crm/masters/${kind}`), [kind])
}
export function MasterField({ kind, value, onChange, label, placeholder, required, hint, guarded }: { kind: string; value: string; onChange: (v: string) => void; label: string; placeholder?: string; required?: boolean; hint?: string; guarded?: boolean }) {
  const { data } = useMasters(kind)
  const opts = (data ?? []).filter((m) => m.id === value || (m.is_active && (!guarded || (m as { can_set?: boolean }).can_set !== false))).map((m) => ({ value: m.id, label: m.name }))
  return <SelectField label={label} value={value} onChange={onChange} options={opts} placeholder={placeholder} required={required} hint={hint} />
}

/** Everyone work can be assigned to. A non-admin's owner is always themselves (ownOnly). */
export function OwnerField({ value, onChange, label = 'Owner', placeholder = 'Select owner', required, ownOnly }: { value: string; onChange: (v: string) => void; label?: string; placeholder?: string; required?: boolean; ownOnly?: boolean }) {
  const me = useMe()
  const { data } = useLoad(() => api.get<{ id: string; full_name: string }[]>('/crm/assignees').catch(() => []), [])
  const self = ownOnly && me && !canAdminister(me) ? me : null
  useEffect(() => { if (self && value !== self.id) onChange(self.id) }, [self?.id, value]) // eslint-disable-line react-hooks/exhaustive-deps
  const opts = self ? [{ value: self.id, label: self.full_name }] : (data ?? []).map((p) => ({ value: p.id, label: p.full_name }))
  return (
    <label className={`ff`}><span className="fl">{label}{required && <em> *</em>}</span>
      <select value={self ? self.id : value} disabled={Boolean(self)} onChange={(e) => onChange(e.target.value)}>
        {!self && <option value="">{placeholder}</option>}
        {opts.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  )
}

/** Type-ahead over leads or customers, searched on the server. */
export function SubjectPicker({ kind, value, onPick, label, required }: { kind: 'lead' | 'customer'; value: Pickable | null; onPick: (p: Pickable | null) => void; label?: string; required?: boolean }) {
  const [text, setText] = useState('')
  const dq = useDebounced(text.trim(), 300)
  const [rows, setRows] = useState<Pickable[]>([])
  const [loading, setLoading] = useState(false)
  useEffect(() => {
    if (dq.length < 2) { setRows([]); return }
    let live = true
    setLoading(true)
    const p = kind === 'lead'
      ? api.get<{ rows: Pickable[] }>(`/crm/leads${qs({ q: dq, page_size: 10 })}`).then((r) => r.rows)
      : api.get<Pickable[]>(`/crm/customers${qs({ q: dq })}`)
    p.then((r) => { if (live) setRows(r.slice(0, 20)) }).catch(() => { if (live) setRows([]) }).finally(() => { if (live) setLoading(false) })
    return () => { live = false }
  }, [dq, kind])
  const word = kind === 'lead' ? 'Lead' : 'Customer'
  return (
    <div className="ff"><span className="fl">{label ?? word}{required !== false && <em> *</em>}</span>
      {value ? (
        <div className="fu-picked">
          <div><b>{value.name}</b><small className="muted block">{value.code} · {value.mobile}{value.company ? ` · ${value.company}` : ''}</small></div>
          <button type="button" className="btn sm" onClick={() => onPick(null)}>Change</button>
        </div>
      ) : (
        <>
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder={`Search a ${kind} by name, mobile or code…`} />
          {dq.length >= 2 && (
            <div className="fu-suggest">
              {loading && <div className="fu-sug-note">Searching…</div>}
              {!loading && rows.length === 0 && <div className="fu-sug-note">Nobody matches “{dq}”. Add them under My {kind === 'lead' ? 'Leads' : 'Customers'} first.</div>}
              {rows.map((r) => (
                <button type="button" key={r.id} className="fu-sug" onClick={() => { onPick(r); setText('') }}>
                  <b>{r.name}</b><small className="muted block">{r.code} · {r.mobile}{r.company ? ` · ${r.company}` : ''}</small>
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  )
}

export function Loading({ children }: { children?: ReactNode }) { return <><Spinner />{children}</> }

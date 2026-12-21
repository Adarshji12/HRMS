import { useEffect, useState } from 'react'
import { api, type User } from '../../api'
import { SelectField } from '../../kit'
import type { Item, Master } from './data'

/* Small cache so the same master list is not fetched for every field that shows it. */
const cache = new Map<string, Promise<unknown>>()
function cached<T>(key: string, fn: () => Promise<T>): Promise<T> {
  let p = cache.get(key) as Promise<T> | undefined
  if (!p) { p = fn(); cache.set(key, p); p.catch(() => cache.delete(key)) }
  return p
}
/** Drop one cached entry (or all of them) so the next reader fetches again. */
export function clearPickerCache(key?: string) { if (key) cache.delete(key); else cache.clear() }
export function useCached<T>(key: string, fn: () => Promise<T>, enabled = true, fallback: T) {
  const [data, setData] = useState<T>(fallback)
  const [loading, setLoading] = useState(enabled)
  useEffect(() => {
    if (!enabled) { setData(fallback); setLoading(false); return }
    let live = true
    setLoading(true)
    cached(key, fn).then((d) => live && setData(d)).catch(() => live && setData(fallback)).finally(() => live && setLoading(false))
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled])
  return { data, loading }
}

export const useMaster = <T extends Master = Master>(kind: string, parentId?: string, enabled = true) =>
  useCached<T[]>(`m:${kind}:${parentId ?? ''}`,
    () => api.get<T[]>(`/crm/masters/${kind}${parentId ? `?parent_id=${parentId}` : ''}`),
    enabled && (parentId === undefined || Boolean(parentId)), [])
export const useAssignees = () =>
  useCached<{ id: string; full_name: string }[]>('assignees', () => api.get<{ id: string; full_name: string }[]>('/crm/assignees').catch(() => []), true, [])
export const useMe = () => useCached<User | null>('me', () => api.get<User>('/auth/me'), true, null)
export const isAdmin = (u: User | null) => u?.role === 'owner' || u?.role === 'admin'
export const useItems = () => useCached<Item[]>('items', () => api.get<Item[]>('/erp/items?active_only=true'), true, [])
export const useTeams = () => useCached<{ id: string; name: string; is_active: boolean }[]>('teams', () => api.get('/org/teams'), true, [])
export const useCustomers = () => useCached<{ id: string; name: string; company: string | null }[]>('customers', () => api.get('/crm/customers'), true, [])

interface F { label: string; value: string; onChange: (v: string) => void; required?: boolean; error?: string | null; hint?: string; placeholder?: string }

/** `guarded` hides lead statuses the viewer may not set (can_set false), keeping the current one. */
export function MasterField({ kind, parentId, activeOnly = true, guarded = false, current, ...f }: F & { kind: string; parentId?: string; activeOnly?: boolean; guarded?: boolean; current?: string | null }) {
  const { data } = useMaster(kind, parentId)
  const keep = (id: string) => id === f.value || (current != null && id === current)
  const opts = data
    .filter((r) => !activeOnly || r.is_active || keep(r.id))
    .filter((r) => !guarded || (r as { can_set?: boolean }).can_set !== false || keep(r.id))
    .map((r) => ({ value: r.id, label: r.name }))
  return <SelectField {...f} options={opts} placeholder={f.placeholder ?? (parentId !== undefined && !parentId ? 'Choose the parent first' : 'Select…')} />
}
export function OwnerField({ placeholder = 'Unassigned', ...f }: F) {
  const { data } = useAssignees()
  return <SelectField {...f} placeholder={placeholder} options={data.map((p) => ({ value: p.id, label: p.full_name }))} />
}
export function ItemField({ onPick, ...f }: F & { onPick?: (i: Item | null) => void }) {
  const { data } = useItems()
  return <SelectField {...f} onChange={(v) => { f.onChange(v); onPick?.(data.find((i) => i.id === v) ?? null) }}
    options={data.map((i) => ({ value: i.id, label: `${i.name} · ${i.code}` }))} />
}
/** Holds the reason's name, as desktop does. */
export function LostReasonField(f: F) {
  const { data } = useMaster('lost-reasons')
  const names = data.filter((r) => r.is_active).map((r) => r.name)
  if (f.value && !names.includes(f.value)) names.push(f.value)
  return <SelectField {...f} options={names.map((n) => ({ value: n, label: n }))} placeholder="Select a reason" />
}

/**
 * Developer switches: company-wide on/off flags set on Settings > Developer.
 *
 * Kept in the company's form settings under the key "developer" (one mode per
 * switch: "show" is on, "hide" is off), so no new server table is needed.
 * Read once and shared by every screen; a missing switch counts as on.
 */
import { useEffect, useState } from 'react'
import { api } from './api'

export type DevFlag = 'form_settings'
type Store = { modes: Record<string, string>; order: string[] }

const PATH = '/org/form-settings/developer'
let current: Store | null = null
let loading: Promise<void> | null = null
const listeners = new Set<() => void>()
const notify = () => listeners.forEach((fn) => fn())

function load() {
  if (!loading) {
    loading = api.get<Store | null>(PATH)
      .then((s) => { current = s ?? { modes: {}, order: [] }; notify() })
      .catch(() => { loading = null })
  }
  return loading
}

export function useDeveloperFlags() {
  const [, bump] = useState(0)
  useEffect(() => {
    const fn = () => bump((n) => n + 1)
    listeners.add(fn)
    void load()
    return () => { listeners.delete(fn) }
  }, [])
  return {
    ready: current !== null,
    on: (flag: DevFlag) => current?.modes?.[flag] !== 'hide',
    set: async (flag: DevFlag, on: boolean) => {
      const before = current
      const next: Store = { modes: { ...(current?.modes ?? {}), [flag]: on ? 'show' : 'hide' }, order: [] }
      current = next
      notify()
      try {
        current = await api.put<Store>(PATH, next)
        notify()
      } catch (err) {
        current = before
        notify()
        throw err
      }
    },
  }
}

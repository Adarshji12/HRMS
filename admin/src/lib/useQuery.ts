import { useCallback, useEffect, useRef, useState } from 'react'

interface QueryState<T> {
  data: T | undefined
  error: string | null
  /**
   * The thrown error itself, so a caller can branch on
   * `ApiError.reason` / `.detail`.
   *
   * `error` stays a string because almost every caller only renders it.
   * But reducing to `.message` here threw away the typed refusal codes the
   * server sends specifically so a page can tell `page_hidden` from a real
   * outage — and a page that cannot tell them apart shows an employee an
   * error for a page they were simply never given.
   */
  cause: unknown
  loading: boolean
  refetching: boolean
  reload: () => void
}

/* Remembered answers, by query key, for this browser tab. Opening a page again shows
   the last answer at once (no spinner) while a fresh copy is fetched quietly behind it.
   Cleared whenever the signed-in person changes (see api.setToken). */
const cache = new Map<string, { data: unknown; json: string }>()

export function clearQueryCache(): void {
  cache.clear()
}

function remember(key: string, data: unknown): unknown {
  let json: string
  try { json = JSON.stringify(data) } catch { return data }
  const was = cache.get(key)
  // Same answer as before: hand back the object already on screen, so effects that
  // copy the data into a form do not run again and wipe what someone is typing.
  if (was && was.json === json) return was.data
  cache.set(key, { data, json })
  return data
}

/**
 * Minimal data hook.
 *
 * `refetching` is separate from `loading` on purpose: on a refetch the caller
 * keeps rendering the previous data at reduced opacity instead of swapping in a
 * skeleton, which avoids the layout jump every polling dashboard otherwise gets.
 */
export function useQuery<T>(
  key: string,
  fetcher: () => Promise<T>,
  options: { pollMs?: number; enabled?: boolean } = {},
): QueryState<T> {
  const { pollMs, enabled = true } = options
  const [data, setData] = useState<T | undefined>(() => (enabled ? cache.get(key)?.data as T | undefined : undefined))
  const [error, setError] = useState<string | null>(null)
  const [cause, setCause] = useState<unknown>(null)
  const [loading, setLoading] = useState(() => enabled && !cache.has(key))
  const [refetching, setRefetching] = useState(false)
  const keyRef = useRef(key)
  keyRef.current = key

  const fetcherRef = useRef(fetcher)
  fetcherRef.current = fetcher
  const hasData = useRef(false)
  // Only the newest request may answer. Without this, a slow response to an
  // older search or filter lands last and overwrites the right one.
  const latest = useRef(0)

  /** `quiet`: a remembered answer is already on screen, so no spinner and no dimming. */
  const run = useCallback(async (quiet = false) => {
    const mine = ++latest.current
    const forKey = keyRef.current
    if (!quiet) {
      if (hasData.current) setRefetching(true)
      else setLoading(true)
    }
    try {
      const result = await fetcherRef.current()
      if (mine !== latest.current) return
      setData(remember(forKey, result) as T)
      setError(null)
      setCause(null)
      hasData.current = true
    } catch (err) {
      if (mine !== latest.current) return
      setError(err instanceof Error ? err.message : String(err))
      setCause(err)
    } finally {
      if (mine === latest.current) {
        setLoading(false)
        setRefetching(false)
      }
    }
  }, [])

  useEffect(() => {
    if (!enabled) return
    const known = cache.get(key)
    if (known) {
      setData(known.data as T)
      setError(null)
      setCause(null)
      setLoading(false)
      hasData.current = true
      void run(true)
      return
    }
    hasData.current = false
    void run()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled])

  // The topbar refresh button asks every mounted query on the page to refetch.
  useEffect(() => {
    if (!enabled) return
    const again = () => void run()
    window.addEventListener('app:refresh', again)
    return () => window.removeEventListener('app:refresh', again)
  }, [enabled, run])

  useEffect(() => {
    if (!enabled || !pollMs) return
    const id = window.setInterval(() => void run(), pollMs)
    return () => window.clearInterval(id)
  }, [enabled, pollMs, run])

  const reload = useCallback(() => run(), [run])
  return { data, error, cause, loading, refetching, reload }
}

const K = { token: 'lrs.token', server: 'lrs.server', slug: 'lrs.slug' }

/** Where the API lives. Entered once on the sign-in screen and remembered. */
/** Baked in at build time with VITE_API_BASE; otherwise the person types it once. In a browser dev session it is empty, i.e. same-origin. */
export const BUILT_IN_SERVER = ((import.meta.env.VITE_API_BASE as string | undefined) ?? '').replace(/\/+$/, '')
export const getServer = () => (BUILT_IN_SERVER || (localStorage.getItem(K.server) ?? '')).replace(/\/+$/, '')
export const setServer = (v: string) => {
  const clean = v.trim().replace(/\/+$/, '')
  localStorage.setItem(K.server, /^https?:\/\//i.test(clean) || !clean ? clean : `https://${clean}`)
}
export const getToken = () => localStorage.getItem(K.token)
export const setToken = (t: string | null) => (t ? localStorage.setItem(K.token, t) : localStorage.removeItem(K.token))
const getSlug = () => localStorage.getItem(K.slug)
export const setSlug = (s: string | null) => (s ? localStorage.setItem(K.slug, s) : localStorage.removeItem(K.slug))

export class ApiError extends Error {
  constructor(public status: number, message: string, public reason?: string, public detail?: Record<string, unknown>) {
    super(message)
  }
}

let onExpired: () => void = () => {}
export const setExpiredHandler = (fn: () => void) => { onExpired = fn }

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers)
  const token = getToken()
  if (token) headers.set('Authorization', `Bearer ${token}`)
  const slug = getSlug()
  if (slug) headers.set('X-Org-Slug', slug)
  if (init.body && !(init.body instanceof FormData)) headers.set('Content-Type', 'application/json')
  let res: Response
  try {
    res = await fetch(`${getServer()}/api/v1${path}`, { ...init, headers })
  } catch {
    throw new ApiError(0, "Can't reach the server. Check the server address and your internet connection.")
  }
  if (res.status === 401 && token) { setToken(null); onExpired(); throw new ApiError(401, 'Session expired. Sign in again.') }
  if (!res.ok) {
    let message = `Request failed (${res.status})`, reason: string | undefined, detail: Record<string, unknown> | undefined
    try {
      const body = await res.json()
      const d = body?.detail
      if (typeof d === 'string') message = d
      else if (Array.isArray(d)) message = d.map((e) => e?.msg).filter(Boolean).join('; ') || message
      else if (d && typeof d === 'object' && typeof d.message === 'string') { message = d.message; reason = d.reason; detail = d }
    } catch { /* keep generic message */ }
    throw new ApiError(res.status, message, reason, detail)
  }
  if (res.status === 204) return undefined as T
  return (await res.json()) as T
}

export const api = {
  get: <T,>(p: string) => request<T>(p),
  post: <T,>(p: string, body?: unknown) => request<T>(p, { method: 'POST', body: JSON.stringify(body ?? {}) }),
  put: <T,>(p: string, body: unknown) => request<T>(p, { method: 'PUT', body: JSON.stringify(body) }),
  patch: <T,>(p: string, body: unknown) => request<T>(p, { method: 'PATCH', body: JSON.stringify(body) }),
  del: <T = void,>(p: string) => request<T>(p, { method: 'DELETE' }),
  /** multipart upload — pass a FormData. */
  upload: <T,>(p: string, form: FormData, method: 'POST' | 'PUT' = 'POST') => request<T>(p, { method, body: form }),
}

/** Fetch an authenticated file (image / PDF / export) and return an object URL you can use in <img>, <a download> or window.open. */
export async function fetchBlobUrl(path: string): Promise<string> {
  const headers = new Headers()
  const token = getToken(); if (token) headers.set('Authorization', `Bearer ${token}`)
  const slug = getSlug(); if (slug) headers.set('X-Org-Slug', slug)
  const res = await fetch(path.startsWith('http') ? path : `${getServer()}/api/v1${path}`, { headers })
  if (!res.ok) throw new ApiError(res.status, `Download failed (${res.status})`)
  return URL.createObjectURL(await res.blob())
}

export const qs = (o: Record<string, string | number | undefined>) => {
  const p = Object.entries(o).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
  return p.length ? `?${p.join('&')}` : ''
}

export interface User {
  id: string; email: string; full_name: string; role: string; data_scope?: string
  can_approve_expenses?: boolean; can_approve_loans?: boolean; can_approve_leave?: boolean
  can_approve_regularization?: boolean; can_approve_timesheets?: boolean
}
export const errText = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong')

/** Open the real desktop page in the system browser, signed in with this session. */
export async function openFull(path: string) {
  const { Browser } = await import('@capacitor/browser')
  const base = getServer() || 'http://localhost:5173'
  const hash = `#mt=${encodeURIComponent(getToken() ?? '')}&org=${encodeURIComponent(getSlug() ?? '')}`
  await Browser.open({ url: `${base}${path}${hash}` })
}

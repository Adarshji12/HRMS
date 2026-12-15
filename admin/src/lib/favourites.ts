import { visibleItems, type NavAccess, type NavItem } from './nav'

/**
 * The home screen's pinned tiles.
 *
 * Two rules shape this whole file.
 *
 * **A favourite is a nav entry, never a string somebody typed.** The catalogue
 * is `visibleItems(access)` — the same list the rail, the breadcrumb and the
 * command palette are built from (D: nav.tsx is the single source of truth).
 * So a page that gets renamed renames its tile, a page that gets deleted loses
 * its tile, and a tile can never point somewhere the signed-in person is not
 * allowed to go.
 *
 * **Only the paths are stored.** Labels and icons are looked up on every read.
 * Storing the label as well would freeze it at the moment somebody pinned it,
 * and the first rename would leave a tile whose caption disagrees with the page
 * it opens.
 *
 * Storage is this browser's `localStorage`, so the choice does not follow
 * anyone to a second machine. That is a deliberate limit rather than an
 * oversight: pinning is a convenience, and putting it on the server costs a
 * column, a migration and an endpoint for something a person re-picks in four
 * clicks. If it should follow them, that is the change to make — not a sync
 * layer on top of this.
 */

const KEY = 'hrdesktimesol.favourites'

/** Eight is two full rows at the widest tile size, and the point where a grid
 *  of shortcuts stops being faster to scan than the rail it shortcuts. */
export const MAX_FAVOURITES = 8

/**
 * What somebody sees before they have chosen anything.
 *
 * Self-service first, in the order an ordinary week touches them, and filtered
 * against access like everything else here — an employee holds none of the
 * administration pages, so a fixed list would open their first morning with
 * three tiles missing. Five, not eight: leaving room in the grid is what makes
 * the empty "+" tile read as an invitation rather than as a gap.
 */
const DEFAULTS = ['/attendance', '/leave', '/timesheets', '/payslips', '/helpdesk']

export interface Favourite {
  to: string
  label: string
  icon: NavItem['icon']
  /** The module it came from — the disambiguator in the picker, where
   *  "Approvals" appears under both Expenses and the top-level inbox. */
  heading?: string
}

/** Every page this person could pin, in rail order. */
export function catalogue(access: NavAccess): Favourite[] {
  const seen = new Set<string>()
  const out: Favourite[] = []
  for (const item of visibleItems(access)) {
    /* `/` is the console root and reads as "Company" in the dashboard module.
       As a tile captioned "Company" pointing at the page you are one click
       from anyway, it is the one entry worth leaving out. */
    if (item.to === '/' || seen.has(item.to)) continue
    seen.add(item.to)
    out.push({ to: item.to, label: item.label, icon: item.icon, heading: item.heading })
  }
  return out
}

/** Pins are kept per person, so two people sharing one browser each see their
 *  own. The old browser-wide key is still read as a fallback for anyone who
 *  pinned before this split. */
function keyFor(userId?: string | null): string {
  return userId ? `${KEY}.${userId}` : KEY
}

function stored(userId?: string | null): string[] | null {
  try {
    const raw = JSON.parse(
      localStorage.getItem(keyFor(userId)) ?? localStorage.getItem(KEY) ?? 'null',
    )
    return Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string') : null
  } catch {
    /* A private window, a cleared profile, or a value some other version of
       this code wrote. None of them is an error worth showing anybody — the
       defaults are a working home screen. */
    return null
  }
}

/**
 * The tiles to draw, resolved against what this person can actually open.
 *
 * `null` from storage means "never chosen", which is not the same as "chosen
 * nothing": the first shows the defaults, the second shows an empty grid, and
 * conflating them would make an emptied grid refill itself on the next visit.
 */
export function readFavourites(access: NavAccess, userId?: string | null): Favourite[] {
  const byPath = new Map(catalogue(access).map((entry) => [entry.to, entry]))
  const paths = stored(userId) ?? DEFAULTS
  return paths
    .map((to) => byPath.get(to))
    .filter((entry): entry is Favourite => entry !== undefined)
    .slice(0, MAX_FAVOURITES)
}

export function writeFavourites(paths: string[], userId?: string | null): void {
  try {
    localStorage.setItem(keyFor(userId), JSON.stringify(paths.slice(0, MAX_FAVOURITES)))
  } catch {
    /* Storage full or blocked. The tiles the caller already put on screen stay
       there for this session; they simply will not survive a reload. */
  }
}

/* ------------------------------------------------------ frequently used --- */

/**
 * "Frequently used": the pages this person actually opens, counted per person
 * in this browser. Every visit is resolved to the nav entry it belongs to (the
 * longest path that matches), so `/people/42` counts towards People. A run of
 * clicks inside one page counts once, not once per row opened.
 *
 * The score fades with time (half-life two weeks), so last month's payroll
 * close stops crowding the grid once the month has moved on.
 */
const USAGE_KEY = 'hrdesktimesol.usage'
const HALF_LIFE_DAYS = 14
/** Never shown as a shortcut: home itself and the console root. */
const NOT_TRACKED = new Set(['/', '/home'])

interface Usage { n: number; at: number }
type UsageMap = Record<string, Usage>

function usageKey(userId: string): string {
  return `${USAGE_KEY}.${userId}`
}

function readUsage(userId: string): { pages: UsageMap; last?: string } {
  try {
    const raw = JSON.parse(localStorage.getItem(usageKey(userId)) ?? 'null')
    if (raw && typeof raw === 'object' && raw.pages && typeof raw.pages === 'object') return raw
  } catch {
    /* Unreadable: start counting again. */
  }
  return { pages: {} }
}

/** The nav entry a path belongs to, or null. */
function owningEntry(path: string, entries: string[]): string | null {
  let best: string | null = null
  for (const to of entries) {
    if (path === to || path.startsWith(`${to}/`)) {
      if (!best || to.length > best.length) best = to
    }
  }
  return best
}

/** Count one visit to `path` for this person. Called on every route change. */
export function recordVisit(userId: string, path: string, access: NavAccess): void {
  const entry = owningEntry(path, catalogue(access).map((item) => item.to))
  const data = readUsage(userId)
  if (!entry || NOT_TRACKED.has(entry)) {
    /* Leaving for home (or anywhere untracked) ends the run, so coming back
       to the same page afterwards is a fresh visit. */
    if (data.last) {
      delete data.last
      try { localStorage.setItem(usageKey(userId), JSON.stringify(data)) } catch { /* ignore */ }
    }
    return
  }
  if (data.last === entry) return
  const now = Date.now()
  const prev = data.pages[entry]
  data.pages[entry] = { n: (prev?.n ?? 0) + 1, at: now }
  data.last = entry
  /* Keep the forty strongest; the tail is pages opened once months ago. */
  const kept = Object.entries(data.pages)
    .sort((a, b) => score(b[1], now) - score(a[1], now))
    .slice(0, 40)
  data.pages = Object.fromEntries(kept)
  try {
    localStorage.setItem(usageKey(userId), JSON.stringify(data))
  } catch {
    /* Storage full or blocked: the shortcut simply is not learned. */
  }
}

function score(u: Usage, now: number): number {
  const days = Math.max(0, (now - u.at) / 86_400_000)
  return u.n * Math.pow(0.5, days / HALF_LIFE_DAYS)
}

/**
 * The pages this person opens most, strongest first, that they can still open
 * and have not already pinned. A page needs at least two visits to count as
 * "frequent" — one visit is a look, not a habit.
 */
export function frequentPages(
  access: NavAccess,
  userId: string | null | undefined,
  exclude: Set<string>,
  limit = 6,
): Favourite[] {
  if (!userId) return []
  const byPath = new Map(catalogue(access).map((entry) => [entry.to, entry]))
  const now = Date.now()
  return Object.entries(readUsage(userId).pages)
    .filter(([to, u]) => u.n >= 2 && byPath.has(to) && !exclude.has(to) && !NOT_TRACKED.has(to))
    .sort((a, b) => score(b[1], now) - score(a[1], now))
    .slice(0, limit)
    .map(([to]) => byPath.get(to) as Favourite)
}

/** Forget this person's learned pages. */
export function clearUsage(userId: string): void {
  try {
    localStorage.removeItem(usageKey(userId))
  } catch {
    /* Nothing to do. */
  }
}

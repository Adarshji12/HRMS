import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import '../styles/orgchart.css'
/* The assign dialog is the picker shell org.css already owns — .hx-backdrop,
   .hx-dialog and its head and foot. Imported rather than re-declared so this
   dialog cannot drift from the four others in the console that use it. */
import '../styles/org.css'
import { api } from '../lib/api'
import { useQuery } from '../lib/useQuery'
import { canAdminister, useAuth } from '../lib/auth'
import type { HierarchyNode } from '../lib/types'
import { Avatar, ErrorNote, Loading } from '../components/ui'
import {
  IconClose,
  IconDownload,
  IconPlus,
  IconSearch,
  IconArrowLeft,
  IconChevronRight,
  IconUsers,
  IconSitemap,
} from '../components/Icons'

/**
 * The reporting chart, one team at a time (see the page component below).
 *
 * **Two ways to do everything.** Dragging a card onto another card, or onto a
 * name in the trail, reassigns a manager. That is invisible to a keyboard and
 * a screen reader, so every drag has a twin in the card's menu and in the
 * Assign dialog.
 *
 * **The chart is the tree the server sent.** Roots are people with no manager;
 * ones with reports are the top level, ones without are listed as Unassigned.
 * No node is hidden, moved or invented.
 *
 * **A refused move is shown, not swallowed.** `/org/assign` rejects a move that
 * would close a loop and says who it refused; that answer is what is shown.
 */

interface HierarchyResponse {
  roots: HierarchyNode[]
  scoped: boolean
}

interface AssignResult {
  updated: number
  rejected: string[]
  message: string
}

/* ------------------------------------------------------------- helpers --- */

interface Flat {
  node: HierarchyNode
  managerId: string | null
  managerName: string | null
}

/** Everyone in the tree, depth-first, with the manager they sit under today. */
function flatten(
  nodes: HierarchyNode[],
  managerId: string | null = null,
  managerName: string | null = null,
): Flat[] {
  return nodes.flatMap((node) => [
    { node, managerId, managerName },
    ...flatten(node.reports, node.id, node.name),
  ])
}

/**
 * id → everyone at or beneath that id.
 *
 * Built once for the whole tree rather than per drag. It is what makes an
 * illegal drop impossible to start: a manager cannot be moved under their own
 * report, and the server refuses it anyway, but a drop target that lights up
 * and then fails is worse than one that never lit.
 */
function subtreeIndex(nodes: HierarchyNode[], into = new Map<string, Set<string>>()): Map<string, Set<string>> {
  for (const node of nodes) {
    subtreeIndex(node.reports, into)
    const ids = new Set<string>([node.id])
    for (const child of node.reports) {
      for (const id of into.get(child.id) ?? []) ids.add(id)
    }
    into.set(node.id, ids)
  }
  return into
}

function matches(node: HierarchyNode, needle: string): boolean {
  if (!needle) return false
  return (
    node.name.toLowerCase().includes(needle) ||
    node.email.toLowerCase().includes(needle) ||
    (node.employee_code ?? '').toLowerCase().includes(needle) ||
    (node.team ?? '').toLowerCase().includes(needle) ||
    (node.designation ?? '').toLowerCase().includes(needle)
  )
}

/** How many ranks deep the tree goes — one for a company of peers. */
function depthOf(nodes: HierarchyNode[]): number {
  return nodes.length ? 1 + Math.max(...nodes.map((node) => depthOf(node.reports))) : 0
}

/** The one line under a name on a card. Title first — it is what the chart is about. */
function caption(node: HierarchyNode): string {
  return node.designation ?? node.team ?? node.department ?? node.email
}

/* ============================================================== the page === */

/**
 * One team at a time.
 *
 * The full tree drawn on connectors stopped working once a company had real
 * numbers: one manager with a hundred and forty reports put them on one row,
 * and the chart became some ninety thousand pixels wide. So the page shows
 * one person and the people who report to them, as a grid that wraps onto new
 * lines instead of running off the side. A card with a team opens that team;
 * the trail above goes back up. Search jumps straight to anybody.
 */
export default function Hierarchy() {
  const { user, organization } = useAuth()
  const { data, error, loading, reload } = useQuery<HierarchyResponse>('hierarchy', () =>
    api.get<HierarchyResponse>('/org/hierarchy'),
  )

  const [query, setQuery] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  const [focusId, setFocusId] = useState<string | null>(null)
  const [highlight, setHighlight] = useState<string | null>(null)
  const [dialog, setDialog] = useState<null | { manager: string | null | undefined; from?: string }>(
    null,
  )
  const [dragging, setDragging] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLDivElement>(null)

  /* Mirrors require_admin on /org/assign. A manager reading their own scoped
     subtree gets the chart and none of the controls. */
  const editable = canAdminister(user) && !data?.scoped

  const everyone = useMemo(() => (data ? flatten(data.roots) : []), [data])
  const subtrees = useMemo(() => (data ? subtreeIndex(data.roots) : new Map()), [data])
  const byId = useMemo(() => new Map(everyone.map((entry) => [entry.node.id, entry])), [everyone])

  /* Roots with reports are the top of the company. Roots without are nobody's
     report and nobody's manager — the people still to be placed. On day one,
     with no reporting lines at all, everybody is simply the top level. */
  const { chartRoots, unassigned } = useMemo(() => {
    const roots = data?.roots ?? []
    const withReports = roots.filter((root) => root.reports.length > 0)
    if (withReports.length === 0) return { chartRoots: roots, unassigned: [] as HierarchyNode[] }
    return {
      chartRoots: withReports,
      unassigned: roots.filter((root) => root.reports.length === 0),
    }
  }, [data])

  // One person at the top and nobody unplaced (a manager's own line, a small
  // company): open on that person instead of a top level of one card.
  const rootFocus = chartRoots.length === 1 && unassigned.length === 0 ? chartRoots[0].id : null
  const currentId = focusId && byId.has(focusId) ? focusId : rootFocus
  const current = currentId ? byId.get(currentId) ?? null : null

  // The trail from the top down to the person on screen.
  const trail = useMemo(() => {
    const out: Flat[] = []
    let at = current
    while (at) {
      out.unshift(at)
      at = at.managerId ? byId.get(at.managerId) ?? null : null
    }
    return out
  }, [current, byId])

  const needle = query.trim().toLowerCase()
  const results = useMemo(
    () => (needle ? everyone.filter((entry) => matches(entry.node, needle)).slice(0, 8) : []),
    [everyone, needle],
  )

  function open(id: string | null) {
    setFocusId(id)
    setHighlight(null)
    bodyRef.current?.scrollTo({ top: 0 })
  }

  /* A search answer opens the team the person sits in and lights their card,
     so they are seen where they belong rather than on their own. */
  function jumpTo(entry: Flat) {
    setFocusId(entry.managerId)
    setHighlight(entry.node.id)
    setQuery('')
    setSearchOpen(false)
  }

  useEffect(() => {
    if (!highlight) return
    const el = bodyRef.current?.querySelector<HTMLElement>(`[data-person="${highlight}"]`)
    el?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    const t = window.setTimeout(() => setHighlight(null), 2600)
    return () => window.clearTimeout(t)
  }, [highlight, currentId])

  useEffect(() => {
    if (!searchOpen) return
    function onDown(event: MouseEvent) {
      if (!searchRef.current?.contains(event.target as Node)) setSearchOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [searchOpen])

  async function assign(userIds: string[], managerId: string | null) {
    if (userIds.length === 0) return
    setBusy(true)
    setFailure(null)
    setNote(null)
    try {
      const result = await api.post<AssignResult>('/org/assign', {
        user_ids: userIds,
        ...(managerId ? { manager_id: managerId } : { clear_manager: true }),
      })
      if (result.rejected.length > 0) setFailure(result.message)
      else setNote(result.message === 'Done.' ? 'Reporting line updated.' : result.message)
      setDialog(null)
      reload()
    } catch (err) {
      setFailure(err instanceof Error ? err.message : 'Could not update the reporting line.')
    } finally {
      setBusy(false)
      setDragging(null)
    }
  }

  /* Built here rather than fetched: there is no org-chart export endpoint, and
     the browser already holds every column. */
  function exportCsv() {
    const escape = (value: string) => `"${value.replace(/"/g, '""')}"`
    const rows = [
      ['Employee code', 'Name', 'Designation', 'Team', 'Department', 'Reports to', 'Total beneath'],
      ...everyone.map((entry) => [
        entry.node.employee_code ?? '',
        entry.node.name,
        entry.node.designation ?? '',
        entry.node.team ?? '',
        entry.node.department ?? '',
        entry.managerName ?? '',
        String(entry.node.headcount - 1),
      ]),
    ]
    const blob = new Blob([rows.map((row) => row.map(escape).join(',')).join('\r\n')], {
      type: 'text/csv;charset=utf-8',
    })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'reporting-hierarchy.csv'
    link.click()
    URL.revokeObjectURL(url)
  }

  if (error) return <ErrorNote>{error}</ErrorNote>
  if (loading || !data) return <Loading />

  const managers = everyone.filter((entry) => entry.node.reports.length > 0)
  const span = managers.length
    ? (managers.reduce((n, entry) => n + entry.node.reports.length, 0) / managers.length)
    : 0
  const kpis = [
    { label: 'People', value: everyone.length, hint: 'In the chart and unassigned', tone: 'brand' },
    { label: 'Managers', value: managers.length, hint: 'With at least one report', tone: 'idle' },
    { label: 'Levels', value: depthOf(chartRoots), hint: 'From the top to the deepest report', tone: 'idle' },
    { label: 'Avg team size', value: span ? span.toFixed(1) : '—', hint: 'Direct reports per manager', tone: 'good' },
    { label: 'Unassigned', value: unassigned.length, hint: unassigned.length ? 'Need a manager' : 'Everyone is placed', tone: unassigned.length ? 'warn' : 'good' },
  ]

  // Within a team, people who lead a team of their own come first.
  const team = current
    ? [...current.node.reports].sort((a, b) => Number(b.reports.length > 0) - Number(a.reports.length > 0))
    : []

  const cardProps = {
    editable,
    busy,
    dragging,
    subtrees,
    onDragPerson: setDragging,
    onDrop: (personId: string, managerId: string | null) => void assign([personId], managerId),
    onAssign: (node: HierarchyNode) => setDialog({ manager: undefined, from: node.id }),
    onDetach: (node: HierarchyNode) => void assign([node.id], null),
    onOpen: (node: HierarchyNode) => open(node.id),
  }

  return (
    <div className="hier">
      <div className="hier-kpis" role="group" aria-label="Hierarchy summary">
        {kpis.map((kpi) => (
          <div key={kpi.label} className={`hier-kpi tone-${kpi.tone}`}>
            <span className="hier-kpi-label"><span className="hier-kpi-dot" aria-hidden />{kpi.label}</span>
            <span className="hier-kpi-value">{kpi.value}</span>
            <span className="hier-kpi-hint">{kpi.hint}</span>
          </div>
        ))}
      </div>

      {data.scoped && (
        <div className="notice" style={{ marginBottom: 10 }}>
          You are seeing your own reporting line. Administrators see the whole company.
        </div>
      )}
      {note && (
        <div className="notice notice-ok" style={{ marginBottom: 10 }} role="status">
          {note}
        </div>
      )}
      {failure && (
        <div style={{ marginBottom: 10 }}>
          <ErrorNote>{failure}</ErrorNote>
        </div>
      )}

      <section className="card hier-stage ht-stage">
        <div className="hier-toolbar ht-toolbar">
          <div className="ht-search" ref={searchRef}>
            <label className="hier-search">
              <IconSearch size={15} />
              <input
                type="search"
                placeholder="Search name, employee ID, designation…"
                value={query}
                autoComplete="off"
                onChange={(event) => { setQuery(event.target.value); setSearchOpen(true) }}
                onFocus={() => setSearchOpen(true)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && results[0]) jumpTo(results[0])
                  if (event.key === 'Escape') setSearchOpen(false)
                }}
                aria-label="Search people"
              />
            </label>
            {searchOpen && needle && (
              <div className="ht-results" role="listbox">
                {results.length === 0 && <div className="ht-result-empty">No one matches “{query.trim()}”.</div>}
                {results.map((entry) => (
                  <button key={entry.node.id} type="button" role="option" className="ht-result" onClick={() => jumpTo(entry)}>
                    <Avatar name={entry.node.name} />
                    <span className="ht-result-text">
                      <b>{entry.node.name}</b>
                      <span>
                        {[entry.node.designation, entry.node.employee_code].filter(Boolean).join(' · ') || entry.node.email}
                        {entry.managerName ? ` · reports to ${entry.managerName}` : ''}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="hier-tools">
            <button aria-label="Export" className="btn" onClick={exportCsv} title="Download the whole chart as CSV">
              <IconDownload size={15} />
            </button>
            {editable && (
              <>
                <button className="btn" onClick={() => setDialog({ manager: undefined, from: '' })}>
                  Mass transfer
                </button>
                <button className="btn btn-primary" onClick={() => setDialog({ manager: undefined })}>
                  <IconPlus size={15} /> Assign manager
                </button>
              </>
            )}
          </div>
        </div>

        {/* The way back up. Each step is also a drop target: drop a card on a
            name to move that person under them, on "Company" to the top level. */}
        <nav className="ht-trail" aria-label="Reporting line">
          {!rootFocus && (
            <Crumb label="Company" active={!current} onClick={() => open(null)}
                   dropTo={null} {...cardProps} />
          )}
          {trail.map((entry, i) => (
            <span key={entry.node.id} className="ht-trail-step">
              {(i > 0 || !rootFocus) && <IconChevronRight size={13} className="ht-trail-sep" />}
              <Crumb label={entry.node.name} active={i === trail.length - 1} onClick={() => open(entry.node.id)}
                     dropTo={entry.node.id} {...cardProps} />
            </span>
          ))}
          {current && (current.managerId || !rootFocus) && (
            <button type="button" className="btn btn-sm ht-up" onClick={() => open(current.managerId)}>
              <IconArrowLeft size={13} /> Up one level
            </button>
          )}
        </nav>

        <div className="ht-body" ref={bodyRef}>
          {chartRoots.length === 0 ? (
            <p className="empty">No employees yet. Add people first and they appear here.</p>
          ) : (
            <OrgTree
              top={current?.node ?? null}
              companyName={organization?.name ?? 'Company'}
              people={current ? team : chartRoots}
              managerName={current?.managerName ?? null}
              onManager={current?.managerId ? () => open(current.managerId) : undefined}
              highlight={highlight}
              actions={cardProps}
            />
          )}
          {!current && unassigned.length > 0 && (
            <div className="tc-unassigned">
              <h3 className="ht-heading ht-heading-warn">Unassigned <span>{unassigned.length}</span><em>No manager and no team yet</em></h3>
              <div className="tc-unassigned-row">
                {unassigned.map((node) => (
                  <TreeBox key={node.id} node={node} level={3} hit={highlight === node.id} {...cardProps} />
                ))}
              </div>
            </div>
          )}
        </div>
      </section>

      {dialog && (
        <AssignDialog
          everyone={everyone}
          subtrees={subtrees}
          busy={busy}
          initialManager={dialog.manager}
          initialPerson={dialog.from}
          onCancel={() => setDialog(null)}
          onApply={(ids, managerId) => void assign(ids, managerId)}
        />
      )}
    </div>
  )
}

/* ---------------------------------------------------------------- tree ---- */

/** How many of a person's own reports are drawn under their box before "+N more". */
const KIDS_SHOWN = 4
/** Room between a row of boxes and the line above it. */
const BUS = 18
/** Up to this many direct reports the whole team is drawn as a chart. */
const CHART_UP_TO = 7

/**
 * One manager and two levels beneath, drawn as a chart: the manager on top,
 * their direct reports on a line below, and each report's own people listed
 * under them. A big team wraps onto more lines rather than running sideways;
 * those lines hang off a rail at the left. The connectors are measured from
 * the laid-out boxes and drawn as one SVG, so they follow the wrap exactly.
 */
function OrgTree({ top, companyName, people, managerName, onManager, highlight, actions }: {
  top: HierarchyNode | null
  companyName: string
  people: HierarchyNode[]
  managerName: string | null
  onManager?: () => void
  highlight: string | null
  actions: CardActions
}) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const topRef = useRef<HTMLDivElement>(null)
  const [paths, setPaths] = useState<string[]>([])
  const drop = useDropTarget(actions, null)

  /* A small team is drawn whole. A big one is split so it stays readable: the
     people who lead a team of their own stay on the chart, with lines, and
     everybody else is listed once, A to Z, in one "Team members" box. */
  const big = people.length > CHART_UP_TO
  const leads = big ? people.filter((p) => p.reports.length > 0) : people
  const members = big
    ? people.filter((p) => p.reports.length === 0).sort((a, b) => a.name.localeCompare(b.name))
    : []
  const [memberQ, setMemberQ] = useState('')
  const mq = memberQ.trim().toLowerCase()
  const shownMembers = mq ? members.filter((m) => matches(m, mq)) : members
  useEffect(() => setMemberQ(''), [top])

  useLayoutEffect(() => {
    const wrap = wrapRef.current
    if (!wrap) return
    const draw = () => {
      const base = wrap.getBoundingClientRect()
      const head = topRef.current?.getBoundingClientRect()
      const boxes = [...wrap.querySelectorAll<HTMLElement>('[data-l2]')].map((el) => el.getBoundingClientRect())
      if (!head || boxes.length === 0) { setPaths([]); return }
      const lines = new Map<number, DOMRect[]>()
      for (const r of boxes) {
        const key = Math.round(r.top)
        lines.set(key, [...(lines.get(key) ?? []), r])
      }
      const rows = [...lines.entries()].sort((a, b) => a[0] - b[0]).map(([, r]) => r)
      const x = (r: DOMRect) => Math.round(r.left + r.width / 2 - base.left) + 0.5
      const headX = Math.round(head.left + head.width / 2 - base.left) + 0.5
      const headY = Math.round(head.bottom - base.top)
      const rail = Math.round(Math.min(...boxes.map((r) => r.left)) - base.left) - 14.5
      const out: string[] = []
      const buses = rows.map((row) => Math.round(row[0].top - base.top) - BUS + 0.5)
      out.push(`M${headX},${headY} V${buses[0]}`)
      rows.forEach((row, i) => {
        const xs = row.map(x)
        const from = rows.length > 1 ? Math.min(rail, ...xs) : Math.min(headX, ...xs)
        const to = Math.max(i === 0 ? headX : -Infinity, ...xs)
        out.push(`M${from},${buses[i]} H${to}`)
        for (const cx of xs) out.push(`M${cx},${buses[i]} V${buses[i] + BUS}`)
      })
      if (rows.length > 1) out.push(`M${rail},${buses[0]} V${buses[buses.length - 1]}`)
      setPaths(out)
    }
    draw()
    const ro = new ResizeObserver(draw)
    ro.observe(wrap)
    return () => ro.disconnect()
  }, [top, people, memberQ])

  const direct = top ? top.reports.length : people.length
  const total = top ? top.headcount - 1 : people.reduce((n, p) => n + p.headcount, 0)


  return (
    <div className="tc" ref={wrapRef}>
      <svg className="tc-lines" aria-hidden="true">
        {paths.map((d, i) => <path key={i} d={d} />)}
      </svg>

      <div className="tc-head" ref={topRef}>
        {top ? (
          <TreeBox node={top} level={1} hit={highlight === top.id} {...actions}
                   meta={<>
                     <span className="tc-stat"><b>{direct}</b> direct</span>
                     <span className="tc-stat"><b>{total}</b> in total</span>
                     {managerName && onManager && (
                       <span className="tc-up">Reports to <button type="button" className="ht-link" onClick={onManager}>{managerName}</button></span>
                     )}
                   </>} />
        ) : (
          <div className={`tc-box tc-l1 tc-company${drop.over ? ' is-target' : ''}`} {...drop.handlers}>
            <span className="tc-avatar tc-avatar-org"><IconSitemap size={20} /></span>
            <span className="tc-name">{companyName}</span>
            <span className="tc-role">Organisation</span>
            <span className="tc-meta">
              <span className="tc-stat"><b>{direct}</b> at the top</span>
              <span className="tc-stat"><b>{total}</b> in total</span>
            </span>
          </div>
        )}
      </div>

      {people.length === 0 ? (
        <p className="ht-empty tc-none">Nobody reports to {top?.name ?? 'anyone'} yet.</p>
      ) : (
        <div className="tc-row">
          {leads.map((node) => {
            const kids = node.reports
            const more = kids.length - KIDS_SHOWN
            return (
              <div key={node.id} className="tc-col">
                <div data-l2>
                  <TreeBox node={node} level={2} hit={highlight === node.id} {...actions} />
                </div>
                {kids.length > 0 && (
                  <div className="tc-kids">
                    {kids.slice(0, KIDS_SHOWN).map((kid) => (
                      <TreeBox key={kid.id} node={kid} level={3} hit={highlight === kid.id} {...actions} />
                    ))}
                    {more > 0 && (
                      <button type="button" className="tc-more" onClick={() => actions.onOpen(node)}>
                        +{more} more
                      </button>
                    )}
                  </div>
                )}
              </div>
            )
          })}

          {members.length > 0 && (
            <div className="tc-members">
              <div className="tc-members-head" data-l2>
                <span className="tc-members-title">
                  {leads.length > 0 ? 'Other team members' : 'Team members'} <b>{members.length}</b>
                </span>
                <span className="tc-members-sub">Report directly to {top?.name ?? 'the company'}</span>
                {members.length > 12 && (
                  <label className="tc-members-search">
                    <IconSearch size={13} />
                    <input type="search" value={memberQ} onChange={(e) => setMemberQ(e.target.value)}
                           placeholder="Find in this team…" autoComplete="off" aria-label="Find in this team" />
                  </label>
                )}
              </div>
              {shownMembers.length === 0 ? (
                <p className="ht-empty">No one in this team matches “{memberQ.trim()}”.</p>
              ) : (
                <div className="tc-members-grid">
                  {shownMembers.map((node) => (
                    <TreeBox key={node.id} node={node} level={3} hit={highlight === node.id} {...actions} />
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

/* --------------------------------------------------------------- cards ---- */

interface CardActions {
  editable: boolean
  busy: boolean
  dragging: string | null
  subtrees: Map<string, Set<string>>
  onDragPerson: (id: string | null) => void
  onDrop: (personId: string, managerId: string | null) => void
  onAssign: (node: HierarchyNode) => void
  onDetach: (node: HierarchyNode) => void
  onOpen: (node: HierarchyNode) => void
}

/* A drop is refused before it happens rather than after: moving a manager
   under one of their own reports would close a loop, and a target that lights
   up and then fails teaches the wrong thing about what the chart allows. */
function dropAllowed(a: CardActions, targetId: string | null): boolean {
  if (!a.editable || a.dragging === null || a.dragging === targetId) return false
  if (targetId === null) return true
  return !(a.subtrees.get(a.dragging)?.has(targetId) ?? false)
}

function useDropTarget(a: CardActions, targetId: string | null) {
  const [over, setOver] = useState(false)
  const allowed = dropAllowed(a, targetId)
  return {
    over: over && allowed,
    handlers: {
      onDragOver: (event: React.DragEvent) => {
        if (!allowed) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'move'
        setOver(true)
      },
      onDragLeave: () => setOver(false),
      onDrop: (event: React.DragEvent) => {
        setOver(false)
        if (!allowed) return
        event.preventDefault()
        const personId = event.dataTransfer.getData('text/plain')
        if (personId && personId !== targetId) a.onDrop(personId, targetId)
      },
    },
  }
}

function Crumb({ label, active, onClick, dropTo, ...a }: CardActions & {
  label: string
  active: boolean
  onClick: () => void
  dropTo: string | null
}) {
  const drop = useDropTarget(a, dropTo)
  return (
    <button type="button" className={`ht-crumb${active ? ' is-on' : ''}${drop.over ? ' is-target' : ''}`}
            onClick={onClick} aria-current={active ? 'page' : undefined} {...drop.handlers}>
      {label}
    </button>
  )
}

function TreeBox({ node, hit, level, meta, ...a }: CardActions & {
  node: HierarchyNode
  hit: boolean
  /** 1 the person on top, 2 their direct reports, 3 the people under those. */
  level: 1 | 2 | 3
  meta?: ReactNode
}) {
  const [menu, setMenu] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)
  const drop = useDropTarget(a, node.id)
  const direct = node.reports.length
  const total = node.headcount - 1
  const opens = level !== 1 && direct > 0

  useEffect(() => {
    if (!menu) return
    function onDown(event: MouseEvent) {
      if (!wrapRef.current?.contains(event.target as Node)) setMenu(false)
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') setMenu(false)
    }
    document.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [menu])

  // Clicks on the name, the team chip or the menu do their own thing.
  const fromControl = (event: React.SyntheticEvent) =>
    (event.target as HTMLElement).closest('a, button') !== null

  return (
    <div
      ref={wrapRef}
      data-person={node.id}
      className={
        `tc-box tc-l${level}` +
        (opens ? ' is-openable' : '') +
        (hit ? ' is-hit' : '') +
        (drop.over ? ' is-target' : '') +
        (a.dragging === node.id ? ' is-dragging' : '') +
        (node.is_active ? '' : ' is-inactive') +
        (menu ? ' is-menu' : '')
      }
      draggable={a.editable && level !== 1}
      onDragStart={(event) => {
        a.onDragPerson(node.id)
        event.dataTransfer.setData('text/plain', node.id)
        event.dataTransfer.effectAllowed = 'move'
      }}
      onDragEnd={() => a.onDragPerson(null)}
      {...drop.handlers}
      onClick={(event) => { if (opens && !fromControl(event)) a.onOpen(node) }}
      onKeyDown={(event) => { if (opens && event.key === 'Enter' && !fromControl(event)) a.onOpen(node) }}
      tabIndex={opens ? 0 : undefined}
      role={opens ? 'button' : undefined}
      aria-label={opens ? `Open ${node.name}'s team` : undefined}
      title={opens ? `Open ${node.name}'s team` : undefined}
    >
      <span className="tc-avatar"><Avatar name={node.name} /></span>
      <Link to={`/people/${node.id}`} className="tc-name" title={`${node.name} — open profile`}>{node.name}</Link>
      <span className="tc-role" title={caption(node)}>{caption(node)}</span>
      {level !== 3 && (node.department || node.employee_code || opens) && (
        <span className="tc-tags">
          {/* Team boxes are narrow: the department stays on the top box and the profile. */}
          {level === 1 && node.department && node.department !== caption(node) && <span className="ht-tag" title={node.department}>{node.department}</span>}
          {node.employee_code && <span className="ht-tag ht-tag-code">{node.employee_code}</span>}
          {/* On a team box the team chip shares the tag line: one line less per box. */}
          {opens && level === 2 && (
            <button type="button" className="tc-team" onClick={() => a.onOpen(node)} title={`${direct} direct, ${total} in total — open the team`}>
              <IconUsers size={11} /> {direct}{total > direct ? <em>/{total}</em> : null}
            </button>
          )}
        </span>
      )}
      {meta && <span className="tc-meta">{meta}</span>}
      {opens && level === 3 && (
        <button type="button" className="tc-team" onClick={() => a.onOpen(node)} title={`${direct} direct, ${total} in total — open the team`}>
          <IconUsers size={12} /> {direct}{total > direct ? <em>/{total}</em> : null}
        </button>
      )}
      {!node.is_active && <span className="ht-flag">Inactive</span>}

      {a.editable && (
        <>
          <button
            type="button"
            className="oc-menu-btn tc-menu-btn"
            onClick={() => setMenu((v) => !v)}
            aria-expanded={menu}
            aria-label={`Actions for ${node.name}`}
            disabled={a.busy}
          >
            <span aria-hidden="true">⋮</span>
          </button>
          {menu && (
            <div className="oc-menu tc-menu" role="menu">
              {opens && (
                <button role="menuitem" type="button" onClick={() => { setMenu(false); a.onOpen(node) }}>
                  View team
                </button>
              )}
              <button role="menuitem" type="button" onClick={() => { setMenu(false); a.onAssign(node) }}>
                Change manager…
              </button>
              <button role="menuitem" type="button" onClick={() => { setMenu(false); a.onDetach(node) }}>
                Move to top level
              </button>
              <Link role="menuitem" to={`/people/${node.id}`} onClick={() => setMenu(false)}>
                Open profile
              </Link>
            </div>
          )}
        </>
      )}
    </div>
  )
}

/* -------------------------------------------------------------- dialog ---- */

/**
 * One dialog behind all three toolbar buttons.
 *
 * They are the same operation with different halves filled in — move these
 * people under that manager — and three dialogs would be three places to fix
 * the cycle rule. "Assign manager" opens it empty, "Assign top-level manager"
 * opens it with the manager already set to nobody, and "Mass transfer" opens it
 * with a source filter so a whole team can be checked in one go.
 */
function AssignDialog({
  everyone,
  subtrees,
  busy,
  initialManager,
  initialPerson,
  onCancel,
  onApply,
}: {
  everyone: Flat[]
  subtrees: Map<string, Set<string>>
  busy: boolean
  /** `null` pre-selects "nobody"; `undefined` leaves the manager unchosen. */
  initialManager: string | null | undefined
  initialPerson?: string
  onCancel: () => void
  onApply: (ids: string[], managerId: string | null) => void
}) {
  const [picked, setPicked] = useState<Set<string>>(
    () => new Set(initialPerson ? [initialPerson] : []),
  )
  const [manager, setManager] = useState<string | null | undefined>(initialManager)
  const [peopleQuery, setPeopleQuery] = useState('')
  const [managerQuery, setManagerQuery] = useState('')
  /* The source filter only exists in the mass-transfer entry point, which is
     the one that opens with `from` set to the empty string — "a selection is
     coming, but not this one person". */
  const [source, setSource] = useState('')
  const massTransfer = initialPerson === ''

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') onCancel()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onCancel])

  const managers = useMemo(
    () => [...everyone].sort((a, b) => a.node.name.localeCompare(b.node.name)),
    [everyone],
  )

  /* Anybody at or beneath a checked person cannot be the new manager — that is
     the cycle rule, applied to the whole selection at once rather than one name
     at a time, so the list never offers a choice that would be half-rejected. */
  const blocked = useMemo(() => {
    const ids = new Set<string>()
    for (const id of picked) {
      for (const descendant of subtrees.get(id) ?? [id]) ids.add(descendant)
    }
    return ids
  }, [picked, subtrees])

  const peopleNeedle = peopleQuery.trim().toLowerCase()
  const managerNeedle = managerQuery.trim().toLowerCase()

  const people = everyone
    .filter((entry) => !massTransfer || !source || entry.managerId === source)
    .filter((entry) => !peopleNeedle || matches(entry.node, peopleNeedle))

  const chosenManager = manager ? everyone.find((e) => e.node.id === manager)?.node : undefined
  const ready = picked.size > 0 && manager !== undefined

  function toggle(id: string) {
    setPicked((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  return (
    <div className="hx-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onCancel()}>
      <div className="hx-dialog asg-dialog" role="dialog" aria-modal="true" aria-label="Assign manager">
        <div className="hx-dialog-head asg-head">
          <div>
            <h2 className="hx-dialog-title">
              {massTransfer ? 'Mass transfer' : 'Assign manager'}
            </h2>
            <p className="asg-sub">
              {massTransfer
                ? 'Pick a manager whose reports are moving, choose which of them, then choose where they go.'
                : 'Choose who moves, then who they report to.'}
            </p>
          </div>
          <button className="icon-btn" onClick={onCancel} aria-label="Close">
            <IconClose size={16} />
          </button>
        </div>

        <div className="asg-panes">
          <div className="asg-pane">
            <div className="asg-pane-head">
              <span className="asg-pane-title">Who moves</span>
              <span className="asg-pane-count">{picked.size} selected</span>
            </div>

            {massTransfer && (
              <select
                className="asg-source"
                value={source}
                onChange={(event) => {
                  setSource(event.target.value)
                  setPicked(new Set())
                }}
                aria-label="Currently reporting to"
              >
                <option value="">Anyone</option>
                {managers
                  .filter((entry) => entry.node.reports.length > 0)
                  .map((entry) => (
                    <option key={entry.node.id} value={entry.node.id}>
                      Reports of {entry.node.name}
                    </option>
                  ))}
              </select>
            )}

            <input
              type="search"
              className="asg-search"
              placeholder="Search people…"
              value={peopleQuery}
              onChange={(event) => setPeopleQuery(event.target.value)}
              aria-label="Search people to move"
            />

            <div className="asg-list">
              {people.length === 0 && <p className="asg-empty">Nobody matches that.</p>}
              {people.map((entry) => (
                <label className="asg-row" key={entry.node.id}>
                  <input
                    type="checkbox"
                    checked={picked.has(entry.node.id)}
                    onChange={() => toggle(entry.node.id)}
                  />
                  <Avatar name={entry.node.name} small />
                  <span className="asg-row-body">
                    <span className="asg-row-name">{entry.node.name}</span>
                    <span className="asg-row-meta">
                      {caption(entry.node)}
                      {entry.managerName ? ` · reports to ${entry.managerName}` : ' · no manager'}
                    </span>
                  </span>
                </label>
              ))}
            </div>
          </div>

          <div className="asg-pane">
            <div className="asg-pane-head">
              <span className="asg-pane-title">New manager</span>
            </div>

            <input
              type="search"
              className="asg-search"
              placeholder="Search managers…"
              value={managerQuery}
              onChange={(event) => setManagerQuery(event.target.value)}
              aria-label="Search for the new manager"
            />

            <div className="asg-list">
              {/* Separated from the names rather than sorted in among them:
                  "nobody" is a different kind of answer, and in a list of forty
                  people it would be missed. */}
              <label className={`asg-row asg-row-clear${manager === null ? ' is-on' : ''}`}>
                <input
                  type="radio"
                  name="asg-manager"
                  checked={manager === null}
                  onChange={() => setManager(null)}
                />
                <span className="asg-row-body">
                  <span className="asg-row-name">Nobody — top level</span>
                  <span className="asg-row-meta">They stop reporting to anyone.</span>
                </span>
              </label>

              {managers
                .filter((entry) => !managerNeedle || matches(entry.node, managerNeedle))
                .map((entry) => {
                  const off = blocked.has(entry.node.id)
                  return (
                    <label
                      className={`asg-row${manager === entry.node.id ? ' is-on' : ''}`}
                      key={entry.node.id}
                    >
                      <input
                        type="radio"
                        name="asg-manager"
                        checked={manager === entry.node.id}
                        disabled={off}
                        onChange={() => setManager(entry.node.id)}
                      />
                      <Avatar name={entry.node.name} small />
                      <span className="asg-row-body">
                        <span className="asg-row-name">{entry.node.name}</span>
                        <span className="asg-row-meta">
                          {off
                            ? 'In the selection, or beneath it — that would loop.'
                            : caption(entry.node)}
                        </span>
                      </span>
                    </label>
                  )
                })}
            </div>
          </div>
        </div>

        <div className="hx-dialog-foot asg-foot">
          <p className="asg-summary">
            {picked.size === 0
              ? 'Nobody selected yet.'
              : manager === undefined
                ? `${picked.size} selected — choose a manager.`
                : manager === null
                  ? `Move ${picked.size} to the top level.`
                  : `Move ${picked.size} under ${chosenManager?.name}.`}
          </p>
          <button className="btn" onClick={onCancel}>
            Cancel
          </button>
          <button
            className="btn btn-primary"
            disabled={!ready || busy}
            onClick={() => onApply([...picked], manager ?? null)}
          >
            {busy ? 'Applying…' : 'Apply'}
          </button>
        </div>
      </div>
    </div>
  )
}

import { useMemo, useState } from 'react'
import type { User } from '../api'
import { errText } from '../api'
import { Sheet } from '../ui'
import { Badge, Bar, Btn, Chips, IconBtn, RecordCard, SearchBar, Tabs, useToast } from '../kit'
import { useNav } from '../nav'
import { Empty, ErrorBox, Spinner, useLoad } from '../ui'
import Detail from './Detail'
import { ERP_LABEL, rupeeStr, LANE_LABEL, LANE_ORDER, accessFor, ageTone, decide, instantMs, loadHistory, loadPending, waited, when, type Item, type Lane } from './model'
import './approvals.css'

type Sort = 'oldest' | 'newest' | 'person'
const EMPTY: { items: Item[]; errors: string[] } = { items: [], errors: [] }

export default function Approvals({ user }: { user: User }) {
  const { push } = useNav()
  const toast = useToast()
  const acc = useMemo(() => accessFor(user), [user])
  const [tab, setTab] = useState<'pending' | 'history'>('pending')
  const [lane, setLane] = useState<Lane | 'all'>('all')
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState<Sort>('oldest')
  const [selecting, setSelecting] = useState(false)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [failures, setFailures] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [filterOpen, setFilterOpen] = useState(false)
  const [histOn, setHistOn] = useState(false)

  const pend = useLoad(() => (acc.lanes.size ? loadPending(user, acc) : Promise.resolve(EMPTY)), [user.id])
  const hist = useLoad(() => (histOn && acc.lanes.size ? loadHistory(user, acc) : Promise.resolve(EMPTY)), [user.id, histOn])

  const refresh = () => { setPicked(new Set()); setFailures({}); void pend.reload(); if (histOn) void hist.reload() }
  const cur = tab === 'pending' ? pend : hist
  const all = cur.data?.items ?? []
  const pendingAll = pend.data?.items ?? []
  const counts = useMemo(() => {
    const c: Partial<Record<Lane, number>> = {}
    for (const i of pendingAll) c[i.lane] = (c[i.lane] ?? 0) + 1
    return c
  }, [pendingAll])

  const needle = search.trim().toLowerCase()
  const visible = useMemo(() => {
    const rows = all.filter((i) => (lane === 'all' || i.lane === lane)
      && (!needle || [i.who, LANE_LABEL[i.lane], i.title, ...i.lines].some((v) => v.toLowerCase().includes(needle))))
    const at = (i: Item) => { const m = instantMs(tab === 'history' && i.decidedAt ? i.decidedAt : i.at); return Number.isNaN(m) ? Number.POSITIVE_INFINITY : m }
    if (sort === 'person') return [...rows].sort((a, b) => a.who.localeCompare(b.who) || at(a) - at(b))
    // History reads newest decision first by default.
    const asc = tab === 'history' ? sort === 'oldest' ? false : true : sort === 'oldest'
    return [...rows].sort((a, b) => (asc ? at(a) - at(b) : at(b) - at(a)))
  }, [all, lane, needle, sort, tab])

  const selectable = visible.filter((i) => tab === 'pending' && i.canDecide && i.bulk)
  const chosen = selectable.filter((i) => picked.has(i.key))

  async function approveChosen() {
    setBusy(true)
    let ok = 0
    const bad: Record<string, string> = {}
    // One at a time: each module debits, freezes or notifies on its own.
    for (const i of chosen) {
      try { await decide(i, true, ''); ok++ } catch (e) { bad[i.key] = errText(e) }
    }
    setFailures(bad); setPicked(new Set()); setBusy(false)
    toast(`${ok} approved${Object.keys(bad).length ? `, ${Object.keys(bad).length} failed` : ''}`, Object.keys(bad).length ? 'err' : 'ok')
    void pend.reload()
    if (histOn) void hist.reload()
  }

  const toggle = (k: string) => setPicked((p) => { const n = new Set(p); if (n.has(k)) n.delete(k); else n.add(k); return n })
  const open = (i: Item) => push(<Detail item={i} onDone={refresh} />)

  const laneOpts = [{ value: 'all' as const, label: `All${tab === 'pending' ? ` ${pendingAll.length}` : ''}` },
    ...LANE_ORDER.filter((l) => acc.lanes.has(l)).map((l) => ({ value: l as Lane | 'all', label: `${LANE_LABEL[l]}${tab === 'pending' ? ` ${counts[l] ?? 0}` : ''}` }))]

  if (!acc.any) {
    return (
      <>
        <Bar title="Approvals" />
        <main className="list"><Empty text="You do not approve anything. Leave, attendance, timesheets, expenses and loans are separate permissions an administrator can switch on for you." /></main>
      </>
    )
  }

  const errors = [...(pend.data?.errors ?? []), ...(histOn ? hist.data?.errors ?? [] : [])]
  const sub = pend.data ? `${pendingAll.length} waiting for you` : ' '

  return (
    <>
      <Bar title="Approvals" sub={sub} right={<IconBtn icon="refresh" label="Refresh" onClick={refresh} />} />
      <Tabs tabs={[{ value: 'pending' as const, label: 'Pending', count: pendingAll.length }, { value: 'history' as const, label: 'History' }]} value={tab}
        onChange={(v) => { setTab(v); setSelecting(false); setPicked(new Set()); if (v === 'history') setHistOn(true) }} />
      <SearchBar value={search} onChange={setSearch} placeholder="Search employee, type or request" onFilter={() => setFilterOpen(true)} filterCount={lane === 'all' ? 0 : 1} />
      {filterOpen && (
        <Sheet title="Filter by type" onClose={() => setFilterOpen(false)}>
          <div className="ap-wrapchips"><Chips options={laneOpts} value={lane} onChange={(v) => { setLane(v); setFilterOpen(false) }} /></div>
          {lane !== 'all' && <Btn onClick={() => { setLane('all'); setFilterOpen(false) }}>Clear filter</Btn>}
        </Sheet>
      )}
      <div className="ap-bar">
        <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="Sort">
          <option value="oldest">{tab === 'pending' ? 'Oldest first' : 'Oldest decided first'}</option>
          <option value="newest">{tab === 'pending' ? 'Newest first' : 'Newest decided first'}</option>
          <option value="person">By person</option>
        </select>
        {tab === 'pending' && selectable.length > 0 && <Btn onClick={() => { setSelecting(!selecting); setPicked(new Set()) }}>{selecting ? 'Done' : 'Select'}</Btn>}
      </div>

      {selecting && (
        <div className="ap-bulk">
          <span className="grow"><b>{chosen.length}</b> of {selectable.length} selected</span>
          <Btn onClick={() => setPicked(chosen.length === selectable.length ? new Set() : new Set(selectable.map((i) => i.key)))}>{chosen.length === selectable.length ? 'None' : 'All'}</Btn>
          <Btn kind="primary" busy={busy} disabled={chosen.length === 0} onClick={() => void approveChosen()}>Approve</Btn>
        </div>
      )}
      {selecting && <p className="ap-hint" style={{ margin: '0 16px 8px' }}>Rejections need a reason, so they are made one request at a time.</p>}

      <main className="list">
        {errors.map((e, i) => <ErrorBox key={i} text={`${e} — could not be loaded`} retry={refresh} />)}
        {cur.loading && !cur.data ? <Spinner /> : cur.error ? <ErrorBox text={cur.error} retry={cur.reload} /> : visible.length === 0 ? (
          <Empty text={tab === 'history' ? 'Nothing decided yet.' : needle || lane !== 'all' ? 'Nothing matches. Clear the search or pick All.' : "Nothing is waiting on you. You're all caught up."} />
        ) : visible.map((i) => {
          const pick = selecting && i.canDecide && i.bulk
          const card = (
            <RecordCard key={i.key} title={i.who}
              badge={tab === 'history' ? <Badge tone={i.state === 'approved' ? 'good' : 'bad'}>{i.state}</Badge> : <Badge tone="info">{LANE_LABEL[i.lane]}</Badge>}
              onClick={() => (pick ? toggle(i.key) : selecting ? undefined : open(i))}
              lines={i.src.t === 'erp'
                ? [<span className="ap-doc">{ERP_LABEL[i.src.row.kind] ?? i.src.row.kind} · {i.src.row.number ?? 'awaiting number'}</span>, i.src.row.title || null, <span className="ap-amt">{rupeeStr(i.src.row.amount)}</span>, i.src.row.level && `Level ${i.src.row.level}`,
                  failures[i.key] && <span className="ap-fail">{failures[i.key]}</span>]
                : [i.title, ...i.lines, i.quote && `“${i.quote}”`,
                  tab === 'pending' && !i.canDecide && 'Your own request — waits for somebody above you',
                  failures[i.key] && <span className="ap-fail">{failures[i.key]}</span>]}
              foot={tab === 'pending'
                ? <>{!i.canDecide && i.lane === 'erp' && <div className="ap-note">Awaiting another approver — you can view this request</div>}<div className="between"><small className="muted">{when(i.at)}</small><Badge tone={ageTone(i.at)}>{waited(i.at)}</Badge></div></>
                : <small className="muted">{i.decidedBy ? `by ${i.decidedBy} · ` : ''}{i.decidedAt ? when(i.decidedAt) : when(i.at)}</small>} />
          )
          return selecting ? (
            <div key={i.key} className={`ap-card ${picked.has(i.key) ? 'sel' : ''}`}>
              <label className="ap-pick">{pick && <input type="checkbox" checked={picked.has(i.key)} onChange={() => toggle(i.key)} />}</label>
              {card}
            </div>
          ) : card
        })}
      </main>
    </>
  )
}

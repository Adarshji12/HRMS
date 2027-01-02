import { Icon } from '../Icons'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { fetchBlobUrl, qs } from '../api'
import { Bar, Btn, Chips, Fab, IconBtn, LoadMore, RecordCard, SearchBar, Section, useAsync, useDebounced, useToast } from '../kit'
import { useNav } from '../nav'
import { Empty, ErrorBox, Spinner, fmtDate, fmtDateTime } from '../ui'
import DeleteWithReason from './DeleteWithReason'
import { crmError, leadCalls, toDate, todayISO, whatsappLink, type Lead, type LeadStatus } from './leads/data'
import LeadDetail, { StatusBadge } from './leads/LeadDetail'
import LeadForm from './leads/LeadForm'
import { countFilters, FilterSheet, ImportSheet, NO_FILTERS, type Filters } from './leads/ListParts'
import { useMaster } from './leads/pickers'
import { AssignSheet, EmailSheet, StatusSheet } from './leads/Sheets'
import './leads.css'
import { saveUrl } from '../files'

const PAGE = 25
type View = 'list' | 'board'

export default function Leads() {
  const { push } = useNav()
  const toast = useToast()
  const run = useAsync()
  const [view, setView] = useState<View>('list')
  const [q, setQ] = useState('')
  const dq = useDebounced(q.trim(), 350)
  const [filters, setFilters] = useState<Filters>(NO_FILTERS)
  const [rows, setRows] = useState<Lead[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [sheet, setSheet] = useState<null | 'filter' | 'import' | { email: Lead } | { status: Lead } | { del: Lead } | 'bulk'>(null)
  const [selecting, setSelecting] = useState(false)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const statuses = useMaster<LeadStatus>('statuses').data
  const seq = useRef(0)

  const params = useMemo(() => ({ q: dq || undefined, ...Object.fromEntries(Object.entries(filters).filter(([, v]) => v)) }), [dq, filters])
  const size = view === 'board' ? 200 : PAGE

  const load = useCallback(async (p: number, append: boolean) => {
    const my = ++seq.current
    setLoading(true); setError(null)
    try {
      const res = await leadCalls.leads(qs({ ...params, page: p, page_size: size }))
      if (my !== seq.current) return
      setRows((cur) => (append ? [...cur, ...res.rows.filter((r) => !cur.some((c) => c.id === r.id))] : res.rows))
      setTotal(res.total); setPage(p)
    } catch (e) { if (my === seq.current) setError(crmError(e)) } finally { if (my === seq.current) setLoading(false) }
  }, [params, size])

  useEffect(() => { void load(1, false) }, [load])
  const reload = () => void load(1, false)

  const open = (l: Lead) => push(<LeadDetail id={l.id} onChanged={reload} />)
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const filtered = Boolean(dq) || countFilters(filters) > 0

  async function exportCsv() {
    await run(async () => {
      const url = await fetchBlobUrl(`/crm/leads/export${qs(params)}`)
      await saveUrl(url, `leads-${todayISO()}.csv`)
    }, 'Export downloaded')
  }

  function card(l: Lead) {
    const late = l.next_follow_up_at && toDate(l.next_follow_up_at) < new Date()
    const wa = whatsappLink(l.whatsapp ?? l.mobile)
    return (
      <RecordCard key={l.id} title={`${selecting ? (picked.has(l.id) ? '☑ ' : '☐ ') : ''}${l.name}`}
        badge={<StatusBadge name={l.status_name} colour={l.status_colour} behaviour={l.status_behaviour} />}
        onClick={() => (selecting ? toggle(l.id) : open(l))}
        lines={[
          <span className="ld-sub">#{l.code}{l.company ? ` · ${l.company}` : ''}</span>,
          <span className="ld-contact"><b>{l.mobile}</b>{l.email && <em>{l.email}</em>}</span>,
          (l.source_name || l.product_name || l.city_name) ? <span className="ld-tagrow">{[l.source_name, l.product_name, [l.city_name, l.state_name].filter(Boolean).join(', ')].filter(Boolean).map((x) => <i key={x}>{x}</i>)}</span> : null,
          <span className="ld-meta"><span className="ld-own">{l.owner_name ?? 'Unassigned'}</span>{l.value ? <b className="ld-val">₹{Number(l.value).toLocaleString('en-IN')}</b> : null}</span>,
          l.next_follow_up_at ? <span className={`ld-fu ${late ? 'late' : ''}`}>{late ? 'Overdue · ' : 'Follow-up · '}{fmtDateTime(l.next_follow_up_at)}</span> : null,
        ]}
        foot={!selecting && (
          <>
            <div className="ld-quick" onClick={(e) => e.stopPropagation()}>
              <a className="btn sm" href={`tel:${l.mobile}`}>Call</a>
              {wa && <a className="btn sm" href={wa}>WhatsApp</a>}
              <button className="btn sm" onClick={() => setSheet({ email: l })}>Email</button>
              <button className="btn sm" onClick={() => setSheet({ status: l })}>Status</button>
            </div>
            <div className="ld-foot" onClick={(e) => e.stopPropagation()}>
              <span>Added {fmtDate(l.created_at)} by {l.created_by_name ?? '—'}</span>
              <button className="ld-del" onClick={() => setSheet({ del: l })}>Delete</button>
            </div>
          </>
        )} />
    )
  }

  return (
    <>
      <Bar title="My Leads" sub={`${total} lead${total === 1 ? '' : 's'}`} right={
        <IconBtn icon="refresh" label="Refresh" onClick={reload} />
      } />
      <SearchBar value={q} onChange={setQ} placeholder="Search name, mobile, email…" onFilter={() => setSheet('filter')} filterCount={countFilters(filters)} />
      <div className="ld-bar">
        <Chips<View> value={view} onChange={setView} options={[{ value: 'list', label: 'List' }, { value: 'board', label: 'By status' }]} />
        <div className="ld-tools">
          {filtered && <button className="ld-link" onClick={() => { setQ(''); setFilters(NO_FILTERS) }}>Clear</button>}
          <button className="ld-link" onClick={() => { setSelecting((s) => !s); setPicked(new Set()) }}>{selecting ? 'Done' : 'Select'}</button>
          <button className="ld-ico" aria-label="Import leads" title="Import" onClick={() => setSheet('import')}><Icon name="upload" size={18} /></button>
          <button className="ld-ico" aria-label="Export leads" title="Export" onClick={() => void exportCsv()}><Icon name="download" size={18} /></button>
        </div>
      </div>

      {selecting && picked.size > 0 && (
        <div className="ld-selbar"><b>{picked.size} selected</b><Btn kind="primary" onClick={() => setSheet('bulk')}>Assign…</Btn><button className="link" onClick={() => setPicked(new Set())}>Clear</button></div>
      )}

      <main className="list">
        {error && !rows.length ? <ErrorBox text={error} retry={reload} />
          : loading && !rows.length ? <Spinner />
          : rows.length === 0 ? <Empty text={filtered ? 'No leads match these filters.' : 'No leads yet. Tap + to add the first one.'} />
          : view === 'list' ? (
            <>
              {rows.map(card)}
              <LoadMore shown={rows.length} total={total} loading={loading} onMore={() => void load(page + 1, true)} />
            </>
          ) : (
            <>
              {total > rows.length && <small className="muted ld-pad">Showing the {rows.length} most recent of {total} leads; use the list view for the whole pipeline.</small>}
              {[...statuses.filter((s) => s.is_active), { id: '', name: 'No stage', colour: '', behaviour: 'default' } as LeadStatus].map((s) => {
                const list = rows.filter((r) => (r.status_id ?? '') === s.id)
                if (!list.length && !s.id) return null
                return <Section key={s.id || 'none'} title={`${s.name} (${list.length})`} collapsible defaultOpen={list.length > 0}>
                  {list.length === 0 ? <small className="muted">Nothing here.</small> : list.map(card)}
                </Section>
              })}
            </>
          )}
      </main>

      {!selecting && <Fab label="Add lead" onClick={() => push(<LeadForm onDone={(saved) => { reload(); if (saved) toast(`${saved.name} saved`) }} />)} />}

      {sheet === 'filter' && <FilterSheet value={filters} onApply={setFilters} onClose={() => setSheet(null)} />}
      {sheet === 'import' && <ImportSheet onClose={() => setSheet(null)} onDone={reload} />}
      {sheet === 'bulk' && (
        <AssignSheet title="Assign selected leads" count={picked.size} onClose={() => setSheet(null)}
          onSubmit={async (owner) => { const r = await leadCalls.assignLeads({ lead_ids: [...picked], owner_id: owner }); toast(`${r.moved} lead${r.moved === 1 ? '' : 's'} reassigned.`); setPicked(new Set()); setSelecting(false); reload() }} />
      )}
      {sheet && typeof sheet === 'object' && 'email' in sheet && <EmailSheet lead={sheet.email} onClose={() => setSheet(null)} onDone={reload} />}
      {sheet && typeof sheet === 'object' && 'del' in sheet && <DeleteWithReason title="Delete lead" placeholder="Why is this lead being deleted?"
        warning={`The lead “${sheet.del.name}”, with its activity history, follow-ups, visits and opportunities, will be removed from all lists and reports. Quotations made for it are kept.`} onDelete={(reason) => leadCalls.deleteLead(sheet.del.id, reason)}
        onClose={() => setSheet(null)} onDone={() => { setSheet(null); toast('Lead deleted'); reload() }} />}
      {sheet && typeof sheet === 'object' && 'status' in sheet && <StatusSheet lead={sheet.status} onClose={() => setSheet(null)} onDone={reload} />}
    </>
  )
}

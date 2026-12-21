/* CRM > Quotation list: summary, search, status/date/sort filters, paging, add/copy/delete. */
import { useMemo, useState } from 'react'
import { Badge, Bar, Btn, Chips, Confirm, DateField, Fab, IconBtn, LoadMore, RecordCard, SearchBar, SelectField, useAsync, useDebounced, useToast } from '../kit'
import { Empty, ErrorBox, Sheet, Spinner, fmtDate, useLoad } from '../ui'
import { useNav } from '../nav'
import './quotations.css'
import { STATUSES, crmq, isOpen, rs, rsShort, statusLabel, statusTone, type QuotationRow } from './quotations/model'
import QuotationDetail from './quotations/Detail'
import QuotationEditor from './quotations/Editor'
import CostsheetApprovals from './quotations/Costsheets'
import { accessFor, todayLocal } from '../approvals/model'
import { useMe } from './leads/pickers'

const SORTS = [
  { value: 'new', label: 'Newest first' }, { value: 'old', label: 'Oldest first' },
  { value: 'amt_hi', label: 'Amount: high to low' }, { value: 'amt_lo', label: 'Amount: low to high' },
  { value: 'valid', label: 'Valid until: soonest' }, { value: 'cust', label: 'Customer A to Z' },
]
const PAGE = 20

export default function Quotations() {
  const { push } = useNav()
  const toast = useToast()
  const run = useAsync()
  const [q, setQ] = useState('')
  const dq = useDebounced(q)
  const [status, setStatus] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [sort, setSort] = useState('new')
  const [filters, setFilters] = useState(false)
  const [shown, setShown] = useState(PAGE)
  const [del, setDel] = useState<QuotationRow | null>(null)

  const all = useLoad(() => crmq.list({ q: dq.trim() || undefined }), [dq])
  const sum = useLoad(() => crmq.summary(), [])
  const reload = () => { void all.reload(); void sum.reload() }

  const rows = all.data ?? []
  const me = useMe().data
  const canCostsheet = Boolean(me && accessFor(me).lanes.has('costsheet'))
  const count = (k: string) => (k ? rows.filter((r) => r.status === k).length : rows.length)
  const list = useMemo(() => {
    const f = rows.filter((r) => (!status || r.status === status) && (!from || r.quote_date >= from) && (!to || r.quote_date <= to))
    const amt = (r: QuotationRow) => Number(r.grand_total)
    const cmp: Record<string, (a: QuotationRow, b: QuotationRow) => number> = {
      new: (a, b) => b.created_at.localeCompare(a.created_at), old: (a, b) => a.created_at.localeCompare(b.created_at),
      amt_hi: (a, b) => amt(b) - amt(a), amt_lo: (a, b) => amt(a) - amt(b),
      valid: (a, b) => (a.valid_until ?? '9999').localeCompare(b.valid_until ?? '9999'),
      cust: (a, b) => (a.customer_name ?? '').localeCompare(b.customer_name ?? ''),
    }
    return [...f].sort(cmp[sort] ?? cmp.new)
  }, [rows, status, from, to, sort])

  const s = sum.data
  const accepted = count('accepted'), decided = accepted + count('rejected')
  const nFilters = (from ? 1 : 0) + (to ? 1 : 0) + (sort !== 'new' ? 1 : 0)
  const today = todayLocal()
  const stale = (r: QuotationRow) => r.valid_until !== null && r.valid_until.slice(0, 10) < today && isOpen(r.status)

  async function copy(r: QuotationRow) {
    try { const c = await crmq.duplicate(r.id); toast(`Copied as ${c.number}`); reload(); push(<QuotationDetail id={c.id} onChanged={reload} />) }
    catch (e) { toast(e instanceof Error ? e.message : 'Could not copy', 'err') }
  }

  return (
    <>
      <Bar title="Quotations" right={<IconBtn icon="refresh" label="Refresh" onClick={reload} />} />
      <main className="list">
        <div className="qt-kpis">
          <div><i>Quotations</i><b>{s?.count ?? '—'}</b><small>{count('draft')} draft · {count('sent')} sent</small></div>
          <div><i>Open value</i><b>{s ? rsShort(s.open_value) : '—'}</b><small>Draft and sent</small></div>
          <div><i>Accepted value</i><b>{s ? rsShort(s.accepted_value) : '—'}</b><small>{decided ? `${Math.round((accepted / decided) * 100)}% win rate` : 'Signed off'}</small></div>
          <div className={s?.expired ? 'warn' : ''}><i>Expired</i><b>{s?.expired ?? '—'}</b><small>{s?.expired ? 'Past validity date' : 'All still valid'}</small></div>
        </div>
        {canCostsheet && <Btn onClick={() => push(<CostsheetApprovals />)}>Costsheet approvals</Btn>}
      </main>
      <SearchBar value={q} onChange={(v) => { setQ(v); setShown(PAGE) }} placeholder="Search number, customer" onFilter={() => setFilters(true)} filterCount={nFilters} />
      <Chips value={status} onChange={(v) => { setStatus(v); setShown(PAGE) }}
        options={[{ value: '', label: `All ${count('')}` }, ...STATUSES.map((x) => ({ value: x.value as string, label: `${x.label} ${count(x.value)}` }))]} />
      <main className="list">
        {all.loading && !all.data ? <Spinner /> : all.error && !all.data ? <ErrorBox text={all.error} retry={all.reload} /> :
          list.length === 0 ? <Empty text={status || from || to || q ? 'Nothing matches these filters' : 'No quotations yet. Tap + to price an offer.'} /> : (
            <>
              {list.slice(0, shown).map((r) => (
                <RecordCard key={r.id} title={r.number} badge={<Badge tone={statusTone(r.status)}>{statusLabel(r.status)}</Badge>}
                  onClick={() => push(<QuotationDetail id={r.id} onChanged={reload} />)}
                  lines={[
                    r.customer_name && <b>{r.customer_name}{r.company ? ` · ${r.company}` : ''}</b>,
                    <b key="a">{rs(r.grand_total)}</b>,
                    `Date ${fmtDate(r.quote_date)}`,
                    r.valid_until && <span className={stale(r) ? 'qt-over' : ''}>Valid until {fmtDate(r.valid_until)}</span>,
                    r.created_by_name && `By ${r.created_by_name}`,
                  ]}
                  foot={<div className="actions" onClick={(e) => e.stopPropagation()}>
                    <button className="btn sm" onClick={() => push(<QuotationDetail id={r.id} onChanged={reload} />)}>Open</button>
                    <button className="btn sm" onClick={() => void copy(r)}>Copy</button>
                    {r.status === 'draft' && <button className="btn sm danger" onClick={() => setDel(r)}>Delete</button>}
                  </div>} />
              ))}
              <LoadMore shown={Math.min(shown, list.length)} total={list.length} onMore={() => setShown((n) => n + PAGE)} />
            </>
          )}
      </main>
      <Fab label="New quotation" onClick={() => push(<QuotationEditor onDone={reload} />)} />

      {filters && (
        <Sheet title="Filters" onClose={() => setFilters(false)}>
          <SelectField label="Status" value={status} onChange={setStatus} placeholder="All" options={STATUSES.map((x) => ({ value: x.value, label: `${x.label} (${count(x.value)})` }))} />
          <DateField label="Quote date from" value={from} onChange={setFrom} max={to || undefined} />
          <DateField label="Quote date to" value={to} onChange={setTo} min={from || undefined} />
          <SelectField label="Sort by" value={sort} onChange={(v) => setSort(v || 'new')} placeholder="Newest first" options={SORTS} />
          <div className="two">
            <Btn onClick={() => { setStatus(''); setFrom(''); setTo(''); setSort('new'); setQ('') }}>Reset</Btn>
            <Btn kind="primary" onClick={() => { setShown(PAGE); setFilters(false) }}>Apply</Btn>
          </div>
        </Sheet>
      )}
      {del && <Confirm title="Delete quotation" danger confirmLabel="Delete" message={`Delete draft ${del.number}? This cannot be undone.`} onClose={() => setDel(null)}
        onConfirm={async () => { if (await run(() => crmq.remove(del.id), 'Deleted')) { setDel(null); reload() } }} />}
    </>
  )
}

/* Employees → Send login invite.
 *
 * Imported employees have no password. The administrator picks people here and
 * each gets a welcome mail with a single-use link to choose one. The list is sent
 * a few at a time so a long one shows progress and no request runs into a timeout.
 */

import { useMemo, useState } from 'react'
import '../styles/crm.css'
import { api } from '../lib/api'
import { useQuery } from '../lib/useQuery'
import { Dialog } from '../pages/crm/parts'
import { ErrorNote, Loading } from './ui'
import { Pager, usePaged } from './Pager'
import { IconMail, IconSearch } from './Icons'

interface Person {
  id: string
  full_name: string
  employee_code: string | null
  email: string
  has_password: boolean
}
interface InviteList { mail_ready: boolean; people: Person[] }
interface Result {
  user_id: string
  full_name: string
  email: string
  sent: boolean
  error: string | null
  dev_link: string | null
}

const BATCH = 10
const validEmail = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)

export default function LoginInvites({ onClose }: { onClose: () => void }) {
  const listQ = useQuery<InviteList>('login-invites', () => api.get<InviteList>('/admin/login-invites'))
  const [show, setShow] = useState<'pending' | 'all'>('pending')
  const [q, setQ] = useState('')
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [step, setStep] = useState<'pick' | 'confirm' | 'sending' | 'done'>('pick')
  const [done, setDone] = useState(0)
  const [results, setResults] = useState<Result[]>([])
  const [error, setError] = useState<string | null>(null)

  const people = listQ.data?.people ?? []
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return people
      .filter((p) => show === 'all' || !p.has_password)
      .filter((p) => !needle || [p.full_name, p.employee_code ?? '', p.email].some((v) => v.toLowerCase().includes(needle)))
  }, [people, show, q])
  const pickable = shown.filter((p) => validEmail(p.email))
  // "Select all" takes everyone the search and tab match, across every page.
  const { pageRows, pager } = usePaged(shown, `${show}|${q}`)
  const allOn = pickable.length > 0 && pickable.every((p) => picked.has(p.id))
  const total = picked.size

  function toggle(id: string) {
    const next = new Set(picked)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setPicked(next)
  }
  function toggleAll() {
    const next = new Set(picked)
    if (allOn) pickable.forEach((p) => next.delete(p.id))
    else pickable.forEach((p) => next.add(p.id))
    setPicked(next)
  }

  async function send() {
    setStep('sending')
    setError(null)
    setDone(0)
    const ids = [...picked]
    const out: Result[] = []
    try {
      for (let i = 0; i < ids.length; i += BATCH) {
        const chunk = ids.slice(i, i + BATCH)
        out.push(...await api.post<Result[]>('/admin/login-invites', { user_ids: chunk }))
        setDone(Math.min(i + chunk.length, ids.length))
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The invites could not be sent')
    }
    setResults(out)
    setStep('done')
    listQ.reload()
  }

  const sent = results.filter((r) => r.sent)
  const failed = results.filter((r) => !r.sent)
  const devLinks = failed.filter((r) => r.dev_link)

  if (step === 'done') {
    return (
      <Dialog title="Login invites" narrow className="li-dialog" onClose={onClose}
              footer={<button className="btn btn-primary" onClick={onClose}>Close</button>}>
        <div className="li-body">
          {error && <ErrorNote>{error}</ErrorNote>}
          <div className="li-summary">
            <div className="li-stat is-good"><b>{sent.length}</b><span>Invites sent</span></div>
            <div className={`li-stat${failed.length ? ' is-bad' : ''}`}><b>{failed.length}</b><span>Not sent</span></div>
          </div>
          {failed.length > 0 && (
            <ul className="li-fails">
              {failed.map((r) => (
                <li key={r.user_id}>
                  <span className="li-name">{r.full_name}</span>
                  <span className="li-why">{r.error ?? 'Not sent'}</span>
                  {r.dev_link && <a className="li-dev" href={r.dev_link} target="_blank" rel="noreferrer">Open link</a>}
                </li>
              ))}
            </ul>
          )}
          {devLinks.length > 0 && (
            <p className="li-note">Mail is not set up on this server, so each link is shown here instead (development only).</p>
          )}
        </div>
      </Dialog>
    )
  }

  if (step === 'sending') {
    const pct = total ? Math.round((done / total) * 100) : 0
    return (
      <Dialog title="Sending login invites" narrow className="li-dialog" onClose={() => undefined}>
        <div className="li-body">
          <p className="li-progress-text">Sending… {done} / {total}</p>
          <div className="li-progress"><span style={{ width: `${pct}%` }} /></div>
        </div>
      </Dialog>
    )
  }

  if (step === 'confirm') {
    return (
      <Dialog title="Send login invites?" narrow className="li-dialog" onClose={() => setStep('pick')}
              footer={<>
                <button className="btn" onClick={() => setStep('pick')}>Back</button>
                <button className="btn btn-primary" onClick={send}>Yes, send</button>
              </>}>
        <div className="li-body">
          <div className="li-confirm">
            <span className="li-confirm-icon" aria-hidden><IconMail size={20} /></span>
            <p><b>{total}</b> {total === 1 ? 'employee' : 'employees'} will get a welcome email with a link to set
              their password. The link is valid for 7 days and works once.</p>
          </div>
        </div>
      </Dialog>
    )
  }

  const mailReady = listQ.data?.mail_ready ?? true
  return (
    <Dialog title="Send login invite" subtitle="Welcome email with a link to set their password." medium className="li-dialog" onClose={onClose}
            footer={<>
              <span className="li-count">{total} selected</span>
              <button className="btn" onClick={onClose}>Cancel</button>
              <button className="btn btn-primary" disabled={total === 0} onClick={() => setStep('confirm')}>Send invite</button>
            </>}>
      <div className="li-body">
        {!mailReady && (
          <div className="li-warn">Email is not set up yet. Fill in <b>Settings → Email setup</b>, or the invites cannot reach anyone.</div>
        )}
        <div className="li-tools">
          <label className="li-search">
            <IconSearch size={15} />
            <input type="search" name="li-find" autoComplete="off" spellCheck={false} value={q}
                   onChange={(e) => setQ(e.target.value)} placeholder="Search name, employee ID or email" />
          </label>
          <div className="li-seg" role="radiogroup" aria-label="Show">
            <button type="button" role="radio" aria-checked={show === 'pending'} className={show === 'pending' ? 'is-on' : ''}
                    onClick={() => setShow('pending')}>Password not set</button>
            <button type="button" role="radio" aria-checked={show === 'all'} className={show === 'all' ? 'is-on' : ''}
                    onClick={() => setShow('all')}>All employees</button>
          </div>
        </div>

        {listQ.loading && !listQ.data ? <Loading /> : listQ.error ? <ErrorNote>{listQ.error}</ErrorNote> : (
          <div className="li-list">
            <label className="li-row li-row-head">
              <input type="checkbox" checked={allOn} disabled={pickable.length === 0} onChange={toggleAll} />
              <span className="li-name">Select all ({pickable.length})</span>
            </label>
            {shown.length === 0 ? (
              <p className="li-empty">{show === 'pending' ? 'Everyone has a password already.' : 'No employee matches that search.'}</p>
            ) : pageRows.map((p) => {
              const ok = validEmail(p.email)
              return (
                <label key={p.id} className={`li-row${ok ? '' : ' is-off'}`}>
                  <input type="checkbox" checked={picked.has(p.id)} disabled={!ok} onChange={() => toggle(p.id)} />
                  <span className="li-name">{p.full_name}</span>
                  <span className="li-code">{p.employee_code ?? '—'}</span>
                  <span className="li-mail">{ok ? p.email : 'No valid email'}</span>
                  {p.has_password && <span className="li-tag">Password set</span>}
                </label>
              )
            })}
          </div>
        )}
        {shown.length > 0 && <Pager pager={pager} noun="employee" className="li-pager" />}
      </div>
    </Dialog>
  )
}

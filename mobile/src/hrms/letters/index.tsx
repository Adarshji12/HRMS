/* My Letters: the signed-in employee's own issued letters, read in-app, plus self-service requests. */
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { api, errText, fetchBlobUrl, type User } from '../../api'
import { Badge, Bar, Btn, Chips, Fab, FormGroup, FormScreen, IconBtn, KV, RecordCard, Section, SelectField, TextArea, need, useToast, type Tone } from '../../kit'
import { useNav } from '../../nav'
import { Empty, ErrorBox, Spinner, fmtDate, fmtDateTime, useLoad } from '../../ui'
import './letters.css'
import { printHtml, saveBlob, shareBlob } from '../../files'

interface Letter {
  id: string; user_id: string; template_id: string | null; letter_type: string; template_name: string | null
  reference_no: string | null; subject: string | null; body: string; signatory_name: string | null; signatory_title: string | null
  status: string; issued_on: string | null; revoked_at: string | null; revoked_reason: string | null; request_note: string | null
  created_at: string; user_name: string | null; issued_by_name: string | null; revoked_by_name: string | null
  requested_by_name: string | null; is_filed: boolean
}
interface Requestable { id: string; name: string; letter_type: string; description: string | null }

const LETTER_TYPES: Record<string, string> = {
  offer: 'Offer Letter', appointment: 'Appointment Letter', confirmation: 'Confirmation Letter',
  probation_extension: 'Probation Extension', experience: 'Experience Letter', relieving: 'Relieving Letter',
  salary_certificate: 'Salary Certificate', address_proof: 'Address Proof', warning: 'Warning Letter', custom: 'Custom',
}
const typeName = (t: string) => LETTER_TYPES[t] ?? t.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())
const statusTone = (s: string): Tone => (s === 'issued' ? 'good' : s === 'revoked' ? 'bad' : 'mute')
const statusLabel = (s: string) => s.replace(/^./, (c) => c.toUpperCase())
const titleOf = (l: Letter) => l.subject || l.template_name || typeName(l.letter_type)
const fileNameOf = (l: Letter) => `${(l.reference_no || `letter-${l.id.slice(0, 8)}`).replace(/[\\/:*?"<>|\s]+/g, '-')}.html`

type StatusFilter = 'all' | 'issued' | 'revoked'

/* The server shows an employee only issued letters, so a request (a draft for HR) is remembered on the
   phone and shown as "Requested" until that letter is issued, or for 30 days. */
interface Pending { id: string; name: string; at: number }
const PENDING_DAYS = 30
const pendingKey = (userId: string) => `lrs.letters.pending.${userId}`
function readPending(userId: string): Pending[] {
  try {
    const rows = JSON.parse(localStorage.getItem(pendingKey(userId)) ?? '[]') as Pending[]
    return rows.filter((p) => Date.now() - p.at < PENDING_DAYS * 86_400_000)
  } catch { return [] }
}
function writePending(userId: string, rows: Pending[]) {
  try { localStorage.setItem(pendingKey(userId), JSON.stringify(rows)) } catch { /* storage blocked */ }
}

export default function MyLetters({ user }: { user: User }) {
  const { push } = useNav()
  const [filter, setFilter] = useState<StatusFilter>('all')
  const letters = useLoad(() => api.get<Letter[]>('/letters'), [])
  // The server lists everyone's letters for HR; this screen is always "mine".
  const mine = (letters.data ?? []).filter((l) => l.user_id === user.id && l.status !== 'draft')
  const requestable = useLoad(() => api.get<Requestable[]>('/letters/requestable').catch(() => [] as Requestable[]), [])
  const rows = mine.filter((l) => filter === 'all' || l.status === filter)
  const reload = () => { void letters.reload(); void requestable.reload() }
  const [pendingAll, setPendingAll] = useState(() => readPending(user.id))
  const done = new Set((letters.data ?? []).filter((l) => l.status !== 'draft').map((l) => l.id))
  const pending = pendingAll.filter((p) => !done.has(p.id))
  useEffect(() => {
    if (letters.data && pending.length !== pendingAll.length) { writePending(user.id, pending); setPendingAll(pending) }
  }, [letters.data]) // eslint-disable-line react-hooks/exhaustive-deps
  const requested = (p: Pending) => {
    const next = [p, ...readPending(user.id)]
    writePending(user.id, next); setPendingAll(next); reload()
  }

  return (
    <>
      <Bar title="My Letters" right={<IconBtn icon="refresh" label="Refresh" onClick={reload} />} />
      <main className="list">
        {mine.some((l) => l.status === 'revoked') && (
          <Chips<StatusFilter> value={filter} onChange={setFilter} options={[
            { value: 'all', label: `All (${mine.length})` },
            { value: 'issued', label: 'Issued' },
            { value: 'revoked', label: 'Revoked' },
          ]} />
        )}
        {filter === 'all' && pending.map((p) => (
          <RecordCard key={p.id} title={p.name} badge={<Badge tone="warn">Requested</Badge>} lines={[fmtDate(new Date(p.at).toISOString())]} />
        ))}
        {letters.loading && !letters.data ? <Spinner />
          : letters.error ? <ErrorBox text={letters.error} retry={letters.reload} />
          : rows.length === 0 ? (pending.length ? null : <Empty text="No letters yet" />)
          : rows.map((l) => (
            <RecordCard key={l.id} title={titleOf(l)} badge={<Badge tone={statusTone(l.status)}>{statusLabel(l.status)}</Badge>}
              onClick={() => push(<LetterDetail id={l.id} initial={l} />)}
              lines={[
                typeName(l.letter_type),
                [l.reference_no, l.issued_on ? fmtDate(l.issued_on) : null].filter(Boolean).join(' · ') || null,
              ]} />
          ))}
      </main>
      {(requestable.data?.length ?? 0) > 0 && (
        <Fab label="Request a letter" onClick={() => push(<RequestLetter templates={requestable.data ?? []} onDone={requested} />)} />
      )}
    </>
  )
}

/* ------------------------------------------------------------- detail -- */

function LetterDetail({ id, initial }: { id: string; initial: Letter }) {
  const toast = useToast()
  const meta = useLoad(() => api.get<Letter>(`/letters/${id}`), [id])
  const l = meta.data ?? initial
  const [html, setHtml] = useState<string | null>(null)
  const [docErr, setDocErr] = useState<string | null>(null)
  const frame = useRef<HTMLIFrameElement>(null)

  const loadDoc = useCallback(async () => {
    setDocErr(null); setHtml(null)
    try {
      const url = await fetchBlobUrl(`/letters/${id}/print`)
      try { setHtml(await (await fetch(url)).text()) } finally { URL.revokeObjectURL(url) }
    } catch (e) { setDocErr(errText(e)) }
  }, [id])
  useEffect(() => { void loadDoc() }, [loadDoc])

  function blob() { return new Blob([html ?? ''], { type: 'text/html' }) }
  const fail = (e: unknown) => toast(e instanceof Error ? e.message : 'Could not open', 'err')
  const download = () => void saveBlob(blob(), fileNameOf(l)).catch(fail)
  const share = () => shareBlob(blob(), fileNameOf(l), titleOf(l)).catch(fail)

  return (
    <>
      <Bar title={titleOf(l)} right={<IconBtn icon="refresh" label="Refresh" onClick={() => { void meta.reload(); void loadDoc() }} />} />
      <main className="list">
        {meta.error && <ErrorBox text={meta.error} retry={meta.reload} />}
        <Section title="Letter" right={<Badge tone={statusTone(l.status)}>{statusLabel(l.status)}</Badge>}>
          <KV label="Type" value={typeName(l.letter_type)} />
          <KV label="Reference" value={l.reference_no} />
          <KV label="Subject" value={l.subject} />
          <KV label="Issued on" value={l.issued_on ? fmtDate(l.issued_on) : null} />
          <KV label="Issued by" value={l.issued_by_name} />
          <KV label="Signatory" value={[l.signatory_name, l.signatory_title].filter(Boolean).join(', ')} />
          {l.request_note && <KV label="Request note" value={<span className="lt-note">{l.request_note}</span>} />}
        </Section>
        {l.status === 'revoked' && (
          <Section title="Revoked">
            <KV label="Revoked on" value={l.revoked_at ? fmtDateTime(l.revoked_at) : null} />
            <KV label="Revoked by" value={l.revoked_by_name} />
            <KV label="Reason" value={l.revoked_reason ? <span className="lt-note">{l.revoked_reason}</span> : null} />
          </Section>
        )}
        {docErr ? <ErrorBox text={docErr} retry={() => void loadDoc()} />
          : html === null ? <Spinner />
          : (
            <>
              <DocFrame html={html} title={titleOf(l)} frameRef={frame} />
              <div className="lt-actions">
                <Btn onClick={() => void printHtml(html, titleOf(l), frame.current).catch(fail)}>Print</Btn>
                <Btn icon="download" onClick={download}>Save</Btn>
                <Btn kind="primary" onClick={() => void share()}>Share</Btn>
              </div>
            </>
          )}
      </main>
    </>
  )
}

/** The server's printable letter, sandboxed (no scripts, no navigation) and scaled to the phone width. */
function DocFrame({ html, title, frameRef }: { html: string; title: string; frameRef: RefObject<HTMLIFrameElement> }) {
  const box = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState<{ w: number; h: number; scale: number } | null>(null)

  const fit = useCallback(() => {
    const doc = frameRef.current?.contentDocument
    const width = box.current?.clientWidth ?? 0
    if (!doc?.documentElement || !width) return
    const w = Math.max(doc.documentElement.scrollWidth, doc.body?.scrollWidth ?? 0, width)
    const scale = Math.min(1, width / w)
    // Measure height at the final width, so wrapped text is counted correctly.
    if (frameRef.current) frameRef.current.style.width = `${w}px`
    const h = Math.max(doc.documentElement.scrollHeight, doc.body?.scrollHeight ?? 0)
    setSize({ w, h, scale })
  }, [frameRef])

  useEffect(() => {
    const onResize = () => fit()
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [fit])

  return (
    <div ref={box} className="lt-doc" style={size ? { height: Math.ceil(size.h * size.scale) } : undefined}>
      <iframe ref={frameRef} title={title} srcDoc={html} sandbox="allow-same-origin allow-modals" onLoad={fit}
        style={size ? { width: size.w, height: size.h, transform: `scale(${size.scale})` } : { width: '100%', height: 480 }} />
    </div>
  )
}

/* ------------------------------------------------------------ request -- */

function RequestLetter({ templates, onDone }: { templates: Requestable[]; onDone: (p: Pending) => void }) {
  const toast = useToast()
  const [templateId, setTemplateId] = useState(templates.length === 1 ? templates[0].id : '')
  const [note, setNote] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const chosen = templates.find((t) => t.id === templateId)
  const created = useRef<Pending | null>(null)

  return (
    <FormScreen title="Request a letter" submitLabel="Send request"
      onDone={() => { toast('Request sent to HR'); if (created.current) onDone(created.current) }}
      onSubmit={async () => {
        setErr(null)
        try { need(templateId, 'Choose a letter') } catch (e) { setErr(errText(e)); throw e }
        if (note.length > 2000) throw new Error('Note must be 2000 characters or fewer')
        const row = await api.post<Letter>('/letters/request', { template_id: templateId, note: note.trim() || null })
        created.current = { id: row.id, name: chosen?.name ?? titleOf(row), at: Date.now() }
      }}>
      <FormGroup>
        <SelectField label="Letter" required value={templateId} onChange={(v) => { setTemplateId(v); setErr(null) }} error={err}
          options={templates.map((t) => ({ value: t.id, label: `${t.name} (${typeName(t.letter_type)})` }))} />
        {chosen?.description && <p className="muted">{chosen.description}</p>}
        <TextArea label="Note" value={note} onChange={setNote} rows={4} />
      </FormGroup>
    </FormScreen>
  )
}

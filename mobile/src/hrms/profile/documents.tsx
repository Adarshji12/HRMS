import { useRef, useState } from 'react'
import { api, errText, fetchBlobUrl } from '../../api'
import { Badge, Btn, Confirm, DateField, FormGroup, FormScreen, RecordCard, Section, SelectField, TextField, need, useAsync } from '../../kit'
import { useNav } from '../../nav'
import { Empty, ErrorBox, Sheet, Spinner, fmtDate, fmtDateTime, useLoad } from '../../ui'
import { DOC_TYPES, SYSTEM_FILED, expiry, opts, size, title, type EmpDoc } from './shared'
import { saveUrl } from '../../files'

async function save(url: string, name: string) {
  try { await saveUrl(url, name) } finally { setTimeout(() => URL.revokeObjectURL(url), 30_000) }
}

export function DocumentsSection({ userId, canManage, version }: { userId: string; canManage: boolean; version: number }) {
  const { push } = useNav()
  const docs = useLoad(() => api.get<EmpDoc[]>(`/people/${userId}/documents`), [userId, version])
  const [open, setOpen] = useState<EmpDoc | null>(null)
  const rows = (docs.data ?? []).filter((d) => !SYSTEM_FILED.test(d.note ?? ''))

  return (
    <Section title={`Documents${docs.data ? ` (${rows.length})` : ''}`}
      right={<button className="link" onClick={() => push(<UploadForm userId={userId} onDone={() => void docs.reload()} />)}>Upload</button>}>
      {docs.loading && !docs.data ? <Spinner />
        : docs.error ? <ErrorBox text={docs.error} retry={() => void docs.reload()} />
        : !rows.length ? <Empty text="Nothing on file yet." />
        : (
          <div className="pf-docs">
            {rows.map((doc) => {
              const exp = expiry(doc)
              return (
                <RecordCard key={doc.id} title={doc.title || title(doc.doc_type)} onClick={() => setOpen(doc)}
                  badge={doc.is_verified ? <Badge tone="good">Verified</Badge> : <Badge>Not verified</Badge>}
                  lines={[
                    `${title(doc.doc_type)}${doc.uploaded_by_name ? ` · added by ${doc.uploaded_by_name}` : ''}`,
                    doc.issued_on && `Issued ${fmtDate(doc.issued_on)}`,
                    exp && <Badge tone={exp.tone}>{exp.text}</Badge>,
                    `${doc.file_name || ''}${doc.file_name ? ' · ' : ''}${size(doc.file_size)}`,
                  ]} />
              )
            })}
          </div>
        )}
      {open && <DocSheet doc={open} canManage={canManage} onClose={() => setOpen(null)} onChanged={() => { setOpen(null); void docs.reload() }} />}
    </Section>
  )
}

function DocSheet({ doc, canManage, onClose, onChanged }: { doc: EmpDoc; canManage: boolean; onClose: () => void; onChanged: () => void }) {
  const run = useAsync()
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [img, setImg] = useState<string | null>(null)
  const [del, setDel] = useState(false)
  const isImage = (doc.content_type ?? '').startsWith('image/')
  const name = doc.file_name || doc.doc_type
  const exp = expiry(doc)

  async function fetchFile(view: boolean) {
    setBusy(true); setErr(null)
    try {
      const url = await fetchBlobUrl(`/people/documents/${doc.id}/file`)
      if (view && isImage) setImg(url); else await save(url, name)
    } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }

  if (del) return (
    <Confirm title="Delete document" danger confirmLabel="Delete" message={`Delete "${doc.title || title(doc.doc_type)}"? This cannot be undone.`}
      onClose={() => setDel(false)}
      onConfirm={async () => { if (await run(() => api.del(`/people/documents/${doc.id}`), 'Deleted')) onChanged() }} />
  )

  return (
    <Sheet title={doc.title || title(doc.doc_type)} onClose={onClose}>
      {err && <div className="err">{err}</div>}
      {img && <img className="pf-img" src={img} alt={doc.title || name} />}
      <div className="pf-kvs">
        <div className="kv"><span>Type</span><b>{title(doc.doc_type)}</b></div>
        <div className="kv"><span>File</span><b>{doc.file_name || '—'}</b></div>
        <div className="kv"><span>Size</span><b>{size(doc.file_size)}</b></div>
        <div className="kv"><span>Issued</span><b>{fmtDate(doc.issued_on)}</b></div>
        <div className="kv"><span>Expiry</span><b>{exp ? exp.text : '—'}</b></div>
        <div className="kv"><span>Verified</span><b>{doc.is_verified ? `Yes${doc.verified_by_name ? ` · ${doc.verified_by_name}` : ''}` : 'No'}</b></div>
        <div className="kv"><span>Added</span><b>{fmtDateTime(doc.created_at)}{doc.uploaded_by_name ? ` · ${doc.uploaded_by_name}` : ''}</b></div>
      </div>
      <div className="pf-acts">
        {isImage && !img && <Btn icon="quote" busy={busy} onClick={() => void fetchFile(true)}>View</Btn>}
        <Btn kind="primary" icon="download" busy={busy} onClick={() => void fetchFile(false)}>Download</Btn>
        {canManage && (
          <Btn onClick={() => void run(() => api.post(`/people/documents/${doc.id}/verify`, { is_verified: !doc.is_verified }), doc.is_verified ? 'Marked unverified' : 'Verified').then((ok) => { if (ok) onChanged() })}>
            {doc.is_verified ? 'Unverify' : 'Verify'}
          </Btn>
        )}
        {canManage && <Btn kind="danger" onClick={() => setDel(true)}>Delete</Btn>}
      </div>
    </Sheet>
  )
}

function UploadForm({ userId, onDone }: { userId: string; onDone: () => void }) {
  const fileRef = useRef<HTMLInputElement>(null)
  const [docType, setDocType] = useState(DOC_TYPES[0])
  const [docTitle, setDocTitle] = useState('')
  const [issued, setIssued] = useState('')
  const [expires, setExpires] = useState('')

  async function submit() {
    need(docType, 'Choose a document type.')
    const file = fileRef.current?.files?.[0]
    if (!file) throw new Error('Choose a file first.')
    if (issued && expires && expires < issued) throw new Error('The expiry date is before the issue date.')
    const form = new FormData()
    form.append('meta', JSON.stringify({ doc_type: docType, title: docTitle.trim() || null, issued_on: issued || null, expires_on: expires || null }))
    form.append('file', file)
    await api.upload(`/people/${userId}/documents`, form)
  }

  return (
    <FormScreen title="Upload document" submitLabel="Upload" onSubmit={submit} onDone={onDone}>
      <FormGroup>
        <SelectField label="Document type" required value={docType} onChange={setDocType} options={opts(DOC_TYPES, docType)} />
        <TextField label="Title" maxLength={200} value={docTitle} onChange={setDocTitle} />
        <DateField label="Issued on" value={issued} onChange={setIssued} />
        <DateField label="Expires on" value={expires} min={issued || undefined} onChange={setExpires} />
        <label className="ff">
          <span className="fl">File<em> *</em></span>
          <input ref={fileRef} type="file" className="pf-file" />
        </label>
      </FormGroup>
    </FormScreen>
  )
}

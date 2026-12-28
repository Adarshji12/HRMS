/* One person's document file — upload, list, verify, download, delete.

   Deliberately not the onboarding document list. That one belongs to a
   checklist and is archived with it; this belongs to the person and outlives
   every checklist they will have, which is why a PAN card filed here survives
   HR tidying up a joining list.

   Two server truths:

   1. **The storage key never reaches the client.** Download goes through
      `GET /people/documents/{id}/file`, which re-checks the permission on every
      request. A link built from a key would skip exactly that check.

   2. **Verify and delete are administrator-only, even for the subject.**
      Verification means somebody at the company looked at the original, and an
      employee deleting their own signed acknowledgement is what a document file
      exists to prevent. The buttons are hidden accordingly — the server refuses
      regardless, so this is tidiness, not the guard. */

import { useCallback, useRef, useState } from 'react'
import { api, download } from '../../../lib/api'
import { useQuery } from '../../../lib/useQuery'
import { Empty, ErrorNote, Loading } from '../../../components/ui'
import { IconCheck, IconDownload, IconFolder, IconTrash } from '../../../components/Icons'
import { Pager, usePaged } from '../../../components/Pager'
import { RowMenu } from '../../../components/RowMenu'
import type { EmployeeDocument } from '../../../lib/types'
import '../../../styles/people.css'

const DOC_TYPES = [
  'pan_card', 'aadhaar_card', 'passport', 'visa', 'offer_letter', 'contract',
  'degree_certificate', 'experience_letter', 'bank_proof', 'policy_ack', 'other',
]

function label(value: string): string {
  return value.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())
}

function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/** Expiry, worded from the server's `days_to_expiry` so the list, the tile and
 *  the report cannot disagree about what "soon" means. */
function expiry(doc: EmployeeDocument): { text: string; tone: string } | null {
  if (doc.days_to_expiry === null) return null
  if (doc.days_to_expiry < 0) return { text: `Expired ${-doc.days_to_expiry}d ago`, tone: 'bad' }
  if (doc.days_to_expiry <= 30) return { text: `Expires in ${doc.days_to_expiry}d`, tone: 'warn' }
  return { text: `Expires ${doc.expires_on}`, tone: 'muted' }
}

/** Files the system put in somebody's folder itself (a Form 16, an issued letter, a payslip, a promoted onboarding
 *  document), as against the ones the person or HR uploaded. Their source is stamped in the note. */
const SYSTEM_FILED = /^(form16|issued_letter|payslip|onboarding_document):/

export default function EmployeeDocuments({
  userId,
  canManage,
  ownOnly,
}: {
  userId: string
  canManage: boolean
  /** Show only what the employee uploaded, leaving out the files the system filed for them. */
  ownOnly?: boolean
}) {
  const docsQ = useQuery<EmployeeDocument[]>(`docs-${userId}`, () =>
    api.get<EmployeeDocument[]>(`/people/${userId}/documents`),
  )
  const docs = docsQ.data && ownOnly ? docsQ.data.filter((d) => !SYSTEM_FILED.test(d.note ?? '')) : docsQ.data
  const [error, setError] = useState<string | null>(null)
  const { pageRows, pager } = usePaged(docs, userId)

  const act = useCallback(
    async (run: () => Promise<unknown>) => {
      setError(null)
      try {
        await run()
        docsQ.reload()
      } catch (caught) {
        setError((caught as Error).message)
      }
    },
    [docsQ],
  )

  /* `download` from lib/api, not an <a href>: the route needs the
     Authorization and tenant headers, and a plain link arrives without them and
     401s. The helper already exists for report exports — a second
     implementation here would be a second place to forget the tenant header. */
  const fetchFile = useCallback(async (doc: EmployeeDocument) => {
    setError(null)
    try {
      await download(`/people/documents/${doc.id}/file`, doc.file_name || doc.doc_type)
    } catch (caught) {
      setError((caught as Error).message)
    }
  }, [])

  return (
    <section className="card hr-section hr-section-wide">
      <header className="hr-section-head">
        <span className="hr-section-icon tone-amber"><IconFolder size={20} /></span>
        <div className="hr-section-titles">
          <h2 className="hr-section-title">Documents</h2>
          <p className="hr-section-blurb">Upload KYC identity proofs, offer letters, and compliance records (PDF, JPG, PNG up to 10 MB).</p>
        </div>
        <span className="hr-section-count">{docs?.length ?? 0} files</span>
      </header>
      {error && <div className="hr-section-pad"><ErrorNote>{error}</ErrorNote></div>}

      <UploadRow userId={userId} onUploaded={docsQ.reload} onError={setError} />

      {docsQ.loading ? (
        <Loading />
      ) : docsQ.error ? (
        <ErrorNote>{docsQ.error}</ErrorNote>
      ) : !docs?.length ? (
        <Empty>Nothing on file yet.</Empty>
      ) : (
        <>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Document</th><th>Issued</th><th>Expiry</th>
                <th>Verified</th><th className="num">Size</th><th />
              </tr>
            </thead>
            <tbody>
              {pageRows.map((doc) => {
                const exp = expiry(doc)
                return (
                  <tr key={doc.id}>
                    <td>
                      <div className="hr-doc-name">{doc.title || label(doc.doc_type)}</div>
                      <div className="muted">
                        {label(doc.doc_type)}
                        {doc.uploaded_by_name ? ` · added by ${doc.uploaded_by_name}` : ''}
                      </div>
                    </td>
                    <td>{doc.issued_on ?? '—'}</td>
                    <td>{exp ? <span className={`hr-${exp.tone}`}>{exp.text}</span> : '—'}</td>
                    <td>
                      {doc.is_verified
                        ? <span className="hr-ok">Yes{doc.verified_by_name ? ` · ${doc.verified_by_name}` : ''}</span>
                        : <span className="muted">No</span>}
                    </td>
                    <td className="num">{size(doc.file_size)}</td>
                    <td className="row-actions">
                      <RowMenu vertical label={`More actions for ${doc.title}`} items={[
                        { label: 'Download', icon: <IconDownload size={14} />, onClick: () => fetchFile(doc) },
                        ...(canManage ? [
                          {
                            label: doc.is_verified ? 'Unverify' : 'Verify', icon: <IconCheck size={14} />,
                            onClick: () => act(() => api.post(`/people/documents/${doc.id}/verify`, {
                              is_verified: !doc.is_verified,
                            })),
                          },
                          {
                            label: 'Delete', icon: <IconTrash size={14} />, danger: true,
                            onClick: () => act(() => api.del(`/people/documents/${doc.id}`)),
                          },
                        ] : []),
                      ]} />
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <Pager pager={pager} noun="document" />
        </>
      )}
    </section>
  )
}

function UploadRow({
  userId,
  onUploaded,
  onError,
}: {
  userId: string
  onUploaded: () => void
  onError: (message: string) => void
}) {
  const fileRef = useRef<HTMLInputElement>(null)
  const [docType, setDocType] = useState(DOC_TYPES[0])
  const [title, setTitle] = useState('')
  const [issued, setIssued] = useState('')
  const [expires, setExpires] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit() {
    const file = fileRef.current?.files?.[0]
    if (!file) {
      onError('Choose a file first.')
      return
    }
    setBusy(true)
    try {
      const form = new FormData()
      // One JSON blob rather than a form field per attribute — the same shape
      // the onboarding and screenshot uploads use, so the metadata is validated
      // by a Pydantic model and adding a field later does not change the wire
      // format.
      form.append('meta', JSON.stringify({
        doc_type: docType,
        title: title || null,
        issued_on: issued || null,
        expires_on: expires || null,
      }))
      form.append('file', file)
      await api.upload(`/people/${userId}/documents`, form)
      setTitle('')
      setIssued('')
      setExpires('')
      if (fileRef.current) fileRef.current.value = ''
      onUploaded()
    } catch (caught) {
      onError((caught as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="hr-upload">
      <select value={docType} onChange={(e) => setDocType(e.target.value)} aria-label="Document type">
        {DOC_TYPES.map((t) => <option key={t} value={t}>{label(t)}</option>)}
      </select>
      <input placeholder="Title (optional)" value={title} onChange={(e) => setTitle(e.target.value)} />
      <input type="date" value={issued} onChange={(e) => setIssued(e.target.value)}
             aria-label="Issued on" title="Issued on" />
      <input type="date" value={expires} onChange={(e) => setExpires(e.target.value)}
             aria-label="Expires on" title="Expires on" />
      <input type="file" ref={fileRef} aria-label="File" />
      <button className="btn primary" onClick={submit} disabled={busy}>
        {busy ? 'Uploading…' : 'Upload'}
      </button>
    </div>
  )
}

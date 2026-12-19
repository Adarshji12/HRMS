/* CRM Settings → Quotation. Everything a new quotation is set up with.
 *
 * One screen, one Save: the style, the letterhead, numbering, payment details,
 * terms, footer and stamp. The server keeps the setup as one document
 * (schemas/crm.py QuotationSetup), so the form edits a copy of it and sends
 * the whole thing back. The logo and the stamp are the exception — they
 * upload the moment a file is chosen, because a file is not form state.
 *
 * Copied onto each quotation as it is created, so a change here never
 * rewrites a document already issued.
 */

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import '../../styles/crm.css'
import '../../styles/quotation-setup.css'
import { api, fetchImage } from '../../lib/api'
import { useQuery } from '../../lib/useQuery'
import { ErrorNote, Loading } from '../../components/ui'
import {
  IconAlert,
  IconBuilding,
  IconCard,
  IconCheck,
  IconDownload,
  IconEdit,
  IconMail,
  IconPanel,
  IconSearch,
  IconSheet,
  IconSliders,
  IconStar,
  IconUpload,
} from '../../components/Icons'
import { crm, crmError, type CrmSettings, type LetterheadTemplate, type QuotationSetup } from './api'
import { Dialog, Field } from './parts'
import { LETTERHEAD_TEMPLATES, LetterheadPage, withLetterheadDefaults } from './QuotationLetterhead'
import { useImage } from './QuotationPreview'

type Draft = {
  quotation_prefix: string
  quotation_validity_days: number
  quotation_terms: string
  setup: QuotationSetup
}

const FORMAT_EXAMPLES = ['{PREFIX}/{FY}/{SEQ}', '{PREFIX}-{YYYY}-{SEQ}', '{PREFIX}/{YY}{MM}/{SEQ}']

/** What the covering letter can name; filled in per quotation. */
const LETTER_TOKENS = ['{customer}', '{company}', '{number}', '{date}']

type SubTab = 'basics' | 'letterhead' | 'letter'

function fromSettings(row: CrmSettings): Draft {
  return {
    quotation_prefix: row.quotation_prefix,
    quotation_validity_days: row.quotation_validity_days,
    quotation_terms: row.quotation_terms ?? '',
    setup: { ...row.quotation_setup },
  }
}

/** The number a format gives today — the console's own rendering, for the
 *  preview while the format is being typed. The server's is the real one. */
function renderNumber(format: string, prefix: string, seq: string): string {
  const today = new Date()
  const fyStart = today.getMonth() >= 3 ? today.getFullYear() : today.getFullYear() - 1
  return (format || '{PREFIX}-{YYYY}-{SEQ}')
    .replace(/\{PREFIX\}/g, prefix)
    .replace(/\{FY\}/g, `${fyStart}-${String((fyStart + 1) % 100).padStart(2, '0')}`)
    .replace(/\{YYYY\}/g, String(today.getFullYear()))
    .replace(/\{YY\}/g, String(today.getFullYear() % 100).padStart(2, '0'))
    .replace(/\{MM\}/g, String(today.getMonth() + 1).padStart(2, '0'))
    .replace(/\{SEQ\}/g, seq)
}

export default function QuotationSetupPanel({ actionSlot }: { actionSlot?: HTMLElement | null }) {
  const settings = useQuery<CrmSettings>('crm-settings', () => crm.settings())
  const [draft, setDraft] = useState<Draft | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [subTab, setSubTab] = useState<SubTab>('basics')

  useEffect(() => {
    if (settings.data && !draft) setDraft(fromSettings(settings.data))
  }, [settings.data, draft])

  if (settings.loading && !settings.data) return <Loading />
  if (!settings.data || !draft) {
    return <ErrorNote>{crmError(settings.cause, 'Could not read the settings')}</ErrorNote>
  }

  const original = fromSettings(settings.data)
  /* The image flags are not form fields: an upload changes them on the server at
     once, so they are left out of the comparison and read live below. */
  const stripImages = (d: Draft) => {
    const { has_logo: _l, has_stamp: _s, images_version: _v, ...rest } = d.setup
    return { ...d, setup: rest }
  }
  const dirty = JSON.stringify(stripImages(draft)) !== JSON.stringify(stripImages(original))
  const setup = draft.setup
  const set = (patch: Partial<QuotationSetup>) =>
    setDraft((d) => (d ? { ...d, setup: { ...d.setup, ...patch } } : d))
  const setTop = (patch: Partial<Omit<Draft, 'setup'>>) => setDraft((d) => (d ? { ...d, ...patch } : d))

  // The server's preview is exact; once prefix or format is being edited, the
  // console shows the shape of it instead.
  const numberingEdited =
    draft.quotation_prefix !== original.quotation_prefix ||
    (setup.number_format ?? '') !== (original.setup.number_format ?? '')
  const preview = numberingEdited
    ? renderNumber(setup.number_format ?? '', draft.quotation_prefix || 'QT', '0001')
    : settings.data.quotation_next_number

  async function save() {
    if (!draft) return
    setBusy(true)
    setError(null)
    try {
      const { has_logo: _l, has_stamp: _s, images_version: _v, ...body } = draft.setup
      await crm.saveSettings({
        quotation_prefix: draft.quotation_prefix.trim(),
        quotation_validity_days: draft.quotation_validity_days,
        quotation_terms: draft.quotation_terms,
        quotation_setup: body as QuotationSetup,
      })
      await settings.reload()
      setDraft(null)
      setSaved(true)
      setTimeout(() => setSaved(false), 2000)
    } catch (err) {
      setError(crmError(err, 'Those settings could not be saved'))
    } finally {
      setBusy(false)
    }
  }

  function afterImage() {
    // Only the image flags change; keep what is being typed.
    void settings.reload()
  }

  const version = settings.data.quotation_setup.images_version
  const detailed = setup.style === 'detailed'
  // Only Detailed / Proposal has a letterhead and a covering letter to set up.
  const showing: SubTab = detailed ? subTab : 'basics'

  return (
    <div className="qs">
      {(() => {
        const actions = (
      <div className="qs-bar">
        {saved && <span className="crm-state crm-state-good">Saved</span>}
        {dirty && (
          <button type="button" className="link-btn" onClick={() => setDraft(original)}>
            Discard
          </button>
        )}
        <button type="button" className="btn btn-primary" onClick={save} disabled={busy || !dirty}>
          {busy ? 'Saving…' : 'Save changes'}
        </button>
      </div>
        )
        return actionSlot ? createPortal(actions, actionSlot) : actions
      })()}
      {error && <ErrorNote>{error}</ErrorNote>}

      <Card icon={<IconSheet size={16} />} title="Quotation style"
            badge={<span className="qs-active">Active: {original.setup.style === 'detailed' ? 'Detailed / Proposal' : 'Simple'}</span>}>
        <div className="qs-styles" role="radiogroup" aria-label="Quotation style">
          {([
            ['simple', 'Simple', '1 page'],
            ['detailed', 'Detailed / Proposal', 'Multi-page'],
          ] as const).map(([key, title, pages]) => (
            <button
              key={key}
              type="button"
              role="radio"
              aria-checked={setup.style === key}
              className={`qs-style${setup.style === key ? ' is-on' : ''}`}
              onClick={() => set({ style: key })}
            >
              <span className="qs-radio" aria-hidden />
              <span className="qs-style-text">
                <strong>{title} <em className="qs-tag">{pages}</em></strong>
              </span>
              <span className={`qs-thumb is-${key}`} aria-hidden><i /><i /><i /></span>
            </button>
          ))}
        </div>
        {setup.style !== original.setup.style && (
          <p className="qs-switch-note">
            <IconAlert size={14} /> Save to switch.
          </p>
        )}
      </Card>

      {detailed && (
        <div className="qs-subbar">
        <nav className="qs-subtabs" aria-label="Proposal setup">
          {([
            ['basics', 'Basics', <IconBuilding key="b" size={15} />],
            ['letterhead', 'Letterhead', <IconPanel key="l" size={15} />],
            ['letter', 'Letter & terms', <IconMail key="t" size={15} />],
          ] as const).map(([key, label, icon]) => (
            <button key={key} type="button" className={`qs-subtab${showing === key ? ' is-on' : ''}`}
                    aria-current={showing === key ? 'page' : undefined} onClick={() => setSubTab(key)}>
              {icon} {label}
            </button>
          ))}
        </nav>
        </div>
      )}

      {showing === 'letterhead' && <LetterheadPanel setup={setup} set={set} />}
      {showing === 'letter' && <LetterPanel setup={setup} set={set} />}

      {showing === 'basics' && <div className="qs-columns">
        <div className="qs-column">
          <Card icon={<IconBuilding size={16} />} title="Company details">
            <div className="crm-grid-2">
              <Field label="Company name">
                <input value={setup.company_name ?? ''} placeholder="Your company's registered name"
                       onChange={(e) => set({ company_name: e.target.value })} />
              </Field>
              <Field label="Phone">
                <input value={setup.phone ?? ''} placeholder="+91 98765 43210"
                       onChange={(e) => set({ phone: e.target.value })} />
              </Field>
              <Field label="Email">
                <input type="email" value={setup.email ?? ''} placeholder="sales@company.com"
                       onChange={(e) => set({ email: e.target.value })} />
              </Field>
              <Field label="Website">
                <input value={setup.website ?? ''} placeholder="www.company.com"
                       onChange={(e) => set({ website: e.target.value })} />
              </Field>
              <Field label="GSTIN" aside={gstState(setup.gstin) && <span className="qs-state">{gstState(setup.gstin)}</span>}>
                <input className="qs-mono" value={setup.gstin ?? ''} placeholder="22AAAAA0000A1Z5" maxLength={15}
                       onChange={(e) => set({ gstin: e.target.value.toUpperCase() })} />
              </Field>
              <Field label="Address">
                <textarea rows={2} value={setup.address ?? ''} placeholder="Building, street, area, city, PIN"
                          onChange={(e) => set({ address: e.target.value })} />
              </Field>
            </div>
            <ImageField kind="logo" label="Logo"
                        present={settings.data.quotation_setup.has_logo ?? false} version={version} onChange={afterImage} />
          </Card>

          <Card icon={<span className="qs-hash" aria-hidden>#</span>} title="Numbering & defaults">
            <div className="crm-grid-2">
              <Field label="Prefix">
                <input className="qs-mono" placeholder="QT" value={draft.quotation_prefix} maxLength={12}
                       onChange={(e) => setTop({ quotation_prefix: e.target.value })} />
              </Field>
              <Field label="Next number looks like">
                <span className="qs-affixed">
                  <input className="qs-mono" value={preview} readOnly tabIndex={-1} />
                  <span className="qs-affix qs-affix-tag" aria-hidden>Preview</span>
                </span>
              </Field>
              <div className="crm-form-wide">
                <Field label="Number format (optional)">
                  <input className="qs-mono" value={setup.number_format ?? ''} maxLength={40}
                         placeholder="{PREFIX}/{FY}/{SEQ}"
                         onChange={(e) => set({ number_format: e.target.value })} />
                </Field>
                <div className="qs-chips">
                  {FORMAT_EXAMPLES.map((example) => (
                    <button key={example} type="button" className="qs-chip"
                            onClick={() => set({ number_format: example })}>
                      {example}
                    </button>
                  ))}
                </div>
              </div>
              <Field label="Valid for (days)">
                <span className="qs-affixed">
                  <input className="qs-mono" placeholder="15" type="number" min={1} max={365} value={draft.quotation_validity_days}
                         onChange={(e) => setTop({ quotation_validity_days: Number(e.target.value) })} />
                  <span className="qs-affix" aria-hidden>days</span>
                </span>
              </Field>
              <Field label="Default GST %">
                <span className="qs-affixed">
                  <input className="qs-mono" placeholder="18" type="number" min={0} max={28} step="0.01" value={setup.default_gst}
                         onChange={(e) => set({ default_gst: e.target.value })} />
                  <span className="qs-affix" aria-hidden>%</span>
                </span>
              </Field>
            </div>
          </Card>
        </div>

        <div className="qs-column">
          <Card icon={<IconCard size={16} />} title="Payment details">
            <Toggle label="Bank transfer"
                    on={setup.bank_enabled} onChange={(on) => set({ bank_enabled: on })}>
              <div className="crm-grid-2">
                <Field label="Bank name">
                  <input placeholder="e.g. HDFC Bank" value={setup.bank_name ?? ''} onChange={(e) => set({ bank_name: e.target.value })} />
                </Field>
                <Field label="Account holder">
                  <input placeholder="e.g. Acme Industries Pvt Ltd" value={setup.account_name ?? ''} onChange={(e) => set({ account_name: e.target.value })} />
                </Field>
                <Field label="Account number">
                  <input className="qs-mono" placeholder="e.g. 50200012345678" value={setup.account_number ?? ''} inputMode="numeric"
                         onChange={(e) => set({ account_number: e.target.value })} />
                </Field>
                <Field label="IFSC">
                  <input className="qs-mono" value={setup.ifsc ?? ''} maxLength={11} placeholder="HDFC0001234"
                         onChange={(e) => set({ ifsc: e.target.value.toUpperCase() })} />
                </Field>
                <Field label="Branch">
                  <input placeholder="e.g. MG Road, Bengaluru" value={setup.branch ?? ''} onChange={(e) => set({ branch: e.target.value })} />
                </Field>
              </div>
            </Toggle>
            <Toggle label="UPI"
                    on={setup.upi_enabled} onChange={(on) => set({ upi_enabled: on })}>
              <div className="crm-grid-2">
                <Field label="UPI ID">
                  <input className="qs-mono" value={setup.upi_id ?? ''} placeholder="company@okhdfc"
                         onChange={(e) => set({ upi_id: e.target.value.trim() })} />
                </Field>
                <Field label="Payee name">
                  <input placeholder="e.g. Acme Industries" value={setup.upi_name ?? ''} onChange={(e) => set({ upi_name: e.target.value })} />
                </Field>
              </div>
            </Toggle>
          </Card>

          <Card icon={<IconStar size={16} />} title="Terms, footer & stamp">
            <Field label="Terms & conditions" aside={<span className="qs-count">{clauseCount(draft.quotation_terms)} {clauseCount(draft.quotation_terms) === 1 ? 'clause' : 'clauses'}</span>}>
              <textarea rows={4} value={draft.quotation_terms}
                        placeholder={'1. Prices are valid until the date stated above.\n2. 50% advance, balance before delivery.\n3. Taxes as applicable.'}
                        onChange={(e) => setTop({ quotation_terms: e.target.value })} />
            </Field>
            <div className="crm-grid-2">
              <Field label="Footer message">
                <textarea rows={2} value={setup.footer ?? ''}
                          placeholder="Thank you for your interest. We look forward to working with you."
                          onChange={(e) => set({ footer: e.target.value })} />
              </Field>
              <Field label="Authorised signatory">
                <input value={setup.signatory ?? ''} placeholder="Name printed under the signature line"
                       onChange={(e) => set({ signatory: e.target.value })} />
              </Field>
            </div>
            <ImageField kind="stamp" label="Company stamp"
                       
                        present={settings.data.quotation_setup.has_stamp ?? false} version={version} onChange={afterImage} />
          </Card>
        </div>
      </div>}
    </div>
  )
}

type SetFn = (patch: Partial<QuotationSetup>) => void

/** Detailed / Proposal → Letterhead: pick one of the layouts, then tune the header, footer and border,
 *  with a live preview built from the company details on Basics. */
const SWATCHES = ['#0b3a66', '#1d9bd7', '#0f766e', '#b91c1c', '#e11d48', '#7c3aed', '#ea580c', '#334155']

function Seg<T extends string>({ value, options, onChange, label }: { value: T; options: [T, string][]; onChange: (v: T) => void; label: string }) {
  return (
    <span className="lhs-seg" role="radiogroup" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={v} type="button" role="radio" aria-checked={value === v} className={value === v ? 'is-on' : ''} onClick={() => onChange(v)}>{text}</button>
      ))}
    </span>
  )
}

function Swatches({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  const custom = !SWATCHES.includes(value.toLowerCase())
  return (
    <span className="lhs-swatches" role="radiogroup" aria-label={label}>
      {SWATCHES.map((c) => (
        <button key={c} type="button" role="radio" aria-checked={value.toLowerCase() === c} aria-label={c}
                className={`lhs-swatch${value.toLowerCase() === c ? ' is-on' : ''}`} style={{ background: c }} onClick={() => onChange(c)} />
      ))}
      <label className={`lhs-custom${custom ? ' is-on' : ''}`}>
        <input type="color" value={value} onChange={(e) => onChange(e.target.value)} aria-label={`${label}, custom`} />
        Custom
      </label>
    </span>
  )
}

function LetterheadPanel({ setup: raw, set }: { setup: QuotationSetup; set: SetFn }) {
  const setup = withLetterheadDefaults(raw)
  const logo = useImage('logo', setup.has_logo, setup.images_version)
  const [viewing, setViewing] = useState<LetterheadTemplate | null>(null)
  const [printing, setPrinting] = useState(false)
  const settingsRef = useRef<HTMLElement>(null)

  useEffect(() => {
    if (!printing) return
    document.body.classList.add('lhp-open')
    const done = () => { document.body.classList.remove('lhp-open'); setPrinting(false) }
    const t = setTimeout(() => { window.print(); done() }, 120)
    return () => { clearTimeout(t); document.body.classList.remove('lhp-open') }
  }, [printing])

  const check = (key: 'show_tagline' | 'show_gstin_in_header' | 'show_cin' | 'show_pan' | 'show_address' | 'show_phone' | 'show_email' | 'show_website', label: string) => (
    <label className="lhs-check"><input type="checkbox" checked={setup[key]} onChange={(e) => set({ [key]: e.target.checked })} /> {label}</label>
  )
  const name = (key: LetterheadTemplate) => LETTERHEAD_TEMPLATES.find((t) => t.key === key)?.name ?? key

  return (
    <div className="lh-panel">
      <section className="card qs-card lht-card">
        <div className="qs-card-head">
          <span className="qs-card-icon" aria-hidden><IconPanel size={16} /></span>
          <div className="qs-card-titles"><h2>Letterhead templates</h2></div>
        </div>
        <div className="lht-grid">
          {LETTERHEAD_TEMPLATES.map((t) => {
            const on = setup.letterhead_template === t.key
            return (
              <article key={t.key} className={`lht-item${on ? ' is-on' : ''}`}>
                <button type="button" className="lht-thumb" onClick={() => setViewing(t.key)} aria-label={`Preview ${t.name}`}>
                  <LetterheadPage s={setup} logo={logo} template={t.key} width={150} />
                  <span className="lht-eye"><IconSearch size={14} /> Preview</span>
                  {on && <span className="lht-tick" aria-hidden><IconCheck size={13} /></span>}
                </button>
                <div className="lht-text">
                  <b>{t.name}</b>
                  <span>{t.blurb}</span>
                </div>
                <div className="lht-actions">
                  <button type="button" className={`btn btn-sm${on ? '' : ' btn-primary'}`} disabled={on} onClick={() => set({ letterhead_template: t.key })}>{on ? 'In use' : 'Use'}</button>
                  <button type="button" className="crm-icon-btn" title="Edit" aria-label={`Edit ${t.name}`}
                          onClick={() => { set({ letterhead_template: t.key }); settingsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }}><IconEdit size={14} /></button>
                  <button type="button" className="crm-icon-btn" title="Download" aria-label={`Download ${t.name}`}
                          onClick={() => { setViewing(t.key); setPrinting(true) }}><IconDownload size={14} /></button>
                </div>
              </article>
            )
          })}
        </div>
      </section>

      <section className="card qs-card lhs-card" ref={settingsRef}>
        <div className="qs-card-head">
          <span className="qs-card-icon" aria-hidden><IconSliders size={16} /></span>
          <div className="qs-card-titles"><h2>Letterhead settings</h2></div>
          <span className="qs-active">{name(setup.letterhead_template)}</span>
        </div>
        <div className="lhs-body">
          <div className="lhs-form">
            <div className="lhs-sec">Header</div>
            <div className="lhs-row">
              <span className="lhs-lbl">Logo position</span>
              <Seg label="Logo position" value={setup.letterhead_align} onChange={(v) => set({ letterhead_align: v })}
                   options={[['left', 'Left'], ['center', 'Center'], ['right', 'Right']]} />
              <span className="lhs-lbl">Show on</span>
              <Seg label="Header shows on" value={setup.header_show_on} onChange={(v) => set({ header_show_on: v })}
                   options={[['all', 'All pages'], ['first', 'First page only']]} />
            </div>
            <div className="lhs-field">
              <span className="lhs-lbl">Details shown in the header</span>
              <div className="lhs-checks">
                {check('show_tagline', 'Tagline')}{check('show_gstin_in_header', 'GSTIN')}{check('show_cin', 'CIN')}{check('show_pan', 'PAN')}
                {check('show_address', 'Address')}{check('show_phone', 'Phone / Mobile')}{check('show_email', 'Email')}{check('show_website', 'Website')}
              </div>
            </div>
            <div className="crm-grid-3 lhs-inputs">
              <Field label="Tagline">
                <input value={setup.tagline ?? ''} maxLength={160} placeholder="What your company does, in a line"
                       onChange={(e) => set({ tagline: e.target.value })} />
              </Field>
              <Field label="CIN">
                <input value={setup.cin ?? ''} maxLength={21} placeholder="U72200MH2020PTC123456"
                       onChange={(e) => set({ cin: e.target.value.toUpperCase() })} />
              </Field>
              <Field label="PAN">
                <input value={setup.pan ?? ''} maxLength={10} placeholder="AAACA1234B"
                       onChange={(e) => set({ pan: e.target.value.toUpperCase() })} />
              </Field>
            </div>
            <div className="lhs-row">
              <span className="lhs-lbl">Colour</span>
              <Swatches label="Header colour" value={setup.accent_color} onChange={(v) => set({ accent_color: v })} />
            </div>

            <div className="lhs-sec">Footer</div>
            <div className="lhs-row">
              <span className="lhs-lbl">Style</span>
              <Seg label="Footer style" value={setup.footer_style} onChange={(v) => set({ footer_style: v })}
                   options={[['band', 'Colour band'], ['line', 'Line + text'], ['none', 'None']]} />
              <span className="lhs-lbl">Show on</span>
              <Seg label="Footer shows on" value={setup.footer_show_on} onChange={(v) => set({ footer_show_on: v })}
                   options={[['all', 'All pages'], ['last', 'Last page only']]} />
              <span className="lhs-lbl">Alignment</span>
              <Seg label="Footer alignment" value={setup.footer_align} onChange={(v) => set({ footer_align: v })}
                   options={[['left', 'Left'], ['center', 'Center'], ['right', 'Right']]} />
            </div>
            <Field label="Footer details (up to 4 lines)">
              <textarea rows={3} value={setup.footer_lines ?? ''} maxLength={600}
                        placeholder={'Mfrs., Sales, Service, AMC & Rentals\nBranches : Mysuru | Hyderabad | Pune'}
                        onChange={(e) => set({ footer_lines: e.target.value.split('\n').slice(0, 4).join('\n') })} />
            </Field>
            <label className="lhs-check"><input type="checkbox" checked={setup.footer_contact} onChange={(e) => set({ footer_contact: e.target.checked })} /> Add a contact line (phone · email · website)</label>
            <div className="lhs-row">
              <span className="lhs-lbl">Colour</span>
              <Swatches label="Footer colour" value={setup.footer_color} onChange={(v) => set({ footer_color: v })} />
            </div>

            <div className="lhs-sec">Page border</div>
            <div className="lhs-row">
              <span className="lhs-lbl">Border</span>
              <Seg label="Page border" value={setup.page_border} onChange={(v) => set({ page_border: v })}
                   options={[['none', 'None'], ['thin', 'Thin'], ['double', 'Double']]} />
            </div>
          </div>

          <aside className="lhs-preview">
            <div className="lhs-sec">Live preview</div>
            <LetterheadPage s={setup} logo={logo} width={300} />
          </aside>
        </div>
      </section>

      {viewing && (
        <Dialog wide title={`${name(viewing)} letterhead`} onClose={() => setViewing(null)}
                footer={<>
                  <button type="button" className="btn" onClick={() => setViewing(null)}>Close</button>
                  <button type="button" className="btn" onClick={() => setPrinting(true)}><IconDownload size={14} /> Download</button>
                  {setup.letterhead_template !== viewing && (
                    <button type="button" className="btn btn-primary" onClick={() => { set({ letterhead_template: viewing }); setViewing(null) }}>Use this</button>
                  )}
                </>}>
          <div className="lhp-view">
            <div className="lhp-print"><LetterheadPage s={setup} logo={logo} template={viewing} width={520} /></div>
          </div>
        </Dialog>
      )}
    </div>
  )
}

/** Detailed / Proposal → Letter & terms: the covering letter, and the terms
 *  printed in their own sections after the price table. */
function LetterPanel({ setup, set }: { setup: QuotationSetup; set: SetFn }) {
  return (
    <div className="qs-columns">
      <Card icon={<IconMail size={16} />} title="Covering letter">
        <p className="qs-tokens">
          Fill-ins:{' '}
          {LETTER_TOKENS.map((token) => <code key={token}>{token}</code>)}
        </p>
        <Field label="Subject">
          <input value={setup.letter_subject ?? ''} maxLength={200}
                 placeholder="Proposal for {company} — {number}"
                 onChange={(e) => set({ letter_subject: e.target.value })} />
        </Field>
        <Field label="Greeting">
          <input value={setup.letter_greeting ?? ''} maxLength={120} placeholder="Dear {customer},"
                 onChange={(e) => set({ letter_greeting: e.target.value })} />
        </Field>
        <Field label="Letter">
          <textarea rows={7} value={setup.letter_body ?? ''} maxLength={4000}
                    placeholder={'Thank you for the opportunity to propose our services. Based on our discussion, we are pleased to share the scope and pricing below.\n\nWe look forward to working with you.'}
                    onChange={(e) => set({ letter_body: e.target.value })} />
        </Field>
        <Field label="Closing">
          <input value={setup.letter_closing ?? ''} maxLength={120} placeholder="Warm regards,"
                 onChange={(e) => set({ letter_closing: e.target.value })} />
        </Field>
      </Card>

      <Card icon={<IconStar size={16} />} title="Proposal terms">
        <Field label="Payment terms">
          <textarea rows={3} value={setup.payment_terms ?? ''}
                    placeholder="50% advance with the order, balance before delivery."
                    onChange={(e) => set({ payment_terms: e.target.value })} />
        </Field>
        <Field label="Delivery & timeline">
          <textarea rows={3} value={setup.delivery_terms ?? ''}
                    placeholder="Go-live within 15 working days of the advance."
                    onChange={(e) => set({ delivery_terms: e.target.value })} />
        </Field>
        <Field label="Warranty & support">
          <textarea rows={3} value={setup.warranty_terms ?? ''}
                    placeholder="12 months of support by phone and email, 10am–7pm, Monday to Saturday."
                    onChange={(e) => set({ warranty_terms: e.target.value })} />
        </Field>
      </Card>
    </div>
  )
}

function Card({ icon, title, badge, children }: { icon: ReactNode; title: string; badge?: ReactNode; children: ReactNode }) {
  return (
    <section className="card qs-card">
      <div className="qs-card-head">
        <span className="qs-card-icon" aria-hidden>{icon}</span>
        <div className="qs-card-titles">
          <h2>{title}</h2>
        </div>
        {badge}
      </div>
      <div className="qs-card-body">{children}</div>
    </section>
  )
}

/** Number of non-empty lines — one clause per line, as the terms are written. */
function clauseCount(text: string | null | undefined): number {
  return (text ?? '').split('\n').filter((line) => line.trim() !== '').length
}

const GST_STATES: Record<string, string> = {
  '01': 'Jammu & Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh', '05': 'Uttarakhand',
  '06': 'Haryana', '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh', '10': 'Bihar', '11': 'Sikkim',
  '12': 'Arunachal Pradesh', '13': 'Nagaland', '14': 'Manipur', '15': 'Mizoram', '16': 'Tripura',
  '17': 'Meghalaya', '18': 'Assam', '19': 'West Bengal', '20': 'Jharkhand', '21': 'Odisha',
  '22': 'Chhattisgarh', '23': 'Madhya Pradesh', '24': 'Gujarat', '26': 'Dadra & Nagar Haveli and Daman & Diu',
  '27': 'Maharashtra', '29': 'Karnataka', '30': 'Goa', '31': 'Lakshadweep', '32': 'Kerala', '33': 'Tamil Nadu',
  '34': 'Puducherry', '35': 'Andaman & Nicobar', '36': 'Telangana', '37': 'Andhra Pradesh', '38': 'Ladakh',
}

/** "24 · Gujarat" from a GSTIN's first two digits, or nothing while it is incomplete. */
function gstState(gstin: string | null | undefined): string | null {
  const code = (gstin ?? '').slice(0, 2)
  return GST_STATES[code] ? `${code} · ${GST_STATES[code]}` : null
}

function Toggle({ label, on, onChange, children }: {
  label: string; on: boolean; onChange: (on: boolean) => void; children: ReactNode
}) {
  return (
    <div className={`qs-toggle${on ? ' is-on' : ''}`}>
      <div className="qs-toggle-head">
        <span>
          <strong>{label}</strong>
        </span>
        <button type="button" role="switch" aria-checked={on} aria-label={label}
                className="qs-switch" onClick={() => onChange(!on)}>
          <span />
        </button>
      </div>
      {on && <div className="qs-toggle-body">{children}</div>}
    </div>
  )
}

/** Shows the stored image and replaces or removes it on the spot. */
function ImageField({ kind, label, present, version, onChange }: {
  kind: 'logo' | 'stamp'; label: string; present: boolean
  version: string | null | undefined; onChange: () => void
}) {
  const [src, setSrc] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!present) {
      setSrc(null)
      return
    }
    let objectUrl: string | null = null
    let cancelled = false
    fetchImage(`/api/v1/crm/settings/quotation-images/${kind}?v=${encodeURIComponent(version ?? '')}`)
      .then((url) => {
        if (cancelled) return URL.revokeObjectURL(url)
        objectUrl = url
        setSrc(url)
      })
      .catch(() => !cancelled && setSrc(null))
    return () => {
      cancelled = true
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [kind, present, version])

  async function send(file: File) {
    setBusy(true)
    setFailure(null)
    try {
      const body = new FormData()
      body.append('file', file)
      await api.upload(`/crm/settings/quotation-images/${kind}`, body)
      onChange()
    } catch (err) {
      setFailure(err instanceof Error ? err.message : 'That image could not be uploaded.')
    } finally {
      setBusy(false)
      if (input.current) input.current.value = ''
    }
  }

  async function remove() {
    setBusy(true)
    setFailure(null)
    try {
      await api.del(`/crm/settings/quotation-images/${kind}`)
      onChange()
    } catch (err) {
      setFailure(err instanceof Error ? err.message : 'That image could not be removed.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="qs-image">
      <span className="crm-field-label">{label}</span>
      <div className="qs-image-row">
        <div className="qs-image-box">{src ? <img src={src} alt={label} /> : <span>None</span>}</div>
        <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" hidden
               onChange={(e) => { const file = e.target.files?.[0]; if (file) void send(file) }} />
        <button type="button" className="btn" onClick={() => input.current?.click()} disabled={busy}>
          <IconUpload size={15} /> {busy ? 'Uploading…' : present ? 'Replace' : 'Upload'}
        </button>
        {present && (
          <button type="button" className="link-btn" onClick={remove} disabled={busy}>
            Remove
          </button>
        )}
      </div>
      {failure && <ErrorNote>{failure}</ErrorNote>}
    </div>
  )
}

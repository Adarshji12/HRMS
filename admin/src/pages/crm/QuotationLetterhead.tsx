/* The Detailed / Proposal letterhead, drawn once and used three ways: the template thumbnails and the live
 * preview in CRM Settings → Quotation → Letterhead, and the printed quotation itself (QuotationPreview).
 *
 * Five layouts, one set of settings (schemas/crm.py QuotationSetup): which company details the header
 * shows, where the logo sits, the footer band or rule, and an optional page border. */

import type { CSSProperties, ReactNode } from 'react'
import type { LetterheadTemplate, QuotationSetup } from './api'
import '../../styles/quotation-letterhead.css'

export const LETTERHEAD_TEMPLATES: { key: LetterheadTemplate; name: string; blurb: string }[] = [
  { key: 'banded', name: 'Banded', blurb: 'Full-width colour band across the top, details in white.' },
  { key: 'classic', name: 'Classic', blurb: 'Logo beside the company block, accent rule under it.' },
  { key: 'stripe', name: 'Stripe', blurb: 'A colour bar down the left edge, header beside it.' },
  { key: 'formal', name: 'Formal', blurb: 'Centred under the logo, name in spaced caps, double rule.' },
  { key: 'minimal', name: 'Minimal', blurb: 'Small logo, details on one line opposite, no rule.' },
]

type Setup = Pick<QuotationSetup,
  'company_name' | 'tagline' | 'address' | 'phone' | 'email' | 'website' | 'gstin' | 'cin' | 'pan'
  | 'show_gstin_in_header' | 'show_tagline' | 'show_cin' | 'show_pan' | 'show_address' | 'show_phone' | 'show_email' | 'show_website'
  | 'accent_color' | 'letterhead_align' | 'letterhead_template'
  | 'footer_style' | 'footer_align' | 'footer_lines' | 'footer_contact' | 'footer_color' | 'page_border'>

/** The letterhead fields with their defaults filled in, for a setup saved before they existed. */
export function withLetterheadDefaults<T extends Partial<QuotationSetup>>(s: T): T & Setup {
  return {
    letterhead_template: 'classic', letterhead_align: 'left', header_show_on: 'first', accent_color: '#0b3a66',
    show_gstin_in_header: true, show_tagline: true, show_cin: true, show_pan: true, show_address: true,
    show_phone: true, show_email: true, show_website: true,
    footer_style: 'none', footer_show_on: 'all', footer_align: 'center', footer_lines: null, footer_contact: false,
    footer_color: '#0b3a66', page_border: 'none',
    ...Object.fromEntries(Object.entries(s).filter(([, v]) => v !== undefined)),
  } as T & Setup
}

/** The colours as CSS variables, for the element that holds the header, the footer and the decor. */
export function letterheadVars(s: Setup): CSSProperties {
  return { ['--lh-accent' as string]: s.accent_color, ['--lh-foot' as string]: s.footer_color }
}

function details(s: Setup) {
  const contact = [s.show_phone && s.phone, s.show_email && s.email, s.show_website && s.website].filter(Boolean).join('  ·  ')
  const ids = [
    s.show_gstin_in_header && s.gstin ? `GSTIN ${s.gstin}` : null,
    s.show_cin && s.cin ? `CIN ${s.cin}` : null,
    s.show_pan && s.pan ? `PAN ${s.pan}` : null,
  ].filter(Boolean).join('  ·  ')
  return {
    tagline: s.show_tagline ? s.tagline : null,
    address: s.show_address ? s.address : null,
    contact: contact || null,
    ids: ids || null,
  }
}

/** The top of the page in the chosen layout. `template` overrides the saved one (for the thumbnails). */
export function LetterheadHeader({ s, logo, template }: { s: Setup; logo?: string | null; template?: LetterheadTemplate }) {
  const tpl = template ?? s.letterhead_template
  const d = details(s)
  const name = s.company_name || 'Your company name'
  const mark = logo ? <img className="lh-logo" src={logo} alt="" /> : null
  const lines = (
    <>
      {d.tagline && <div className="lh-tag">{d.tagline}</div>}
      {d.address && <div className="lh-line">{d.address}</div>}
      {d.contact && <div className="lh-line">{d.contact}</div>}
      {d.ids && <div className="lh-line">{d.ids}</div>}
    </>
  )

  if (tpl === 'minimal') {
    const one = [d.address, d.contact, d.ids].filter(Boolean).join('  ·  ')
    return (
      <header className="lh-head is-minimal">
        <div className="lh-mini-left">{logo && <img className="lh-logo is-small" src={logo} alt="" />}<b>{name}</b></div>
        {one && <span className="lh-mini-right">{one}</span>}
      </header>
    )
  }
  if (tpl === 'formal') {
    return (
      <header className="lh-head is-formal">
        {mark}
        <div className="lh-name is-caps">{name.toUpperCase()}</div>
        {lines}
        <div className="lh-double" />
      </header>
    )
  }
  return (
    <header className={`lh-head is-${tpl} is-${s.letterhead_align}`}>
      <div className="lh-row">
        {mark}
        <div className="lh-block">
          <div className="lh-name">{name}</div>
          {lines}
        </div>
      </div>
      {tpl === 'classic' && <><div className="lh-rule" /><div className="lh-rule2" /></>}
      {tpl === 'stripe' && <div className="lh-short" />}
    </header>
  )
}

/** The foot of the page: a colour band or a rule with up to four lines; nothing when the style is None. */
export function LetterheadFooter({ s }: { s: Setup }) {
  if (s.footer_style === 'none') return null
  const lines = (s.footer_lines ?? '').split('\n').map((line) => line.trim()).filter(Boolean).slice(0, 4)
  const contact = [s.phone, s.email, s.website].filter(Boolean).join('  ·  ')
  if (s.footer_contact && contact) lines.push(contact)
  return (
    <footer className={`lh-foot is-${s.footer_style} is-${s.footer_align}`}>
      {lines.length ? lines.map((line, i) => <div key={i} className={i === 0 ? 'is-first' : undefined}>{line}</div>) : <div className="is-first">{s.company_name || 'Your company name'}</div>}
    </footer>
  )
}

/** Things drawn on the whole page rather than in the flow: the Stripe bar and the page border.
 *  On screen they sit inside the sheet; in print they repeat on every page. */
export function LetterheadDecor({ s, template }: { s: Setup; template?: LetterheadTemplate }) {
  const tpl = template ?? s.letterhead_template
  return (
    <>
      {tpl === 'stripe' && <div className="lh-decor lh-stripe" aria-hidden />}
      {s.page_border !== 'none' && <div className={`lh-decor lh-border is-${s.page_border}`} aria-hidden />}
    </>
  )
}

/** A whole sample page at A4 proportions, scaled to `width` pixels: the thumbnails and the live preview. */
export function LetterheadPage({ s, logo, template, width, children }: {
  s: Setup; logo?: string | null; template?: LetterheadTemplate; width: number; children?: ReactNode
}) {
  const scale = width / 794
  return (
    <div className="lh-scaled" style={{ width, height: 1123 * scale }}>
      <div className="lh-page" style={{ ...letterheadVars(s), transform: `scale(${scale})` }}>
        <LetterheadDecor s={s} template={template} />
        <LetterheadHeader s={s} logo={logo} template={template} />
        <div className="lh-body">
          {children ?? (
            <>
              <div className="lh-meta"><span>Ref: QT/2026-27/0001</span><span>08 October 2026</span></div>
              <div className="lh-sample"><b>To,</b><b>M/s. Customer Company</b><i style={{ width: '38%' }} /><i style={{ width: '30%' }} /></div>
              <div className="lh-sample"><b>Sub: Commercial offer for …</b></div>
              <div className="lh-bars">{[92, 98, 70, 96, 88, 60].map((w, i) => <i key={i} style={{ width: `${w}%` }} />)}</div>
              <div className="lh-sample lh-sign"><b>{s.company_name || 'Your company name'}</b></div>
            </>
          )}
        </div>
        <LetterheadFooter s={s} />
      </div>
    </div>
  )
}

/* Quotation builder: header, customer/lead, items, letter (detailed), terms, notes. */
import { useMemo, useState } from 'react'
import { Bar, Btn, CheckField, DateField, FormGroup, FormScreen, SelectField, TextArea, TextField, need, useDebounced } from '../../kit'
import { Empty, ErrorBox, Sheet, Spinner, today, useLoad } from '../../ui'
import { useNav } from '../../nav'
import '../quotations.css'
import {
  crmq, daysFromToday, isDecided, phoneBad, priceQuotation, rs,
  type CustomerLite, type Item, type LeadLite, type Quotation, type QuotationDefaults,
} from './model'

interface Line {
  key: string
  product_id: string | null
  name: string
  description: string
  hsn_sac: string
  quantity: string
  rate: string
  discount: string
  discount_is_percent: boolean
  gst_percent: string
}
const uid = () => Math.random().toString(36).slice(2)
const blank = (gst = '0'): Line => ({ key: uid(), product_id: null, name: '', description: '', hsn_sac: '', quantity: '1', rate: '0', discount: '0', discount_is_percent: true, gst_percent: gst })

interface Init {
  existing: Quotation | null
  customer: CustomerLite | null
  lead: LeadLite | null
  defaults: QuotationDefaults | null
  items: Item[]
}

/** Entry point. `id` edits; `leadId` / `customerId` prefill a new quotation. */
export default function QuotationEditor({ id, leadId, customerId, onDone }: { id?: string; leadId?: string; customerId?: string; onDone?: () => void }) {
  const { data, error, loading, reload } = useLoad<Init>(async () => {
    const [defaults, items] = await Promise.all([
      crmq.defaults().catch(() => null),
      crmq.items().catch(() => [] as Item[]), // ERP catalogue may be outside this user's licence; lines then stay custom
    ])
    const existing = id ? await crmq.get(id) : null
    const customer = !id && customerId ? await crmq.customer(customerId).catch(() => null) : null
    const lead = !id && !customer && leadId ? await crmq.lead(leadId).catch(() => null) : null
    return { existing, customer, lead, defaults, items }
  }, [id, leadId, customerId])
  if (loading || !data) {
    return (<><Bar title={id ? 'Edit quotation' : 'New quotation'} />{error ? <ErrorBox text={error} retry={reload} /> : <Spinner />}</>)
  }
  return <EditorForm init={data} leadId={leadId} customerId={customerId} onDone={onDone} />
}

function EditorForm({ init, leadId, customerId, onDone }: { init: Init; leadId?: string; customerId?: string; onDone?: () => void }) {
  const { existing: ex, customer, lead, defaults, items } = init
  const defaultGst = defaults?.default_gst ?? '0'
  const setup = defaults?.setup ?? null
  const style = ex?.style ?? setup?.style ?? 'simple'
  const detailed = style === 'detailed'
  const decided = ex ? isDecided(ex.status) : false

  const [quoteDate, setQuoteDate] = useState(ex?.quote_date ?? today())
  const [validUntil, setValidUntil] = useState(ex ? ex.valid_until ?? '' : daysFromToday(defaults?.validity_days ?? 15))
  const party = ex ?? null
  const [custId, setCustId] = useState<string | null>(ex ? ex.customer_id : customer?.id ?? null)
  const [ldId, setLdId] = useState<string | null>(ex ? ex.lead_id : lead?.id ?? (customer ? null : leadId ?? null))
  const [name, setName] = useState(party?.customer_name ?? customer?.name ?? lead?.name ?? '')
  const [company, setCompany] = useState(party?.company ?? customer?.company ?? lead?.company ?? '')
  const [gstin, setGstin] = useState(party?.gstin ?? customer?.gstin ?? '')
  const initMobile = party?.mobile ?? customer?.mobile ?? lead?.mobile ?? ''
  const initWa = party ? party.whatsapp : customer ? customer.whatsapp : lead?.whatsapp ?? null
  const [mobile, setMobile] = useState(initMobile)
  const [whatsapp, setWhatsapp] = useState(initWa ?? '')
  const [sameWa, setSameWa] = useState(!initWa || initWa === initMobile)
  const [email, setEmail] = useState(party?.email ?? customer?.email ?? lead?.email ?? '')
  const [city, setCity] = useState(party?.city ?? customer?.city_name ?? lead?.city_name ?? '')
  const [state, setState] = useState(party?.state ?? customer?.state_name ?? lead?.state_name ?? '')
  const [pincode, setPincode] = useState(party?.pincode ?? customer?.pincode ?? lead?.pincode ?? '')
  const [billing, setBilling] = useState(party?.billing_address ?? customer?.address ?? lead?.address ?? '')
  const [sameShip, setSameShip] = useState(!ex?.shipping_address)
  const [shipping, setShipping] = useState(ex?.shipping_address ?? '')
  const [terms, setTerms] = useState(ex ? ex.terms ?? '' : defaults?.terms ?? '')
  const [notes, setNotes] = useState(ex?.notes ?? '')
  const tpl = !ex && detailed ? setup : null
  const [subject, setSubject] = useState(ex?.subject ?? tpl?.letter_subject ?? '')
  const [letterBody, setLetterBody] = useState(ex?.letter_body ?? tpl?.letter_body ?? '')
  const [paymentTerms, setPaymentTerms] = useState(ex?.payment_terms ?? tpl?.payment_terms ?? '')
  const [deliveryTerms, setDeliveryTerms] = useState(ex?.delivery_terms ?? tpl?.delivery_terms ?? '')
  const [warrantyTerms, setWarrantyTerms] = useState(ex?.warranty_terms ?? tpl?.warranty_terms ?? '')
  const [lines, setLines] = useState<Line[]>(() => {
    if (ex?.lines.length) return ex.lines.map((l) => ({ key: l.id ?? uid(), product_id: l.product_id, name: l.name, description: l.description ?? '', hsn_sac: l.hsn_sac ?? '', quantity: l.quantity, rate: l.rate, discount: l.discount, discount_is_percent: l.discount_is_percent, gst_percent: l.gst_percent }))
    const first = blank(defaultGst)
    // A quotation raised from a lead starts with the product the lead asked about.
    const p = lead?.product_id ? items.find((i) => i.id === lead.product_id) : null
    if (p) Object.assign(first, { product_id: p.id, name: p.name, hsn_sac: p.hsn_sac ?? '', rate: p.sale_price, gst_percent: p.gst_percent != null && p.gst_percent !== '' ? p.gst_percent : defaultGst })
    return [first]
  })
  const [picker, setPicker] = useState<null | 'customer' | 'lead'>(null)
  const [editParty, setEditParty] = useState(!(ex ? ex.lead_id || ex.customer_id : customer || lead))

  const home = (defaults?.home_state ?? '').trim().toLowerCase()
  const place = state.trim().toLowerCase()
  const interstate = Boolean(home && place && home !== place)
  const totals = useMemo(() => priceQuotation(lines, interstate), [lines, interstate])

  const patch = (key: string, p: Partial<Line>) => setLines((c) => c.map((l) => (l.key === key ? { ...l, ...p } : l)))
  function applyProduct(key: string, pid: string) {
    const p = items.find((i) => i.id === pid)
    setLines((c) => c.map((l) => l.key !== key ? l : {
      ...l, product_id: pid || null, name: l.name.trim() || p?.name || '', hsn_sac: p?.hsn_sac ?? '',
      rate: p ? p.sale_price : '0', gst_percent: p && p.gst_percent != null && p.gst_percent !== '' ? p.gst_percent : defaultGst,
    }))
  }
  function fromCustomer(c: CustomerLite) {
    setCustId(c.id); setLdId(null); setName(c.name); setCompany(c.company ?? ''); setGstin(c.gstin ?? '')
    setMobile(c.mobile); setWhatsapp(c.whatsapp ?? ''); setSameWa(!c.whatsapp || c.whatsapp === c.mobile)
    setEmail(c.email ?? ''); setCity(c.city_name ?? ''); setState(c.state_name ?? ''); setPincode(c.pincode ?? ''); setBilling(c.address ?? '')
    setEditParty(false)
  }
  function fromLead(l: LeadLite) {
    setLdId(l.id); setCustId(null); setName(l.name); setCompany(l.company ?? ''); setMobile(l.mobile)
    setWhatsapp(l.whatsapp ?? ''); setSameWa(!l.whatsapp || l.whatsapp === l.mobile); setEmail(l.email ?? '')
    setCity(l.city_name ?? ''); setState(l.state_name ?? ''); setPincode(l.pincode ?? ''); setBilling(l.address ?? '')
    setEditParty(false)
  }

  async function submit() {
    need(!decided, 'This quotation has been answered, so it can no longer be edited. Copy it to send a revision.')
    need(quoteDate, 'Quotation date is required.')
    const waVal = sameWa ? mobile : whatsapp
    need(!phoneBad(mobile), 'Enter a valid 10-digit mobile number.')
    need(!phoneBad(waVal), 'Enter a valid 10-digit WhatsApp number.')
    const real = lines.filter((l) => l.name.trim())
    need(real.length > 0, 'Add at least one item with a name.')
    const body = {
      quote_date: quoteDate, valid_until: validUntil || null, lead_id: ldId, customer_id: custId,
      customer_name: name || null, company: company || null, gstin: gstin || null, mobile: mobile || null,
      whatsapp: waVal || null, email: email || null, city: city || null, state: state || null, pincode: pincode || null,
      billing_address: billing || null, shipping_address: sameShip ? null : shipping || null,
      terms: terms || null, notes: notes || null, style,
      subject: subject || null, letter_body: letterBody || null, payment_terms: paymentTerms || null,
      delivery_terms: deliveryTerms || null, warranty_terms: warrantyTerms || null,
      lines: real.map((l) => ({
        product_id: l.product_id, name: l.name, description: l.description || null, hsn_sac: l.hsn_sac || null,
        quantity: l.quantity || '1', rate: l.rate || '0', discount: l.discount || '0',
        discount_is_percent: l.discount_is_percent, gst_percent: l.gst_percent || '0',
      })),
    }
    if (ex) await crmq.update(ex.id, body)
    else await crmq.create(body)
  }

  const dis = decided
  return (
    <FormScreen title={ex ? `Edit ${ex.number}` : 'New quotation'} sub={`${detailed ? 'Detailed / Proposal' : 'Simple'} quotation`}
      submitLabel={ex ? 'Save changes' : 'Save as draft'} onSubmit={submit} onDone={onDone}>
      {decided && <div className="err">This quotation has been answered, so it can no longer be edited. Copy it to send a revision.</div>}

      <FormGroup title="Document">
        <div className="qt-two">
          <DateField label="Date" required value={quoteDate} onChange={setQuoteDate} />
          <DateField label="Valid until" value={validUntil} onChange={setValidUntil} min={quoteDate} />
        </div>
        <small className="muted">{ex ? `Number ${ex.number} is fixed once saved.` : 'A number is reserved when you save.'}</small>
      </FormGroup>

      <FormGroup title="Customer details">
        {!dis && (
          <div className="qt-two">
            <Btn onClick={() => setPicker('customer')}>Pick customer</Btn>
            <Btn onClick={() => setPicker('lead')}>Pick lead</Btn>
          </div>
        )}
        <small className="muted">{ldId || custId ? `Fetched from the ${ldId ? 'lead' : 'customer'}; edits change this quotation only.` : 'Pick from My Customers or a lead, or fill the details by hand.'}</small>
        {state && <span className={`qt-tax ${interstate ? 'inter' : ''}`}>{interstate ? 'IGST · inter-state' : home ? 'CGST + SGST · same state' : 'Set your company state for the tax split'}</span>}
        {!editParty ? (
          <div className="qt-party">
            <b>{name || '—'}</b>{company && <span>{company}</span>}
            <div className="qt-pf"><i>Mobile</i><b>{mobile || '—'}</b></div>
            <div className="qt-pf"><i>Email</i><b>{email || '—'}</b></div>
            <div className="qt-pf"><i>GSTIN</i><b>{gstin || '—'}</b></div>
            <div className="qt-pf"><i>Place of supply</i><b>{[city, state, pincode].filter(Boolean).join(', ') || '—'}{interstate ? ' · IGST' : ''}</b></div>
            <div className="qt-pf"><i>Billing address</i><b>{billing || '—'}</b></div>
            {!dis && <Btn kind="ghost" onClick={() => setEditParty(true)}>Edit details</Btn>}
          </div>
        ) : (
          <>
            <TextField label="Customer name" value={name} onChange={(v) => { setName(v); if (custId) setCustId(null) }} placeholder="e.g. Rahul Sharma" />
            <TextField label="Company" value={company} onChange={setCompany} placeholder="e.g. Acme Industries Pvt Ltd" />
            <TextField label="GSTIN" value={gstin} onChange={(v) => setGstin(v.toUpperCase())} placeholder="22AAAAA0000A1Z5" />
            <TextField label="Mobile" value={mobile} inputMode="tel" maxLength={14} onChange={(v) => setMobile(v.replace(/[^\d+\s-]/g, ''))}
              error={phoneBad(mobile) ? 'Enter a valid 10-digit mobile number.' : null} placeholder="9876543210" />
            <TextField label="WhatsApp" value={sameWa ? mobile : whatsapp} inputMode="tel" maxLength={14}
              onChange={(v) => setWhatsapp(v.replace(/[^\d+\s-]/g, ''))} error={!sameWa && phoneBad(whatsapp) ? 'Enter a valid 10-digit WhatsApp number.' : null}
              placeholder={sameWa ? 'Uses the mobile number' : '9876543210'} />
            <CheckField label="WhatsApp same as mobile" value={sameWa} onChange={setSameWa} />
            <TextField label="Email" type="email" value={email} onChange={setEmail} placeholder="name@company.com" inputMode="email" />
            <TextField label="City" value={city} onChange={setCity} />
            <TextField label="State" value={state} onChange={setState} placeholder="e.g. Maharashtra" />
            <TextField label="Pincode" value={pincode} onChange={setPincode} inputMode="numeric" maxLength={12} />
            <TextArea label="Billing address" value={billing} onChange={setBilling} rows={2} placeholder="Building, street, area" />
          </>
        )}
        <CheckField label="Shipping address is the same" value={sameShip} onChange={setSameShip} />
        {!sameShip && <TextArea label="Shipping address" value={shipping} onChange={setShipping} rows={2} placeholder="Printed as a separate Ship To block" />}
      </FormGroup>

      <FormGroup title="Items">
        <small className="muted">Rate and GST come from the product master; changing them here does not move it.</small>
        {lines.map((l, i) => (
          <div className="qt-line" key={l.key}>
            <div className="between"><b>Item {i + 1}</b>
              <button type="button" className="link" disabled={dis} onClick={() => setLines((c) => (c.length === 1 ? [blank(defaultGst)] : c.filter((x) => x.key !== l.key)))}>Remove</button></div>
            {items.length > 0 && (
              <SelectField label="Product" value={l.product_id ?? ''} onChange={(v) => applyProduct(l.key, v)} placeholder="— Custom line —"
                options={items.filter((p) => p.is_active).map((p) => ({ value: p.id, label: `${p.name} · ${p.code}` }))} />
            )}
            <TextField label="Item name" required value={l.name} onChange={(v) => patch(l.key, { name: v })} placeholder="Item name as it should print" />
            <TextField label="Description" value={l.description} onChange={(v) => patch(l.key, { description: v })} placeholder="+ Description" />
            <TextField label="HSN / SAC" value={l.hsn_sac} onChange={(v) => patch(l.key, { hsn_sac: v })} maxLength={16} />
            <div className="qt-two">
              <TextField label="Qty" value={l.quantity} onChange={(v) => patch(l.key, { quantity: v })} inputMode="decimal" />
              <TextField label="Rate (₹)" value={l.rate} onChange={(v) => patch(l.key, { rate: v })} inputMode="decimal" />
              <TextField label="Discount" value={l.discount} onChange={(v) => patch(l.key, { discount: v })} inputMode="decimal" />
              <SelectField label="Discount type" value={l.discount_is_percent ? '%' : '₹'} onChange={(v) => patch(l.key, { discount_is_percent: v === '%' })}
                options={[{ value: '%', label: '%' }, { value: '₹', label: '₹ (amount)' }]} placeholder="%" />
              <TextField label="GST %" value={l.gst_percent} onChange={(v) => patch(l.key, { gst_percent: v })} inputMode="decimal" />
              <div className="qt-amt"><i>Amount</i><b>{rs(totals.lines[i]?.amount ?? 0)}</b></div>
            </div>
          </div>
        ))}
        <Btn onClick={() => setLines((c) => [...c, blank(defaultGst)])} disabled={dis}>+ Add item</Btn>
      </FormGroup>

      {detailed && (
        <FormGroup title="Proposal letter">
          <small className="muted">Printed above the items. {'{customer}'}, {'{company}'}, {'{number}'} and {'{date}'} are filled in.</small>
          <TextField label="Subject" value={subject} onChange={setSubject} maxLength={200} placeholder="Quotation for …" />
          <TextArea label="Covering letter" value={letterBody} onChange={setLetterBody} rows={4} placeholder="e.g. Thank you for your enquiry. Please find our quotation below." />
          <TextArea label="Payment terms" value={paymentTerms} onChange={setPaymentTerms} rows={3} placeholder="e.g. 50% advance, balance on delivery" />
          <TextArea label="Delivery terms" value={deliveryTerms} onChange={setDeliveryTerms} rows={3} placeholder="e.g. Within 7 working days of order" />
          <TextArea label="Warranty" value={warrantyTerms} onChange={setWarrantyTerms} rows={3} placeholder="e.g. 1 year against manufacturing defects" />
        </FormGroup>
      )}

      <FormGroup title="Terms & notes">
        <TextArea label="Terms & conditions" value={terms} onChange={setTerms} rows={3} hint="Defaults from CRM Settings." placeholder="e.g. Prices exclusive of GST" />
        <TextArea label="Internal notes" value={notes} onChange={setNotes} rows={2} hint="Not printed on the quotation." />
      </FormGroup>

      <FormGroup title="Totals (preview)">
        <div className="qt-totals">
          <div><span>Sub total</span><b>{rs(totals.sub_total)}</b></div>
          {totals.discount_total > 0 && <div><span>Discount</span><b>− {rs(totals.discount_total)}</b></div>}
          <div><span>Taxable value</span><b>{rs(totals.taxable_value)}</b></div>
          {interstate ? <div><span>IGST</span><b>{rs(totals.igst)}</b></div>
            : <><div><span>CGST</span><b>{rs(totals.cgst)}</b></div><div><span>SGST</span><b>{rs(totals.sgst)}</b></div></>}
          <div className="grand"><span>Grand total</span><b>{rs(totals.grand_total)}</b></div>
        </div>
        <small className="muted">A preview. The figures on the document are the ones the server computes when you save.</small>
      </FormGroup>

      {picker === 'customer' && <CustomerPicker onClose={() => setPicker(null)} onPick={(c) => { fromCustomer(c); setPicker(null) }} />}
      {picker === 'lead' && <LeadPicker onClose={() => setPicker(null)} onPick={(l) => { fromLead(l); setPicker(null) }} />}
    </FormScreen>
  )
}

function CustomerPicker({ onClose, onPick }: { onClose: () => void; onPick: (c: CustomerLite) => void }) {
  const all = useLoad(() => crmq.customers(), [])
  const [q, setQ] = useState('')
  const needle = q.trim().toLowerCase()
  const shown = (all.data ?? []).filter((c) => !needle || [c.name, c.company, c.mobile, c.code, c.city_name].some((v) => v?.toLowerCase().includes(needle)))
  return (
    <Sheet title="Pick a customer" onClose={onClose}>
      <input className="qt-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, company, mobile" />
      {all.loading ? <Spinner /> : all.error ? <ErrorBox text={all.error} retry={all.reload} /> : shown.length === 0 ? <Empty text="No customers match" /> :
        <div className="qt-picklist">{shown.slice(0, 100).map((c) => (
          <button type="button" key={c.id} onClick={() => onPick(c)}><b>{c.name}</b><small>{[c.code, c.company, c.mobile, c.city_name].filter(Boolean).join(' · ')}</small></button>
        ))}</div>}
    </Sheet>
  )
}
function LeadPicker({ onClose, onPick }: { onClose: () => void; onPick: (l: LeadLite) => void }) {
  const [q, setQ] = useState('')
  const dq = useDebounced(q)
  const res = useLoad(() => crmq.leads(dq.trim()), [dq])
  return (
    <Sheet title="Pick a lead" onClose={onClose}>
      <input className="qt-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, company, mobile, code" />
      {res.loading && !res.data ? <Spinner /> : res.error ? <ErrorBox text={res.error} retry={res.reload} /> : !res.data?.rows.length ? <Empty text="No leads match" /> :
        <div className="qt-picklist">{res.data.rows.map((l) => (
          <button type="button" key={l.id} onClick={() => onPick(l)}><b>{l.name}</b><small>{[l.code, l.company, l.mobile, l.city_name].filter(Boolean).join(' · ')}</small></button>
        ))}</div>}
    </Sheet>
  )
}

/** Open the editor from another module. */
export function useQuotationEditor() {
  const { push } = useNav()
  return (o: { id?: string; leadId?: string; customerId?: string; onDone?: () => void } = {}) => push(<QuotationEditor {...o} />)
}

/** Completing a visit: where it was (GPS), what was done, the customer's signature and an optional next follow-up. */
import { useEffect, useRef, useState } from 'react'
import { api } from '../../api'
import { Bar, Btn, CheckField, DateField, FormGroup, TextArea, TextField, useToast } from '../../kit'
import { useNav } from '../../nav'
import { fmtWhen, localToISO, todayISO, type Visit } from '../followups/common'
import '../visits.css'

type Where = { state: 'reading' } | { state: 'ok'; lat: number; lng: number; acc: number } | { state: 'denied'; why: string }

function Signature({ onChange }: { onChange: (drawn: boolean) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const drawing = useRef(false)
  const at = (e: React.PointerEvent) => {
    const r = canvas.current!.getBoundingClientRect()
    return [(e.clientX - r.left) * (canvas.current!.width / r.width), (e.clientY - r.top) * (canvas.current!.height / r.height)] as const
  }
  function down(e: React.PointerEvent) {
    const c = canvas.current?.getContext('2d'); if (!c) return
    drawing.current = true
    canvas.current!.setPointerCapture(e.pointerId)
    const [x, y] = at(e); c.beginPath(); c.moveTo(x, y)
  }
  function move(e: React.PointerEvent) {
    if (!drawing.current) return
    const c = canvas.current!.getContext('2d')!
    const [x, y] = at(e)
    c.lineWidth = 3; c.lineCap = 'round'; c.strokeStyle = '#111'; c.lineTo(x, y); c.stroke()
    onChange(true)
  }
  const clear = () => { const c = canvas.current; c?.getContext('2d')?.clearRect(0, 0, c.width, c.height); onChange(false) }
  return (
    <>
      <canvas ref={canvas} width={600} height={260} className="vs-pad" onPointerDown={down} onPointerMove={move} onPointerUp={() => { drawing.current = false }} />
      <div className="between"><small className="muted">Ask the customer to sign here</small><button type="button" className="link" onClick={clear}>Clear</button></div>
    </>
  )
}

export default function CompleteVisit({ visit, onDone }: { visit: Visit; onDone: () => void }) {
  const { pop } = useNav()
  const toast = useToast()
  const [where, setWhere] = useState<Where>({ state: 'reading' })
  const [work, setWork] = useState('')
  const [issue, setIssue] = useState('')
  const [fix, setFix] = useState('')
  const [parts, setParts] = useState(false)
  const [partsText, setPartsText] = useState('')
  const [paid, setPaid] = useState(false)
  const [amount, setAmount] = useState('')
  const [signed, setSigned] = useState(false)
  const [nextDate, setNextDate] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  function read() {
    setWhere({ state: 'reading' })
    if (!navigator.geolocation) { setWhere({ state: 'denied', why: 'This device cannot read a location.' }); return }
    navigator.geolocation.getCurrentPosition(
      (p) => setWhere({ state: 'ok', lat: p.coords.latitude, lng: p.coords.longitude, acc: Math.round(p.coords.accuracy) }),
      (e) => setWhere({ state: 'denied', why: e.code === 1 ? 'Location access was denied. Allow it for this app and try again.' : 'The location could not be read.' }),
      { enableHighAccuracy: true, timeout: 15000 },
    )
  }
  useEffect(read, [])

  const needs = [where.state === 'reading' && 'reading GPS', !work.trim() && 'activity details'].filter(Boolean) as string[]

  async function submit() {
    setBusy(true); setError(null)
    const lines = [
      work.trim(),
      issue.trim() && `Issue / complaint: ${issue.trim()}`,
      fix.trim() && `Resolution: ${fix.trim()}`,
      parts && partsText.trim() && `Parts / items used: ${partsText.trim()}`,
      paid && amount && `Payment received: ₹${amount}`,
      signed && 'Customer signature taken on site',
      where.state === 'ok' && `Location: ${where.lat.toFixed(5)}, ${where.lng.toFixed(5)} (±${where.acc}m)`,
    ].filter(Boolean)
    try {
      await api.post(`/crm/visits/${visit.id}/close`, { outcome: lines.join('\n'), next_follow_up_at: nextDate ? localToISO(`${nextDate}T10:00`) : null })
      toast('Visit completed'); onDone(); pop()
    } catch (e) { setError(e instanceof Error ? e.message : 'That visit could not be closed'); setBusy(false) }
  }

  return (
    <>
      <Bar title={`Complete Visit · ${visit.visit_no}`} sub={`${visit.customer_name ?? ''} · ${visit.visit_type_name ?? 'Visit'} · ${fmtWhen(visit.scheduled_at)}${visit.employee_name ? ` · ${visit.employee_name}` : ''}`} />
      <div className="form">
        {error && <div className="err">{error}</div>}
        <FormGroup title="Location">
          {where.state === 'reading' && <small className="muted">Reading GPS…</small>}
          {where.state === 'ok' && <small className="muted">{where.lat.toFixed(5)}, {where.lng.toFixed(5)} · ±{where.acc}m</small>}
          {where.state === 'denied' && <small className="red">{where.why}</small>}
          {where.state !== 'reading' && <button type="button" className="link" onClick={read}>Read again</button>}
        </FormGroup>
        <FormGroup title="Work done">
          <TextArea label="Work / Activity Details" required rows={3} value={work} onChange={setWork} placeholder="What was actually done at the customer's place" />
          <TextArea label="Issue / Complaint" rows={2} value={issue} onChange={setIssue} placeholder="What the customer reported" />
          <TextArea label="Resolution" rows={2} value={fix} onChange={setFix} placeholder="How it was settled" />
          <CheckField label="Parts / Items Used" value={parts} onChange={setParts} />
          {parts && <TextField label="Parts / items" value={partsText} onChange={setPartsText} placeholder="e.g. 2 × filter, 1 × belt" />}
          <CheckField label="Payment Received" value={paid} onChange={setPaid} />
          {paid && <TextField label="Amount in ₹" inputMode="decimal" value={amount} onChange={(v) => setAmount(v.replace(/[^\d.]/g, ''))} placeholder="0" />}
        </FormGroup>
        <FormGroup title="Customer confirmation">
          <small className="muted">{visit.otp_required ? 'The arrival code was checked when the visit started.' : 'This visit type does not require an OTP.'}</small>
        </FormGroup>
        <FormGroup title="Signature (optional)"><Signature onChange={setSigned} /></FormGroup>
        <FormGroup title="Next follow-up (optional)">
          <DateField label="Follow-up date" value={nextDate} min={todayISO()} onChange={setNextDate} />
        </FormGroup>
        <div className="formbar">
          <Btn onClick={pop}>Cancel</Btn>
          <Btn kind="primary" busy={busy} disabled={needs.length > 0} onClick={() => void submit()}>Complete Visit</Btn>
        </div>
        {needs.length > 0 && <small className="red">Still needed: {needs.join(', ')}</small>}
      </div>
    </>
  )
}

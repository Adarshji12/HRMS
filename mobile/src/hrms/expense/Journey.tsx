import { DateField, SelectField, TextField } from '../../kit'
import { money } from '../../ui'
import { toPaise } from './common'

export const MODES = ['Metro/Auto', 'Cab', 'Bus', 'Train', 'Own vehicle']
export type JRow = { spent_on: string; start: string; end: string; from: string; to: string; customer: string; so: string; mode: string; km: string; rate: string; fare: string; food: string; parking: string; remarks: string }
export const blankRow = (spent_on: string, mode = 'Metro/Auto'): JRow => ({ spent_on, start: '', end: '', from: '', to: '', customer: '', so: '', mode, km: '', rate: '', fare: '', food: '', parking: '', remarks: '' })

/** Fare = distance x rate when both are given; otherwise the typed fare. */
export function rowAmounts(r: JRow) {
  const km = r.km.trim() ? Number(r.km) : null
  const rate = toPaise(r.rate)
  const computed = km && rate ? Math.round(km * rate) : null
  const fare = computed ?? toPaise(r.fare) ?? 0
  const food = toPaise(r.food) ?? 0
  const parking = toPaise(r.parking) ?? 0
  return { km, rate, computed, fare, food, parking, grand: fare + food + parking }
}
export const rowFilled = (r: JRow) => Boolean(r.from.trim() || r.to.trim() || r.fare.trim() || r.food.trim() || r.parking.trim() || r.km.trim())
export const rowBad = (r: JRow) => !r.from.trim() || !r.to.trim() || rowAmounts(r).grand <= 0
export function journeyPayload(r: JRow) {
  const a = rowAmounts(r)
  return {
    spent_on: r.spent_on, start_time: r.start || null, end_time: r.end || null, from_location: r.from.trim(), to_location: r.to.trim(),
    customer_name: r.customer.trim() || null, so_number: r.so.trim() || null, conveyance_mode: r.mode.trim() || null, distance_km: a.km, rate_per_km: a.rate,
    conveyance_amount: a.fare, food_amount: a.food, parking_amount: a.parking, remarks: r.remarks.trim() || null,
  }
}

export function JourneyFields({ r, today, onChange }: { r: JRow; today: string; onChange: (p: Partial<JRow>) => void }) {
  const a = rowAmounts(r)
  return (
    <>
      <DateField label="Date" required value={r.spent_on} max={today} onChange={(v) => onChange({ spent_on: v })} />
      <div className="two" style={{ marginTop: 0 }}>
        <DateField label="Start time" type="time" value={r.start} onChange={(v) => onChange({ start: v })} />
        <DateField label="End time" type="time" value={r.end} onChange={(v) => onChange({ end: v })} />
      </div>
      <SelectField label="Mode of conveyance" value={r.mode} onChange={(v) => onChange({ mode: v })} placeholder="Mode" options={[...MODES, ...(MODES.includes(r.mode) || !r.mode ? [] : [r.mode])].map((m) => ({ value: m, label: m }))} />
      <TextField label="From (start location)" required value={r.from} maxLength={160} onChange={(v) => onChange({ from: v })} placeholder="Noida Sec-62" />
      <TextField label="To (end location)" required value={r.to} maxLength={160} onChange={(v) => onChange({ to: v })} placeholder="CDOT, Chattarpur" />
      <TextField label="Customer name" value={r.customer} maxLength={160} onChange={(v) => onChange({ customer: v })} />
      <TextField label="SO number" value={r.so} maxLength={60} onChange={(v) => onChange({ so: v })} />
      <div className="two" style={{ marginTop: 0 }}>
        <TextField label="Distance (km)" value={r.km} inputMode="decimal" onChange={(v) => onChange({ km: v })} />
        <TextField label="Rate per km (₹)" value={r.rate} inputMode="decimal" onChange={(v) => onChange({ rate: v })} />
      </div>
      {a.computed !== null
        ? <label className="ff"><span className="fl">Total fare</span><input readOnly className="ex-ro" value={money(a.computed)} /><small>Calculated: {r.km} km x {r.rate} per km</small></label>
        : <TextField label="Total fare (₹)" value={r.fare} inputMode="decimal" onChange={(v) => onChange({ fare: v })} hint="Type the fare, or give a distance and rate" />}
      <div className="two" style={{ marginTop: 0 }}>
        <TextField label="Food bill (₹)" value={r.food} inputMode="decimal" onChange={(v) => onChange({ food: v })} />
        <TextField label="Parking / toll (₹)" value={r.parking} inputMode="decimal" onChange={(v) => onChange({ parking: v })} />
      </div>
      <label className="ff"><span className="fl">Grand total</span><input readOnly className="ex-ro" value={a.grand ? money(a.grand) : ''} placeholder="0.00" /><small>Fare + food + parking</small></label>
      <TextField label="Remarks" value={r.remarks} maxLength={300} onChange={(v) => onChange({ remarks: v })} />
    </>
  )
}

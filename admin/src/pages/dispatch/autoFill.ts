/* Auto-fill for the Dispatch Management popups.
 *
 * Type a D.C Number (on a return: its Pick Up Challan), RMA No, Incident ID, Serial Number or Spare Code and leave the box (or press Enter):
 * the newest entry with that value in the earlier steps of the chain is found, and
 * its details fill the boxes that are still empty. Nothing already typed is ever
 * overwritten.
 *
 *   Return Detail    ← Dispatch Detail, Stock
 *   Handover to TRC  ← Return Detail, Dispatch Detail, Stock
 *   Receive from TRC ← Handover to TRC, Return Detail, Dispatch Detail, Stock
 *
 * By Spare Code, Stock is read first and only the spare's name, part number,
 * serial number and description are filled.
 *
 * Sources are read in order; a field is taken from the first source that has it,
 * so e.g. a receipt's Handover Date comes from the return when the handover has none.
 * The serial number of a fresh spare (Dispatch Detail, Stock) is not the faulty
 * unit's, so those sources fill Serial Number only when looked up by Spare Code. */

import { useRef, useState } from 'react'

type Row = Record<string, unknown>

export interface FillSource {
  label: string
  load: () => Promise<Row[]>
  /** A fresh spare's serial is not the faulty unit's: never copy Serial Number from here. */
  noSerial?: boolean
  /** The spare master (Stock): read first when looking up by Spare Code. */
  master?: boolean
}

export const LOOKUP_KEYS = ['dc_number', 'pickup_challan', 'rma_no', 'incident_id', 'serial_number', 'spare_code'] as const
/* A return's Pick Up Challan is its dispatch's D.C number, so it is looked up in the earlier entries' D.C Number. */
const LOOKS_IN: Record<string, string> = { pickup_challan: 'dc_number' }
const KEY_LABEL: Record<string, string> = { dc_number: 'D.C Number', pickup_challan: 'Pick Up Challan', rma_no: 'RMA No', incident_id: 'Incident ID', serial_number: 'Serial Number', spare_code: 'Spare Code' }

/* A spare code names a kind of spare, not a job: looked up by it, only the spare's own
   details are filled — never the RMA, incident, company or anything else of another job. */
const ONLY: Record<string, string[]> = { spare_code: ['spare_name', 'part_number', 'serial_number', 'spare_description'] }

export const isLookupKey = (key: string) => (LOOKUP_KEYS as readonly string[]).includes(key)

const norm = (v: unknown) => String(v ?? '').trim().toLowerCase()

export function useAutoFill(
  sources: FillSource[],
  fields: string[],
  values: Record<string, string>,
  setValues: (fn: (v: Record<string, string>) => Record<string, string>) => void,
) {
  const [note, setNote] = useState<string | null>(null)
  const cache = useRef(new Map<number, Row[]>())

  async function lookup(key: string) {
    const needle = norm(values[key])
    // Looked up every time (lists are cached): after clearing the filled boxes, the same value fills them again.
    if (!needle) return
    const patch: Record<string, string> = {}
    let from: string | null = null
    const order = sources.map((src, i) => ({ src, i }))
    if (key === 'spare_code') order.sort((a, b) => Number(Boolean(b.src.master)) - Number(Boolean(a.src.master)))
    const allowed = ONLY[key]
    for (const { src, i } of order) {
      // A D.C Number names a dispatch, not a stock entry: Stock is not searched by it.
      const col = LOOKS_IN[key] ?? key
      if (col === 'dc_number' && src.master) continue
      let rows = cache.current.get(i)
      if (!rows) {
        try { rows = await src.load() } catch { continue }
        cache.current.set(i, rows)
      }
      // Lists come newest first, so the first match is the latest entry.
      const hit = rows.find((r) => norm(r[col]) === needle)
      if (!hit) continue
      from ??= src.label
      for (const f of fields) {
        if (f === key || patch[f] !== undefined || values[f]?.trim()) continue
        if (allowed && !allowed.includes(f)) continue
        // By Spare Code the spare's own serial is wanted, so Stock / Dispatch Detail may give it.
        if (f === 'serial_number' && src.noSerial && key !== 'spare_code') continue
        const v = hit[f]
        if (v === null || v === undefined || v === '') continue
        patch[f] = f === 'qty' || f === 'rate' ? String(Number(v)) : String(v)
      }
    }
    const filled = Object.keys(patch)
    if (!from) { setNote(`No earlier entry with ${KEY_LABEL[key]} “${values[key].trim()}”.`); return }
    if (!filled.length) { setNote(`Found in ${from} — nothing empty to fill.`); return }
    // Apply only to boxes still empty: the person may have typed while this ran.
    setValues((v) => {
      const next = { ...v }
      for (const f of filled) if (!next[f]?.trim()) next[f] = patch[f]
      return next
    })
    setNote(`Filled ${filled.length} ${filled.length === 1 ? 'field' : 'fields'} from ${from}.`)
  }

  /** Props for a lookup box: look up when it is left or Enter is pressed. */
  const boxProps = (key: string) => (isLookupKey(key)
    ? {
        onBlur: () => void lookup(key),
        onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'Enter') { e.preventDefault(); void lookup(key) } },
        title: 'Leave the box or press Enter to fill the rest from earlier entries',
      }
    : {})

  return { note, boxProps }
}

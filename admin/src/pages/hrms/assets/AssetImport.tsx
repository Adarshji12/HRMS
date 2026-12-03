import { useState } from 'react'
import { api } from '../../../lib/api'
import { ImportDialog, type IoColumn } from '../../../components/ImportExport'
import { CATEGORY_LABEL, toCategorySlug, type Asset } from './assetLib'

/* The columns follow the All assets list and its export, so a downloaded sheet can be edited and brought back in. */
const COLUMNS: IoColumn<Asset>[] = [
  { key: 'user_name', label: 'User name', sample: 'Rahul Sharma', get: (a) => a.user_name },
  { key: 'po_number', label: 'PO number', sample: 'PO-2026-0183', get: (a) => a.invoice_number },
  { key: 'make', label: 'Make', sample: 'HP', get: (a) => a.brand },
  { key: 'model', label: 'Model', sample: 'LaserJet 1020', get: (a) => a.model_name },
  { key: 'serial', label: 'Serial number', sample: 'SN-4821', get: (a) => a.serial_number },
  { key: 'category', label: 'Asset type', required: true, sample: 'Printer', get: (a) => a.category },
  { key: 'start_date', label: 'Start date', sample: '05-01-2026', get: (a) => a.purchase_date },
  { key: 'end_date', label: 'End date', sample: '04-01-2027', get: (a) => a.warranty_expiry },
  { key: 'sla', label: 'SLA', sample: '4 hour response, next business day onsite', get: (a) => a.sla },
  { key: 'pincode', label: 'Pincode', sample: '110001', get: (a) => a.pincode },
  { key: 'city', label: 'City', sample: 'Delhi', get: (a) => a.city },
  { key: 'state', label: 'State', sample: 'Delhi', get: (a) => a.state },
  { key: 'address', label: 'Address', sample: '12 Main Road', get: (a) => a.address },
]

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

/** 2026-01-05, 05-01-2026, 05/01/2026 or 5 Jan 2026 → 2026-01-05. Blank stays blank. */
function toIsoDate(text: string, label: string): string | null {
  const t = text.trim()
  if (!t) return null
  let y: number, m: number, d: number
  let hit: RegExpMatchArray | null
  if ((hit = t.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/))) { y = +hit[1]; m = +hit[2]; d = +hit[3] }
  else if ((hit = t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/))) { d = +hit[1]; m = +hit[2]; y = +hit[3] }
  else if ((hit = t.match(/^(\d{1,2})[ -]([A-Za-z]{3})[a-z]*[ ,-]+(\d{4})/)) && MONTHS.includes(hit[2].toLowerCase())) { d = +hit[1]; m = MONTHS.indexOf(hit[2].toLowerCase()) + 1; y = +hit[3] }
  else throw new Error(`${label} “${t}” is not a date (use dd-mm-yyyy)`)
  const real = new Date(Date.UTC(y, m - 1, d))
  if (real.getUTCFullYear() !== y || real.getUTCMonth() !== m - 1 || real.getUTCDate() !== d) throw new Error(`${label} “${t}” is not a real date`)
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

function build(r: Record<string, string>): Record<string, unknown> {
  const wanted = r.category.trim().toLowerCase().replace(/[\s_-]+/g, ' ')
  const known = Object.entries(CATEGORY_LABEL).find(([key, label]) => key.replace(/_/g, ' ') === wanted || label.toLowerCase() === wanted)
  const category = known ? known[0] : toCategorySlug(r.category)
  if (!category) throw new Error('Asset type is required')
  const clean = (v: string | undefined) => v?.trim() || null
  return {
    asset_tag: null, // numbered by the server
    category,
    user_name: clean(r.user_name),
    invoice_number: clean(r.po_number),
    brand: clean(r.make),
    model_name: clean(r.model),
    serial_number: clean(r.serial),
    purchase_date: toIsoDate(r.start_date ?? '', 'Start date'),
    warranty_expiry: toIsoDate(r.end_date ?? '', 'End date'),
    sla: clean(r.sla),
    pincode: clean(r.pincode),
    city: clean(r.city),
    state: clean(r.state),
    address: clean(r.address),
    status: 'available',
    renewal_cycle: 'none',
    reminder_days: 30,
    auto_renew: false,
  }
}

/** The Import button on All assets, and the dialog it opens. */
export default function AssetImport({ onDone }: { onDone: () => void }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" className="btn" title="Import assets from a CSV file" aria-label="Import assets" onClick={() => setOpen(true)}>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M12 15V3M7 8l5-5 5 5M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4" />
        </svg>
      </button>
      {open && (
        <ImportDialog name="assets" columns={COLUMNS} build={build} save={(body) => api.post('/assets', body)}
                      onClose={() => setOpen(false)} onDone={() => { setOpen(false); onDone() }} />
      )}
    </>
  )
}

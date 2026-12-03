import { useState } from 'react'
import { api } from '../../../lib/api'
import { ImportDialog, type IoColumn } from '../../../components/ImportExport'
import { ASSET_STATUS_LABEL, CATEGORY_LABEL, CYCLE_LABEL, toCategorySlug, type Asset } from './assetLib'

/* The columns follow the All assets list and its export, so a downloaded sheet can be edited and brought back in. */
const COLUMNS: IoColumn<Asset>[] = [
  { key: 'asset_tag', label: 'Asset tag', required: true, sample: 'MS365-001', get: (a) => a.asset_tag },
  { key: 'name', label: 'Name', sample: 'Microsoft 365 Business', get: (a) => a.name },
  { key: 'category', label: 'Category', required: true, sample: 'Software licence', get: (a) => a.category },
  { key: 'brand', label: 'Brand', sample: 'Microsoft', get: (a) => a.brand },
  { key: 'model', label: 'Model', sample: 'Business Standard', get: (a) => a.model_name },
  { key: 'serial', label: 'Serial', sample: '', get: (a) => a.serial_number },
  { key: 'status', label: 'Status', sample: 'Available', get: (a) => a.status },
  { key: 'location', label: 'Location', sample: 'Head office', get: (a) => a.location },
  { key: 'vendor', label: 'Vendor', sample: 'Microsoft India', get: (a) => a.vendor },
  { key: 'invoice', label: 'Invoice', sample: 'INV-2026-0183', get: (a) => a.invoice_number },
  { key: 'purchase_date', label: 'Purchase date', sample: '05-01-2026', get: (a) => a.purchase_date },
  { key: 'purchase_cost', label: 'Purchase cost', sample: '12000', get: (a) => (a.purchase_cost_paise == null ? null : a.purchase_cost_paise / 100) },
  { key: 'warranty', label: 'Warranty till', sample: '', get: (a) => a.warranty_expiry },
  { key: 'renewal_due', label: 'Renewal due', sample: '05-01-2027', get: (a) => a.renewal_date },
  { key: 'renewal_cycle', label: 'Renewal cycle', sample: 'Yearly', get: (a) => a.renewal_cycle },
  { key: 'renewal_cost', label: 'Renewal cost', sample: '12000', get: (a) => (a.renewal_cost_paise == null ? null : a.renewal_cost_paise / 100) },
  { key: 'notes', label: 'Notes', sample: '10 users', get: (a) => a.notes },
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

function toPaiseAmount(text: string, label: string): number | null {
  const t = text.replace(/[₹,\s]|rs\.?/gi, '')
  if (!t) return null
  const n = Number(t)
  if (!Number.isFinite(n) || n < 0) throw new Error(`${label} “${text}” is not an amount`)
  return Math.round(n * 100)
}

/** A label or the stored value → the stored value. */
function pick(text: string, labels: Record<string, string>, what: string): string {
  const t = text.trim().toLowerCase().replace(/[\s_-]+/g, ' ')
  const hit = Object.entries(labels).find(([key, label]) => key.replace(/_/g, ' ') === t || label.toLowerCase() === t)
  if (!hit) throw new Error(`${what} “${text}” is not one of: ${Object.values(labels).join(', ')}`)
  return hit[0]
}

function build(r: Record<string, string>): Record<string, unknown> {
  const wanted = r.category.trim().toLowerCase().replace(/[\s_-]+/g, ' ')
  const known = Object.entries(CATEGORY_LABEL).find(([key, label]) => key.replace(/_/g, ' ') === wanted || label.toLowerCase() === wanted)
  const category = known ? known[0] : toCategorySlug(r.category)
  if (!category) throw new Error('Category is required')
  const status = r.status ? pick(r.status, { available: ASSET_STATUS_LABEL.available, under_repair: ASSET_STATUS_LABEL.under_repair, retired: ASSET_STATUS_LABEL.retired }, 'Status') : 'available'
  const renewalDate = toIsoDate(r.renewal_due ?? '', 'Renewal due')
  const cycle = renewalDate ? (r.renewal_cycle ? pick(r.renewal_cycle, CYCLE_LABEL, 'Renewal cycle') : 'yearly') : 'none'
  return {
    asset_tag: r.asset_tag.trim(),
    name: r.name?.trim() || null,
    category,
    brand: r.brand?.trim() || null,
    model_name: r.model?.trim() || null,
    serial_number: r.serial?.trim() || null,
    location: r.location?.trim() || null,
    status,
    vendor: r.vendor?.trim() || null,
    invoice_number: r.invoice?.trim() || null,
    purchase_date: toIsoDate(r.purchase_date ?? '', 'Purchase date'),
    purchase_cost_paise: toPaiseAmount(r.purchase_cost ?? '', 'Purchase cost'),
    warranty_expiry: toIsoDate(r.warranty ?? '', 'Warranty till'),
    renewal_date: renewalDate,
    renewal_cycle: cycle,
    renewal_cost_paise: renewalDate ? toPaiseAmount(r.renewal_cost ?? '', 'Renewal cost') : null,
    reminder_days: 30,
    auto_renew: false,
    notes: r.notes?.trim() || null,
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

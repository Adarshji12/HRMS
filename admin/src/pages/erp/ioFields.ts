/* The import template and export of a list follow its add / edit form: a field
 * hidden on the form drops out, a mandatory one is required, and the columns
 * come in the order the form shows its fields. */

import type { IoColumn } from '../../components/ImportExport'
import type { FieldMode } from '../../components/ViewSettings'

/** An import / export column; `field` names the form field it stands for when its key differs. */
export type FormIo<T> = IoColumn<T> & { field?: string }

export function formIo<T>(io: FormIo<T>[], form: { mode: (key: string) => FieldMode; order: string[] }): IoColumn<T>[] {
  const fieldOf = (c: FormIo<T>) => c.field ?? c.key
  const at = (c: FormIo<T>) => {
    const i = form.order.indexOf(fieldOf(c))
    return i < 0 ? Number.MAX_SAFE_INTEGER : i
  }
  return io
    .map((c, i) => ({ c, i }))
    .filter(({ c }) => form.mode(fieldOf(c)) !== 'hide')
    .sort((a, b) => at(a.c) - at(b.c) || a.i - b.i)
    .map(({ c }) => (form.mode(fieldOf(c)) === 'mandatory' ? { ...c, required: true } : c))
}

/** A yes / no cell of an import row: blank gives the fallback. */
export function yesNo(v: string | undefined, label: string, fallback = false): boolean {
  const t = (v ?? '').trim().toLowerCase()
  if (!t) return fallback
  if (['yes', 'y', 'true', '1'].includes(t)) return true
  if (['no', 'n', 'false', '0'].includes(t)) return false
  throw new Error(`${label} must be yes or no`)
}

/** A number cell of an import row (commas, ₹ and % are dropped): blank gives the fallback. */
export function numCell(v: string | undefined, label: string, fallback: string | null = null): string | null {
  const t = (v ?? '').replace(/[,₹%\s]/g, '')
  if (!t) return fallback
  if (!/^\d+(\.\d+)?$/.test(t)) throw new Error(`${label} must be a number`)
  return t
}

/** A date cell written YYYY-MM-DD: blank gives null. */
export function dateCell(v: string | undefined, label: string): string | null {
  const t = (v ?? '').trim()
  if (!t) return null
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) throw new Error(`${label} must be written as YYYY-MM-DD`)
  return t
}

/** An enum cell: matches the stored value or the label the form shows. */
export function pickCell(v: string | undefined, label: string, options: Array<[string, string]>, fallback: string): string {
  const t = (v ?? '').trim().toLowerCase()
  if (!t) return fallback
  const hit = options.find(([k, l]) => k.toLowerCase() === t || l.toLowerCase() === t)
  if (!hit) throw new Error(`${label} must be one of: ${options.map(([, l]) => l).join(', ')}`)
  return hit[0]
}

import { FieldSettings, useFieldModes, type FieldDef, type FieldSection } from '../../components/ViewSettings'

/* Show / Hide / Mandatory for the Dispatch Management forms (New dispatch, Return, Handover, Receive).
   Header and footer boxes are in the 'head' section, the spare table's columns in 'lines'. */
export const FORM_SECTIONS: FieldSection[] = [
  { id: 'head', label: 'Details' },
  { id: 'lines', label: 'Spare details (table columns)' },
]

const filled = (v: unknown) => (typeof v === 'boolean' ? true : String(v ?? '').trim() !== '')

export function useFormFields(formKey: string, defs: FieldDef[]) {
  const f = useFieldModes(formKey, defs)
  return {
    ...f,
    /** Shown on the form (shown or mandatory). */
    on: (key: string) => f.mode(key) !== 'hide',
    /** Must be filled in. */
    req: (key: string) => f.mode(key) === 'mandatory',
    /** The first mandatory box left empty, as a message; null when all are filled. Fixed fields the form checks itself. */
    missing(head: Record<string, unknown>, lines: Array<Record<string, unknown> | null>): string | null {
      for (const d of defs) {
        if (d.section === 'head' && !d.fixed && f.mode(d.key) === 'mandatory' && !filled(head[d.key])) return `Fill in ${d.label}.`
      }
      for (const [n, l] of lines.entries()) {
        if (!l) continue
        for (const d of defs) {
          if (d.section === 'lines' && !d.fixed && f.mode(d.key) === 'mandatory' && !filled(l[d.key])) return `Line ${n + 1}: fill in ${d.label}.`
        }
      }
      return null
    },
  }
}

export function FormFieldsButton({ defs, fields, title }: { defs: FieldDef[]; fields: ReturnType<typeof useFormFields>; title: string }) {
  return (
    <FieldSettings defs={defs} sections={FORM_SECTIONS} modes={fields.modes} order={fields.order}
                   onSave={fields.save} onReset={fields.reset} title={title} noArrange />
  )
}

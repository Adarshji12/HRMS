import { FieldSettings, useFieldModes, type FieldDef, type FieldSection } from '../../components/ViewSettings'
import type { IoColumn } from '../../components/ImportExport'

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
    /** The first mandatory box left empty, as a message; null when all are filled. Fixed line columns the form checks itself; fixed head boxes are checked here. */
    missing(head: Record<string, unknown>, lines: Array<Record<string, unknown> | null>): string | null {
      for (const d of defs) {
        if (d.section === 'head' && f.mode(d.key) === 'mandatory' && !filled(head[d.key])) return `Fill in ${d.label}.`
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

export { useFormColumns } from '../../components/ViewSettings'

/** The Import template and Export of a list, cut to its form: the form's fields in the form's order, a field hidden on the
 *  form left out, one mandatory on the form required in the file too. */
export function useFormIo<T>(formKey: string, form: FieldDef[], io: IoColumn<T>[]): IoColumn<T>[] {
  const f = useFieldModes(formKey, form)
  const byKey = new Map(io.map((c) => [c.key, c]))
  return form.filter((d) => byKey.has(d.key) && f.mode(d.key) !== 'hide')
    .map((d) => ({ ...byKey.get(d.key)!, required: f.mode(d.key) === 'mandatory' }))
}

/** The one example row of a Dispatch Management import template: a value for every text box. */
export const DEMO: Record<string, string> = {
  dc_number: 'SDC/26-27/0001', pickup_challan: 'PC/26-27/0001', company_name: 'Acme Pvt Ltd', location: 'Delhi',
  docket_no: 'DK12345', received_by: 'Ramesh Kumar', logistics_remarks: 'Physically OK', serial_number: 'SN123456',
  spare_name: 'Power supply', rma_no: 'RMA-1024', incident_id: 'INC-5531', part_number: 'PS-500',
  spare_description: '500W PSU', final_remarks: 'Sent for repair', reported_fault: 'No power', use_spares: 'Fuse',
  fault_finding: 'Blown fuse', repair_done: 'Fuse replaced', remarks: 'Urgent',
}

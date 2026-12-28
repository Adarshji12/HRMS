/* Dispatch Management → Settings. DC ID format: how the D.C number of a new Dispatch Detail entry is built.
 * Numbers already given out keep the look they had. */

import { useEffect, useState } from 'react'
import '../../styles/crm.css'
import '../../styles/dispatchSettings.css'
import { useQuery } from '../../lib/useQuery'
import { ErrorNote, Loading } from '../../components/ui'
import { IconCheck, IconSheet } from '../../components/Icons'
import { erp, type DcFormat } from '../erp/api'
import { Field, useRun } from '../erp/parts'

const SEPARATORS: Array<[DcFormat['separator'], string]> = [['/', 'Slash  /'], ['-', 'Dash  -'], ['', 'None']]
const YEARS: Array<[DcFormat['year'], string]> = [['short', '26-27'], ['long', '2026-27'], ['none', 'No year']]

/** The number as the server will build it, from the form as it stands. */
function compose(f: { prefix: string; separator: string; year: string; digits: number }, n: number): string {
  const now = new Date()
  const start = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1
  const yy = (y: number) => String(y % 100).padStart(2, '0')
  const year = f.year === 'short' ? `${yy(start)}-${yy(start + 1)}` : f.year === 'long' ? `${start}-${yy(start + 1)}` : ''
  return [f.prefix.toUpperCase(), year, String(Math.max(n, 0)).padStart(f.digits, '0')].filter(Boolean).join(f.separator)
}

export default function DispatchSettings() {
  return (
    <div className="crm dps">
      <FormatCard kind="dc" />
      <FormatCard kind="pc" />
    </div>
  )
}

const KINDS = {
  dc: { title: 'DC ID format', blurb: 'How the D.C number of a new Dispatch Detail entry is made.', example: 'SDC', next: 'Next D.C number',
        load: () => erp.dcFormat(), save: (b: Record<string, unknown>) => erp.saveDcFormat(b) },
  pc: { title: 'Pick Up Challan format', blurb: 'How the Pick Up Challan of a new Return Detail entry is made.', example: 'PC', next: 'Next Pick Up Challan',
        load: () => erp.pcFormat(), save: (b: Record<string, unknown>) => erp.savePcFormat(b) },
} as const

function FormatCard({ kind }: { kind: keyof typeof KINDS }) {
  const k = KINDS[kind]
  const saved = useQuery(`dispatch-${kind}-format`, () => k.load())
  const [form, setForm] = useState<{ prefix: string; separator: DcFormat['separator']; year: DcFormat['year']; digits: number; next: string } | null>(null)
  const { busy, error, run } = useRun()
  const [done, setDone] = useState(false)

  useEffect(() => {
    const d = saved.data
    if (d) setForm({ prefix: d.prefix, separator: d.separator, year: d.year, digits: d.digits, next: String(d.next_number) })
  }, [saved.data])

  if (saved.error) return <ErrorNote>{String(saved.error)}</ErrorNote>
  if (!form || !saved.data) return <Loading />

  const set = (patch: Partial<typeof form>) => { setForm({ ...form, ...patch }); setDone(false) }
  const nextNo = Number(form.next) || 0
  const badPrefix = !/^[A-Za-z0-9]*$/.test(form.prefix)
  const yearChanged = (saved.data.year === 'none') !== (form.year === 'none')

  function save() {
    if (!form) return
    const body: Record<string, unknown> = { prefix: form.prefix.trim(), separator: form.separator, year: form.year, digits: form.digits }
    // The next number only goes with the year mode it was read for; a new mode starts its own count.
    if (!yearChanged && nextNo !== saved.data?.next_number) body.next_number = nextNo
    void run(async () => { await k.save(body); saved.reload(); setDone(true) }, `The ${k.title} could not be saved`)
  }

  const saveBtn = (
    <button className="btn btn-primary" disabled={busy || badPrefix || (!yearChanged && nextNo < saved.data.next_number)} onClick={save}>
      <IconCheck size={14} /> {busy ? 'Saving…' : 'Save'}
    </button>
  )

  return (
      <section className="card dps-card">
        <header className="dps-head">
          <i className="dps-ic" aria-hidden><IconSheet size={15} /></i>
          <div className="dps-head-t">
            <h2>{k.title}</h2>
            <p>{k.blurb}</p>
          </div>
          {(error || badPrefix) && <span className="error">{badPrefix ? 'Prefix can have only letters and numbers.' : error}</span>}
          {done && !error && <span className="dps-ok"><IconCheck size={14} /> Saved</span>}
          {saveBtn}
        </header>

        <div className="dps-body">
          <div className="dps-grid">
            <Field label="Prefix">
              <input value={form.prefix} maxLength={12} placeholder={`e.g. ${k.example}`} onChange={(e) => set({ prefix: e.target.value.toUpperCase() })} />
            </Field>
            <Field label="Separator">
              <select value={form.separator} onChange={(e) => set({ separator: e.target.value as DcFormat['separator'] })}>
                {SEPARATORS.map(([v, l]) => <option key={l} value={v}>{l}</option>)}
              </select>
            </Field>
            <Field label="Year">
              <select value={form.year} onChange={(e) => set({ year: e.target.value as DcFormat['year'] })}>
                {YEARS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </Field>
            <Field label="Digits">
              <select value={form.digits} onChange={(e) => set({ digits: Number(e.target.value) })}>
                {[3, 4, 5, 6].map((n) => <option key={n} value={n}>{n} ({'1'.padStart(n, '0')})</option>)}
              </select>
            </Field>
            <Field label="Next number">
              <input type="number" min={saved.data.next_number} value={yearChanged ? '1' : form.next} disabled={yearChanged}
                     onChange={(e) => set({ next: e.target.value })} />
            </Field>
          </div>

          <aside className="dps-preview">
            <span>{k.next}</span>
            <b>{compose(form, yearChanged ? 1 : nextNo)}</b>
            <ul>
              <li>Restarts from 1 every April when the year is shown.</li>
              <li>Next number can only go up.</li>
              <li>Numbers already given out do not change.</li>
            </ul>
          </aside>
        </div>
      </section>
  )
}

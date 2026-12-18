/** Settings > Developer: company-wide switches for builder tools on the screens. */
import { useState } from 'react'
import { ErrorNote, Loading } from '../components/ui'
import { IconSliders } from '../components/Icons'
import { useDeveloperFlags, type DevFlag } from '../lib/developer'
import '../styles/hrsettings.css'

const SWITCHES: Array<{ flag: DevFlag; label: string; desc: string }> = [
  { flag: 'form_settings', label: 'Form field settings', desc: 'The Settings button on forms to show, make mandatory or hide fields.' },
]

export default function DeveloperSettings() {
  const dev = useDeveloperFlags()
  const [error, setError] = useState<string | null>(null)
  if (!dev.ready) return <Loading />

  return (
    <div className="page">
      <div className="hs-org">
        {error && <ErrorNote>{error}</ErrorNote>}
        <section className="card hs-card">
          <header className="hs-card-head lp-head nt-head">
            <h2><IconSliders size={15} /> Developer</h2>
          </header>
          <div className="hs-card-body">
            {SWITCHES.map((s) => {
              const on = dev.on(s.flag)
              return (
                <div className="nt-event" key={s.flag}>
                  <div className="nt-row">
                    <div className="nt-main">
                      <div className="nt-title"><b>{s.label}</b></div>
                      <p className="muted-sm">{s.desc}</p>
                    </div>
                    <button type="button" role="switch" aria-checked={on} aria-label={`${s.label} on or off`}
                            className={`hs-switch${on ? ' is-on' : ''}`}
                            onClick={() => {
                              setError(null)
                              dev.set(s.flag, !on).catch(() => setError('That could not be saved. Please try again.'))
                            }}><span /></button>
                  </div>
                </div>
              )
            })}
          </div>
        </section>
      </div>
    </div>
  )
}

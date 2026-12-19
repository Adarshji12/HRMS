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
    <div className="page dev-page">
      {error && <ErrorNote>{error}</ErrorNote>}
      <section className="card dev-card">
        <header className="dev-head">
          <span className="dev-head-icon" aria-hidden><IconSliders size={15} /></span>
          <div>
            <h2>Developer</h2>
            <p>Company-wide switches for builder tools on the screens.</p>
          </div>
        </header>
        <ul className="dev-list">
          {SWITCHES.map((s) => {
            const on = dev.on(s.flag)
            return (
              <li className="dev-row" key={s.flag}>
                <div className="dev-text">
                  <b>{s.label}</b>
                  <span>{s.desc}</span>
                </div>
                <button type="button" role="switch" aria-checked={on} aria-label={`${s.label} on or off`}
                        className={`hs-switch${on ? ' is-on' : ''}`}
                        onClick={() => {
                          setError(null)
                          dev.set(s.flag, !on).catch(() => setError('That could not be saved. Please try again.'))
                        }}><span /></button>
              </li>
            )
          })}
        </ul>
      </section>
    </div>
  )
}

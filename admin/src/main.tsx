import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App'
import { AuthProvider } from './lib/auth'
import { ThemeProvider } from './lib/theme'
import { TooltipProvider } from './components/Tooltip'
import PhoneCode from './components/PhoneCode'
import './styles.css'
import './styles/chrome.css'

// The mobile app opens full desktop pages with the session in the URL *fragment*
// (never sent to a server). Adopt it, then remove it from the address bar.
if (window.location.hash.includes('mt=')) {
  const h = new URLSearchParams(window.location.hash.slice(1))
  const token = h.get('mt')
  if (token) {
    localStorage.setItem('hrdesktimesol.token', token)
    const org = h.get('org')
    if (org) localStorage.setItem('hrdesktimesol.org', org)
  }
  history.replaceState(null, '', window.location.pathname + window.location.search)
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <ThemeProvider>
        <AuthProvider>
          <TooltipProvider>
            <App />
            <PhoneCode />
          </TooltipProvider>
        </AuthProvider>
      </ThemeProvider>
    </BrowserRouter>
  </React.StrictMode>,
)

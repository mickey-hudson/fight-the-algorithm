import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import EmailLinkPage from './components/EmailLinkPage'
import { EDITIONS } from './editions'
import { applySeasonalIcons } from './seasonalIcons'
import './styles.css'

applySeasonalIcons()

// Confirm / unsubscribe links from the notification emails (specs/004).
const params = new URLSearchParams(window.location.search)
const emailAction = params.get('email')

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    {emailAction ? (
      <EmailLinkPage action={emailAction} token={params.get('token') || ''} />
    ) : (
      <App edition={EDITIONS.main} />
    )}
  </React.StrictMode>
)

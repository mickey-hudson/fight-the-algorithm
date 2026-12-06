import { useState } from 'react'
import { confirmSubscription, unsubscribe } from '../api'

// Where the confirm / unsubscribe links in emails land (specs/004):
// /?email=confirm&token=… or /?email=unsubscribe&token=…. Acting takes a button
// press, not just opening the page, so mail scanners that pre-open links can't
// confirm or unsubscribe anyone. No identity needed: the token is the proof.
export default function EmailLinkPage({ action, token }) {
  const [result, setResult] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const confirming = action === 'confirm'

  async function handleClick() {
    setBusy(true)
    setError('')
    try {
      const call = confirming ? confirmSubscription : unsubscribe
      setResult(await call({ token }))
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="app name-prompt">
      <h1>Fight the Algorithm</h1>
      <p className="tagline">Songs from friends, not the feed.</p>
      <div className="card email-link-card">
        {!token || (action !== 'confirm' && action !== 'unsubscribe') ? (
          <p>This link looks incomplete. Open the email again and use the whole link.</p>
        ) : result ? (
          <p>
            {confirming
              ? `You’re signed up: emails will go to ${result.maskedAddress}.`
              : `Unsubscribed: no more emails to ${result.maskedAddress}.`}{' '}
            You can change this any time under “Email updates” in the app.
          </p>
        ) : (
          <>
            <p>
              {confirming
                ? 'Confirm that you want Fight the Algorithm emails at this address.'
                : 'Stop all Fight the Algorithm emails to this address?'}
            </p>
            <button className="primary" onClick={handleClick} disabled={busy}>
              {busy
                ? confirming
                  ? 'Confirming…'
                  : 'Unsubscribing…'
                : confirming
                  ? 'Confirm my email'
                  : 'Unsubscribe me'}
            </button>
          </>
        )}
        {error && <p className="status error">{error}</p>}
        <p className="hint">
          <a href="/">Open Fight the Algorithm →</a>
        </p>
      </div>
    </div>
  )
}

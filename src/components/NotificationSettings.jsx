import { useEffect, useState } from 'react'
import { getMySubscription, setMySubscription } from '../api'
import { MONTHLY_NOTE_ENABLED } from '../config'

// "Email updates" (specs/004): sign up for the weekly Active digest and the curator's
// monthly note. The backend only ever returns a masked address (m•••@gmail.com), since
// identity is honor-system: leave the address blank to keep the current one.
// While MONTHLY_NOTE_ENABLED is off, only the weekly box shows; a saved 'monthly' kind
// is kept as is (the backend sends no note while it's off).
export default function NotificationSettings({ requester, curatorAlias, onClose }) {
  const [sub, setSub] = useState(undefined) // undefined: loading; null: never signed up
  const [address, setAddress] = useState('')
  const [kinds, setKinds] = useState(MONTHLY_NOTE_ENABLED ? ['weekly', 'monthly'] : ['weekly'])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => {
    let cancelled = false
    getMySubscription({ requester })
      .then((s) => {
        if (cancelled) return
        setSub(s)
        if (s && s.status !== 'unsubscribed') setKinds(s.kinds)
      })
      .catch((err) => !cancelled && setError(err.message))
    return () => {
      cancelled = true
    }
  }, [requester])

  function toggle(kind) {
    setKinds((prev) => (prev.includes(kind) ? prev.filter((k) => k !== kind) : [...prev, kind]))
  }

  async function save(fields, doneNotice) {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const updated = await setMySubscription({ requester, ...fields })
      setSub(updated)
      setAddress('')
      setNotice(doneNotice(updated))
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  function handleSubmit(e) {
    e.preventDefault()
    const typed = address.trim()
    save(typed ? { address: typed, kinds } : { kinds }, (updated) =>
      updated?.status === 'pending'
        ? `Check ${updated.maskedAddress} for a confirmation link.`
        : 'Saved.'
    )
  }

  function handleStopAll() {
    save({ address: '', kinds: [] }, () => 'Done. You won’t get any more emails.')
  }

  const curator = curatorAlias || 'the curator'
  const hasAddress = sub && sub.status !== 'unsubscribed'
  const canSave = !busy && (address.trim() || sub)

  return (
    <form className="card notification-settings" onSubmit={handleSubmit}>
      <h2 className="settings-title">Email updates</h2>
      {sub === undefined && !error && <p className="hint">Loading…</p>}
      {sub !== undefined && <p className="settings-status">{statusLine(sub)}</p>}

      <label htmlFor="notify-address">{sub ? 'Change email address' : 'Email address'}</label>
      <input
        id="notify-address"
        type="email"
        value={address}
        onChange={(e) => setAddress(e.target.value)}
        placeholder={sub ? `Keep ${sub.maskedAddress}` : 'you@example.com'}
        autoComplete="email"
      />

      <fieldset className="check-group">
        <legend>Send me</legend>
        <label className="check-row">
          <input
            type="checkbox"
            checked={kinds.includes('weekly')}
            onChange={() => toggle('weekly')}
          />
          The weekly Active digest (Mondays): what’s new on Active and what’s leaving
        </label>
        {MONTHLY_NOTE_ENABLED && (
          <label className="check-row">
            <input
              type="checkbox"
              checked={kinds.includes('monthly')}
              onChange={() => toggle('monthly')}
            />
            {curator}’s note at the start of each month
          </label>
        )}
      </fieldset>

      {notice && <p className="hint settings-notice">{notice}</p>}
      {error && <p className="status error">{error}</p>}
      <div className="form-actions">
        <button className="primary" type="submit" disabled={!canSave}>
          {busy ? 'Saving…' : sub?.status === 'unsubscribed' && !address.trim() ? 'Sign up again' : 'Save'}
        </button>
        {hasAddress && (
          <button type="button" className="link-button danger" onClick={handleStopAll} disabled={busy}>
            Stop all emails
          </button>
        )}
        <button type="button" className="link-button" onClick={onClose}>
          Close
        </button>
      </div>
    </form>
  )
}

function statusLine(sub) {
  if (!sub) return 'You’re not signed up yet.'
  if (sub.status === 'pending')
    return `Waiting for you to confirm ${sub.maskedAddress}: check your inbox (and spam).`
  if (sub.status === 'unsubscribed') return `Unsubscribed (${sub.maskedAddress}).`
  const shown = MONTHLY_NOTE_ENABLED ? sub.kinds : sub.kinds.filter((k) => k !== 'monthly')
  if (!shown.length)
    return `Signed up as ${sub.maskedAddress}, but ${
      MONTHLY_NOTE_ENABLED ? 'both boxes are' : 'the box is'
    } off, so nothing is sent.`
  return `Sending to ${sub.maskedAddress}.`
}

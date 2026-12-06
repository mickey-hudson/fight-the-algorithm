import { useEffect, useRef, useState } from 'react'

// Two-step action (delete by default): first click arms the button, second click
// within 4s confirms.
export default function ConfirmButton({
  label,
  confirmLabel,
  onConfirm,
  busyLabel = 'Deleting…',
  className = 'link-button danger',
  disabled = false,
}) {
  const [armed, setArmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const timer = useRef(null)

  useEffect(() => () => clearTimeout(timer.current), [])

  async function handleClick() {
    if (!armed) {
      setArmed(true)
      timer.current = setTimeout(() => setArmed(false), 4000)
      return
    }
    clearTimeout(timer.current)
    setBusy(true)
    setError('')
    try {
      await onConfirm()
    } catch (err) {
      setError(err.message)
    } finally {
      // Delete usually unmounts the button; other actions leave it on screen, disarmed.
      setArmed(false)
      setBusy(false)
    }
  }

  return (
    <>
      <button type="button" className={className} onClick={handleClick} disabled={busy || disabled}>
        {busy ? busyLabel : armed ? confirmLabel : label}
      </button>
      {error && <span className="status error inline-error">{error}</span>}
    </>
  )
}

import { useEffect, useState } from 'react'
import { getNote, saveNote, sendNoteNow } from '../api'
import ConfirmButton from './ConfirmButton'

// Admin-only (specs/004): the curator's note, emailed to subscribers on the 1st. A
// blank note means no email. The backend works out which 1st a saved note is for
// (note.scheduledFor), and the status line always says when it will go out.
export default function MonthlyNoteAdmin({ requester, onClose }) {
  const [note, setNote] = useState(null)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    getNote({ requester })
      .then((n) => {
        if (cancelled) return
        setNote(n)
        setText(n.text)
      })
      .catch((err) => !cancelled && setError(err.message))
    return () => {
      cancelled = true
    }
  }, [requester])

  async function run(label, call) {
    setBusy(label)
    setError('')
    try {
      const n = await call()
      setNote(n)
      setText(n.text)
    } catch (err) {
      setError(err.message)
      throw err
    } finally {
      setBusy('')
    }
  }

  function handleSave(e) {
    e.preventDefault()
    run('save', () => saveNote({ requester, text: text.trim() })).catch(() => {})
  }

  function handleClear() {
    run('clear', () => saveNote({ requester, text: '' })).catch(() => {})
  }

  if (!note) {
    return (
      <div className="card monthly-note-admin">
        <h2 className="settings-title">Monthly note</h2>
        {error ? <p className="status error">{error}</p> : <p className="hint">Loading…</p>}
        <div className="form-actions">
          <button type="button" className="link-button" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    )
  }

  const when = formatDay(note.scheduledFor)
  const dirty = text.trim() !== note.text
  const currentSent = Boolean(note.currentSentAt)
  const currentMonthName = monthName(note.currentMonth)

  let status
  if (note.text) {
    status = note.sendsThisMorning ? (
      <>
        Saved. Goes out <strong>this morning</strong> ({when}) to everyone subscribed.
      </>
    ) : (
      <>
        Saved. Goes out <strong>{when}</strong> in the morning to everyone subscribed.
      </>
    )
  } else {
    status = <>Nothing saved, so no email goes out on {when}.</>
  }

  return (
    <form className="card monthly-note-admin" onSubmit={handleSave}>
      <h2 className="settings-title">Monthly note</h2>
      <p className="hint">
        Emailed on the 1st to everyone who signed up for it. Only your note is sent, as you
        write it; if it’s blank, nothing goes out.
      </p>

      {currentSent && (
        <p className="settings-status">
          {currentMonthName}’s note went out {formatSentAt(note.currentSentAt)}.
        </p>
      )}
      <p className="settings-status note-schedule">
        {status}
        {dirty && <em> You have unsaved changes.</em>}
      </p>
      {note.missedThisMorning && (
        <p className="hint">
          This morning’s send has already run, so saving holds the note for {when}. Use
          Send now to send it today.
        </p>
      )}

      <label htmlFor="monthly-note">Note for {monthName(note.month)}</label>
      <textarea
        id="monthly-note"
        rows={6}
        value={text}
        onChange={(e) => setText(e.target.value)}
        maxLength={2000}
        placeholder="New month, new crate! Post your picks and leave a comment on last month’s…"
      />

      {error && <p className="status error">{error}</p>}
      <div className="form-actions">
        <button className="primary" type="submit" disabled={Boolean(busy) || !dirty}>
          {busy === 'save'
            ? 'Saving…'
            : note.sendsThisMorning
              ? 'Save for this morning'
              : `Save for ${shortDay(note.scheduledFor)}`}
        </button>
        <ConfirmButton
          className="link-button"
          label="Send now"
          confirmLabel="Email this to everyone subscribed now?"
          busyLabel="Sending…"
          disabled={Boolean(busy) || currentSent || !text.trim()}
          onConfirm={() =>
            run('send', () => sendNoteNow({ requester, text: text.trim() })).catch(() => {})
          }
        />
        {note.text && (
          <button
            type="button"
            className="link-button danger"
            onClick={handleClear}
            disabled={Boolean(busy)}
          >
            Clear
          </button>
        )}
        <button type="button" className="link-button" onClick={onClose}>
          Close
        </button>
      </div>
      {currentSent && (
        <p className="hint">
          Send now is off: {currentMonthName}’s note has already gone out. The next one can go
          out {when}.
        </p>
      )}
    </form>
  )
}

// 'yyyy-MM-dd' as a local calendar day, e.g. "Fri, Jan 1".
function formatDay(ymd) {
  const [y, m, d] = ymd.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  })
}

// e.g. "Jan 1".
function shortDay(ymd) {
  const [y, m, d] = ymd.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

// 'yyyy-MM' → "January".
function monthName(month) {
  const [y, m] = month.split('-').map(Number)
  return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: 'long' })
}

// e.g. "Dec 1 at 8:04 AM".
function formatSentAt(iso) {
  const d = new Date(iso)
  return `${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} at ${d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`
}

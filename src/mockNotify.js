import { ADMIN_USER_IDS, MONTHLY_NOTE_ENABLED } from './config'
import { ACTIVE_DAYS, isHolidaySeason } from './months'
import { appleMusicSongUrl } from './itunes'

// Mock of apps-script/Notify.gs (specs/004) for demo mode. State lives in its own
// localStorage key; "sent" emails go to localStorage['fta-mock-outbox'] and the
// console. Mirrors the backend's rules, simplified (local timezone, plain text).
//
// Dev helpers (console):
//   ftaMockRunNotifications('2027-02-01')  run the daily trigger as if it were that date
//   localStorage['fta-mock-today'] = '2027-02-01'  make the app's "today" that date
//   ftaMockOutbox()                         list what's been "sent"

const NOTIFY_KEY = 'fta-mock-notify-v1'
const OUTBOX_KEY = 'fta-mock-outbox'
const TODAY_KEY = 'fta-mock-today'
const KINDS = ['weekly', 'monthly']
const DAY_MS = 24 * 60 * 60 * 1000

const SEED = {
  // One row "Chuck seeded" in the sheet: no userId yet, never welcomed.
  subscriptions: [
    {
      id: 'seed-sub1',
      userId: '',
      channel: 'email',
      address: 'loaf@example.com',
      status: 'confirmed',
      token: 'seed-token-1',
      kinds: 'weekly,monthly',
      createdAt: '2026-12-01T12:00:00.000Z',
      confirmedAt: '',
      welcomedAt: '',
    },
  ],
  notes: [],
  sends: [],
  lastRun: '',
}

export function createNotifyMock(loadAppData) {
  function load() {
    try {
      const stored = localStorage.getItem(NOTIFY_KEY)
      if (stored) return { ...structuredClone(SEED), ...JSON.parse(stored) }
    } catch {
      // fall through to seed
    }
    return structuredClone(SEED)
  }

  function save(state) {
    localStorage.setItem(NOTIFY_KEY, JSON.stringify(state))
  }

  function now() {
    const override = localStorage.getItem(TODAY_KEY)
    if (!override) return new Date()
    const [y, m, d] = override.split('-').map(Number)
    const real = new Date()
    return new Date(y, m - 1, d, real.getHours(), real.getMinutes())
  }

  function todayOf(date) {
    const pad = (n) => String(n).padStart(2, '0')
    const ymd = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
    return { ymd, month: ymd.slice(0, 7), day: date.getDate(), weekday: date.getDay() || 7 }
  }

  function nextMonth(month) {
    let [y, m] = month.split('-').map(Number)
    m += 1
    if (m > 12) {
      m = 1
      y += 1
    }
    return `${y}-${String(m).padStart(2, '0')}`
  }

  const delay = (ms = 400) => new Promise((r) => setTimeout(r, ms))
  const kindsOf = (sub) => String(sub.kinds || '').split(',').filter((k) => KINDS.includes(k))
  const mask = (address) => {
    const at = address.indexOf('@')
    return at < 1 ? '•••' : `${address[0]}•••${address.slice(at)}`
  }
  const publicSub = (sub) =>
    sub ? { status: sub.status, kinds: kindsOf(sub), maskedAddress: mask(sub.address) } : null
  const link = (action, token) =>
    `${location.origin}/?email=${action}&token=${encodeURIComponent(token)}`

  function curatorAlias(data) {
    const curator = data.users.find((u) => ADMIN_USER_IDS.includes(u.id))
    return curator?.alias || 'the curator'
  }

  function requireAdmin(requester) {
    if (!ADMIN_USER_IDS.includes(requester)) throw new Error('Only the playlist curator can do that')
  }

  function deliver(to, subject, text) {
    const outbox = JSON.parse(localStorage.getItem(OUTBOX_KEY) || '[]')
    const email = { to, subject, text, at: new Date().toISOString() }
    outbox.push(email)
    localStorage.setItem(OUTBOX_KEY, JSON.stringify(outbox))
    console.info(`[mock email] to ${to}: ${subject}\n\n${text}`)
  }

  function noteTarget(state, today) {
    const currentSent = state.sends.find((s) => s.key === `monthly-${today.month}`)
    const thisMonth = today.day === 1 && !currentSent && state.lastRun !== today.ymd
    const month = thisMonth ? today.month : nextMonth(today.month)
    return {
      month,
      scheduledFor: `${month}-01`,
      sendsThisMorning: thisMonth,
      missedThisMorning: today.day === 1 && !currentSent && state.lastRun === today.ymd,
      currentMonth: today.month,
      currentSentAt: currentSent?.sentAt || '',
    }
  }

  function noteState(state) {
    const today = todayOf(now())
    const target = noteTarget(state, today)
    const row = state.notes.find((n) => n.month === target.month) || {}
    return {
      ...target,
      text: row.text || '',
      updatedAt: row.updatedAt || '',
      today: today.ymd,
    }
  }

  function setNote(state, month, fields) {
    let row = state.notes.find((n) => n.month === month)
    if (!row) {
      row = { month, text: '', updatedAt: '', sentAt: '' }
      state.notes.push(row)
    }
    Object.assign(row, fields)
  }

  function digest(date, data) {
    const t = date.getTime()
    const week = 7 * DAY_MS
    const activeMs = ACTIVE_DAYS * DAY_MS
    const alias = (s) => data.users.find((u) => u.id === s.userId)?.alias || 'unknown DJ'
    const added = []
    const leaving = []
    for (const s of data.songs) {
      const pushed = new Date(s.pushedAt || NaN).getTime()
      if (isNaN(pushed)) continue
      if (pushed <= t && pushed > t - week) added.push(s)
      const until = pushed + activeMs
      if (until > t && until <= t + week) leaving.push({ ...s, leavesOn: new Date(until) })
    }
    const holiday = isHolidaySeason(date)
      ? data.christmasSongs.filter((s) => {
          const c = new Date(s.createdAt).getTime()
          return c <= t && c > t - week
        })
      : []
    const line = (s) =>
      `- ${s.song} by ${s.artist} (${alias(s)})` +
      (s.leavesOn ? `, leaves ${s.leavesOn.toDateString().slice(0, 10)}` : '') +
      (/^\d+$/.test(s.appleId || '') ? `\n  ${appleMusicSongUrl(s.appleId)}` : '')
    const sections = [
      ['New on Active this week', added],
      ['Leaving Active this week', leaving],
      ['New holiday picks', holiday],
    ]
      .filter(([, list]) => list.length)
      .map(([title, list]) => `${title}\n${list.map(line).join('\n')}`)
    return sections.length ? sections.join('\n\n') : ''
  }

  function compose(parts, curator, unsubscribeUrl) {
    const subject = `Fight the Algorithm: ${
      parts.note ? `A note from ${curator}` : parts.digest ? 'This week on Active' : 'You’re on the list'
    }`
    const text = [
      parts.welcome &&
        `You’re on the Fight the Algorithm email list (weekly Active roundup${
          MONTHLY_NOTE_ENABLED ? ` + a monthly note from ${curator}` : ''
        }).`,
      parts.note && `A note from ${curator}:\n\n${parts.note}`,
      parts.digest,
      `Suggest a song or comment on a pick: ${location.origin}/`,
      `Unsubscribe: ${unsubscribeUrl}`,
    ]
      .filter(Boolean)
      .join('\n\n')
    return { subject, text }
  }

  // The daily trigger, as Notify.gs's sendNotifications.
  function runNotifications(ymd) {
    const [y, m, d] = ymd.split('-').map(Number)
    const date = new Date(y, m - 1, d, 8)
    const today = todayOf(date)
    const state = load()
    const data = loadAppData()
    const nowIso = new Date().toISOString()
    const curator = curatorAlias(data)

    let weekly = ''
    if (today.weekday === 1 && !state.sends.some((s) => s.key === `weekly-${today.ymd}`)) {
      weekly = digest(date, data)
      if (weekly) state.sends.push({ key: `weekly-${today.ymd}`, kind: 'weekly', sentAt: nowIso })
    }
    let note = ''
    if (MONTHLY_NOTE_ENABLED && today.day === 1 && !state.sends.some((s) => s.key === `monthly-${today.month}`)) {
      const row = state.notes.find((n) => n.month === today.month)
      if (row?.text && !row.sentAt) {
        note = row.text
        row.sentAt = nowIso
        state.sends.push({ key: `monthly-${today.month}`, kind: 'monthly', sentAt: nowIso })
      }
    }
    let sent = 0
    for (const sub of state.subscriptions) {
      const kinds = kindsOf(sub)
      if (sub.status !== 'confirmed' || !kinds.length) continue
      const parts = {
        welcome: !sub.welcomedAt,
        note: kinds.includes('monthly') && note,
        digest: kinds.includes('weekly') && weekly,
      }
      if (!parts.welcome && !parts.note && !parts.digest) continue
      if (parts.welcome) sub.welcomedAt = nowIso
      const message = compose(parts, curator, link('unsubscribe', sub.token))
      deliver(sub.address, message.subject, message.text)
      sent++
    }
    state.lastRun = today.ymd
    save(state)
    console.info(`[mock sendNotifications ${ymd}] ${sent} email(s)`)
    return sent
  }

  if (typeof window !== 'undefined') {
    window.ftaMockRunNotifications = runNotifications
    window.ftaMockOutbox = () => JSON.parse(localStorage.getItem(OUTBOX_KEY) || '[]')
  }

  return {
    async getMySubscription({ requester }) {
      await delay()
      return publicSub(load().subscriptions.find((s) => s.userId === requester))
    },

    async setMySubscription({ requester, address, kinds }) {
      await delay()
      const state = load()
      const keep = address === undefined || address === null
      let wanted = keep ? '' : String(address).trim().toLowerCase()
      if (wanted && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(wanted)) {
        throw new Error('That doesn’t look like an email address')
      }
      const kindList = KINDS.filter((k) => (kinds || []).includes(k)).join(',')
      const mine = state.subscriptions.find((s) => s.userId === requester)
      const nowIso = new Date().toISOString()
      if (keep) {
        if (!mine) throw new Error('Enter your email address first')
        wanted = mine.address
      }
      if (!wanted) {
        if (mine) mine.status = 'unsubscribed'
        save(state)
        return publicSub(mine)
      }
      const other = state.subscriptions.find((s) => s.address === wanted && s !== mine)
      if (other?.userId) throw new Error('Someone else already signed up with that address')
      let sub
      let confirm = false
      if (other) {
        if (mine) state.subscriptions = state.subscriptions.filter((s) => s !== mine)
        sub = other
        sub.userId = requester
        sub.kinds = kindList
        if (sub.status === 'unsubscribed') {
          sub.status = 'pending'
          sub.token = crypto.randomUUID()
          confirm = true
        }
        if (!sub.welcomedAt && sub.status === 'confirmed') sub.welcomedAt = nowIso
      } else if (mine && mine.address === wanted && mine.status === 'confirmed') {
        mine.kinds = kindList
        sub = mine
      } else {
        sub = mine || {
          id: crypto.randomUUID(),
          userId: requester,
          channel: 'email',
          createdAt: nowIso,
          confirmedAt: '',
          welcomedAt: '',
        }
        if (sub.address !== wanted || sub.status !== 'pending') sub.token = crypto.randomUUID()
        Object.assign(sub, { address: wanted, kinds: kindList, status: 'pending', confirmedAt: '' })
        if (!mine) state.subscriptions.push(sub)
        confirm = true
      }
      save(state)
      if (confirm) {
        deliver(
          sub.address,
          'Fight the Algorithm: confirm your email',
          `Confirm here: ${link('confirm', sub.token)}`
        )
      }
      return publicSub(sub)
    },

    async confirmSubscription({ token }) {
      await delay()
      const state = load()
      const sub = state.subscriptions.find((s) => s.token === token)
      if (!sub) throw new Error('That link is no longer valid. Open “Email updates” in the app to sign up again.')
      if (sub.status !== 'confirmed') {
        const nowIso = new Date().toISOString()
        Object.assign(sub, { status: 'confirmed', confirmedAt: nowIso })
        if (!sub.welcomedAt) sub.welcomedAt = nowIso
      }
      save(state)
      return publicSub(sub)
    },

    async unsubscribe({ token }) {
      await delay()
      const state = load()
      const sub = state.subscriptions.find((s) => s.token === token)
      if (!sub) throw new Error('That link is no longer valid. Open “Email updates” in the app to sign up again.')
      sub.status = 'unsubscribed'
      save(state)
      return publicSub(sub)
    },

    async getNote({ requester }) {
      await delay()
      requireAdmin(requester)
      return noteState(load())
    },

    async saveNote({ requester, text }) {
      await delay()
      requireAdmin(requester)
      if (!MONTHLY_NOTE_ENABLED) throw new Error('The monthly note is turned off for now')
      const state = load()
      const target = noteTarget(state, todayOf(now()))
      setNote(state, target.month, { text: String(text || '').trim(), updatedAt: new Date().toISOString() })
      save(state)
      return noteState(state)
    },

    async sendNoteNow({ requester, text }) {
      await delay(1000)
      requireAdmin(requester)
      if (!MONTHLY_NOTE_ENABLED) throw new Error('The monthly note is turned off for now')
      const body = String(text || '').trim()
      if (!body) throw new Error('Write the note first')
      const state = load()
      const today = todayOf(now())
      const key = `monthly-${today.month}`
      if (state.sends.some((s) => s.key === key)) throw new Error('This month’s note has already gone out')
      const target = noteTarget(state, today)
      const upcoming = state.notes.find((n) => n.month === target.month)
      const nowIso = new Date().toISOString()
      state.sends.push({ key, kind: 'monthly', sentAt: nowIso })
      setNote(state, today.month, { text: body, updatedAt: nowIso, sentAt: nowIso })
      if (upcoming && target.month !== today.month && upcoming.text === body) {
        setNote(state, target.month, { text: '', updatedAt: nowIso })
      }
      const data = loadAppData()
      const curator = curatorAlias(data)
      const recipients = state.subscriptions.filter(
        (s) => s.status === 'confirmed' && kindsOf(s).includes('monthly')
      )
      for (const sub of recipients) {
        const message = compose({ note: body }, curator, link('unsubscribe', sub.token))
        deliver(sub.address, message.subject, message.text)
      }
      if (!recipients.some((s) => ADMIN_USER_IDS.includes(s.userId))) {
        const copy = compose({ note: body }, curator, location.origin)
        deliver('curator (copy)', `[Copy] ${copy.subject}`, copy.text)
      }
      save(state)
      return noteState(state)
    },
  }
}

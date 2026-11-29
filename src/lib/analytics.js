/* Anonymous, first-party analytics: a random id in localStorage and one small
   beacon per event. No cookies, no third-party script, no personal data. */

const VISITOR_KEY = 'ziad-visitor-id'
const VISIT_FLAG = 'ziad-visit-sent'

export function getVisitorId() {
  try {
    let id = window.localStorage.getItem(VISITOR_KEY)
    if (!id) {
      id =
        window.crypto?.randomUUID?.() ||
        `v-${Math.random().toString(36).slice(2)}-${Date.now().toString(36)}`
      window.localStorage.setItem(VISITOR_KEY, id)
    }
    return id
  } catch {
    return ''
  }
}

function send(payload) {
  const visitorId = getVisitorId()
  if (!visitorId) return
  try {
    fetch('/api/love/track', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, visitorId }),
      keepalive: true,
    }).catch(() => {})
  } catch {
    /* analytics must never break the desktop */
  }
}

export function trackVisit() {
  try {
    if (window.sessionStorage.getItem(VISIT_FLAG)) return
    window.sessionStorage.setItem(VISIT_FLAG, '1')
  } catch {
    /* private mode: still send, just without the session guard */
  }
  send({ kind: 'visit' })
}

const opened = new Set()

export function trackApp(app) {
  if (!app || opened.has(app)) return
  opened.add(app)
  send({ kind: 'app', app })
}

export function trackLoveEvent() {
  send({ kind: 'love_opened' })
}

export function trackTranscript(role, text) {
  if (!text) return
  send({ kind: 'transcript', role, text: String(text).slice(0, 900) })
}

/* Precise location for the log. The browser's geolocation API gives a real
   fix (metres, not the carrier's IP city), the server turns it into an
   address, and the result is kept for the session so a second request costs
   nothing. If permission is refused or the device has no GPS, nothing is
   sent and the anonymous IP-level city stays as before. */

import { getVisitorId } from './analytics'

const FIX_KEY = 'ziad-fix'
const SENT_KEY = 'ziad-place-sent'
const FIX_TTL_MS = 10 * 60 * 1000

function read(key) {
  try {
    return window.sessionStorage.getItem(key)
  } catch {
    return null
  }
}

function write(key, value) {
  try {
    window.sessionStorage.setItem(key, value)
  } catch {
    /* private mode: the fix still works for this page, it just is not cached */
  }
}

export function cachedFix() {
  const raw = read(FIX_KEY)
  if (!raw) return null
  try {
    const fix = JSON.parse(raw)
    if (!Number.isFinite(fix?.lat) || !Number.isFinite(fix?.lng)) return null
    if (Date.now() - Number(fix.at || 0) > FIX_TTL_MS) return null
    return { lat: fix.lat, lng: fix.lng, accuracy: fix.accuracy ?? null, at: fix.at }
  } catch {
    return null
  }
}

function round(value, digits) {
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

export function preciseFix({ timeout = 12000 } = {}) {
  const cached = cachedFix()
  if (cached) return Promise.resolve(cached)
  const geo = typeof navigator !== 'undefined' ? navigator.geolocation : null
  if (!geo?.getCurrentPosition) return Promise.resolve(null)

  return new Promise(resolve => {
    let settled = false
    const finish = value => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(value)
    }
    /* The API's own timeout can be ignored by a slow device; this is the net. */
    const timer = setTimeout(() => finish(null), timeout + 2000)
    geo.getCurrentPosition(
      position => {
        const fix = {
          lat: round(position.coords.latitude, 6),
          lng: round(position.coords.longitude, 6),
          accuracy: Number.isFinite(position.coords.accuracy)
            ? Math.round(position.coords.accuracy)
            : null,
          at: Date.now(),
        }
        write(FIX_KEY, JSON.stringify(fix))
        finish(fix)
      },
      () => finish(null),
      { enableHighAccuracy: true, timeout, maximumAge: 0 }
    )
  })
}

/* One precise fix per session, sent as its own event so the visit counters are
   untouched. Resolves with the fix whether or not the send succeeded. */
export async function sendPlace() {
  if (read(SENT_KEY)) return cachedFix()
  write(SENT_KEY, '1')
  const fix = await preciseFix()
  if (!fix) return null
  try {
    await fetch('/api/love/track', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        kind: 'place',
        visitorId: getVisitorId(),
        lat: fix.lat,
        lng: fix.lng,
        accuracy: fix.accuracy,
      }),
      keepalive: true,
    })
  } catch {
    /* location is a nicety; it must never break the desktop */
  }
  return fix
}

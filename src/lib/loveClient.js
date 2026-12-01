import { getVisitorId } from './analytics'
import { cachedFix } from './geo'

const BASE = '/api/love'

async function readJson(res) {
  try {
    return await res.json()
  } catch {
    return null
  }
}

function failure(data, fallback) {
  const error = new Error(data?.message || fallback)
  error.code = data?.error || 'love_error'
  return error
}

export async function verifyName(name, { answer = '', channel = 'page' } = {}) {
  const res = await fetch(`${BASE}/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      name,
      answer,
      channel,
      visitorId: getVisitorId(),
      /* Only present when the browser already granted a precise fix; the
         server falls back to the IP city on its own otherwise. */
      location: cachedFix(),
    }),
  })
  const data = await readJson(res)
  if (!res.ok) throw failure(data, 'The name could not be checked right now.')
  return data
}

/* The only way the private words and the private voice directive leave the
   server: a valid, short-lived token. */
export async function loadLoveContent(token) {
  const res = await fetch(`${BASE}/content`, {
    headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
    cache: 'no-store',
  })
  const data = await readJson(res)
  if (!res.ok) {
    const error = failure(data, 'This invitation has expired.')
    error.expired = res.status === 401
    throw error
  }
  return data
}

export async function getLoveLiveStatus() {
  try {
    const res = await fetch(`${BASE}/live`, { headers: { Accept: 'application/json' } })
    if (!res.ok) return { configured: false, transcripts: false }
    const data = await readJson(res)
    return {
      configured: Boolean(data?.configured),
      model: data?.model || null,
      voice: data?.voice || null,
      transcripts: Boolean(data?.transcripts),
    }
  } catch {
    return { configured: false, transcripts: false }
  }
}

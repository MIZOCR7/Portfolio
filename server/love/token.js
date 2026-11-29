import { createHmac, timingSafeEqual } from 'node:crypto'

/* A short-lived HMAC token. Nothing is stored server-side: the signature is
   the proof, and it expires after fifteen minutes. */
export const TOKEN_TTL_MS = 15 * 60 * 1000

/* The signing key can arrive under any of the names that were handed out for
   setup; JWT_SECRET is the one most people create first. GEMINI_API_KEY is the
   last resort so the gate still works on a fresh project. */
export function tokenSecret() {
  return (
    process.env.LOVE_TOKEN_SECRET ||
    process.env.JWT_SECRET ||
    process.env.LOVE_JWT_SECRET ||
    process.env.GEMINI_API_KEY ||
    ''
  )
}

function secret() {
  return tokenSecret()
}

export function tokenConfigured() {
  return Boolean(secret())
}

function sign(value) {
  return createHmac('sha256', secret()).update(value).digest('base64url')
}

export function issueToken(scope = 'love') {
  if (!tokenConfigured()) return null
  const now = Date.now()
  const payload = { v: 1, scope, iat: now, exp: now + TOKEN_TTL_MS, jti: Math.random().toString(36).slice(2, 10) }
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')
  return `${body}.${sign(body)}`
}

export function readToken(token, scope = 'love') {
  if (!tokenConfigured() || typeof token !== 'string' || !token.includes('.')) return null
  const [body, signature] = token.split('.')
  if (!body || !signature) return null

  const expected = sign(body)
  const given = Buffer.from(signature)
  const wanted = Buffer.from(expected)
  if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) return null

  let payload
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'))
  } catch {
    return null
  }
  if (!payload || payload.v !== 1 || payload.scope !== scope) return null
  if (!Number.isFinite(payload.exp) || payload.exp < Date.now()) return null
  return payload
}

export function bearer(req) {
  const raw = req.headers?.authorization || req.headers?.Authorization || ''
  return String(Array.isArray(raw) ? raw[0] : raw).replace(/^Bearer\s+/i, '').trim()
}

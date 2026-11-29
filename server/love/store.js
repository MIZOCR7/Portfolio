/* Visit and attempt storage. Vercel KV (Upstash Redis) over its REST API keeps
   the deployment dependency-free; if no KV is configured the same calls fall
   back to an in-memory store so local development still works. */

const VISITS_KEY = 'love:visits'
const ATTEMPTS_KEY = 'love:attempts'
const EVENTS_KEY = 'love:events'

const memory = {
  visits: [],
  attempts: [],
  events: [],
  counters: new Map(),
  visitors: new Set(),
  limits: new Map(),
}

function connection() {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || ''
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || ''
  return url && token ? { url: url.replace(/\/$/, ''), token } : null
}

export function storeKind() {
  return connection() ? 'kv' : 'memory'
}

async function pipeline(commands) {
  const config = connection()
  if (!config) return null
  try {
    const res = await fetch(`${config.url}/pipeline`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(commands),
      signal: AbortSignal.timeout(4000),
    })
    if (!res.ok) return null
    const data = await res.json().catch(() => null)
    if (!Array.isArray(data)) return null
    return data.map(entry => entry?.result ?? null)
  } catch {
    return null
  }
}

async function push(key, entry, cap) {
  const payload = JSON.stringify(entry)
  const result = await pipeline([
    ['LPUSH', key, payload],
    ['LTRIM', key, 0, cap - 1],
  ])
  if (result) return
  const list = key === VISITS_KEY ? memory.visits : key === ATTEMPTS_KEY ? memory.attempts : memory.events
  list.unshift(entry)
  if (list.length > cap) list.length = cap
}

async function bump(name, by = 1) {
  const result = await pipeline([['INCRBY', `love:stat:${name}`, by]])
  if (result) return Number(result[0]) || 0
  const next = (memory.counters.get(name) || 0) + by
  memory.counters.set(name, next)
  return next
}

export async function recordVisit(entry) {
  await push(VISITS_KEY, entry, 500)
  await bump('visits')
  if (entry.visitorId) {
    const result = await pipeline([['ZADD', 'love:visitors', 'NX', Date.now(), entry.visitorId]])
    if (!result) memory.visitors.add(entry.visitorId)
  }
}

export async function recordAttempt(entry) {
  await push(ATTEMPTS_KEY, entry, 500)
  await bump('attempts')
  if (entry.decision === 'pass') await bump('matches')
  if (entry.decision === 'soft') await bump('soft')
}

export async function recordEvent(entry) {
  await push(EVENTS_KEY, entry, 300)
  if (entry.kind) await bump(`event:${entry.kind}`)
}

/* Fixed window per key. Returns { limited, remaining, retryAfter }. */
export async function hitRateLimit(key, limit, windowSeconds) {
  const redisKey = `love:rl:${key}`
  const result = await pipeline([
    ['INCR', redisKey],
    ['EXPIRE', redisKey, windowSeconds, 'NX'],
    ['TTL', redisKey],
  ])

  if (result) {
    const count = Number(result[0]) || 0
    const retryAfter = Number(result[2]) > 0 ? Number(result[2]) : windowSeconds
    return { limited: count > limit, remaining: Math.max(0, limit - count), retryAfter }
  }

  const now = Date.now()
  const bucket = memory.limits.get(redisKey)
  if (!bucket || now - bucket.start > windowSeconds * 1000) {
    memory.limits.set(redisKey, { start: now, count: 1 })
    return { limited: false, remaining: limit - 1, retryAfter: windowSeconds }
  }
  bucket.count += 1
  return {
    limited: bucket.count > limit,
    remaining: Math.max(0, limit - bucket.count),
    retryAfter: Math.round((bucket.start + windowSeconds * 1000 - now) / 1000),
  }
}

function parseList(rows) {
  if (!Array.isArray(rows)) return []
  return rows
    .map(row => {
      if (typeof row !== 'string') return row
      try {
        return JSON.parse(row)
      } catch {
        return null
      }
    })
    .filter(Boolean)
}

export async function readAll() {
  const result = await pipeline([
    ['LRANGE', VISITS_KEY, 0, 199],
    ['LRANGE', ATTEMPTS_KEY, 0, 199],
    ['LRANGE', EVENTS_KEY, 0, 99],
    ['GET', 'love:stat:visits'],
    ['ZCARD', 'love:visitors'],
    ['GET', 'love:stat:attempts'],
    ['GET', 'love:stat:matches'],
    ['GET', 'love:stat:soft'],
  ])

  if (!result) {
    return {
      visits: memory.visits.slice(0, 200),
      attempts: memory.attempts.slice(0, 200),
      events: memory.events.slice(0, 100),
      stats: {
        visits: memory.counters.get('visits') || 0,
        visitors: memory.visitors.size,
        attempts: memory.counters.get('attempts') || 0,
        matches: memory.counters.get('matches') || 0,
        soft: memory.counters.get('soft') || 0,
      },
      store: 'memory',
    }
  }

  return {
    visits: parseList(result[0]),
    attempts: parseList(result[1]),
    events: parseList(result[2]),
    stats: {
      visits: Number(result[3]) || 0,
      visitors: Number(result[4]) || 0,
      attempts: Number(result[5]) || 0,
      matches: Number(result[6]) || 0,
      soft: Number(result[7]) || 0,
    },
    store: 'kv',
  }
}

/* Visit and attempt storage. Priority: Supabase (if configured) -> Vercel KV /
   Upstash Redis over REST -> an in-memory store so local development works
   without any of them. */

const VISITS_KEY = 'love:visits'
const ATTEMPTS_KEY = 'love:attempts'
const EVENTS_KEY = 'love:events'
const SUPABASE_TABLE = 'love_log'

const memory = {
  visits: [],
  attempts: [],
  events: [],
  counters: new Map(),
  visitors: new Set(),
  limits: new Map(),
}

let supabaseDown = false

function connection() {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || ''
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || ''
  return url && token ? { url: url.replace(/\/$/, ''), token } : null
}

/* SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are the names handed out in the
   setup notes; the shorter aliases are accepted in case they were typed that
   way. The service-role key is server-only and never leaves this module. */
function supabase() {
  const url = process.env.SUPABASE_URL || ''
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SERVICE_KEY ||
    process.env.SUPABASE_KEY ||
    ''
  if (!url || !key || supabaseDown) return null
  return { url: url.replace(/\/$/, ''), key }
}

export function storeKind() {
  if (supabase()) return 'supabase'
  if (connection()) return 'kv'
  return 'memory'
}

export function storageReport() {
  return {
    kind: storeKind(),
    supabaseConfigured: Boolean(process.env.SUPABASE_URL),
    supabaseDown,
    kvConfigured: Boolean(connection()),
  }
}

/* ── Supabase (PostgREST) ──────────────────────────────────────── */

function supabaseHeaders(config, extra) {
  return {
    apikey: config.key,
    Authorization: `Bearer ${config.key}`,
    'Content-Type': 'application/json',
    ...extra,
  }
}

async function supabasePush(entry, kind) {
  const config = supabase()
  if (!config) return false
  try {
    const res = await fetch(`${config.url}/rest/v1/${SUPABASE_TABLE}`, {
      method: 'POST',
      headers: supabaseHeaders(config, { Prefer: 'return=minimal' }),
      body: JSON.stringify({
        kind,
        at: entry.at || new Date().toISOString(),
        visitor_id: entry.visitorId || '',
        data: entry,
      }),
      signal: AbortSignal.timeout(4000),
    })
    if (res.ok) return true
    /* A missing table or a bad key would otherwise fail on every request. */
    supabaseDown = true
    console.error('Love storage: Supabase insert failed', res.status, (await res.text().catch(() => '')).slice(0, 200))
    return false
  } catch (error) {
    supabaseDown = true
    console.error('Love storage: Supabase unreachable', error?.message || error)
    return false
  }
}

async function supabaseRead() {
  const config = supabase()
  if (!config) return null
  try {
    const res = await fetch(
      `${config.url}/rest/v1/${SUPABASE_TABLE}?select=kind,at,visitor_id,data&order=at.desc&limit=600`,
      { headers: supabaseHeaders(config), signal: AbortSignal.timeout(6000), cache: 'no-store' }
    )
    if (!res.ok) {
      supabaseDown = true
      console.error('Love storage: Supabase read failed', res.status, (await res.text().catch(() => '')).slice(0, 200))
      return null
    }
    const rows = await res.json().catch(() => null)
    if (!Array.isArray(rows)) return null

    const visits = []
    const attempts = []
    const events = []
    const visitors = new Set()

    for (const row of rows) {
      const entry = row?.data && typeof row.data === 'object' ? row.data : { at: row.at }
      if (row.kind === 'visit') {
        visits.push(entry)
        if (row.visitor_id) visitors.add(row.visitor_id)
      } else if (row.kind === 'attempt') attempts.push(entry)
      else events.push(entry)
    }

    return {
      visits: visits.slice(0, 200),
      attempts: attempts.slice(0, 200),
      events: events.slice(0, 100),
      /* Counts cover the rows fetched above (the newest 600), which is exact
         for this small site and never blocks on an extra round trip. */
      stats: {
        visits: visits.length,
        visitors: visitors.size,
        attempts: attempts.length,
        matches: attempts.filter(row => row.decision === 'pass').length,
        soft: attempts.filter(row => row.decision === 'soft').length,
      },
      store: supabaseDown ? 'memory' : 'supabase',
    }
  } catch {
    supabaseDown = true
    return null
  }
}

/* ── Vercel KV / Upstash Redis ─────────────────────────────────── */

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

function memoryPush(key, entry, cap) {
  const list = key === VISITS_KEY ? memory.visits : key === ATTEMPTS_KEY ? memory.attempts : memory.events
  list.unshift(entry)
  if (list.length > cap) list.length = cap
}

async function push(key, entry, cap) {
  const result = await pipeline([
    ['LPUSH', key, JSON.stringify(entry)],
    ['LTRIM', key, 0, cap - 1],
  ])
  if (result) return
  memoryPush(key, entry, cap)
}

async function bump(name, by = 1) {
  const result = await pipeline([['INCRBY', `love:stat:${name}`, by]])
  if (result) return Number(result[0]) || 0
  const next = (memory.counters.get(name) || 0) + by
  memory.counters.set(name, next)
  return next
}

export async function recordVisit(entry) {
  if (await supabasePush(entry, 'visit')) return
  await push(VISITS_KEY, entry, 500)
  await bump('visits')
  if (entry.visitorId) {
    const result = await pipeline([['ZADD', 'love:visitors', 'NX', Date.now(), entry.visitorId]])
    if (!result) memory.visitors.add(entry.visitorId)
  }
}

export async function recordAttempt(entry) {
  if (await supabasePush(entry, 'attempt')) return
  await push(ATTEMPTS_KEY, entry, 500)
  await bump('attempts')
  if (entry.decision === 'pass') await bump('matches')
  if (entry.decision === 'soft') await bump('soft')
}

export async function recordEvent(entry) {
  if (await supabasePush(entry, 'event')) return
  await push(EVENTS_KEY, entry, 300)
  if (entry.kind) await bump(`event:${entry.kind}`)
}

/* Fixed window per key. Returns { limited, remaining, retryAfter }. Rate
   limiting always uses KV or memory, never Supabase. */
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
  const fromSupabase = await supabaseRead()
  if (fromSupabase) return fromSupabase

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

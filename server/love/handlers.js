import { requestContext, clientIp } from './context.js'
import { privateContent, liveMessage, softAnswers, softQuestion } from './content.js'
import { describeFix, readFix } from './geo.js'
import { delay, header, methodNotAllowed, readBody, sendHtml, sendJson } from './http.js'
import { isConfigured, JUDGE_FLOOR, PASS, round, scoreName, shouldAskJudge, SOFT, targetNames } from './match.js'
import { judgeName } from './judge.js'
import { compact, normalizeName, romanize, similarity, skeleton } from './normalize.js'
import { notifyClose, notifyLivePrivate, notifyMatch, telegramConfigured } from './notify.js'
import { hitRateLimit, readAll, recordAttempt, recordEvent, recordVisit, storageReport, storeKind } from './store.js'
import { bearer, issueToken, readToken, tokenConfigured, TOKEN_TTL_MS } from './token.js'
import { createLoveLiveToken, getLoveLiveStatus, LoveLiveError } from './live.js'
import { privateDirective } from './prompt.js'
import { adminPage } from './adminPage.js'

const VERIFY_WINDOW_S = 600
const VERIFY_LIMIT = 12
/* A call that drops and is reopened costs a token each time, so the ceiling has
   to leave room for a few retries. The client also stops retrying by itself. */
const LIVE_WINDOW_S = 600
const LIVE_LIMIT = 10
const PLACE_WINDOW_S = 600
const PLACE_LIMIT = 20

function tooMany(res, retryAfter) {
  return sendJson(
    res,
    429,
    { error: 'rate_limited', message: 'That is a lot of tries. Come back in a few minutes.' },
    { 'Retry-After': String(retryAfter || VERIFY_WINDOW_S) }
  )
}

/* Precise fields replace the coarse IP ones only when the geocoder produced
   them, so a failed lookup never blanks out the city the headers gave us. */
function placeFields(place) {
  if (!place) return {}
  const out = { lat: place.lat, lng: place.lng, accuracy: place.accuracy }
  if (place.place) out.place = place.place
  if (place.road) out.road = place.road
  if (place.area) out.area = place.area
  if (place.city) out.city = place.city
  if (place.region) out.region = place.region
  if (place.country) out.country = place.country
  if (place.postcode) out.postcode = place.postcode
  out.placeSource = place.source
  return out
}

function answerMatches(answer) {
  const given = normalizeName(answer)
  if (!given) return false
  return softAnswers().some(candidate => {
    const expected = normalizeName(candidate)
    if (!expected) return false
    if (given === expected || compact(given) === compact(expected)) return true
    const left = romanize(given)
    const right = romanize(expected)
    if (left && left === right) return true
    /* A two-letter skeleton matches half the dictionary (cat / cut), so it only
       counts as the same word when there are three consonants to agree on. */
    if (skeleton(left).length >= 3 && skeleton(left) === skeleton(right)) return true
    const shortest = Math.min(left.length, right.length)
    return similarity(left, right) >= (shortest <= 3 ? 0.95 : 0.82)
  })
}

export async function handleVerify(req, res) {
  if (req.method !== 'POST') return methodNotAllowed(res, 'POST')

  const ctx = requestContext(req)
  const limit = await hitRateLimit(`verify:${ctx.ipHash}`, VERIFY_LIMIT, VERIFY_WINDOW_S)
  if (limit.limited) {
    await recordEvent({
      kind: 'rate_limited',
      at: new Date().toISOString(),
      city: ctx.city,
      country: ctx.country,
      device: ctx.device,
      ipHash: ctx.ipHash,
    })
    return tooMany(res, limit.retryAfter)
  }

  const body = await readBody(req)
  if (!body || typeof body !== 'object') {
    return sendJson(res, 400, { error: 'bad_request', message: 'Send a JSON body.' })
  }

  const typed = typeof body.name === 'string' ? body.name.trim().slice(0, 120) : ''
  const answer = typeof body.answer === 'string' ? body.answer.trim().slice(0, 120) : ''
  const channel = body.channel === 'live' ? 'live' : 'page'
  const normalized = normalizeName(typed)

  if (!typed || !normalized) {
    return sendJson(res, 400, { error: 'empty_name', message: 'Type a name first.' })
  }

  const at = new Date().toISOString()
  const place = await describeFix(readFix(body.location))
  const base = {
    at,
    typed,
    normalized,
    channel,
    visitorId: typeof body.visitorId === 'string' ? body.visitorId.slice(0, 64) : '',
    city: ctx.city,
    country: ctx.country,
    region: ctx.region,
    device: ctx.device,
    ipHash: ctx.ipHash,
    ...placeFields(place),
  }

  if (!isConfigured() || !tokenConfigured()) {
    return sendJson(res, 503, {
      error: 'not_configured',
      message:
        'This page is not set up yet. Add TARGET_ALIASES and a token secret (LOVE_TOKEN_SECRET or JWT_SECRET) in Vercel.',
    })
  }

  const local = scoreName(typed)
  let confidence = local.confidence
  let judge = null

  if (answer) {
    const softOk = confidence >= 0.45 && answerMatches(answer)
    confidence = softOk ? 0.93 : Math.min(confidence, 0.5)
    judge = softOk ? 'soft-answer:ok' : 'soft-answer:no'
  } else if (shouldAskJudge(local)) {
    const opinion = await judgeName(typed)
    if (opinion) {
      /* The judge can confirm a weak signal, but it may only lift the score in
         proportion to the evidence the local matcher already found. An
         unrelated name can never be talked into the soft band. */
      confidence = opinion.match
        ? Math.max(
            local.confidence,
            Math.min(opinion.confidence, local.confidence + 0.25 * (local.confidence / PASS))
          )
        : Math.min(local.confidence, opinion.confidence)
      judge = `gemini:${opinion.match ? 'match' : 'no'}:${opinion.confidence} ${opinion.reason}`.trim()
    }
  }

  confidence = round(confidence)
  let decision = 'fail'
  let question = ''

  if (confidence >= PASS) decision = 'pass'
  else if (confidence >= SOFT && softQuestion()) {
    decision = 'soft'
    question = softQuestion()
  }

  const entry = {
    ...base,
    answerTyped: answer ? answer.slice(0, 80) : '',
    confidence,
    decision,
    localReason: local.reason,
    judge: judge || '',
  }
  await recordAttempt(entry)

  if (decision === 'pass') await notifyMatch(entry)
  else if (confidence >= 0.4) await notifyClose(entry)

  if (decision === 'pass') {
    const token = issueToken('love')
    if (channel === 'live') {
      await recordEvent({ kind: 'live_private', at, city: ctx.city, country: ctx.country })
      await notifyLivePrivate(base)
    }
    return sendJson(res, 200, {
      decision,
      confidence,
      token,
      expiresIn: Math.round(TOKEN_TTL_MS / 1000),
    })
  }

  if (decision === 'soft') {
    await delay(400)
    return sendJson(res, 200, { decision, confidence, question })
  }

  await delay(650)
  return sendJson(res, 200, { decision, confidence })
}

export async function handleContent(req, res) {
  if (req.method !== 'GET') return methodNotAllowed(res, 'GET')
  const payload = readToken(bearer(req))
  if (!payload) {
    return sendJson(res, 401, { error: 'invalid_token', message: 'This invitation has expired.' })
  }
  return sendJson(res, 200, { content: privateContent(), live: { directive: privateDirective() } })
}

export async function handleLoveLive(req, res) {
  if (req.method === 'GET') return sendJson(res, 200, getLoveLiveStatus())
  if (req.method !== 'POST') return methodNotAllowed(res, 'GET, POST')

  const ctx = requestContext(req)
  const limit = await hitRateLimit(`live:${ctx.ipHash}`, LIVE_LIMIT, LIVE_WINDOW_S)
  if (limit.limited) return tooMany(res, limit.retryAfter)

  const unlocked = Boolean(readToken(bearer(req)))
  if (unlocked) {
    await recordEvent({
      kind: 'live_open_private',
      at: new Date().toISOString(),
      city: ctx.city,
      country: ctx.country,
      device: ctx.device,
    })
  }

  try {
    const session = await createLoveLiveToken({ unlocked })
    return sendJson(res, 200, session)
  } catch (error) {
    const status = error instanceof LoveLiveError ? error.status : error.status || 500
    return sendJson(res, status, {
      error: error.code || 'live_error',
      message: error.message || 'The voice session could not start.',
    })
  }
}

export async function handleTrack(req, res) {
  if (req.method !== 'POST') return methodNotAllowed(res, 'POST')
  const body = await readBody(req)
  if (!body || typeof body !== 'object') return sendJson(res, 204, {})

  const ctx = requestContext(req)
  const at = new Date().toISOString()
  const visitorId = typeof body.visitorId === 'string' ? body.visitorId.slice(0, 64) : ''
  if (!visitorId) return sendJson(res, 204, {})

  const entry = {
    at,
    visitorId,
    city: ctx.city,
    country: ctx.country,
    device: ctx.device,
    referrer: ctx.referrer,
  }

  if (body.kind === 'visit') await recordVisit(entry)
  else if (body.kind === 'place') {
    const fix = readFix(body)
    if (!fix) return sendJson(res, 204, {})
    const limit = await hitRateLimit(`place:${ctx.ipHash}`, PLACE_LIMIT, PLACE_WINDOW_S)
    if (limit.limited) return sendJson(res, 204, {})
    const place = await describeFix(fix)
    if (!place) return sendJson(res, 204, {})
    await recordEvent({
      ...entry,
      kind: 'place',
      ...placeFields(place),
      device: ctx.device,
    })
  } else if (body.kind === 'app') {
    const app = typeof body.app === 'string' ? body.app.slice(0, 40) : ''
    if (!app) return sendJson(res, 204, {})
    await recordEvent({ ...entry, kind: 'app', app })
  } else if (body.kind === 'love_opened') {
    await recordEvent({ ...entry, kind: 'love_open' })
  } else if (body.kind === 'transcript' && process.env.LIVE_TRANSCRIPTS === 'true') {
    const text = typeof body.text === 'string' ? body.text.slice(0, 1000) : ''
    if (text) await recordEvent({ ...entry, kind: 'transcript', role: body.role === 'user' ? 'user' : 'agent', text })
  }

  return sendJson(res, 204, {})
}

function adminPassword() {
  return process.env.LOVE_ADMIN_PASSWORD || process.env.ADMIN_PASSWORD || process.env.LOVE_ADMIN_PASS || ''
}

function passwordOk(req) {
  const expected = adminPassword()
  if (!expected) return false
  const given = header(req, 'x-love-admin-password')
  if (!given || given.length !== expected.length) return false
  let diff = 0
  for (let i = 0; i < expected.length; i += 1) diff |= expected.charCodeAt(i) ^ given.charCodeAt(i)
  return diff === 0
}

/* Nothing secret here: just which pieces are detected in the environment, so a
   misnamed variable shows up as "missing" instead of as a silent empty page. */
function envReport() {
  const missing = []
  if (!isConfigured()) missing.push('TARGET_NAME_AR / TARGET_NAME_EN / TARGET_ALIASES')
  if (!tokenConfigured()) missing.push('LOVE_TOKEN_SECRET (or JWT_SECRET)')
  if (!adminPassword()) missing.push('LOVE_ADMIN_PASSWORD (or ADMIN_PASSWORD)')
  if (!privateContent().paragraphs.length) missing.push('LOVE_MESSAGE_AR (or LOVE_MESSAGE_PAGE)')
  if (!softQuestion()) missing.push('LOVE_SOFT_QUESTION (or SOFT_QUESTION) — optional')
  return {
    missing,
    aliases: targetNames().length,
    tokenSecret: tokenConfigured(),
    adminPassword: Boolean(adminPassword()),
    pageMessage: privateContent().paragraphs.length > 0,
    liveMessage: Boolean(liveMessage()),
    softQuestion: Boolean(softQuestion()),
    telegram: telegramConfigured(),
    ...storageReport(),
  }
}

export async function handleAdmin(req, res) {
  if (req.method !== 'GET') return methodNotAllowed(res, 'GET')
  const wantsJson = header(req, 'accept').includes('application/json') || header(req, 'x-love-admin-password')

  if (!wantsJson) return sendHtml(res, 200, adminPage())

  if (!adminPassword()) {
    return sendJson(res, 503, {
      error: 'not_configured',
      message: 'Set LOVE_ADMIN_PASSWORD (or ADMIN_PASSWORD) in Vercel to open this page.',
    })
  }

  if (!passwordOk(req)) {
    await delay(350)
    return sendJson(res, 401, { error: 'unauthorized', message: 'Wrong password.' })
  }

  const data = await readAll()
  return sendJson(res, 200, {
    ...data,
    store: storeKind(),
    telegram: telegramConfigured(),
    judgeFloor: JUDGE_FLOOR,
    transcripts: process.env.LIVE_TRANSCRIPTS === 'true',
    targetConfigured: isConfigured(),
    env: envReport(),
  })
}

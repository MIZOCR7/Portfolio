import {
  compact,
  levenshtein,
  normalizeName,
  romanize,
  similarity,
  skeleton,
  splitList,
  stripLeadIns,
} from './normalize.js'

/* Confidence bands. Anything at or above PASS is accepted, between SOFT and
   PASS the gentle question is asked, and below SOFT the visitor gets the
   friendly invitation-only page. */
export const PASS = 0.85
export const SOFT = 0.55
const JUDGE_FLOOR = 0.3

let cached = null
let cachedKey = ''

export function targetNames() {
  return [
    ...splitList(process.env.TARGET_NAME_AR),
    ...splitList(process.env.TARGET_NAME_EN),
    ...splitList(process.env.TARGET_ALIASES || process.env.TARGET_ALIAS),
  ]
}

export function isConfigured() {
  return targetNames().length > 0
}

/* Full spellings, single-token nicknames, and the given name of every full
   spelling. Family-name tokens are only ever compared as part of a whole name. */
export function buildTarget() {
  const raw = targetNames()
  const key = raw.join('|')
  if (cached && cachedKey === key) return cached

  const seen = new Set()
  const full = []
  const core = []

  for (const entry of raw) {
    const norm = normalizeName(entry)
    if (!norm) continue
    const tokens = norm.split(' ')
    if (tokens.length === 1) {
      if (!core.includes(tokens[0])) core.push(tokens[0])
    } else if (!core.includes(tokens[0])) {
      core.push(tokens[0])
    }
    if (seen.has(norm)) continue
    seen.add(norm)
    full.push({ norm, tokens })
  }

  const target = { full, core }
  cached = target
  cachedKey = key
  return target
}

/* Arabic nicknames often drop the first ح/ه: حبيبة becomes "Beba", "Biba",
   "Abiba". Dropping that letter from either side lets the rest of the word
   decide instead of an initial a nickname no longer shares. */
function dropH(value) {
  return value.length >= 3 && value.startsWith('h') ? value.slice(1) : ''
}

/* Words half the internet uses for anyone. They open nothing, whatever the
   environment says, because everyone can type them. */
const GENERIC = new Set([
  'baby',
  'babes',
  'babe',
  'love',
  'luv',
  'habibti',
  'hbibti',
  'habibi',
  'hbibi',
  'بيبى',
  'بيبي',
  'حبيبتي',
  'حبيبتى',
  'حبيبي',
  'حب',
  'يا',
  'ya',
])

function isGeneric(token) {
  return GENERIC.has(token) || GENERIC.has(romanize(token))
}

function tokenScore(left, right) {
  let score = similarity(left, right)
  const leftSkeleton = skeleton(left)
  const rightSkeleton = skeleton(right)
  /* Two consonants or more agreeing is how nicknames are made (beba → حبيبة);
     a single one is noise (Ali / Ola). */
  const sameSkeleton = leftSkeleton.length >= 2 && leftSkeleton === rightSkeleton
  if (sameSkeleton) score = Math.max(score, 0.95)
  else if (
    /* One consonant of difference only counts when there are at least three of
       them to compare. With two, "Abeer" and "Habiba" collapse into the same
       pair and a stranger walks in. */
    leftSkeleton.length >= 3 &&
    rightSkeleton.length >= 3 &&
    leftSkeleton[0] === rightSkeleton[0] &&
    levenshtein(leftSkeleton, rightSkeleton) <= 1 &&
    score >= 0.7
  ) {
    score = Math.max(score, 0.88)
  }

  /* Jaro is generous with short strings: "Mariam" and "Habiba" share three
     letters and score 0.67. Names that do not even begin with the same sound
     are almost never the same name — unless their consonants already agree. */
  if (!sameSkeleton && left[0] !== right[0]) score *= 0.6

  // Very short fragments are too easy to hit by accident.
  if (Math.min(left.length, right.length) < 3) score = Math.min(score, 0.8)
  return score
}

function compareToken(a, b) {
  const left = romanize(a)
  const right = romanize(b)
  if (!left || !right) return { score: 0, reason: 'empty' }
  if (left === right) return { score: 1, reason: 'exact' }

  let best = tokenScore(left, right)
  let reason = 'fuzzy'

  for (const [one, other] of [
    [dropH(left), right],
    [left, dropH(right)],
  ]) {
    if (!one || !other) continue
    const alt = tokenScore(one, other)
    if (alt > best) {
      best = alt
      reason = 'nickname'
    }
  }

  return { score: best, reason }
}

/* Returns { confidence, reason } for a free-text name. Pure and synchronous,
   so the caller can decide whether the Gemini judge is worth a request. */
export function scoreName(input) {
  const norm = normalizeName(input)
  if (!norm) return { confidence: 0, reason: 'empty', normalized: '' }

  const direct = scoreNormalized(norm)

  /* "my name is Habiba" / "اسمي حبيبة" should score exactly as "Habiba" does. */
  const trimmed = stripLeadIns(norm)
  if (trimmed && trimmed !== norm) {
    const without = scoreNormalized(trimmed)
    if (without.confidence > direct.confidence) return { ...without, normalized: norm }
  }

  return { ...direct, normalized: norm }
}

function scoreNormalized(norm) {
  const target = buildTarget()
  if (!target.full.length) return { confidence: 0, reason: 'not_configured' }

  const tokens = norm.split(' ').filter(token => !isGeneric(token))
  const joined = compact(norm)

  /* "baby", "حبيبتي", "love" — nothing about them points at one person. */
  if (!tokens.length) return { confidence: 0, reason: 'generic' }

  for (const variant of target.full) {
    if (norm === variant.norm) return { confidence: 1, reason: 'exact' }
  }
  for (const variant of target.full) {
    if (joined === compact(variant.norm)) return { confidence: 0.98, reason: 'exact' }
  }

  let best = 0
  let reason = 'none'

  if (tokens.length === 1) {
    for (const name of target.core) {
      const match = compareToken(tokens[0], name)
      if (match.score > best) {
        best = match.score
        reason = match.reason
      }
    }
    return { confidence: round(best), reason }
  }

  /* Several words: the given name has to be in there, and the rest of the
     input only adds weight — a stranger who shares a family name scores low. */
  for (const variant of target.full) {
    let coreScore = 0
    for (const name of target.core) {
      for (const token of tokens) coreScore = Math.max(coreScore, compareToken(token, name).score)
    }
    const fullScore = similarity(joined, compact(variant.norm))
    const score = coreScore >= 0.6 ? 0.7 * coreScore + 0.3 * fullScore : coreScore * 0.6
    if (score > best) {
      best = score
      reason = coreScore >= 0.6 ? 'fuzzy' : 'partial'
    }
  }

  return { confidence: round(best), reason }
}

function round(value) {
  return Math.round(Math.max(0, Math.min(1, value)) * 1000) / 1000
}

export function shouldAskJudge(local) {
  return local.confidence < PASS && local.confidence >= JUDGE_FLOOR
}

export { JUDGE_FLOOR, round }

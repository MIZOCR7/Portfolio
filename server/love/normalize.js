/* ─────────────────────────────────────────────────────────────
   Name normalisation and fuzzy comparison for the private gate.
   Server-side only: the target's names live in environment
   variables, so nothing private ever reaches the browser bundle.
   ───────────────────────────────────────────────────────────── */

const ARABIC_MARKS = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED]/g
const TATWEEL = /\u0640/g
const NOT_NAME = /[^\p{L}\p{N}\s]/gu

const ARABIC_FOLDS = [
  [/[أإآٱ]/g, 'ا'],
  [/[ىئ]/g, 'ي'],
  [/ؤ/g, 'و'],
  [/ة/g, 'ه'],
]

const ARABIC_LATIN = {
  ا: 'a',
  ب: 'b',
  ت: 't',
  ث: 'th',
  ج: 'j',
  ح: 'h',
  خ: 'kh',
  د: 'd',
  ذ: 'dh',
  ر: 'r',
  ز: 'z',
  س: 's',
  ش: 'sh',
  ص: 's',
  ض: 'd',
  ط: 't',
  ظ: 'z',
  ع: 'a',
  غ: 'gh',
  ف: 'f',
  ق: 'q',
  ك: 'k',
  ل: 'l',
  م: 'm',
  ن: 'n',
  ه: 'h',
  و: 'w',
  ي: 'y',
  ء: '',
}

/* Franco/Arabizi digits stand for Arabic letters: 7abiba = habiba, 3omr = omr,
   9 = ص, 5 = خ. Reading them as the letter keeps a name comparable however it
   was typed on a phone. */
const ARABIZI = { 2: 'a', 3: 'a', 4: 'th', 5: 'k', 6: 't', 7: 'h', 8: 'g', 9: 's' }

function latinFold(value) {
  return value
    .replace(/ee|ie|ei/g, 'i')
    .replace(/oo|ou/g, 'u')
    .replace(/ph/g, 'f')
    .replace(/dh/g, 'd')
    .replace(/th/g, 't')
    .replace(/kh/g, 'k')
    .replace(/gh/g, 'g')
    .replace(/sh/g, 's')
    .replace(/aa/g, 'a')
}

/* Lowercase, strip Arabic diacritics and tatweel, unify the letter forms that
   people type interchangeably, drop punctuation and collapse spaces. */
export function normalizeName(value) {
  if (typeof value !== 'string') return ''
  let name = value.normalize('NFKC').toLowerCase()
  name = name.replace(ARABIC_MARKS, '').replace(TATWEEL, '')
  for (const [pattern, replacement] of ARABIC_FOLDS) name = name.replace(pattern, replacement)
  name = name.replace(NOT_NAME, ' ')
  return name.replace(/\s+/g, ' ').trim()
}

export function compact(value) {
  return value.replace(/\s+/g, '')
}

/* A Latin reading of either script, so حبيبة and Habeeba meet in the middle. */
export function romanize(value) {
  let out = ''
  for (const char of value.normalize('NFKC').toLowerCase()) {
    if (ARABIC_LATIN[char] !== undefined) out += ARABIC_LATIN[char]
    else if (ARABIZI[char] !== undefined) out += ARABIZI[char]
    else if (/[a-z0-9]/.test(char)) out += char
    else if (/\s/.test(char)) out += ' '
  }
  return latinFold(out.replace(/\s+/g, ' ').trim())
}

/* Vowel-free skeleton: Habiba, Habeeba and Hbiba all reduce to "hbb".
   `y` is folded into `i` first, so the Arabic spelling حبيبة (hbybh) and the
   Latin one (habiba) meet at the same skeleton. */
export function skeleton(value) {
  return value
    .replace(/y/g, 'i')
    .replace(/[aeiou]/g, '')
    .replace(/h$/, '')
}

/* People say "my name is …" or "اسمي …" as often as the bare name, and the
   voice agent sometimes passes the whole sentence through. */
const LEAD_IN = /^(?:hello|hi|hey|salam|salaam|السلام عليكم|سلام|مرحبا|اهلا|my name is|my name s|the name is|name is|name s|this is|i am|im|it s|its|me is|انا|اسمي|معك|اتفضل)\s+/u

export function stripLeadIns(norm) {
  let out = norm
  for (let i = 0; i < 3; i += 1) {
    const next = out.replace(LEAD_IN, '').trim()
    if (next === out) break
    out = next
  }
  return out
}

export function splitList(value) {
  if (typeof value !== 'string') return []
  return value
    .split(/[,;\n|،]+/)
    .map(part => part.trim())
    .filter(Boolean)
}

export function levenshtein(a, b) {
  if (a === b) return 0
  if (!a.length) return b.length
  if (!b.length) return a.length
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i]
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      current[j] = Math.min(current[j - 1] + 1, previous[j] + 1, previous[j - 1] + cost)
    }
    previous = current
  }
  return previous[b.length]
}

function jaro(a, b) {
  const aLen = a.length
  const bLen = b.length
  if (!aLen || !bLen) return 0
  const range = Math.max(0, Math.floor(Math.max(aLen, bLen) / 2) - 1)
  const aMatch = new Array(aLen).fill(false)
  const bMatch = new Array(bLen).fill(false)
  let matches = 0

  for (let i = 0; i < aLen; i += 1) {
    const start = Math.max(0, i - range)
    const end = Math.min(i + range + 1, bLen)
    for (let j = start; j < end; j += 1) {
      if (bMatch[j] || a[i] !== b[j]) continue
      aMatch[i] = true
      bMatch[j] = true
      matches += 1
      break
    }
  }
  if (!matches) return 0

  let transpositions = 0
  let k = 0
  for (let i = 0; i < aLen; i += 1) {
    if (!aMatch[i]) continue
    while (!bMatch[k]) k += 1
    if (a[i] !== b[k]) transpositions += 1
    k += 1
  }

  return (matches / aLen + matches / bLen + (matches - transpositions / 2) / matches) / 3
}

export function jaroWinkler(a, b) {
  if (a === b) return 1
  if (!a || !b) return 0
  const base = jaro(a, b)
  if (base <= 0.7) return base
  let prefix = 0
  while (prefix < Math.min(4, a.length, b.length) && a[prefix] === b[prefix]) prefix += 1
  return base + prefix * 0.1 * (1 - base)
}

export function similarity(a, b) {
  if (a === b) return 1
  const longest = Math.max(a.length, b.length)
  if (!longest) return 0
  return Math.max(jaroWinkler(a, b), 1 - levenshtein(a, b) / longest)
}

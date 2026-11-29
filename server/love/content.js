import { splitList } from './normalize.js'

/* ─────────────────────────────────────────────────────────────
   The private words. Every string here comes from the server
   environment (Vercel -> Settings -> Environment Variables):
   nothing in this file is bundled for the browser, and nothing
   is invented as a fallback — an unset variable stays empty.

   Several spellings of each name are accepted, because the names
   were handed out before the code existed. The first one that has
   a value wins; the order is only a tie-break, not a preference.
   ───────────────────────────────────────────────────────────── */

/* Vercel's dashboard stores a literal "\n" when people paste a line
   break, so both a real newline and the two characters are honoured. */
function unescape(raw) {
  return raw.replace(/\\r\\n|\\n/g, '\n').replace(/\\r/g, '\n')
}

export function paragraphs(raw) {
  if (typeof raw !== 'string') return []
  return unescape(raw)
    .split(/\n\s*\n/)
    .map(part => part.trim())
    .filter(Boolean)
}

export function pick(...names) {
  for (const name of names) {
    const value = String(process.env[name] || '').trim()
    if (value) return unescape(value)
  }
  return ''
}

export function privateContent() {
  return {
    title: pick('LOVE_TITLE_AR', 'LOVE_TITLE', 'LOVE_TITLE_EN'),
    greeting: pick('LOVE_GREETING_AR', 'LOVE_GREETING'),
    paragraphs: paragraphs(
      pick('LOVE_MESSAGE_AR', 'LOVE_MESSAGE_PAGE', 'LOVE_MESSAGE', 'LOVE_MESSAGE_PAGE_AR')
    ),
    closing: pick('LOVE_CLOSING_AR', 'LOVE_CLOSING'),
    signature: pick('LOVE_SIGNATURE_AR', 'LOVE_SIGNATURE'),
    intensity: loveIntensity(),
  }
}

/* What the voice is asked to say. When LOVE_MESSAGE_LIVE is set it is the
   spoken version of the message; otherwise the page text is spoken. */
export function liveMessage() {
  return pick('LOVE_MESSAGE_LIVE', 'LOVE_MESSAGE_LIVE_AR', 'LOVE_MESSAGE_VOICE')
}

export function loveIntensity() {
  const value = String(process.env.LOVE_INTENSITY || 'romantic').toLowerCase()
  return ['gentle', 'warm', 'romantic'].includes(value) ? value : 'romantic'
}

export function softQuestion() {
  return pick('LOVE_SOFT_QUESTION', 'SOFT_QUESTION', 'LOVE_SOFT_Q')
}

export function softAnswers() {
  return splitList(pick('LOVE_SOFT_ANSWERS', 'SOFT_ANSWERS', 'LOVE_SOFT_ANSWER'))
}

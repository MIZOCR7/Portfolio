import { splitList } from './normalize.js'

/* ─────────────────────────────────────────────────────────────
   The private words. Every string here comes from the server
   environment (Vercel -> Settings -> Environment Variables):
   nothing in this file is bundled for the browser, and nothing
   is invented as a fallback — an unset variable stays empty.
   ───────────────────────────────────────────────────────────── */

function paragraphs(raw) {
  if (typeof raw !== 'string') return []
  return raw
    .split(/\n\s*\n/)
    .map(part => part.trim())
    .filter(Boolean)
}

/* The documented names come first; the shorter spellings are accepted too, so
   a variable saved as LOVE_MESSAGE still lands on the page. */
function pick(...names) {
  for (const name of names) {
    const value = String(process.env[name] || '').trim()
    if (value) return value
  }
  return ''
}

export function privateContent() {
  return {
    title: pick('LOVE_TITLE_AR', 'LOVE_TITLE'),
    greeting: pick('LOVE_GREETING_AR', 'LOVE_GREETING'),
    paragraphs: paragraphs(pick('LOVE_MESSAGE_AR', 'LOVE_MESSAGE')),
    closing: pick('LOVE_CLOSING_AR', 'LOVE_CLOSING'),
    signature: pick('LOVE_SIGNATURE_AR', 'LOVE_SIGNATURE'),
    intensity: loveIntensity(),
  }
}

export function loveIntensity() {
  const value = String(process.env.LOVE_INTENSITY || 'romantic').toLowerCase()
  return ['gentle', 'warm', 'romantic'].includes(value) ? value : 'romantic'
}

export function softQuestion() {
  return String(process.env.LOVE_SOFT_QUESTION || process.env.LOVE_SOFT_Q || '').trim()
}

export function softAnswers() {
  return splitList(process.env.LOVE_SOFT_ANSWERS || process.env.LOVE_SOFT_ANSWER)
}

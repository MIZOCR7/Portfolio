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

function envValue(name) {
  return String(process.env[name] || '').trim()
}

export function privateContent() {
  return {
    title: envValue('LOVE_TITLE_AR'),
    greeting: envValue('LOVE_GREETING_AR'),
    paragraphs: paragraphs(process.env.LOVE_MESSAGE_AR),
    closing: envValue('LOVE_CLOSING_AR'),
    signature: envValue('LOVE_SIGNATURE_AR'),
    intensity: loveIntensity(),
  }
}

export function loveIntensity() {
  const value = String(process.env.LOVE_INTENSITY || 'romantic').toLowerCase()
  return ['gentle', 'warm', 'romantic'].includes(value) ? value : 'romantic'
}

export function softQuestion() {
  return String(process.env.LOVE_SOFT_QUESTION || '').trim()
}

export function softAnswers() {
  return splitList(process.env.LOVE_SOFT_ANSWERS)
}

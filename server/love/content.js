import { splitList } from './normalize.js'

/* ─────────────────────────────────────────────────────────────
   The private words. Every string here comes from the server
   environment: nothing in this file is bundled for the browser.
   The placeholders below are intentional — fill the env vars in
   Vercel and they disappear.
   ───────────────────────────────────────────────────────────── */

const PLACEHOLDER_PARAGRAPHS = [
  'هذا النص مؤقت. اكتب كلماتك في المتغيّر LOVE_MESSAGE_AR على الخادم، وستظهر هنا كما هي — فقرة بعد فقرة.',
  'لا شيء هنا يطلب منكِ ردًّا. مجرّد مساحة هادئة تُركت لكِ.',
]

function paragraphs(raw) {
  if (typeof raw !== 'string') return []
  return raw
    .split(/\n\s*\n/)
    .map(part => part.trim())
    .filter(Boolean)
}

export function privateContent() {
  const body = paragraphs(process.env.LOVE_MESSAGE_AR)
  return {
    title: process.env.LOVE_TITLE_AR || 'مساحة صغيرة',
    greeting: process.env.LOVE_GREETING_AR || 'أهلًا بكِ هنا.',
    paragraphs: body.length ? body : PLACEHOLDER_PARAGRAPHS,
    closing: process.env.LOVE_CLOSING_AR || 'لا شيء مطلوب منكِ. كوني بخير فقط.',
    signature: process.env.LOVE_SIGNATURE_AR || '',
    intensity: loveIntensity(),
  }
}

export function loveIntensity() {
  const value = String(process.env.LOVE_INTENSITY || 'warm').toLowerCase()
  return ['gentle', 'warm', 'romantic'].includes(value) ? value : 'warm'
}

export function softQuestion() {
  return String(process.env.LOVE_SOFT_QUESTION || '').trim()
}

export function softAnswers() {
  return splitList(process.env.LOVE_SOFT_ANSWERS)
}

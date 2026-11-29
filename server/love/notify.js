/* Telegram notifications for the owner. Every call is best-effort: a missing
   token or a slow Telegram must never break the visitor's request. */
function escape(value) {
  return String(value ?? '').replace(/\s+/g, ' ').slice(0, 220)
}

export function telegramConfigured() {
  return Boolean(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID)
}

async function send(text) {
  const token = process.env.TELEGRAM_BOT_TOKEN
  const chat = process.env.TELEGRAM_CHAT_ID
  if (!token || !chat) return false
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chat, text, disable_web_page_preview: true }),
      signal: AbortSignal.timeout(4000),
    })
    return res.ok
  } catch {
    return false
  }
}

export async function notifyMatch(entry) {
  return send(
    [
      '💛 Love app — name matched',
      `time: ${escape(entry.at)}`,
      `typed: ${escape(entry.typed)} → ${escape(entry.normalized)}`,
      `decision: ${escape(entry.decision)} (${Math.round((entry.confidence || 0) * 100)}%)`,
      `judge: ${escape(entry.judge || 'local only')}`,
      `where: ${escape(entry.city)}, ${escape(entry.country)}`,
      `device: ${escape(entry.device)}`,
    ].join('\n')
  )
}

export async function notifyClose(entry) {
  return send(
    [
      '🤔 Love app — a near miss',
      `time: ${escape(entry.at)}`,
      `typed: ${escape(entry.typed)}`,
      `decision: fail (${Math.round((entry.confidence || 0) * 100)}%)`,
      `where: ${escape(entry.city)}, ${escape(entry.country)}`,
      `device: ${escape(entry.device)}`,
    ].join('\n')
  )
}

export async function notifyLivePrivate(entry) {
  return send(
    [
      '🎙 Love app — private voice session started',
      `time: ${escape(entry.at)}`,
      `where: ${escape(entry.city)}, ${escape(entry.country)}`,
      `device: ${escape(entry.device)}`,
      'transcripts: off unless LIVE_TRANSCRIPTS=true',
    ].join('\n')
  )
}

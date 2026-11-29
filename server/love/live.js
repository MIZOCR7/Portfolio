import { loveLivePrompt } from './prompt.js'

/* Gemini Live ephemeral tokens, same pattern as /api/live: the real key stays
   on the server and the token is locked to the model, the voice, the neutral
   prompt and the single tool the agent may call. */
export const LOVE_LIVE_MODEL =
  process.env.LOVE_LIVE_MODEL || process.env.GEMINI_LIVE_MODEL || 'gemini-3.8-live'
/* Ziad speaks this call himself, so the voice is male. `Puck` is a young, warm
   male prebuilt voice; the old female default (Aoede) and the other female
   voices are mapped away so an env value copied from older notes cannot bring a
   woman's voice back. */
const MALE_VOICE = 'Puck'
const FEMALE_VOICES = new Set(['aoede', 'kore', 'leda', 'zephyr', 'callirrhoe', 'autonoe', 'despina', 'erinome', 'laomedeia', 'achernar', 'pulcherrima', 'sulafat', 'vindemiatrix'])

function resolveVoice() {
  const raw = String(process.env.LOVE_LIVE_VOICE || process.env.LOVE_VOICE || '').trim()
  if (!raw) return MALE_VOICE
  const lower = raw.toLowerCase()
  if (['male', 'man', 'm', 'رجل', 'ولد'].includes(lower)) return MALE_VOICE
  if (FEMALE_VOICES.has(lower)) {
    console.warn(`Love Live voice "${raw}" is a female voice; using the male voice ${MALE_VOICE} instead.`)
    return MALE_VOICE
  }
  return raw
}

export const LOVE_LIVE_VOICE = resolveVoice()

const SESSION_MS = 30 * 60 * 1000
const START_WINDOW_MS = 60 * 1000

export class LoveLiveError extends Error {
  constructor(message, status = 500, code = 'love_live_error') {
    super(message)
    this.status = status
    this.code = code
  }
}

const VERIFY_TOOL = {
  name: 'verify_name',
  description:
    'Check whether the name a visitor gave belongs to the person this page was made for. Call it as soon as you hear a name, and again with the same name plus their answer if it returns an "ask" field.',
  parameters: {
    type: 'OBJECT',
    properties: {
      name: {
        type: 'STRING',
        description:
          'The name on its own, as the visitor said it — not the whole sentence, and without "my name is".',
      },
      answer: {
        type: 'STRING',
        description: 'Their answer, only if a previous call returned an "ask" question.',
      },
    },
    required: ['name'],
  },
}

/* Measured against the live API: a constrained (ephemeral-token) session that
   carries `proactivity.proactiveAudio` or `generationConfig.enableAffectiveDialog`
   accepts the setup and then closes with 1007 "invalid argument" on the first
   input of any kind — text or microphone audio. Tools and the transcriptions are
   safe. So the expressive fields stay off, and the browser opens the call with
   its own first turn instead of relying on the model speaking unprompted.

   Google also rejects an otherwise unsupported field with a bare 400, so the
   token is minted from the richest safe setup down to a bare one. */
const LADDER = [
  { label: 'transcripts+voice', transcripts: true, voice: true },
  { label: 'plain', transcripts: false, voice: true },
  { label: 'default-voice', transcripts: false, voice: false },
]

function liveSetup({ unlocked, transcripts, voice }) {
  const generationConfig = { responseModalities: ['AUDIO'] }
  if (voice) {
    generationConfig.speechConfig = {
      voiceConfig: { prebuiltVoiceConfig: { voiceName: LOVE_LIVE_VOICE } },
    }
  }

  const setup = {
    model: `models/${LOVE_LIVE_MODEL}`,
    generationConfig,
    systemInstruction: { parts: [{ text: loveLivePrompt({ unlocked }) }] },
    tools: [{ functionDeclarations: [VERIFY_TOOL] }],
  }
  if (transcripts) {
    setup.inputAudioTranscription = {}
    setup.outputAudioTranscription = {}
  }
  return setup
}

export function getLoveLiveStatus() {
  return {
    configured: Boolean(process.env.GEMINI_API_KEY),
    model: LOVE_LIVE_MODEL,
    voice: LOVE_LIVE_VOICE,
    language: 'ar-EG',
    transcripts: process.env.LIVE_TRANSCRIPTS === 'true',
  }
}

/* Google's error body is JSON with a readable message; anything else is cut so
   a raw blob never reaches the browser. */
function readableDetail(raw) {
  const text = String(raw || '').trim()
  if (!text) return ''
  try {
    const parsed = JSON.parse(text)
    const message = parsed?.error?.message || parsed?.message
    if (typeof message === 'string' && message.trim()) return message.trim().slice(0, 220)
  } catch {
    /* not JSON */
  }
  return text.replace(/\s+/g, ' ').slice(0, 220)
}

async function mint(setup) {
  const key = process.env.GEMINI_API_KEY
  const now = Date.now()
  const body = {
    uses: 1,
    expireTime: new Date(now + SESSION_MS).toISOString(),
    newSessionExpireTime: new Date(now + START_WINDOW_MS).toISOString(),
    bidiGenerateContentSetup: setup,
  }

  let res
  try {
    res = await fetch('https://generativelanguage.googleapis.com/v1beta/auth_tokens', {
      method: 'POST',
      headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    })
  } catch {
    throw new LoveLiveError('The voice service could not be reached. Try again in a moment.', 502, 'live_unreachable')
  }

  if (!res.ok) {
    const detail = await res.text().catch(() => '')
    return { res, detail }
  }
  return { res, detail: '' }
}

export async function createLoveLiveToken({ unlocked = false } = {}) {
  if (!process.env.GEMINI_API_KEY) {
    throw new LoveLiveError(
      'Gemini Live is not configured on this deployment. Add GEMINI_API_KEY in Vercel and redeploy.',
      503,
      'missing_key'
    )
  }

  let status = 0
  let detail = ''

  for (const rung of LADDER) {
    const attempt = await mint(liveSetup({ unlocked, ...rung }))
    if (attempt.res.ok) {
      const data = await attempt.res.json().catch(() => null)
      if (!data?.name) {
        throw new LoveLiveError('The voice service returned no session token. Try again.', 502, 'live_token_missing')
      }
      if (rung.label !== LADDER[0].label) console.warn('Love Live token minted with reduced setup:', rung.label)
      return {
        token: data.name,
        model: LOVE_LIVE_MODEL,
        voice: rung.voice ? LOVE_LIVE_VOICE : null,
        transcripts: Boolean(rung.transcripts),
      }
    }

    status = attempt.res.status
    detail = readableDetail(attempt.detail)
    console.error('Love Live token error', status, rung.label, detail)
    if (status === 429) {
      throw new LoveLiveError('The voice service is busy right now. Try again shortly.', 429, 'rate_limited')
    }
    if (status !== 400 && status !== 404) break
  }

  const suffix = detail ? ` Google says: ${detail}` : ''
  throw new LoveLiveError(`The voice session could not start.${suffix}`, 502, 'live_token_error')
}

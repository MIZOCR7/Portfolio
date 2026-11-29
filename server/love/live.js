import { loveLivePrompt } from './prompt.js'

/* Gemini Live ephemeral tokens, same pattern as /api/live: the real key stays
   on the server and the token is locked to the model, the voice, the neutral
   prompt and the single tool the agent may call. */
export const LOVE_LIVE_MODEL =
  process.env.LOVE_LIVE_MODEL || process.env.GEMINI_LIVE_MODEL || 'gemini-3.8-live'
export const LOVE_LIVE_VOICE = process.env.LOVE_LIVE_VOICE || 'Aoede'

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

function liveSetup({ unlocked, expressive }) {
  const generationConfig = {
    responseModalities: ['AUDIO'],
    speechConfig: {
      voiceConfig: { prebuiltVoiceConfig: { voiceName: LOVE_LIVE_VOICE } },
    },
  }
  if (expressive) generationConfig.enableAffectiveDialog = true

  const setup = {
    model: `models/${LOVE_LIVE_MODEL}`,
    generationConfig,
    systemInstruction: { parts: [{ text: loveLivePrompt({ unlocked }) }] },
    tools: [{ functionDeclarations: [VERIFY_TOOL] }],
    inputAudioTranscription: {},
    outputAudioTranscription: {},
  }
  if (expressive) setup.proactivity = { proactiveAudio: true }
  return setup
}

export function getLoveLiveStatus() {
  return {
    configured: Boolean(process.env.GEMINI_API_KEY),
    model: LOVE_LIVE_MODEL,
    voice: LOVE_LIVE_VOICE,
    transcripts: process.env.LIVE_TRANSCRIPTS === 'true',
  }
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
    console.error('Love Live token error', res.status, detail.slice(0, 300))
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

  // Expressive audio is supported on the native-audio models; if the deployment
  // pins a model that rejects those fields, the session still starts without them.
  let attempt = await mint(liveSetup({ unlocked, expressive: true }))
  if (attempt.res.status === 400) {
    attempt = await mint(liveSetup({ unlocked, expressive: false }))
  }

  if (!attempt.res.ok) {
    if (attempt.res.status === 429) {
      throw new LoveLiveError('The voice service is busy right now. Try again shortly.', 429, 'rate_limited')
    }
    throw new LoveLiveError('The voice session could not start. Try again in a moment.', 502, 'live_token_error')
  }

  const data = await attempt.res.json().catch(() => null)
  if (!data?.name) {
    throw new LoveLiveError('The voice service returned no session token. Try again.', 502, 'live_token_missing')
  }

  return {
    token: data.name,
    model: LOVE_LIVE_MODEL,
    voice: LOVE_LIVE_VOICE,
    transcripts: process.env.LIVE_TRANSCRIPTS === 'true',
  }
}

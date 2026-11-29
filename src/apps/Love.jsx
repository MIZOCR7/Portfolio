import { useCallback, useEffect, useRef, useState } from 'react'
import { getLoveLiveStatus, loadLoveContent, verifyName } from '../lib/loveClient'
import { LiveSession } from '../lib/liveAgent'
import { trackTranscript } from '../lib/analytics'
import LiveWave from '../components/LiveWave'

const TOKEN_KEY = 'love-token'

/* The first turn of every call. It makes the agent greet and ask for the name
   even when the model does not speak proactively, so nobody reaches the voice
   without being asked who they are. */
const LOVE_OPENING =
  'This is the start of the call. Begin speaking Egyptian Arabic from your very first word, in the male voice, as Ziad: one short warm Arabic greeting, then ask her name in Arabic. Ask nothing else before her answer, and do not greet in English.'

const LIVE_IDLE = {
  status: 'idle',
  error: null,
  code: null,
  notice: '',
  line: '',
  model: null,
  voice: null,
  verified: false,
  startedAt: 0,
}

function Heart({ className = 'h-6 w-6' }) {
  return (
    <svg
      viewBox="0 0 32 32"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M16 26.4S5.6 20.1 5.6 12.9A5.85 5.85 0 0 1 16 9.2a5.85 5.85 0 0 1 10.4 3.7c0 7.2-10.4 13.5-10.4 13.5Z" />
    </svg>
  )
}

function MicIcon({ className = 'h-3.5 w-3.5' }) {
  return (
    <svg
      viewBox="0 0 16 16"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <rect x="5.4" y="1.6" width="5.2" height="8.1" rx="2.6" />
      <path d="M3.4 7.6a4.6 4.6 0 0 0 9.2 0M8 12.2v2.2M5.9 14.4h4.2" />
    </svg>
  )
}

function UserIcon({ className = 'h-4 w-4' }) {
  return (
    <svg
      viewBox="0 0 16 16"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="8" cy="5.4" r="2.7" />
      <path d="M2.8 14c.5-2.6 2.6-4.1 5.2-4.1s4.7 1.5 5.2 4.1" />
    </svg>
  )
}

function ArrowIcon({ className = 'h-4 w-4' }) {
  return (
    <svg
      viewBox="0 0 16 16"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M2.6 8h10.2M8.6 3.8 12.8 8l-4.2 4.2" />
    </svg>
  )
}

function Spinner({ className = 'h-4 w-4' }) {
  return (
    <svg viewBox="0 0 16 16" className={`${className} animate-spin`} fill="none" aria-hidden="true">
      <circle cx="8" cy="8" r="6" stroke="currentColor" strokeWidth="1.6" opacity="0.25" />
      <path d="M14 8a6 6 0 0 0-6-6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  )
}

/* The window shell: warm paper with one slow glow above the card, so the app
   still belongs to the desktop in light and dark. */
function Shell({ children, dir = 'ltr', tone = 'light' }) {
  return (
    <div dir={dir} className="relative h-full overflow-x-hidden overflow-y-auto bg-[var(--win)]">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            tone === 'dark'
              ? 'radial-gradient(120% 85% at 50% 0%, rgba(224,169,126,0.14), transparent 62%)'
              : 'radial-gradient(125% 85% at 50% -5%, rgba(214,150,116,0.20), transparent 64%)',
        }}
      />
      <div
        aria-hidden="true"
        className="love-glow pointer-events-none absolute inset-x-0 top-[-110px] mx-auto h-[300px] w-[340px] rounded-full blur-2xl"
      />
      <div className="relative flex min-h-full flex-col">{children}</div>
    </div>
  )
}

function Card({ children, className = '' }) {
  return (
    <div className={`love-card rounded-[22px] border border-[var(--line)] bg-[var(--win)] ${className}`}>
      {children}
    </div>
  )
}

function Badge({ muted = false }) {
  return (
    <span
      className={`flex h-[52px] w-[52px] items-center justify-center rounded-[17px] border ${
        muted
          ? 'border-[var(--line)] bg-[var(--win-2)] text-[var(--dim)]'
          : 'border-[#c98b62]/30 bg-[linear-gradient(158deg,rgba(224,169,126,0.24),rgba(214,150,116,0.04))] text-[#b1795a] dark:text-[#e8b48c]'
      }`}
    >
      <Heart className="h-[26px] w-[26px]" />
    </span>
  )
}

const eyebrow = 'text-[9.5px] font-semibold uppercase tracking-[0.32em] text-[var(--dim)]'
const muted = 'text-[12.5px] leading-relaxed text-[var(--dim)]'
const fieldWrap =
  'flex items-center gap-2.5 rounded-[13px] border border-[var(--line)] bg-[var(--win-2)] px-3.5 py-3 transition focus-within:border-[#c98b62]/65 focus-within:ring-4 focus-within:ring-[#c98b62]/12'
const fieldInput =
  'w-full min-w-0 bg-transparent text-[14px] text-[var(--fg)] outline-none placeholder:text-[var(--dim)]/60'
const primaryButton =
  'inline-flex w-full items-center justify-center gap-2 rounded-[13px] bg-[#b1795a] px-4 py-3 text-[13px] font-semibold text-white transition hover:bg-[#9f6b4d] active:translate-y-px disabled:cursor-not-allowed disabled:opacity-35 dark:bg-[#c98b62] dark:text-[#231512] dark:hover:bg-[#d69a72]'
const quietButton =
  'inline-flex items-center justify-center gap-1.5 rounded-[10px] border border-[var(--line)] bg-[var(--win-2)] px-3.5 py-2 text-[12px] font-medium text-[var(--fg)] transition hover:bg-[var(--hover)]'
const textLink =
  'text-[11.5px] text-[var(--dim)] underline decoration-[var(--line)] underline-offset-4 transition hover:text-[var(--fg)]'

function explain(error) {
  if (!error) return ''
  if (error.code === 'rate_limited') return 'That is a lot of tries. Give it a few minutes.'
  if (error.code === 'not_configured') return 'This corner is not switched on yet. Add the name and token variables in Vercel.'
  if (error.code === 'empty_name') return 'A name is needed first.'
  return error.message || 'Something went quiet just now. Try once more.'
}

export default function Love({ onOpenFolder }) {
  const [view, setView] = useState('gate')
  const [name, setName] = useState('')
  const [answer, setAnswer] = useState('')
  const [question, setQuestion] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [content, setContent] = useState(null)
  const [unlocked, setUnlocked] = useState(false)
  const [liveInfo, setLiveInfo] = useState(null)
  const [live, setLive] = useState(LIVE_IDLE)
  const [tick, setTick] = useState(0)

  const tokenRef = useRef(null)
  const directiveRef = useRef('')
  const unlockedRef = useRef(false)
  const liveRef = useRef(null)
  const levelsRef = useRef({ mic: 0, output: 0 })
  const retryRef = useRef(0)
  const readyRef = useRef(false)
  const autoStart = useRef(false)
  const startRef = useRef(null)
  const transcriptsRef = useRef(false)
  const userDraft = useRef('')
  const agentDraft = useRef('')

  useEffect(() => {
    let alive = true
    getLoveLiveStatus().then(info => {
      if (!alive) return
      setLiveInfo(info)
      transcriptsRef.current = Boolean(info.transcripts)
    })

    let saved = ''
    try {
      saved = window.sessionStorage.getItem(TOKEN_KEY) || ''
    } catch {
      /* private mode */
    }
    if (saved) {
      loadLoveContent(saved)
        .then(data => {
          if (!alive) return
          tokenRef.current = saved
          directiveRef.current = data.live?.directive || ''
          unlockedRef.current = true
          setContent(data.content)
          setUnlocked(true)
          setView('letter')
        })
        .catch(() => {
          try {
            window.sessionStorage.removeItem(TOKEN_KEY)
          } catch {
            /* ignore */
          }
        })
    }

    return () => {
      alive = false
      liveRef.current?.stop()
      liveRef.current = null
    }
  }, [])

  useEffect(() => {
    if (view !== 'live' || !live.startedAt) return undefined
    const id = window.setInterval(() => setTick(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [view, live.startedAt])

  const unlock = useCallback(async token => {
    const data = await loadLoveContent(token)
    tokenRef.current = token
    directiveRef.current = data.live?.directive || ''
    unlockedRef.current = true
    setContent(data.content)
    setUnlocked(true)
    try {
      window.sessionStorage.setItem(TOKEN_KEY, token)
    } catch {
      /* private mode */
    }
    return data
  }, [])

  const submitName = async event => {
    event.preventDefault()
    const typed = name.trim()
    if (!typed || busy) return
    setBusy(true)
    setError('')
    try {
      const result = await verifyName(typed)
      if (result.decision === 'pass' && result.token) {
        await unlock(result.token)
        setView('letter')
      } else if (result.decision === 'soft' && result.question) {
        setQuestion(result.question)
        setAnswer('')
        setView('soft')
      } else {
        setView('fail')
      }
    } catch (err) {
      setError(explain(err))
    } finally {
      setBusy(false)
    }
  }

  const submitAnswer = async event => {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const result = await verifyName(name.trim(), { answer: answer.trim() })
      if (result.decision === 'pass' && result.token) {
        await unlock(result.token)
        setView('letter')
      } else {
        setView('fail')
      }
    } catch (err) {
      setError(explain(err))
    } finally {
      setBusy(false)
    }
  }

  const handleToolCalls = useCallback(
    async calls => {
      const session = liveRef.current
      if (!session || !Array.isArray(calls) || !calls.length) return
      const responses = []

      for (const call of calls) {
        const id = call?.id
        const tool = call?.name || ''
        if (tool !== 'verify_name') {
          responses.push({ id, name: tool || 'unknown', response: { error: 'unknown_tool' } })
          continue
        }

        const typed = String(call?.args?.name || '').trim().slice(0, 120)
        const reply = String(call?.args?.answer || '').trim().slice(0, 120)

        if (!typed) {
          responses.push({
            id,
            name: tool,
            response: { match: false, note: 'Ask for the visitor’s name before checking.' },
          })
          continue
        }

        try {
          const result = await verifyName(typed, { answer: reply, channel: 'live' })
          if (result.decision === 'pass' && result.token) {
            const data = await unlock(result.token)
            setLive(prev => ({ ...prev, verified: true }))
            responses.push({
              id,
              name: tool,
              response: { match: true, directive: data.live?.directive || directiveRef.current || '' },
            })
          } else if (result.decision === 'soft' && result.question) {
            responses.push({ id, name: tool, response: { match: false, ask: result.question } })
          } else {
            responses.push({ id, name: tool, response: { match: false } })
          }
        } catch {
          responses.push({
            id,
            name: tool,
            response: { match: false, note: 'The check could not complete. Stay in portfolio mode.' },
          })
        }
      }

      liveRef.current?.sendToolResponses(responses)
    },
    [unlock]
  )

  const handleLiveEvent = useCallback(
    event => {
      switch (event.type) {
        case 'ready':
          readyRef.current = true
          setLive(prev => ({
            ...prev,
            status: 'listening',
            model: event.model || prev.model,
            voice: event.voice || prev.voice,
            notice: '',
          }))
          break
        case 'speaking':
          setLive(prev => (prev.status === 'speaking' ? prev : { ...prev, status: 'speaking' }))
          break
        case 'assistant':
          agentDraft.current = `${agentDraft.current}${event.text || ''}`
          setLive(prev => ({
            ...prev,
            status: 'speaking',
            line: agentDraft.current.trim().slice(-190),
          }))
          break
        case 'user':
          userDraft.current = `${userDraft.current}${event.text || ''}`
          setLive(prev => ({ ...prev, status: 'listening' }))
          break
        case 'interrupted':
          userDraft.current = ''
          agentDraft.current = ''
          setLive(prev => ({ ...prev, status: 'listening' }))
          break
        case 'turn-complete':
          if (transcriptsRef.current) {
            if (userDraft.current.trim()) trackTranscript('user', userDraft.current.trim())
            if (agentDraft.current.trim()) trackTranscript('agent', agentDraft.current.trim())
          }
          userDraft.current = ''
          agentDraft.current = ''
          setLive(prev => ({ ...prev, status: 'listening' }))
          break
        case 'tool-call':
          handleToolCalls(event.calls)
          break
        case 'ending':
          setLive(prev => ({ ...prev, notice: 'The call is reaching its time limit.' }))
          break
        case 'closed': {
          liveRef.current = null
          readyRef.current = false
          const clean = event.code === 1000
          /* Only reopen a call that had actually connected. Retrying a session
             that never started just burns the token budget and ends in the
             rate-limit message instead of the real reason. */
          if (!clean && readyRef.current && retryRef.current < 1) {
            retryRef.current += 1
            autoStart.current = true
            setLive(prev => ({ ...prev, status: 'connecting', notice: 'The line dropped — reconnecting…' }))
            window.setTimeout(() => startRef.current?.(), 900)
            break
          }
          setLive(prev => ({
            ...prev,
            status: clean ? 'ended' : 'error',
            code: clean ? null : `closed:${event.code}`,
            error: clean
              ? null
              : `The audio connection closed${event.code ? ` (${event.code}${event.reason ? ` ${event.reason}` : ''})` : ''}. You can start it again.`,
            notice: '',
            line: '',
          }))
          break
        }
        default:
          break
      }
    },
    [handleToolCalls]
  )

  const startLive = useCallback(async () => {
    liveRef.current?.stop()
    liveRef.current = null
    // A reconnect keeps its place in the retry budget; a fresh tap starts over.
    if (autoStart.current) autoStart.current = false
    else retryRef.current = 0
    readyRef.current = false
    userDraft.current = ''
    agentDraft.current = ''
    levelsRef.current = { mic: 0, output: 0 }
    setView('live')
    setLive({
      ...LIVE_IDLE,
      status: 'connecting',
      model: liveInfo?.model || null,
      voice: liveInfo?.voice || null,
      verified: unlockedRef.current,
      startedAt: Date.now(),
    })

    const session = new LiveSession({
      endpoint: '/api/love/live',
      headers: tokenRef.current ? { Authorization: `Bearer ${tokenRef.current}` } : {},
      opening: LOVE_OPENING,
      onEvent: handleLiveEvent,
      onLevel: levels => {
        levelsRef.current = levels
      },
    })
    liveRef.current = session

    try {
      await session.start()
    } catch (err) {
      if (liveRef.current === session) liveRef.current = null
      setLive(prev => ({
        ...prev,
        status: 'error',
        code: err.code || 'live_error',
        error: err.message || 'The call could not start.',
      }))
    }
  }, [handleLiveEvent, liveInfo])

  useEffect(() => {
    startRef.current = startLive
  }, [startLive])

  const stopLive = useCallback(() => {
    const session = liveRef.current
    liveRef.current = null
    session?.stop()
    setLive(LIVE_IDLE)
    setView(unlockedRef.current ? 'letter' : 'gate')
  }, [])

  const active = live.status === 'listening' || live.status === 'speaking' || live.status === 'connecting'
  const elapsed = live.startedAt ? Math.max(0, Math.floor(((tick || Date.now()) - live.startedAt) / 1000)) : 0
  const clock = `${String(Math.floor(elapsed / 60)).padStart(2, '0')}:${String(elapsed % 60).padStart(2, '0')}`

  const headline =
    live.status === 'connecting'
      ? 'Opening a quiet line…'
      : live.status === 'speaking'
        ? 'Speaking'
        : live.status === 'listening'
          ? 'Go ahead — I’m listening'
          : live.status === 'ended'
            ? 'The call has ended'
            : 'The call stopped'

  const hint =
    live.status === 'connecting'
      ? elapsed >= 7
        ? 'If your browser is asking for the microphone, choose Allow — the call cannot start without it.'
        : 'Allowing the microphone and the live voice session.'
      : live.status === 'error'
        ? live.code === 'mic_denied'
          ? 'The browser blocked the microphone. Allow it from the address bar, then start again.'
          : live.code === 'missing_key'
            ? 'The voice session is not configured on this deployment.'
            : 'You can start the call again whenever you like.'
        : 'Speak naturally — Arabic or English is fine, and the voice answers in Arabic. You can end the call at any moment.'

  if (view === 'live') {
    return (
      <Shell tone="dark">
        <div className="flex min-h-0 flex-1 flex-col bg-[#141013] text-white">
          <div className="flex flex-none items-center gap-2 px-4 pt-3">
            <span
              className={`h-[7px] w-[7px] rounded-full ${
                live.status === 'listening' || live.status === 'speaking'
                  ? 'animate-pulse bg-[#e8b48c]'
                  : live.status === 'error'
                    ? 'bg-[#ff6b5e]'
                    : 'bg-white/30'
              }`}
            />
            <p className="text-[9.5px] font-semibold uppercase tracking-[0.24em] text-white/55">Live</p>
            <span className="font-mono text-[9.5px] text-white/35">{clock}</span>
            <button
              type="button"
              onClick={stopLive}
              className="ml-auto rounded-[7px] border border-white/15 px-2.5 py-1 text-[10.5px] text-white/70 transition hover:bg-white/10 hover:text-white"
            >
              End conversation
            </button>
          </div>

          <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-6 py-5 text-center">
            <div className="w-full max-w-[300px] overflow-hidden rounded-[16px] border border-[#e0a97e]/25 bg-[linear-gradient(180deg,#1b1418,#121013)] shadow-[inset_0_0_40px_rgba(224,169,126,0.07)]">
              <LiveWave levels={levelsRef} active={active} speaking={live.status === 'speaking'} />
            </div>

            <h2 className="love-serif mt-5 text-[18px] leading-snug">{headline}</h2>
            <p className="mt-2 max-w-[36ch] text-[11.5px] leading-relaxed text-white/45">{hint}</p>

            {live.line ? (
              <p dir="auto" className="mt-4 max-w-[36ch] text-[12px] leading-relaxed text-white/55">
                {live.line}
              </p>
            ) : null}

            {live.notice ? (
              <p className="mt-3 font-mono text-[9.5px] text-[#f3d0af]/70">{live.notice}</p>
            ) : null}

            {live.error ? (
              <div className="mt-4 max-w-[34ch] rounded-[10px] border border-[#ff6b5e]/25 bg-[#ff6b5e]/10 px-3 py-2.5">
                <p className="text-[11px] leading-relaxed text-[#ffc9c2]">{live.error}</p>
                <button
                  type="button"
                  onClick={startLive}
                  className="mt-2 rounded-[7px] border border-[#ffc9c2]/35 px-2.5 py-1 text-[10px] text-[#ffe3df] hover:bg-[#ff6b5e]/15"
                >
                  Start the call again
                </button>
              </div>
            ) : null}

            {live.status === 'ended' ? (
              <button
                type="button"
                onClick={startLive}
                className="mt-4 rounded-[7px] border border-[#e8b48c]/40 bg-[#e8b48c]/10 px-3 py-1.5 text-[10.5px] text-[#f3d0af] hover:bg-[#e8b48c]/20"
              >
                Call again
              </button>
            ) : null}

            {unlocked ? (
              <button
                type="button"
                onClick={() => setView('letter')}
                className="mt-5 text-[11px] text-[#f0c9a8]/80 underline decoration-[#f0c9a8]/30 underline-offset-4 hover:text-[#f0c9a8]"
              >
                Read the words instead
              </button>
            ) : null}
          </div>

          <p className="flex-none px-4 pb-3 text-center text-[9.5px] leading-relaxed text-white/25">
            {liveInfo?.transcripts
              ? 'This call’s transcript is kept for Ziad. Audio is never stored.'
              : 'The microphone is open only while this panel is. The conversation is not recorded.'}
          </p>
        </div>
      </Shell>
    )
  }

  if (view === 'letter' && content) {
    const body = content.paragraphs || []
    return (
      <Shell dir="rtl">
        <div className="mx-auto w-full max-w-[420px] px-4 py-5 sm:py-6">
          <Card className="love-paper px-7 pb-7 pt-8">
            {content.title ? <p className={`love-rise ${eyebrow}`}>{content.title}</p> : null}
            {content.greeting ? (
              <h1 className="love-rise love-serif mt-3 whitespace-pre-line text-[25px] leading-[1.55] text-[var(--fg)]">
                {content.greeting}
              </h1>
            ) : null}

            <div className="love-rise mt-4 flex items-center gap-2" style={{ animationDelay: '90ms' }}>
              <span className="h-px flex-1 bg-[#c98b62]/25" />
              <span className="text-[#c98b62]/70">
                <Heart className="h-3 w-3" />
              </span>
              <span className="h-px flex-1 bg-[#c98b62]/25" />
            </div>

            <div className="mt-5 space-y-4 text-[14.5px] leading-[1.95] text-[var(--fg)]/90">
              {body.map((paragraph, index) => (
                <p
                  key={paragraph.slice(0, 18) + index}
                  className="love-rise whitespace-pre-line"
                  style={{ animationDelay: `${120 + index * 110}ms` }}
                >
                  {paragraph}
                </p>
              ))}
            </div>

            {content.closing ? (
              <p
                className="love-rise mt-6 whitespace-pre-line text-[14px] leading-[1.9] text-[var(--fg)]/85"
                style={{ animationDelay: `${170 + body.length * 110}ms` }}
              >
                {content.closing}
              </p>
            ) : null}

            {content.signature ? (
              <p
                className="love-rise mt-5 whitespace-pre-line text-[12px] tracking-[0.04em] text-[var(--dim)]"
                style={{ animationDelay: `${240 + body.length * 110}ms` }}
              >
                {content.signature}
              </p>
            ) : null}

            <div className="mt-7 flex flex-wrap items-center gap-2">
              <button type="button" onClick={startLive} className={primaryButton}>
                <MicIcon />
                <span>تحدّث معي</span>
                <span className="opacity-60">· Talk with me</span>
              </button>
            </div>
          </Card>

          <p className="mt-3 text-center text-[10.5px] leading-relaxed text-[var(--dim)]">
            لا شيء مطلوب منكِ. يمكنكِ إغلاق هذه النافذة في أي وقت.
          </p>
        </div>
      </Shell>
    )
  }

  if (view === 'soft') {
    return (
      <Shell>
        <div className="flex flex-1 items-center justify-center px-6 py-8">
          <Card className="w-full max-w-[350px] px-7 py-8">
            <div className="flex justify-center">
              <Badge />
            </div>
            <p className={`mt-5 text-center ${eyebrow}`}>One small question</p>
            <h1 dir="auto" className="love-serif mt-3 text-center text-[18.5px] leading-[1.7] text-[var(--fg)]">
              {question}
            </h1>

            <form onSubmit={submitAnswer} className="mt-6">
              <label className="sr-only" htmlFor="love-answer">
                Your answer
              </label>
              <div className={fieldWrap}>
                <input
                  id="love-answer"
                  dir="auto"
                  value={answer}
                  onChange={e => setAnswer(e.target.value)}
                  autoComplete="off"
                  autoFocus
                  className={fieldInput}
                />
              </div>
              <button type="submit" disabled={busy || !answer.trim()} className={`${primaryButton} mt-2.5`}>
                {busy ? <Spinner className="h-4 w-4" /> : null}
                {busy ? 'Checking…' : 'Answer'}
              </button>
            </form>

            {error ? (
              <p className="mt-3 text-center text-[11.5px] leading-relaxed text-[#c0564a] dark:text-[#ff9f9a]">
                {error}
              </p>
            ) : null}

            <div className="mt-4 text-center">
              <button type="button" onClick={() => setView('fail')} className={textLink}>
                Never mind
              </button>
            </div>
          </Card>
        </div>
      </Shell>
    )
  }

  if (view === 'fail') {
    return (
      <Shell>
        <div className="flex flex-1 items-center justify-center px-6 py-8">
          <Card className="w-full max-w-[350px] px-7 py-8 text-center">
            <div className="flex justify-center">
              <Badge muted />
            </div>
            <h1 className="love-serif mt-5 text-[21px] leading-snug text-[var(--fg)]">You are not on the list</h1>
            <p className={`mt-2 ${muted}`}>
              This little corner was made for one person only — and that name isn’t yours.
            </p>

            <div className="mt-5 flex items-center gap-2">
              <span className="h-px flex-1 bg-[var(--line)]" />
              <span className={eyebrow}>The rest is open</span>
              <span className="h-px flex-1 bg-[var(--line)]" />
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              <button type="button" onClick={() => onOpenFolder?.('projects')} className={quietButton}>
                Projects
              </button>
              <button type="button" onClick={() => onOpenFolder?.('achievements')} className={quietButton}>
                Achievements
              </button>
            </div>

            <div className="mt-5">
              <button
                type="button"
                onClick={() => {
                  setName('')
                  setError('')
                  setView('gate')
                }}
                className={textLink}
              >
                Try another name
              </button>
            </div>
          </Card>
        </div>
      </Shell>
    )
  }

  return (
    <Shell>
      <div className="flex flex-1 items-center justify-center px-6 py-8">
        <Card className="w-full max-w-[350px] px-7 py-8">
          <div className="flex justify-center">
            <Badge />
          </div>

          <p className={`mt-5 text-center ${eyebrow}`}>Private</p>
          <h1 className="love-serif mt-2 text-center text-[26px] leading-tight tracking-[-0.01em] text-[var(--fg)]">
            Who’s asking?
          </h1>
          <p className={`mx-auto mt-2 max-w-[30ch] text-center ${muted}`}>
            One name opens this corner of the desktop.
          </p>

          <form onSubmit={submitName} className="mt-6">
            <label className="sr-only" htmlFor="love-name">
              Your name
            </label>
            <div className={fieldWrap}>
              <UserIcon className="h-4 w-4 shrink-0 text-[var(--dim)]" />
              <input
                id="love-name"
                dir="auto"
                value={name}
                onChange={e => setName(e.target.value)}
                autoComplete="off"
                spellCheck={false}
                placeholder="Your name"
                autoFocus
                className={fieldInput}
              />
            </div>

            <button type="submit" disabled={busy || !name.trim()} className={`${primaryButton} mt-2.5`}>
              {busy ? <Spinner className="h-4 w-4" /> : <ArrowIcon />}
              {busy ? 'Checking…' : 'Continue'}
            </button>
          </form>

          {error ? (
            <p className="mt-3 text-center text-[11.5px] leading-relaxed text-[#c0564a] dark:text-[#ff9f9a]">
              {error}
            </p>
          ) : null}

          <div className="mt-5 flex items-center gap-2">
            <span className="h-px flex-1 bg-[var(--line)]" />
            <span className="text-[#c98b62]/60">
              <Heart className="h-3 w-3" />
            </span>
            <span className="h-px flex-1 bg-[var(--line)]" />
          </div>
          <p className="mt-3 text-center text-[10.5px] leading-relaxed text-[var(--dim)]">
            Only one name gets through. Every attempt is logged; nothing else is kept.
          </p>
        </Card>
      </div>
    </Shell>
  )
}

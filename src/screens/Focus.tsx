import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { Button, IconChip } from '../components/ui'
import { logId } from '../db/schema'
import {
  beatFocusSession,
  finishFocusSession,
  startFocusSession,
  type FocusSession,
} from '../lib/actions'
import { focusMinutes } from '../lib/proof'
import type { ArcData } from '../state/useArc'

const BEAT_MS = 10_000
const RING = 260
const STROKE = 10

const pad = (n: number) => String(n).padStart(2, '0')
const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000))
  return `${pad(Math.floor(s / 60))}:${pad(s % 60)}`
}

type Ending = { minutes: number; left: boolean }

/**
 * Study and revision only count through here. The screen stays on, the phone goes face
 * down, and the session ends the moment you leave the app: only time spent here counts.
 */
export default function Focus({ data }: { data: ArcData }) {
  const { id } = useParams()
  const nav = useNavigate()
  const { arc, commitments, today, entries } = data
  const c = commitments.find((x) => x.id === id && !x.archivedAt)

  const [session, setSession] = useState<FocusSession | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [ending, setEnding] = useState<Ending | null>(null)
  const sessionRef = useRef<FocusSession | null>(null)
  const wakeRef = useRef<WakeLockSentinel | null>(null)

  const finish = async (left: boolean) => {
    const s = sessionRef.current
    if (!s) return
    sessionRef.current = null
    setSession(null)
    void wakeRef.current?.release().catch(() => {})
    wakeRef.current = null
    const minutes = await finishFocusSession(s, Date.now())
    setEnding({ minutes, left })
  }

  // Leaving the app ends the session; so does leaving this screen.
  useEffect(() => {
    const onHidden = () => {
      if (document.visibilityState === 'hidden') void finish(true)
    }
    document.addEventListener('visibilitychange', onHidden)
    return () => {
      document.removeEventListener('visibilitychange', onHidden)
      void finish(false)
    }
    // finish only reads refs, so it does not need to be a dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (!session) return
    const tick = window.setInterval(() => setNow(Date.now()), 1000)
    const beat = window.setInterval(() => void beatFocusSession(session), BEAT_MS)
    return () => {
      window.clearInterval(tick)
      window.clearInterval(beat)
    }
  }, [session])

  if (!arc || !c) {
    return (
      <div className="grid min-h-dvh place-items-center px-6 text-center">
        <div>
          <p className="text-muted text-[15px]">That task isn't in your contract.</p>
          <Button className="mt-5" variant="secondary" onClick={() => nav('/', { replace: true })}>
            Back to today
          </Button>
        </div>
      </div>
    )
  }

  const banked = entries.get(logId(c.id, today))?.value ?? 0
  const running = session ? focusMinutes(session.startedAt, now) : 0
  const total = banked + running
  const goal = Math.max(1, c.target)
  const pct = Math.min(1, total / goal)
  const r = (RING - STROKE) / 2
  const circumference = 2 * Math.PI * r

  const start = async () => {
    setEnding(null)
    const s = await startFocusSession(arc.id, c.id, today)
    sessionRef.current = s
    setNow(Date.now())
    setSession(s)
    try {
      wakeRef.current = (await navigator.wakeLock?.request('screen')) ?? null
    } catch {
      wakeRef.current = null
    }
  }

  return (
    <div className="mx-auto flex min-h-dvh max-w-lg flex-col px-6 pt-[max(1.75rem,calc(env(safe-area-inset-top)+0.75rem))] pb-[max(2rem,env(safe-area-inset-bottom))]">
      <div className="flex items-center justify-between">
        <button
          onClick={() => (session ? void finish(false).then(() => nav('/')) : nav('/'))}
          className="press text-muted -ml-1 flex items-center gap-1 text-[14px]"
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="m15 18-6-6 6-6" />
          </svg>
          {session ? 'End and leave' : 'Today'}
        </button>
        <span className="text-faint tnum text-[13px]">
          {total} of {goal} min today
        </span>
      </div>

      <div className="mt-8 flex items-center gap-3">
        <IconChip icon={c.icon} />
        <h1 className="display text-[26px]">{c.label}</h1>
      </div>

      <div className="relative mx-auto mt-10 grid place-items-center" style={{ width: RING, height: RING }}>
        <svg width={RING} height={RING} className="-rotate-90" aria-hidden>
          <circle cx={RING / 2} cy={RING / 2} r={r} fill="none" stroke="rgb(255 255 255 / 0.07)" strokeWidth={STROKE} />
          <circle
            cx={RING / 2}
            cy={RING / 2}
            r={r}
            fill="none"
            stroke="var(--color-ice-300)"
            strokeWidth={STROKE}
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={circumference * (1 - pct)}
            style={{ transition: 'stroke-dashoffset 900ms var(--ease-out-quint)', filter: 'drop-shadow(0 0 10px rgb(163 224 255 / 0.5))' }}
          />
        </svg>
        <div className="absolute text-center">
          <div className="display tnum text-[56px]">{session ? clock(now - session.startedAt) : '00:00'}</div>
          <div className="text-muted mt-1 text-[13px]">{session ? 'this session' : pct >= 1 ? 'goal reached' : 'ready'}</div>
        </div>
      </div>

      <div className="mt-auto pt-10">
        {ending && (
          <p className={`mb-5 text-center text-[14.5px] leading-relaxed ${ending.left ? 'text-ember' : 'text-ice-200'}`}>
            {ending.left
              ? `Session ended when you left the app: ${ending.minutes} min counted.`
              : ending.minutes > 0
                ? `${ending.minutes} min banked.`
                : 'Under a minute, so nothing was counted.'}
          </p>
        )}

        {session ? (
          <>
            <p className="text-muted mb-5 text-center text-[13.5px] leading-relaxed">
              Phone face down. Leaving the app ends the session.
            </p>
            <Button variant="secondary" onClick={() => void finish(false)}>
              End session
            </Button>
          </>
        ) : today < arc.startDate ? (
          <p className="text-muted text-center text-[14px]">Your arc hasn't started yet.</p>
        ) : (
          <>
            {!ending && (
              <p className="text-muted mb-5 text-center text-[13.5px] leading-relaxed">
                Only time spent on this screen counts. Put the phone face down; opening anything else ends the session.
              </p>
            )}
            <Button onClick={() => void start()}>{ending ? 'Start another session' : 'Start focus'}</Button>
          </>
        )}
      </div>
    </div>
  )
}

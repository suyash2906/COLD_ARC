import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { Link } from 'react-router-dom'
import { checkIn, setLogValue } from '../lib/actions'
import type { ISODate } from '../lib/dates'
import { clockToMinutes, formatQuantity, minutesToClock } from '../lib/presets'
import { clock12, lockedReason, proofOf } from '../lib/proof'
import type { CommitmentResult } from '../lib/scoring'
import type { Arc, Commitment } from '../lib/types'
import { ProofCamera, ProofThumb } from './ProofCamera'
import { IconChip } from './ui'

const trim = (n: number) => Number(n.toFixed(2)).toString()

/** Slider range and step: fine enough for 250 ml of water, coarse enough for 8,000 steps. */
function sliderSpec(c: Commitment): { step: number; max: number } {
  const step = c.unit === 'L' || c.target <= 5 ? 0.25 : c.target <= 100 ? 5 : c.target <= 1000 ? 25 : 100
  const room = c.direction === 'at_most' ? c.target * 2 : c.target * 1.5
  return { step, max: Math.ceil(room / step) * step }
}

// Grow for 1s, hold for 0.5s, settle over 0.75s: "this one is still waiting on you".
const NUDGE_MS = 2250
const NUDGE_EASE = 'cubic-bezier(0.45, 0, 0.25, 1)'
const NUDGE_FRAMES: Keyframe[] = [
  { transform: 'scale(1)', backgroundColor: 'rgb(255 154 82 / 0)', easing: NUDGE_EASE },
  { transform: 'scale(1.045)', backgroundColor: 'rgb(255 154 82 / 0.07)', offset: 1000 / NUDGE_MS },
  { transform: 'scale(1.045)', backgroundColor: 'rgb(255 154 82 / 0.07)', offset: 1500 / NUDGE_MS, easing: NUDGE_EASE },
  { transform: 'scale(1)', backgroundColor: 'rgb(255 154 82 / 0)' },
]

const PILL = 'press shrink-0 rounded-full px-3.5 py-1.5 text-[13.5px] font-medium disabled:opacity-35'

function Check({ on, dim }: { on: boolean; dim?: boolean }) {
  return (
    <div
      className={`grid h-7 w-7 shrink-0 place-items-center rounded-full transition-all duration-300 ${
        on
          ? 'bg-fg shadow-[0_0_18px_rgb(163_224_255/0.45)]'
          : dim
            ? 'border border-white/10'
            : 'border-[1.5px] border-white/25'
      }`}
    >
      {on && (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--color-ink)" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M20 6 9 17l-5-5" />
        </svg>
      )}
    </div>
  )
}

/** "miss = 10 push-ups", shown on musts so the cost is in view while you still can avoid it. */
function Cost({ penalty }: { penalty?: string }) {
  if (!penalty) return null
  return <span className="text-ember/85"> · miss = {penalty}</span>
}

/** Why a control is off right now: "Opens at 9:00 pm", "Only today can be logged". */
function Lock({ reason }: { reason: string | null }) {
  if (!reason) return null
  return <span className="text-faint"> · {reason}</span>
}

/** The shared row layout: icon, label, a line of detail, and whatever control sits on the right. */
function Body({
  c,
  dim,
  detail,
  children,
}: {
  c: Commitment
  dim?: boolean
  detail: ReactNode
  children?: ReactNode
}) {
  return (
    <div className="flex items-center gap-3.5">
      <IconChip icon={c.icon} dim={dim} />
      <div className="min-w-0 flex-1">
        <div className={`truncate text-[15.5px] font-medium ${dim ? 'text-muted' : ''}`}>{c.label}</div>
        <div className="text-faint text-[12.5px]">{detail}</div>
      </div>
      {children}
    </div>
  )
}

/**
 * One commitment as a row inside the day's list. What the row offers depends on how the
 * task is proven: a focus timer, a check-in button, the camera, an evening answer, or (for
 * the few honour tasks) a plain tick. Past days and closed windows are read-only.
 */
export function CommitmentRow({
  arc,
  result,
  date,
  today,
  now,
  frozen = false,
  penalty,
  nudge = 0,
  nudgeDelay = 0,
}: {
  arc: Arc
  result: CommitmentResult
  date: ISODate
  today: ISODate
  /** Minutes past midnight, for task windows. */
  now: number
  /** Owed reps lock every task until they are paid. */
  frozen?: boolean
  /** What missing this costs, for musts that are due. */
  penalty?: string
  /** Bump this to play the "still to do" zoom once. Zero means leave it alone. */
  nudge?: number
  nudgeDelay?: number
}) {
  const { commitment: c, satisfied, value, scheduled } = result
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = rootRef.current
    if (!nudge || !el || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const animation = el.animate(NUDGE_FRAMES, { duration: NUDGE_MS, delay: nudgeDelay })
    return () => animation.cancel()
  }, [nudge, nudgeDelay])

  const proof = proofOf(c)
  const lock = date !== today ? 'Only today can be logged' : frozen ? 'Do your reps first' : lockedReason(c, date, today, now)
  const open = lock === null
  // Un-doing is always allowed today: it can only make the day look worse.
  const canUndo = date === today && !frozen
  const commit = (v: number | null) => void setLogValue(arc, c, date, v)

  // An n_per_week commitment that isn't required today is shown, but muted.
  const optional = !scheduled
  const cost = satisfied || optional ? undefined : penalty
  const weekly = c.cadence === 'n_per_week' ? `${c.timesPerWeek}× a week` : ''

  // Focus timer: minutes only come from sessions on the focus screen.
  if (proof === 'timer') {
    const pct = Math.min(100, ((value ?? 0) / Math.max(1, c.target)) * 100)
    return (
      <div ref={rootRef} className="relative px-4 py-3.5">
        <Body
          c={c}
          detail={
            <>
              ⏱ {value ?? 0} of {c.target} min
              <Cost penalty={cost} />
              <Lock reason={satisfied ? null : lock} />
            </>
          }
        >
          {satisfied ? (
            <Check on />
          ) : open ? (
            <Link to={`/focus/${c.id}`} className={`${PILL} bg-fg text-ink`}>
              Focus
            </Link>
          ) : null}
        </Body>
        <div className="absolute inset-x-4 bottom-0 h-px overflow-hidden" aria-hidden>
          <div className="bg-ice-300 h-full shadow-[0_0_8px_rgb(163_224_255/0.8)]" style={{ width: `${pct}%` }} />
        </div>
      </div>
    )
  }

  // Apple Health: the number comes from Sync and nowhere else.
  if (proof === 'health') {
    return (
      <div ref={rootRef} className="px-4 py-3.5">
        <Body
          c={c}
          detail={
            <>
              ❤️ goal {formatQuantity(c.target, c.unit)}
              {value === null ? ' · tap Sync above to fill' : ' from Health'}
              <Cost penalty={cost} />
            </>
          }
        >
          <span className={`tnum shrink-0 text-[15px] font-medium ${satisfied ? 'text-ice-300' : value ? 'text-fg' : 'text-faint'}`}>
            {value ? formatQuantity(value, c.unit) : '—'}
          </span>
        </Body>
      </div>
    )
  }

  // Live check-in: the time is whenever the button was pressed.
  if (proof === 'checkin') {
    const late = value !== null && !satisfied
    return (
      <div ref={rootRef} className="px-4 py-3.5">
        <Body
          c={c}
          detail={
            <>
              by {clock12(c.target)}
              <Cost penalty={cost} />
              <Lock reason={value === null ? lock : null} />
            </>
          }
        >
          {value !== null ? (
            <button
              onClick={() => canUndo && confirm('Clear this check-in?') && commit(null)}
              className={`tnum ${PILL} ${late ? 'bg-fail/15 text-fail' : 'bg-fg text-ink'}`}
              aria-label={`Checked in at ${clock12(value)}`}
            >
              {clock12(value)}
            </button>
          ) : open ? (
            <button onClick={() => void checkIn(arc, c, date)} className={`${PILL} bg-fg text-ink`}>
              {c.target < 720 ? "I'm up" : 'Going to bed'}
            </button>
          ) : null}
        </Body>
      </div>
    )
  }

  // Camera (or a Hevy session through Health): no plain tick.
  if (proof === 'photo' || proof === 'health-or-photo') {
    const how = proof === 'photo' ? '📷 live photo' : '❤️ Hevy or 📷 photo'
    return (
      <div ref={rootRef} className="px-4 py-3.5">
        <Body
          c={c}
          dim={optional && !satisfied}
          detail={
            <>
              {optional && !satisfied ? 'Optional today' : weekly ? `${weekly} · ${how}` : how}
              <Cost penalty={cost} />
              <Lock reason={satisfied ? null : lock} />
            </>
          }
        >
          {satisfied ? (
            <>
              <ProofThumb commitmentId={c.id} date={date} />
              <button onClick={() => canUndo && confirm('Un-mark this?') && commit(null)} aria-label="Done">
                <Check on />
              </button>
            </>
          ) : open ? (
            <ProofCamera arc={arc} commitment={c} date={date} />
          ) : null}
        </Body>
      </div>
    )
  }

  // Evening honour answer for a yes/no rule: kept it or broke it, once, tonight.
  if (proof === 'evening' && c.kind === 'bool') {
    const answer = value === null ? null : value >= 1
    return (
      <div ref={rootRef} className="px-4 py-3.5">
        <Body
          c={c}
          detail={
            <>
              🌙 answer tonight
              <Cost penalty={cost} />
              <Lock reason={answer === null ? lock : null} />
            </>
          }
        >
          {open ? (
            <div className="flex shrink-0 gap-1.5">
              <button onClick={() => commit(1)} className={`${PILL} ${answer === true ? 'bg-fg text-ink' : 'text-fg bg-white/[0.08]'}`}>
                Kept
              </button>
              <button onClick={() => commit(0)} className={`${PILL} ${answer === false ? 'bg-fail/20 text-fail' : 'text-fg bg-white/[0.08]'}`}>
                Broke
              </button>
            </div>
          ) : answer !== null ? (
            <span className={`shrink-0 text-[13.5px] font-medium ${answer ? 'text-ice-300' : 'text-fail'}`}>
              {answer ? 'Kept' : 'Broke'}
            </span>
          ) : null}
        </Body>
      </div>
    )
  }

  // What is left is logged by hand (today only, inside the window): ticks, times, amounts.
  if (c.kind === 'bool') {
    return (
      <div ref={rootRef}>
        <button
          onClick={() => (satisfied ? canUndo && commit(null) : open && commit(1))}
          disabled={!open && !(satisfied && canUndo)}
          className="press-row flex w-full items-center gap-3.5 px-4 py-3.5 text-left disabled:cursor-default"
        >
          <IconChip icon={c.icon} dim={optional && !satisfied} />
          <div className="min-w-0 flex-1">
            <div className={`truncate text-[15.5px] font-medium ${optional && !satisfied ? 'text-muted' : ''}`}>{c.label}</div>
            <div className="text-faint text-[12.5px]">
              {optional && !satisfied ? 'Optional today' : weekly || '✋ by hand'}
              <Cost penalty={cost} />
              <Lock reason={satisfied ? null : lock} />
            </div>
          </div>
          <Check on={satisfied} dim={optional || !open} />
        </button>
      </div>
    )
  }

  if (c.kind === 'time') {
    return (
      <div ref={rootRef} className="px-4 py-3.5">
        <Body
          c={c}
          detail={
            <>
              {c.direction === 'at_most' ? 'by' : 'after'} {clock12(c.target)}
              <Cost penalty={cost} />
              <Lock reason={lock} />
            </>
          }
        >
          <input
            type="time"
            value={value === null ? '' : minutesToClock(value)}
            disabled={!open}
            onChange={(e) => commit(e.target.value ? clockToMinutes(e.target.value) : null)}
            aria-label={`${c.label} time`}
            className={`tnum rounded-full px-3.5 py-1.5 text-[15px] outline-none disabled:opacity-50 ${
              satisfied ? 'bg-fg text-ink' : 'text-fg bg-white/[0.07]'
            }`}
          />
        </Body>
      </div>
    )
  }

  return <AmountRow rootRef={rootRef} commit={commit} result={result} cost={cost} lock={lock} evening={proof === 'evening'} />
}

/** count | duration: drag a slider to the amount, or tap the number to type it. */
function AmountRow({
  rootRef,
  commit,
  result,
  cost,
  lock,
  evening,
}: {
  rootRef: RefObject<HTMLDivElement | null>
  commit: (v: number | null) => void
  result: CommitmentResult
  cost?: string
  lock: string | null
  evening: boolean
}) {
  const { commitment: c, satisfied, value } = result
  const { step, max } = sliderSpec(c)
  const [slide, setSlide] = useState<number | null>(null)
  const [typing, setTyping] = useState<string | null>(null)
  const timer = useRef<number | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const open = lock === null

  // A saved value (or a Health sync) replaces whatever the slider was showing.
  const [seen, setSeen] = useState(value)
  if (seen !== value) {
    setSeen(value)
    setSlide(null)
  }

  useEffect(() => {
    if (typing !== null) inputRef.current?.focus()
  }, [typing])

  useEffect(
    () => () => {
      if (timer.current) window.clearTimeout(timer.current)
    },
    [],
  )

  const shown = slide ?? value ?? 0
  const save = (v: number) => {
    if (timer.current) window.clearTimeout(timer.current)
    timer.current = null
    commit(v > 0 || evening ? v : null)
  }
  // Save shortly after the finger stops, so dragging doesn't write on every pixel.
  const move = (v: number) => {
    setSlide(v)
    if (timer.current) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => save(v), 350)
  }

  const over = c.direction === 'at_most' && shown > c.target
  const fill = satisfied && !over ? 'var(--color-ice-300)' : over ? 'var(--color-fail)' : 'rgb(255 255 255 / 0.7)'
  const pct = Math.min(100, (shown / max) * 100)
  const goal = Math.min(1, c.target / max)

  return (
    <div ref={rootRef} className="px-4 pt-3.5 pb-2.5">
      <Body
        c={c}
        detail={
          <>
            {evening ? '🌙 ' : ''}
            {c.direction === 'at_most' ? 'under' : 'goal'} {formatQuantity(c.target, c.unit)}
            <Cost penalty={cost} />
            <Lock reason={lock} />
          </>
        }
      >
        {typing !== null ? (
          <input
            ref={inputRef}
            type="number"
            inputMode="decimal"
            value={typing}
            onChange={(e) => setTyping(e.target.value)}
            onBlur={() => {
              const n = parseFloat(typing)
              setTyping(null)
              save(Number.isFinite(n) && n >= 0 ? n : 0)
            }}
            onKeyDown={(e) => e.key === 'Enter' && inputRef.current?.blur()}
            className="tnum w-20 shrink-0 rounded-full bg-white/[0.07] px-3 py-1 text-right text-[15px] outline-none"
          />
        ) : (
          <button
            onClick={() => open && setTyping(value === null ? '' : trim(value))}
            disabled={!open}
            className={`tnum shrink-0 text-[15px] font-medium ${over ? 'text-fail' : satisfied ? 'text-ice-300' : shown ? 'text-fg' : 'text-faint'}`}
            aria-label={`Type an amount for ${c.label}`}
          >
            {value !== null || shown ? formatQuantity(shown, c.unit) : '—'}
          </button>
        )}
      </Body>

      {open && (
        <div className="relative mt-1 ml-[50px]">
          {/* Where the goal sits on the track. */}
          <span
            className="pointer-events-none absolute top-1/2 h-3 w-0.5 -translate-y-1/2 rounded-full bg-white/35"
            style={{ left: `calc(12px + (100% - 24px) * ${goal})` }}
            aria-hidden
          />
          <input
            type="range"
            min={0}
            max={max}
            step={step}
            value={shown}
            onChange={(e) => move(Number(e.target.value))}
            onPointerUp={() => slide !== null && save(slide)}
            onTouchEnd={() => slide !== null && save(slide)}
            aria-label={c.label}
            className="range"
            style={{ ['--pct' as string]: `${pct}%`, ['--fill' as string]: fill }}
          />
        </div>
      )}
    </div>
  )
}

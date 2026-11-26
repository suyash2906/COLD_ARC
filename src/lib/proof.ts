import type { ISODate } from './dates'
import { minutesToClock } from './presets'
import type { Commitment, LogEntry, ProofKind } from './types'

/**
 * The rules that make a tick mean something: only today can be logged, each task only
 * inside its window, and most tasks only through something that is hard to fake.
 */

export function proofOf(c: Pick<Commitment, 'proof'>): ProofKind {
  return c.proof ?? 'manual'
}

export type WindowState = { open: true } | { open: false; reason: 'not-yet' | 'closed'; at: number }

export function windowState(c: Pick<Commitment, 'window'>, nowMinutes: number): WindowState {
  if (!c.window) return { open: true }
  const [from, to] = c.window
  if (nowMinutes < from) return { open: false, reason: 'not-yet', at: from }
  if (nowMinutes > to) return { open: false, reason: 'closed', at: to }
  return { open: true }
}

/** Can anything be logged for this task right now? Past days never can. */
export function canLog(c: Pick<Commitment, 'window'>, date: ISODate, today: ISODate, nowMinutes: number): boolean {
  return date === today && windowState(c, nowMinutes).open
}

/** "9:00 pm" */
export function clock12(minutes: number): string {
  const [h, m] = minutesToClock(minutes).split(':').map(Number)
  const suffix = h >= 12 ? 'pm' : 'am'
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${suffix}`
}

/** "Opens at 9:00 pm" / "Closed at 11:59 pm" / "Only today can be logged" */
export function lockedReason(c: Pick<Commitment, 'window'>, date: ISODate, today: ISODate, nowMinutes: number): string | null {
  if (date !== today) return 'Only today can be logged'
  const w = windowState(c, nowMinutes)
  if (w.open) return null
  return w.reason === 'not-yet' ? `Opens at ${clock12(w.at)}` : `Closed at ${clock12(w.at)}`
}

const PROVEN: ReadonlySet<string> = new Set(['checkin', 'timer', 'health', 'photo'])

/** Was this log backed by something other than a tap? */
export function isProven(log: Pick<LogEntry, 'source'> | undefined): boolean {
  return Boolean(log?.source && PROVEN.has(log.source))
}

export const PROOF_LABEL: Record<ProofKind, string> = {
  manual: '✋ Logged by hand',
  checkin: '🕘 Live check-in',
  timer: '⏱ Focus timer',
  health: '❤️ Apple Health',
  'health-or-photo': '❤️ Hevy or 📷 photo',
  photo: '📷 Live photo',
  evening: '🌙 Evening answer',
}

export const SOURCE_ICON: Record<string, string> = {
  checkin: '🕘',
  timer: '⏱',
  health: '❤️',
  photo: '📷',
  manual: '✋',
}

/** Whole minutes actually spent in a focus session; a session never counts more than it ran. */
export function focusMinutes(startedAt: number, endedAt: number): number {
  return Math.max(0, Math.floor((endedAt - startedAt) / 60_000))
}

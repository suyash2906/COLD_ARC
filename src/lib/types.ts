import type { ISODate } from './dates'

/** How a commitment is satisfied. */
export type CommitmentKind =
  | 'bool' // did it or didn't (Gym, No alcohol)
  | 'count' // hit a number (20 pages, 10000 steps, 4L water)
  | 'duration' // minutes, with an optional ceiling instead of a floor (screen time)
  | 'time' // be done by a deadline (wake by 05:30)

export type Cadence = 'daily' | 'n_per_week'

/**
 * `strict` breaks the streak on any imperfect day; `forgiving` keeps it alive at >=80%.
 * The Winter Arc has no official rulebook, so this is the user's call, not ours.
 */
export type Strictness = 'strict' | 'forgiving'

export type ArcStatus = 'active' | 'completed' | 'abandoned'

/**
 * What it takes to count a commitment as done. Anything but `manual` is either proven
 * (a timer, Apple Health, a live photo, a live check-in) or an honour answer that can only
 * be given inside its evening window.
 */
export type ProofKind =
  | 'manual' // logged by hand, today only
  | 'checkin' // a button that records the time it was pressed
  | 'timer' // minutes come only from in-app focus sessions
  | 'health' // value comes only from an Apple Health sync
  | 'health-or-photo' // Health sync, or a photo taken live with the camera
  | 'photo' // a photo taken live with the camera
  | 'evening' // an honest answer, only inside its window

/** Where a logged value came from. Old logs have none and count as plain ticks. */
export type LogSource = 'manual' | 'checkin' | 'timer' | 'health' | 'photo'

export interface Arc {
  id: string
  name: string
  presetId: string
  startDate: ISODate
  /** Canonical length. The end date is always derived, never stored, so the two can't drift. */
  totalDays: number
  strictness: Strictness
  /** Misses that can be absorbed without breaking the streak, across the whole arc. */
  graceTokens: number
  signedAt: number | null
  createdAt: number
  status: ArcStatus
}

export interface Commitment {
  id: string
  arcId: string
  label: string
  icon: string
  kind: CommitmentKind
  /** count/duration: the number to hit. time: minutes past midnight. bool: unused. */
  target: number
  /** For `count`/`duration`, whether the target is a floor to clear or a ceiling to stay under. */
  direction: 'at_least' | 'at_most'
  unit: string
  cadence: Cadence
  timesPerWeek: number
  /** Relative contribution to the day score. Defaults to 1. */
  weight: number
  /** A must: missing it on a day it was due costs push-ups or squats. */
  important?: boolean
  /** Minutes past midnight after which a reminder names it if it is still undone. */
  remindAt?: number | null
  /** How completion has to be shown. Missing means `manual`. */
  proof?: ProofKind
  /** Minutes past midnight [from, to] when it can be logged. Missing means any time today. */
  window?: [number, number] | null
  order: number
  archivedAt: number | null
}

export interface LogEntry {
  /** `${commitmentId}:${date}` — makes logging an idempotent put rather than a query-then-write. */
  id: string
  arcId: string
  commitmentId: string
  date: ISODate
  value: number
  loggedAt: number
  source?: LogSource
}

export interface DayRecord {
  /** `${arcId}:${date}` */
  id: string
  arcId: string
  date: ISODate
  mood: number | null
  winOfTheDay: string | null
  graceUsed: boolean
  /** Commitments whose penalty for this day has been paid off. */
  penaltiesDone?: string[]
}

export interface JournalEntry {
  id: string
  arcId: string
  date: ISODate
  body: string
  updatedAt: number
}

/** Blobs live in IndexedDB alongside everything else. */
export interface Photo {
  id: string
  arcId: string
  date: ISODate
  blob: Blob
  width: number
  height: number
  createdAt: number
}

export interface Settings {
  key: string
  value: unknown
}

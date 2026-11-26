import { dayId, db, getSetting, logId, setSetting } from '../db/schema'
import type { ISODate } from './dates'
import { stepsCommitment, workoutCommitment, type HealthDays } from './health'
import { daysToEnd } from './presets'
import { focusMinutes } from './proof'
import type { CommitmentTemplate } from './presets'
import type { Arc, Commitment, LogEntry, LogSource, Strictness } from './types'

const uid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`)

export interface NewArcSpec {
  name: string
  presetId: string
  startDate: ISODate
  totalDays: number
  strictness: Strictness
  graceTokens: number
  commitments: CommitmentTemplate[]
}

/**
 * Only one arc is active at a time. Starting a new one retires the old rather than
 * deleting it, so history and photos survive.
 */
export async function createArc(spec: NewArcSpec): Promise<Arc> {
  const arc: Arc = {
    id: uid(),
    name: spec.name,
    presetId: spec.presetId,
    startDate: spec.startDate,
    totalDays: spec.totalDays,
    strictness: spec.strictness,
    graceTokens: spec.graceTokens,
    signedAt: Date.now(),
    createdAt: Date.now(),
    status: 'active',
  }

  await db.transaction('rw', db.arcs, db.commitments, async () => {
    await db.arcs.where('status').equals('active').modify({ status: 'abandoned' })
    await db.arcs.add(arc)
    await db.commitments.bulkAdd(
      spec.commitments.map((c, i) => ({ ...c, id: uid(), arcId: arc.id, order: i, archivedAt: null })),
    )
  })
  return arc
}

export async function updateArc(arcId: string, patch: Partial<Arc>): Promise<void> {
  await db.arcs.update(arcId, patch)
}

export async function endArc(arcId: string, status: 'completed' | 'abandoned' = 'completed'): Promise<void> {
  await db.arcs.update(arcId, { status })
  await setSetting(END_REQUEST_KEY, null)
}

/** Quitting on a bad day is the easiest way out, so ending an arc takes a day to go through. */
export const END_WAIT_MS = 24 * 60 * 60 * 1000
export const END_REQUEST_KEY = 'endRequestedAt'

export async function requestEndArc(): Promise<void> {
  await setSetting(END_REQUEST_KEY, Date.now())
}

export async function cancelEndArc(): Promise<void> {
  await setSetting(END_REQUEST_KEY, null)
}

/** Recomputes the derived end date when the user edits either side of the window. */
export function arcEnd(arc: Pick<Arc, 'startDate' | 'totalDays'>): ISODate {
  return daysToEnd(arc.startDate, arc.totalDays)
}

/** The terms can be edited until day one. From then on, the contract is the contract. */
export function contractLocked(arc: Pick<Arc, 'startDate'>, today: ISODate): boolean {
  return today >= arc.startDate
}

export async function addCommitment(arcId: string, tpl: CommitmentTemplate): Promise<void> {
  const count = await db.commitments.where('arcId').equals(arcId).count()
  await db.commitments.add({ ...tpl, id: uid(), arcId, order: count, archivedAt: null })
}

export async function updateCommitment(id: string, patch: Partial<Commitment>): Promise<void> {
  await db.commitments.update(id, patch)
}

/**
 * Archived rather than deleted: removing a commitment outright would silently rewrite
 * every past day score, which is exactly the kind of quiet history edit a discipline
 * tracker should not do.
 */
export async function archiveCommitment(id: string): Promise<void> {
  await db.commitments.update(id, { archivedAt: Date.now() })
}

export async function reorderCommitments(ids: string[]): Promise<void> {
  await db.transaction('rw', db.commitments, async () => {
    await Promise.all(ids.map((id, i) => db.commitments.update(id, { order: i })))
  })
}

export async function setLogValue(
  arc: Arc,
  commitment: Commitment,
  date: ISODate,
  value: number | null,
  source: LogSource = 'manual',
): Promise<void> {
  const id = logId(commitment.id, date)
  if (value === null) {
    await db.logs.delete(id)
  } else {
    await db.logs.put({
      id,
      arcId: arc.id,
      commitmentId: commitment.id,
      date,
      value,
      loggedAt: Date.now(),
      source,
    })
  }
}

export async function toggleCommitment(arc: Arc, commitment: Commitment, date: ISODate, on: boolean): Promise<void> {
  await setLogValue(arc, commitment, date, on ? 1 : null)
}

const minutesNow = () => {
  const now = new Date()
  return now.getHours() * 60 + now.getMinutes()
}

/** Records the moment the button was pressed, so the time cannot be typed in afterwards. */
export async function checkIn(arc: Arc, commitment: Commitment, date: ISODate): Promise<void> {
  await setLogValue(arc, commitment, date, minutesNow(), 'checkin')
}

export const FOCUS_KEY = 'focusSession'

/** A running focus session, saved so a crash or a killed app still banks the time spent. */
export interface FocusSession {
  arcId: string
  commitmentId: string
  date: ISODate
  startedAt: number
  /** Refreshed every few seconds while the app is open; the session counts up to here. */
  lastBeat: number
}

export async function startFocusSession(arcId: string, commitmentId: string, date: ISODate): Promise<FocusSession> {
  const now = Date.now()
  const session = { arcId, commitmentId, date, startedAt: now, lastBeat: now }
  await setSetting(FOCUS_KEY, session)
  return session
}

export async function beatFocusSession(session: FocusSession): Promise<void> {
  const current = await getSetting<FocusSession | null>(FOCUS_KEY, null)
  if (current?.startedAt === session.startedAt) await setSetting(FOCUS_KEY, { ...current, lastBeat: Date.now() })
}

/**
 * Ends a session and banks its whole minutes in one transaction, so a crash can neither
 * lose them nor count them twice. Returns the minutes banked, or 0 if another path (leaving
 * the app, or recovery on the next open) already did.
 */
export async function finishFocusSession(session: FocusSession, endedAt: number): Promise<number> {
  const minutes = focusMinutes(session.startedAt, endedAt)
  let banked = 0
  await db.transaction('rw', db.logs, db.settings, async () => {
    const current = (await db.settings.get(FOCUS_KEY))?.value as FocusSession | null | undefined
    if (current?.startedAt !== session.startedAt) return
    await db.settings.put({ key: FOCUS_KEY, value: null })
    if (minutes <= 0) return
    const id = logId(session.commitmentId, session.date)
    const existing = await db.logs.get(id)
    await db.logs.put({
      id,
      arcId: session.arcId,
      commitmentId: session.commitmentId,
      date: session.date,
      value: (existing?.value ?? 0) + minutes,
      loggedAt: Date.now(),
      source: 'timer',
    })
    banked = minutes
  })
  return banked
}

/** On launch: a session the app never got to close counts up to its last heartbeat. */
export async function recoverFocusSession(): Promise<number> {
  const session = await getSetting<FocusSession | null>(FOCUS_KEY, null)
  return session ? finishFocusSession(session, session.lastBeat) : 0
}

/** Saves a photo taken with the camera as proof and marks the task done. */
export async function saveProofPhoto(
  arc: Arc,
  commitment: Commitment,
  date: ISODate,
  photo: { blob: Blob; width: number; height: number },
): Promise<void> {
  await db.photos.put({
    id: proofPhotoId(commitment.id, date),
    arcId: arc.id,
    date,
    ...photo,
    createdAt: Date.now(),
  })
  await setLogValue(arc, commitment, date, 1, 'photo')
}

export const proofPhotoId = (commitmentId: string, date: ISODate) => `proof:${commitmentId}:${date}`

export async function setDayMeta(
  arcId: string,
  date: ISODate,
  patch: Partial<{ mood: number | null; winOfTheDay: string | null }>,
): Promise<void> {
  const id = dayId(arcId, date)
  const existing = await db.days.get(id)
  await db.days.put({
    id,
    arcId,
    date,
    mood: null,
    winOfTheDay: null,
    graceUsed: false,
    ...existing,
    ...patch,
  })
}

/** Any real session ticks a yes/no training habit; the floor only skips a workout started by accident. */
const WORKOUT_COUNTS_MINUTES = 10

/**
 * Writes pasted Health numbers into the arc: steps into the steps habit, workout minutes
 * into the workout habit. Only days inside the arc up to today are touched, and a number
 * never goes down, so a manual entry above Health's count stays.
 */
export async function importHealth(
  arc: Arc,
  commitments: Commitment[],
  health: HealthDays,
  today: ISODate,
): Promise<{ days: number; steps: boolean; workout: boolean }> {
  const steps = stepsCommitment(commitments)
  const workout = workoutCommitment(commitments)
  const last = arcEnd(arc) < today ? arcEnd(arc) : today
  const inArc = (date: ISODate) => date >= arc.startDate && date <= last
  const writes: LogEntry[] = []

  const put = async (c: Commitment, date: ISODate, value: number) => {
    if (value <= 0) return
    const id = logId(c.id, date)
    const existing = await db.logs.get(id)
    if (existing && existing.value >= value) return
    writes.push({ id, arcId: arc.id, commitmentId: c.id, date, value, loggedAt: Date.now(), source: 'health' })
  }

  if (steps) {
    for (const [date, n] of health.steps) if (inArc(date)) await put(steps, date, Math.round(n))
  }
  if (workout) {
    for (const [date, minutes] of health.workoutMinutes) {
      if (!inArc(date)) continue
      await put(workout, date, workout.kind === 'bool' ? Number(minutes >= WORKOUT_COUNTS_MINUTES) : Math.round(minutes))
    }
  }

  await db.logs.bulkPut(writes)
  await setSetting('healthSyncedAt', Date.now())
  return { days: new Set(writes.map((w) => w.date)).size, steps: Boolean(steps), workout: Boolean(workout) }
}

export async function markPenaltyDone(arcId: string, date: ISODate, commitmentId: string): Promise<void> {
  const id = dayId(arcId, date)
  const existing = await db.days.get(id)
  const done = new Set(existing?.penaltiesDone ?? [])
  done.add(commitmentId)
  await db.days.put({
    id,
    arcId,
    date,
    mood: null,
    winOfTheDay: null,
    graceUsed: false,
    ...existing,
    penaltiesDone: [...done],
  })
}

export async function saveJournal(arcId: string, date: ISODate, body: string): Promise<void> {
  const id = `${arcId}:${date}`
  if (!body.trim()) {
    await db.journals.delete(id)
    return
  }
  await db.journals.put({ id, arcId, date, body, updatedAt: Date.now() })
}

export async function savePhoto(arcId: string, date: ISODate, blob: Blob, width: number, height: number): Promise<void> {
  await db.photos.put({ id: `${arcId}:${date}`, arcId, date, blob, width, height, createdAt: Date.now() })
}

export async function deletePhoto(id: string): Promise<void> {
  await db.photos.delete(id)
}

/**
 * The only backup that exists for device-only data, so it has to include everything —
 * photos as base64 and all.
 */
export async function exportArc(arcId: string): Promise<Blob> {
  const [arc, commitments, logs, days, journals, photos] = await Promise.all([
    db.arcs.get(arcId),
    db.commitments.where('arcId').equals(arcId).toArray(),
    db.logs.where('arcId').equals(arcId).toArray(),
    db.days.where('arcId').equals(arcId).toArray(),
    db.journals.where('arcId').equals(arcId).toArray(),
    db.photos.where('arcId').equals(arcId).toArray(),
  ])

  const encodedPhotos = await Promise.all(
    photos.map(async (p) => ({
      id: p.id,
      date: p.date,
      width: p.width,
      height: p.height,
      createdAt: p.createdAt,
      dataUrl: await blobToDataURL(p.blob),
    })),
  )

  const payload = {
    format: 'cold-arc-export',
    version: 1,
    exportedAt: new Date().toISOString(),
    arc,
    commitments,
    logs,
    days,
    journals,
    photos: encodedPhotos,
  }
  return new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
}

function blobToDataURL(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result))
    r.onerror = () => reject(r.error)
    r.readAsDataURL(blob)
  })
}

export async function importArc(file: File): Promise<void> {
  const data = JSON.parse(await file.text())
  if (data?.format !== 'cold-arc-export') throw new Error('Not a Cold Arc export file.')

  const photos = await Promise.all(
    (data.photos ?? []).map(async (p: { id: string; date: string; width: number; height: number; createdAt: number; dataUrl: string }) => ({
      id: p.id,
      arcId: data.arc.id,
      date: p.date,
      width: p.width,
      height: p.height,
      createdAt: p.createdAt,
      blob: await (await fetch(p.dataUrl)).blob(),
    })),
  )

  await db.transaction('rw', [db.arcs, db.commitments, db.logs, db.days, db.journals, db.photos], async () => {
    await db.arcs.where('status').equals('active').modify({ status: 'abandoned' })
    await db.arcs.put({ ...data.arc, status: 'active' })
    await db.commitments.bulkPut(data.commitments ?? [])
    await db.logs.bulkPut(data.logs ?? [])
    await db.days.bulkPut(data.days ?? [])
    await db.journals.bulkPut(data.journals ?? [])
    await db.photos.bulkPut(photos)
  })
}

import { describe, expect, it } from 'vitest'
import { canLog, clock12, focusMinutes, isProven, lockedReason, proofOf, windowState } from './proof'
import { CONTRACT_PRESETS } from './presets'

const evening = { window: [1260, 1439] as [number, number] }
const anytime = { window: null }
const TODAY = '2026-11-27'

describe('proof rules', () => {
  it('treats a task with no proof as logged by hand', () => {
    expect(proofOf({})).toBe('manual')
    expect(proofOf({ proof: 'timer' })).toBe('timer')
  })

  it('opens and closes a window by the clock', () => {
    expect(windowState(evening, 1200)).toEqual({ open: false, reason: 'not-yet', at: 1260 })
    expect(windowState(evening, 1260)).toEqual({ open: true })
    expect(windowState(evening, 1439)).toEqual({ open: true })
    expect(windowState(anytime, 0)).toEqual({ open: true })
  })

  it('only lets today be logged', () => {
    expect(canLog(anytime, TODAY, TODAY, 600)).toBe(true)
    expect(canLog(anytime, '2026-11-26', TODAY, 600)).toBe(false)
    expect(canLog(evening, TODAY, TODAY, 600)).toBe(false)
  })

  it('says why a task is locked', () => {
    expect(lockedReason(evening, TODAY, TODAY, 600)).toBe('Opens at 9:00 pm')
    expect(lockedReason({ window: [240, 540] }, TODAY, TODAY, 600)).toBe('Closed at 9:00 am')
    expect(lockedReason(anytime, '2026-11-20', TODAY, 600)).toBe('Only today can be logged')
    expect(lockedReason(anytime, TODAY, TODAY, 600)).toBeNull()
  })

  it('formats a 12-hour clock', () => {
    expect(clock12(0)).toBe('12:00 am')
    expect(clock12(360)).toBe('6:00 am')
    expect(clock12(720)).toBe('12:00 pm')
    expect(clock12(1439)).toBe('11:59 pm')
  })

  it('counts only logs backed by something real as proven', () => {
    expect(isProven({ source: 'timer' })).toBe(true)
    expect(isProven({ source: 'photo' })).toBe(true)
    expect(isProven({ source: 'manual' })).toBe(false)
    expect(isProven({})).toBe(false)
    expect(isProven(undefined)).toBe(false)
  })

  it('counts whole focused minutes and never negative ones', () => {
    expect(focusMinutes(0, 59_999)).toBe(0)
    expect(focusMinutes(0, 23 * 60_000 + 30_000)).toBe(23)
    expect(focusMinutes(10_000, 0)).toBe(0)
  })

  it('gives every Cut & Study task a way to be proven', () => {
    const cs = CONTRACT_PRESETS.find((p) => p.id === 'cut-and-study')!
    const byLabel = Object.fromEntries(cs.commitments.map((c) => [c.label, c.proof]))
    expect(byLabel['Deep study, phone away']).toBe('timer')
    expect(byLabel["Revise today's lectures"]).toBe('timer')
    expect(byLabel['Steps']).toBe('health')
    expect(byLabel['Workout']).toBe('health-or-photo')
    expect(byLabel['Run']).toBe('photo')
    expect(byLabel['Wake up']).toBe('checkin')
    expect(byLabel['In bed']).toBe('checkin')
    expect(byLabel['No junk or sugary drinks']).toBe('evening')
  })
})

import { describe, expect, it } from 'vitest'
import { fmtClock, remainingMs } from './scoring'

describe('match clock', () => {
  const m = { id: 'm', clock_duration_ms: 180_000, clock_remaining_ms: 120_000, clock_started_at: null as string | null }
  it('shows the stored time while paused', () => {
    expect(remainingMs(m, 0)).toBe(120_000)
  })
  it('counts down from when it was started and stops at zero', () => {
    const started = { ...m, clock_started_at: new Date(1_000_000).toISOString() }
    expect(remainingMs(started, 1_030_000)).toBe(90_000)
    expect(remainingMs(started, 2_000_000)).toBe(0)
  })
  it('formats as m:ss rounding up', () => {
    expect(fmtClock(90_000)).toBe('1:30')
    expect(fmtClock(59_100)).toBe('1:00')
    expect(fmtClock(0)).toBe('0:00')
  })
})

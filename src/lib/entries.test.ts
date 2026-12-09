import { describe, expect, it } from 'vitest'
import { ageOn, entriesClosedReason, entryProblem, eventLimits, type EntryStudent } from './entries'
import type { Belt, TournamentEvent } from './types'

const belts = new Map<number, Belt>(
  [['White', 1], ['Yellow', 2], ['Orange', 3], ['Green', 4], ['Blue', 5]].map(([name, o]) =>
    [o as number, { id: o as number, name: name as string, kyu: null, color_hex: '#fff', sort_order: o as number }]),
)
const ev = (over: Partial<TournamentEvent> = {}): TournamentEvent => ({
  id: 'e', tournament_id: 't', kind: 'kumite', is_solo: true, name: 'Ev', gender: null, age_from: null, age_to: null,
  belt_from_id: null, belt_to_id: null, merge_levels: false, weight_from: null, weight_to: null, team_size: null,
  time_per_fight_sec: null, time_whole_event_min: null, mat_id: null, status: 'pending', ...over,
})
const stu = (over: Partial<EntryStudent> = {}): EntryStudent => ({
  id: 's', dojo_id: 'd', first_name: 'A', last_name: null, gender: 'male', date_of_birth: '2012-06-15', weight_kg: 40, belt_id: 3, ...over,
})
const t = { starts_at: '2026-12-20T03:00:00Z', request_type: 'all_island' as const, association_id: 'a1' }

describe('entry rules', () => {
  it('computes age on the tournament day', () => {
    expect(ageOn('2012-06-15', new Date('2026-06-14T12:00:00'))).toBe(13)
    expect(ageOn('2012-06-15', new Date('2026-06-15T12:00:00'))).toBe(14)
  })
  it('accepts an eligible student', () => {
    expect(entryProblem(stu(), ev({ gender: 'male', age_from: 12, age_to: 15, belt_from_id: 2, belt_to_id: 4, weight_from: 35, weight_to: 45 }), t, belts)).toBeNull()
  })
  it('explains each failed rule', () => {
    expect(entryProblem(stu({ gender: 'female' }), ev({ gender: 'male' }), t, belts)).toBe('Wrong gender for this event')
    expect(entryProblem(stu({ gender: null }), ev({ gender: 'male' }), t, belts)).toBe('Gender is missing')
    expect(entryProblem(stu(), ev({ age_from: 16, age_to: 17 }), t, belts)).toBe('Age 14 is outside 16–17')
    expect(entryProblem(stu({ date_of_birth: null }), ev({ age_to: 17 }), t, belts)).toBe('Date of birth is missing')
    expect(entryProblem(stu({ belt_id: 5 }), ev({ belt_from_id: 1, belt_to_id: 4 }), t, belts)).toMatch(/Belt/)
    expect(entryProblem(stu({ weight_kg: 50 }), ev({ weight_from: 35, weight_to: 45 }), t, belts)).toMatch(/Weight 50 kg/)
    expect(entryProblem(stu({ weight_kg: 50 }), ev({ kind: 'kata', weight_to: 45 }), t, belts)).toBeNull()
  })
  it('limits in-association tournaments to the host association', () => {
    const inAssoc = { ...t, request_type: 'in_association' as const }
    expect(entryProblem(stu(), ev(), inAssoc, belts, 'a2')).toMatch(/host association/)
    expect(entryProblem(stu(), ev(), inAssoc, belts, 'a1')).toBeNull()
  })
  it('summarises event limits', () => {
    expect(eventLimits(ev({ gender: 'female', age_from: 12, age_to: 14, belt_from_id: 2, belt_to_id: 4, weight_to: 50 }), belts))
      .toBe('Female · 12–14 yrs · Yellow–Green · 0–50 kg')
    expect(eventLimits(ev(), belts)).toBe('Open to all')
  })
  it('closes entries after the deadline', () => {
    expect(entriesClosedReason({ status: 'approved', assign_deadline: '2026-01-01T00:00:00Z' }, new Date('2026-02-01'))).toMatch(/deadline/)
    expect(entriesClosedReason({ status: 'approved', assign_deadline: null })).toBeNull()
    expect(entriesClosedReason({ status: 'draft', assign_deadline: null })).toMatch(/not open/)
  })
})

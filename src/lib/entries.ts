// Entry rules shared by the entry screens. The database (entry_problem) enforces the same rules.
import type { Belt, Tournament, TournamentEvent } from './types'

export interface EntryStudent {
  id: string
  dojo_id: string
  first_name: string
  last_name: string | null
  gender: 'male' | 'female' | null
  date_of_birth: string | null
  weight_kg: number | null
  belt_id: number | null
}

export const studentName = (s: Pick<EntryStudent, 'first_name' | 'last_name'>) => `${s.first_name} ${s.last_name ?? ''}`.trim()

/** Age in whole years on a date (the tournament's first day). */
export function ageOn(dob: string, on: Date): number {
  const b = new Date(`${dob.slice(0, 10)}T00:00:00`)
  let age = on.getFullYear() - b.getFullYear()
  const m = on.getMonth() - b.getMonth()
  if (m < 0 || (m === 0 && on.getDate() < b.getDate())) age--
  return age
}

export const tournamentDay = (t: Pick<Tournament, 'starts_at'>) => (t.starts_at ? new Date(t.starts_at) : new Date())

/** Why a student can't enter an event, or null when they can. */
export function entryProblem(
  s: EntryStudent,
  ev: TournamentEvent,
  t: Pick<Tournament, 'starts_at' | 'request_type' | 'association_id'>,
  belts: Map<number, Belt>,
  dojoAssociation?: string | null,
): string | null {
  if (t.request_type === 'in_association' && dojoAssociation !== undefined && dojoAssociation !== t.association_id) {
    return 'Only students of the host association can enter'
  }
  if (ev.gender && s.gender !== ev.gender) return s.gender ? 'Wrong gender for this event' : 'Gender is missing'
  if (ev.age_from != null || ev.age_to != null) {
    if (!s.date_of_birth) return 'Date of birth is missing'
    const age = ageOn(s.date_of_birth, tournamentDay(t))
    if (age < (ev.age_from ?? 0) || age > (ev.age_to ?? 200)) return `Age ${age} is outside ${ev.age_from ?? 'any'}–${ev.age_to ?? 'any'}`
  }
  if (ev.belt_from_id != null || ev.belt_to_id != null) {
    if (s.belt_id == null) return 'Belt is missing'
    const b = belts.get(s.belt_id)?.sort_order ?? 0
    const from = ev.belt_from_id != null ? belts.get(ev.belt_from_id)?.sort_order : undefined
    const to = ev.belt_to_id != null ? belts.get(ev.belt_to_id)?.sort_order : undefined
    if ((from != null && b < from) || (to != null && b > to)) return "Belt is outside the event's range"
  }
  if (ev.kind === 'kumite' && (ev.weight_from != null || ev.weight_to != null)) {
    if (s.weight_kg == null) return 'Weight is missing'
    const w = Number(s.weight_kg)
    if (w < Number(ev.weight_from ?? 0) || w > Number(ev.weight_to ?? 999)) {
      return `Weight ${w} kg is outside ${ev.weight_from ?? 0}–${ev.weight_to ?? 'any'} kg`
    }
  }
  return null
}

/** One-line summary of an event's limits, e.g. "Male · 12–14 yrs · Green–Brown · 45–50 kg". */
export function eventLimits(ev: TournamentEvent, belts: Map<number, Belt>): string {
  const parts: string[] = []
  if (ev.gender) parts.push(ev.gender === 'male' ? 'Male' : 'Female')
  if (ev.age_from != null || ev.age_to != null) parts.push(`${ev.age_from ?? 'any'}–${ev.age_to ?? 'any'} yrs`)
  if (ev.belt_from_id != null || ev.belt_to_id != null) {
    const f = ev.belt_from_id != null ? belts.get(ev.belt_from_id)?.name : 'any'
    const t = ev.belt_to_id != null ? belts.get(ev.belt_to_id)?.name : 'any'
    parts.push(f === t ? `${f}` : `${f}–${t}`)
  }
  if (ev.weight_from != null || ev.weight_to != null) parts.push(`${ev.weight_from ?? 0}–${ev.weight_to ?? 'any'} kg`)
  if (!ev.is_solo && ev.team_size) parts.push(`teams of ${ev.team_size}`)
  return parts.join(' · ') || 'Open to all'
}

/** Whether entries are open to dojos and coaches (managers can still enter after the deadline). */
export function entriesClosedReason(t: Pick<Tournament, 'status' | 'assign_deadline'> & { is_completed?: boolean }, now = new Date()): string | null {
  if (t.status !== 'approved') return 'This tournament is not open for entries'
  if (t.is_completed) return 'This tournament has finished'
  if (t.assign_deadline && now > new Date(t.assign_deadline)) return 'The entry deadline has passed'
  return null
}

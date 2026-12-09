// Draw data for one event, plus the pure logic used to show brackets, round robin
// standings, kata rankings and medals. Everything here reads flat rows so it works
// for signed-out visitors through the public policies.
import { supabase, unwrap } from './supabase'

export type DrawRole = 'main' | 'loser' | 'repechage_1' | 'repechage_2' | 'super_8'

export interface Draw {
  id: string
  event_id: string
  draw_type: string
  role: DrawRole
  parent_draw_id: string | null
  no_rounds: number
  byes: number
}
export interface Round { id: string; draw_id: string; round_number: number; name: string; short_name: string | null }
export interface Match {
  id: string
  draw_id: string
  round_id: string
  event_id: string
  match_index: number
  parent_match_id: string | null
  player1_entry_id: string | null
  player2_entry_id: string | null
  winner_entry_id: string | null
  senshu_entry_id: string | null
  p1_score: number
  p2_score: number
  p1_fouls: string[]
  p2_fouls: string[]
  team1_points: number
  team2_points: number
  is_bye: boolean
  decided_by: string | null
  status: 'pending' | 'ongoing' | 'completed'
  feed_to_match_id: string | null
  loser_to_match_id: string | null
  clock_duration_ms: number | null
  clock_remaining_ms: number | null
  clock_started_at: string | null
  started_at: string | null
}
export interface Competitor { entry_id: string; event_id: string; display_name: string; dojo_name: string }
export interface KataPerformance {
  id: string
  event_id: string
  draw_id: string | null
  entry_id: string
  round_name: string
  performance_no: number
  judge1: number | null; judge2: number | null; judge3: number | null; judge4: number | null; judge5: number | null
  highest: number | null
  lowest: number | null
  total: number | null
  is_disqualified: boolean
  status: 'pending' | 'ongoing' | 'completed'
}

export interface EventDrawData {
  draws: Draw[]
  rounds: Round[]
  matches: Match[]
  competitors: Map<string, Competitor>
  kata: KataPerformance[]
}

export async function fetchEventDraw(eventId: string): Promise<EventDrawData> {
  const [draws, matches, competitors, kata] = await Promise.all([
    supabase.from('draws').select('*').eq('event_id', eventId).then(unwrap),
    supabase.from('matches').select('*').eq('event_id', eventId).then(unwrap),
    supabase.from('public_competitors').select('*').eq('event_id', eventId).then(unwrap),
    supabase.from('kata_performances').select('*').eq('event_id', eventId).then(unwrap),
  ])
  const ds = draws as Draw[]
  const rounds = ds.length
    ? (unwrap(await supabase.from('rounds').select('*').in('draw_id', ds.map((d) => d.id))) as Round[])
    : []
  return {
    draws: ds,
    rounds,
    matches: matches as Match[],
    competitors: new Map((competitors as Competitor[]).map((c) => [c.entry_id, c])),
    kata: kata as KataPerformance[],
  }
}

// ---------------------------------------------------------------- brackets
export interface BracketColumn { round: Round; matches: Match[] }

/** Rounds of one draw in order, each with its top-level matches sorted by position. */
export function bracketColumns(drawId: string, rounds: Round[], matches: Match[]): BracketColumn[] {
  return rounds
    .filter((r) => r.draw_id === drawId)
    .sort((a, b) => a.round_number - b.round_number)
    .map((round) => ({
      round,
      matches: matches
        .filter((m) => m.round_id === round.id && !m.parent_match_id)
        .sort((a, b) => a.match_index - b.match_index),
    }))
}

export const loserOf = (m: Match) =>
  m.winner_entry_id == null ? null : m.winner_entry_id === m.player1_entry_id ? m.player2_entry_id : m.player1_entry_id

/** Team bouts that belong to a team match. */
export const boutsOf = (matchId: string, matches: Match[]) =>
  matches.filter((m) => m.parent_match_id === matchId).sort((a, b) => a.match_index - b.match_index)

// ---------------------------------------------------------------- round robin
export interface Standing {
  entry_id: string
  played: number
  won: number
  lost: number
  scored: number
  conceded: number
  points: number
}

/** 2 points per win; ties broken by points difference then points scored. */
export function roundRobinStandings(entryIds: string[], matches: Match[]): Standing[] {
  const table = new Map<string, Standing>(
    entryIds.map((id) => [id, { entry_id: id, played: 0, won: 0, lost: 0, scored: 0, conceded: 0, points: 0 }]),
  )
  for (const m of matches) {
    if (m.parent_match_id || m.status !== 'completed' || !m.player1_entry_id || !m.player2_entry_id) continue
    const team = m.team1_points + m.team2_points > 0
    const s1 = team ? m.team1_points : m.p1_score
    const s2 = team ? m.team2_points : m.p2_score
    for (const [id, f, a] of [[m.player1_entry_id, s1, s2], [m.player2_entry_id, s2, s1]] as const) {
      const row = table.get(id)
      if (!row) continue
      row.played++
      row.scored += f
      row.conceded += a
      if (m.winner_entry_id === id) { row.won++; row.points += 2 } else row.lost++
    }
  }
  return [...table.values()].sort(
    (a, b) => b.points - a.points || b.scored - b.conceded - (a.scored - a.conceded) || b.scored - a.scored,
  )
}

// ---------------------------------------------------------------- kata
/** Judged performances first, by total, then lowest kept mark, then highest; pending ones after, in order. */
export function kataRanking(perfs: KataPerformance[]): (KataPerformance & { rank: number | null })[] {
  const done = perfs
    .filter((p) => p.total != null && p.status === 'completed')
    .sort(
      (a, b) =>
        Number(b.total) - Number(a.total) ||
        Number(b.lowest ?? 0) - Number(a.lowest ?? 0) ||
        Number(b.highest ?? 0) - Number(a.highest ?? 0),
    )
  const waiting = perfs.filter((p) => !done.includes(p)).sort((a, b) => a.performance_no - b.performance_no)
  return [...done.map((p, i) => ({ ...p, rank: p.is_disqualified ? null : i + 1 })), ...waiting.map((p) => ({ ...p, rank: null }))]
}

// ---------------------------------------------------------------- medals
export interface Medals { gold?: string | null; silver?: string | null; bronze: string[] }

const lastRoundMatch = (draw: Draw | undefined, rounds: Round[], matches: Match[]) => {
  if (!draw) return undefined
  const cols = bracketColumns(draw.id, rounds, matches)
  return cols[cols.length - 1]?.matches[0]
}

/** Gold, silver and bronze once they are decided; null while the event is still running. */
export function eventMedals(kind: 'kumite' | 'kata', data: EventDrawData): Medals | null {
  const { draws, rounds, matches, kata } = data
  if (kind === 'kata') {
    const finalDraw = draws.find((d) => d.role === 'super_8') ?? draws.find((d) => d.role === 'main')
    const perfs = kata.filter((p) => p.draw_id === finalDraw?.id)
    if (!perfs.length || perfs.some((p) => p.status !== 'completed')) return null
    const ranked = kataRanking(perfs).filter((p) => p.rank != null)
    return { gold: ranked[0]?.entry_id, silver: ranked[1]?.entry_id, bronze: ranked.slice(2, 4).map((p) => p.entry_id) }
  }

  const main = draws.find((d) => d.role === 'main')
  if (!main) return null

  if (main.draw_type === 'round_robin') {
    const top = matches.filter((m) => !m.parent_match_id)
    if (!top.length || top.some((m) => m.status !== 'completed')) return null
    const ids = [...new Set(top.flatMap((m) => [m.player1_entry_id, m.player2_entry_id]).filter(Boolean))] as string[]
    const s = roundRobinStandings(ids, top)
    return { gold: s[0]?.entry_id, silver: s[1]?.entry_id, bronze: s[2] ? [s[2].entry_id] : [] }
  }

  const final = lastRoundMatch(main, rounds, matches)
  if (!final || final.status !== 'completed') return null
  const medals: Medals = { gold: final.winner_entry_id, silver: loserOf(final), bronze: [] }

  if (main.draw_type === 'double_elimination') {
    const lf = lastRoundMatch(draws.find((d) => d.role === 'loser'), rounds, matches)
    if (lf?.status === 'completed') medals.bronze = [loserOf(lf)].filter(Boolean) as string[]
    return medals
  }

  const reps = draws.filter((d) => d.role === 'repechage_1' || d.role === 'repechage_2')
  if (reps.length) {
    medals.bronze = reps
      .map((d) => lastRoundMatch(d, rounds, matches))
      .filter((m) => m?.status === 'completed')
      .map((m) => m!.winner_entry_id)
      .filter(Boolean) as string[]
    return medals
  }

  // Plain single elimination: both semi-final losers take bronze.
  const cols = bracketColumns(main.id, rounds, matches)
  const semis = cols[cols.length - 2]?.matches ?? []
  medals.bronze = semis.map(loserOf).filter(Boolean) as string[]
  return medals
}

export const DECIDED_BY_LABEL: Record<string, string> = {
  points_lead: '8-point lead',
  time_up: 'Time up',
  senshu: 'Senshu',
  referee: 'Referee decision',
  bye: 'Bye',
  disqualification: 'Disqualification',
  bouts: 'Bouts won',
}

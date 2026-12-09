import { describe, expect, it } from 'vitest'
import { bracketColumns, eventMedals, kataRanking, roundRobinStandings, type Draw, type EventDrawData, type KataPerformance, type Match, type Round } from './draws'

let n = 0
const match = (p: Partial<Match>): Match => ({
  id: `m${++n}`, draw_id: 'd1', round_id: 'r1', event_id: 'e1', match_index: 1, parent_match_id: null,
  player1_entry_id: null, player2_entry_id: null, winner_entry_id: null, senshu_entry_id: null,
  p1_score: 0, p2_score: 0, p1_fouls: [], p2_fouls: [], team1_points: 0, team2_points: 0, is_bye: false,
  decided_by: null, status: 'pending', feed_to_match_id: null, loser_to_match_id: null,
  clock_duration_ms: null, clock_remaining_ms: null, clock_started_at: null, started_at: null, ...p,
})
const draw = (p: Partial<Draw>): Draw => ({ id: 'd1', event_id: 'e1', draw_type: 'single_elimination', role: 'main', parent_draw_id: null, no_rounds: 2, byes: 0, ...p })
const round = (id: string, draw_id: string, round_number: number, name = `R${round_number}`): Round => ({ id, draw_id, round_number, name, short_name: null })
const won = (a: string, b: string, w: string, extra: Partial<Match> = {}) =>
  match({ player1_entry_id: a, player2_entry_id: b, winner_entry_id: w, status: 'completed', ...extra })

describe('bracketColumns', () => {
  it('orders rounds and matches and skips team bouts', () => {
    const rounds = [round('r2', 'd1', 2, 'Final'), round('r1', 'd1', 1, 'Semi-Final')]
    const ms = [match({ round_id: 'r1', match_index: 2 }), match({ round_id: 'r1', match_index: 1 }), match({ round_id: 'r2' }), match({ round_id: 'r1', parent_match_id: 'x' })]
    const cols = bracketColumns('d1', rounds, ms)
    expect(cols.map((c) => c.round.name)).toEqual(['Semi-Final', 'Final'])
    expect(cols[0].matches.map((m) => m.match_index)).toEqual([1, 2])
  })
})

describe('roundRobinStandings', () => {
  it('gives 2 points a win and breaks ties on score difference', () => {
    const ms = [
      won('A', 'B', 'A', { p1_score: 5, p2_score: 1 }),
      won('B', 'C', 'B', { p1_score: 3, p2_score: 2 }),
      won('C', 'A', 'C', { p1_score: 2, p2_score: 1 }),
    ]
    const s = roundRobinStandings(['A', 'B', 'C'], ms)
    expect(s.map((r) => r.entry_id)).toEqual(['A', 'C', 'B'])
    expect(s[0]).toMatchObject({ played: 2, won: 1, lost: 1, points: 2, scored: 6, conceded: 3 })
  })
})

describe('kataRanking', () => {
  const p = (entry_id: string, total: number | null, lowest = 7, status: KataPerformance['status'] = 'completed', performance_no = 1): KataPerformance => ({
    id: entry_id, event_id: 'e1', draw_id: 'd1', entry_id, round_name: 'Round 1', performance_no,
    judge1: null, judge2: null, judge3: null, judge4: null, judge5: null, highest: 9, lowest, total, is_disqualified: false, status,
  })
  it('ranks by total, then lowest mark, pending last', () => {
    const r = kataRanking([p('A', 22.5), p('B', 23.1), p('C', 22.5, 7.4), p('D', null, 0, 'pending', 2)])
    expect(r.map((x) => [x.entry_id, x.rank])).toEqual([['B', 1], ['C', 2], ['A', 3], ['D', null]])
  })
})

describe('eventMedals', () => {
  const base = (p: Partial<EventDrawData>): EventDrawData => ({ draws: [], rounds: [], matches: [], competitors: new Map(), kata: [], ...p })

  it('single elimination: semi-final losers share bronze', () => {
    const data = base({
      draws: [draw({})],
      rounds: [round('r1', 'd1', 1), round('r2', 'd1', 2)],
      matches: [won('A', 'B', 'A', { round_id: 'r1', match_index: 1 }), won('C', 'D', 'D', { round_id: 'r1', match_index: 2 }), won('A', 'D', 'D', { round_id: 'r2' })],
    })
    expect(eventMedals('kumite', data)).toEqual({ gold: 'D', silver: 'A', bronze: ['B', 'C'] })
  })

  it('is null while the final is unplayed', () => {
    const data = base({ draws: [draw({})], rounds: [round('r1', 'd1', 1)], matches: [match({ round_id: 'r1', player1_entry_id: 'A', player2_entry_id: 'B' })] })
    expect(eventMedals('kumite', data)).toBeNull()
  })

  it('repechage: bronze goes to the ladder winners', () => {
    const data = base({
      draws: [draw({}), draw({ id: 'rp1', role: 'repechage_1' }), draw({ id: 'rp2', role: 'repechage_2' })],
      rounds: [round('r1', 'd1', 1), round('x1', 'rp1', 1), round('y1', 'rp2', 1)],
      matches: [won('A', 'B', 'A', { round_id: 'r1' }), won('E', 'F', 'F', { draw_id: 'rp1', round_id: 'x1' }), won('G', 'H', 'G', { draw_id: 'rp2', round_id: 'y1' })],
    })
    expect(eventMedals('kumite', data)?.bronze).toEqual(['F', 'G'])
  })

  it('double elimination: losers final loser takes bronze', () => {
    const data = base({
      draws: [draw({ draw_type: 'double_elimination' }), draw({ id: 'l', draw_type: 'double_elimination', role: 'loser' })],
      rounds: [round('g', 'd1', 1, 'Grand Final'), round('lf', 'l', 1, 'Losers Final')],
      matches: [won('A', 'B', 'B', { round_id: 'g' }), won('C', 'B', 'B', { draw_id: 'l', round_id: 'lf' })],
    })
    expect(eventMedals('kumite', data)).toEqual({ gold: 'B', silver: 'A', bronze: ['C'] })
  })
})

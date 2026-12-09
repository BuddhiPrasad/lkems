import { describe, expect, it } from 'vitest'
import {
  beatenBy, bracketSeeds, buildEventPlan, doubleElimination, nextPow2, repechageDraw, roundRobin, seedOrder,
  singleElimination, type DrawPlan, type EntryInput, type PlanMatch,
} from './drawEngine'

// Small deterministic RNG so failures are reproducible.
function rng(seed = 1) {
  let s = seed
  return () => ((s = (s * 16807) % 2147483647) / 2147483647)
}

const entries = (n: number, dojos = 3): EntryInput[] =>
  Array.from({ length: n }, (_, i) => ({ id: `e${i + 1}`, dojo_id: `d${(i % dojos) + 1}` }))

/** Plays a plan the way the database does: byes pass players through, winners and losers move on. */
function play(plan: DrawPlan, pick: (m: PlanMatch) => string = (m) => m.p1!) {
  const ms = new Map(plan.matches.map((m) => [m.key, { ...m, winner: null as string | null }]))
  const fought: (PlanMatch & { winner: string | null })[] = []
  const place = (key: string | null, slot: 1 | 2 | null, entry: string | null) => {
    if (!key || !entry) return
    const m = ms.get(key)!
    if (slot === 1) m.p1 = entry
    else m.p2 = entry
    if (m.is_bye && !m.winner) { m.winner = entry; place(m.feed_key, m.feed_slot, entry) }
  }
  for (const m of [...ms.values()].sort((a, b) => a.round - b.round)) {
    const lone = m.p1 ?? m.p2
    if (m.is_bye && !m.winner && lone && !(m.p1 && m.p2)) { m.winner = lone; place(m.feed_key, m.feed_slot, lone) }
  }
  for (;;) {
    const m = [...ms.values()].find((x) => !x.is_bye && !x.winner && x.p1 && x.p2)
    if (!m) break
    const w = pick(m)
    m.winner = w
    fought.push({ ...m })
    place(m.feed_key, m.feed_slot, w)
    place(m.loser_key, m.loser_slot, w === m.p1 ? m.p2 : m.p1)
  }
  return { ms, fought }
}

const lastWinner = (plan: DrawPlan, ms: ReturnType<typeof play>['ms'], draw = 'main') => {
  const d = plan.draws.find((x) => x.key === draw)!
  return [...ms.values()].find((m) => m.draw_key === draw && m.round === d.round_names.length)?.winner
}

describe('helpers', () => {
  it('builds standard bracket order', () => {
    expect(bracketSeeds(8)).toEqual([1, 8, 4, 5, 2, 7, 3, 6])
    expect(nextPow2(5)).toBe(8)
    expect(nextPow2(8)).toBe(8)
  })
  it('puts seeded entries first and spreads dojos', () => {
    const list = [...entries(6, 2), { id: 's1', dojo_id: 'd1', seed: 1 }]
    const order = seedOrder(list, rng())
    expect(order[0].id).toBe('s1')
    const rest = order.slice(1).map((e) => e.dojo_id)
    for (let i = 1; i < rest.length; i++) expect(rest[i]).not.toBe(rest[i - 1])
  })
})

describe('single elimination', () => {
  for (const n of [2, 3, 5, 8, 11, 16, 17]) {
    it(`${n} competitors: n-1 real matches and one champion`, () => {
      const plan = singleElimination(entries(n), 'single_elimination', rng(n))
      const size = nextPow2(n)
      expect(plan.draws[0].byes).toBe(size - n)
      expect(plan.draws[0].round_names.at(-1)).toBe('Final')
      expect(plan.matches.filter((m) => m.is_bye)).toHaveLength(size - n)
      const { ms, fought } = play(plan)
      expect(fought).toHaveLength(n - 1)
      expect(lastWinner(plan, ms)).toBeTruthy()
    })
  }
  it('gives byes to the top seeds', () => {
    const list = entries(5).map((e, i) => ({ ...e, seed: i + 1 }))
    const plan = singleElimination(list, 'single_elimination', rng())
    const byePlayers = plan.matches.filter((m) => m.is_bye).map((m) => m.p1 ?? m.p2)
    expect(byePlayers.sort()).toEqual(['e1', 'e2', 'e3'])
  })
  it('names rounds', () => {
    expect(singleElimination(entries(16), 'single_elimination', rng()).draws[0].round_names)
      .toEqual(['Round of 16', 'Quarter-Final', 'Semi-Final', 'Final'])
  })
  it('refuses a single competitor', () => {
    expect(() => singleElimination(entries(1))).toThrow()
  })
})

describe('double elimination', () => {
  for (const n of [3, 4, 5, 6, 7, 8, 9, 12, 16]) {
    it(`${n} competitors: everyone but the champion loses once or twice, 2n-2 real matches`, () => {
      const plan = doubleElimination(entries(n), rng(n))
      expect(plan.draws.map((d) => d.role)).toEqual(['main', 'loser'])
      const r = rng(99)
      const { ms, fought } = play(plan, (m) => (r() < 0.5 ? m.p1! : m.p2!))
      const champion = lastWinner(plan, ms)
      expect(champion).toBeTruthy()
      expect(fought).toHaveLength(2 * n - 2)
      const losses = new Map<string, number>()
      for (const m of fought) {
        const l = m.winner === m.p1 ? m.p2! : m.p1!
        losses.set(l, (losses.get(l) ?? 0) + 1)
      }
      for (const e of entries(n)) {
        if (e.id === champion) expect(losses.get(e.id) ?? 0).toBeLessThanOrEqual(1)
        else expect(losses.get(e.id)).toBeGreaterThanOrEqual(1)
      }
      // nobody is eliminated before losing twice (except the grand-final loser, who lost once or twice)
      expect([...losses.values()].every((x) => x <= 2)).toBe(true)
    })
  }
  it('falls back to single elimination for 2', () => {
    expect(doubleElimination(entries(2), rng()).draws).toHaveLength(1)
  })
  it('matches the classic 8-player layout', () => {
    const plan = doubleElimination(entries(8), rng())
    expect(plan.draws[0].round_names).toEqual(['Winners Quarter-Final', 'Winners Semi-Final', 'Winners Final', 'Grand Final'])
    expect(plan.draws[1].round_names).toEqual(['Losers Round 1', 'Losers Round 2', 'Losers Semi-Final', 'Losers Final'])
    expect(plan.draws[1].matches_per_round).toEqual([2, 2, 1, 1])
  })
})

describe('round robin', () => {
  for (const n of [2, 3, 4, 5, 6]) {
    it(`${n} competitors: every pair meets once`, () => {
      const plan = roundRobin(entries(n), rng(n))
      expect(plan.matches).toHaveLength((n * (n - 1)) / 2)
      const pairs = new Set(plan.matches.map((m) => [m.p1, m.p2].sort().join('-')))
      expect(pairs.size).toBe(plan.matches.length)
      for (let r = 1; r <= plan.draws[0].round_names.length; r++) {
        const inRound = plan.matches.filter((m) => m.round === r).flatMap((m) => [m.p1, m.p2])
        expect(new Set(inRound).size).toBe(inRound.length)
      }
    })
  }
})

describe('kata', () => {
  it('one performance per competitor in a random order', () => {
    const plan = buildEventPlan({ kind: 'kata' }, 'single_elimination', entries(7), rng())
    expect(plan.kata).toHaveLength(7)
    expect(plan.kata.map((k) => k.performance_no)).toEqual([1, 2, 3, 4, 5, 6, 7])
    expect(new Set(plan.kata.map((k) => k.entry_id)).size).toBe(7)
    expect(plan.matches).toHaveLength(0)
  })
})

describe('repechage', () => {
  it('ladders the finalist\'s victims, earliest first', () => {
    const played = [
      { round_number: 1, round_name: 'Quarter-Final', player1_entry_id: 'a', player2_entry_id: 'b', winner_entry_id: 'a', is_bye: false },
      { round_number: 2, round_name: 'Semi-Final', player1_entry_id: 'c', player2_entry_id: 'a', winner_entry_id: 'a', is_bye: false },
      { round_number: 3, round_name: 'Final', player1_entry_id: 'a', player2_entry_id: 'z', winner_entry_id: null, is_bye: false },
      { round_number: 1, round_name: 'Quarter-Final', player1_entry_id: 'q', player2_entry_id: null, winner_entry_id: 'q', is_bye: true },
    ]
    expect(beatenBy('a', played)).toEqual(['b', 'c'])
    const plan = repechageDraw('main-id', 'repechage_1', ['b', 'c', 'd'])!
    expect(plan.draws[0].round_names).toEqual(['Repechage Round 1', 'Bronze Medal Match'])
    expect(plan.matches[0]).toMatchObject({ p1: 'b', p2: 'c', feed_key: plan.matches[1].key, feed_slot: 1 })
    expect(plan.matches[1]).toMatchObject({ p1: null, p2: 'd' })
  })
  it('a lone victim takes bronze by bye; none means no draw', () => {
    const plan = repechageDraw('m', 'repechage_2', ['x'])!
    expect(plan.matches[0]).toMatchObject({ p1: 'x', is_bye: true })
    expect(repechageDraw('m', 'repechage_2', [])).toBeNull()
  })
})

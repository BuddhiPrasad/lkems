// Draw engine: turns an event's entries into a draw plan (draws, rounds, matches and
// their feed-forward links). Pure functions, so they are unit tested; the plan is
// stored in one transaction by the save_event_draw database function.
//
// Replaces Bubble's recursive workflows and the Cloudflare worker that returned byes
// and round names.

export type DrawType = 'single_elimination' | 'single_elimination_repechage' | 'double_elimination' | 'round_robin'
export type DrawRole = 'main' | 'loser' | 'repechage_1' | 'repechage_2' | 'super_8'
type Slot = 1 | 2

export interface EntryInput { id: string; dojo_id: string; seed?: number | null }

export interface PlanDraw {
  key: string
  draw_type: DrawType
  role: DrawRole
  parent_key?: string | null
  parent_id?: string | null
  round_names: string[]
  short_names: string[]
  matches_per_round: number[]
  byes: number
}
export interface PlanMatch {
  key: string
  draw_key: string
  round: number
  index: number
  p1: string | null
  p2: string | null
  feed_key: string | null
  feed_slot: Slot | null
  loser_key: string | null
  loser_slot: Slot | null
  /** Only one player can ever reach this match: they go straight through. */
  is_bye: boolean
}
export interface PlanKata { draw_key: string; entry_id: string; performance_no: number; round_name: string }
export interface DrawPlan { draws: PlanDraw[]; matches: PlanMatch[]; kata: PlanKata[] }

export type Rng = () => number

// ---------------------------------------------------------------- helpers
export function shuffle<T>(items: T[], rng: Rng = Math.random): T[] {
  const a = [...items]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

/**
 * Seed order: entries with a seed number first (1, 2, ...), then the rest in random
 * order, dealt out dojo by dojo so team-mates land in different parts of the bracket.
 */
export function seedOrder(entries: EntryInput[], rng: Rng = Math.random): EntryInput[] {
  const seeded = entries.filter((e) => e.seed != null).sort((a, b) => (a.seed ?? 0) - (b.seed ?? 0))
  const groups = new Map<string, EntryInput[]>()
  for (const e of shuffle(entries.filter((x) => x.seed == null), rng)) {
    groups.set(e.dojo_id, [...(groups.get(e.dojo_id) ?? []), e])
  }
  const queues = [...groups.values()].sort((a, b) => b.length - a.length)
  const dealt: EntryInput[] = []
  while (queues.some((q) => q.length)) for (const q of queues) if (q.length) dealt.push(q.shift()!)
  return [...seeded, ...dealt]
}

export const nextPow2 = (n: number) => {
  let p = 1
  while (p < n) p *= 2
  return p
}

/** Standard bracket order of seeds for a bracket of `size`: 8 → [1, 8, 4, 5, 2, 7, 3, 6]. */
export function bracketSeeds(size: number): number[] {
  let order = [1]
  while (order.length < size) {
    const n = order.length * 2
    order = order.flatMap((s) => [s, n + 1 - s])
  }
  return order
}

function roundLabel(matches: number, prefix = ''): [string, string] {
  const p = prefix ? `${prefix} ` : ''
  const sp = prefix ? prefix[0] : ''
  if (matches === 1) return [`${p}Final`, `${sp}F`]
  if (matches === 2) return [`${p}Semi-Final`, `${sp}SF`]
  if (matches === 4) return [`${p}Quarter-Final`, `${sp}QF`]
  return [`${p}Round of ${matches * 2}`, `${sp}R${matches * 2}`]
}

const slotOf = (i: number): Slot => (i % 2 === 1 ? 1 : 2) // i is 1-based
const mkey = (draw: string, round: number, index: number) => `${draw}:${round}:${index}`

function blankMatch(draw: string, round: number, index: number): PlanMatch {
  return { key: mkey(draw, round, index), draw_key: draw, round, index, p1: null, p2: null,
    feed_key: null, feed_slot: null, loser_key: null, loser_slot: null, is_bye: false }
}

function needTwo(n: number) {
  if (n < 2) throw new Error('At least 2 competitors are needed for a draw')
}

/**
 * Marks every match that can only ever get one player (or none) as a bye. Works out,
 * in round order, which slots can be filled: by an entry, by the winner of a match that
 * has a player, or by the loser of a real two-player match.
 */
function markByes(matches: PlanMatch[], order: (m: PlanMatch) => number) {
  const sorted = [...matches].sort((a, b) => order(a) - order(b))
  const feeders = new Map<string, { winner: number; loser: number }>()
  for (const m of matches) feeders.set(m.key, { winner: 0, loser: 0 })
  for (const m of sorted) {
    const f = feeders.get(m.key)!
    const n = Number(m.p1 != null) + Number(m.p2 != null) + f.winner + f.loser
    m.is_bye = n < 2
    if (m.feed_key && n >= 1) feeders.get(m.feed_key)!.winner++
    if (m.loser_key && n === 2) feeders.get(m.loser_key)!.loser++
  }
}

// ---------------------------------------------------------------- single elimination
export function singleElimination(entries: EntryInput[], type: DrawType = 'single_elimination', rng: Rng = Math.random): DrawPlan {
  needTwo(entries.length)
  const seeds = seedOrder(entries, rng)
  const n = seeds.length
  const size = nextPow2(n)
  const rounds = Math.log2(size)
  const D = 'main'
  const names: string[] = []
  const shorts: string[] = []
  const mpr: number[] = []
  const matches: PlanMatch[] = []
  for (let r = 1; r <= rounds; r++) {
    const count = size >> r
    const [name, short] = roundLabel(count)
    names.push(name); shorts.push(short); mpr.push(count)
    for (let i = 1; i <= count; i++) {
      const m = blankMatch(D, r, i)
      if (r < rounds) { m.feed_key = mkey(D, r + 1, Math.ceil(i / 2)); m.feed_slot = slotOf(i) }
      matches.push(m)
    }
  }
  const order = bracketSeeds(size)
  for (let i = 1; i <= size / 2; i++) {
    const m = matches[i - 1]
    const a = order[2 * i - 2]
    const b = order[2 * i - 1]
    m.p1 = a <= n ? seeds[a - 1].id : null
    m.p2 = b <= n ? seeds[b - 1].id : null
  }
  markByes(matches, (m) => m.round * 1000 + m.index)
  return {
    draws: [{ key: D, draw_type: type, role: 'main', round_names: names, short_names: shorts, matches_per_round: mpr, byes: size - n }],
    matches,
    kata: [],
  }
}

// ---------------------------------------------------------------- double elimination
/**
 * Winners draw (with a Grand Final as its last round) and a losers draw. Losers of the
 * winners draw drop into the losers draw in reverse order to avoid early rematches.
 * Fewer than 3 competitors get a plain single elimination.
 */
export function doubleElimination(entries: EntryInput[], rng: Rng = Math.random): DrawPlan {
  needTwo(entries.length)
  if (entries.length < 3) return singleElimination(entries, 'single_elimination', rng)
  const seeds = seedOrder(entries, rng)
  const n = seeds.length
  const size = nextPow2(n)
  const k = Math.log2(size)
  const W = 'main'
  const L = 'loser'
  const matches: PlanMatch[] = []
  const get = (d: string, r: number, i: number) => matches.find((m) => m.key === mkey(d, r, i))!

  // winners draw: rounds 1..k, then the Grand Final
  const wNames: string[] = []
  const wShorts: string[] = []
  const wMpr: number[] = []
  for (let r = 1; r <= k; r++) {
    const count = size >> r
    const [name, short] = count <= 4 ? roundLabel(count, 'Winners') : [`Winners Round ${r}`, `W${r}`]
    wNames.push(name); wShorts.push(short); wMpr.push(count)
    for (let i = 1; i <= count; i++) matches.push(blankMatch(W, r, i))
  }
  wNames.push('Grand Final'); wShorts.push('GF'); wMpr.push(1)
  matches.push(blankMatch(W, k + 1, 1))

  // losers draw: 2(k-1) rounds; odd rounds pair up survivors, even rounds take the drop-ins
  const lRounds = 2 * (k - 1)
  const lNames: string[] = []
  const lShorts: string[] = []
  const lMpr: number[] = []
  for (let j = 1; j <= lRounds; j++) {
    const count = size >> (Math.floor((j + 1) / 2) + 1)
    const [name, short] =
      j === lRounds ? ['Losers Final', 'LF'] : j === lRounds - 1 ? ['Losers Semi-Final', 'LSF'] : [`Losers Round ${j}`, `L${j}`]
    lNames.push(name); lShorts.push(short); lMpr.push(count)
    for (let i = 1; i <= count; i++) matches.push(blankMatch(L, j, i))
  }

  // winners links
  for (let r = 1; r <= k; r++) {
    const count = size >> r
    for (let i = 1; i <= count; i++) {
      const m = get(W, r, i)
      if (r < k) { m.feed_key = mkey(W, r + 1, Math.ceil(i / 2)); m.feed_slot = slotOf(i) } else { m.feed_key = mkey(W, k + 1, 1); m.feed_slot = 1 }
      if (r === 1) { m.loser_key = mkey(L, 1, Math.ceil(i / 2)); m.loser_slot = slotOf(i) } else { m.loser_key = mkey(L, 2 * (r - 1), count + 1 - i); m.loser_slot = 2 }
    }
  }
  // losers links
  for (let j = 1; j <= lRounds; j++) {
    const count = lMpr[j - 1]
    for (let i = 1; i <= count; i++) {
      const m = get(L, j, i)
      if (j === lRounds) { m.feed_key = mkey(W, k + 1, 1); m.feed_slot = 2 }
      else if (j % 2 === 1) { m.feed_key = mkey(L, j + 1, i); m.feed_slot = 1 }
      else { m.feed_key = mkey(L, j + 1, Math.ceil(i / 2)); m.feed_slot = slotOf(i) }
    }
  }
  // players
  const order = bracketSeeds(size)
  for (let i = 1; i <= size / 2; i++) {
    const m = get(W, 1, i)
    const a = order[2 * i - 2]
    const b = order[2 * i - 1]
    m.p1 = a <= n ? seeds[a - 1].id : null
    m.p2 = b <= n ? seeds[b - 1].id : null
  }
  // Topological order: winners round r = 2r; losers round j after the winners round it takes drop-ins from.
  const lOrder = (j: number) => (j % 2 === 0 ? j + 3 : j === 1 ? 3 : j + 2.5)
  markByes(matches, (m) => (m.draw_key === W ? (m.round === k + 1 ? 1e6 : 2 * m.round) : lOrder(m.round)))

  return {
    draws: [
      { key: W, draw_type: 'double_elimination', role: 'main', round_names: wNames, short_names: wShorts, matches_per_round: wMpr, byes: size - n },
      { key: L, draw_type: 'double_elimination', role: 'loser', parent_key: W, round_names: lNames, short_names: lShorts, matches_per_round: lMpr, byes: 0 },
    ],
    matches,
    kata: [],
  }
}

// ---------------------------------------------------------------- round robin
/** Everyone fights everyone (circle method). With an odd number, one competitor rests each round. */
export function roundRobin(entries: EntryInput[], rng: Rng = Math.random): DrawPlan {
  needTwo(entries.length)
  const list: (string | null)[] = shuffle(entries, rng).map((e) => e.id)
  if (list.length % 2) list.push(null)
  const n = list.length
  const D = 'main'
  const names: string[] = []
  const shorts: string[] = []
  const mpr: number[] = []
  const matches: PlanMatch[] = []
  let lst = list
  for (let r = 1; r < n; r++) {
    names.push(`Round ${r}`); shorts.push(`R${r}`)
    let idx = 0
    for (let i = 0; i < n / 2; i++) {
      const a = lst[i]
      const b = lst[n - 1 - i]
      if (a && b) matches.push({ ...blankMatch(D, r, ++idx), p1: a, p2: b })
    }
    mpr.push(idx)
    lst = [lst[0], lst[n - 1], ...lst.slice(1, n - 1)]
  }
  return {
    draws: [{ key: D, draw_type: 'round_robin', role: 'main', round_names: names, short_names: shorts, matches_per_round: mpr, byes: 0 }],
    matches,
    kata: [],
  }
}

// ---------------------------------------------------------------- kata
/** One judged round with every competitor in random order; the top 8 go on to the Super 8. */
export function kataRound(entries: EntryInput[], type: DrawType, rng: Rng = Math.random): DrawPlan {
  if (!entries.length) throw new Error('No competitors entered')
  const D = 'main'
  return {
    draws: [{ key: D, draw_type: type, role: 'main', round_names: ['Round 1'], short_names: ['R1'], matches_per_round: [entries.length], byes: 0 }],
    matches: [],
    kata: shuffle(entries, rng).map((e, i) => ({ draw_key: D, entry_id: e.id, performance_no: i + 1, round_name: 'Round 1' })),
  }
}

// ---------------------------------------------------------------- whole event
export function buildEventPlan(
  event: { kind: 'kumite' | 'kata' },
  drawType: DrawType,
  entries: EntryInput[],
  rng: Rng = Math.random,
): DrawPlan {
  if (event.kind === 'kata') return kataRound(entries, drawType, rng)
  switch (drawType) {
    case 'round_robin': return roundRobin(entries, rng)
    case 'double_elimination': return doubleElimination(entries, rng)
    default: return singleElimination(entries, drawType, rng)
  }
}

// ---------------------------------------------------------------- repechage
export interface PlayedMatch {
  round_number: number
  round_name: string
  player1_entry_id: string | null
  player2_entry_id: string | null
  winner_entry_id: string | null
  is_bye: boolean
}

/** Everyone the finalist beat before the final, earliest first. */
export function beatenBy(finalist: string, matches: PlayedMatch[]): string[] {
  return matches
    .filter((m) => m.winner_entry_id === finalist && !m.is_bye && m.round_name !== 'Final')
    .sort((a, b) => a.round_number - b.round_number)
    .map((m) => (m.player1_entry_id === finalist ? m.player2_entry_id : m.player1_entry_id))
    .filter((x): x is string => !!x)
}

/**
 * Repechage for one finalist: the competitors they beat fight a ladder (first loser vs
 * second, winner vs third, ...) and the last winner takes a bronze. A lone loser gets
 * the bronze without fighting (a bye).
 */
export function repechageDraw(mainDrawId: string, role: 'repechage_1' | 'repechage_2', losers: string[]): DrawPlan | null {
  if (!losers.length) return null
  const D = role
  if (losers.length === 1) {
    return {
      draws: [{ key: D, draw_type: 'single_elimination_repechage', role, parent_id: mainDrawId, round_names: ['Bronze Medal Match'], short_names: ['B'], matches_per_round: [1], byes: 1 }],
      matches: [{ ...blankMatch(D, 1, 1), p1: losers[0], is_bye: true }],
      kata: [],
    }
  }
  const k = losers.length
  const names: string[] = []
  const shorts: string[] = []
  const matches: PlanMatch[] = []
  for (let i = 1; i < k; i++) {
    names.push(i === k - 1 ? 'Bronze Medal Match' : `Repechage Round ${i}`)
    shorts.push(i === k - 1 ? 'B' : `R${i}`)
    const m = blankMatch(D, i, 1)
    m.p1 = i === 1 ? losers[0] : null
    m.p2 = losers[i]
    if (i < k - 1) { m.feed_key = mkey(D, i + 1, 1); m.feed_slot = 1 }
    matches.push(m)
  }
  return {
    draws: [{ key: D, draw_type: 'single_elimination_repechage', role, parent_id: mainDrawId, round_names: names, short_names: shorts, matches_per_round: names.map(() => 1), byes: 0 }],
    matches,
    kata: [],
  }
}

export function mergePlans(plans: (DrawPlan | null)[]): DrawPlan {
  const out: DrawPlan = { draws: [], matches: [], kata: [] }
  for (const p of plans) if (p) { out.draws.push(...p.draws); out.matches.push(...p.matches); out.kata.push(...p.kata) }
  return out
}

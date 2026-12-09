import { useQuery } from '@tanstack/react-query'
import { Badge, Modal } from '@/components/ui'
import {
  DECIDED_BY_LABEL, boutsOf, kataRanking, roundRobinStandings,
  type Competitor, type EventDrawData, type KataPerformance, type Match, type Medals,
} from '@/lib/draws'
import { supabase, unwrap } from '@/lib/supabase'
import { MatchCard } from './Bracket'

const nameOf = (c: Map<string, Competitor>, id?: string | null) => (id ? c.get(id)?.display_name ?? 'Unknown' : '—')
const dojoOf = (c: Map<string, Competitor>, id?: string | null) => (id ? c.get(id)?.dojo_name ?? '' : '')

// ---------------------------------------------------------------- podium
export function Podium({ medals, competitors }: { medals: Medals; competitors: Map<string, Competitor> }) {
  const rows: [string, string, string | null | undefined][] = [
    ['🥇', 'Gold', medals.gold],
    ['🥈', 'Silver', medals.silver],
    ...medals.bronze.map((b) => ['🥉', 'Bronze', b] as [string, string, string]),
  ]
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {rows.map(([icon, label, id], i) => (
        <div key={i} className="flex items-center gap-3 rounded-xl border border-gray-200 bg-white p-3">
          <span className="text-2xl">{icon}</span>
          <div className="min-w-0">
            <p className="text-xs text-gray-500">{label}</p>
            <p className="truncate font-semibold">{nameOf(competitors, id)}</p>
            <p className="truncate text-xs text-gray-400">{dojoOf(competitors, id)}</p>
          </div>
        </div>
      ))}
    </div>
  )
}

// ---------------------------------------------------------------- round robin
export function RoundRobin({ data, onOpen }: { data: EventDrawData; onOpen: (m: Match) => void }) {
  const top = data.matches.filter((m) => !m.parent_match_id)
  const ids = [...new Set(top.flatMap((m) => [m.player1_entry_id, m.player2_entry_id]).filter(Boolean))] as string[]
  const standings = roundRobinStandings(ids, top)
  const rounds = [...data.rounds].sort((a, b) => a.round_number - b.round_number)
  const result = (a: string, b: string) => top.find((m) => (m.player1_entry_id === a && m.player2_entry_id === b) || (m.player1_entry_id === b && m.player2_entry_id === a))

  return (
    <div className="space-y-8">
      <section>
        <h3 className="mb-3 font-semibold">Standings</h3>
        <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white">
          <table className="min-w-full text-sm">
            <thead className="bg-gray-50 text-left text-xs font-semibold text-gray-500 uppercase">
              <tr>
                <th className="px-3 py-2">#</th><th className="px-3 py-2">Competitor</th>
                <th className="px-3 py-2 text-center">P</th><th className="px-3 py-2 text-center">W</th><th className="px-3 py-2 text-center">L</th>
                <th className="px-3 py-2 text-center">For</th><th className="px-3 py-2 text-center">Against</th><th className="px-3 py-2 text-center">Pts</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {standings.map((s, i) => (
                <tr key={s.entry_id} className={i < 3 && s.played ? 'bg-green-50/40' : ''}>
                  <td className="px-3 py-2 font-medium text-gray-500">{i + 1}</td>
                  <td className="px-3 py-2"><p className="font-medium">{nameOf(data.competitors, s.entry_id)}</p><p className="text-xs text-gray-400">{dojoOf(data.competitors, s.entry_id)}</p></td>
                  <td className="px-3 py-2 text-center tabular-nums">{s.played}</td>
                  <td className="px-3 py-2 text-center tabular-nums">{s.won}</td>
                  <td className="px-3 py-2 text-center tabular-nums">{s.lost}</td>
                  <td className="px-3 py-2 text-center tabular-nums">{s.scored}</td>
                  <td className="px-3 py-2 text-center tabular-nums">{s.conceded}</td>
                  <td className="px-3 py-2 text-center font-semibold tabular-nums">{s.points}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <h3 className="mb-3 font-semibold">Results grid</h3>
        <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white">
          <table className="text-xs">
            <thead>
              <tr>
                <th className="sticky left-0 bg-white px-3 py-2" />
                {ids.map((id) => <th key={id} className="max-w-24 truncate px-2 py-2 font-medium text-gray-500" title={nameOf(data.competitors, id)}>{nameOf(data.competitors, id).split(' ')[0]}</th>)}
              </tr>
            </thead>
            <tbody>
              {ids.map((a) => (
                <tr key={a} className="border-t border-gray-100">
                  <th className="sticky left-0 bg-white px-3 py-2 text-left font-medium whitespace-nowrap">{nameOf(data.competitors, a)}</th>
                  {ids.map((b) => {
                    if (a === b) return <td key={b} className="bg-gray-100" />
                    const m = result(a, b)
                    if (!m || m.status !== 'completed') return <td key={b} className="px-2 py-2 text-center text-gray-300">·</td>
                    const team = m.team1_points + m.team2_points > 0
                    const mine = m.player1_entry_id === a ? (team ? m.team1_points : m.p1_score) : (team ? m.team2_points : m.p2_score)
                    const theirs = m.player1_entry_id === a ? (team ? m.team2_points : m.p2_score) : (team ? m.team1_points : m.p1_score)
                    const w = m.winner_entry_id === a
                    return (
                      <td key={b} className="px-1 py-1 text-center">
                        <button onClick={() => onOpen(m)} className={`rounded px-2 py-1 tabular-nums ${w ? 'bg-green-100 font-semibold text-green-800' : 'bg-red-50 text-red-700'}`}>
                          {w ? 'W' : 'L'} {mine}–{theirs}
                        </button>
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <h3 className="mb-3 font-semibold">Matches</h3>
        <div className="grid gap-6 md:grid-cols-2 xl:grid-cols-3">
          {rounds.map((r) => (
            <div key={r.id}>
              <p className="mb-2 text-xs font-semibold tracking-wide text-gray-500 uppercase">{r.name}</p>
              <div className="space-y-2">
                {top.filter((m) => m.round_id === r.id).sort((a, b) => a.match_index - b.match_index).map((m) => (
                  <MatchCard key={m.id} m={m} competitors={data.competitors} onOpen={onOpen} />
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  )
}

// ---------------------------------------------------------------- kata
export function KataRound({ title, perfs, competitors, qualify }: {
  title: string; perfs: KataPerformance[]; competitors: Map<string, Competitor>; qualify?: number
}) {
  const ranked = kataRanking(perfs)
  const judged = perfs.filter((p) => p.status === 'completed').length
  const mark = (p: KataPerformance, v: number | null, k: number) => {
    if (v == null) return <span className="text-gray-300">–</span>
    const marks = [p.judge1, p.judge2, p.judge3, p.judge4, p.judge5]
    const struck = (Number(v) === Number(p.highest) && marks.findIndex((x) => Number(x) === Number(p.highest)) === k) ||
      (Number(v) === Number(p.lowest) && marks.findIndex((x) => Number(x) === Number(p.lowest)) === k)
    return <span className={struck ? 'text-gray-400 line-through' : ''}>{Number(v).toFixed(1)}</span>
  }
  return (
    <section>
      <div className="mb-3 flex items-center gap-2">
        <h3 className="font-semibold">{title}</h3>
        <Badge tone={judged === perfs.length ? 'green' : 'amber'}>{judged}/{perfs.length} judged</Badge>
        {qualify ? <span className="text-xs text-gray-500">Top {qualify} go through</span> : null}
      </div>
      <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white">
        <table className="min-w-full text-sm">
          <thead className="bg-gray-50 text-left text-xs font-semibold text-gray-500 uppercase">
            <tr>
              <th className="px-3 py-2">Rank</th><th className="px-3 py-2">Competitor</th>
              {[1, 2, 3, 4, 5].map((j) => <th key={j} className="px-2 py-2 text-center">J{j}</th>)}
              <th className="px-3 py-2 text-right">Total</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {ranked.map((p) => (
              <tr key={p.id} className={qualify && p.rank != null && p.rank <= qualify ? 'bg-green-50/40' : ''}>
                <td className="px-3 py-2 font-semibold text-gray-600">{p.is_disqualified ? 'DQ' : p.rank ?? <span className="font-normal text-gray-400">#{p.performance_no}</span>}</td>
                <td className="px-3 py-2"><p className="font-medium">{nameOf(competitors, p.entry_id)}</p><p className="text-xs text-gray-400">{dojoOf(competitors, p.entry_id)}</p></td>
                {[p.judge1, p.judge2, p.judge3, p.judge4, p.judge5].map((v, k) => <td key={k} className="px-2 py-2 text-center tabular-nums">{mark(p, v, k)}</td>)}
                <td className="px-3 py-2 text-right font-semibold tabular-nums">{p.total != null ? Number(p.total).toFixed(1) : <span className="font-normal text-gray-400">Waiting</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-gray-500">The highest and lowest marks (struck through) are dropped; the total is the sum of the other three.</p>
    </section>
  )
}

// ---------------------------------------------------------------- match detail
interface ScoreRow { id: number; entry_id: string; marks: number; strike_type_id: number | null; created_at: string }

export function MatchModal({ match, data, onClose }: { match: Match | null; data: EventDrawData; onClose: () => void }) {
  const { data: detail } = useQuery({
    queryKey: ['match-scores', match?.id],
    enabled: !!match,
    queryFn: async () => {
      const [scores, strikes] = await Promise.all([
        supabase.from('match_scores').select('id, entry_id, marks, strike_type_id, created_at').eq('match_id', match!.id).order('id').then(unwrap),
        supabase.from('strike_types').select('id, name').then(unwrap),
      ])
      return { scores: scores as ScoreRow[], strikes: new Map((strikes as { id: number; name: string }[]).map((s) => [s.id, s.name])) }
    },
  })
  if (!match) return null
  const c = data.competitors
  const bouts = boutsOf(match.id, data.matches)
  const team = bouts.length > 0 || match.team1_points + match.team2_points > 0
  const side = (id: string | null, score: number, fouls: string[], tone: 'aka' | 'ao') => (
    <div className={`flex-1 rounded-xl p-4 text-white ${tone === 'aka' ? 'bg-red-600' : 'bg-blue-600'} ${match.winner_entry_id && match.winner_entry_id !== id ? 'opacity-60' : ''}`}>
      <p className="text-xs font-semibold opacity-80">{tone === 'aka' ? 'AKA' : 'AO'}</p>
      <p className="mt-1 truncate text-lg font-semibold">{nameOf(c, id)}</p>
      <p className="truncate text-xs opacity-80">{dojoOf(c, id)}</p>
      <p className="mt-3 text-4xl font-bold tabular-nums">{score}</p>
      <div className="mt-2 flex min-h-5 gap-1">{fouls.map((f, i) => <span key={i} className="rounded bg-white/25 px-1.5 text-xs font-semibold">{f}</span>)}</div>
      {match.senshu_entry_id === id && id && <p className="mt-1 text-xs font-semibold">Senshu</p>}
    </div>
  )
  return (
    <Modal open onClose={onClose} title={match.is_bye ? 'Bye' : 'Match'} wide>
      <div className="flex gap-3">
        {side(match.player1_entry_id, team ? match.team1_points : match.p1_score, match.p1_fouls, 'aka')}
        {side(match.player2_entry_id, team ? match.team2_points : match.p2_score, match.p2_fouls, 'ao')}
      </div>
      <p className="mt-3 text-sm text-gray-600">
        {match.status === 'completed'
          ? <>Winner: <b>{nameOf(c, match.winner_entry_id)}</b>{match.decided_by && ` · ${DECIDED_BY_LABEL[match.decided_by] ?? match.decided_by}`}</>
          : match.status === 'ongoing' ? 'In progress' : 'Not fought yet'}
      </p>

      {bouts.length > 0 && (
        <div className="mt-4">
          <p className="mb-2 text-sm font-semibold">Bouts</p>
          <div className="space-y-2">
            {bouts.map((b, i) => (
              <div key={b.id} className="flex items-center justify-between rounded-lg border border-gray-200 px-3 py-2 text-sm">
                <span className="text-gray-500">Bout {i + 1}</span>
                <span className={b.winner_entry_id === match.player1_entry_id ? 'font-semibold text-red-600' : ''}>{b.p1_score}</span>
                <span className="text-gray-400">–</span>
                <span className={b.winner_entry_id === match.player2_entry_id ? 'font-semibold text-blue-600' : ''}>{b.p2_score}</span>
                <span className="text-xs text-gray-500">{b.decided_by ? DECIDED_BY_LABEL[b.decided_by] ?? b.decided_by : ''}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {!team && detail && detail.scores.length > 0 && (
        <div className="mt-4">
          <p className="mb-2 text-sm font-semibold">Scoring</p>
          <ol className="space-y-1 text-sm">
            {detail.scores.map((s) => {
              const aka = s.entry_id === match.player1_entry_id
              return (
                <li key={s.id} className={`flex items-center gap-2 ${aka ? '' : 'flex-row-reverse text-right'}`}>
                  <span className={`rounded px-1.5 text-xs font-semibold text-white ${aka ? 'bg-red-500' : 'bg-blue-500'}`}>{s.marks > 0 ? `+${s.marks}` : s.marks}</span>
                  <span className="text-gray-700">{s.strike_type_id ? detail.strikes.get(s.strike_type_id) : 'Correction'}</span>
                </li>
              )
            })}
          </ol>
        </div>
      )}
    </Modal>
  )
}

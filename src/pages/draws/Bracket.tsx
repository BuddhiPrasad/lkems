import type { BracketColumn, Competitor, Match } from '@/lib/draws'

const SLOT = 92 // px of height per first-round match

export function Bracket({ columns, competitors, onOpen }: {
  columns: BracketColumn[]
  competitors: Map<string, Competitor>
  onOpen: (m: Match) => void
}) {
  if (!columns.length) return null
  const tallest = Math.max(...columns.map((c) => c.matches.length), 1)
  return (
    <div className="overflow-x-auto pb-2">
      <div className="inline-block min-w-full">
        <div className="flex">
          {columns.map((c) => (
            <div key={c.round.id} className="w-72 shrink-0 px-4 pb-3">
              <p className="text-xs font-semibold tracking-wide text-gray-500 uppercase">{c.round.name}</p>
            </div>
          ))}
        </div>
        <div className="flex" style={{ height: tallest * SLOT }}>
          {columns.map((col, ci) => {
            const next = columns[ci + 1]
            const size = next && next.matches.length ? Math.max(1, Math.round(col.matches.length / next.matches.length)) : 1
            const groups: Match[][] = []
            for (let i = 0; i < col.matches.length; i += size) groups.push(col.matches.slice(i, i + size))
            return (
              <div key={col.round.id} className="flex w-72 shrink-0 flex-col">
                {groups.map((g, gi) => (
                  <div key={gi} className="relative flex flex-1 flex-col">
                    {g.map((m) => (
                      <div key={m.id} className="relative flex flex-1 items-center px-4">
                        {ci > 0 && <span className="absolute top-1/2 left-0 w-4 border-t-2 border-gray-300" />}
                        <MatchCard m={m} competitors={competitors} onOpen={onOpen} />
                      </div>
                    ))}
                    {next && g.length === 2 && (
                      <span className="pointer-events-none absolute top-1/4 right-0 bottom-1/4 w-4 rounded-r-md border-y-2 border-r-2 border-gray-300" />
                    )}
                    {next && g.length === 1 && <span className="absolute top-1/2 right-0 w-4 border-t-2 border-gray-300" />}
                  </div>
                ))}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}

export function MatchCard({ m, competitors, onOpen }: { m: Match; competitors: Map<string, Competitor>; onOpen: (m: Match) => void }) {
  const team = m.team1_points + m.team2_points > 0
  const live = m.status === 'ongoing'
  return (
    <button
      type="button"
      onClick={() => onOpen(m)}
      className={`relative w-full overflow-hidden rounded-lg border bg-white text-left text-sm shadow-xs transition hover:border-brand-200 hover:shadow ${
        live ? 'border-red-300 ring-2 ring-red-100' : 'border-gray-200'
      }`}
    >
      {live && <span className="absolute top-0 right-0 rounded-bl bg-red-500 px-1.5 text-[10px] font-bold text-white">LIVE</span>}
      <PlayerRow
        entry={m.player1_entry_id}
        competitors={competitors}
        score={team ? m.team1_points : m.p1_score}
        showScore={m.status !== 'pending' && !m.is_bye}
        winner={!!m.winner_entry_id && m.winner_entry_id === m.player1_entry_id}
        decided={!!m.winner_entry_id}
        senshu={!!m.senshu_entry_id && m.senshu_entry_id === m.player1_entry_id}
        tone="aka"
      />
      <div className="border-t border-gray-100" />
      {m.is_bye && !m.player2_entry_id ? (
        <div className="flex h-9 items-center gap-2 px-2 text-xs text-gray-400 italic"><span className="h-5 w-1 rounded bg-blue-200" />Bye</div>
      ) : (
        <PlayerRow
          entry={m.player2_entry_id}
          competitors={competitors}
          score={team ? m.team2_points : m.p2_score}
          showScore={m.status !== 'pending' && !m.is_bye}
          winner={!!m.winner_entry_id && m.winner_entry_id === m.player2_entry_id}
          decided={!!m.winner_entry_id}
          senshu={!!m.senshu_entry_id && m.senshu_entry_id === m.player2_entry_id}
          tone="ao"
        />
      )}
    </button>
  )
}

function PlayerRow({ entry, competitors, score, showScore, winner, decided, senshu, tone }: {
  entry: string | null; competitors: Map<string, Competitor>; score: number; showScore: boolean
  winner: boolean; decided: boolean; senshu: boolean; tone: 'aka' | 'ao'
}) {
  const c = entry ? competitors.get(entry) : undefined
  return (
    <div className={`flex h-9 items-center gap-2 px-2 ${winner ? 'bg-green-50' : ''}`}>
      <span className={`h-5 w-1 shrink-0 rounded ${tone === 'aka' ? 'bg-red-500' : 'bg-blue-500'}`} />
      <div className="min-w-0 flex-1 leading-tight">
        {c ? (
          <>
            <p className={`truncate ${winner ? 'font-semibold text-ink' : decided ? 'text-gray-400' : 'text-gray-800'}`}>
              {c.display_name}
              {senshu && <span title="Senshu (first score)" className="ml-1 text-[10px] font-bold text-amber-600">S</span>}
            </p>
            <p className="truncate text-[11px] text-gray-400">{c.dojo_name}</p>
          </>
        ) : (
          <p className="text-xs text-gray-400 italic">To be decided</p>
        )}
      </div>
      {showScore && c && <span className={`w-6 text-right tabular-nums ${winner ? 'font-semibold' : 'text-gray-500'}`}>{score}</span>}
    </div>
  )
}

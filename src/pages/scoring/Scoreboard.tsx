// Big-screen scoreboards: one match, or whatever is live on a mat.
import { useQuery } from '@tanstack/react-query'
import { useParams } from 'react-router-dom'
import { DECIDED_BY_LABEL } from '@/lib/draws'
import { fmtClock, useClock } from '@/lib/scoring'
import { supabase, unwrap } from '@/lib/supabase'
import type { Row } from '@/lib/types'
import { dojoOf, nameOf, useLiveMatch } from './useLiveMatch'

export function MatchScoreboardPage() {
  const { matchId } = useParams<{ matchId: string }>()
  return <Board matchId={matchId} />
}

/** Follows the live (or most recent) match on a mat; checks for a new one every few seconds. */
export function MatScoreboardPage() {
  const { matId } = useParams<{ matId: string }>()
  const { data } = useQuery({
    queryKey: ['mat-current', matId],
    refetchInterval: 4000,
    queryFn: async () => {
      const mat = unwrap(await supabase.from('mats').select('id, name').eq('id', matId!).single()) as Row
      const events = unwrap(await supabase.from('events').select('id').eq('mat_id', matId!)) as Row[]
      if (!events.length) return { mat, matchId: null }
      const ids = events.map((e) => e.id)
      const live = unwrap(await supabase.from('matches').select('id').in('event_id', ids).eq('status', 'ongoing').order('started_at', { ascending: false }).limit(1)) as Row[]
      const last = live[0] ?? (unwrap(await supabase.from('matches').select('id').in('event_id', ids).eq('status', 'completed').eq('is_bye', false).order('completed_at', { ascending: false }).limit(1)) as Row[])[0]
      return { mat, matchId: (last?.id as string) ?? null }
    },
  })
  if (!data) return <div className="min-h-screen bg-black" />
  if (!data.matchId) return <Idle text={`${data.mat.name}: waiting for the next match`} />
  return <Board matchId={data.matchId} />
}

function Idle({ text }: { text: string }) {
  return <div className="flex min-h-screen items-center justify-center bg-black text-3xl text-gray-400">{text}</div>
}

function Board({ matchId }: { matchId?: string }) {
  const { data } = useLiveMatch(matchId)
  const remaining = useClock(data?.match)
  if (!data) return <div className="min-h-screen bg-black" />
  const { match: m, competitors: c } = data
  const team = !data.event.is_solo && !m.parent_match_id
  const half = (slot: 1 | 2) => {
    const id = slot === 1 ? m.player1_entry_id : m.player2_entry_id
    const score = team ? (slot === 1 ? data.bouts.filter((b) => b.winner_entry_id === m.player1_entry_id).length : data.bouts.filter((b) => b.winner_entry_id === m.player2_entry_id).length) : slot === 1 ? m.p1_score : m.p2_score
    const fouls = slot === 1 ? m.p1_fouls : m.p2_fouls
    const winner = m.winner_entry_id && m.winner_entry_id === id
    return (
      <div className={`flex flex-1 flex-col justify-between p-[3vw] ${slot === 1 ? 'bg-red-700' : 'bg-blue-700'} ${m.winner_entry_id && !winner ? 'opacity-50' : ''}`}>
        <div>
          <p className="text-[2vw] font-bold tracking-widest opacity-80">{slot === 1 ? 'AKA' : 'AO'}</p>
          <p className="truncate text-[4vw] leading-tight font-semibold">{nameOf(c, id)}</p>
          <p className="truncate text-[1.8vw] opacity-80">{dojoOf(c, id)}</p>
        </div>
        <p className="text-center text-[18vw] leading-none font-bold tabular-nums">{score}</p>
        <div className="flex min-h-[4vw] items-center gap-[1vw]">
          {m.senshu_entry_id === id && id && <span className="rounded-full bg-amber-400 px-[1.5vw] py-[0.3vw] text-[1.6vw] font-bold text-amber-950">SENSHU</span>}
          {fouls.map((f, i) => <span key={i} className="rounded bg-white/25 px-[1vw] text-[1.8vw] font-bold">{f}</span>)}
          {winner && <span className="ml-auto text-[2.5vw] font-bold">WINNER</span>}
        </div>
      </div>
    )
  }
  return (
    <div className="flex min-h-screen flex-col bg-black text-white">
      <div className="flex items-center justify-between px-[3vw] py-[1.5vw] text-[1.6vw]">
        <span className="truncate">{data.event.name} · {data.round.name}{data.parent ? ' · Bout' : ''}</span>
        <span className="text-gray-400">{data.event.mat?.name}</span>
      </div>
      <div className="flex flex-1">
        {half(1)}
        {half(2)}
      </div>
      <div className="flex items-center justify-center gap-[3vw] py-[1.5vw]">
        {m.status === 'completed' ? (
          <p className="text-[3vw] font-semibold">{nameOf(c, m.winner_entry_id)} wins{m.decided_by ? ` · ${DECIDED_BY_LABEL[m.decided_by] ?? m.decided_by}` : ''}</p>
        ) : (
          <p className={`font-mono text-[8vw] leading-none font-bold tabular-nums ${remaining <= 15_000 && m.status === 'ongoing' ? 'text-red-400' : ''}`}>{fmtClock(remaining)}</p>
        )}
      </div>
    </div>
  )
}

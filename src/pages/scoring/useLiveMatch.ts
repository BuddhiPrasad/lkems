import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import type { Competitor, Match } from '@/lib/draws'
import { supabase, unwrap } from '@/lib/supabase'
import type { Row } from '@/lib/types'

export interface LiveMatch {
  match: Match
  event: Row
  round: Row
  competitors: Map<string, Competitor>
  bouts: Match[]
  parent: Match | null
  scores: { id: number; entry_id: string; marks: number; strike_type_id: number | null }[]
}

/** One match with everything a scoring or scoreboard screen needs, kept live over Realtime. */
export function useLiveMatch(matchId: string | undefined) {
  const qc = useQueryClient()
  const key = ['live-match', matchId]
  const q = useQuery({
    queryKey: key,
    enabled: !!matchId,
    queryFn: async (): Promise<LiveMatch> => {
      const match = unwrap(await supabase.from('matches').select('*').eq('id', matchId!).single()) as Match
      const [event, round, comps, bouts, scores, parent] = await Promise.all([
        supabase.from('events').select('id, name, kind, is_solo, tournament_id, time_per_fight_sec, mat_id, mat:mats(name), tournament:tournaments(name)').eq('id', match.event_id).single().then(unwrap),
        supabase.from('rounds').select('id, name, round_number').eq('id', match.round_id).single().then(unwrap),
        supabase.from('public_competitors').select('*').eq('event_id', match.event_id).then(unwrap),
        supabase.from('matches').select('*').eq('parent_match_id', match.id).order('match_index').then(unwrap),
        supabase.from('match_scores').select('id, entry_id, marks, strike_type_id').eq('match_id', match.id).order('id').then(unwrap),
        match.parent_match_id
          ? supabase.from('matches').select('*').eq('id', match.parent_match_id).single().then(unwrap)
          : Promise.resolve(null),
      ])
      return {
        match,
        event: event as Row,
        round: round as Row,
        competitors: new Map((comps as Competitor[]).map((c) => [c.entry_id, c])),
        bouts: bouts as Match[],
        parent: parent as Match | null,
        scores: scores as LiveMatch['scores'],
      }
    },
  })

  useEffect(() => {
    if (!matchId) return
    const refresh = () => qc.invalidateQueries({ queryKey: key })
    const ch = supabase
      .channel(`match-${matchId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'matches', filter: `id=eq.${matchId}` }, refresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'matches', filter: `parent_match_id=eq.${matchId}` }, refresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'match_scores', filter: `match_id=eq.${matchId}` }, refresh)
      .subscribe()
    return () => { void supabase.removeChannel(ch) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [matchId])

  return q
}

export const nameOf = (c: Map<string, Competitor>, id?: string | null) => (id ? c.get(id)?.display_name ?? 'Unknown' : 'To be decided')
export const dojoOf = (c: Map<string, Competitor>, id?: string | null) => (id ? c.get(id)?.dojo_name ?? '' : '')

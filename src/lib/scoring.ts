// Match clock and scoring actions. The clock lives on the match row
// (clock_remaining_ms + clock_started_at) so every screen shows the same time.
import { useEffect, useState } from 'react'
import type { Match } from './draws'
import { supabase, unwrap } from './supabase'

export type ClockMatch = Pick<Match, 'id'> & {
  clock_duration_ms: number | null
  clock_remaining_ms: number | null
  clock_started_at: string | null
}

let serverOffset = 0
let offsetLoaded = false
/** Learn how far this device's clock is from the server's (once per page load). */
export async function syncServerClock() {
  if (offsetLoaded) return
  const before = Date.now()
  const { data } = await supabase.rpc('server_now')
  const after = Date.now()
  if (data) serverOffset = new Date(data as string).getTime() - (before + after) / 2
  offsetLoaded = true
}
export const serverNow = () => Date.now() + serverOffset

export function remainingMs(m: ClockMatch, now = serverNow()): number {
  const base = m.clock_remaining_ms ?? m.clock_duration_ms ?? 0
  if (!m.clock_started_at) return base
  return Math.max(0, base - (now - new Date(m.clock_started_at).getTime()))
}

/** Re-renders a few times a second while the clock runs. */
export function useClock(m: ClockMatch | undefined) {
  const [, tick] = useState(0)
  useEffect(() => {
    void syncServerClock()
  }, [])
  useEffect(() => {
    if (!m?.clock_started_at) return
    const t = setInterval(() => tick((n) => n + 1), 200)
    return () => clearInterval(t)
  }, [m?.clock_started_at])
  return m ? remainingMs(m) : 0
}

export const fmtClock = (ms: number) => {
  const s = Math.ceil(ms / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

const update = async (id: string, patch: Record<string, unknown>) =>
  unwrap(await supabase.from('matches').update(patch).eq('id', id))

export const clock = {
  start: (m: ClockMatch & { started_at?: string | null }) =>
    update(m.id, {
      clock_started_at: new Date(serverNow()).toISOString(),
      clock_remaining_ms: remainingMs(m),
      status: 'ongoing',
      ...(m.started_at ? {} : { started_at: new Date(serverNow()).toISOString() }),
    }),
  pause: (m: ClockMatch) => update(m.id, { clock_remaining_ms: remainingMs(m), clock_started_at: null }),
  reset: (m: ClockMatch) => update(m.id, { clock_remaining_ms: m.clock_duration_ms, clock_started_at: null }),
  adjust: (m: ClockMatch, deltaMs: number) =>
    update(m.id, {
      clock_remaining_ms: Math.max(0, remainingMs(m) + deltaMs),
      clock_started_at: m.clock_started_at ? new Date(serverNow()).toISOString() : null,
    }),
}

export async function addScore(matchId: string, entryId: string, marks: number, strikeTypeId: number | null) {
  unwrap(await supabase.from('match_scores').insert({ match_id: matchId, entry_id: entryId, marks, strike_type_id: strikeTypeId }))
  // 8-point lead ends the match on the server.
  return unwrap(await supabase.rpc('check_points_lead', { p_match: matchId })) as string | null
}

export async function undoLastScore(matchId: string) {
  const last = unwrap(await supabase.from('match_scores').select('id').eq('match_id', matchId).order('id', { ascending: false }).limit(1)) as { id: number }[]
  if (last[0]) unwrap(await supabase.from('match_scores').delete().eq('id', last[0].id))
}

export const setFouls = (matchId: string, slot: 1 | 2, fouls: string[]) =>
  update(matchId, slot === 1 ? { p1_fouls: fouls } : { p2_fouls: fouls })

export const completeMatch = async (matchId: string, winner: string, decidedBy: string) =>
  unwrap(await supabase.rpc('complete_match', { p_match: matchId, p_winner: winner, p_decided_by: decidedBy }))

/** Time up: higher score wins, then senshu; null means the referees must decide. */
export const decideOnTime = async (matchId: string) =>
  unwrap(await supabase.rpc('decide_on_time', { p_match: matchId })) as string | null

/** Team match: start another bout between the same two teams. */
export async function addBout(parent: Match & { clock_duration_ms: number | null }, n: number) {
  unwrap(
    await supabase.from('matches').insert({
      draw_id: parent.draw_id,
      round_id: parent.round_id,
      event_id: parent.event_id,
      match_index: 100 + parent.match_index * 10 + n,
      parent_match_id: parent.id,
      player1_entry_id: parent.player1_entry_id,
      player2_entry_id: parent.player2_entry_id,
      clock_duration_ms: parent.clock_duration_ms,
      clock_remaining_ms: parent.clock_duration_ms,
    }),
  )
}

/** Team match: bouts won decide it. Returns the winner, or null on a tie. */
export async function finishTeamMatch(parent: Match, bouts: Match[]) {
  const t1 = bouts.filter((b) => b.winner_entry_id === parent.player1_entry_id).length
  const t2 = bouts.filter((b) => b.winner_entry_id === parent.player2_entry_id).length
  if (t1 === t2) return null
  await update(parent.id, { team1_points: t1, team2_points: t2 })
  const winner = t1 > t2 ? parent.player1_entry_id! : parent.player2_entry_id!
  await completeMatch(parent.id, winner, 'bouts')
  return winner
}

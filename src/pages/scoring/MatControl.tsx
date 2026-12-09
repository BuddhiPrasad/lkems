// Mat control: each mat's events and the matches ready to fight, in bracket order.
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Badge, Button, EmptyState, PageHeader, Spinner, StatusBadge } from '@/components/ui'
import type { Competitor, Match } from '@/lib/draws'
import { supabase, unwrap } from '@/lib/supabase'
import type { Row } from '@/lib/types'

export function MatControlPage() {
  const { id } = useParams<{ id: string }>()
  const qc = useQueryClient()
  const [matId, setMatId] = useState<string | 'none' | null>(null)

  const { data, isLoading } = useQuery({
    queryKey: ['mat-control', id],
    queryFn: async () => {
      const [t, mats, events, draws] = await Promise.all([
        supabase.from('tournaments').select('id, name').eq('id', id!).single().then(unwrap),
        supabase.from('mats').select('id, name, sort_order').eq('tournament_id', id!).order('sort_order').order('name').then(unwrap),
        supabase.from('events').select('id, name, kind, is_solo, status, mat_id, sort_order').eq('tournament_id', id!).order('sort_order').order('name').then(unwrap),
        supabase.from('draws').select('id, event_id, role').eq('tournament_id', id!).then(unwrap),
      ])
      const evIds = (events as Row[]).map((e) => e.id)
      const [matches, rounds, comps] = evIds.length
        ? await Promise.all([
            supabase.from('matches').select('*').in('event_id', evIds).is('parent_match_id', null).then(unwrap),
            supabase.from('rounds').select('id, draw_id, round_number, name').in('draw_id', (draws as Row[]).map((d) => d.id)).then(unwrap),
            supabase.from('public_competitors').select('*').in('event_id', evIds).then(unwrap),
          ])
        : [[], [], []]
      return {
        t: t as Row,
        mats: mats as Row[],
        events: events as Row[],
        draws: draws as Row[],
        matches: matches as Match[],
        rounds: new Map((rounds as Row[]).map((r) => [r.id, r])),
        comps: new Map((comps as Competitor[]).map((x) => [x.entry_id, x])),
      }
    },
  })

  useEffect(() => {
    const ch = supabase
      .channel(`mat-control-${id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'matches' }, () => qc.invalidateQueries({ queryKey: ['mat-control', id] }))
      .subscribe()
    return () => { void supabase.removeChannel(ch) }
  }, [id, qc])

  if (isLoading) return <Spinner />
  if (!data) return <EmptyState title="Tournament not found" />
  const selected = matId ?? data.mats[0]?.id ?? 'none'
  const events = data.events.filter((e) => (selected === 'none' ? !e.mat_id : e.mat_id === selected))
  const drawRole = new Map(data.draws.map((d) => [d.id, d.role as string]))
  const roleOrder = (r: string) => ['main', 'loser', 'repechage_1', 'repechage_2', 'super_8'].indexOf(r)
  const name = (eid: string | null) => (eid ? data.comps.get(eid)?.display_name ?? '—' : 'To be decided')
  const isReady = (m: { player1_entry_id: string | null; player2_entry_id: string | null }) => !!m.player1_entry_id && !!m.player2_entry_id
  const side = (eid: string | null, colour: string) => (eid ? `font-medium ${colour}` : 'italic text-gray-400')

  return (
    <div>
      <PageHeader
        title="Mat control"
        subtitle={data.t.name}
        actions={<Link to={`/tournaments/${id}/draws`}><Button variant="secondary">View draws</Button></Link>}
      />
      <div className="mb-6 flex flex-wrap gap-2">
        {data.mats.map((m) => (
          <Button key={m.id} variant={selected === m.id ? 'primary' : 'secondary'} onClick={() => setMatId(m.id)}>{m.name}</Button>
        ))}
        {data.events.some((e) => !e.mat_id) && <Button variant={selected === 'none' ? 'primary' : 'secondary'} onClick={() => setMatId('none')}>No mat</Button>}
        {selected !== 'none' && <a href={`/scoreboard/mat/${selected}`} target="_blank" rel="noreferrer"><Button variant="ghost">Mat scoreboard ↗</Button></a>}
      </div>

      {events.length === 0 && <EmptyState title="No events on this mat" />}
      <div className="space-y-6">
        {events.map((e) => {
          const hasDraw = data.draws.some((d) => d.event_id === e.id)
          if (e.kind === 'kata') {
            return (
              <div key={e.id} className="rounded-xl border border-gray-200 bg-white p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2"><h3 className="font-semibold">{e.name}</h3><StatusBadge status={e.status} /></div>
                  {hasDraw ? <Link to={`/score/kata/${e.id}`}><Button>Judge kata</Button></Link> : <Badge>No draw yet</Badge>}
                </div>
              </div>
            )
          }
          const list = data.matches
            .filter((m) => m.event_id === e.id && !m.is_bye && m.status !== 'completed')
            .sort((a, b) =>
              Number(!isReady(a)) - Number(!isReady(b)) ||
              roleOrder(drawRole.get(a.draw_id) ?? '') - roleOrder(drawRole.get(b.draw_id) ?? '') ||
              (data.rounds.get(a.round_id)?.round_number ?? 0) - (data.rounds.get(b.round_id)?.round_number ?? 0) ||
              a.match_index - b.match_index)
          const done = data.matches.filter((m) => m.event_id === e.id && m.status === 'completed' && !m.is_bye).length
          return (
            <div key={e.id} className="rounded-xl border border-gray-200 bg-white p-4">
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <h3 className="font-semibold">{e.name}</h3>
                <StatusBadge status={e.status} />
                <span className="text-xs text-gray-500">{done} fought · {list.length} to go</span>
              </div>
              {!hasDraw ? <p className="text-sm text-gray-500">No draw yet.</p> : list.length === 0 ? <p className="text-sm text-gray-500">All matches fought.</p> : (
                <ul className="divide-y divide-gray-100">
                  {list.map((m) => {
                    const ready = isReady(m)
                    return (
                      <li key={m.id} className="flex flex-wrap items-center gap-3 py-2 text-sm">
                        <span className="w-32 shrink-0 text-xs text-gray-500">{data.rounds.get(m.round_id)?.name}</span>
                        <span className="min-w-0 flex-1">
                          <span className={side(m.player1_entry_id, 'text-red-600')}>{name(m.player1_entry_id)}</span>
                          <span className="mx-2 text-gray-400">vs</span>
                          <span className={side(m.player2_entry_id, 'text-blue-600')}>{name(m.player2_entry_id)}</span>
                        </span>
                        {m.status === 'ongoing' && <Badge tone="red">Live</Badge>}
                        {ready ? <Link to={`/score/${m.id}`}><Button variant={m.status === 'ongoing' ? 'primary' : 'secondary'}>{m.status === 'ongoing' ? 'Continue' : 'Score'}</Button></Link> : <span className="text-xs text-gray-400">Waiting</span>}
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

// Draw setup (admins and organisers): generate each event's draw from its entries with
// the draw engine, regenerate before scoring starts, and build repechage draws once the
// finalists are known.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { Badge, Button, Card, EmptyState, PageHeader, Spinner, StatusBadge } from '@/components/ui'
import {
  beatenBy, buildEventPlan, mergePlans, repechageDraw, type DrawPlan, type DrawType, type EntryInput, type PlayedMatch,
} from '@/lib/drawEngine'
import { DRAW_TYPE_LABELS } from '@/lib/options'
import { supabase, unwrap } from '@/lib/supabase'
import type { Tournament, TournamentEvent } from '@/lib/types'

interface EventRow extends TournamentEvent { draw_type: DrawType | null }
interface EntryRow { id: string; event_id: string; dojo_id: string; seed: number | null; approval_status: string }
interface DrawRow { id: string; event_id: string; role: string; draw_type: DrawType }
interface MatchRow {
  id: string; event_id: string; draw_id: string; round_id: string; status: string; is_bye: boolean
  player1_entry_id: string | null; player2_entry_id: string | null; winner_entry_id: string | null; parent_match_id: string | null
}

const EMPTY_PLAN: DrawPlan = { draws: [], matches: [], kata: [] }

async function saveDraw(eventId: string, plan: DrawPlan, replace = true) {
  return unwrap(await supabase.rpc('save_event_draw', { p_event: eventId, p_plan: plan, p_replace: replace })) as number
}

export function DrawSetupPage() {
  const { id } = useParams<{ id: string }>()
  const qc = useQueryClient()
  const [confirming, setConfirming] = useState<string | null>(null)

  const { data, isLoading } = useQuery({
    queryKey: ['draw-setup', id],
    queryFn: async () => {
      const [t, events, entries, draws, matches, kata] = await Promise.all([
        supabase.from('tournaments').select('*').eq('id', id!).single().then(unwrap),
        supabase.from('events').select('*').eq('tournament_id', id!).order('sort_order').order('name').then(unwrap),
        supabase.from('event_entries').select('id, event_id, dojo_id, seed, approval_status').eq('tournament_id', id!).then(unwrap),
        supabase.from('draws').select('id, event_id, role, draw_type').eq('tournament_id', id!).then(unwrap),
        supabase.from('matches')
          .select('id, event_id, draw_id, round_id, status, is_bye, player1_entry_id, player2_entry_id, winner_entry_id, parent_match_id, event:events!inner(tournament_id)')
          .eq('event.tournament_id', id!).then(unwrap),
        supabase.from('kata_performances').select('event_id, status, event:events!inner(tournament_id)').eq('event.tournament_id', id!).then(unwrap),
      ])
      const ds = draws as DrawRow[]
      const rounds = ds.length
        ? (unwrap(await supabase.from('rounds').select('id, draw_id, round_number, name').in('draw_id', ds.map((d) => d.id))) as
            { id: string; draw_id: string; round_number: number; name: string }[])
        : []
      return {
        t: t as Tournament,
        events: events as EventRow[],
        entries: entries as EntryRow[],
        draws: ds,
        rounds,
        matches: (matches as unknown as MatchRow[]).filter((m) => !m.parent_match_id),
        kata: kata as unknown as { event_id: string; status: string }[],
      }
    },
  })

  const refresh = () => qc.invalidateQueries({ queryKey: ['draw-setup', id] })

  const drawTypeOf = (e: EventRow): DrawType => e.draw_type ?? data!.t.draw_type
  const approvedOf = (eventId: string): EntryInput[] =>
    data!.entries.filter((x) => x.event_id === eventId && x.approval_status === 'approved').map((x) => ({ id: x.id, dojo_id: x.dojo_id, seed: x.seed }))

  const generate = useMutation({
    mutationFn: async (events: EventRow[]) => {
      let done = 0
      const failed: string[] = []
      for (const e of events) {
        try {
          await saveDraw(e.id, buildEventPlan(e, drawTypeOf(e), approvedOf(e.id)))
          done++
        } catch (err) {
          failed.push(`${e.name}: ${(err as Error).message}`)
        }
      }
      return { done, failed }
    },
    onSuccess: ({ done, failed }) => {
      if (done) toast.success(`Draw${done === 1 ? '' : 's'} generated for ${done} event${done === 1 ? '' : 's'}`)
      failed.forEach((f) => toast.error(f))
      setConfirming(null)
      refresh()
    },
  })

  const clear = useMutation({
    mutationFn: (e: EventRow) => saveDraw(e.id, EMPTY_PLAN),
    onSuccess: () => { toast.success('Draw cleared: entries can be changed again'); setConfirming(null); refresh() },
    onError: (err: Error) => toast.error(err.message),
  })

  const repechage = useMutation({
    mutationFn: async ({ main, final }: { main: DrawRow; final: MatchRow }) => {
      const roundOf = new Map(data!.rounds.map((r) => [r.id, r]))
      const played: PlayedMatch[] = data!.matches
        .filter((m) => m.draw_id === main.id)
        .map((m) => ({ ...m, round_number: roundOf.get(m.round_id)?.round_number ?? 0, round_name: roundOf.get(m.round_id)?.name ?? '' }))
      const plan = mergePlans([
        repechageDraw(main.id, 'repechage_1', beatenBy(final.player1_entry_id!, played)),
        repechageDraw(main.id, 'repechage_2', beatenBy(final.player2_entry_id!, played)),
      ])
      if (!plan.draws.length) throw new Error('Neither finalist beat anyone before the final, so there is no repechage')
      return saveDraw(main.event_id, plan, false)
    },
    onSuccess: () => { toast.success('Repechage draws built'); refresh() },
    onError: (err: Error) => toast.error(err.message),
  })

  if (isLoading) return <Spinner />
  if (!data) return <EmptyState title="Tournament not found" />
  const { t, events } = data

  const stateOf = (e: EventRow) => {
    const draws = data.draws.filter((d) => d.event_id === e.id)
    const started =
      data.matches.some((m) => m.event_id === e.id && !m.is_bye && m.status !== 'pending') ||
      data.kata.some((k) => k.event_id === e.id && k.status !== 'pending')
    return { draws, started }
  }
  const missing = events.filter((e) => !stateOf(e).draws.length && approvedOf(e.id).length >= (e.kind === 'kata' ? 1 : 2))

  return (
    <div>
      <PageHeader
        title="Draws"
        subtitle={t.name}
        actions={
          <>
            <Link to={`/tournaments/${t.id}/entries`}><Button variant="secondary">Entries</Button></Link>
            <Link to={`/tournaments/${t.id}/draws`}><Button variant="secondary">View draws</Button></Link>
            <Button disabled={!missing.length || generate.isPending} onClick={() => generate.mutate(missing)}>
              {generate.isPending ? 'Generating…' : `Generate all missing (${missing.length})`}
            </Button>
          </>
        }
      />
      <p className="mb-4 text-sm text-gray-500">
        Draws use approved entries. Competitors are placed in random order, with team-mates from the same dojo spread apart
        and byes going to seeded entries first. Making a draw locks the event's entries; clear it to change them.
      </p>
      {!events.length ? <EmptyState title="This tournament has no events yet" /> : (
        <div className="space-y-3">
          {events.map((e) => {
            const { draws, started } = stateOf(e)
            const approved = approvedOf(e.id).length
            const waiting = data.entries.filter((x) => x.event_id === e.id && x.approval_status === 'pending').length
            const type = drawTypeOf(e)
            const enough = approved >= (e.kind === 'kata' ? 1 : 2)
            const main = draws.find((d) => d.role === 'main')
            const hasRep = draws.some((d) => d.role.startsWith('repechage'))
            let final: MatchRow | undefined
            if (main && type === 'single_elimination_repechage' && e.kind === 'kumite') {
              const last = data.rounds.filter((r) => r.draw_id === main.id).sort((a, b) => b.round_number - a.round_number)[0]
              final = data.matches.find((m) => m.round_id === last?.id)
            }
            const canRep = !!final && !hasRep && !!final.player1_entry_id && !!final.player2_entry_id
            const confirmKey = (k: string) => `${k}:${e.id}`
            return (
              <Card key={e.id}>
                <div className="flex flex-wrap items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-semibold">{e.name}</h3>
                      <StatusBadge status={e.status} />
                    </div>
                    <p className="mt-1 text-sm text-gray-500">
                      {e.kind === 'kata' ? 'Kata · judged round, then Super 8' : DRAW_TYPE_LABELS[type] ?? type}
                      {' · '}{approved} {e.is_solo ? 'competitor' : 'team'}{approved === 1 ? '' : 's'}
                      {waiting > 0 && <span className="text-amber-700"> · {waiting} waiting for approval (left out)</span>}
                    </p>
                  </div>
                  {!draws.length ? <Badge>No draw</Badge> : started ? <Badge tone="green">Scoring started</Badge> : <Badge tone="blue">Drawn</Badge>}
                  {hasRep && <Badge tone="blue">Repechage built</Badge>}
                  <div className="flex flex-wrap gap-2">
                    {!draws.length && (
                      <Button disabled={!enough || generate.isPending} onClick={() => generate.mutate([e])} title={enough ? undefined : 'Not enough approved entries'}>
                        Generate draw
                      </Button>
                    )}
                    {draws.length > 0 && !started && (
                      confirming === confirmKey('regen') ? (
                        <Button variant="danger" disabled={!enough || generate.isPending} onClick={() => generate.mutate([e])}>Confirm: redraw</Button>
                      ) : (
                        <Button variant="secondary" disabled={!enough} onClick={() => setConfirming(confirmKey('regen'))}>Regenerate</Button>
                      )
                    )}
                    {draws.length > 0 && !started && (
                      confirming === confirmKey('clear') ? (
                        <Button variant="danger" disabled={clear.isPending} onClick={() => clear.mutate(e)}>Confirm: clear</Button>
                      ) : (
                        <Button variant="ghost" onClick={() => setConfirming(confirmKey('clear'))}>Clear</Button>
                      )
                    )}
                    {canRep && (
                      <Button disabled={repechage.isPending} onClick={() => repechage.mutate({ main: main!, final: final! })}>Build repechage</Button>
                    )}
                    {draws.length > 0 && <Link to={`/tournaments/${t.id}/draws?event=${e.id}`}><Button variant="ghost">View</Button></Link>}
                  </div>
                </div>
                {main && type === 'single_elimination_repechage' && !hasRep && !canRep && e.kind === 'kumite' && (
                  <p className="mt-2 text-xs text-gray-500">Repechage can be built once both finalists are known.</p>
                )}
              </Card>
            )
          })}
        </div>
      )}
    </div>
  )
}

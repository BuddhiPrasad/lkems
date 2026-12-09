// Draws for a tournament: brackets, repechage, double elimination, round robin and kata rankings.
// Public for published tournaments (live scoreboard link), and visible to managers before publishing.
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { useAuth } from '@/auth/AuthProvider'
import { Badge, EmptyState, Spinner, StatusBadge } from '@/components/ui'
import { bracketColumns, eventMedals, fetchEventDraw, type EventDrawData, type Match } from '@/lib/draws'
import { fmtDate } from '@/lib/format'
import { DRAW_TYPE_LABELS } from '@/lib/options'
import { supabase, unwrap } from '@/lib/supabase'
import type { DrawType, Row } from '@/lib/types'
import { homeFor } from '@/nav'
import { Bracket } from './Bracket'
import { KataRound, MatchModal, Podium, RoundRobin } from './Panels'

const GROUPS = [
  { key: 'kumite-solo', label: 'Solo Kumite', kind: 'kumite', solo: true },
  { key: 'kumite-team', label: 'Team Kumite', kind: 'kumite', solo: false },
  { key: 'kata-solo', label: 'Solo Kata', kind: 'kata', solo: true },
  { key: 'kata-team', label: 'Team Kata', kind: 'kata', solo: false },
] as const

export function DrawsPage() {
  const { id } = useParams<{ id: string }>()
  const [params, setParams] = useSearchParams()
  const { profile } = useAuth()

  const { data, isLoading } = useQuery({
    queryKey: ['draws-tournament', id],
    queryFn: async () => {
      const t = unwrap(await supabase.from('tournaments').select('id, name, logo, location, starts_at, ends_at, draw_type, is_published, status').eq('id', id!).maybeSingle()) as Row | null
      const events = unwrap(
        await supabase.from('events').select('id, name, kind, is_solo, status, gender, age_from, age_to, weight_from, weight_to, draw_type, sort_order, mat:mats(name)').eq('tournament_id', id!).order('sort_order').order('name'),
      ) as Row[]
      const drawn = unwrap(await supabase.from('draws').select('event_id').eq('tournament_id', id!)) as { event_id: string }[]
      return { t, events, drawn: new Set(drawn.map((d) => d.event_id)) }
    },
  })

  const selected = params.get('event') ?? data?.events.find((e) => data.drawn.has(e.id))?.id ?? data?.events[0]?.id
  const event = data?.events.find((e) => e.id === selected)

  if (isLoading) return <Spinner />
  if (!data?.t) {
    return (
      <div className="mx-auto max-w-lg p-8">
        <EmptyState title="Tournament not found">It may not be published yet. <Link className="text-brand-600 hover:underline" to="/login">Sign in</Link> if you organise it.</EmptyState>
      </div>
    )
  }
  const t = data.t

  return (
    <div className="min-h-screen bg-gray-50">
      <header className="bg-ink text-white">
        <div className="mx-auto flex max-w-[1600px] items-center gap-4 px-4 py-4 md:px-8">
          <Link to="/"><img src="/favicon.svg" alt="LKEMS" className="h-9 w-9" /></Link>
          {t.logo && <img src={t.logo} alt="" className="h-10 w-10 rounded-lg object-cover" />}
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-lg font-semibold">{t.name}</h1>
            <p className="truncate text-xs text-gray-300">{fmtDate(t.starts_at)} – {fmtDate(t.ends_at)}{t.location ? ` · ${t.location}` : ''}</p>
          </div>
          {!t.is_published && <Badge tone="amber">Not published</Badge>}
          {profile ? (
            <Link to={homeFor(profile.role)} className="text-sm text-gray-300 hover:text-white">Back to dashboard</Link>
          ) : (
            <Link to="/login" className="text-sm text-gray-300 hover:text-white">Sign in</Link>
          )}
        </div>
      </header>

      <div className="mx-auto flex max-w-[1600px] flex-col gap-6 p-4 md:flex-row md:p-8">
        <nav className="shrink-0 md:w-64">
          {GROUPS.map((g) => {
            const list = data.events.filter((e) => e.kind === g.kind && e.is_solo === g.solo)
            if (!list.length) return null
            return (
              <div key={g.key} className="mb-5">
                <p className="mb-1 px-2 text-xs font-semibold tracking-wide text-gray-500 uppercase">{g.label}</p>
                <ul className="space-y-0.5">
                  {list.map((e) => (
                    <li key={e.id}>
                      <button
                        onClick={() => setParams({ event: e.id })}
                        className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm ${e.id === selected ? 'bg-brand-500 text-white' : 'hover:bg-white'}`}
                      >
                        <span className={`h-2 w-2 shrink-0 rounded-full ${e.status === 'ongoing' ? 'bg-red-500' : e.status === 'complete' ? 'bg-green-500' : 'bg-gray-300'}`} />
                        <span className="min-w-0 flex-1 truncate">{e.name}</span>
                        {!data.drawn.has(e.id) && <span className={`text-[10px] ${e.id === selected ? 'text-white/70' : 'text-gray-400'}`}>no draw</span>}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )
          })}
          {data.events.length === 0 && <p className="text-sm text-gray-500">No events yet.</p>}
        </nav>

        <main className="min-w-0 flex-1">
          {event ? <EventDraw key={event.id} event={event} tournamentDrawType={t.draw_type} /> : <EmptyState title="No events yet" />}
        </main>
      </div>
    </div>
  )
}

function EventDraw({ event, tournamentDrawType }: { event: Row; tournamentDrawType: DrawType }) {
  const qc = useQueryClient()
  const [open, setOpen] = useState<Match | null>(null)
  const { data, isLoading, error } = useQuery({ queryKey: ['event-draw', event.id], queryFn: () => fetchEventDraw(event.id) })

  // Live updates while matches are scored.
  useEffect(() => {
    const ch = supabase
      .channel(`draw-${event.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'matches', filter: `event_id=eq.${event.id}` }, () =>
        qc.invalidateQueries({ queryKey: ['event-draw', event.id] }))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'kata_performances', filter: `event_id=eq.${event.id}` }, () =>
        qc.invalidateQueries({ queryKey: ['event-draw', event.id] }))
      .subscribe()
    return () => { void supabase.removeChannel(ch) }
  }, [event.id, qc])

  const medals = useMemo(() => (data ? eventMedals(event.kind, data) : null), [data, event.kind])
  const drawType = (data?.draws.find((d) => d.role === 'main')?.draw_type ?? event.draw_type ?? tournamentDrawType) as DrawType
  const facts = [
    event.gender ? (event.gender === 'male' ? 'Male' : 'Female') : 'Mixed',
    event.age_from != null || event.age_to != null ? `Age ${event.age_from ?? '…'}–${event.age_to ?? '…'}` : null,
    event.weight_from != null && event.weight_to != null ? `${event.weight_from}–${event.weight_to} kg`
      : event.weight_to != null ? `Up to ${event.weight_to} kg`
      : event.weight_from != null ? `Over ${event.weight_from} kg` : null,
    event.mat?.name,
  ].filter(Boolean)

  return (
    <div className="space-y-6">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-2xl font-semibold text-ink">{event.name}</h2>
          <StatusBadge status={event.status} />
          {event.kind === 'kumite' && <Badge tone="blue">{DRAW_TYPE_LABELS[drawType]}</Badge>}
        </div>
        <p className="mt-1 text-sm text-gray-500">{facts.join(' · ')}{data ? ` · ${data.competitors.size} ${event.is_solo ? 'competitors' : 'teams'}` : ''}</p>
      </div>

      {isLoading ? <Spinner /> : error ? <EmptyState title="Could not load the draw">{(error as Error).message}</EmptyState> : data && (
        <>
          {medals && <Podium medals={medals} competitors={data.competitors} />}
          {data.draws.length === 0 ? <NoDraw data={data} /> : event.kind === 'kata' ? <KataView data={data} /> : <KumiteView data={data} onOpen={setOpen} />}
          <MatchModal match={open} data={data} onClose={() => setOpen(null)} />
        </>
      )}
    </div>
  )
}

function NoDraw({ data }: { data: EventDrawData }) {
  const list = [...data.competitors.values()].sort((a, b) => a.display_name.localeCompare(b.display_name))
  return (
    <div>
      <EmptyState title="The draw has not been made yet">{list.length ? `${list.length} entered so far.` : 'Nobody has entered yet.'}</EmptyState>
      {list.length > 0 && (
        <ul className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {list.map((c) => (
            <li key={c.entry_id} className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm">
              <p className="font-medium">{c.display_name}</p><p className="text-xs text-gray-400">{c.dojo_name}</p>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-gray-200 bg-white p-4">
      <div className="mb-3">
        <h3 className="font-semibold">{title}</h3>
        {hint && <p className="text-xs text-gray-500">{hint}</p>}
      </div>
      {children}
    </section>
  )
}

function KumiteView({ data, onOpen }: { data: EventDrawData; onOpen: (m: Match) => void }) {
  const main = data.draws.find((d) => d.role === 'main')!
  if (main.draw_type === 'round_robin') return <RoundRobin data={data} onOpen={onOpen} />
  const loser = data.draws.find((d) => d.role === 'loser')
  const reps = data.draws.filter((d) => d.role === 'repechage_1' || d.role === 'repechage_2').sort((a, b) => a.role.localeCompare(b.role))
  const cols = (id: string) => bracketColumns(id, data.rounds, data.matches)
  const finalist = (i: number) => {
    const fc = cols(main.id)
    const final = fc[fc.length - 1]?.matches[0]
    const id = i === 0 ? final?.player1_entry_id : final?.player2_entry_id
    return id ? data.competitors.get(id)?.display_name : undefined
  }
  return (
    <div className="space-y-6">
      <Section title={loser ? 'Winners bracket' : 'Main draw'} hint={main.byes ? `${main.byes} bye${main.byes > 1 ? 's' : ''} in the first round` : undefined}>
        <Bracket columns={cols(main.id)} competitors={data.competitors} onOpen={onOpen} />
      </Section>
      {loser && (
        <Section title="Losers bracket" hint="A competitor is out after a second loss. The losers bracket winner meets the winners bracket champion in the Grand Final.">
          <Bracket columns={cols(loser.id)} competitors={data.competitors} onOpen={onOpen} />
        </Section>
      )}
      {reps.map((d, i) => (
        <Section key={d.id} title={`Repechage ${i + 1}`} hint={`Everyone beaten by ${finalist(i) ?? 'finalist ' + (i + 1)} fights for a bronze medal.`}>
          <Bracket columns={cols(d.id)} competitors={data.competitors} onOpen={onOpen} />
        </Section>
      ))}
    </div>
  )
}

function KataView({ data }: { data: EventDrawData }) {
  const ordered = [...data.draws].sort((a, b) => (a.role === 'super_8' ? 1 : 0) - (b.role === 'super_8' ? 1 : 0))
  const hasSuper8 = data.draws.some((d) => d.role === 'super_8')
  return (
    <div className="space-y-8">
      {ordered.map((d) => {
        const perfs = data.kata.filter((p) => p.draw_id === d.id)
        const title = d.role === 'super_8' ? 'Super 8 (final round)' : perfs[0]?.round_name ?? 'Round 1'
        return <KataRound key={d.id} title={title} perfs={perfs} competitors={data.competitors} qualify={d.role === 'main' && hasSuper8 ? 8 : undefined} />
      })}
    </div>
  )
}

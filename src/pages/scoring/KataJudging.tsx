// Kata judges' marks (Bubble `solo_katha_scoreboard` / `team_katha_scoreboard`).
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { Badge, Button, EmptyState, PageHeader, Spinner } from '@/components/ui'
import { fetchEventDraw, kataRanking, type KataPerformance } from '@/lib/draws'
import { supabase, unwrap } from '@/lib/supabase'
import type { Row } from '@/lib/types'

const JUDGES = ['judge1', 'judge2', 'judge3', 'judge4', 'judge5'] as const

export function KataJudgingPage() {
  const { eventId } = useParams<{ eventId: string }>()
  const qc = useQueryClient()
  const [tab, setTab] = useState<string | null>(null)
  const { data: event } = useQuery({
    queryKey: ['kata-event', eventId],
    queryFn: async () => unwrap(await supabase.from('events').select('id, name, tournament_id, mat:mats(name)').eq('id', eventId!).single()) as Row,
  })
  const { data, isLoading } = useQuery({ queryKey: ['event-draw', eventId], queryFn: () => fetchEventDraw(eventId!) })

  useEffect(() => {
    const ch = supabase
      .channel(`kata-${eventId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'kata_performances', filter: `event_id=eq.${eventId}` }, () =>
        qc.invalidateQueries({ queryKey: ['event-draw', eventId] }))
      .subscribe()
    return () => { void supabase.removeChannel(ch) }
  }, [eventId, qc])

  if (isLoading || !event) return <Spinner />
  if (!data?.draws.length) return <EmptyState title="No kata draw yet" />

  const rounds = [...data.draws].sort((a, b) => (a.role === 'super_8' ? 1 : 0) - (b.role === 'super_8' ? 1 : 0))
  const current = rounds.find((d) => d.id === tab) ?? rounds[rounds.length - 1]
  const perfs = data.kata.filter((p) => p.draw_id === current.id).sort((a, b) => a.performance_no - b.performance_no)
  const main = rounds.find((d) => d.role === 'main')
  const mainPerfs = data.kata.filter((p) => p.draw_id === main?.id)
  const canStartSuper8 = !!main && !rounds.some((d) => d.role === 'super_8') && mainPerfs.length > 8 && mainPerfs.every((p) => p.status === 'completed')
  const refresh = () => qc.invalidateQueries({ queryKey: ['event-draw', eventId] })

  const startSuper8 = async () => {
    try {
      const top8 = kataRanking(mainPerfs).filter((p) => p.rank != null).slice(0, 8)
      const d = unwrap(await supabase.from('draws').insert({
        event_id: eventId, tournament_id: event.tournament_id, draw_type: main!.draw_type, role: 'super_8',
        parent_draw_id: main!.id, no_rounds: 1, matches_per_round: [8], round_names: ['Super 8'],
      }).select('id').single()) as { id: string }
      unwrap(await supabase.from('rounds').insert({ draw_id: d.id, round_number: 1, name: 'Super 8', short_name: 'S8' }))
      // 8th place performs first, the leader last.
      unwrap(await supabase.from('kata_performances').insert(
        [...top8].reverse().map((p, i) => ({ event_id: eventId, draw_id: d.id, entry_id: p.entry_id, round_name: 'Super 8', performance_no: i + 1 })),
      ))
      toast.success('Super 8 round created')
      setTab(d.id)
      refresh()
    } catch (e) {
      toast.error((e as Error).message)
    }
  }

  return (
    <div>
      <PageHeader
        title={event.name}
        subtitle={`Kata judging${event.mat?.name ? ` · ${event.mat.name}` : ''}`}
        actions={
          <>
            <Link to={`/tournaments/${event.tournament_id}/draws?event=${eventId}`}><Button variant="secondary">View rankings</Button></Link>
            <Link to={`/tournaments/${event.tournament_id}/mats`}><Button variant="secondary">Mat control</Button></Link>
          </>
        }
      />
      <div className="mb-4 flex flex-wrap gap-2">
        {rounds.map((d) => (
          <Button key={d.id} variant={d.id === current.id ? 'primary' : 'secondary'} onClick={() => setTab(d.id)}>
            {d.role === 'super_8' ? 'Super 8' : data.kata.find((p) => p.draw_id === d.id)?.round_name ?? 'Round 1'}
          </Button>
        ))}
        {canStartSuper8 && <Button variant="ghost" onClick={startSuper8}>Start Super 8 round</Button>}
      </div>
      <div className="space-y-3">
        {perfs.map((p) => <PerformanceRow key={`${p.id}-${p.status}-${p.total}-${p.is_disqualified}`} p={p} name={data.competitors.get(p.entry_id)?.display_name ?? '—'} dojo={data.competitors.get(p.entry_id)?.dojo_name ?? ''} onSaved={refresh} />)}
      </div>
      <p className="mt-4 text-xs text-gray-500">Enter all five judges' marks. The highest and lowest are dropped automatically and the total is the sum of the other three.</p>
    </div>
  )
}

function PerformanceRow({ p, name, dojo, onSaved }: { p: KataPerformance; name: string; dojo: string; onSaved: () => void }) {
  const [marks, setMarks] = useState<string[]>(JUDGES.map((j) => (p[j] != null ? String(p[j]) : '')))
  const [dq, setDq] = useState(p.is_disqualified)
  const [saving, setSaving] = useState(false)

  const valid = marks.every((m) => m !== '' && Number(m) >= 5 && Number(m) <= 10)
  const save = async () => {
    if (!valid && !dq) return toast.error('Each mark must be between 5.0 and 10.0')
    setSaving(true)
    const patch: Record<string, unknown> = { is_disqualified: dq, status: 'completed' }
    JUDGES.forEach((j, i) => { patch[j] = marks[i] === '' ? null : Number(marks[i]) })
    const { error } = await supabase.from('kata_performances').update(patch).eq('id', p.id)
    setSaving(false)
    if (error) return toast.error(error.message)
    toast.success(`Saved ${name}`)
    onSaved()
  }

  return (
    <div className={`flex flex-wrap items-center gap-3 rounded-xl border bg-white p-3 ${p.status === 'completed' ? 'border-green-200' : 'border-gray-200'}`}>
      <span className="w-8 text-center font-semibold text-gray-400">#{p.performance_no}</span>
      <div className="w-48 min-w-0">
        <p className="truncate font-medium">{name}</p>
        <p className="truncate text-xs text-gray-400">{dojo}</p>
      </div>
      <div className="flex gap-2">
        {marks.map((m, i) => (
          <input
            key={i}
            aria-label={`Judge ${i + 1}`}
            inputMode="decimal"
            placeholder={`J${i + 1}`}
            value={m}
            onChange={(e) => setMarks((s) => s.map((x, k) => (k === i ? e.target.value : x)))}
            className="w-16 rounded-lg border border-gray-300 px-2 py-2 text-center tabular-nums focus:border-brand-500 focus:outline-none"
          />
        ))}
      </div>
      <label className="flex items-center gap-1 text-sm"><input type="checkbox" className="accent-red-600" checked={dq} onChange={(e) => setDq(e.target.checked)} />DQ</label>
      <span className="w-16 text-right font-semibold tabular-nums">{p.total != null ? Number(p.total).toFixed(1) : '—'}</span>
      {p.status === 'completed' && <Badge tone="green">Judged</Badge>}
      <Button className="ml-auto" disabled={saving} onClick={save}>{p.status === 'completed' ? 'Update' : 'Save'}</Button>
    </div>
  )
}

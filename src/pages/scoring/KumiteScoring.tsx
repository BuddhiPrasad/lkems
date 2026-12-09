// Referee table for one kumite match (Bubble `kumithe_score_marking`).
import { useMutation, useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { Button, EmptyState, Spinner } from '@/components/ui'
import { DECIDED_BY_LABEL } from '@/lib/draws'
import { addBout, addScore, clock, completeMatch, decideOnTime, finishTeamMatch, fmtClock, setFouls, undoLastScore, useClock } from '@/lib/scoring'
import { supabase, unwrap } from '@/lib/supabase'
import { dojoOf, nameOf, useLiveMatch } from './useLiveMatch'

const FOULS = ['C', 'K', 'HC', 'H'] as const
const FOUL_HELP: Record<string, string> = { C: 'Chui (warning)', K: 'Keikoku', HC: 'Hansoku-chui', H: 'Hansoku (disqualified)' }
const POINTS = [
  { marks: 1, label: 'Yuko' },
  { marks: 2, label: 'Waza-ari' },
  { marks: 3, label: 'Ippon' },
]

export function KumiteScoringPage() {
  const { matchId } = useParams<{ matchId: string }>()
  const navigate = useNavigate()
  const { data, isLoading, error } = useLiveMatch(matchId)
  const remaining = useClock(data?.match)
  const [busy, setBusy] = useState(false)
  const [tie, setTie] = useState(false)
  const timeUpHandled = useRef<string | null>(null)

  const { data: strikes } = useQuery({
    queryKey: ['strike-types'],
    staleTime: Infinity,
    queryFn: async () => unwrap(await supabase.from('strike_types').select('id, name, marks').order('marks').order('name')) as { id: number; name: string; marks: number }[],
  })

  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    setBusy(true)
    try {
      await fn()
      if (ok) toast.success(ok)
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  // Time up: decide by score, then senshu; otherwise ask the referees.
  const m = data?.match
  useEffect(() => {
    if (!m || m.status !== 'ongoing' || !m.clock_started_at || remaining > 0 || timeUpHandled.current === m.id) return
    timeUpHandled.current = m.id
    void run(async () => {
      await clock.pause(m)
      const w = await decideOnTime(m.id)
      if (w) toast.success('Time up')
      else setTie(true)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remaining, m?.status, m?.clock_started_at])

  const declare = useMutation({
    mutationFn: async ({ winner, by }: { winner: string; by: string }) => completeMatch(m!.id, winner, by),
    onSuccess: () => { setTie(false); toast.success('Match finished') },
    onError: (e: Error) => toast.error(e.message),
  })

  if (isLoading) return <Spinner />
  if (error || !data || !m) return <EmptyState title="Match not found">{(error as Error | null)?.message}</EmptyState>

  const c = data.competitors
  const done = m.status === 'completed'
  const isTeamParent = !data.event.is_solo && !m.parent_match_id
  const back = data.parent ? `/score/${data.parent.id}` : `/tournaments/${data.event.tournament_id}/mats`
  const ready = !!m.player1_entry_id && !!m.player2_entry_id

  const header = (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <div>
        <Link to={back} className="text-sm text-brand-600 hover:underline">← {data.parent ? 'Team match' : 'Mat control'}</Link>
        <h1 className="mt-1 text-xl font-semibold">{data.event.name} · {data.round.name}{data.parent ? ` · Bout` : ''}</h1>
        <p className="text-sm text-gray-500">{data.event.tournament?.name}{data.event.mat?.name ? ` · ${data.event.mat.name}` : ''}</p>
      </div>
      <a href={`/scoreboard/${m.id}`} target="_blank" rel="noreferrer"><Button variant="secondary">Open scoreboard ↗</Button></a>
    </div>
  )

  if (!ready) return <div>{header}<EmptyState title="Both competitors are not known yet">This match waits for earlier results.</EmptyState></div>

  // ---------------------------------------------------------------- team match: list of bouts
  if (isTeamParent) {
    const bouts = data.bouts
    const t1 = bouts.filter((b) => b.winner_entry_id === m.player1_entry_id).length
    const t2 = bouts.filter((b) => b.winner_entry_id === m.player2_entry_id).length
    return (
      <div className="mx-auto max-w-3xl">
        {header}
        <div className="grid grid-cols-2 gap-3">
          {([[m.player1_entry_id, t1, 'bg-red-600', 'AKA'], [m.player2_entry_id, t2, 'bg-blue-600', 'AO']] as const).map(([id, n, bg, label]) => (
            <div key={label} className={`rounded-xl p-5 text-white ${bg}`}>
              <p className="text-xs font-semibold opacity-80">{label}</p>
              <p className="truncate text-xl font-semibold">{nameOf(c, id)}</p>
              <p className="mt-2 text-5xl font-bold tabular-nums">{n}</p>
              <p className="text-xs opacity-80">bouts won</p>
            </div>
          ))}
        </div>
        <div className="mt-6 space-y-2">
          {bouts.map((b, i) => (
            <Link key={b.id} to={`/score/${b.id}`} className="flex items-center justify-between rounded-lg border border-gray-200 bg-white px-4 py-3 hover:border-brand-200">
              <span className="font-medium">Bout {i + 1}</span>
              <span className="tabular-nums">{b.p1_score} – {b.p2_score}</span>
              <span className="text-sm text-gray-500">{b.status === 'completed' ? `Won by ${nameOf(c, b.winner_entry_id)}` : b.status === 'ongoing' ? 'In progress' : 'Not started'}</span>
            </Link>
          ))}
          {bouts.length === 0 && <p className="text-sm text-gray-500">No bouts yet.</p>}
        </div>
        {!done ? (
          <div className="mt-6 flex flex-wrap gap-2">
            <Button disabled={busy} onClick={() => run(async () => { await addBout(m, bouts.length + 1) }, 'Bout added')}>+ Add bout</Button>
            <Button
              variant="secondary"
              disabled={busy || bouts.length === 0 || bouts.some((b) => b.status !== 'completed')}
              onClick={() => run(async () => {
                const w = await finishTeamMatch(m, bouts)
                if (!w) throw new Error('Bouts are level. Add a deciding bout.')
              }, 'Team match finished')}
            >
              Finish team match
            </Button>
          </div>
        ) : (
          <Result winner={nameOf(c, m.winner_entry_id)} by={m.decided_by} onNext={() => navigate(back)} />
        )}
      </div>
    )
  }

  // ---------------------------------------------------------------- individual bout
  const side = (slot: 1 | 2) => {
    const id = slot === 1 ? m.player1_entry_id! : m.player2_entry_id!
    const other = slot === 1 ? m.player2_entry_id! : m.player1_entry_id!
    const score = slot === 1 ? m.p1_score : m.p2_score
    const fouls = slot === 1 ? m.p1_fouls : m.p2_fouls
    const aka = slot === 1
    return (
      <div className={`flex flex-1 flex-col rounded-2xl p-5 text-white ${aka ? 'bg-red-600' : 'bg-blue-600'}`}>
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-xs font-bold tracking-widest opacity-80">{aka ? 'AKA' : 'AO'}</p>
            <p className="truncate text-2xl font-semibold">{nameOf(c, id)}</p>
            <p className="truncate text-sm opacity-80">{dojoOf(c, id)}</p>
          </div>
          {m.senshu_entry_id === id && <span className="rounded-full bg-amber-400 px-3 py-1 text-xs font-bold text-amber-950">SENSHU</span>}
        </div>
        <p className="my-4 text-center text-8xl font-bold tabular-nums">{score}</p>
        {!done && (
          <>
            <ScoreButtons
              disabled={busy}
              strikes={strikes ?? []}
              onScore={(marks, strike) => run(async () => {
                const w = await addScore(m.id, id, marks, strike)
                if (w) toast.success(`${nameOf(c, w)} wins by 8-point lead`)
              })}
            />
            <div className="mt-3 flex gap-2">
              <button disabled={busy || score <= 0} onClick={() => run(() => addScore(m.id, id, -1, null))} className="flex-1 rounded-lg bg-white/15 py-2 text-sm font-semibold hover:bg-white/25 disabled:opacity-40">−1</button>
            </div>
          </>
        )}
        <div className="mt-4">
          <p className="mb-1 text-xs font-semibold opacity-80">Penalties</p>
          <div className="flex gap-2">
            {FOULS.map((f) => {
              const on = fouls.includes(f)
              return (
                <button
                  key={f}
                  title={FOUL_HELP[f]}
                  disabled={done || busy}
                  onClick={() => run(async () => {
                    const next = on ? fouls.filter((x) => x !== f) : [...fouls, f]
                    await setFouls(m.id, slot, next)
                    if (!on && f === 'H' && confirm(`Hansoku: award the match to ${nameOf(c, other)}?`)) {
                      await completeMatch(m.id, other, 'disqualification')
                    }
                  })}
                  className={`flex-1 rounded-lg py-2 text-sm font-bold ${on ? 'bg-amber-400 text-amber-950' : 'bg-white/15 hover:bg-white/25'} disabled:opacity-60`}
                >
                  {f}
                </button>
              )
            })}
          </div>
        </div>
        {!done && (
          <button
            disabled={busy}
            onClick={() => confirm(`Award the match to ${nameOf(c, id)}?`) && declare.mutate({ winner: id, by: 'referee' })}
            className="mt-4 rounded-lg border border-white/40 py-2 text-sm font-semibold hover:bg-white/10"
          >
            Declare {aka ? 'AKA' : 'AO'} winner
          </button>
        )}
      </div>
    )
  }

  const running = !!m.clock_started_at
  return (
    <div className="mx-auto max-w-6xl">
      {header}
      <div className="mb-4 flex flex-col items-center gap-3 rounded-2xl bg-ink p-5 text-white">
        <p className={`font-mono text-7xl font-bold tabular-nums ${remaining <= 15_000 && m.status === 'ongoing' ? 'text-red-400' : ''}`}>{fmtClock(remaining)}</p>
        {!done && (
          <div className="flex flex-wrap justify-center gap-2">
            {running ? (
              <Button variant="secondary" disabled={busy} onClick={() => run(() => clock.pause(m))}>Pause</Button>
            ) : (
              <Button disabled={busy || remaining <= 0} onClick={() => run(() => clock.start(m))}>{m.status === 'pending' ? 'Start match' : 'Resume'}</Button>
            )}
            <Button variant="secondary" disabled={busy || running} onClick={() => run(() => clock.reset(m))}>Reset</Button>
            <Button variant="secondary" disabled={busy} onClick={() => run(() => clock.adjust(m, -10_000))}>−10s</Button>
            <Button variant="secondary" disabled={busy} onClick={() => run(() => clock.adjust(m, 10_000))}>+10s</Button>
            <Button variant="secondary" disabled={busy || data.scores.length === 0} onClick={() => run(() => undoLastScore(m.id))}>Undo last score</Button>
          </div>
        )}
      </div>

      <div className="flex flex-col gap-4 md:flex-row">
        {side(1)}
        {side(2)}
      </div>

      {tie && !done && (
        <div className="mt-4 rounded-xl border border-amber-300 bg-amber-50 p-4">
          <p className="font-semibold text-amber-900">Time up with level scores and no senshu. The referees decide (Hantei).</p>
          <div className="mt-3 flex gap-2">
            <Button className="bg-red-600 hover:bg-red-700" onClick={() => declare.mutate({ winner: m.player1_entry_id!, by: 'referee' })}>AKA wins</Button>
            <Button className="bg-blue-600 hover:bg-blue-700" onClick={() => declare.mutate({ winner: m.player2_entry_id!, by: 'referee' })}>AO wins</Button>
          </div>
        </div>
      )}
      {done && <Result winner={nameOf(c, m.winner_entry_id)} by={m.decided_by} onNext={() => navigate(back)} />}
    </div>
  )
}

function ScoreButtons({ strikes, disabled, onScore }: {
  strikes: { id: number; name: string; marks: number }[]; disabled: boolean; onScore: (marks: number, strike: number | null) => void
}) {
  const [strike, setStrike] = useState<string>('')
  const chosen = strikes.find((s) => String(s.id) === strike)
  return (
    <div>
      <div className="grid grid-cols-3 gap-2">
        {POINTS.map((p) => (
          <button
            key={p.marks}
            disabled={disabled || (!!chosen && chosen.marks !== p.marks)}
            onClick={() => { onScore(p.marks, chosen?.marks === p.marks ? chosen.id : null); setStrike('') }}
            className="rounded-xl bg-white py-4 text-center text-ink shadow hover:bg-gray-100 disabled:opacity-40"
          >
            <span className="block text-2xl font-bold">+{p.marks}</span>
            <span className="block text-xs font-medium text-gray-600">{p.label}</span>
          </button>
        ))}
      </div>
      <select
        value={strike}
        onChange={(e) => setStrike(e.target.value)}
        className="mt-2 w-full rounded-lg border-0 bg-white/15 px-3 py-2 text-sm text-white [&>option]:text-ink"
        aria-label="Technique (optional)"
      >
        <option value="">Technique (optional)</option>
        {strikes.map((s) => <option key={s.id} value={s.id}>{s.name} (+{s.marks})</option>)}
      </select>
    </div>
  )
}

function Result({ winner, by, onNext }: { winner: string; by: string | null; onNext: () => void }) {
  return (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-green-200 bg-green-50 p-4">
      <p className="text-green-900"><b>{winner}</b> wins{by ? ` · ${DECIDED_BY_LABEL[by] ?? by}` : ''}</p>
      <Button onClick={onNext}>Back</Button>
    </div>
  )
}

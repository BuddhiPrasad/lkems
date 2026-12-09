// Tournament entries: dojos, coaches and associations enter their students (or teams)
// into events. Eligibility (gender, age, belt, weight) is checked here and again by the database.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { useAuth } from '@/auth/AuthProvider'
import { useMyOrg } from '@/auth/useMyOrg'
import { Badge, BeltChip, Button, Card, EmptyState, Field, Input, PageHeader, Select, Spinner } from '@/components/ui'
import { ageOn, entriesClosedReason, entryProblem, eventLimits, studentName, tournamentDay, type EntryStudent } from '@/lib/entries'
import { fmtDateTime } from '@/lib/format'
import { useBelts } from '@/lib/lookups'
import { supabase, unwrap } from '@/lib/supabase'
import type { Belt, Row, Tournament, TournamentEvent } from '@/lib/types'

interface Dojo { id: string; name: string; association_id: string }
interface Entry {
  id: string
  event_id: string
  student_id: string | null
  team_id: string | null
  dojo_id: string
  approval_status: string
  team: { id: string; name: string; members: { student_id: string }[] } | null
}

const STUDENT_COLS = 'id, dojo_id, first_name, last_name, gender, date_of_birth, weight_kg, belt_id'

/** Dojos the signed-in user can enter students for. */
function useEnterableDojos(t: Tournament | undefined, canManage: boolean) {
  const { profile } = useAuth()
  const org = useMyOrg()
  return useQuery({
    queryKey: ['enterable-dojos', t?.id, profile?.id, canManage, !!org.data],
    enabled: !!t && !!profile && !org.isLoading,
    queryFn: async (): Promise<Dojo[]> => {
      const o = (org.data ?? {}) as Record<string, Row | null>
      let q = supabase.from('dojos').select('id, name, association_id').eq('is_deleted', false).order('name')
      if (o.association) q = q.eq('association_id', o.association.id)
      else if (o.dojo) q = q.eq('id', o.dojo.id)
      else if (o.coach) {
        const links = unwrap(await supabase.from('coach_dojos').select('dojo_id').eq('coach_id', o.coach.id)) as { dojo_id: string }[]
        const ids = [o.coach.home_dojo_id, ...links.map((l) => l.dojo_id)].filter(Boolean)
        q = q.in('id', ids.length ? ids : ['00000000-0000-0000-0000-000000000000'])
      } else if (!canManage) return []
      let dojos = unwrap(await q) as Dojo[]
      if (t!.request_type === 'in_association') dojos = dojos.filter((d) => d.association_id === t!.association_id)
      return dojos
    },
  })
}

export function EntriesPage() {
  const { id } = useParams<{ id: string }>()
  const belts = useBelts()
  const [eventId, setEventId] = useState<string | null>(null)
  const [dojoFilter, setDojoFilter] = useState('')

  const base = useQuery({
    queryKey: ['entries-base', id],
    queryFn: async () => {
      const [t, events, draws, canManage] = await Promise.all([
        supabase.from('tournaments').select('*').eq('id', id!).single().then(unwrap),
        supabase.from('events').select('*').eq('tournament_id', id!).order('sort_order').order('name').then(unwrap),
        supabase.from('draws').select('event_id').eq('tournament_id', id!).then(unwrap),
        supabase.rpc('can_manage_tournament', { p_tournament: id! }).then(unwrap),
      ])
      return {
        t: t as Tournament & { is_completed: boolean },
        events: events as TournamentEvent[],
        drawn: new Set((draws as { event_id: string }[]).map((d) => d.event_id)),
        canManage: !!canManage,
      }
    },
  })
  const dojos = useEnterableDojos(base.data?.t, base.data?.canManage ?? false)
  const dojoIds = useMemo(() => (dojos.data ?? []).map((d) => d.id), [dojos.data])

  const people = useQuery({
    queryKey: ['entries-people', id, dojoIds],
    enabled: dojos.isSuccess,
    queryFn: async () => {
      if (!dojoIds.length) return { students: [] as EntryStudent[], entries: [] as Entry[] }
      const [students, entries] = await Promise.all([
        supabase.from('students').select(STUDENT_COLS).in('dojo_id', dojoIds).eq('is_deleted', false).order('first_name').then(unwrap),
        supabase.from('event_entries')
          .select('id, event_id, student_id, team_id, dojo_id, approval_status, team:teams(id, name, members:team_members(student_id))')
          .eq('tournament_id', id!).in('dojo_id', dojoIds).then(unwrap),
      ])
      return { students: students as EntryStudent[], entries: entries as unknown as Entry[] }
    },
  })

  if (base.isLoading || dojos.isLoading || people.isLoading || !belts.data) return <Spinner />
  if (!base.data) return <EmptyState title="Tournament not found" />
  const { t, events, drawn, canManage } = base.data
  const closed = entriesClosedReason(t)
  const beltMap = new Map(belts.data.map((b) => [b.id, b]))
  const visibleDojos = (dojos.data ?? []).filter((d) => !dojoFilter || d.id === dojoFilter)
  const students = (people.data?.students ?? []).filter((s) => visibleDojos.some((d) => d.id === s.dojo_id))
  const entries = (people.data?.entries ?? []).filter((e) => visibleDojos.some((d) => d.id === e.dojo_id))
  const selected = events.find((e) => e.id === eventId) ?? events[0]

  return (
    <div>
      <PageHeader
        title="Enter students"
        subtitle={t.name}
        actions={<Link to={`/tournaments/${t.id}/draws`}><Button variant="secondary">View draws</Button></Link>}
      />
      <div className="mb-4 flex flex-wrap items-center gap-3 text-sm">
        {t.assign_deadline && <Badge tone={closed ? 'red' : 'blue'}>Entry deadline {fmtDateTime(t.assign_deadline)}</Badge>}
        {closed && !canManage && <Badge tone="red">{closed}</Badge>}
        {closed && canManage && <span className="text-gray-500">{closed} for dojos and coaches. As an organiser you can still add entries.</span>}
        {(dojos.data?.length ?? 0) > 1 && (
          <div className="ml-auto w-64">
            <Select value={dojoFilter} onChange={(e) => setDojoFilter(e.target.value)}>
              <option value="">All my dojos ({dojos.data!.length})</option>
              {dojos.data!.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </Select>
          </div>
        )}
      </div>

      {!dojos.data?.length ? (
        <EmptyState title="No dojos to enter from">
          {t.request_type === 'in_association'
            ? 'This tournament is only for dojos of the host association.'
            : 'Your login is not linked to a dojo, coach or association record.'}
        </EmptyState>
      ) : !events.length ? (
        <EmptyState title="This tournament has no events yet" />
      ) : (
        <div className="grid gap-6 lg:grid-cols-[18rem_1fr]">
          <nav className="space-y-1">
            {events.map((e) => {
              const mine = entries.filter((x) => x.event_id === e.id).length
              return (
                <button
                  key={e.id}
                  onClick={() => setEventId(e.id)}
                  className={`flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm ${
                    selected?.id === e.id ? 'bg-brand-500 text-white' : 'bg-white text-gray-800 hover:bg-brand-50'
                  }`}
                >
                  <span className="min-w-0 flex-1 truncate">{e.name}</span>
                  {drawn.has(e.id) && <span title="Draw made: entries are locked">🔒</span>}
                  <span className={`rounded-full px-2 text-xs ${selected?.id === e.id ? 'bg-white/20' : 'bg-gray-100 text-gray-600'}`}>{mine}</span>
                </button>
              )
            })}
          </nav>
          {selected && (
            <EventPanel
              key={selected.id}
              t={t}
              ev={selected}
              belts={beltMap}
              dojos={visibleDojos}
              students={students}
              entries={entries.filter((x) => x.event_id === selected.id)}
              locked={drawn.has(selected.id) ? 'The draw for this event is made, so its entries are locked.' : closed && !canManage ? closed : null}
            />
          )}
        </div>
      )}
    </div>
  )
}

function StudentLine({ s, belts, t }: { s: EntryStudent; belts: Map<number, Belt>; t: Tournament }) {
  const belt = s.belt_id != null ? belts.get(s.belt_id) : undefined
  return (
    <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-1">
      <span className="font-medium">{studentName(s)}</span>
      <span className="text-xs text-gray-500">{s.date_of_birth ? `${ageOn(s.date_of_birth, tournamentDay(t))} yrs` : 'no DOB'}</span>
      <span className="text-xs"><BeltChip name={belt?.name} color={belt?.color_hex} /></span>
      {s.weight_kg != null && <span className="text-xs text-gray-500">{Number(s.weight_kg)} kg</span>}
    </span>
  )
}

function EventPanel({ t, ev, belts, dojos, students, entries, locked }: {
  t: Tournament
  ev: TournamentEvent
  belts: Map<number, Belt>
  dojos: Dojo[]
  students: EntryStudent[]
  entries: Entry[]
  locked: string | null
}) {
  const qc = useQueryClient()
  const refresh = () => qc.invalidateQueries({ queryKey: ['entries-people'] })
  const dojoName = (dojoId: string) => dojos.find((d) => d.id === dojoId)?.name ?? ''
  const assocOf = (dojoId: string) => dojos.find((d) => d.id === dojoId)?.association_id
  const problem = (s: EntryStudent) => entryProblem(s, ev, t, belts, assocOf(s.dojo_id))

  return (
    <Card>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold">{ev.name}</h2>
          <p className="text-sm text-gray-500">{eventLimits(ev, belts)}</p>
        </div>
        <div className="flex gap-2">
          <Badge tone="blue">{ev.kind === 'kata' ? 'Kata' : 'Kumite'}</Badge>
          <Badge>{ev.is_solo ? 'Solo' : 'Team'}</Badge>
        </div>
      </div>
      {locked && <p className="mb-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">{locked}</p>}
      {ev.is_solo ? (
        <SoloEntries ev={ev} t={t} belts={belts} students={students} entries={entries} locked={!!locked} problem={problem} dojoName={dojoName} refresh={refresh} />
      ) : (
        <TeamEntries ev={ev} t={t} belts={belts} dojos={dojos} students={students} entries={entries} locked={!!locked} problem={problem} refresh={refresh} />
      )}
    </Card>
  )
}

function useApprove(refresh: () => void) {
  return useMutation({
    mutationFn: async (entryId: string) => unwrap(await supabase.from('event_entries').update({ approval_status: 'approved' }).eq('id', entryId)),
    onSuccess: () => { toast.success('Entry approved'); refresh() },
    onError: (e: Error) => toast.error(e.message),
  })
}

function SoloEntries({ ev, t, belts, students, entries, locked, problem, dojoName, refresh }: {
  ev: TournamentEvent
  t: Tournament
  belts: Map<number, Belt>
  students: EntryStudent[]
  entries: Entry[]
  locked: boolean
  problem: (s: EntryStudent) => string | null
  dojoName: (id: string) => string
  refresh: () => void
}) {
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const entered = new Set(entries.map((e) => e.student_id))
  const byId = new Map(students.map((s) => [s.id, s]))
  const candidates = students.filter((s) => !entered.has(s.id))
  const eligible = candidates.filter((s) => !problem(s))
  const ineligible = candidates.filter((s) => problem(s))

  const enter = useMutation({
    mutationFn: async (ids: string[]) =>
      unwrap(await supabase.from('event_entries').insert(ids.map((sid) => ({
        event_id: ev.id, tournament_id: t.id, student_id: sid, dojo_id: byId.get(sid)!.dojo_id, approval_status: 'approved',
      })))),
    onSuccess: (_d, ids) => { toast.success(`Entered ${ids.length} student${ids.length === 1 ? '' : 's'}`); setPicked(new Set()); refresh() },
    onError: (e: Error) => toast.error(e.message),
  })
  const withdraw = useMutation({
    mutationFn: async (entryId: string) => unwrap(await supabase.from('event_entries').delete().eq('id', entryId)),
    onSuccess: () => { toast.success('Entry withdrawn'); refresh() },
    onError: (e: Error) => toast.error(e.message),
  })
  const approve = useApprove(refresh)
  const toggle = (sid: string) => setPicked((p) => { const n = new Set(p); if (n.has(sid)) n.delete(sid); else n.add(sid); return n })

  return (
    <div className="space-y-6">
      <section>
        <h3 className="mb-2 text-sm font-semibold text-gray-700">Entered ({entries.length})</h3>
        {!entries.length ? <p className="text-sm text-gray-500">No entries yet.</p> : (
          <ul className="divide-y divide-gray-100 rounded-lg border border-gray-200">
            {entries.map((e) => {
              const s = e.student_id ? byId.get(e.student_id) : undefined
              return (
                <li key={e.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                  {s ? <StudentLine s={s} belts={belts} t={t} /> : <span className="flex-1 text-gray-500">Student</span>}
                  <span className="hidden text-xs text-gray-500 sm:inline">{dojoName(e.dojo_id)}</span>
                  {e.approval_status === 'pending' && !locked && <Button variant="secondary" onClick={() => approve.mutate(e.id)} disabled={approve.isPending}>Approve</Button>}
                  {e.approval_status !== 'approved' && <Badge tone={e.approval_status === 'denied' ? 'red' : 'amber'}>{e.approval_status === 'pending' ? 'Waiting for approval' : e.approval_status}</Badge>}
                  {!locked && <Button variant="ghost" onClick={() => withdraw.mutate(e.id)} disabled={withdraw.isPending}>Withdraw</Button>}
                </li>
              )
            })}
          </ul>
        )}
      </section>

      {!locked && (
        <section>
          <div className="mb-2 flex flex-wrap items-center gap-3">
            <h3 className="text-sm font-semibold text-gray-700">Eligible students ({eligible.length})</h3>
            {eligible.length > 0 && (
              <button className="text-xs text-brand-600 hover:underline" onClick={() => setPicked(picked.size === eligible.length ? new Set() : new Set(eligible.map((s) => s.id)))}>
                {picked.size === eligible.length ? 'Clear' : 'Select all'}
              </button>
            )}
            <Button className="ml-auto" disabled={!picked.size || enter.isPending} onClick={() => enter.mutate([...picked])}>
              {enter.isPending ? 'Entering…' : `Enter ${picked.size || ''} selected`}
            </Button>
          </div>
          {!eligible.length ? <p className="text-sm text-gray-500">No more students fit this event.</p> : (
            <ul className="divide-y divide-gray-100 rounded-lg border border-gray-200">
              {eligible.map((s) => (
                <li key={s.id}>
                  <label className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-gray-50">
                    <input type="checkbox" checked={picked.has(s.id)} onChange={() => toggle(s.id)} className="h-4 w-4 accent-brand-500" />
                    <StudentLine s={s} belts={belts} t={t} />
                    <span className="hidden text-xs text-gray-500 sm:inline">{dojoName(s.dojo_id)}</span>
                  </label>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {!locked && ineligible.length > 0 && <NotEligible list={ineligible} problem={problem} belts={belts} t={t} />}
    </div>
  )
}

function NotEligible({ list, problem, belts, t }: { list: EntryStudent[]; problem: (s: EntryStudent) => string | null; belts: Map<number, Belt>; t: Tournament }) {
  return (
    <details className="rounded-lg border border-gray-200">
      <summary className="cursor-pointer px-3 py-2 text-sm font-semibold text-gray-700">Not eligible ({list.length})</summary>
      <ul className="divide-y divide-gray-100 border-t border-gray-100">
        {list.map((s) => (
          <li key={s.id} className="flex items-center gap-3 px-3 py-2 text-sm text-gray-500">
            <StudentLine s={s} belts={belts} t={t} />
            <span className="text-xs text-red-600">{problem(s)}</span>
          </li>
        ))}
      </ul>
    </details>
  )
}

function TeamEntries({ ev, t, belts, dojos, students, entries, locked, problem, refresh }: {
  ev: TournamentEvent
  t: Tournament
  belts: Map<number, Belt>
  dojos: Dojo[]
  students: EntryStudent[]
  entries: Entry[]
  locked: boolean
  problem: (s: EntryStudent) => string | null
  refresh: () => void
}) {
  const size = ev.team_size ?? 3
  const [dojoId, setDojoId] = useState(dojos[0]?.id ?? '')
  const dojo = dojos.find((d) => d.id === dojoId)
  const teamCount = entries.filter((e) => e.dojo_id === dojoId).length
  const [name, setName] = useState('')
  const [picked, setPicked] = useState<string[]>([])
  const byId = new Map(students.map((s) => [s.id, s]))
  const inTeam = new Set(entries.flatMap((e) => e.team?.members.map((m) => m.student_id) ?? []))
  const pool = students.filter((s) => s.dojo_id === dojoId && !inTeam.has(s.id))
  const eligible = pool.filter((s) => !problem(s))
  const ineligible = pool.filter((s) => problem(s))
  const defaultName = `${dojo?.name ?? 'Team'} ${String.fromCharCode(65 + teamCount)}`

  const create = useMutation({
    mutationFn: async () => {
      const team = unwrap(await supabase.from('teams').insert({ event_id: ev.id, dojo_id: dojoId, name: name.trim() || defaultName }).select('id').single()) as { id: string }
      try {
        unwrap(await supabase.from('team_members').insert(picked.map((sid) => ({ team_id: team.id, student_id: sid }))))
        unwrap(await supabase.from('event_entries').insert({ event_id: ev.id, tournament_id: t.id, team_id: team.id, dojo_id: dojoId, approval_status: 'approved' }))
      } catch (e) {
        await supabase.from('teams').delete().eq('id', team.id)
        throw e
      }
    },
    onSuccess: () => { toast.success('Team entered'); setPicked([]); setName(''); refresh() },
    onError: (e: Error) => toast.error(e.message),
  })
  const withdraw = useMutation({
    mutationFn: async (teamId: string) => unwrap(await supabase.from('teams').delete().eq('id', teamId)),
    onSuccess: () => { toast.success('Team withdrawn'); refresh() },
    onError: (e: Error) => toast.error(e.message),
  })
  const approve = useApprove(refresh)
  const toggle = (sid: string) =>
    setPicked((p) => (p.includes(sid) ? p.filter((x) => x !== sid) : p.length < size ? [...p, sid] : p))

  return (
    <div className="space-y-6">
      <section>
        <h3 className="mb-2 text-sm font-semibold text-gray-700">Teams entered ({entries.length})</h3>
        {!entries.length ? <p className="text-sm text-gray-500">No teams yet.</p> : (
          <ul className="divide-y divide-gray-100 rounded-lg border border-gray-200">
            {entries.map((e) => (
              <li key={e.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                <span className="min-w-0 flex-1">
                  <span className="font-medium">{e.team?.name}</span>
                  <span className="ml-3 text-xs text-gray-500">
                    {e.team?.members.map((m) => (byId.get(m.student_id) ? studentName(byId.get(m.student_id)!) : 'student from another dojo')).join(', ')}
                  </span>
                </span>
                {e.approval_status === 'pending' && !locked && <Button variant="secondary" onClick={() => approve.mutate(e.id)} disabled={approve.isPending}>Approve</Button>}
                {e.approval_status !== 'approved' && <Badge tone="amber">{e.approval_status === 'pending' ? 'Waiting for approval' : e.approval_status}</Badge>}
                {!locked && e.team && <Button variant="ghost" onClick={() => withdraw.mutate(e.team!.id)} disabled={withdraw.isPending}>Withdraw</Button>}
              </li>
            ))}
          </ul>
        )}
      </section>

      {!locked && (
        <section className="rounded-lg border border-gray-200 p-4">
          <h3 className="mb-3 text-sm font-semibold text-gray-700">New team ({picked.length}/{size} members)</h3>
          <div className="mb-3 grid gap-3 sm:grid-cols-2">
            {dojos.length > 1 && (
              <Field label="Dojo">
                <Select value={dojoId} onChange={(e) => { setDojoId(e.target.value); setPicked([]) }}>
                  {dojos.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                </Select>
              </Field>
            )}
            <Field label="Team name">
              <Input value={name} placeholder={defaultName} onChange={(e) => setName(e.target.value)} />
            </Field>
          </div>
          {!eligible.length ? <p className="text-sm text-gray-500">No more students from this dojo fit this event.</p> : (
            <ul className="mb-3 divide-y divide-gray-100 rounded-lg border border-gray-200">
              {eligible.map((s) => (
                <li key={s.id}>
                  <label className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-gray-50">
                    <input type="checkbox" checked={picked.includes(s.id)} disabled={!picked.includes(s.id) && picked.length >= size}
                      onChange={() => toggle(s.id)} className="h-4 w-4 accent-brand-500" />
                    <StudentLine s={s} belts={belts} t={t} />
                  </label>
                </li>
              ))}
            </ul>
          )}
          <Button disabled={picked.length !== size || create.isPending} onClick={() => create.mutate()}>
            {create.isPending ? 'Entering…' : picked.length === size ? 'Enter team' : `Pick ${size - picked.length} more`}
          </Button>
          {ineligible.length > 0 && <div className="mt-4"><NotEligible list={ineligible} problem={problem} belts={belts} t={t} /></div>}
        </section>
      )}
    </div>
  )
}

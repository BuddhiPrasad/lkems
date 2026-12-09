// Pages for association, dojo/school, coach, event organizer and referee accounts.
import { useQuery } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '@/auth/AuthProvider'
import { useMyOrg } from '@/auth/useMyOrg'
import { CrudTable } from '@/components/CrudTable'
import { Badge, EmptyState, PageHeader, Spinner, Stat } from '@/components/ui'
import { supabase } from '@/lib/supabase'
import type { Row } from '@/lib/types'
import { CoachesTable, DojosTable, StudentsTable } from './shared/org'
import { MyRequestsTable, TournamentsList } from './shared/tournaments'

/** Waits for the signed-in user's org record; explains if it isn't linked yet. */
function WithOrg({ pick, children }: { pick: 'association' | 'dojo' | 'coach' | 'organizer'; children: (org: Row) => ReactNode }) {
  const { data, isLoading } = useMyOrg()
  if (isLoading) return <Spinner />
  const org = (data as Record<string, Row | null> | undefined)?.[pick]
  if (!org) {
    return (
      <EmptyState title="Your account is not linked yet">
        Ask the LKEMS administrator to link your login to your {pick === 'organizer' ? 'organization' : pick} record.
      </EmptyState>
    )
  }
  return <>{children(org)}</>
}

const headCount = async (table: string, f: (q: any) => any) => {
  const { count } = await f(supabase.from(table).select('id', { count: 'exact', head: true }).eq('is_deleted', false))
  return count ?? 0
}

// ---------------------------------------------------------------- Association
function AssociationDashboardInner({ a }: { a: Row }) {
  const { data } = useQuery({
    queryKey: ['assoc-dashboard', a.id],
    queryFn: async () => ({
      dojos: await headCount('dojos', (q) => q.eq('association_id', a.id)),
      coaches: await headCount('coaches', (q) => q.eq('association_id', a.id)),
      students: (await supabase.from('students').select('id, dojo:dojos!inner(association_id)', { count: 'exact', head: true }).eq('is_deleted', false).eq('dojo.association_id', a.id)).count ?? 0,
    }),
  })
  return (
    <div>
      <PageHeader title={a.name} subtitle="Association dashboard" />
      {data ? (
        <div className="grid gap-4 sm:grid-cols-3">
          <Stat label="Dojos & Schools" value={data.dojos} />
          <Stat label="Coaches" value={data.coaches} />
          <Stat label="Students" value={data.students} />
        </div>
      ) : <Spinner />}
    </div>
  )
}
export const AssociationDashboard = () => <WithOrg pick="association">{(a) => <AssociationDashboardInner a={a} />}</WithOrg>
export const AssociationDojos = () => <WithOrg pick="association">{(a) => <DojosTable associationId={a.id} />}</WithOrg>
export const AssociationCoaches = () => <WithOrg pick="association">{(a) => <CoachesTable associationId={a.id} />}</WithOrg>
export const AssociationStudents = () => <WithOrg pick="association">{(a) => <StudentsTable associationId={a.id} readOnly />}</WithOrg>
export const AssociationRequests = () => <WithOrg pick="association">{(a) => <MyRequestsTable associationId={a.id} />}</WithOrg>
export const AssociationTournaments = () => (
  <WithOrg pick="association">
    {(a) => <TournamentsList filter={(q) => q.or(`association_id.eq.${a.id},and(status.eq.approved,is_published.eq.true)`)} canScore={(t) => t.association_id === a.id} canEnter={(t) => t.request_type === 'all_island' || t.association_id === a.id} />}
  </WithOrg>
)

// ---------------------------------------------------------------- Dojo / School
function DojoDashboardInner({ d }: { d: Row }) {
  const { data } = useQuery({
    queryKey: ['dojo-dashboard', d.id],
    queryFn: async () => ({
      students: await headCount('students', (q) => q.eq('dojo_id', d.id)),
      coaches: await headCount('coaches', (q) => q.eq('home_dojo_id', d.id)),
    }),
  })
  return (
    <div>
      <PageHeader title={d.name} subtitle={`${d.is_dojo ? 'Dojo' : 'School'} · ${d.association?.name ?? ''}`} />
      {data ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <Stat label="Students" value={data.students} />
          <Stat label="Coaches" value={data.coaches} />
        </div>
      ) : <Spinner />}
    </div>
  )
}
export const DojoDashboard = () => <WithOrg pick="dojo">{(d) => <DojoDashboardInner d={d} />}</WithOrg>
export const DojoStudents = () => <WithOrg pick="dojo">{(d) => <StudentsTable dojoId={d.id} />}</WithOrg>
export const DojoCoaches = () => <WithOrg pick="dojo">{(d) => <CoachesTable dojoId={d.id} associationId={d.association_id} />}</WithOrg>
export const DojoTournaments = () => <TournamentsList filter={(q) => q.eq('status', 'approved').eq('is_published', true)} canEnter />

// ---------------------------------------------------------------- Coach
export const CoachDashboard = () => (
  <WithOrg pick="coach">
    {(c) => (
      <div>
        <PageHeader title={`Welcome, ${c.first_name}`} subtitle="Coach dashboard" />
        <StudentsTable coachId={c.id} title="My students" readOnly />
      </div>
    )}
  </WithOrg>
)
export const CoachStudents = () => <WithOrg pick="coach">{(c) => <StudentsTable coachId={c.id} title="Assigned Students" />}</WithOrg>
function CoachDojosInner({ c }: { c: Row }) {
  const { data: ids } = useQuery({
    queryKey: ['coach-dojo-ids', c.id],
    queryFn: async () => {
      const { data } = await supabase.from('coach_dojos').select('dojo_id').eq('coach_id', c.id)
      return [...new Set([c.home_dojo_id, ...(data ?? []).map((r) => r.dojo_id)].filter(Boolean))] as string[]
    },
  })
  if (!ids) return <Spinner />
  return (
    <CrudTable
      title="Assigned Dojos"
      table="dojos"
      queryKey={['coach-dojos', c.id, ids.join()]}
      select="*, association:associations(name)"
      filter={(q) => q.in('id', ids.length ? ids : ['00000000-0000-0000-0000-000000000000'])}
      orderBy={{ column: 'name', ascending: true }}
      canCreate={false}
      canEdit={false}
      canDelete={false}
      emptyText="No dojos assigned yet"
      columns={[
        { key: 'name', label: 'Name', render: (r) => <span className="font-medium">{r.name}</span> },
        { key: 'home', label: '', render: (r) => (r.id === c.home_dojo_id ? <Badge tone="blue">Home dojo</Badge> : null) },
        { key: 'association', label: 'Association', render: (r) => r.association?.name },
        { key: 'contact_no', label: 'Contact' },
      ]}
    />
  )
}
export const CoachDojos = () => <WithOrg pick="coach">{(c) => <CoachDojosInner c={c} />}</WithOrg>
export const CoachTournaments = DojoTournaments

// ---------------------------------------------------------------- Event organizer
export const OrganizerDashboard = () => (
  <WithOrg pick="organizer">
    {(o) => <PageHeader title={o.organization_name} subtitle="Event organizer dashboard" />}
  </WithOrg>
)
export const OrganizerRequests = () => <WithOrg pick="organizer">{(o) => <MyRequestsTable eventOrganizerId={o.id} />}</WithOrg>
export const OrganizerTournaments = () => (
  <WithOrg pick="organizer">{(o) => <TournamentsList filter={(q) => q.eq('event_organizer_id', o.id)} canScore />}</WithOrg>
)

// ---------------------------------------------------------------- Referee
export function RefereeDashboard() {
  const { profile } = useAuth()
  const { data, isLoading } = useQuery({
    queryKey: ['referee-mats', profile?.id],
    enabled: !!profile,
    queryFn: async () => {
      const { data: me } = await supabase.from('referees').select('id').eq('user_id', profile!.id).eq('is_deleted', false).maybeSingle()
      if (!me) return null
      const [{ data: crew }, { data: led }] = await Promise.all([
        supabase.from('mat_referees').select('mat_id').eq('referee_id', me.id),
        supabase.from('mats').select('id').or(`manager_referee_id.eq.${me.id},third_umpire_referee_id.eq.${me.id}`),
      ])
      const ids = [...new Set([...(crew ?? []).map((r) => r.mat_id), ...(led ?? []).map((r) => r.id)])]
      if (!ids.length) return []
      const { data: mats } = await supabase.from('mats').select('id, name, tournament:tournaments(id, name, starts_at, is_deleted)').in('id', ids)
      return (mats ?? []) as Row[]
    },
  })
  return (
    <div>
      <PageHeader title={`Welcome, ${profile?.first_name ?? 'referee'}`} subtitle="Your mats" />
      {isLoading ? <Spinner /> : data == null ? (
        <EmptyState title="Your login is not linked to a referee yet">Ask the LKEMS administrator to link it from the Referee Council.</EmptyState>
      ) : data.length === 0 ? (
        <EmptyState title="You are not on any mat yet" />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {data.filter((m) => !m.tournament?.is_deleted).map((m) => (
            <div key={m.id} className="rounded-xl border border-gray-200 bg-white p-4">
              <p className="font-semibold">{m.name}</p>
              <p className="text-sm text-gray-500">{m.tournament?.name}</p>
              <div className="mt-3 flex gap-2">
                <Link to={`/tournaments/${m.tournament?.id}/mats`} className="rounded-lg bg-brand-500 px-4 py-2 text-sm font-medium text-white hover:bg-brand-600">Mat control</Link>
                <a href={`/scoreboard/mat/${m.id}`} target="_blank" rel="noreferrer" className="rounded-lg px-4 py-2 text-sm font-medium text-brand-600 hover:bg-brand-50">Scoreboard ↗</a>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

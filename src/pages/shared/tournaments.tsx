import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { CrudTable } from '@/components/CrudTable'
import { Badge, Button, Card, EmptyState, Field, Modal, PageHeader, Spinner, StatusBadge, Textarea } from '@/components/ui'
import { fmtDate, fmtDateTime } from '@/lib/format'
import { REQUEST_TYPE_LABELS, requestTypeOptions } from '@/lib/options'
import { supabase, unwrap } from '@/lib/supabase'
import type { Row, Tournament } from '@/lib/types'

// ---------------------------------------------------------------- Requests (association / organizer side)
export function MyRequestsTable({ associationId, eventOrganizerId }: { associationId?: string; eventOrganizerId?: string }) {
  const qc = useQueryClient()
  const submit = useMutation({
    mutationFn: async (id: string) => unwrap(await supabase.from('tournament_requests').update({ status: 'waiting_for_approval' }).eq('id', id)),
    onSuccess: () => {
      toast.success('Sent for approval')
      qc.invalidateQueries({ queryKey: ['requests'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })
  const owner = associationId ? { association_id: associationId } : { event_organizer_id: eventOrganizerId }
  return (
    <CrudTable
      title="Request Tournaments"
      subtitle="Ask LKEMS to host a tournament. Save a draft, then send it for approval."
      table="tournament_requests"
      queryKey={['requests', associationId ?? eventOrganizerId]}
      softDelete={false}
      filter={(q) => (associationId ? q.eq('association_id', associationId) : q.eq('event_organizer_id', eventOrganizerId))}
      fixed={{ ...owner, status: 'draft' }}
      createLabel="New request"
      emptyText="No tournament requests yet"
      canEdit={(r) => r.status === 'draft'}
      canDelete={(r) => r.status === 'draft'}
      columns={[
        { key: 'name', label: 'Tournament', render: (r) => <span className="font-medium">{r.name}</span> },
        { key: 'request_type', label: 'Type', render: (r) => REQUEST_TYPE_LABELS[r.request_type as keyof typeof REQUEST_TYPE_LABELS] },
        { key: 'dates', label: 'Preferred dates', render: (r) => `${fmtDate(r.preferred_start)} – ${fmtDate(r.preferred_end)}` },
        { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
        { key: 'deny_reason', label: 'Reason', render: (r) => (r.status === 'denied' ? <span className="text-red-700">{r.deny_reason}</span> : '—') },
      ]}
      rowActions={(r) =>
        r.status === 'draft' ? (
          <Button variant="ghost" onClick={() => submit.mutate(r.id)}>Send for approval</Button>
        ) : null
      }
      fields={[
        { name: 'name', label: 'Tournament name', required: true, full: true },
        {
          name: 'request_type',
          label: 'Type',
          type: 'select',
          required: true,
          options: associationId ? requestTypeOptions : requestTypeOptions.filter((o) => o.value === 'all_island'),
        },
        { name: 'location', label: 'Location' },
        { name: 'preferred_start', label: 'Preferred start', type: 'date' },
        { name: 'preferred_end', label: 'Preferred end', type: 'date' },
        { name: 'description', label: 'Details', type: 'textarea' },
      ]}
    />
  )
}

// ---------------------------------------------------------------- Requests (super admin side)
export function AdminRequestsPage() {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const [denying, setDenying] = useState<Row | null>(null)
  const [reason, setReason] = useState('')

  const { data, isLoading } = useQuery({
    queryKey: ['requests', 'admin'],
    queryFn: async () =>
      unwrap(
        await supabase
          .from('tournament_requests')
          .select('*, association:associations(name), organizer:event_organizers(organization_name)')
          .neq('status', 'draft')
          .order('created_at', { ascending: false }),
      ) as Row[],
  })

  const approve = useMutation({
    mutationFn: async (id: string) => unwrap(await supabase.rpc('approve_request', { p_request: id })) as string,
    onSuccess: (tournamentId) => {
      toast.success('Approved. Set up the tournament next.')
      qc.invalidateQueries({ queryKey: ['requests'] })
      navigate(`/admin/tournaments/${tournamentId}/edit`)
    },
    onError: (e: Error) => toast.error(e.message),
  })
  const deny = useMutation({
    mutationFn: async () => unwrap(await supabase.rpc('deny_request', { p_request: denying!.id, p_reason: reason })),
    onSuccess: () => {
      toast.success('Request denied')
      setDenying(null)
      setReason('')
      qc.invalidateQueries({ queryKey: ['requests'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  return (
    <div>
      <PageHeader title="Requested Tournaments" subtitle="Approve or deny tournament requests from associations and event organizers." />
      {isLoading ? (
        <Spinner />
      ) : !data?.length ? (
        <EmptyState title="No requests yet" />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {data.map((r) => (
            <Card key={r.id}>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-lg font-semibold">{r.name}</p>
                  <p className="text-sm text-gray-500">
                    {r.association?.name ?? r.organizer?.organization_name} · {REQUEST_TYPE_LABELS[r.request_type as keyof typeof REQUEST_TYPE_LABELS]}
                  </p>
                </div>
                <StatusBadge status={r.status} />
              </div>
              <dl className="mt-3 grid grid-cols-2 gap-2 text-sm">
                <dt className="text-gray-500">Location</dt><dd>{r.location ?? '—'}</dd>
                <dt className="text-gray-500">Dates</dt><dd>{fmtDate(r.preferred_start)} – {fmtDate(r.preferred_end)}</dd>
                <dt className="text-gray-500">Sent</dt><dd>{fmtDateTime(r.updated_at)}</dd>
              </dl>
              {r.description && <p className="mt-3 text-sm text-gray-700">{r.description}</p>}
              {r.status === 'denied' && <p className="mt-3 text-sm text-red-700">Reason: {r.deny_reason}</p>}
              <div className="mt-4 flex gap-2">
                {r.status === 'waiting_for_approval' && (
                  <>
                    <Button onClick={() => approve.mutate(r.id)} disabled={approve.isPending}>Approve</Button>
                    <Button variant="secondary" onClick={() => setDenying(r)}>Deny</Button>
                  </>
                )}
                {r.tournament_id && (
                  <Link to={`/admin/tournaments/${r.tournament_id}/edit`}><Button variant="ghost">Open tournament</Button></Link>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}
      <Modal open={!!denying} onClose={() => setDenying(null)} title="Reason for denying">
        <Field label="Reason (the requester will see this)">
          <Textarea value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <div className="mt-4 flex justify-end">
          <Button variant="danger" disabled={!reason.trim() || deny.isPending} onClick={() => deny.mutate()}>Deny request</Button>
        </div>
      </Modal>
    </div>
  )
}

// ---------------------------------------------------------------- Tournament list
export function TournamentsList({ title = 'Tournaments', filter, manageBase, canCreate, canScore, canEnter }: {
  title?: string
  filter?: (q: any) => any
  /** If set, rows link to `${manageBase}/:id/edit`. */
  manageBase?: string
  canCreate?: boolean
  /** Show the Mat control link (organisers and admins). */
  canScore?: boolean | ((t: Row) => boolean)
  /** Show the Enter students link (dojos, coaches, associations). */
  canEnter?: boolean | ((t: Row) => boolean)
}) {
  const navigate = useNavigate()
  const { data, isLoading } = useQuery({
    queryKey: ['tournaments', title],
    queryFn: async () => {
      let q = supabase
        .from('tournaments')
        .select('*, association:associations(name), organizer:event_organizers(organization_name), events(count)')
        .eq('is_deleted', false)
      if (filter) q = filter(q)
      return unwrap(await q.order('starts_at', { ascending: false, nullsFirst: true })) as (Tournament & Row)[]
    },
  })
  const create = useMutation({
    mutationFn: async () =>
      unwrap(await supabase.from('tournaments').insert({ name: 'New tournament', status: 'approved' }).select('id').single()) as { id: string },
    onSuccess: (t) => navigate(`${manageBase}/${t.id}/edit`),
    onError: (e: Error) => toast.error(e.message),
  })

  return (
    <div>
      <PageHeader title={title} actions={canCreate ? <Button onClick={() => create.mutate()}>+ Create tournament</Button> : undefined} />
      {isLoading ? (
        <Spinner />
      ) : !data?.length ? (
        <EmptyState title="No tournaments yet" />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {data.map((t) => {
            return (
              <Card key={t.id} className="flex h-full flex-col">
                <div className="flex items-start gap-3">
                  {t.logo ? (
                    <img src={t.logo} alt="" className="h-12 w-12 rounded-lg object-cover" />
                  ) : (
                    <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-brand-50 font-semibold text-brand-600">{t.name.replace('[TEST] ', '').slice(0, 2).toUpperCase()}</div>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold">{t.name}</p>
                    <p className="truncate text-sm text-gray-500">{t.association?.name ?? t.organizer?.organization_name ?? 'LKEMS'}</p>
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <StatusBadge status={t.status} />
                  <Badge tone="blue">{REQUEST_TYPE_LABELS[t.request_type]}</Badge>
                  {t.is_published && <Badge tone="green">Published</Badge>}
                </div>
                <p className="mt-3 text-sm text-gray-600">{fmtDate(t.starts_at)} – {fmtDate(t.ends_at)} · {t.location ?? 'Location TBC'}</p>
                <p className="mt-1 flex-1 text-sm text-gray-500">{t.events?.[0]?.count ?? 0} events</p>
                <div className="mt-4 flex flex-wrap gap-2 border-t border-gray-100 pt-3">
                  <Link to={`/tournaments/${t.id}/draws`}><Button variant="secondary">View draws</Button></Link>
                  {manageBase && <Link to={`${manageBase}/${t.id}/edit`}><Button variant="ghost">Manage</Button></Link>}
                  {(typeof canEnter === 'function' ? canEnter(t) : canEnter) && t.status === 'approved' && <Link to={`/tournaments/${t.id}/entries`}><Button variant="ghost">Enter students</Button></Link>}
                  {(typeof canScore === 'function' ? canScore(t) : canScore) && t.status === 'approved' && (
                    <>
                      <Link to={`/tournaments/${t.id}/draw-setup`}><Button variant="ghost">Make draws</Button></Link>
                      <Link to={`/tournaments/${t.id}/mats`}><Button variant="ghost">Mat control</Button></Link>
                    </>
                  )}
                </div>
              </Card>
            )
          })}
        </div>
      )}
    </div>
  )
}

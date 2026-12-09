import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { CrudTable } from '@/components/CrudTable'
import { InviteLogin } from '@/components/InviteLogin'
import { Badge, Button, Field, Input, Modal, PageHeader, Spinner, Stat } from '@/components/ui'
import { fmtLKR, fullName } from '@/lib/format'
import { ORG_TYPE_LABELS, STAFF_POWER_LABELS, orgTypeOptions, staffPowerOptions } from '@/lib/options'
import { supabase, unwrap } from '@/lib/supabase'
import type { Row, StaffPower } from '@/lib/types'
import { CoachesTable, DojosTable, StudentsTable } from '../shared/org'

const count = async (table: string, f?: (q: any) => any) => {
  let q = supabase.from(table).select('id', { count: 'exact', head: true })
  if (f) q = f(q)
  const { count: c, error } = await q
  if (error) throw new Error(error.message)
  return c ?? 0
}

export function AdminDashboard() {
  const { data } = useQuery({
    queryKey: ['admin-dashboard'],
    queryFn: async () => ({
      associations: await count('associations', (q) => q.eq('is_deleted', false)),
      dojos: await count('dojos', (q) => q.eq('is_deleted', false)),
      coaches: await count('coaches', (q) => q.eq('is_deleted', false)),
      students: await count('students', (q) => q.eq('is_deleted', false)),
      tournaments: await count('tournaments', (q) => q.eq('is_deleted', false)),
      pending: await count('tournament_requests', (q) => q.eq('status', 'waiting_for_approval')),
    }),
  })
  return (
    <div>
      <PageHeader title="Dashboard" subtitle="LKEMS at a glance" />
      {!data ? (
        <Spinner />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Stat label="Associations" value={data.associations} />
          <Stat label="Dojos & Schools" value={data.dojos} />
          <Stat label="Coaches" value={data.coaches} />
          <Stat label="Students" value={data.students} />
          <Stat label="Tournaments" value={data.tournaments} />
          <Link to="/admin/requests"><Stat label="Requests waiting for approval" value={data.pending} /></Link>
        </div>
      )}
    </div>
  )
}

export function AssociationsPage() {
  return (
    <CrudTable
      title="Associations"
      subtitle="Karate associations on LKEMS. Give each one a login so it can manage its own dojos."
      table="associations"
      queryKey={['associations']}
      select="*, dojos(count)"
      orderBy={{ column: 'name', ascending: true }}
      searchKeys={['name', 'email', 'registration_no']}
      createLabel="Add association"
      columns={[
        { key: 'name', label: 'Name', render: (r) => <Link className="font-medium text-brand-600 hover:underline" to={`/admin/associations/${r.id}`}>{r.name}</Link> },
        { key: 'registration_no', label: 'Reg. No' },
        { key: 'email', label: 'Email' },
        { key: 'contact_no', label: 'Contact' },
        { key: 'dojos', label: 'Dojos', render: (r) => r.dojos?.[0]?.count ?? 0 },
        { key: 'is_blocked', label: 'Status', render: (r) => (r.is_blocked ? <Badge tone="red">Blocked</Badge> : <Badge tone="green">Active</Badge>) },
      ]}
      rowActions={(r) => <InviteLogin table="associations" row={r} invalidate="associations" />}
      fields={[
        { name: 'name', label: 'Association name', required: true, full: true },
        { name: 'registration_no', label: 'Registration No' },
        { name: 'email', label: 'Email', type: 'email' },
        { name: 'contact_no', label: 'Contact No', type: 'tel' },
        { name: 'address', label: 'Address', type: 'textarea' },
        { name: 'is_blocked', label: 'Blocked', type: 'checkbox' },
      ]}
    />
  )
}

export function AssociationDetailPage() {
  const { id } = useParams<{ id: string }>()
  const [tab, setTab] = useState<'dojos' | 'coaches' | 'students'>('dojos')
  const { data } = useQuery({
    queryKey: ['association', id],
    queryFn: async () => unwrap(await supabase.from('associations').select('*').eq('id', id!).single()) as Row,
  })
  if (!data) return <Spinner />
  return (
    <div>
      <Link to="/admin/associations" className="text-sm text-brand-600 hover:underline">← Associations</Link>
      <h1 className="mt-2 mb-4 text-2xl font-semibold">{data.name}</h1>
      <div className="mb-6 flex gap-2">
        {(['dojos', 'coaches', 'students'] as const).map((t) => (
          <Button key={t} variant={tab === t ? 'primary' : 'secondary'} onClick={() => setTab(t)}>{t[0].toUpperCase() + t.slice(1)}</Button>
        ))}
      </div>
      {tab === 'dojos' && <DojosTable associationId={id} />}
      {tab === 'coaches' && <CoachesTable associationId={id} />}
      {tab === 'students' && <StudentsTable associationId={id} readOnly />}
    </div>
  )
}

export function EventOrganizersPage() {
  return (
    <CrudTable
      title="Event Organizers"
      subtitle="Outside organisations that request and run tournaments."
      table="event_organizers"
      queryKey={['event_organizers']}
      orderBy={{ column: 'organization_name', ascending: true }}
      searchKeys={['organization_name', 'contact_person', 'email']}
      createLabel="Add event organizer"
      columns={[
        { key: 'organization_name', label: 'Organization', render: (r) => <span className="font-medium">{r.organization_name}</span> },
        { key: 'organization_type', label: 'Type', render: (r) => ORG_TYPE_LABELS[r.organization_type as keyof typeof ORG_TYPE_LABELS] ?? '—' },
        { key: 'contact_person', label: 'Contact person' },
        { key: 'position', label: 'Position' },
        { key: 'email', label: 'Email' },
      ]}
      rowActions={(r) => <InviteLogin table="event_organizers" row={r} invalidate="event_organizers" />}
      fields={[
        { name: 'organization_name', label: 'Organization name', required: true, full: true },
        { name: 'organization_type', label: 'Organization type', type: 'select', options: orgTypeOptions },
        { name: 'association_reg_no', label: 'Association Reg. No' },
        { name: 'contact_person', label: 'Contact person' },
        { name: 'position', label: 'Position' },
        { name: 'email', label: 'Email', type: 'email' },
        { name: 'contact_no', label: 'Contact No', type: 'tel' },
        { name: 'address', label: 'Address', type: 'textarea' },
      ]}
    />
  )
}

export function RefereesPage() {
  return (
    <CrudTable
      title="Referee Council"
      subtitle="Referees who can be put on a mat. Give a referee a login so they can score their own mat."
      table="referees"
      queryKey={['referees']}
      orderBy={{ column: 'first_name', ascending: true }}
      searchKeys={['first_name', 'last_name', 'email']}
      createLabel="Add referee"
      columns={[
        { key: 'name', label: 'Name', render: (r) => <span className="font-medium">{fullName(r)}</span> },
        { key: 'email', label: 'Email' },
        { key: 'contact_no', label: 'Contact' },
      ]}
      rowActions={(r) => <InviteLogin table="referees" row={r} invalidate="referees" />}
      fields={[
        { name: 'first_name', label: 'First name', required: true },
        { name: 'last_name', label: 'Last name' },
        { name: 'email', label: 'Email', type: 'email' },
        { name: 'contact_no', label: 'Contact No', type: 'tel' },
        { name: 'address', label: 'Address', type: 'textarea' },
      ]}
    />
  )
}

function PowerPicker({ value, onChange }: { value: StaffPower[]; onChange: (v: StaffPower[]) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      {staffPowerOptions.map((o) => {
        const on = value.includes(o.value as StaffPower)
        return (
          <button
            key={o.value}
            type="button"
            onClick={() => onChange(on ? value.filter((p) => p !== o.value) : [...value, o.value as StaffPower])}
            className={`rounded-full px-3 py-1 text-xs ${on ? 'bg-brand-500 text-white' : 'bg-gray-100 text-gray-700'}`}
          >
            {o.label}
          </button>
        )
      })}
    </div>
  )
}

export function StaffPage() {
  const qc = useQueryClient()
  const [inviting, setInviting] = useState(false)
  const [editing, setEditing] = useState<Row | null>(null)
  const [email, setEmail] = useState('')
  const [first, setFirst] = useState('')
  const [last, setLast] = useState('')
  const [powers, setPowers] = useState<StaffPower[]>([])

  const { data, isLoading } = useQuery({
    queryKey: ['staff'],
    queryFn: async () => unwrap(await supabase.from('profiles').select('*').eq('role', 'admin_staff').eq('is_deleted', false).order('first_name')) as Row[],
  })

  const invite = useMutation({
    mutationFn: async () => {
      const { data: res, error } = await supabase.functions.invoke('invite-user', {
        body: { email, first_name: first, last_name: last, powers, target: { table: 'admin_staff' } },
      })
      if (error || res?.error) throw new Error(res?.error ?? error?.message)
    },
    onSuccess: () => {
      toast.success(`Invite sent to ${email}`)
      setInviting(false)
      qc.invalidateQueries({ queryKey: ['staff'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })
  const savePowers = useMutation({
    mutationFn: async () => unwrap(await supabase.from('profiles').update({ staff_powers: powers, is_blocked: editing!.is_blocked }).eq('id', editing!.id)),
    onSuccess: () => {
      toast.success('Saved')
      setEditing(null)
      qc.invalidateQueries({ queryKey: ['staff'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  return (
    <div>
      <PageHeader
        title="Staff"
        subtitle="Platform staff and their obligation powers."
        actions={<Button onClick={() => { setEmail(''); setFirst(''); setLast(''); setPowers([]); setInviting(true) }}>+ Invite staff</Button>}
      />
      {isLoading ? (
        <Spinner />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white">
          <table className="min-w-full divide-y divide-gray-200 text-sm">
            <thead className="bg-gray-50 text-left text-xs font-semibold text-gray-500 uppercase">
              <tr><th className="px-4 py-3">Name</th><th className="px-4 py-3">Email</th><th className="px-4 py-3">Powers</th><th className="px-4 py-3" /></tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {(data ?? []).map((s) => (
                <tr key={s.id}>
                  <td className="px-4 py-3 font-medium">{s.full_name || '—'} {s.is_blocked && <Badge tone="red">Blocked</Badge>}</td>
                  <td className="px-4 py-3">{s.email}</td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1">{(s.staff_powers as StaffPower[]).map((p) => <Badge key={p} tone="blue">{STAFF_POWER_LABELS[p]}</Badge>)}</div>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <Button variant="ghost" onClick={() => { setPowers(s.staff_powers); setEditing(s) }}>Edit</Button>
                  </td>
                </tr>
              ))}
              {data?.length === 0 && <tr><td colSpan={4} className="px-4 py-8 text-center text-gray-500">No staff yet</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={inviting} onClose={() => setInviting(false)} title="Invite staff member">
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <Field label="First name"><Input value={first} onChange={(e) => setFirst(e.target.value)} /></Field>
            <Field label="Last name"><Input value={last} onChange={(e) => setLast(e.target.value)} /></Field>
          </div>
          <Field label="Email"><Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
          <Field label="Obligation powers"><PowerPicker value={powers} onChange={setPowers} /></Field>
          <div className="flex justify-end"><Button disabled={!email || invite.isPending} onClick={() => invite.mutate()}>Send invite</Button></div>
        </div>
      </Modal>
      <Modal open={!!editing} onClose={() => setEditing(null)} title={`Edit ${editing?.full_name || editing?.email || ''}`}>
        <div className="space-y-4">
          <Field label="Obligation powers"><PowerPicker value={powers} onChange={setPowers} /></Field>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="accent-brand-500" checked={!!editing?.is_blocked} onChange={(e) => setEditing({ ...editing!, is_blocked: e.target.checked })} />
            Blocked
          </label>
          <div className="flex justify-end"><Button onClick={() => savePowers.mutate()} disabled={savePowers.isPending}>Save</Button></div>
        </div>
      </Modal>
    </div>
  )
}

export function SubscriptionPlansPage() {
  return (
    <CrudTable
      title="Subscription Plans"
      subtitle="Plans associations subscribe to."
      table="subscription_plans"
      queryKey={['subscription_plans']}
      orderBy={{ column: 'monthly_price_lkr', ascending: true }}
      createLabel="Add plan"
      beforeSave={(v) => ({ ...v, features: typeof v.features === 'string' ? v.features.split('\n').map((s: string) => s.trim()).filter(Boolean) : v.features ?? [] })}
      mapRow={(r) => ({ ...r, features: (r.features ?? []).join('\n') })}
      columns={[
        { key: 'name', label: 'Plan', render: (r) => <span className="font-medium">{r.name}</span> },
        { key: 'monthly_price_lkr', label: 'Monthly', render: (r) => fmtLKR(r.monthly_price_lkr) },
        { key: 'yearly_price_lkr', label: 'Yearly', render: (r) => fmtLKR(r.yearly_price_lkr) },
        { key: 'yearly_discount_pct', label: 'Yearly discount', render: (r) => `${r.yearly_discount_pct}%` },
        { key: 'dojo_limit', label: 'Dojos', render: (r) => r.dojo_limit ?? 'Unlimited' },
        { key: 'student_limit', label: 'Students', render: (r) => r.student_limit ?? 'Unlimited' },
      ]}
      fields={[
        { name: 'name', label: 'Plan name', required: true, full: true },
        { name: 'monthly_price_lkr', label: 'Monthly price (LKR)', type: 'number', required: true },
        { name: 'yearly_price_lkr', label: 'Yearly price (LKR)', type: 'number', required: true },
        { name: 'yearly_discount_pct', label: 'Yearly discount %', type: 'number' },
        { name: 'dojo_limit', label: 'Dojo limit', type: 'number', hint: 'Empty = unlimited' },
        { name: 'student_limit', label: 'Student limit', type: 'number' },
        { name: 'in_association_tournament_limit', label: 'In-association tournaments', type: 'number' },
        { name: 'all_island_tournament_limit', label: 'All-island tournaments', type: 'number' },
        { name: 'features', label: 'Features (one per line)', type: 'textarea' },
      ]}
    />
  )
}

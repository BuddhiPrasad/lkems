// Admin "create / edit tournament" wizard (Bubble `Admin_create_tournaments`).
// Steps follow the tournament_categories option set: Details, Solo Kumite, Team Kumite,
// Solo Kata, Team Kata, Mat, Final.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { useAuth } from '@/auth/AuthProvider'
import { CrudTable, RecordForm, type FieldDef } from '@/components/CrudTable'
import { Badge, Button, Card, PageHeader, Spinner, StatusBadge } from '@/components/ui'
import { loadAssociationOptions, loadBeltOptions, loadEventOrganizerOptions, loadRefereeOptions, useBelts } from '@/lib/lookups'
import { DRAW_TYPE_LABELS, drawTypeOptions, genderOptions, requestTypeOptions } from '@/lib/options'
import { supabase, unwrap } from '@/lib/supabase'
import type { Row, Tournament } from '@/lib/types'

const STEPS = [
  { key: 'details', label: 'Details' },
  { key: 'solo_kumite', label: 'Solo Kumite', kind: 'kumite', solo: true },
  { key: 'team_kumite', label: 'Team Kumite', kind: 'kumite', solo: false },
  { key: 'solo_kata', label: 'Solo Kata', kind: 'kata', solo: true },
  { key: 'team_kata', label: 'Team Kata', kind: 'kata', solo: false },
  { key: 'mats', label: 'Mats' },
  { key: 'final', label: 'Final' },
] as const

export function TournamentWizard() {
  const { id } = useParams<{ id: string }>()
  const [step, setStep] = useState(0)
  const { data: t, isLoading } = useQuery({
    queryKey: ['tournament', id],
    queryFn: async () => unwrap(await supabase.from('tournaments').select('*').eq('id', id!).single()) as Tournament,
  })
  if (isLoading || !t) return <Spinner />
  const current = STEPS[step]

  return (
    <div>
      <PageHeader
        title={t.name}
        subtitle={`Tournament ${t.code}`}
        actions={
          <>
            <Link to={`/tournaments/${t.id}/draws`}><Button variant="secondary">View draws</Button></Link>
            <Link to={`/tournaments/${t.id}/entries`}><Button variant="secondary">Entries</Button></Link>
            <Link to={`/tournaments/${t.id}/draw-setup`}><Button variant="secondary">Make draws</Button></Link>
            <Link to={`/tournaments/${t.id}/mats`}><Button variant="secondary">Mat control</Button></Link>
            <Link to="/admin/tournaments"><Button variant="secondary">Back to tournaments</Button></Link>
          </>
        }
      />
      <ol className="mb-6 flex flex-wrap gap-2">
        {STEPS.map((s, i) => (
          <li key={s.key}>
            <button
              onClick={() => setStep(i)}
              className={`flex items-center gap-2 rounded-full px-4 py-1.5 text-sm ${
                i === step ? 'bg-brand-500 text-white' : 'border border-gray-200 bg-white text-gray-700 hover:border-brand-200'
              }`}
            >
              <span className={`flex h-5 w-5 items-center justify-center rounded-full text-xs ${i === step ? 'bg-white/20' : 'bg-gray-100'}`}>{i + 1}</span>
              {s.label}
            </button>
          </li>
        ))}
      </ol>

      {current.key === 'details' && <DetailsStep t={t} onDone={() => setStep(1)} />}
      {'kind' in current && <EventsStep key={current.key} t={t} kind={current.kind} solo={current.solo} label={current.label} />}
      {current.key === 'mats' && <MatsStep t={t} />}
      {current.key === 'final' && <FinalStep t={t} />}

      {current.key !== 'details' && (
        <div className="mt-6 flex justify-between">
          <Button variant="secondary" onClick={() => setStep(step - 1)}>← {STEPS[step - 1].label}</Button>
          {step < STEPS.length - 1 && <Button onClick={() => setStep(step + 1)}>{STEPS[step + 1].label} →</Button>}
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- Details
const detailFields: FieldDef[] = [
  { name: 'name', label: 'Tournament name', required: true, full: true },
  { name: 'location', label: 'Location', full: true },
  { name: 'request_type', label: 'Type', type: 'select', options: requestTypeOptions, required: true },
  { name: 'draw_type', label: 'Default draw type', type: 'select', options: drawTypeOptions, required: true },
  { name: 'starts_at', label: 'Start date & time', type: 'datetime', required: true },
  { name: 'ends_at', label: 'End date & time', type: 'datetime', required: true },
  { name: 'day_start', label: 'Daily start time', type: 'time' },
  { name: 'day_end', label: 'Daily end time', type: 'time' },
  { name: 'assign_deadline', label: 'Assign students deadline', type: 'datetime' },
  { name: 'medical_deadline', label: 'Medical reports deadline', type: 'datetime' },
  { name: 'payment_deadline', label: 'Student payments deadline', type: 'datetime' },
  { name: 'final_due', label: 'Final due date', type: 'datetime' },
  { name: 'ticket_price_lkr', label: 'Ticket price (LKR)', type: 'number' },
  { name: 'association_id', label: 'Organising association', type: 'select', optionsFrom: { key: 'associations', load: loadAssociationOptions }, hint: 'Leave empty for an LKEMS-run or event organizer tournament' },
  { name: 'event_organizer_id', label: 'Event organizer', type: 'select', optionsFrom: { key: 'event-organizers', load: loadEventOrganizerOptions } },
]

function DetailsStep({ t, onDone }: { t: Tournament; onDone: () => void }) {
  const qc = useQueryClient()
  const { profile } = useAuth()
  const isSuper = profile?.role === 'super_admin'
  const fields = isSuper ? detailFields : detailFields.filter((f) => !['association_id', 'event_organizer_id'].includes(f.name))
  const fileRef = useRef<HTMLInputElement>(null)

  const save = useMutation({
    mutationFn: async (values: Row) => unwrap(await supabase.from('tournaments').update(values).eq('id', t.id)),
    onSuccess: () => {
      toast.success('Details saved')
      qc.invalidateQueries({ queryKey: ['tournament', t.id] })
      onDone()
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const uploadLogo = async (file: File) => {
    const path = `tournaments/${t.id}/${Date.now()}-${file.name.replace(/[^\w.-]/g, '_')}`
    const { error } = await supabase.storage.from('logos').upload(path, file, { upsert: true })
    if (error) return toast.error(error.message)
    const { data } = supabase.storage.from('logos').getPublicUrl(path)
    const res = await supabase.from('tournaments').update({ logo: data.publicUrl }).eq('id', t.id)
    if (res.error) return toast.error(res.error.message)
    toast.success('Logo updated')
    qc.invalidateQueries({ queryKey: ['tournament', t.id] })
  }

  return (
    <Card>
      <div className="mb-6 flex items-center gap-4">
        {t.logo ? (
          <img src={t.logo} alt="Logo" className="h-20 w-20 rounded-xl object-cover" />
        ) : (
          <div className="flex h-20 w-20 items-center justify-center rounded-xl bg-gray-100 text-xs text-gray-500">No logo</div>
        )}
        <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => e.target.files?.[0] && uploadLogo(e.target.files[0])} />
        <Button variant="secondary" onClick={() => fileRef.current?.click()}>Upload logo</Button>
      </div>
      <RecordForm
        fields={fields}
        initial={t as unknown as Row}
        isNew={false}
        saving={save.isPending}
        submitLabel="Save and continue"
        onSubmit={(v) => {
          if (v.ends_at && v.starts_at && v.ends_at < v.starts_at) return toast.error('End must be after start')
          save.mutate({ ...v, wizard_step: Math.max(t.wizard_step, 2) })
        }}
      />
    </Card>
  )
}

// ---------------------------------------------------------------- Events
function EventsStep({ t, kind, solo, label }: { t: Tournament; kind: 'kumite' | 'kata'; solo: boolean; label: string }) {
  const { data: belts } = useBelts()
  const beltName = (id?: number | null) => belts?.find((b) => b.id === id)?.name ?? '—'
  const range = (a: unknown, b: unknown, unit = '') => (a == null && b == null ? 'Any' : `${a ?? '…'}–${b ?? '…'}${unit}`)
  const loadMats = async () =>
    (unwrap(await supabase.from('mats').select('id, name').eq('tournament_id', t.id).order('sort_order')) as Row[]).map((m) => ({ value: m.id, label: m.name }))

  const fields: FieldDef[] = [
    { name: 'name', label: 'Event name', required: true, full: true, hint: 'e.g. "Boys U12 -35kg" or "Girls Cadet Kata"' },
    { name: 'gender', label: 'Gender', type: 'select', options: genderOptions, hint: 'Empty = mixed' },
    { name: 'mat_id', label: 'Mat', type: 'select', optionsFrom: { key: `mats-${t.id}`, load: loadMats } },
    { name: 'age_from', label: 'Age from', type: 'number' },
    { name: 'age_to', label: 'Age to', type: 'number' },
    { name: 'belt_from_id', label: 'Belt from', type: 'select', optionsFrom: { key: 'belts', load: loadBeltOptions } },
    { name: 'belt_to_id', label: 'Belt to', type: 'select', optionsFrom: { key: 'belts', load: loadBeltOptions } },
    { name: 'merge_levels', label: 'Merge belt levels into one event', type: 'checkbox', full: true },
    ...(kind === 'kumite'
      ? ([
          { name: 'weight_from', label: 'Weight from (kg)', type: 'number' },
          { name: 'weight_to', label: 'Weight to (kg)', type: 'number' },
        ] as FieldDef[])
      : []),
    ...(!solo ? ([{ name: 'team_size', label: 'Members per team', type: 'number', required: true }] as FieldDef[]) : []),
    { name: 'time_per_fight_sec', label: kind === 'kumite' ? 'Time per fight (seconds)' : 'Time per performance (seconds)', type: 'number' },
    { name: 'time_whole_event_min', label: 'Time for whole event (minutes)', type: 'number' },
    { name: 'draw_type', label: 'Draw type', type: 'select', options: drawTypeOptions, hint: `Empty = tournament default (${DRAW_TYPE_LABELS[t.draw_type]})` },
  ]

  return (
    <CrudTable
      title={`${label} events`}
      table="events"
      queryKey={['events', t.id, kind, solo]}
      select="*, mat:mats(name), entries:event_entries(count)"
      softDelete={false}
      filter={(q) => q.eq('tournament_id', t.id).eq('kind', kind).eq('is_solo', solo)}
      orderBy={{ column: 'created_at', ascending: true }}
      fixed={{ tournament_id: t.id, kind, is_solo: solo }}
      fields={fields}
      createLabel={`Add ${label.toLowerCase()} event`}
      emptyText={`No ${label.toLowerCase()} events. Skip this step if the tournament has none.`}
      beforeSave={(v) => {
        if (v.age_from != null && v.age_to != null && v.age_to < v.age_from) throw new Error('Age to must be at least age from')
        return v
      }}
      columns={[
        { key: 'name', label: 'Event', render: (r) => <span className="font-medium">{r.name}</span> },
        { key: 'gender', label: 'Gender', render: (r) => (r.gender ? r.gender[0].toUpperCase() + r.gender.slice(1) : 'Mixed') },
        { key: 'age', label: 'Age', render: (r) => range(r.age_from, r.age_to) },
        { key: 'belt', label: 'Belts', render: (r) => (r.belt_from_id || r.belt_to_id ? `${beltName(r.belt_from_id)} → ${beltName(r.belt_to_id)}` : 'Any') },
        ...(kind === 'kumite' ? [{ key: 'weight', label: 'Weight', render: (r: Row) => range(r.weight_from, r.weight_to, ' kg') }] : []),
        ...(!solo ? [{ key: 'team_size', label: 'Team size' }] : []),
        { key: 'mat', label: 'Mat', render: (r) => r.mat?.name ?? <span className="text-amber-700">Not set</span> },
        { key: 'entries', label: 'Entries', render: (r) => r.entries?.[0]?.count ?? 0 },
      ]}
    />
  )
}

// ---------------------------------------------------------------- Mats
function MatsStep({ t }: { t: Tournament }) {
  const pendingRefs = useRef<string[]>([])
  return (
    <CrudTable
      title="Mats"
      subtitle="Each mat has an Event/Mat Manager, a 3rd Umpire and referees from the Referee Council."
      table="mats"
      queryKey={['mats', t.id]}
      select="*, manager:referees!mats_manager_referee_id_fkey(first_name, last_name), umpire:referees!mats_third_umpire_referee_id_fkey(first_name, last_name), mat_referees(referee_id, referee:referees(first_name, last_name))"
      softDelete={false}
      filter={(q) => q.eq('tournament_id', t.id)}
      orderBy={{ column: 'sort_order', ascending: true }}
      fixed={{ tournament_id: t.id }}
      createLabel="Add mat"
      emptyText="No mats yet"
      mapRow={(r) => ({ ...r, referee_ids: (r.mat_referees ?? []).map((m: Row) => m.referee_id) })}
      beforeSave={(v) => {
        pendingRefs.current = v.referee_ids ?? []
        const { referee_ids: _ignored, ...rest } = v
        return rest
      }}
      afterSave={async (saved) => {
        unwrap(await supabase.from('mat_referees').delete().eq('mat_id', saved.id))
        if (pendingRefs.current.length) {
          unwrap(await supabase.from('mat_referees').insert(pendingRefs.current.map((referee_id) => ({ mat_id: saved.id, referee_id }))))
        }
      }}
      columns={[
        { key: 'name', label: 'Mat', render: (r) => <span className="font-medium">{r.name}</span> },
        { key: 'manager', label: 'Mat manager', render: (r) => (r.manager ? `${r.manager.first_name} ${r.manager.last_name ?? ''}` : '—') },
        { key: 'umpire', label: '3rd umpire', render: (r) => (r.umpire ? `${r.umpire.first_name} ${r.umpire.last_name ?? ''}` : '—') },
        {
          key: 'refs',
          label: 'Referees',
          render: (r) => (r.mat_referees?.length ? r.mat_referees.map((m: Row) => m.referee?.first_name).join(', ') : '—'),
        },
      ]}
      fields={[
        { name: 'name', label: 'Mat name', required: true, hint: 'e.g. Mat 1' },
        { name: 'sort_order', label: 'Order', type: 'number' },
        { name: 'manager_referee_id', label: 'Event/Mat manager', type: 'select', optionsFrom: { key: 'referees', load: loadRefereeOptions } },
        { name: 'third_umpire_referee_id', label: '3rd umpire', type: 'select', optionsFrom: { key: 'referees', load: loadRefereeOptions } },
        { name: 'referee_ids', label: 'Referees', type: 'multiselect', optionsFrom: { key: 'referees', load: loadRefereeOptions } },
      ]}
    />
  )
}

// ---------------------------------------------------------------- Final
function FinalStep({ t }: { t: Tournament }) {
  const qc = useQueryClient()
  const { profile } = useAuth()
  const { data } = useQuery({
    queryKey: ['tournament-summary', t.id],
    queryFn: async () => {
      const events = unwrap(await supabase.from('events').select('kind, is_solo, mat_id').eq('tournament_id', t.id)) as Row[]
      const mats = unwrap(await supabase.from('mats').select('id').eq('tournament_id', t.id)) as Row[]
      return { events, mats }
    },
  })
  const publish = useMutation({
    mutationFn: async (v: boolean) => unwrap(await supabase.from('tournaments').update({ is_published: v }).eq('id', t.id)),
    onSuccess: (_d, v) => {
      toast.success(v ? 'Published' : 'Unpublished')
      qc.invalidateQueries({ queryKey: ['tournament', t.id] })
    },
    onError: (e: Error) => toast.error(e.message),
  })
  if (!data) return <Spinner />
  const count = (k: string, solo: boolean) => data.events.filter((e) => e.kind === k && e.is_solo === solo).length
  const noMat = data.events.filter((e) => !e.mat_id).length
  const problems = [
    !t.starts_at && 'Start date is not set',
    data.events.length === 0 && 'There are no events',
    data.mats.length === 0 && 'There are no mats',
    noMat > 0 && `${noMat} event(s) have no mat`,
  ].filter(Boolean) as string[]

  return (
    <Card>
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge status={t.status} />
        {t.is_published ? <Badge tone="green">Published</Badge> : <Badge>Not published</Badge>}
      </div>
      <dl className="mt-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
        {[
          ['Solo Kumite', count('kumite', true)],
          ['Team Kumite', count('kumite', false)],
          ['Solo Kata', count('kata', true)],
          ['Team Kata', count('kata', false)],
          ['Mats', data.mats.length],
          ['Default draw', DRAW_TYPE_LABELS[t.draw_type]],
        ].map(([k, v]) => (
          <div key={k as string} className="rounded-lg bg-gray-50 p-3">
            <dt className="text-gray-500">{k}</dt>
            <dd className="text-lg font-semibold">{v}</dd>
          </div>
        ))}
      </dl>
      {problems.length > 0 && (
        <ul className="mt-4 list-disc space-y-1 pl-5 text-sm text-amber-800">
          {problems.map((p) => <li key={p}>{p}</li>)}
        </ul>
      )}
      {profile?.role === 'super_admin' && (
        <div className="mt-6 flex gap-2">
          {t.is_published ? (
            <Button variant="secondary" onClick={() => publish.mutate(false)}>Unpublish</Button>
          ) : (
            <Button disabled={problems.length > 0} onClick={() => publish.mutate(true)}>Publish tournament</Button>
          )}
        </div>
      )}
      <p className="mt-3 text-xs text-gray-500">Publishing lets dojos enter students and makes draws and scoreboards public.</p>
    </Card>
  )
}

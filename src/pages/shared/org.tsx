// Org-tree tables reused by the admin, association, dojo and coach pages.
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { CrudTable, type FieldDef } from '@/components/CrudTable'
import { InviteLogin } from '@/components/InviteLogin'
import { QrCode } from '@/components/QrCode'
import { Badge, BeltChip, Button, Modal } from '@/components/ui'
import { ageOn, fmtDate, fullName } from '@/lib/format'
import { BELT_EMBED, coachOptionsLoader, dojoOptionsLoader, loadBeltOptions, loadDanOptions } from '@/lib/lookups'
import { COACH_TYPE_LABELS, coachTypeOptions, genderOptions } from '@/lib/options'
import type { Row } from '@/lib/types'

const contactFields: FieldDef[] = [
  { name: 'email', label: 'Email', type: 'email' },
  { name: 'contact_no', label: 'Contact No', type: 'tel' },
  { name: 'address', label: 'Address', type: 'textarea' },
]

// ---------------------------------------------------------------- Dojos
export function DojosTable({ associationId, title = 'Dojos & Schools', linkBase }: { associationId?: string; title?: string; linkBase?: string }) {
  return (
    <CrudTable
      title={title}
      subtitle="Dojos and schools in the association. Each can get its own login."
      table="dojos"
      queryKey={['dojos', associationId ?? 'all']}
      select="*, association:associations(name)"
      filter={associationId ? (q) => q.eq('association_id', associationId) : undefined}
      orderBy={{ column: 'name', ascending: true }}
      searchKeys={['name', 'email']}
      createLabel="Add dojo or school"
      emptyText="No dojos or schools yet"
      canCreate={!!associationId}
      fixed={associationId ? { association_id: associationId } : undefined}
      columns={[
        { key: 'name', label: 'Name', render: (r) => (linkBase ? <Link className="font-medium text-brand-600 hover:underline" to={`${linkBase}/${r.id}`}>{r.name}</Link> : <span className="font-medium">{r.name}</span>) },
        { key: 'is_dojo', label: 'Type', render: (r) => <Badge tone={r.is_dojo ? 'blue' : 'gray'}>{r.is_dojo ? 'Dojo' : 'School'}</Badge> },
        ...(associationId ? [] : [{ key: 'association', label: 'Association', render: (r: Row) => r.association?.name ?? '—' }]),
        { key: 'email', label: 'Email' },
        { key: 'contact_no', label: 'Contact' },
      ]}
      rowActions={(r) => <InviteLogin table="dojos" row={r} invalidate="dojos" />}
      fields={[
        { name: 'name', label: 'Name', required: true },
        { name: 'is_dojo', label: 'This is a dojo (untick for a school)', type: 'checkbox' },
        ...contactFields,
        { name: 'coach_paid_by_association', label: 'Coaches are paid by the association', type: 'checkbox' },
      ]}
    />
  )
}

// ---------------------------------------------------------------- Coaches
export function CoachesTable({ associationId, dojoId, readOnly }: { associationId?: string; dojoId?: string; readOnly?: boolean }) {
  return (
    <CrudTable
      title="Coaches"
      table="coaches"
      queryKey={['coaches', associationId ?? '', dojoId ?? '']}
      select={`*, ${BELT_EMBED}, dan:dan_levels(name), home_dojo:dojos(name)`}
      filter={(q) => {
        if (associationId) q = q.eq('association_id', associationId)
        if (dojoId) q = q.eq('home_dojo_id', dojoId)
        return q
      }}
      orderBy={{ column: 'first_name', ascending: true }}
      searchKeys={['first_name', 'last_name', 'email']}
      createLabel="Add coach"
      emptyText="No coaches yet"
      canCreate={!readOnly && !!associationId}
      canEdit={!readOnly}
      canDelete={!readOnly}
      fixed={{ association_id: associationId, ...(dojoId ? { home_dojo_id: dojoId } : {}) }}
      columns={[
        { key: 'name', label: 'Name', render: (r) => <span className="font-medium">{fullName(r)}</span> },
        { key: 'coach_type', label: 'Type', render: (r) => COACH_TYPE_LABELS[r.coach_type as keyof typeof COACH_TYPE_LABELS] },
        { key: 'belt', label: 'Belt', render: (r) => <BeltChip name={r.belt?.name} color={r.belt?.color_hex} /> },
        { key: 'dan', label: 'Dan', render: (r) => r.dan?.name ?? '—' },
        ...(dojoId ? [] : [{ key: 'home_dojo', label: 'Home dojo', render: (r: Row) => r.home_dojo?.name ?? '—' }]),
        { key: 'contact_no', label: 'Contact' },
      ]}
      rowActions={readOnly ? undefined : (r) => <InviteLogin table="coaches" row={r} invalidate="coaches" />}
      fields={[
        { name: 'first_name', label: 'First name', required: true },
        { name: 'last_name', label: 'Last name' },
        { name: 'coach_type', label: 'Coach type', type: 'select', options: coachTypeOptions, required: true },
        ...(dojoId ? [] : [{ name: 'home_dojo_id', label: 'Home dojo', type: 'select' as const, optionsFrom: { key: `dojos-${associationId}`, load: dojoOptionsLoader(associationId) } }]),
        { name: 'belt_id', label: 'Belt', type: 'select', optionsFrom: { key: 'belts', load: loadBeltOptions } },
        { name: 'dan_level_id', label: 'Dan level', type: 'select', optionsFrom: { key: 'dans', load: loadDanOptions } },
        ...contactFields.slice(0, 2),
      ]}
    />
  )
}

// ---------------------------------------------------------------- Students
function StudentCard({ row }: { row: Row }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button variant="ghost" onClick={() => setOpen(true)}>ID card</Button>
      <Modal open={open} onClose={() => setOpen(false)} title="Student ID card">
        <div id="student-card" className="mx-auto w-72 overflow-hidden rounded-xl border border-gray-200 text-center shadow">
          <div className="bg-ink px-4 py-3 text-left text-white">
            <p className="text-sm font-semibold">LKEMS</p>
            <p className="text-xs text-gray-300">{row.dojo?.name}</p>
          </div>
          <div className="space-y-2 p-4">
            <div className="flex justify-center"><QrCode value={`lkems:student:${row.qr_token}`} size={180} /></div>
            <p className="text-lg font-semibold">{fullName(row)}</p>
            <div className="flex justify-center"><BeltChip name={row.belt?.name} color={row.belt?.color_hex} /></div>
          </div>
        </div>
        <div className="mt-4 flex justify-end">
          <Button variant="secondary" onClick={() => window.print()}>Print</Button>
        </div>
      </Modal>
    </>
  )
}

export function StudentsTable({ associationId, dojoId, coachId, readOnly, title = 'Students' }: {
  associationId?: string; dojoId?: string; coachId?: string; readOnly?: boolean; title?: string
}) {
  const dojoEmbed = associationId ? 'dojo:dojos!inner(name, association_id)' : 'dojo:dojos(name, association_id)'
  return (
    <CrudTable
      title={title}
      table="students"
      queryKey={['students', associationId ?? '', dojoId ?? '', coachId ?? '']}
      select={`*, ${BELT_EMBED}, ${dojoEmbed}, coach:coaches(first_name, last_name)`}
      filter={(q) => {
        if (associationId) q = q.eq('dojo.association_id', associationId)
        if (dojoId) q = q.eq('dojo_id', dojoId)
        if (coachId) q = q.eq('coach_id', coachId)
        return q
      }}
      orderBy={{ column: 'first_name', ascending: true }}
      searchKeys={['first_name', 'last_name', 'email']}
      createLabel="Add student"
      emptyText="No students yet"
      canCreate={!readOnly && !!dojoId}
      canEdit={!readOnly}
      canDelete={!readOnly && !coachId}
      fixed={dojoId ? { dojo_id: dojoId } : undefined}
      columns={[
        { key: 'name', label: 'Name', render: (r) => <span className="font-medium">{fullName(r)}</span> },
        { key: 'age', label: 'Age', render: (r) => (r.date_of_birth ? ageOn(r.date_of_birth) : '—') },
        { key: 'gender', label: 'Gender', render: (r) => (r.gender ? r.gender[0].toUpperCase() + r.gender.slice(1) : '—') },
        { key: 'belt', label: 'Belt', render: (r) => <BeltChip name={r.belt?.name} color={r.belt?.color_hex} /> },
        { key: 'weight_kg', label: 'Weight (kg)' },
        ...(dojoId ? [] : [{ key: 'dojo', label: 'Dojo/School', render: (r: Row) => r.dojo?.name ?? '—' }]),
        { key: 'coach', label: 'Coach', render: (r) => (r.coach ? fullName(r.coach) : '—') },
        { key: 'created_at', label: 'Joined', render: (r) => fmtDate(r.created_at) },
      ]}
      rowActions={(r) => (
        <>
          <StudentCard row={r} />
          {!readOnly && <InviteLogin table="students" row={r} invalidate="students" />}
        </>
      )}
      fields={[
        { name: 'first_name', label: 'First name', required: true },
        { name: 'last_name', label: 'Last name' },
        { name: 'gender', label: 'Gender', type: 'select', options: genderOptions, required: true },
        { name: 'date_of_birth', label: 'Date of birth', type: 'date', required: true },
        { name: 'belt_id', label: 'Belt', type: 'select', optionsFrom: { key: 'belts', load: loadBeltOptions }, required: true },
        { name: 'dan_level_id', label: 'Dan level (black belts)', type: 'select', optionsFrom: { key: 'dans', load: loadDanOptions } },
        { name: 'weight_kg', label: 'Weight (kg)', type: 'number' },
        ...(coachId
          ? []
          : [{ name: 'coach_id', label: 'Coach', type: 'select' as const, optionsFrom: { key: `coaches-dojo-${dojoId}`, load: coachOptionsLoader({ dojoId }) } }]),
        ...contactFields,
      ]}
    />
  )
}

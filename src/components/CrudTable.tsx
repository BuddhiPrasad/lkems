import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import type { Option } from '@/lib/options'
import { supabase, unwrap } from '@/lib/supabase'
import type { Row } from '@/lib/types'
import { fromLocalInput, toLocalInput } from '@/lib/format'
import { Button, EmptyState, Field, Input, Modal, PageHeader, Select, Spinner, Textarea } from './ui'

export interface FieldDef {
  name: string
  label: string
  type?: 'text' | 'email' | 'tel' | 'number' | 'date' | 'datetime' | 'time' | 'textarea' | 'checkbox' | 'select' | 'multiselect'
  options?: Option[]
  /** Load select options from the database. key must be unique per option source. */
  optionsFrom?: { key: string; load: () => Promise<Option[]> }
  required?: boolean
  createOnly?: boolean
  hint?: string
  full?: boolean
}

export interface ColumnDef {
  key: string
  label: string
  render?: (row: Row) => ReactNode
}

export interface CrudTableProps {
  title: string
  subtitle?: string
  table: string
  queryKey: unknown[]
  select?: string
  /** Narrow the list query, e.g. q => q.eq('association_id', id) */
  filter?: (q: any) => any
  orderBy?: { column: string; ascending?: boolean }
  columns: ColumnDef[]
  fields?: FieldDef[]
  /** Values written on every insert, e.g. the parent id. */
  fixed?: Row
  softDelete?: boolean
  canCreate?: boolean
  canEdit?: boolean | ((row: Row) => boolean)
  canDelete?: boolean | ((row: Row) => boolean)
  rowActions?: (row: Row) => ReactNode
  searchKeys?: string[]
  createLabel?: string
  emptyText?: string
  /** Adjust values before they are saved. */
  beforeSave?: (values: Row, existing: Row | null) => Row
  afterSave?: (saved: Row, wasNew: boolean) => void | Promise<void>
  headerActions?: ReactNode
  /** Reshape each fetched row, e.g. flatten an embedded list into form values. */
  mapRow?: (row: Row) => Row
}

function emptyValue(f: FieldDef) {
  if (f.type === 'checkbox') return false
  if (f.type === 'multiselect') return []
  return ''
}

function toFormValue(f: FieldDef, v: unknown) {
  if (v == null) return emptyValue(f)
  if (f.type === 'datetime') return toLocalInput(v as string)
  if (f.type === 'time') return String(v).slice(0, 5)
  return v
}

function fromFormValue(f: FieldDef, v: unknown) {
  if (f.type === 'checkbox') return !!v
  if (f.type === 'multiselect') return v ?? []
  if (v === '' || v == null) return null
  if (f.type === 'number') return Number(v)
  if (f.type === 'datetime') return fromLocalInput(v as string)
  return v
}

function OptionsSelect({ field, value, onChange }: { field: FieldDef; value: any; onChange: (v: any) => void }) {
  const { data: loaded } = useQuery({
    queryKey: ['options', field.optionsFrom?.key],
    queryFn: () => field.optionsFrom!.load(),
    enabled: !!field.optionsFrom,
    staleTime: 60_000,
  })
  const options = field.options ?? loaded ?? []
  if (field.type === 'multiselect') {
    const selected: string[] = value ?? []
    return (
      <div className="flex flex-wrap gap-2 rounded-lg border border-gray-300 p-2">
        {options.map((o) => {
          const on = selected.includes(o.value)
          return (
            <button
              type="button"
              key={o.value}
              onClick={() => onChange(on ? selected.filter((s) => s !== o.value) : [...selected, o.value])}
              className={`rounded-full px-3 py-1 text-xs ${on ? 'bg-brand-500 text-white' : 'bg-gray-100 text-gray-700'}`}
            >
              {o.label}
            </button>
          )
        })}
      </div>
    )
  }
  return (
    <Select value={value ?? ''} onChange={(e) => onChange(e.target.value)} required={field.required}>
      <option value="">Select…</option>
      {options.map((o) => (
        <option key={o.value} value={o.value}>{o.label}</option>
      ))}
    </Select>
  )
}

export function RecordForm({ fields, initial, onSubmit, saving, submitLabel = 'Save', isNew }: {
  fields: FieldDef[]; initial: Row | null; onSubmit: (values: Row) => void; saving?: boolean; submitLabel?: string; isNew: boolean
}) {
  const [values, setValues] = useState<Row>(() =>
    Object.fromEntries(fields.map((f) => [f.name, toFormValue(f, initial?.[f.name])])),
  )
  const set = (name: string, v: unknown) => setValues((s) => ({ ...s, [name]: v }))
  return (
    <form
      className="grid grid-cols-1 gap-4 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault()
        onSubmit(Object.fromEntries(fields.map((f) => [f.name, fromFormValue(f, values[f.name])])))
      }}
    >
      {fields
        .filter((f) => isNew || !f.createOnly)
        .map((f) => {
          const v = values[f.name]
          let control: ReactNode
          switch (f.type) {
            case 'textarea':
              control = <Textarea value={v} onChange={(e) => set(f.name, e.target.value)} required={f.required} />
              break
            case 'checkbox':
              control = (
                <input type="checkbox" className="h-4 w-4 accent-brand-500" checked={!!v} onChange={(e) => set(f.name, e.target.checked)} />
              )
              break
            case 'select':
            case 'multiselect':
              control = <OptionsSelect field={f} value={v} onChange={(nv) => set(f.name, nv)} />
              break
            default:
              control = (
                <Input
                  type={f.type === 'datetime' ? 'datetime-local' : (f.type ?? 'text')}
                  step={f.type === 'number' ? 'any' : f.type === 'time' ? 1800 : undefined}
                  value={v}
                  onChange={(e) => set(f.name, e.target.value)}
                  required={f.required}
                />
              )
          }
          return (
            <Field key={f.name} label={f.label + (f.required ? ' *' : '')} hint={f.hint} className={f.full || f.type === 'textarea' || f.type === 'multiselect' ? 'sm:col-span-2' : ''}>
              {control}
            </Field>
          )
        })}
      <div className="flex justify-end gap-2 sm:col-span-2">
        <Button type="submit" disabled={saving}>{saving ? 'Saving…' : submitLabel}</Button>
      </div>
    </form>
  )
}

export function CrudTable(props: CrudTableProps) {
  const {
    title, subtitle, table, queryKey, select = '*', filter, orderBy = { column: 'created_at', ascending: false },
    columns, fields = [], fixed, softDelete = true, canCreate = true, canEdit = true, canDelete = true,
    rowActions, searchKeys = [], createLabel = 'Add new', emptyText = 'Nothing here yet', beforeSave, afterSave, headerActions, mapRow,
  } = props
  const qc = useQueryClient()
  const [editing, setEditing] = useState<Row | null>(null)
  const [creating, setCreating] = useState(false)
  const [search, setSearch] = useState('')

  const { data, isLoading, error } = useQuery({
    queryKey,
    queryFn: async () => {
      let q = supabase.from(table).select(select)
      if (softDelete) q = q.eq('is_deleted', false)
      if (filter) q = filter(q)
      q = q.order(orderBy.column, { ascending: orderBy.ascending ?? true })
      const rows = unwrap(await q) as Row[]
      return mapRow ? rows.map(mapRow) : rows
    },
  })

  const rows = useMemo(() => {
    if (!data) return []
    const s = search.trim().toLowerCase()
    if (!s || searchKeys.length === 0) return data
    return data.filter((r) => searchKeys.some((k) => String(r[k] ?? '').toLowerCase().includes(s)))
  }, [data, search, searchKeys])

  const save = useMutation({
    mutationFn: async ({ values, existing }: { values: Row; existing: Row | null }) => {
      const v = beforeSave ? beforeSave(values, existing) : values
      if (existing) {
        return unwrap(await supabase.from(table).update(v).eq('id', existing.id).select().single()) as Row
      }
      return unwrap(await supabase.from(table).insert({ ...v, ...fixed }).select().single()) as Row
    },
    onSuccess: async (saved, { existing }) => {
      await afterSave?.(saved, !existing)
      toast.success(existing ? 'Saved' : 'Created')
      setEditing(null)
      setCreating(false)
      qc.invalidateQueries({ queryKey: [queryKey[0]] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const remove = useMutation({
    mutationFn: async (row: Row) => {
      if (softDelete) unwrap(await supabase.from(table).update({ is_deleted: true }).eq('id', row.id))
      else unwrap(await supabase.from(table).delete().eq('id', row.id))
    },
    onSuccess: () => {
      toast.success('Removed')
      qc.invalidateQueries({ queryKey: [queryKey[0]] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const allowed = (rule: boolean | ((r: Row) => boolean), r: Row) => (typeof rule === 'function' ? rule(r) : rule)

  return (
    <div>
      <PageHeader
        title={title}
        subtitle={subtitle}
        actions={
          <>
            {headerActions}
            {canCreate && fields.length > 0 && <Button onClick={() => setCreating(true)}>+ {createLabel}</Button>}
          </>
        }
      />
      {searchKeys.length > 0 && (
        <div className="mb-4 max-w-sm">
          <Input placeholder="Search…" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
      )}
      {isLoading ? (
        <Spinner />
      ) : error ? (
        <EmptyState title="Could not load">{(error as Error).message}</EmptyState>
      ) : rows.length === 0 ? (
        <EmptyState title={emptyText} />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white">
          <table className="min-w-full divide-y divide-gray-200 text-sm">
            <thead className="bg-gray-50 text-left text-xs font-semibold tracking-wide text-gray-500 uppercase">
              <tr>
                {columns.map((c) => (
                  <th key={c.key} className="px-4 py-3">{c.label}</th>
                ))}
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {rows.map((r) => (
                <tr key={r.id} className="hover:bg-gray-50">
                  {columns.map((c) => (
                    <td key={c.key} className="px-4 py-3 whitespace-nowrap">{c.render ? c.render(r) : (r[c.key] ?? '—')}</td>
                  ))}
                  <td className="px-4 py-3 text-right whitespace-nowrap">
                    <div className="flex justify-end gap-1">
                      {rowActions?.(r)}
                      {fields.length > 0 && allowed(canEdit, r) && (
                        <Button variant="ghost" onClick={() => setEditing(r)}>Edit</Button>
                      )}
                      {allowed(canDelete, r) && (
                        <Button
                          variant="ghost"
                          className="text-danger"
                          onClick={() => confirm('Remove this record?') && remove.mutate(r)}
                        >
                          Remove
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={creating || !!editing} onClose={() => { setCreating(false); setEditing(null) }} title={editing ? `Edit` : createLabel} wide>
        <RecordForm
          key={editing?.id ?? 'new'}
          fields={fields}
          initial={editing}
          isNew={!editing}
          saving={save.isPending}
          onSubmit={(values) => save.mutate({ values, existing: editing })}
        />
      </Modal>
    </div>
  )
}

import { useQuery } from '@tanstack/react-query'
import type { Option } from './options'
import { supabase, unwrap } from './supabase'
import type { Belt, DanLevel } from './types'

export function useBelts() {
  return useQuery({
    queryKey: ['belts'],
    staleTime: Infinity,
    queryFn: async () => unwrap(await supabase.from('belts').select('*').order('sort_order')) as Belt[],
  })
}

export function useDanLevels() {
  return useQuery({
    queryKey: ['dan_levels'],
    staleTime: Infinity,
    queryFn: async () => unwrap(await supabase.from('dan_levels').select('*').order('id')) as DanLevel[],
  })
}

export const loadBeltOptions = async (): Promise<Option[]> =>
  (unwrap(await supabase.from('belts').select('id, name').order('sort_order')) as { id: number; name: string }[]).map((b) => ({
    value: String(b.id),
    label: b.name,
  }))

export const loadDanOptions = async (): Promise<Option[]> =>
  (unwrap(await supabase.from('dan_levels').select('id, name').order('id')) as { id: number; name: string }[]).map((d) => ({
    value: String(d.id),
    label: d.name,
  }))

export const loadAssociationOptions = async (): Promise<Option[]> =>
  (unwrap(await supabase.from('associations').select('id, name').eq('is_deleted', false).order('name')) as { id: string; name: string }[]).map(
    (a) => ({ value: a.id, label: a.name }),
  )

export const loadEventOrganizerOptions = async (): Promise<Option[]> =>
  (
    unwrap(await supabase.from('event_organizers').select('id, organization_name').eq('is_deleted', false).order('organization_name')) as {
      id: string
      organization_name: string
    }[]
  ).map((a) => ({ value: a.id, label: a.organization_name }))

export const dojoOptionsLoader = (associationId?: string) => async (): Promise<Option[]> => {
  let q = supabase.from('dojos').select('id, name, is_dojo').eq('is_deleted', false).order('name')
  if (associationId) q = q.eq('association_id', associationId)
  return (unwrap(await q) as { id: string; name: string; is_dojo: boolean }[]).map((d) => ({
    value: d.id,
    label: `${d.name}${d.is_dojo ? '' : ' (School)'}`,
  }))
}

export const coachOptionsLoader = (opts: { associationId?: string; dojoId?: string } = {}) => async (): Promise<Option[]> => {
  let q = supabase.from('coaches').select('id, first_name, last_name').eq('is_deleted', false).order('first_name')
  if (opts.associationId) q = q.eq('association_id', opts.associationId)
  if (opts.dojoId) q = q.eq('home_dojo_id', opts.dojoId)
  return (unwrap(await q) as { id: string; first_name: string; last_name: string | null }[]).map((c) => ({
    value: c.id,
    label: [c.first_name, c.last_name].filter(Boolean).join(' '),
  }))
}

export const loadRefereeOptions = async (): Promise<Option[]> =>
  (
    unwrap(await supabase.from('referees').select('id, first_name, last_name').eq('is_deleted', false).order('first_name')) as {
      id: string
      first_name: string
      last_name: string | null
    }[]
  ).map((r) => ({ value: r.id, label: [r.first_name, r.last_name].filter(Boolean).join(' ') }))

/** Embedded-select helpers shared by list pages. */
export const BELT_EMBED = 'belt:belts(name, color_hex)'

import { useQuery } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { useAuth } from './AuthProvider'

/** The org record(s) linked to the signed-in user, by role. */
export function useMyOrg() {
  const { profile } = useAuth()
  return useQuery({
    queryKey: ['my-org', profile?.id, profile?.role],
    enabled: !!profile,
    queryFn: async () => {
      const uid = profile!.id
      const one = async (table: string, select = '*') => {
        const { data } = await supabase.from(table).select(select).eq('user_id', uid).eq('is_deleted', false).limit(1).maybeSingle()
        return data as Record<string, any> | null
      }
      switch (profile!.role) {
        case 'association':
          return { association: await one('associations') }
        case 'dojo':
          return { dojo: await one('dojos', '*, association:associations(id, name)') }
        case 'coach':
          return { coach: await one('coaches') }
        case 'event_organizer': {
          return { organizer: await one('event_organizers') }
        }
        case 'event_organizer_staff': {
          const { data } = await supabase
            .from('event_organizer_staff')
            .select('organizer:event_organizers(*)')
            .eq('user_id', uid)
            .limit(1)
            .maybeSingle()
          return { organizer: (data as any)?.organizer ?? null }
        }
        default:
          return {}
      }
    },
  })
}

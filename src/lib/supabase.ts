import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

/** Set when the build has no Supabase settings; main.tsx shows it instead of a blank page. */
export const configError =
  !url || !anonKey
    ? 'VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY are not set. Add them to .env locally, or to the Vercel project environment variables and redeploy.'
    : null

export const supabase = createClient(url ?? 'https://not-configured.supabase.co', anonKey ?? 'not-configured')

/** Throws the Supabase error so react-query can surface it. */
export function unwrap<T>(res: { data: T | null; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message)
  return res.data as T
}

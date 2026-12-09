// invite-user: creates a login for an existing LKEMS record and emails an invite.
//
// POST { email, first_name?, last_name?, role, target: { table, id }, powers? }
//   table: associations | dojos | coaches | students | event_organizers | referees | admin_staff
//
// The caller's own JWT decides whether they may do this (the same SQL helpers
// the RLS policies use). Only this function, running with the service role,
// can set a user's role.
import { createClient } from 'npm:@supabase/supabase-js@2'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const ROLE_FOR_TABLE: Record<string, string> = {
  associations: 'association',
  dojos: 'dojo',
  coaches: 'coach',
  students: 'student',
  event_organizers: 'event_organizer',
  referees: 'referee', // referees sign in only to score matches on their mat
  admin_staff: 'admin_staff',
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  const url = Deno.env.get('SUPABASE_URL')!
  const anon = Deno.env.get('SUPABASE_ANON_KEY')!
  const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  const siteUrl = Deno.env.get('SITE_URL') ?? undefined

  const authHeader = req.headers.get('Authorization') ?? ''
  const caller = createClient(url, anon, { global: { headers: { Authorization: authHeader } } })
  const admin = createClient(url, service, { auth: { persistSession: false } })

  const { data: me } = await caller.auth.getUser()
  if (!me?.user) return json({ error: 'Not signed in' }, 401)

  let body: {
    email?: string; first_name?: string; last_name?: string
    target?: { table?: string; id?: string }; powers?: string[]
  }
  try { body = await req.json() } catch { return json({ error: 'Invalid JSON' }, 400) }

  const email = body.email?.trim().toLowerCase()
  const table = body.target?.table ?? ''
  const targetId = body.target?.id
  const role = ROLE_FOR_TABLE[table]
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ error: 'A valid email is required' }, 400)
  if (!role) return json({ error: 'Unknown target table' }, 400)
  if (table !== 'admin_staff' && !targetId) return json({ error: 'target.id is required' }, 400)

  // --- permission check, using the caller's JWT ---------------------------------
  const rpc = async (fn: string, args: Record<string, unknown> = {}) => {
    const { data, error } = await caller.rpc(fn, args)
    if (error) throw error
    return data === true
  }

  let row: Record<string, unknown> | null = null
  if (table !== 'admin_staff') {
    const { data, error } = await admin.from(table).select('*').eq('id', targetId).maybeSingle()
    if (error || !data) return json({ error: 'Record not found' }, 404)
    if (data.user_id) return json({ error: 'This record already has a login' }, 409)
    row = data
  }

  let allowed = false
  try {
    switch (table) {
      case 'associations':
      case 'event_organizers':
      case 'admin_staff':
        allowed = await rpc('is_super_admin')
        break
      case 'referees':
        allowed = await rpc('is_platform_admin')
        break
      case 'dojos':
        allowed = await rpc('can_manage_association', { p_association: row!.association_id })
        break
      case 'coaches':
        allowed = await rpc('can_manage_association', { p_association: row!.association_id }) ||
          (row!.home_dojo_id ? await rpc('can_manage_dojo', { p_dojo: row!.home_dojo_id }) : false)
        break
      case 'students':
        allowed = await rpc('can_manage_dojo', { p_dojo: row!.dojo_id })
        break
    }
  } catch (e) {
    return json({ error: `Permission check failed: ${(e as Error).message}` }, 500)
  }
  if (!allowed) return json({ error: 'You are not allowed to create this login' }, 403)

  // --- create the auth user and send the invite --------------------------------
  const { data: invited, error: inviteErr } = await admin.auth.admin.inviteUserByEmail(email, {
    data: { first_name: body.first_name ?? row?.first_name ?? null, last_name: body.last_name ?? row?.last_name ?? null },
    redirectTo: siteUrl ? `${siteUrl}/set-password` : undefined,
  })
  if (inviteErr || !invited?.user) return json({ error: inviteErr?.message ?? 'Invite failed' }, 400)
  const userId = invited.user.id

  await admin.auth.admin.updateUserById(userId, { app_metadata: { role } })

  const profilePatch: Record<string, unknown> = { role }
  if (table === 'admin_staff' && Array.isArray(body.powers)) profilePatch.staff_powers = body.powers
  const { error: profErr } = await admin.from('profiles').update(profilePatch).eq('id', userId)
  if (profErr) return json({ error: profErr.message }, 500)

  if (table !== 'admin_staff') {
    const { error: linkErr } = await admin.from(table).update({ user_id: userId }).eq('id', targetId)
    if (linkErr) return json({ error: linkErr.message }, 500)
  }

  return json({ user_id: userId, role })
})

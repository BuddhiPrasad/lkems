# LKEMS

Karate management platform for Sri Lanka: tournaments (requests, events, entries, draws, live scoring) and day-to-day club management (associations, dojos, coaches, students). This is the React + Supabase rebuild of the Bubble app.

- **Web app** (this repo): Super Admin, Admin Staff, Association, Dojo/School, Coach, Event Organizer, Referee.
- **Mobile app** for students and parents comes later and uses the same Supabase backend.

## Stack

React 19, TypeScript, Vite, Tailwind CSS 4, React Router, TanStack Query, Supabase (Postgres, Auth, Storage, Edge Functions, Realtime).

## Getting started

```bash
cp .env.example .env      # fill in your Supabase URL and anon key
npm install
npm run dev               # http://localhost:5173
```

`.env` is git-ignored. Never put the service-role key in it: anything prefixed `VITE_` ships to the browser.

## Deploying to Vercel

`vercel.json` sets the Vite build and sends every route to `index.html`, so links like `/admin/tournaments` work on refresh.

1. In Vercel → Project → Settings → Environment Variables, add for Production (and Preview if you use it):
   - `VITE_SUPABASE_URL` = `https://bcqapvfontlfbxqanzxs.supabase.co`
   - `VITE_SUPABASE_ANON_KEY` = your anon key
2. Redeploy. Vite reads these at build time, so changing them needs a new deploy.
3. In Supabase, point auth at the Vercel URL: Site URL = `https://<your-app>.vercel.app`, add `https://<your-app>.vercel.app/set-password` to Redirect URLs, and `supabase secrets set SITE_URL=https://<your-app>.vercel.app`.

## Setting up Supabase (one time)

1. **Apply the database migrations** in `supabase/migrations/` in order. Either:
   - with the Supabase CLI: `supabase link --project-ref bcqapvfontlfbxqanzxs` then `supabase db push`, or
   - paste each file into the Supabase SQL editor and run it, oldest first.
2. **Turn off public sign-ups**: Authentication → Sign In / Providers → disable "Allow new users to sign up". Accounts are created by admins through invites.
3. **Set the site URL**: Authentication → URL Configuration → Site URL = your app URL, and add `<app URL>/set-password` to Redirect URLs.
4. **Deploy the invite function**: `supabase functions deploy invite-user` and set `supabase secrets set SITE_URL=<app URL>`. (`SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` are provided automatically.)
5. **Create the first Super Admin**: Authentication → Users → Add user (with a password), then in the SQL editor:
   ```sql
   update public.profiles set role = 'super_admin', first_name = 'Your', last_name = 'Name'
   where email = 'you@example.com';
   ```
   Sign in at `/login`. From there you can add associations, event organizers, referees and staff, and send each one an invite.

## How access works

- Every user has one row in `profiles` with a `role`. Roles are only set by the `invite-user` Edge Function (service role) or a Super Admin. Users can't change their own role, powers or blocked state (enforced by a trigger).
- Row Level Security is on for every table. Helper functions (`is_super_admin()`, `my_association_ids()`, `can_manage_dojo()`, `can_manage_tournament()`, `can_score_event()` …) decide who sees and changes what:
  - Associations see and manage their own dojos, coaches and students. Dojos manage their own coaches and students. Coaches see their dojos' students. Students and parents see only their own data.
  - Tournament requests can only be approved or denied by a Super Admin (`approve_request()` / `deny_request()`).
  - Published tournaments, their events, draws, matches and scores are public (read-only) for live scoreboards. Student records are never public; draw sheets use the `public_competitors` view (name and dojo only).
  - Payment and check-in fields can't be set by students; check-in runs through `check_in_participant()`.
- Storage buckets: `logos` (public), `medical-reports` and `documents` (private, per-participant / per-request folders).

## Tests

```bash
npm run typecheck && npm run lint && npm test
# Database + RLS tests against any scratch Postgres 15+ (uses a small Supabase auth/storage stub):
PGHOST=localhost PGUSER=postgres npm run db:test
```

`supabase/tests/rls_test.sql` checks data isolation between associations, dojos, coaches and students, the request approval rules, check-in, kumite scoring (senshu, 8-point lead, winner advancement), kata totals and storage access.

## Project layout

```
src/
  auth/          session + profile context, route guards, useMyOrg()
  components/    UI kit, generic CrudTable, InviteLogin, QrCode
  layouts/       AppShell (role-based sidebar)
  pages/admin/   super admin pages + tournament wizard
  pages/shared/  org tables, tournament lists/requests, auth pages, profile
  pages/RolePages.tsx  association, dojo, coach, organizer, referee pages
  nav.ts         sidebar items and home page per role
supabase/
  migrations/    schema, RLS, functions, reference data, storage
  functions/     invite-user Edge Function
  tests/         RLS test suite
docs/ROADMAP.md  what is built and what comes next
```

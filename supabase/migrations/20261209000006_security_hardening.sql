-- Security hardening from the Supabase security advisor (first deploy, 9 Dec 2026).

-- 1. Pin search_path on the remaining functions (lint 0011).
alter function public.set_updated_at() set search_path = '';
alter function public.compute_kata_total() set search_path = '';
alter function public.try_uuid(text) set search_path = '';

-- 2. Trigger functions are never called through the API (lint 0028/0029).
--    Postgres does not check EXECUTE when a trigger fires, so this is safe.
revoke execute on function public.handle_new_user(), public.refresh_match_score()
  from public, anon, authenticated;

-- 3. Signed-out visitors only need the helpers used by the public scoreboard
--    policies (tournaments, events, entries, draws, matches, scores, kata):
--    is_tournament_public, can_view_tournament, can_manage_tournament,
--    can_enter_for_dojo, my_student_ids. Everything else is signed-in only.
revoke execute on function
  public.auth_role(), public.is_super_admin(), public.is_platform_admin(),
  public.has_power(public.staff_power),
  public.my_association_ids(), public.my_dojo_ids(), public.my_coach_ids(),
  public.my_coach_dojo_ids(), public.my_event_organizer_ids(),
  public.can_manage_association(uuid), public.can_manage_dojo(uuid),
  public.can_view_dojo_people(uuid), public.can_view_student(uuid),
  public.can_score_event(uuid), public.can_view_profile(uuid),
  public.can_access_participant(uuid), public.can_access_request(uuid),
  public.can_write_logo(text)
  from public, anon;

grant execute on function
  public.auth_role(), public.is_super_admin(), public.is_platform_admin(),
  public.has_power(public.staff_power),
  public.my_association_ids(), public.my_dojo_ids(), public.my_coach_ids(),
  public.my_coach_dojo_ids(), public.my_event_organizer_ids(),
  public.can_manage_association(uuid), public.can_manage_dojo(uuid),
  public.can_view_dojo_people(uuid), public.can_view_student(uuid),
  public.can_score_event(uuid), public.can_view_profile(uuid),
  public.can_access_participant(uuid), public.can_access_request(uuid),
  public.can_write_logo(text)
  to authenticated;

-- Note: public.public_competitors is SECURITY DEFINER on purpose (lint 0010).
-- It exposes only entry name + dojo name, filtered by the same visibility
-- helpers, so draw sheets work without opening the students table.

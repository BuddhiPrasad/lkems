-- Auth wiring, role helpers and row level security.
--
-- Roles live in public.profiles.role. A new auth user gets a profile whose role
-- comes from raw_app_meta_data.role, which only the service role can set (the
-- invite-user Edge Function does this). Users can never pick their own role.

-- ---------------------------------------------------------------------------
-- New user -> profile
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_role public.account_type;
begin
  begin
    v_role := coalesce((new.raw_app_meta_data ->> 'role')::public.account_type, 'student');
  exception when invalid_text_representation then
    v_role := 'student';
  end;

  insert into public.profiles (id, email, first_name, last_name, role)
  values (
    new.id,
    new.email,
    new.raw_user_meta_data ->> 'first_name',
    new.raw_user_meta_data ->> 'last_name',
    v_role
  )
  on conflict (id) do nothing;
  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Role helpers. SECURITY DEFINER so policies can call them without recursion.
-- ---------------------------------------------------------------------------
create or replace function public.auth_role() returns public.account_type
language sql stable security definer set search_path = '' as $$
  select p.role from public.profiles p
  where p.id = auth.uid() and not p.is_blocked and not p.is_deleted
$$;

create or replace function public.is_super_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(public.auth_role() = 'super_admin', false)
$$;

create or replace function public.is_platform_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(public.auth_role() in ('super_admin', 'admin_staff'), false)
$$;

create or replace function public.has_power(p public.staff_power) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_super_admin() or exists (
    select 1 from public.profiles pr
    where pr.id = auth.uid() and pr.role = 'admin_staff'
      and not pr.is_blocked and not pr.is_deleted and p = any (pr.staff_powers)
  )
$$;

create or replace function public.my_association_ids() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select a.id from public.associations a
  where a.user_id = auth.uid() and not a.is_deleted and not a.is_blocked
$$;

create or replace function public.my_dojo_ids() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select d.id from public.dojos d where d.user_id = auth.uid() and not d.is_deleted
$$;

create or replace function public.my_coach_ids() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select c.id from public.coaches c where c.user_id = auth.uid() and not c.is_deleted
$$;

-- Dojos a coach works at: home dojo plus coach_dojos.
create or replace function public.my_coach_dojo_ids() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select c.home_dojo_id from public.coaches c
  where c.user_id = auth.uid() and not c.is_deleted and c.home_dojo_id is not null
  union
  select cd.dojo_id from public.coach_dojos cd
  join public.coaches c on c.id = cd.coach_id
  where c.user_id = auth.uid() and not c.is_deleted
$$;

-- Students the current user is, or is a guardian of.
create or replace function public.my_student_ids() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select s.id from public.students s where s.user_id = auth.uid() and not s.is_deleted
  union
  select g.student_id from public.student_guardians g where g.user_id = auth.uid()
$$;

create or replace function public.my_event_organizer_ids() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select e.id from public.event_organizers e
  where e.user_id = auth.uid() and not e.is_deleted and not e.is_blocked
  union
  select s.event_organizer_id from public.event_organizer_staff s where s.user_id = auth.uid()
$$;

-- Can the user manage this association (admin with branch powers, or the association itself)?
create or replace function public.can_manage_association(p_association uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_super_admin()
      or public.has_power('update_branch')
      or p_association in (select public.my_association_ids())
$$;

-- Can the user manage this dojo (admin, its association, or the dojo account)?
create or replace function public.can_manage_dojo(p_dojo uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_super_admin()
      or public.has_power('update_branch')
      or p_dojo in (select public.my_dojo_ids())
      or exists (
        select 1 from public.dojos d
        where d.id = p_dojo and d.association_id in (select public.my_association_ids())
      )
$$;

-- Read access to a dojo's people: managers plus the dojo's coaches.
create or replace function public.can_view_dojo_people(p_dojo uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_platform_admin()
      or public.can_manage_dojo(p_dojo)
      or p_dojo in (select public.my_coach_dojo_ids())
$$;

create or replace function public.can_view_student(p_student uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.students s
    where s.id = p_student
      and (
        public.can_view_dojo_people(s.dojo_id)
        or s.coach_id in (select public.my_coach_ids())
        or s.id in (select public.my_student_ids())
      )
  )
$$;

-- Tournament management: super admin, assigned staff, or the organising association / event organiser.
create or replace function public.can_manage_tournament(p_tournament uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_super_admin()
      or exists (select 1 from public.tournament_staff ts where ts.tournament_id = p_tournament and ts.user_id = auth.uid())
      or exists (
        select 1 from public.tournaments t
        where t.id = p_tournament
          and (t.association_id in (select public.my_association_ids())
               or t.event_organizer_id in (select public.my_event_organizer_ids()))
      )
$$;

-- Published tournaments, their events, draws and scores are public (live scoreboards).
create or replace function public.is_tournament_public(p_tournament uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.tournaments t
    where t.id = p_tournament and t.is_published and t.status = 'approved' and not t.is_deleted
  )
$$;

create or replace function public.can_view_tournament(p_tournament uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_platform_admin()
      or public.is_tournament_public(p_tournament)
      or public.can_manage_tournament(p_tournament)
$$;

-- Scoring: tournament managers, or a signed-in referee who is on the event's mat crew.
create or replace function public.can_score_event(p_event uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.events e
    where e.id = p_event
      and (
        public.can_manage_tournament(e.tournament_id)
        or exists (
          select 1 from public.mats m
          join public.referees r on r.user_id = auth.uid() and not r.is_deleted
          where m.id = e.mat_id
            and (m.manager_referee_id = r.id or m.third_umpire_referee_id = r.id
                 or exists (select 1 from public.mat_referees mr where mr.mat_id = m.id and mr.referee_id = r.id))
        )
      )
  )
$$;

-- Who may manage a tournament entry for a dojo: the dojo's managers or its coaches.
create or replace function public.can_enter_for_dojo(p_dojo uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.can_manage_dojo(p_dojo) or p_dojo in (select public.my_coach_dojo_ids())
$$;

-- Users visible to the current user (for profile lookups).
create or replace function public.can_view_profile(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_user = auth.uid()
      or public.is_platform_admin()
      or exists (select 1 from public.associations a where a.user_id = p_user and public.can_manage_association(a.id))
      or exists (select 1 from public.dojos d where d.user_id = p_user and public.can_view_dojo_people(d.id))
      or exists (select 1 from public.coaches c where c.user_id = p_user
                 and (public.can_manage_association(c.association_id) or c.home_dojo_id in (select public.my_dojo_ids())))
      or exists (select 1 from public.students s where s.user_id = p_user and public.can_view_student(s.id))
$$;

-- ---------------------------------------------------------------------------
-- Guard privileged profile columns
-- ---------------------------------------------------------------------------
-- Runs as the caller (not SECURITY DEFINER) so current_user is the API role.
create or replace function public.guard_profile_update() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user in ('authenticated', 'anon') and not public.is_super_admin() then
    if new.role is distinct from old.role
       or new.staff_powers is distinct from old.staff_powers
       or new.is_deleted is distinct from old.is_deleted
       or (new.is_blocked is distinct from old.is_blocked and not public.has_power('update_staff')) then
      raise exception 'Only a super admin can change role, powers or account state';
    end if;
  end if;
  return new;
end $$;

create trigger guard_profile_update before update on public.profiles
  for each row execute function public.guard_profile_update();

-- Participants: students/guardians may only upload medical reports; payment and
-- check-in fields are set by managers, the PayHere webhook or check_in_participant().
-- Runs as the caller (not SECURITY DEFINER) so current_user is the API role.
create or replace function public.guard_participant_update() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user in ('authenticated', 'anon') and not public.can_manage_tournament(old.tournament_id) then
    if new.payment_status is distinct from old.payment_status
       or new.paid_at is distinct from old.paid_at
       or new.is_attended is distinct from old.is_attended
       or new.attended_at is distinct from old.attended_at
       or new.qr_token is distinct from old.qr_token
       or new.tournament_id is distinct from old.tournament_id
       or new.student_id is distinct from old.student_id then
      raise exception 'Not allowed to change payment or check-in fields';
    end if;
    -- Only a coach or dojo can review medical reports.
    if new.medical_status is distinct from old.medical_status and not public.can_enter_for_dojo(old.dojo_id) then
      raise exception 'Not allowed to review medical reports';
    end if;
  end if;
  return new;
end $$;

create trigger guard_participant_update before update on public.tournament_participants
  for each row execute function public.guard_participant_update();

-- Requests: requesters cannot approve their own request.
-- Runs as the caller (not SECURITY DEFINER) so current_user is the API role.
create or replace function public.guard_request_update() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user in ('authenticated', 'anon') and not public.is_super_admin() then
    if new.status in ('approved', 'denied') and new.status is distinct from old.status then
      raise exception 'Only a super admin can approve or deny a request';
    end if;
    if new.tournament_id is distinct from old.tournament_id or new.deny_reason is distinct from old.deny_reason then
      raise exception 'Only a super admin can link a tournament or set a deny reason';
    end if;
  end if;
  return new;
end $$;

create trigger guard_request_update before update on public.tournament_requests
  for each row execute function public.guard_request_update();

-- Tournaments: only a super admin can approve or publish.
-- Runs as the caller (not SECURITY DEFINER) so current_user is the API role.
create or replace function public.guard_tournament_update() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user in ('authenticated', 'anon') and not public.is_super_admin() then
    if new.status is distinct from old.status
       or new.is_published is distinct from old.is_published
       or new.association_id is distinct from old.association_id
       or new.event_organizer_id is distinct from old.event_organizer_id then
      raise exception 'Only a super admin can change status, publishing or the organiser';
    end if;
  end if;
  return new;
end $$;

create trigger guard_tournament_update before update on public.tournaments
  for each row execute function public.guard_tournament_update();

-- ---------------------------------------------------------------------------
-- Enable RLS everywhere
-- ---------------------------------------------------------------------------
do $$
declare t record;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t.tablename);
  end loop;
end $$;

-- Reference data: readable by everyone, editable by super admin.
create policy belts_read on public.belts for select using (true);
create policy belts_write on public.belts for all to authenticated using (public.is_super_admin()) with check (public.is_super_admin());
create policy dan_read on public.dan_levels for select using (true);
create policy dan_write on public.dan_levels for all to authenticated using (public.is_super_admin()) with check (public.is_super_admin());
create policy strikes_read on public.strike_types for select using (true);
create policy strikes_write on public.strike_types for all to authenticated using (public.is_super_admin()) with check (public.is_super_admin());

-- Profiles
create policy profiles_read on public.profiles for select to authenticated using (public.can_view_profile(id));
create policy profiles_update_self on public.profiles for update to authenticated
  using (id = auth.uid() or public.is_super_admin() or public.has_power('update_staff'))
  with check (id = auth.uid() or public.is_super_admin() or public.has_power('update_staff'));

-- Subscription plans
create policy plans_read on public.subscription_plans for select to authenticated using (not is_deleted or public.is_super_admin());
create policy plans_write on public.subscription_plans for all to authenticated using (public.is_super_admin()) with check (public.is_super_admin());

-- Associations: names are visible to all signed-in users (shown on entries and scoreboards).
create policy assoc_read on public.associations for select to authenticated using (not is_deleted or public.is_platform_admin());
create policy assoc_insert on public.associations for insert to authenticated with check (public.has_power('create_branch'));
create policy assoc_update on public.associations for update to authenticated
  using (public.can_manage_association(id)) with check (public.can_manage_association(id));
create policy assoc_delete on public.associations for delete to authenticated using (public.has_power('delete_branch'));

-- Dojos
create policy dojos_read on public.dojos for select to authenticated using (not is_deleted or public.can_manage_dojo(id));
create policy dojos_insert on public.dojos for insert to authenticated with check (public.can_manage_association(association_id));
create policy dojos_update on public.dojos for update to authenticated using (public.can_manage_dojo(id)) with check (public.can_manage_dojo(id));
create policy dojos_delete on public.dojos for delete to authenticated using (public.has_power('delete_branch'));

-- Coaches
create policy coaches_read on public.coaches for select to authenticated using (
  public.is_platform_admin()
  or public.can_manage_association(association_id)
  or (home_dojo_id is not null and public.can_view_dojo_people(home_dojo_id))
  or exists (select 1 from public.coach_dojos cd where cd.coach_id = coaches.id and public.can_view_dojo_people(cd.dojo_id))
  or user_id = auth.uid()
);
create policy coaches_insert on public.coaches for insert to authenticated with check (
  public.can_manage_association(association_id)
  or (home_dojo_id in (select public.my_dojo_ids())
      and association_id = (select d.association_id from public.dojos d where d.id = coaches.home_dojo_id))
);
create policy coaches_update on public.coaches for update to authenticated using (
  public.can_manage_association(association_id) or home_dojo_id in (select public.my_dojo_ids())
) with check (
  public.can_manage_association(association_id) or home_dojo_id in (select public.my_dojo_ids())
);
create policy coaches_delete on public.coaches for delete to authenticated using (public.can_manage_association(association_id));

create policy coach_dojos_read on public.coach_dojos for select to authenticated using (
  public.can_view_dojo_people(dojo_id) or coach_id in (select public.my_coach_ids())
);
create policy coach_dojos_write on public.coach_dojos for all to authenticated
  using (public.can_manage_dojo(dojo_id)) with check (public.can_manage_dojo(dojo_id));

-- Students
create policy students_read on public.students for select to authenticated using (public.can_view_student(id));
create policy students_insert on public.students for insert to authenticated with check (public.can_manage_dojo(dojo_id));
create policy students_update on public.students for update to authenticated
  using (public.can_manage_dojo(dojo_id) or coach_id in (select public.my_coach_ids()))
  with check (public.can_manage_dojo(dojo_id) or coach_id in (select public.my_coach_ids()));
create policy students_delete on public.students for delete to authenticated using (public.can_manage_dojo(dojo_id));

create policy guardians_read on public.student_guardians for select to authenticated using (
  user_id = auth.uid() or public.can_view_student(student_id)
);
create policy guardians_write on public.student_guardians for all to authenticated using (
  exists (select 1 from public.students s where s.id = student_id and public.can_manage_dojo(s.dojo_id))
) with check (
  exists (select 1 from public.students s where s.id = student_id and public.can_manage_dojo(s.dojo_id))
);

-- Class sessions and attendance
create policy sessions_read on public.class_sessions for select to authenticated using (
  public.can_view_dojo_people(dojo_id)
  or id in (select css.session_id from public.class_session_students css where css.student_id in (select public.my_student_ids()))
);
create policy sessions_write on public.class_sessions for all to authenticated
  using (public.can_manage_dojo(dojo_id)) with check (public.can_manage_dojo(dojo_id));

create policy session_students_read on public.class_session_students for select to authenticated using (
  public.can_view_student(student_id)
);
create policy session_students_write on public.class_session_students for all to authenticated using (
  exists (select 1 from public.class_sessions cs where cs.id = session_id and public.can_manage_dojo(cs.dojo_id))
) with check (
  exists (select 1 from public.class_sessions cs where cs.id = session_id and public.can_manage_dojo(cs.dojo_id))
);

create policy meetings_read on public.class_meetings for select to authenticated using (public.can_view_dojo_people(dojo_id));
create policy meetings_write on public.class_meetings for all to authenticated
  using (public.can_enter_for_dojo(dojo_id)) with check (public.can_enter_for_dojo(dojo_id));

create policy attendance_read on public.class_attendance for select to authenticated using (public.can_view_student(student_id));
create policy attendance_write on public.class_attendance for all to authenticated using (
  exists (select 1 from public.class_meetings m where m.id = meeting_id and public.can_enter_for_dojo(m.dojo_id))
) with check (
  exists (select 1 from public.class_meetings m where m.id = meeting_id and public.can_enter_for_dojo(m.dojo_id))
);

-- Event organisers
create policy eo_read on public.event_organizers for select to authenticated using (not is_deleted or public.is_platform_admin());
create policy eo_insert on public.event_organizers for insert to authenticated with check (public.is_super_admin());
create policy eo_update on public.event_organizers for update to authenticated
  using (public.is_super_admin() or user_id = auth.uid()) with check (public.is_super_admin() or user_id = auth.uid());
create policy eo_delete on public.event_organizers for delete to authenticated using (public.is_super_admin());

create policy eo_staff_read on public.event_organizer_staff for select to authenticated using (
  public.is_platform_admin() or event_organizer_id in (select public.my_event_organizer_ids())
);
create policy eo_staff_write on public.event_organizer_staff for all to authenticated using (
  public.is_super_admin() or exists (select 1 from public.event_organizers e where e.id = event_organizer_id and e.user_id = auth.uid())
) with check (
  public.is_super_admin() or exists (select 1 from public.event_organizers e where e.id = event_organizer_id and e.user_id = auth.uid())
);

-- Referee council
create policy referees_read on public.referees for select to authenticated using (true);
create policy referees_write on public.referees for all to authenticated using (public.is_platform_admin()) with check (public.is_platform_admin());

-- Tournament requests
create policy requests_read on public.tournament_requests for select to authenticated using (
  public.is_platform_admin()
  or association_id in (select public.my_association_ids())
  or event_organizer_id in (select public.my_event_organizer_ids())
);
create policy requests_insert on public.tournament_requests for insert to authenticated with check (
  status in ('draft', 'waiting_for_approval')
  and (association_id in (select public.my_association_ids())
       or event_organizer_id in (select public.my_event_organizer_ids())
       or public.is_super_admin())
);
create policy requests_update on public.tournament_requests for update to authenticated using (
  public.is_super_admin()
  or ((association_id in (select public.my_association_ids()) or event_organizer_id in (select public.my_event_organizer_ids()))
      and status in ('draft', 'waiting_for_approval'))
) with check (
  public.is_super_admin()
  or association_id in (select public.my_association_ids())
  or event_organizer_id in (select public.my_event_organizer_ids())
);
create policy requests_delete on public.tournament_requests for delete to authenticated using (
  public.is_super_admin()
  or (status = 'draft' and (association_id in (select public.my_association_ids()) or event_organizer_id in (select public.my_event_organizer_ids())))
);

-- Tournaments
create policy tournaments_read on public.tournaments for select using (
  public.is_tournament_public(id)
  or (auth.uid() is not null and (
        public.can_view_tournament(id)
        -- dojos, coaches and students see approved tournaments they can enter
        or (status = 'approved' and not is_deleted)
     ))
);
create policy tournaments_insert on public.tournaments for insert to authenticated with check (public.is_super_admin());
create policy tournaments_update on public.tournaments for update to authenticated
  using (public.can_manage_tournament(id)) with check (public.can_manage_tournament(id));
create policy tournaments_delete on public.tournaments for delete to authenticated using (public.is_super_admin());

create policy tstaff_read on public.tournament_staff for select to authenticated using (
  user_id = auth.uid() or public.can_manage_tournament(tournament_id)
);
create policy tstaff_write on public.tournament_staff for all to authenticated using (public.is_super_admin()) with check (public.is_super_admin());

-- Tournament children readable when the tournament is, writable by managers.
create policy mats_read on public.mats for select using (
  exists (select 1 from public.tournaments t where t.id = tournament_id)  -- defers to tournaments_read
);
create policy mats_write on public.mats for all to authenticated
  using (public.can_manage_tournament(tournament_id)) with check (public.can_manage_tournament(tournament_id));

create policy mat_refs_read on public.mat_referees for select using (
  exists (select 1 from public.mats m where m.id = mat_id)
);
create policy mat_refs_write on public.mat_referees for all to authenticated using (
  exists (select 1 from public.mats m where m.id = mat_id and public.can_manage_tournament(m.tournament_id))
) with check (
  exists (select 1 from public.mats m where m.id = mat_id and public.can_manage_tournament(m.tournament_id))
);

create policy events_read on public.events for select using (
  exists (select 1 from public.tournaments t where t.id = tournament_id)
);
create policy events_write on public.events for all to authenticated
  using (public.can_manage_tournament(tournament_id)) with check (public.can_manage_tournament(tournament_id));

-- Participants and entries
create policy participants_read on public.tournament_participants for select to authenticated using (
  public.can_manage_tournament(tournament_id)
  or public.can_enter_for_dojo(dojo_id)
  or student_id in (select public.my_student_ids())
  or exists (select 1 from public.students s where s.id = student_id and s.coach_id in (select public.my_coach_ids()))
);
create policy participants_insert on public.tournament_participants for insert to authenticated with check (
  public.can_manage_tournament(tournament_id)
  or (public.can_enter_for_dojo(dojo_id)
      and exists (select 1 from public.students s where s.id = tournament_participants.student_id and s.dojo_id = tournament_participants.dojo_id))
);
create policy participants_update on public.tournament_participants for update to authenticated using (
  public.can_manage_tournament(tournament_id)
  or public.can_enter_for_dojo(dojo_id)
  or student_id in (select public.my_student_ids())
) with check (
  public.can_manage_tournament(tournament_id)
  or public.can_enter_for_dojo(dojo_id)
  or student_id in (select public.my_student_ids())
);
create policy participants_delete on public.tournament_participants for delete to authenticated using (
  public.can_manage_tournament(tournament_id) or public.can_enter_for_dojo(dojo_id)
);

create policy teams_read on public.teams for select using (
  exists (select 1 from public.events e where e.id = event_id)
);
create policy teams_write on public.teams for all to authenticated using (
  public.can_enter_for_dojo(dojo_id)
  or exists (select 1 from public.events e where e.id = event_id and public.can_manage_tournament(e.tournament_id))
) with check (
  public.can_enter_for_dojo(dojo_id)
  or exists (select 1 from public.events e where e.id = event_id and public.can_manage_tournament(e.tournament_id))
);

create policy team_members_read on public.team_members for select using (
  exists (select 1 from public.teams t where t.id = team_id)
);
create policy team_members_write on public.team_members for all to authenticated using (
  exists (select 1 from public.teams t where t.id = team_id and public.can_enter_for_dojo(t.dojo_id))
) with check (
  exists (select 1 from public.teams t where t.id = team_id and public.can_enter_for_dojo(t.dojo_id))
);

-- Entries are public once the tournament is published (draw sheets show names and dojos).
create policy entries_read on public.event_entries for select using (
  public.is_tournament_public(tournament_id)
  or (auth.uid() is not null and (
        public.can_manage_tournament(tournament_id)
        or public.can_enter_for_dojo(dojo_id)
        or student_id in (select public.my_student_ids())
     ))
);
create policy entries_insert on public.event_entries for insert to authenticated with check (
  public.can_manage_tournament(tournament_id) or public.can_enter_for_dojo(dojo_id)
);
create policy entries_update on public.event_entries for update to authenticated using (
  public.can_manage_tournament(tournament_id) or public.can_enter_for_dojo(dojo_id)
) with check (
  public.can_manage_tournament(tournament_id) or public.can_enter_for_dojo(dojo_id)
);
create policy entries_delete on public.event_entries for delete to authenticated using (
  public.can_manage_tournament(tournament_id) or public.can_enter_for_dojo(dojo_id)
);

create policy checkin_read on public.tournament_checkin_log for select to authenticated using (public.can_manage_tournament(tournament_id));

-- Students' names on public draws: expose a narrow view instead of the students table.
create view public.public_competitors with (security_invoker = false) as
  select e.id as entry_id, e.event_id, e.tournament_id,
         coalesce(trim(s.first_name || ' ' || coalesce(s.last_name, '')), tm.name) as display_name,
         d.name as dojo_name
  from public.event_entries e
  left join public.students s on s.id = e.student_id
  left join public.teams tm on tm.id = e.team_id
  join public.dojos d on d.id = e.dojo_id
  where public.is_tournament_public(e.tournament_id) or public.can_view_tournament(e.tournament_id)
     or public.can_enter_for_dojo(e.dojo_id);
grant select on public.public_competitors to anon, authenticated;

-- Draws, rounds, matches, scores, kata
create policy draws_read on public.draws for select using (public.can_view_tournament(tournament_id));
create policy draws_write on public.draws for all to authenticated
  using (public.can_manage_tournament(tournament_id)) with check (public.can_manage_tournament(tournament_id));

create policy rounds_read on public.rounds for select using (
  exists (select 1 from public.draws d where d.id = draw_id and public.can_view_tournament(d.tournament_id))
);
create policy rounds_write on public.rounds for all to authenticated using (
  exists (select 1 from public.draws d where d.id = draw_id and public.can_manage_tournament(d.tournament_id))
) with check (
  exists (select 1 from public.draws d where d.id = draw_id and public.can_manage_tournament(d.tournament_id))
);

create policy matches_read on public.matches for select using (
  exists (select 1 from public.events e where e.id = event_id and public.can_view_tournament(e.tournament_id))
);
create policy matches_write on public.matches for all to authenticated
  using (public.can_score_event(event_id)) with check (public.can_score_event(event_id));

create policy scores_read on public.match_scores for select using (
  exists (select 1 from public.matches m join public.events e on e.id = m.event_id
          where m.id = match_id and public.can_view_tournament(e.tournament_id))
);
create policy scores_write on public.match_scores for all to authenticated using (
  exists (select 1 from public.matches m where m.id = match_id and public.can_score_event(m.event_id))
) with check (
  exists (select 1 from public.matches m where m.id = match_id and public.can_score_event(m.event_id))
);

create policy kata_read on public.kata_performances for select using (
  exists (select 1 from public.events e where e.id = event_id and public.can_view_tournament(e.tournament_id))
);
create policy kata_write on public.kata_performances for all to authenticated
  using (public.can_score_event(event_id)) with check (public.can_score_event(event_id));

-- Payments
create policy payments_read on public.payments for select to authenticated using (
  public.is_platform_admin()
  or association_id in (select public.my_association_ids())
  or (dojo_id is not null and public.can_manage_dojo(dojo_id))
  or coach_id in (select public.my_coach_ids())
  or student_id in (select public.my_student_ids())
  or (tournament_id is not null and public.can_manage_tournament(tournament_id))
);
-- Manual payments (cash / bank slip). Gateway payments are written by the PayHere Edge Function.
create policy payments_insert on public.payments for insert to authenticated with check (
  type <> 'ticket_purchase' and (
    public.is_platform_admin()
    or (association_id is not null and public.can_manage_association(association_id))
    or (dojo_id is not null and public.can_manage_dojo(dojo_id))
  )
);
create policy payments_update on public.payments for update to authenticated using (
  public.is_platform_admin()
  or (association_id is not null and public.can_manage_association(association_id))
  or (dojo_id is not null and public.can_manage_dojo(dojo_id))
) with check (type <> 'ticket_purchase' or public.is_platform_admin());

-- Grading
create policy gradings_read on public.gradings for select to authenticated using (
  public.can_manage_association(association_id)
  or exists (select 1 from public.dojos d where d.association_id = gradings.association_id
             and (d.id in (select public.my_dojo_ids()) or d.id in (select public.my_coach_dojo_ids())))
);
create policy gradings_write on public.gradings for all to authenticated
  using (public.can_manage_association(association_id)) with check (public.can_manage_association(association_id));

create policy nominees_read on public.grading_nominees for select to authenticated using (
  public.can_view_dojo_people(dojo_id) or student_id in (select public.my_student_ids())
);
create policy nominees_write on public.grading_nominees for all to authenticated
  using (public.can_manage_dojo(dojo_id)) with check (public.can_manage_dojo(dojo_id));

-- Subscriptions
create policy subs_read on public.association_subscriptions for select to authenticated using (public.can_manage_association(association_id));
create policy subs_write on public.association_subscriptions for all to authenticated
  using (public.can_manage_association(association_id)) with check (public.can_manage_association(association_id));
create policy cycles_read on public.subscription_cycles for select to authenticated using (public.can_manage_association(association_id));
create policy cycles_write on public.subscription_cycles for all to authenticated using (public.is_super_admin()) with check (public.is_super_admin());

-- Notifications
create policy notif_read on public.notifications for select to authenticated using (
  created_by = auth.uid() or public.is_platform_admin()
  or exists (select 1 from public.notification_recipients r where r.notification_id = notifications.id and r.user_id = auth.uid())
);
create policy notif_insert on public.notifications for insert to authenticated with check (
  public.is_platform_admin() or (association_id is not null and association_id in (select public.my_association_ids()))
);
create policy notif_recipients_read on public.notification_recipients for select to authenticated using (
  user_id = auth.uid()
  or exists (select 1 from public.notifications n where n.id = notification_id and (n.created_by = auth.uid() or public.is_platform_admin()))
);
create policy notif_recipients_mark_read on public.notification_recipients for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Devices
create policy devices_own on public.devices for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

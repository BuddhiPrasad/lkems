-- Tournament entries (eligibility checks) and draw generation.
--
-- * entry_problem(): why a student can't enter an event (gender, age, belt, weight,
--   host association), or null when they can. The entry screens show the same reasons.
-- * Triggers on event_entries / team_members enforce it for app users (SQL run without a
--   signed-in user, such as the test-data seed, skips the category checks), fill in tournament, dojo and
--   participant rows, and lock entries once an event's draw is made.
-- * place_in_match() now passes players straight through bye matches, so byes deep in a
--   bracket (double elimination losers draw) resolve themselves.
-- * save_event_draw(): stores a draw plan built by the app's draw engine in one transaction.

-- ---------------------------------------------------------------------------
-- Eligibility
-- ---------------------------------------------------------------------------
create or replace function public.entry_problem(p_event uuid, p_student uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  ev public.events;
  t public.tournaments;
  s public.students;
  v_assoc uuid;
  v_age int;
  v_belt smallint;
  v_from smallint;
  v_to smallint;
begin
  select * into ev from public.events where id = p_event;
  if not found then return 'Event not found'; end if;
  select * into t from public.tournaments where id = ev.tournament_id;
  select * into s from public.students where id = p_student;
  if not found or s.is_deleted then return 'Student not found'; end if;

  if t.request_type = 'in_association' then
    select association_id into v_assoc from public.dojos where id = s.dojo_id;
    if v_assoc is distinct from t.association_id then
      return 'Only students of the host association can enter';
    end if;
  end if;

  if ev.gender is not null and s.gender is distinct from ev.gender then
    return case when s.gender is null then 'Gender is missing' else 'Wrong gender for this event' end;
  end if;

  if ev.age_from is not null or ev.age_to is not null then
    if s.date_of_birth is null then return 'Date of birth is missing'; end if;
    v_age := extract(year from age(coalesce(t.starts_at::date, current_date), s.date_of_birth))::int;
    if v_age < coalesce(ev.age_from, 0) or v_age > coalesce(ev.age_to, 200) then
      return format('Age %s is outside %s–%s', v_age, coalesce(ev.age_from::text, 'any'), coalesce(ev.age_to::text, 'any'));
    end if;
  end if;

  if ev.belt_from_id is not null or ev.belt_to_id is not null then
    if s.belt_id is null then return 'Belt is missing'; end if;
    select sort_order into v_belt from public.belts where id = s.belt_id;
    select sort_order into v_from from public.belts where id = ev.belt_from_id;
    select sort_order into v_to from public.belts where id = ev.belt_to_id;
    if (v_from is not null and v_belt < v_from) or (v_to is not null and v_belt > v_to) then
      return 'Belt is outside the event''s range';
    end if;
  end if;

  if ev.kind = 'kumite' and (ev.weight_from is not null or ev.weight_to is not null) then
    if s.weight_kg is null then return 'Weight is missing'; end if;
    if s.weight_kg < coalesce(ev.weight_from, 0) or s.weight_kg > coalesce(ev.weight_to, 999) then
      return format('Weight %s kg is outside %s–%s kg', s.weight_kg, coalesce(ev.weight_from::text, '0'), coalesce(ev.weight_to::text, 'any'));
    end if;
  end if;

  return null;
end $$;

-- Entries are open while the tournament is approved, not finished and before the assign deadline.
-- Tournament managers can still add entries after the deadline.
create or replace function public.entries_open_problem(p_tournament uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
declare t public.tournaments;
begin
  if auth.uid() is null or public.can_manage_tournament(p_tournament) then return null; end if;
  select * into t from public.tournaments where id = p_tournament;
  if t.status <> 'approved' or t.is_deleted then return 'This tournament is not open for entries'; end if;
  if t.is_completed then return 'This tournament has finished'; end if;
  if t.assign_deadline is not null and now() > t.assign_deadline then return 'The entry deadline has passed'; end if;
  return null;
end $$;

create or replace function public.ensure_participant(p_tournament uuid, p_student uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  insert into public.tournament_participants (tournament_id, student_id, dojo_id)
  select p_tournament, s.id, s.dojo_id from public.students s where s.id = p_student
  on conflict (tournament_id, student_id) do nothing;
  select id into v from public.tournament_participants where tournament_id = p_tournament and student_id = p_student;
  return v;
end $$;

create or replace function public.check_event_entry() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  ev public.events;
  tm public.teams;
  s public.students;
  v_problem text;
begin
  select * into ev from public.events where id = new.event_id;
  if not found then raise exception 'Event not found'; end if;
  new.tournament_id := ev.tournament_id;

  if exists (select 1 from public.draws where event_id = new.event_id) then
    raise exception 'The draw for % is already made. Clear the draw before changing its entries.', ev.name;
  end if;
  v_problem := public.entries_open_problem(ev.tournament_id);
  if v_problem is not null then raise exception '%', v_problem; end if;

  if new.student_id is not null then
    if not ev.is_solo then raise exception '% is a team event: enter a team instead', ev.name; end if;
    select * into s from public.students where id = new.student_id;
    v_problem := case when auth.uid() is not null then public.entry_problem(new.event_id, new.student_id) end;
    if v_problem is not null then
      raise exception '%: %', trim(s.first_name || ' ' || coalesce(s.last_name, '')), v_problem;
    end if;
    new.dojo_id := s.dojo_id;
    new.coach_id := coalesce(new.coach_id, s.coach_id);
    new.participant_id := public.ensure_participant(ev.tournament_id, new.student_id);
  else
    if ev.is_solo then raise exception '% is a solo event: enter students, not teams', ev.name; end if;
    select * into tm from public.teams where id = new.team_id;
    if tm.event_id is distinct from new.event_id then raise exception 'The team belongs to another event'; end if;
    new.dojo_id := tm.dojo_id;
  end if;
  return new;
end $$;

create trigger check_event_entry before insert or update of event_id, student_id, team_id, dojo_id on public.event_entries
  for each row execute function public.check_event_entry();

-- Withdrawing after the draw would leave holes in it (or silently drop kata scores).
-- Deleting the event itself (cascade) is still fine: the event row is gone by then.
-- SQL run without a signed-in user (cleanup scripts) is not blocked.
create or replace function public.lock_entry_delete() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null
     and exists (select 1 from public.events e where e.id = old.event_id)
     and exists (select 1 from public.draws d where d.event_id = old.event_id) then
    raise exception 'The draw for this event is already made. Clear the draw before withdrawing entries.';
  end if;
  return old;
end $$;

create trigger lock_entry_delete before delete on public.event_entries
  for each row execute function public.lock_entry_delete();

create or replace function public.check_team_member() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  tm public.teams;
  ev public.events;
  s public.students;
  v_problem text;
begin
  select * into tm from public.teams where id = new.team_id;
  select * into ev from public.events where id = tm.event_id;
  select * into s from public.students where id = new.student_id;

  if exists (select 1 from public.draws where event_id = ev.id) then
    raise exception 'The draw for % is already made. Clear the draw before changing its teams.', ev.name;
  end if;
  v_problem := public.entries_open_problem(ev.tournament_id);
  if v_problem is not null then raise exception '%', v_problem; end if;
  if auth.uid() is not null and not public.can_enter_for_dojo(s.dojo_id) then
    raise exception 'You can only add your own students to a team' using errcode = '42501';
  end if;
  v_problem := case when auth.uid() is not null then public.entry_problem(ev.id, new.student_id) end;
  if v_problem is not null then
    raise exception '%: %', trim(s.first_name || ' ' || coalesce(s.last_name, '')), v_problem;
  end if;
  if exists (select 1 from public.team_members x join public.teams t2 on t2.id = x.team_id
             where t2.event_id = ev.id and x.student_id = new.student_id and x.team_id <> new.team_id) then
    raise exception '% is already in another team for this event', trim(s.first_name || ' ' || coalesce(s.last_name, ''));
  end if;
  if ev.team_size is not null and (select count(*) from public.team_members where team_id = new.team_id) >= ev.team_size then
    raise exception 'A team for % has at most % members', ev.name, ev.team_size;
  end if;
  perform public.ensure_participant(ev.tournament_id, new.student_id);
  return new;
end $$;

create trigger check_team_member before insert or update on public.team_members
  for each row execute function public.check_team_member();

-- ---------------------------------------------------------------------------
-- Byes pass players straight through
-- ---------------------------------------------------------------------------
create or replace function public.place_in_match(p_match uuid, p_slot smallint, p_entry uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare m public.matches;
begin
  if p_match is null or p_entry is null then return; end if;
  if p_slot = 1 then
    update public.matches set player1_entry_id = p_entry where id = p_match returning * into m;
  else
    update public.matches set player2_entry_id = p_entry where id = p_match returning * into m;
  end if;
  -- A bye match has only one player who can ever arrive: they go through at once.
  if m.is_bye and m.status = 'pending' then
    update public.matches
       set winner_entry_id = p_entry, status = 'completed', decided_by = 'bye', completed_at = now()
     where id = p_match;
    perform public.place_in_match(m.feed_to_match_id, m.feed_to_slot, p_entry);
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Save a draw plan
-- ---------------------------------------------------------------------------
-- p_plan = {
--   draws:   [{key, draw_type, role, parent_key?, parent_id?, round_names[], short_names[], matches_per_round[], byes}],
--   matches: [{key, draw_key, round, index, p1?, p2?, feed_key?, feed_slot?, loser_key?, loser_slot?, is_bye}],
--   kata:    [{draw_key, entry_id, performance_no, round_name}]
-- }
-- p_replace = true replaces the event's draws (refused once scoring has started);
-- false adds draws next to the existing ones (repechage).
create or replace function public.save_event_draw(p_event uuid, p_plan jsonb, p_replace boolean default true) returns int
language plpgsql security definer set search_path = '' as $$
declare
  ev public.events;
  v_keys jsonb := '{}';
  v_entries uuid[];
  v_dur int;
  v_id uuid;
  v_parent uuid;
  v_count int := 0;
  d jsonb;
  m jsonb;
  k jsonb;
  i int;
  b record;
begin
  select * into ev from public.events where id = p_event for update;
  if not found then raise exception 'Event not found'; end if;
  if not public.can_manage_tournament(ev.tournament_id) then
    raise exception 'Not allowed to make draws for this tournament' using errcode = '42501';
  end if;

  if p_replace then
    if exists (select 1 from public.matches where event_id = p_event and not is_bye and status <> 'pending')
       or exists (select 1 from public.kata_performances where event_id = p_event and status <> 'pending') then
      raise exception 'Scoring has started for %, so its draw can no longer be replaced', ev.name;
    end if;
    delete from public.kata_performances where event_id = p_event;
    delete from public.draws where event_id = p_event;
    update public.events set status = 'pending' where id = p_event;
  end if;

  select coalesce(array_agg(id), '{}') into v_entries from public.event_entries where event_id = p_event;
  v_dur := coalesce(ev.time_per_fight_sec, 180) * 1000;

  for d in select * from jsonb_array_elements(coalesce(p_plan -> 'draws', '[]')) loop
    v_parent := coalesce((d ->> 'parent_id')::uuid, (v_keys ->> (d ->> 'parent_key'))::uuid);
    if v_parent is not null and not exists (select 1 from public.draws where id = v_parent and event_id = p_event) then
      raise exception 'Parent draw belongs to another event';
    end if;
    if not p_replace and exists (select 1 from public.draws where event_id = p_event and role = (d ->> 'role')::public.draw_role) then
      raise exception 'This event already has a % draw', d ->> 'role';
    end if;
    insert into public.draws (event_id, tournament_id, draw_type, role, parent_draw_id, no_rounds, matches_per_round, round_names, byes)
    values (p_event, ev.tournament_id, (d ->> 'draw_type')::public.draw_type, (d ->> 'role')::public.draw_role, v_parent,
            jsonb_array_length(d -> 'round_names'),
            array(select x::smallint from jsonb_array_elements_text(d -> 'matches_per_round') x),
            array(select x from jsonb_array_elements_text(d -> 'round_names') x),
            coalesce((d ->> 'byes')::smallint, 0))
    returning id into v_id;
    v_keys := v_keys || jsonb_build_object(d ->> 'key', v_id);
    for i in 0 .. jsonb_array_length(d -> 'round_names') - 1 loop
      insert into public.rounds (draw_id, round_number, name, short_name)
      values (v_id, i + 1, d -> 'round_names' ->> i, d -> 'short_names' ->> i);
    end loop;
  end loop;

  for m in select * from jsonb_array_elements(coalesce(p_plan -> 'matches', '[]')) loop
    if (m ->> 'p1') is not null and not ((m ->> 'p1')::uuid = any (v_entries))
       or (m ->> 'p2') is not null and not ((m ->> 'p2')::uuid = any (v_entries)) then
      raise exception 'A competitor in the draw is not entered in %', ev.name;
    end if;
    insert into public.matches (draw_id, round_id, event_id, match_index, player1_entry_id, player2_entry_id,
                                is_bye, clock_duration_ms, clock_remaining_ms)
    select r.draw_id, r.id, p_event, (m ->> 'index')::smallint, (m ->> 'p1')::uuid, (m ->> 'p2')::uuid,
           coalesce((m ->> 'is_bye')::boolean, false), v_dur, v_dur
      from public.rounds r
     where r.draw_id = (v_keys ->> (m ->> 'draw_key'))::uuid and r.round_number = (m ->> 'round')::smallint
    returning id into v_id;
    if v_id is null then raise exception 'Draw plan has a match in an unknown round'; end if;
    v_keys := v_keys || jsonb_build_object(m ->> 'key', v_id);
    v_count := v_count + 1;
  end loop;

  for m in select * from jsonb_array_elements(coalesce(p_plan -> 'matches', '[]')) loop
    if (m ->> 'feed_key') is not null or (m ->> 'loser_key') is not null then
      update public.matches
         set feed_to_match_id = (v_keys ->> (m ->> 'feed_key'))::uuid, feed_to_slot = (m ->> 'feed_slot')::smallint,
             loser_to_match_id = (v_keys ->> (m ->> 'loser_key'))::uuid, loser_to_slot = (m ->> 'loser_slot')::smallint
       where id = (v_keys ->> (m ->> 'key'))::uuid;
    end if;
  end loop;

  for k in select * from jsonb_array_elements(coalesce(p_plan -> 'kata', '[]')) loop
    if not ((k ->> 'entry_id')::uuid = any (v_entries)) then
      raise exception 'A competitor in the draw is not entered in %', ev.name;
    end if;
    insert into public.kata_performances (event_id, draw_id, entry_id, round_name, performance_no)
    values (p_event, (v_keys ->> (k ->> 'draw_key'))::uuid, (k ->> 'entry_id')::uuid,
            coalesce(k ->> 'round_name', 'Round 1'), (k ->> 'performance_no')::smallint);
  end loop;

  -- Added draws (repechage) reopen an event that had already finished its main draw.
  if not p_replace and v_count > 0 then
    update public.events set status = 'ongoing' where id = p_event and status = 'complete';
  end if;

  -- First-round byes: the lone player goes through now.
  for b in
    select x.id, coalesce(x.player1_entry_id, x.player2_entry_id) as player, x.feed_to_match_id, x.feed_to_slot
      from public.matches x join public.rounds r on r.id = x.round_id
     where x.event_id = p_event and x.is_bye and x.status = 'pending'
       and num_nonnulls(x.player1_entry_id, x.player2_entry_id) = 1
     order by r.round_number
  loop
    update public.matches set winner_entry_id = b.player, status = 'completed', decided_by = 'bye', completed_at = now()
     where id = b.id and status = 'pending';
    if found then perform public.place_in_match(b.feed_to_match_id, b.feed_to_slot, b.player); end if;
  end loop;

  return v_count;
end $$;

revoke execute on function public.entry_problem(uuid, uuid), public.entries_open_problem(uuid),
  public.ensure_participant(uuid, uuid), public.save_event_draw(uuid, jsonb, boolean) from public, anon;
revoke execute on function public.entry_problem(uuid, uuid), public.entries_open_problem(uuid),
  public.ensure_participant(uuid, uuid) from authenticated;  -- internal: the app checks eligibility itself
grant execute on function public.save_event_draw(uuid, jsonb, boolean) to authenticated;
revoke execute on function public.check_event_entry(), public.check_team_member(), public.lock_entry_delete() from public, anon, authenticated;

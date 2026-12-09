-- LKEMS test data seed.
--
-- Creates confirmed test logins for every role, a sample org tree (associations,
-- dojos, coaches, students), and tournaments covering every event kind
-- (solo/team kumite, solo/team kata) and every draw type (single elimination,
-- repechage, double elimination, round robin) with entries, matches and results.
--
-- Everything is marked as test data so supabase/seed/remove_test_data.sql can delete it:
--   * login emails look like lkems.test.<role>@example.com
--   * top-level records (associations, dojos, organizer, plan, tournaments, requests) start with "[TEST]"
--
-- Usage: replace __TEST_PASSWORD__ below with the password you want for every test
-- login (don't commit it), then run the whole file in the Supabase SQL editor (or psql).
-- It runs in one transaction and refuses to run twice.

begin;
set local search_path = public, extensions;

do $$ begin
  if exists (select 1 from public.associations where name like '[TEST]%')
     or exists (select 1 from auth.users where email like 'lkems.test.%@example.com') then
    raise exception 'Test data already exists. Run supabase/seed/remove_test_data.sql first.';
  end if;
  if '__TEST_PASSWORD__' like '\_\_TEST%' then
    raise exception 'Replace __TEST_PASSWORD__ with a real password before running.';
  end if;
end $$;

select set_config('seed.password', '__TEST_PASSWORD__', true);
select setseed(0.42);

-- ===========================================================================
-- Helpers (temporary: they disappear when the session ends)
-- ===========================================================================

-- Students by cohort (SM = senior male ... KF = kids female), used to pick entries.
create temp table _s (id uuid, cohort text, gender public.gender, dojo_no int, n int, is_login boolean default false) on commit drop;

-- Confirmed email/password login. The role goes in app metadata, which the
-- on_auth_user_created trigger copies into public.profiles.
create function pg_temp.mk_user(p_email text, p_role text, p_first text, p_last text, p_phone text)
returns uuid language plpgsql as $$
declare v uuid := gen_random_uuid();
begin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                          raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                          confirmation_token, recovery_token, email_change_token_new, email_change)
  values ('00000000-0000-0000-0000-000000000000', v, 'authenticated', 'authenticated', p_email,
          crypt(current_setting('seed.password'), gen_salt('bf')), now(),
          jsonb_build_object('provider', 'email', 'providers', jsonb_build_array('email'), 'role', p_role),
          jsonb_build_object('first_name', p_first, 'last_name', p_last, 'test_data', true),
          now(), now(), '', '', '', '');
  insert into auth.identities (provider_id, user_id, identity_data, provider, created_at, updated_at)
  values (v::text, v, jsonb_build_object('sub', v::text, 'email', p_email, 'email_verified', true), 'email', now(), now());
  update public.profiles set contact_no = p_phone, address = 'Sri Lanka' where id = v;
  return v;
end $$;

create function pg_temp.new_draw(p_event uuid, p_type public.draw_type, p_role public.draw_role, p_parent uuid,
                                 p_names text[], p_shorts text[], p_mpr smallint[], p_byes smallint)
returns uuid language plpgsql as $$
declare d uuid; i int;
begin
  insert into public.draws (event_id, tournament_id, draw_type, role, parent_draw_id, no_rounds, matches_per_round, round_names, byes)
  select p_event, e.tournament_id, p_type, p_role, p_parent, array_length(p_names, 1), p_mpr, p_names, p_byes
    from public.events e where e.id = p_event
  returning id into d;
  for i in 1..array_length(p_names, 1) loop
    insert into public.rounds (draw_id, round_number, name, short_name) values (d, i, p_names[i], p_shorts[i]);
  end loop;
  return d;
end $$;

create function pg_temp.add_match(p_draw uuid, p_round int, p_idx int, p_p1 uuid, p_p2 uuid,
                                  p_feed uuid default null, p_slot int default null)
returns uuid language plpgsql as $$
declare v uuid;
begin
  insert into public.matches (draw_id, round_id, event_id, match_index, player1_entry_id, player2_entry_id,
                              feed_to_match_id, feed_to_slot, clock_duration_ms, clock_remaining_ms)
  select p_draw, r.id, d.event_id, p_idx, p_p1, p_p2, p_feed, p_slot,
         coalesce(e.time_per_fight_sec, 180) * 1000, coalesce(e.time_per_fight_sec, 180) * 1000
    from public.draws d join public.rounds r on r.draw_id = d.id and r.round_number = p_round
    join public.events e on e.id = d.event_id
   where d.id = p_draw
  returning id into v;
  return v;
end $$;

create function pg_temp.mid(p_draw uuid, p_round int, p_idx int) returns uuid language sql as $$
  select m.id from public.matches m join public.rounds r on r.id = m.round_id
   where m.draw_id = p_draw and r.round_number = p_round and m.match_index = p_idx and m.parent_match_id is null
$$;

-- Finish a match and move the winner (and loser, where linked) forward.
create function pg_temp.finish(p_match uuid, p_winner uuid, p_decided text) returns void language plpgsql as $$
declare m public.matches; v_loser uuid;
begin
  select * into m from public.matches where id = p_match;
  v_loser := case when p_winner = m.player1_entry_id then m.player2_entry_id else m.player1_entry_id end;
  update public.matches
     set winner_entry_id = p_winner, status = 'completed', decided_by = p_decided,
         started_at = case when p_decided = 'bye' then null else now() - interval '4 minutes' end,
         completed_at = now(),
         clock_remaining_ms = case when p_decided = 'points_lead' then (clock_duration_ms * random() * 0.5)::int else 0 end
   where id = p_match;
  perform public.place_in_match(m.feed_to_match_id, m.feed_to_slot::smallint, p_winner);
  if v_loser is not null then
    perform public.place_in_match(m.loser_to_match_id, m.loser_to_slot::smallint, v_loser);
  end if;
end $$;

-- Score a kumite bout with random techniques, then decide it by the WKF rules.
create function pg_temp.score_bout(p_match uuid, p_finish boolean default true) returns uuid language plpgsql as $$
declare m public.matches; k int; j int; v_who uuid; v_st int; v_w uuid; v_dec text;
begin
  select * into m from public.matches where id = p_match;
  k := 2 + floor(random() * 6)::int;
  for j in 1..k loop
    v_who := case when random() < 0.5 then m.player1_entry_id else m.player2_entry_id end;
    v_st := 1 + floor(random() * 12)::int;
    insert into public.match_scores (match_id, entry_id, strike_type_id, marks)
    select p_match, v_who, s.id, s.marks from public.strike_types s where s.id = v_st;
  end loop;
  update public.matches
     set p1_fouls = case when random() < 0.3 then '{C}'::public.foul[] when random() < 0.1 then '{C,K}'::public.foul[] else '{}' end,
         p2_fouls = case when random() < 0.3 then '{C}'::public.foul[] else '{}' end
   where id = p_match;
  select * into m from public.matches where id = p_match;
  if abs(m.p1_score - m.p2_score) >= 8 then
    v_dec := 'points_lead';
  elsif m.p1_score <> m.p2_score then
    v_dec := 'time_up';
  elsif m.senshu_entry_id is not null then
    v_dec := 'senshu';
  else
    v_dec := 'referee';
  end if;
  v_w := case when m.p1_score > m.p2_score then m.player1_entry_id
              when m.p2_score > m.p1_score then m.player2_entry_id
              else coalesce(m.senshu_entry_id, m.player1_entry_id) end;
  if p_finish then perform pg_temp.finish(p_match, v_w, v_dec); end if;
  return v_w;
end $$;

-- Team match: three bouts (child matches), most bouts won takes the match.
create function pg_temp.play_team(p_match uuid) returns void language plpgsql as $$
declare m public.matches; b int; v_bout uuid; v_w uuid; t1 int := 0; t2 int := 0;
begin
  select * into m from public.matches where id = p_match;
  for b in 1..3 loop
    insert into public.matches (draw_id, round_id, event_id, match_index, parent_match_id,
                                player1_entry_id, player2_entry_id, clock_duration_ms, clock_remaining_ms)
    values (m.draw_id, m.round_id, m.event_id, 100 + m.match_index * 3 + b, p_match,
            m.player1_entry_id, m.player2_entry_id, m.clock_duration_ms, m.clock_duration_ms)
    returning id into v_bout;
    v_w := pg_temp.score_bout(v_bout);
    if v_w = m.player1_entry_id then t1 := t1 + 1; else t2 := t2 + 1; end if;
  end loop;
  update public.matches set team1_points = t1, team2_points = t2 where id = p_match;
  perform pg_temp.finish(p_match, case when t1 > t2 then m.player1_entry_id else m.player2_entry_id end, 'time_up');
end $$;

-- Play up to p_limit ready matches (both players known) in these draws, in bracket order.
create function pg_temp.play(p_draws uuid[], p_limit int, p_team boolean default false) returns void language plpgsql as $$
declare i int := 0; v uuid;
begin
  loop
    exit when i >= p_limit;
    select m.id into v
      from public.matches m join public.rounds r on r.id = m.round_id join public.draws d on d.id = m.draw_id
     where m.draw_id = any (p_draws) and m.parent_match_id is null and m.status = 'pending' and not m.is_bye
       and m.player1_entry_id is not null and m.player2_entry_id is not null
     order by d.role, r.round_number, m.match_index
     limit 1;
    exit when v is null;
    if p_team then perform pg_temp.play_team(v); else perform pg_temp.score_bout(v); end if;
    i := i + 1;
  end loop;
end $$;

-- Single elimination bracket with byes for the top seeds.
create function pg_temp.single_elim(p_event uuid, p_entries uuid[], p_type public.draw_type) returns uuid language plpgsql as $$
declare n int := array_length(p_entries, 1); size int := 2; nr int := 1; r int; i int; m int;
  names text[] := '{}'; shorts text[] := '{}'; mpr smallint[] := '{}';
  d uuid; ids uuid[]; prev uuid[]; v uuid; pos int[] := '{}'; slot_p1 uuid[] := '{}'; slot_p2 uuid[] := '{}';
begin
  while size < n loop size := size * 2; nr := nr + 1; end loop;
  for r in 1..nr loop
    m := size >> r;
    mpr := mpr || m::smallint;
    names := names || case m when 1 then 'Final' when 2 then 'Semi-Final' when 4 then 'Quarter-Final' else 'Round of ' || (2 * m) end;
    shorts := shorts || case m when 1 then 'F' when 2 then 'SF' when 4 then 'QF' else 'R' || (2 * m) end;
  end loop;
  d := pg_temp.new_draw(p_event, p_type, 'main', null, names, shorts, mpr, (size - n)::smallint);
  -- pair i is (entry i, entry m+i); pairs go to bit-reversed positions so byes spread over both halves
  m := size / 2;
  for i in 1..m loop
    pos[i] := 1;
    for r in 0..nr - 2 loop
      if ((i - 1) >> r) & 1 = 1 then pos[i] := pos[i] + (1 << (nr - 2 - r)); end if;
    end loop;
    slot_p1[pos[i]] := p_entries[i];
    slot_p2[pos[i]] := case when m + i <= n then p_entries[m + i] end;
  end loop;
  for r in reverse nr..1 loop
    m := size >> r; ids := '{}';
    for i in 1..m loop
      v := pg_temp.add_match(d, r, i,
             case when r = 1 then slot_p1[i] end,
             case when r = 1 then slot_p2[i] end,
             case when r < nr then prev[(i + 1) / 2] end,
             case when r < nr then 2 - i % 2 end);
      ids := ids || v;
    end loop;
    prev := ids;
  end loop;
  for v in select id from public.matches where draw_id = d and player1_entry_id is not null and player2_entry_id is null loop
    update public.matches set is_bye = true where id = v;
    perform pg_temp.finish(v, (select player1_entry_id from public.matches where id = v), 'bye');
  end loop;
  return d;
end $$;

-- Repechage: everyone a finalist beat fights a ladder; the winner takes a bronze.
create function pg_temp.repechage(p_main uuid, p_finalist uuid, p_role public.draw_role) returns uuid language plpgsql as $$
declare losers uuid[]; k int; i int; d uuid; names text[] := '{}'; shorts text[] := '{}'; mpr smallint[] := '{}'; v uuid; prev uuid;
begin
  select array_agg(case when m.player1_entry_id = p_finalist then m.player2_entry_id else m.player1_entry_id end order by r.round_number)
    into losers
    from public.matches m join public.rounds r on r.id = m.round_id
   where m.draw_id = p_main and m.winner_entry_id = p_finalist and not m.is_bye and r.name <> 'Final';
  k := coalesce(array_length(losers, 1), 0);
  if k < 2 then return null; end if;
  for i in 1..k - 1 loop
    names := names || case when i = k - 1 then 'Bronze Medal Match' else 'Repechage Round ' || i end;
    shorts := shorts || case when i = k - 1 then 'B' else 'R' || i end;
    mpr := mpr || 1::smallint;
  end loop;
  d := pg_temp.new_draw((select event_id from public.draws where id = p_main), 'single_elimination_repechage', p_role, p_main,
                        names, shorts, mpr, 0::smallint);
  prev := null;
  for i in reverse k - 1..1 loop
    v := pg_temp.add_match(d, i, 1, case when i = 1 then losers[1] end, losers[i + 1], prev, case when prev is not null then 1 end);
    prev := v;
  end loop;
  return d;
end $$;

-- Double elimination for exactly 8 competitors: winners draw (+ grand final) and a losers draw.
create function pg_temp.double_elim(p_event uuid, e uuid[]) returns uuid[] language plpgsql as $$
declare w uuid; l uuid; i int;
begin
  w := pg_temp.new_draw(p_event, 'double_elimination', 'main', null,
         array['Winners Round 1', 'Winners Semi-Final', 'Winners Final', 'Grand Final'],
         array['W1', 'WSF', 'WF', 'GF'], array[4, 2, 1, 1]::smallint[], 0::smallint);
  l := pg_temp.new_draw(p_event, 'double_elimination', 'loser', w,
         array['Losers Round 1', 'Losers Round 2', 'Losers Semi-Final', 'Losers Final'],
         array['L1', 'L2', 'LSF', 'LF'], array[2, 2, 1, 1]::smallint[], 0::smallint);
  for i in 1..4 loop perform pg_temp.add_match(w, 1, i, e[i], e[9 - i]); end loop;
  for i in 1..2 loop perform pg_temp.add_match(w, 2, i, null, null); end loop;
  perform pg_temp.add_match(w, 3, 1, null, null);
  perform pg_temp.add_match(w, 4, 1, null, null);
  for i in 1..2 loop perform pg_temp.add_match(l, 1, i, null, null); perform pg_temp.add_match(l, 2, i, null, null); end loop;
  perform pg_temp.add_match(l, 3, 1, null, null);
  perform pg_temp.add_match(l, 4, 1, null, null);
  -- winners bracket
  for i in 1..4 loop
    update public.matches set feed_to_match_id = pg_temp.mid(w, 2, (i + 1) / 2), feed_to_slot = 2 - i % 2,
                              loser_to_match_id = pg_temp.mid(l, 1, (i + 1) / 2), loser_to_slot = 2 - i % 2
     where id = pg_temp.mid(w, 1, i);
  end loop;
  for i in 1..2 loop
    update public.matches set feed_to_match_id = pg_temp.mid(w, 3, 1), feed_to_slot = i,
                              loser_to_match_id = pg_temp.mid(l, 2, 3 - i), loser_to_slot = 2  -- crossed to avoid rematches
     where id = pg_temp.mid(w, 2, i);
  end loop;
  update public.matches set feed_to_match_id = pg_temp.mid(w, 4, 1), feed_to_slot = 1,
                            loser_to_match_id = pg_temp.mid(l, 4, 1), loser_to_slot = 2
   where id = pg_temp.mid(w, 3, 1);
  -- losers bracket
  for i in 1..2 loop
    update public.matches set feed_to_match_id = pg_temp.mid(l, 2, i), feed_to_slot = 1 where id = pg_temp.mid(l, 1, i);
    update public.matches set feed_to_match_id = pg_temp.mid(l, 3, 1), feed_to_slot = i where id = pg_temp.mid(l, 2, i);
  end loop;
  update public.matches set feed_to_match_id = pg_temp.mid(l, 4, 1), feed_to_slot = 1 where id = pg_temp.mid(l, 3, 1);
  update public.matches set feed_to_match_id = pg_temp.mid(w, 4, 1), feed_to_slot = 2 where id = pg_temp.mid(l, 4, 1);
  return array[w, l];
end $$;

-- Round robin by the circle method; rr_total = 2 points per win.
create function pg_temp.round_robin(p_event uuid, p_entries uuid[]) returns uuid language plpgsql as $$
declare lst uuid[] := p_entries; n int; nr int; per int; r int; i int; idx int; d uuid;
  names text[] := '{}'; shorts text[] := '{}';
begin
  if array_length(lst, 1) % 2 = 1 then lst := lst || null::uuid; end if;
  n := array_length(lst, 1); nr := n - 1;
  per := case when array_length(p_entries, 1) % 2 = 1 then n / 2 - 1 else n / 2 end;
  for r in 1..nr loop names := names || ('Round ' || r); shorts := shorts || ('R' || r); end loop;
  d := pg_temp.new_draw(p_event, 'round_robin', 'main', null, names, shorts, array_fill(per::smallint, array[nr]), 0::smallint);
  for r in 1..nr loop
    idx := 0;
    for i in 1..n / 2 loop
      if lst[i] is not null and lst[n + 1 - i] is not null then
        idx := idx + 1;
        perform pg_temp.add_match(d, r, idx, lst[i], lst[n + 1 - i]);
      end if;
    end loop;
    lst := lst[1:1] || lst[n:n] || lst[2:n - 1];
  end loop;
  return d;
end $$;

create function pg_temp.rr_totals(p_event uuid) returns void language sql as $$
  update public.event_entries x
     set rr_total = 2 * (select count(*) from public.matches m
                          where m.event_id = p_event and m.parent_match_id is null and m.winner_entry_id = x.id)
   where x.event_id = p_event;
$$;

-- One kata round: a performance per competitor, the first p_scored ones judged by 5 judges.
create function pg_temp.kata_round(p_event uuid, p_entries uuid[], p_round text, p_role public.draw_role,
                                   p_parent uuid, p_scored int) returns uuid language plpgsql as $$
declare d uuid; i int; base numeric;
begin
  d := pg_temp.new_draw(p_event, coalesce((select coalesce(e.draw_type, t.draw_type) from public.events e
                                            join public.tournaments t on t.id = e.tournament_id where e.id = p_event),
                                           'single_elimination'),
                        p_role, p_parent, array[p_round], array[case p_round when 'Super 8' then 'S8' else 'R1' end], array[array_length(p_entries, 1)]::smallint[], 0::smallint);
  for i in 1..array_length(p_entries, 1) loop
    base := 7.0 + random()::numeric * 1.6;
    if i <= p_scored then
      insert into public.kata_performances (event_id, draw_id, entry_id, round_name, performance_no,
                                            judge1, judge2, judge3, judge4, judge5, status)
      values (p_event, d, p_entries[i], p_round, i,
              round(base + (random()::numeric - 0.5) * 0.8, 1), round(base + (random()::numeric - 0.5) * 0.8, 1),
              round(base + (random()::numeric - 0.5) * 0.8, 1), round(base + (random()::numeric - 0.5) * 0.8, 1),
              round(base + (random()::numeric - 0.5) * 0.8, 1), 'completed');
    else
      insert into public.kata_performances (event_id, draw_id, entry_id, round_name, performance_no, status)
      values (p_event, d, p_entries[i], p_round, i, 'pending');
    end if;
  end loop;
  return d;
end $$;

-- Tournament entry for one student (creates the tournament participant row if needed).
create function pg_temp.enter(p_event uuid, p_student uuid) returns uuid language plpgsql as $$
declare ev public.events; s public.students; v_part uuid; v uuid;
begin
  select * into ev from public.events where id = p_event;
  select * into s from public.students where id = p_student;
  insert into public.tournament_participants (tournament_id, student_id, dojo_id)
  values (ev.tournament_id, p_student, s.dojo_id) on conflict (tournament_id, student_id) do nothing;
  select id into v_part from public.tournament_participants where tournament_id = ev.tournament_id and student_id = p_student;
  insert into public.event_entries (event_id, tournament_id, student_id, participant_id, dojo_id, coach_id, approval_status)
  values (p_event, ev.tournament_id, p_student, v_part, s.dojo_id, s.coach_id, 'approved')
  returning id into v;
  return v;
end $$;

create function pg_temp.enter_many(p_event uuid, p_students uuid[]) returns uuid[] language plpgsql as $$
declare r uuid[] := '{}'; s uuid;
begin
  foreach s in array p_students loop r := r || pg_temp.enter(p_event, s); end loop;
  return r;
end $$;

-- Team entry: a team of students (named after the first member's dojo).
create function pg_temp.enter_team(p_event uuid, p_students uuid[], p_suffix text) returns uuid language plpgsql as $$
declare ev public.events; s0 public.students; v_team uuid; v uuid; s uuid;
begin
  select * into ev from public.events where id = p_event;
  select * into s0 from public.students where id = p_students[1];
  insert into public.teams (event_id, dojo_id, name)
  select p_event, s0.dojo_id, replace(d.name, '[TEST] ', '') || ' ' || p_suffix from public.dojos d where d.id = s0.dojo_id
  returning id into v_team;
  foreach s in array p_students loop
    insert into public.team_members (team_id, student_id) values (v_team, s);
    insert into public.tournament_participants (tournament_id, student_id, dojo_id)
    select ev.tournament_id, s, st.dojo_id from public.students st where st.id = s
    on conflict (tournament_id, student_id) do nothing;
  end loop;
  insert into public.event_entries (event_id, tournament_id, team_id, dojo_id, coach_id, approval_status)
  values (p_event, ev.tournament_id, v_team, s0.dojo_id, s0.coach_id, 'approved')
  returning id into v;
  return v;
end $$;

-- Pick p_n students from a cohort in random order, optionally excluding some.
create function pg_temp.pick(p_cohort text, p_n int, p_excl uuid[] default '{}') returns uuid[] language sql as $$
  select array_agg(id) from (
    select id from pg_temp._s where cohort = p_cohort and not (id = any (p_excl)) order by is_login desc, random() limit p_n
  ) x
$$;

-- p_n teams of 3 from a cohort, grouped by dojo so team-mates mostly train together.
create function pg_temp.teams(p_event uuid, p_cohort text, p_n int, p_first int default 1) returns uuid[] language plpgsql as $$
declare ids uuid[]; r uuid[] := '{}'; i int;
begin
  select array_agg(id order by dojo_no, n) into ids
    from (select * from pg_temp._s where cohort = p_cohort order by random() limit p_n * 3) x;
  for i in 1..p_n loop
    r := r || pg_temp.enter_team(p_event, ids[(i - 1) * 3 + 1:(i - 1) * 3 + 3], chr(63 + p_first + i));
  end loop;
  return r;
end $$;

create function pg_temp.event(p_t uuid, p_kind public.event_kind, p_solo boolean, p_name text, p_gender public.gender,
                              p_age_from int, p_age_to int, p_belt_from int, p_belt_to int,
                              p_w_from numeric, p_w_to numeric, p_mat uuid, p_draw public.draw_type, p_sort int)
returns uuid language sql as $$
  insert into public.events (tournament_id, kind, is_solo, name, gender, age_from, age_to, belt_from_id, belt_to_id,
                             merge_levels, weight_from, weight_to, team_size, time_per_fight_sec, time_whole_event_min,
                             mat_id, draw_type, sort_order)
  values (p_t, p_kind, p_solo, p_name, p_gender, p_age_from, p_age_to, p_belt_from, p_belt_to,
          p_belt_from <> p_belt_to, p_w_from, p_w_to, case when p_solo then null else 3 end,
          case when p_kind = 'kumite' then case when p_age_to is not null and p_age_to < 16 then 120 else 180 end end,
          90, p_mat, p_draw, p_sort)
  returning id
$$;

-- ===========================================================================
-- Data
-- ===========================================================================
do $seed$
declare
  u_staff uuid; u_assoc uuid; u_dojo uuid; u_coach uuid; u_org uuid; u_orgstaff uuid; u_ref uuid; u_student uuid; u_parent uuid;
  v_plan uuid; a1 uuid; a2 uuid; v_org uuid; v_sub uuid;
  dojo uuid[] := '{}'; coach uuid[] := '{}'; ref uuid[] := '{}';
  i int; j int; v uuid; v2 uuid; d uuid; d2 uuid; dd uuid[]; ee uuid[]; tt uuid[];
  t1 uuid; t2 uuid; t3 uuid; t4 uuid; m1 uuid; m2 uuid; m3 uuid; m4 uuid; m5 uuid;
  e uuid; r_approved uuid; v_grading uuid; v_note uuid; v_meet uuid; v_sess uuid;
  male text[] := array['Kasun','Nuwan','Chamara','Tharindu','Dinesh','Supun','Lahiru','Isuru','Ruwan','Sandun',
                       'Pasindu','Kavindu','Dulaj','Janith','Malith','Chathura','Sahan','Hasitha','Nimesh','Ravindu',
                       'Gayan','Thilina','Asela','Buddhika','Dilshan','Kalana','Sachin','Yasiru','Ashen','Vihanga'];
  female text[] := array['Nethmi','Dilini','Sachini','Hiruni','Kaveesha','Tharushi','Ishara','Nadeesha','Sanduni','Chamodi',
                         'Imesha','Piumi','Rashmi','Dulani','Anjali','Shehani','Hansika','Nimasha','Yasodha','Thisuri'];
  surname text[] := array['Perera','Fernando','Silva','Jayawardena','Wickramasinghe','Bandara','Rathnayake','Gunasekara',
                          'Herath','Dissanayake','Senanayake','Karunaratne','Wijesinghe','Rajapaksha','Abeysekara',
                          'Amarasinghe','Gunawardena','Jayasuriya','Liyanage','Weerasinghe','Kumara','Ekanayake',
                          'Samarasinghe','Pathirana','Madushanka'];
  towns text[] := array['Colombo 07','Kandy','Galle','Kurunegala','Negombo','Matara'];
  cohorts text[] := array['SM','SF','JM','JF','CM','CF','KM','KF'];
  counts int[]   := array[16, 12, 10, 8, 10, 6, 6, 6];
  age_lo int[]   := array[18, 18, 16, 16, 14, 14, 10, 10];
  age_hi int[]   := array[29, 27, 17, 17, 15, 15, 13, 13];
  w_lo int[]     := array[60, 50, 55, 46, 45, 40, 30, 28];
  w_hi int[]     := array[80, 66, 72, 60, 65, 55, 48, 45];
  belt_lo int[]  := array[5, 5, 3, 3, 2, 2, 1, 1];
  c int; k int := 0; g public.gender; fn text; ln text; v_age int; v_belt int;
begin
  -- ---------------- logins ----------------
  u_staff    := pg_temp.mk_user('lkems.test.staff@example.com', 'admin_staff', 'Sanjeewa', 'Kumara', '0771000001');
  update public.profiles set staff_powers = enum_range(null::public.staff_power) where id = u_staff;
  u_assoc    := pg_temp.mk_user('lkems.test.association@example.com', 'association', 'Rohan', 'Wijeratne', '0771000002');
  u_dojo     := pg_temp.mk_user('lkems.test.dojo@example.com', 'dojo', 'Mahesh', 'Gunawardena', '0771000003');
  u_coach    := pg_temp.mk_user('lkems.test.coach@example.com', 'coach', 'Pradeep', 'Jayasinghe', '0771000004');
  u_org      := pg_temp.mk_user('lkems.test.organizer@example.com', 'event_organizer', 'Chandima', 'Abeywickrama', '0771000005');
  u_orgstaff := pg_temp.mk_user('lkems.test.organizerstaff@example.com', 'event_organizer_staff', 'Nalaka', 'Peiris', '0771000006');
  u_ref      := pg_temp.mk_user('lkems.test.referee@example.com', 'referee', 'Upul', 'Tharanga', '0771000007');
  u_student  := pg_temp.mk_user('lkems.test.student@example.com', 'student', 'Kasun', 'Perera', '0771000008');
  u_parent   := pg_temp.mk_user('lkems.test.parent@example.com', 'parent', 'Anoma', 'Silva', '0771000009');

  -- ---------------- plan, associations, organizer, referees ----------------
  insert into public.subscription_plans (name, monthly_price_lkr, yearly_price_lkr, yearly_discount_pct, dojo_limit,
                                         student_limit, in_association_tournament_limit, all_island_tournament_limit, features)
  values ('[TEST] Standard', 15000, 162000, 10, 20, 1000, 6, 2, array['Tournaments', 'Attendance', 'Payments', 'Gradings'])
  returning id into v_plan;

  insert into public.associations (user_id, name, email, contact_no, address, registration_no, subscription_plan_id)
  values (u_assoc, '[TEST] Lanka Shotokan Karate Association', 'lkems.test.association@example.com', '0112345678',
          '45 Independence Avenue, Colombo 07', 'SKA/TEST/001', v_plan)
  returning id into a1;
  insert into public.associations (name, email, contact_no, address, registration_no, subscription_plan_id)
  values ('[TEST] Hill Country Goju-Ryu Karate Union', 'hillcountry.karate@example.com', '0812233445',
          '12 Peradeniya Road, Kandy', 'GKU/TEST/002', v_plan)
  returning id into a2;

  insert into public.association_subscriptions (association_id, plan_id, billing_cycle, discount_pct, total_lkr)
  values (a1, v_plan, 'yearly', 10, 162000) returning id into v_sub;
  insert into public.subscription_cycles (subscription_id, association_id, period_start, period_end, amount_lkr, is_paid, paid_at)
  values (v_sub, a1, '2026-01-01', '2026-12-31', 162000, true, '2026-01-03'),
         (v_sub, a1, '2027-01-01', '2027-12-31', 162000, false, null);
  insert into public.payments (type, status, amount_lkr, description, association_id, subscription_cycle_id, paid_at)
  select 'subscription', 'paid', 162000, '[TEST] Standard plan 2026 (yearly)', a1, id, '2026-01-03'
    from public.subscription_cycles where subscription_id = v_sub and is_paid;

  insert into public.event_organizers (user_id, organization_name, organization_type, contact_person, position, email,
                                       contact_no, address, association_reg_no)
  values (u_org, '[TEST] Ceylon Martial Arts Events', 'type_1', 'Chandima Abeywickrama', 'Director',
          'lkems.test.organizer@example.com', '0912234567', '88 Wakwella Road, Galle', 'EO/TEST/010')
  returning id into v_org;
  insert into public.event_organizer_staff (event_organizer_id, user_id, powers)
  values (v_org, u_orgstaff, array['mark_attendance', 'issue_certificates']::public.staff_power[]);

  insert into public.referees (user_id, first_name, last_name, email, contact_no, address)
  values (u_ref, 'Upul', 'Tharanga', 'lkems.test.referee@example.com', '0771000007', 'Moratuwa')
  returning id into v;
  ref := ref || v;
  for i in 1..7 loop
    insert into public.referees (first_name, last_name, email, contact_no, address)
    values (male[i + 20], surname[i + 10], 'lkems.test.ref' || i || '@example.com', '07720000' || lpad(i::text, 2, '0'), towns[1 + i % 6])
    returning id into v;
    ref := ref || v;
  end loop;

  -- ---------------- dojos ----------------
  for i in 1..6 loop
    insert into public.dojos (association_id, user_id, name, email, contact_no, address, is_dojo, coach_paid_by_association)
    values (case when i <= 4 then a1 else a2 end,
            case when i = 1 then u_dojo end,
            '[TEST] ' || (array['Colombo Shotokan Dojo', 'Kandy City Karate Club', 'Galle Fort Karate Dojo',
                                'Royal College Karate Team', 'Peradeniya Goju-Ryu Dojo', 'Matara Budokan'])[i],
            case when i = 1 then 'lkems.test.dojo@example.com' else 'dojo' || i || '.test@example.com' end,
            '07730000' || lpad(i::text, 2, '0'),
            (array['22 Ward Place, Colombo 07', '5 Dalada Veediya, Kandy', '14 Church Street, Galle Fort',
                   'Royal College, Rajakeeya Mawatha, Colombo 07', '3 Galaha Road, Peradeniya', '9 Esplanade Road, Matara'])[i],
            i <> 4, i = 2)
    returning id into v;
    dojo := dojo || v;
  end loop;

  -- ---------------- coaches ----------------
  for i in 1..8 loop
    insert into public.coaches (association_id, home_dojo_id, user_id, first_name, last_name, email, contact_no,
                                coach_type, belt_id, dan_level_id)
    select dj.association_id, dj.id,
           case when i = 1 then u_coach end,
           case when i = 1 then 'Pradeep' else (array['Ajith','Lasantha','Samantha','Chaminda','Priyanka','Roshan','Sumudu'])[i - 1] end,
           case when i = 1 then 'Jayasinghe' else (array['Ranasinghe','Mendis','Kodikara','Vaas','Ratnayake','Mahanama','Kulasekara'])[i - 1] end,
           case when i = 1 then 'lkems.test.coach@example.com' else 'coach' || i || '.test@example.com' end,
           '07740000' || lpad(i::text, 2, '0'),
           (array['senior','senior','senior','training','senior','senior','assistant','junior'])[i]::public.coach_type,
           11, (array[4, 5, 3, 2, 4, 3, 1, 1])[i]
      from public.dojos dj where dj.id = dojo[case when i <= 6 then i else i - 6 end]
    returning id into v;
    coach := coach || v;
  end loop;
  insert into public.coach_dojos (coach_id, dojo_id)
  values (coach[1], dojo[1]), (coach[1], dojo[4]), (coach[2], dojo[2]), (coach[3], dojo[3]), (coach[4], dojo[4]),
         (coach[5], dojo[5]), (coach[6], dojo[6]), (coach[7], dojo[1]), (coach[8], dojo[2]);

  -- class sessions: two per dojo
  for i in 1..6 loop
    insert into public.class_sessions (dojo_id, coach_id, name, day_of_week, start_time, end_time)
    values (dojo[i], coach[i], 'Juniors', 2, '16:00', '17:30'),
           (dojo[i], coach[i], 'Seniors', 6, '08:00', '10:00');
  end loop;

  -- ---------------- students ----------------
  for c in 1..array_length(cohorts, 1) loop
    g := case when right(cohorts[c], 1) = 'M' then 'male' else 'female' end;
    for j in 1..counts[c] loop
      k := k + 1;
      if k = 1 then fn := 'Kasun'; ln := 'Perera';
      elsif g = 'male' then fn := male[1 + (k * 7) % 30]; ln := surname[1 + (k * 11) % 25];
      else fn := female[1 + (k * 3) % 20]; ln := surname[1 + (k * 13) % 25];
      end if;
      v_age := age_lo[c] + floor(random() * (age_hi[c] - age_lo[c] + 1))::int;
      v_belt := least(11, belt_lo[c] + floor(random() * 6)::int);
      i := 1 + (k - 1) % 6;   -- dojo number
      insert into public.students (dojo_id, coach_id, session_id, user_id, first_name, last_name, email, contact_no, address,
                                   gender, date_of_birth, weight_kg, belt_id, dan_level_id)
      values (dojo[i], coach[i],
              (select id from public.class_sessions where dojo_id = dojo[i] and name = case when v_age < 16 then 'Juniors' else 'Seniors' end),
              case when k = 1 then u_student end,
              fn, ln,
              case when k = 1 then 'lkems.test.student@example.com' end,
              '0715' || lpad(k::text, 6, '0'), towns[i],
              g, date '2026-12-09' - (v_age * 365 + floor(random() * 300)::int),
              round((w_lo[c] + random() * (w_hi[c] - w_lo[c]))::numeric, 1),
              v_belt, case when v_belt = 11 then 1 end)
      returning id into v;
      insert into pg_temp._s values (v, cohorts[c], g, i, k, k = 1);
      insert into public.class_session_students (session_id, student_id)
      select session_id, id from public.students where id = v and session_id is not null;
    end loop;
  end loop;

  -- parent login: guardian of the first two kids in the Colombo dojo
  insert into public.student_guardians (student_id, user_id, relationship)
  select id, u_parent, 'Mother' from pg_temp._s where cohort in ('KM', 'KF') and dojo_no = 1 order by n limit 2;
  if not found or (select count(*) from public.student_guardians where user_id = u_parent) < 2 then
    insert into public.student_guardians (student_id, user_id, relationship)
    select id, u_parent, 'Mother' from pg_temp._s where cohort in ('KM', 'KF')
       and id not in (select student_id from public.student_guardians where user_id = u_parent) order by n limit 1;
  end if;

  -- ---------------- dojo operations ----------------
  -- last three Saturday classes at the Colombo dojo with attendance
  select id into v_sess from public.class_sessions where dojo_id = dojo[1] and name = 'Seniors';
  for i in 1..3 loop
    insert into public.class_meetings (dojo_id, session_id, coach_id, meeting_date, start_time, end_time, status)
    values (dojo[1], v_sess, coach[1], date '2026-12-05' - (i - 1) * 7, '08:00', '10:00', 'complete')
    returning id into v_meet;
    insert into public.class_attendance (meeting_id, student_id, attended, attended_at, marked_by)
    select v_meet, s.id, random() < 0.85, (date '2026-12-05' - (i - 1) * 7) + time '08:05', u_coach
      from public.students s where s.dojo_id = dojo[1];
  end loop;
  insert into public.class_meetings (dojo_id, session_id, coach_id, meeting_date, start_time, end_time, status)
  values (dojo[1], v_sess, coach[1], '2026-12-12', '08:00', '10:00', 'scheduled');

  -- monthly fees for Colombo and Kandy students (December partly unpaid)
  insert into public.payments (type, status, amount_lkr, description, dojo_id, student_id, paid_at, order_id)
  select 'student_fee', case when mon = 12 and random() < 0.4 then 'pending' else 'paid' end::public.payment_status,
         3500, 'Monthly class fee ' || to_char(make_date(2026, mon, 1), 'Mon YYYY'), s.dojo_id, s.id,
         case when mon = 12 and random() < 0.4 then null else make_date(2026, mon, 5) end,
         'TEST-FEE-' || left(s.id::text, 8) || '-' || mon
    from public.students s cross join generate_series(10, 12) mon
   where s.dojo_id in (dojo[1], dojo[2]);
  update public.payments set paid_at = null where type = 'student_fee' and status = 'pending';
  insert into public.payments (type, status, amount_lkr, description, coach_id, dojo_id, paid_at)
  values ('coach_payment', 'paid', 45000, 'Coach payment Nov 2026', coach[1], dojo[1], '2026-11-30'),
         ('coach_payment', 'pending', 45000, 'Coach payment Dec 2026', coach[1], dojo[1], null),
         ('association_payment', 'paid', 25000, 'Annual dojo affiliation 2026', null, dojo[1], '2026-02-01');

  -- grading: nominees from the Colombo and Kandy dojos
  insert into public.gradings (association_id, title, grading_date, location, time_from, time_to)
  values (a1, '[TEST] December Kyu Grading', '2026-12-20', 'Colombo Shotokan Dojo', '09:00', '13:00')
  returning id into v_grading;
  insert into public.grading_nominees (student_id, dojo_id, current_belt_id, promotion_belt_id, status, grading_id)
  select s.id, s.dojo_id, s.belt_id, s.belt_id + 1, 'scheduled', v_grading
    from public.students s where s.dojo_id in (dojo[1], dojo[2]) and s.belt_id < 11 limit 12;
  insert into public.grading_nominees (student_id, dojo_id, current_belt_id, promotion_belt_id, status)
  select s.id, s.dojo_id, s.belt_id, s.belt_id + 1, 'nominated'
    from public.students s where s.dojo_id = dojo[3] and s.belt_id < 11 limit 4;

  -- announcement from the association
  insert into public.notifications (type, headline, content, recipient_group, association_id, created_by)
  values ('announcement', '[TEST] December grading schedule',
          'The December kyu grading is on 20 December at the Colombo dojo. Coaches, please confirm your nominees.',
          'all_coaches_and_dojos', a1, u_assoc)
  returning id into v_note;
  insert into public.notification_recipients (notification_id, user_id)
  values (v_note, u_dojo), (v_note, u_coach);

  -- ---------------- tournament requests ----------------
  insert into public.tournament_requests (association_id, name, description, request_type, preferred_start, preferred_end,
                                          location, status, created_by)
  values (a2, '[TEST] Kandy Junior Open 2027', 'Junior and cadet open for Central Province clubs.', 'in_association',
          '2027-03-13', '2027-03-14', 'Bogambara Indoor Stadium, Kandy', 'approved', null)
  returning id into r_approved;
  insert into public.tournament_requests (event_organizer_id, name, description, request_type, preferred_start, preferred_end,
                                          location, status, created_by)
  values (v_org, '[TEST] Galle Beach Karate Festival 2027', 'Open festival with kata and kumite for all ages.', 'all_island',
          '2027-04-17', '2027-04-18', 'Galle International Stadium Indoor Hall', 'waiting_for_approval', u_org);
  insert into public.tournament_requests (association_id, name, description, request_type, preferred_start, preferred_end,
                                          location, status, created_by)
  values (a1, '[TEST] Colombo Schools Karate Meet 2027', 'Schools only, under 17.', 'in_association',
          '2027-05-08', '2027-05-08', 'Royal College Sports Complex, Colombo 07', 'draft', u_assoc);
  insert into public.tournament_requests (association_id, name, description, request_type, preferred_start, preferred_end,
                                          location, status, deny_reason)
  values (a2, '[TEST] Night Kumite Challenge', 'Late evening senior kumite event.', 'all_island',
          '2027-02-06', '2027-02-06', 'Kandy', 'denied', 'Dates clash with the national squad selection. Please pick another weekend.');

  -- ======================================================================
  -- T1: completed championship (association): single elimination, repechage, team kumite, kata + Super 8
  -- ======================================================================
  insert into public.tournaments (name, location, request_type, status, is_published, starts_at, ends_at, day_start, day_end,
                                  assign_deadline, medical_deadline, payment_deadline, final_due, ticket_price_lkr,
                                  draw_type, draw_state, wizard_step, is_completed, association_id, created_by)
  values ('[TEST] National Karate Championship 2026', 'Sugathadasa Indoor Stadium, Colombo 13', 'all_island', 'approved', true,
          '2026-12-05 08:00+05:30', '2026-12-06 18:00+05:30', '08:00', '18:00',
          '2026-11-20 23:59+05:30', '2026-11-25 23:59+05:30', '2026-11-28 23:59+05:30', '2026-11-30 23:59+05:30', 2500,
          'single_elimination', 'ended', 7, true, a1, u_assoc)
  returning id into t1;
  insert into public.mats (tournament_id, name, manager_referee_id, third_umpire_referee_id, sort_order)
  values (t1, 'Tatami 1', ref[2], ref[3], 1) returning id into m1;
  insert into public.mats (tournament_id, name, manager_referee_id, third_umpire_referee_id, sort_order)
  values (t1, 'Tatami 2', ref[4], ref[5], 2) returning id into m2;
  insert into public.mat_referees values (m1, ref[6]), (m1, ref[7]), (m2, ref[8]), (m2, ref[1]);

  -- Solo kumite, single elimination, 11 competitors (5 byes)
  e := pg_temp.event(t1, 'kumite', true, 'Male Senior Kumite -80kg', 'male', 18, 35, 5, 11, null, 80, m1, 'single_elimination', 1);
  ee := pg_temp.enter_many(e, pg_temp.pick('SM', 11));
  d := pg_temp.single_elim(e, ee, 'single_elimination');
  perform pg_temp.play(array[d], 100);

  -- Solo kumite with repechage, 10 competitors
  e := pg_temp.event(t1, 'kumite', true, 'Female Senior Kumite -68kg', 'female', 18, 35, 5, 11, null, 68, m2, 'single_elimination_repechage', 2);
  ee := pg_temp.enter_many(e, pg_temp.pick('SF', 10));
  d := pg_temp.single_elim(e, ee, 'single_elimination_repechage');
  perform pg_temp.play(array[d], 100);
  select player1_entry_id, player2_entry_id into v, v2 from public.matches m join public.rounds r on r.id = m.round_id
   where m.draw_id = d and r.name = 'Final';
  dd := array[pg_temp.repechage(d, v, 'repechage_1'), pg_temp.repechage(d, v2, 'repechage_2')];
  perform pg_temp.play(array_remove(dd, null), 100);

  -- Team kumite, single elimination, 4 teams of 3 (each match has 3 bouts)
  e := pg_temp.event(t1, 'kumite', false, 'Male Team Kumite (Open)', 'male', 16, 35, 3, 11, null, null, m1, 'single_elimination', 3);
  ee := pg_temp.teams(e, 'JM', 3) || pg_temp.teams(e, 'SM', 1, 4);
  d := pg_temp.single_elim(e, ee, 'single_elimination');
  perform pg_temp.play(array[d], 100, true);

  -- Solo kata: round 1 for 12, then Super 8
  e := pg_temp.event(t1, 'kata', true, 'Junior Kata (Mixed)', null, 14, 17, 2, 11, null, null, m2, null, 4);
  ee := pg_temp.enter_many(e, pg_temp.pick('JM', 6) || pg_temp.pick('JF', 6));
  d := pg_temp.kata_round(e, ee, 'Round 1', 'main', null, 12);
  select array_agg(entry_id order by total desc) into ee
    from (select entry_id, total from public.kata_performances where draw_id = d order by total desc limit 8) x;
  perform pg_temp.kata_round(e, ee, 'Super 8', 'super_8', d, 8);

  -- Team kata, 4 teams
  e := pg_temp.event(t1, 'kata', false, 'Female Team Kata (Open)', 'female', 14, 35, 2, 11, null, null, m2, null, 5);
  ee := pg_temp.teams(e, 'SF', 2) || pg_temp.teams(e, 'CF', 2, 3);
  perform pg_temp.kata_round(e, ee, 'Round 1', 'main', null, 4);

  update public.events set status = 'complete' where tournament_id = t1;

  -- ======================================================================
  -- T2: live today (event organizer): double elimination, round robin (solo + team), kata in progress
  -- ======================================================================
  insert into public.tournaments (name, location, request_type, status, is_published, starts_at, ends_at, day_start, day_end,
                                  assign_deadline, medical_deadline, payment_deadline, final_due, ticket_price_lkr,
                                  draw_type, draw_state, wizard_step, event_organizer_id, created_by)
  values ('[TEST] Southern Province Open 2026', 'Galle Indoor Stadium', 'all_island', 'approved', true,
          '2026-12-09 08:00+05:30', '2026-12-10 18:00+05:30', '08:00', '18:00',
          '2026-11-25 23:59+05:30', '2026-11-30 23:59+05:30', '2026-12-03 23:59+05:30', '2026-12-05 23:59+05:30', 2000,
          'double_elimination', 'started', 7, v_org, u_org)
  returning id into t2;
  insert into public.mats (tournament_id, name, manager_referee_id, third_umpire_referee_id, sort_order)
  values (t2, 'Mat A', ref[1], ref[2], 1) returning id into m3;   -- the referee login manages Mat A
  insert into public.mats (tournament_id, name, manager_referee_id, third_umpire_referee_id, sort_order)
  values (t2, 'Mat B', ref[3], ref[4], 2) returning id into m4;
  insert into public.mat_referees values (m3, ref[5]), (m3, ref[6]), (m4, ref[7]), (m4, ref[8]);
  insert into public.tournament_staff (tournament_id, user_id, powers)
  values (t2, u_orgstaff, array['mark_attendance']::public.staff_power[]);

  -- Double elimination, 8 cadets; losers final and grand final still to fight
  e := pg_temp.event(t2, 'kumite', true, 'Male Cadet Kumite -70kg', 'male', 14, 15, 2, 11, null, 70, m3, 'double_elimination', 1);
  ee := pg_temp.enter_many(e, pg_temp.pick('CM', 8));
  dd := pg_temp.double_elim(e, ee);
  perform pg_temp.play(dd, 12);
  update public.events set status = 'ongoing' where id = e;

  -- Round robin, 5 juniors (odd: one rests each round); last two bouts to go
  e := pg_temp.event(t2, 'kumite', true, 'Female Junior Kumite -60kg', 'female', 16, 17, 3, 11, null, 60, m3, 'round_robin', 2);
  ee := pg_temp.enter_many(e, pg_temp.pick('JF', 5));
  d := pg_temp.round_robin(e, ee);
  perform pg_temp.play(array[d], 8);
  perform pg_temp.rr_totals(e);
  update public.events set status = 'ongoing' where id = e;

  -- Single elimination, 6 kids, not started (ready for live scoring by the referee login)
  e := pg_temp.event(t2, 'kumite', true, 'Boys Kumite U14', 'male', 10, 13, 1, 11, null, 50, m3, 'single_elimination', 3);
  ee := pg_temp.enter_many(e, pg_temp.pick('KM', 6));
  perform pg_temp.single_elim(e, ee, 'single_elimination');

  -- Team round robin, 4 teams, round 1 done
  e := pg_temp.event(t2, 'kumite', false, 'Female Team Kumite (Open)', 'female', 14, 35, 2, 11, null, null, m4, 'round_robin', 4);
  ee := pg_temp.teams(e, 'SF', 2) || pg_temp.teams(e, 'CF', 2, 3);
  d := pg_temp.round_robin(e, ee);
  perform pg_temp.play(array[d], 2, true);
  perform pg_temp.rr_totals(e);
  update public.events set status = 'ongoing' where id = e;

  -- Solo kata, 10 seniors, 6 scored so far
  e := pg_temp.event(t2, 'kata', true, 'Male Senior Kata', 'male', 18, 35, 5, 11, null, null, m4, null, 5);
  ee := pg_temp.enter_many(e, pg_temp.pick('SM', 10));
  perform pg_temp.kata_round(e, ee, 'Round 1', 'main', null, 6);
  update public.events set status = 'ongoing' where id = e;

  -- Team kata, 3 teams, not started
  e := pg_temp.event(t2, 'kata', false, 'Junior Team Kata (Mixed)', null, 14, 17, 2, 11, null, null, m4, null, 6);
  ee := pg_temp.teams(e, 'JM', 2) || pg_temp.teams(e, 'CM', 1, 3);
  perform pg_temp.kata_round(e, ee, 'Round 1', 'main', null, 0);

  -- ======================================================================
  -- T3: upcoming (association): entries in progress, no draws yet
  -- ======================================================================
  insert into public.tournaments (name, location, request_type, status, is_published, starts_at, ends_at, day_start, day_end,
                                  assign_deadline, medical_deadline, payment_deadline, final_due, ticket_price_lkr,
                                  draw_type, draw_state, wizard_step, association_id, created_by)
  values ('[TEST] Inter-Dojo Cup 2027', 'Royal College Sports Complex, Colombo 07', 'in_association', 'approved', true,
          '2027-01-23 08:00+05:30', '2027-01-24 17:00+05:30', '08:00', '17:00',
          '2027-01-05 23:59+05:30', '2027-01-10 23:59+05:30', '2027-01-15 23:59+05:30', '2027-01-18 23:59+05:30', 1500,
          'single_elimination_repechage', 'not_started', 7, a1, u_assoc)
  returning id into t3;
  insert into public.mats (tournament_id, name, manager_referee_id, third_umpire_referee_id, sort_order)
  values (t3, 'Mat 1', ref[1], ref[3], 1) returning id into m5;
  insert into public.mat_referees values (m5, ref[2]), (m5, ref[4]);

  e := pg_temp.event(t3, 'kumite', true, 'Male Senior Kumite -75kg', 'male', 18, 35, 5, 11, null, 75, m5, null, 1);
  perform pg_temp.enter_many(e, pg_temp.pick('SM', 7));
  e := pg_temp.event(t3, 'kumite', true, 'Girls Kumite U14', 'female', 10, 13, 1, 11, null, 45, m5, 'round_robin', 2);
  perform pg_temp.enter_many(e, pg_temp.pick('KF', 4));
  e := pg_temp.event(t3, 'kumite', false, 'Male Junior Team Kumite', 'male', 16, 17, 3, 11, null, null, m5, null, 3);
  perform pg_temp.teams(e, 'JM', 2);
  e := pg_temp.event(t3, 'kata', true, 'Cadet Kata (Mixed)', null, 14, 15, 2, 11, null, null, m5, null, 4);
  perform pg_temp.enter_many(e, pg_temp.pick('CM', 4) || pg_temp.pick('CF', 3));
  e := pg_temp.event(t3, 'kata', false, 'Senior Team Kata (Mixed)', null, 18, 35, 5, 11, null, null, m5, null, 5);
  perform pg_temp.teams(e, 'SM', 2);

  -- ======================================================================
  -- T4: approved from a request, still in the setup wizard (not published)
  -- ======================================================================
  insert into public.tournaments (name, location, request_type, status, starts_at, ends_at, draw_type, wizard_step,
                                  association_id, request_id)
  values ('[TEST] Kandy Junior Open 2027', 'Bogambara Indoor Stadium, Kandy', 'in_association', 'approved',
          '2027-03-13 08:00+05:30', '2027-03-14 17:00+05:30', 'single_elimination', 2, a2, r_approved)
  returning id into t4;
  update public.tournament_requests set tournament_id = t4 where id = r_approved;
  perform pg_temp.event(t4, 'kumite', true, 'Male Junior Kumite -61kg', 'male', 16, 17, 3, 11, null, 61, null, null, 1);

  -- ---------------- participants: payments, medicals, check-in ----------------
  update public.tournament_participants
     set payment_status = 'paid', paid_at = '2026-11-27 10:00+05:30', medical_status = 'approved',
         medical_reports = array['medical-reports/test/' || id || '.pdf'],
         is_attended = true, attended_at = '2026-12-05 07:45+05:30'
   where tournament_id = t1;
  update public.tournament_participants
     set payment_status = 'paid', paid_at = '2026-12-02 10:00+05:30', medical_status = 'approved',
         medical_reports = array['medical-reports/test/' || id || '.pdf'],
         is_attended = true, attended_at = '2026-12-09 07:40+05:30'
   where tournament_id = t2;
  -- T3: a realistic mix for testing medical review, payment and check-in
  update public.tournament_participants p
     set payment_status = case when x.rn % 3 = 0 then 'pending' else 'paid' end::public.payment_status,
         paid_at = case when x.rn % 3 = 0 then null else '2027-01-02 12:00+05:30'::timestamptz end,
         medical_status = case when x.rn % 4 = 0 then 'pending' when x.rn % 7 = 0 then 'denied' else 'approved' end::public.review_status,
         medical_note = case when x.rn % 7 = 0 and x.rn % 4 <> 0 then 'Report is older than 3 months. Please upload a new one.' end,
         medical_reports = case when x.rn % 5 = 0 then '{}' else array['medical-reports/test/' || p.id || '.pdf'] end
    from (select id, row_number() over (order by id) rn from public.tournament_participants where tournament_id = t3) x
   where p.id = x.id;
  update public.event_entries x set
         is_paid = coalesce((select p.payment_status = 'paid' from public.tournament_participants p where p.id = x.participant_id), true),
         is_attended = coalesce((select p.is_attended from public.tournament_participants p where p.id = x.participant_id), x.tournament_id <> t3)
   where x.tournament_id in (t1, t2, t3);
  update public.event_entries set approval_status = 'pending'
   where tournament_id = t3 and id in (select id from public.event_entries where tournament_id = t3 order by id limit 4);
  update public.event_entries x set is_paid = true, is_attended = x.tournament_id <> t3
   where x.team_id is not null and x.tournament_id in (t1, t2, t3);

  insert into public.payments (type, status, amount_lkr, description, tournament_id, participant_id, student_id, dojo_id,
                               paid_at, order_id, gateway_payment_id)
  select 'ticket_purchase', p.payment_status, t.ticket_price_lkr, 'Ticket: ' || t.name, t.id, p.id, p.student_id, p.dojo_id,
         p.paid_at, 'TEST-TKT-' || left(p.id::text, 8),
         case when p.payment_status = 'paid' then 'TEST-PH-' || left(md5(p.id::text), 10) end
    from public.tournament_participants p join public.tournaments t on t.id = p.tournament_id
   where p.tournament_id in (t1, t2, t3);

  insert into public.tournament_checkin_log (tournament_id, participant_id, result, scanned_by, scanned_at)
  select tournament_id, id, 'checked_in', u_orgstaff, attended_at from public.tournament_participants where tournament_id = t2;
end $seed$;

commit;

-- RLS smoke test. Run after supabase_stub.sql and the migrations:
--   psql -v ON_ERROR_STOP=1 -f supabase/tests/rls_test.sql
\set QUIET on
\pset tuples_only on
create or replace function pg_temp.act_as(u uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(u::text, ''), false);
  if u is null then set role anon; else set role authenticated; end if;
end $$;
create or replace function pg_temp.check(cond boolean, label text) returns void language plpgsql as $$
begin
  if not cond then raise exception 'FAIL: %', label; end if;
  raise notice 'ok: %', label;
end $$;

-- Users (role comes from app metadata, as the invite function sets it)
insert into auth.users (id, email, raw_app_meta_data) values
  ('00000000-0000-0000-0000-000000000001', 'admin@x', '{"role":"super_admin"}'),
  ('00000000-0000-0000-0000-00000000000a', 'assocA@x', '{"role":"association"}'),
  ('00000000-0000-0000-0000-00000000000b', 'assocB@x', '{"role":"association"}'),
  ('00000000-0000-0000-0000-0000000000d1', 'dojo1@x', '{"role":"dojo"}'),
  ('00000000-0000-0000-0000-0000000000c1', 'coach1@x', '{"role":"coach"}'),
  ('00000000-0000-0000-0000-000000000051', 'stud1@x', '{"role":"student"}'),
  ('00000000-0000-0000-0000-0000000000e1', 'self@x', '{}');

select pg_temp.check((select role from profiles where email='self@x') = 'student', 'signup without app metadata defaults to student');

-- Super admin builds the org tree
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
insert into associations (id, name, user_id) values
  ('aaaaaaaa-0000-0000-0000-00000000000a', 'Assoc A', '00000000-0000-0000-0000-00000000000a'),
  ('aaaaaaaa-0000-0000-0000-00000000000b', 'Assoc B', '00000000-0000-0000-0000-00000000000b');
insert into dojos (id, association_id, name, user_id) values
  ('dddddddd-0000-0000-0000-0000000000a1', 'aaaaaaaa-0000-0000-0000-00000000000a', 'Dojo A1', '00000000-0000-0000-0000-0000000000d1'),
  ('dddddddd-0000-0000-0000-0000000000b1', 'aaaaaaaa-0000-0000-0000-00000000000b', 'Dojo B1', null);
insert into coaches (id, association_id, home_dojo_id, first_name, user_id) values
  ('cccccccc-0000-0000-0000-0000000000c1', 'aaaaaaaa-0000-0000-0000-00000000000a', 'dddddddd-0000-0000-0000-0000000000a1', 'Coach', '00000000-0000-0000-0000-0000000000c1');
insert into students (id, dojo_id, coach_id, first_name, user_id, belt_id) values
  ('eeeeeeee-0000-0000-0000-0000000000a1', 'dddddddd-0000-0000-0000-0000000000a1', 'cccccccc-0000-0000-0000-0000000000c1', 'Stu A', '00000000-0000-0000-0000-000000000051', 1),
  ('eeeeeeee-0000-0000-0000-0000000000a2', 'dddddddd-0000-0000-0000-0000000000a1', null, 'Stu A2', null, 2),
  ('eeeeeeee-0000-0000-0000-0000000000b1', 'dddddddd-0000-0000-0000-0000000000b1', null, 'Stu B', null, 1);
select pg_temp.check((select count(*) from students) = 3, 'super admin sees all students');

-- Association A sees only its own students
select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
select pg_temp.check((select count(*) from students) = 2, 'association A sees 2 students');
select pg_temp.check(not exists (select 1 from students where first_name = 'Stu B'), 'association A cannot see association B students');
do $$ begin
  insert into dojos (association_id, name) values ('aaaaaaaa-0000-0000-0000-00000000000b', 'sneaky');
  raise exception 'FAIL: association A inserted a dojo into B';
exception when insufficient_privilege then raise notice 'ok: association A cannot add dojo to B'; end $$;
insert into dojos (association_id, name) values ('aaaaaaaa-0000-0000-0000-00000000000a', 'Dojo A2');
select pg_temp.check(true, 'association A can add its own dojo');

-- Association cannot escalate its own role
do $$ begin
  update profiles set role = 'super_admin' where id = auth.uid();
  raise exception 'FAIL: role escalation allowed';
exception when raise_exception then
  if sqlerrm like 'FAIL%' then raise; end if;
  raise notice 'ok: cannot change own role';
end $$;

-- Dojo sees its students only, coach sees the dojo's students
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
select pg_temp.check((select count(*) from students) = 2, 'dojo sees its 2 students');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000c1');
select pg_temp.check((select count(*) from students) = 2, 'coach sees home dojo students');
select pg_temp.check((select count(*) from coaches) = 1, 'coach sees own coach row');

-- Student sees only themself
select pg_temp.act_as('00000000-0000-0000-0000-000000000051');
select pg_temp.check((select count(*) from students) = 1, 'student sees only self');
select pg_temp.check((select count(*) from profiles) = 1, 'student sees only own profile');

-- Anonymous sees nothing private
select pg_temp.act_as(null);
select pg_temp.check((select count(*) from students) = 0, 'anon sees no students');
select pg_temp.check((select count(*) from belts) = 11, 'anon reads belts');

-- Request -> approval flow
select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
insert into tournament_requests (id, association_id, name, request_type, status)
values ('ffffffff-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-00000000000a', 'Open 2027', 'all_island', 'waiting_for_approval');
do $$ begin
  update tournament_requests set status = 'approved' where id = 'ffffffff-0000-0000-0000-000000000001';
  raise exception 'FAIL: requester approved own request';
exception when raise_exception then
  if sqlerrm like 'FAIL%' then raise; end if;
  raise notice 'ok: requester cannot self-approve';
end $$;
select pg_temp.act_as('00000000-0000-0000-0000-00000000000b');
select pg_temp.check((select count(*) from tournament_requests) = 0, 'association B cannot see A''s request');

select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
select approve_request('ffffffff-0000-0000-0000-000000000001') as tid \gset
select pg_temp.check((select status from tournament_requests where id='ffffffff-0000-0000-0000-000000000001') = 'approved', 'super admin approves request');
insert into events (id, tournament_id, kind, name) values ('99999999-0000-0000-0000-000000000001', :'tid', 'kumite', 'U12 Kumite');

-- Association A can manage its tournament's events; B cannot
select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
select pg_temp.check(can_manage_tournament(:'tid'), 'organising association manages tournament');
do $$ begin
  update tournaments set is_published = true;
  raise exception 'FAIL: association published tournament';
exception when raise_exception then
  if sqlerrm like 'FAIL%' then raise; end if;
  raise notice 'ok: only super admin publishes';
end $$;

-- Dojo enters students; participant guard
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
insert into tournament_participants (id, tournament_id, student_id, dojo_id)
values ('12121212-0000-0000-0000-000000000001', :'tid', 'eeeeeeee-0000-0000-0000-0000000000a1', 'dddddddd-0000-0000-0000-0000000000a1');
do $$ begin
  insert into tournament_participants (tournament_id, student_id, dojo_id)
  select t.id, 'eeeeeeee-0000-0000-0000-0000000000b1', 'dddddddd-0000-0000-0000-0000000000a1' from tournaments t limit 1;
  raise exception 'FAIL: dojo entered another dojo''s student';
exception when insufficient_privilege then raise notice 'ok: dojo cannot enter other dojo student'; end $$;

select pg_temp.act_as('00000000-0000-0000-0000-000000000051');
update tournament_participants set medical_reports = '{reports/a.jpg}' where id = '12121212-0000-0000-0000-000000000001';
select pg_temp.check(true, 'student uploads medical report');
do $$ begin
  update tournament_participants set payment_status = 'paid' where id = '12121212-0000-0000-0000-000000000001';
  raise exception 'FAIL: student marked self paid';
exception when raise_exception then
  if sqlerrm like 'FAIL%' then raise; end if;
  raise notice 'ok: student cannot mark self paid';
end $$;

-- Check-in requires payment, then works once
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
select pg_temp.check((check_in_participant(:'tid', (select qr_token from tournament_participants where id='12121212-0000-0000-0000-000000000001')) ->> 'result') = 'not_paid', 'unpaid check-in refused');
update tournament_participants set payment_status = 'paid' where id = '12121212-0000-0000-0000-000000000001';
select pg_temp.check((check_in_participant(:'tid', (select qr_token from tournament_participants where id='12121212-0000-0000-0000-000000000001')) ->> 'result') = 'checked_in', 'paid check-in works');
select pg_temp.check((check_in_participant(:'tid', (select qr_token from tournament_participants where id='12121212-0000-0000-0000-000000000001')) ->> 'result') = 'already_checked_in', 'second scan flagged');

-- Kumite scoring and advancement
insert into event_entries (id, event_id, tournament_id, student_id, dojo_id) values
  ('e1e1e1e1-0000-0000-0000-000000000001', '99999999-0000-0000-0000-000000000001', :'tid', 'eeeeeeee-0000-0000-0000-0000000000a1', 'dddddddd-0000-0000-0000-0000000000a1'),
  ('e1e1e1e1-0000-0000-0000-000000000002', '99999999-0000-0000-0000-000000000001', :'tid', 'eeeeeeee-0000-0000-0000-0000000000a2', 'dddddddd-0000-0000-0000-0000000000a1');
insert into draws (id, event_id, tournament_id, draw_type, no_rounds) values ('d0d0d0d0-0000-0000-0000-000000000001', '99999999-0000-0000-0000-000000000001', :'tid', 'single_elimination', 2);
insert into rounds (id, draw_id, round_number, name) values
  ('a0a0a0a0-0000-0000-0000-000000000001', 'd0d0d0d0-0000-0000-0000-000000000001', 1, 'Semi Final'),
  ('a0a0a0a0-0000-0000-0000-000000000002', 'd0d0d0d0-0000-0000-0000-000000000001', 2, 'Final');
insert into matches (id, draw_id, round_id, event_id, match_index) values
  ('b0b0b0b0-0000-0000-0000-000000000002', 'd0d0d0d0-0000-0000-0000-000000000001', 'a0a0a0a0-0000-0000-0000-000000000002', '99999999-0000-0000-0000-000000000001', 1);
insert into matches (id, draw_id, round_id, event_id, match_index, player1_entry_id, player2_entry_id, feed_to_match_id, feed_to_slot) values
  ('b0b0b0b0-0000-0000-0000-000000000001', 'd0d0d0d0-0000-0000-0000-000000000001', 'a0a0a0a0-0000-0000-0000-000000000001', '99999999-0000-0000-0000-000000000001', 1,
   'e1e1e1e1-0000-0000-0000-000000000001', 'e1e1e1e1-0000-0000-0000-000000000002', 'b0b0b0b0-0000-0000-0000-000000000002', 1);
insert into match_scores (match_id, entry_id, strike_type_id, marks) values
  ('b0b0b0b0-0000-0000-0000-000000000001', 'e1e1e1e1-0000-0000-0000-000000000002', 3, 1),
  ('b0b0b0b0-0000-0000-0000-000000000001', 'e1e1e1e1-0000-0000-0000-000000000001', 9, 3),
  ('b0b0b0b0-0000-0000-0000-000000000001', 'e1e1e1e1-0000-0000-0000-000000000001', 12, 3);
select pg_temp.check((select p1_score = 6 and p2_score = 1 from matches where id='b0b0b0b0-0000-0000-0000-000000000001'), 'scores summed');
select pg_temp.check((select senshu_entry_id from matches where id='b0b0b0b0-0000-0000-0000-000000000001') = 'e1e1e1e1-0000-0000-0000-000000000002', 'senshu goes to first scorer');
select pg_temp.check(check_points_lead('b0b0b0b0-0000-0000-0000-000000000001') is null, 'no 8 point lead yet');
insert into match_scores (match_id, entry_id, strike_type_id, marks) values ('b0b0b0b0-0000-0000-0000-000000000001', 'e1e1e1e1-0000-0000-0000-000000000001', 10, 3);
select pg_temp.check(check_points_lead('b0b0b0b0-0000-0000-0000-000000000001') = 'e1e1e1e1-0000-0000-0000-000000000001', '8 point lead wins');
select pg_temp.check((select player1_entry_id from matches where id='b0b0b0b0-0000-0000-0000-000000000002') = 'e1e1e1e1-0000-0000-0000-000000000001', 'winner advanced to final slot 1');

-- Starting a match moves its event to ongoing
update matches set status = 'ongoing' where id = 'b0b0b0b0-0000-0000-0000-000000000002';
select pg_temp.check((select status from events where id = '99999999-0000-0000-0000-000000000001') = 'ongoing', 'starting a match marks the event ongoing');

-- Kata total
insert into events (id, tournament_id, kind, name) values ('99999999-0000-0000-0000-000000000002', :'tid', 'kata', 'U12 Kata');
insert into event_entries (id, event_id, tournament_id, student_id, dojo_id) values
  ('e1e1e1e1-0000-0000-0000-000000000003', '99999999-0000-0000-0000-000000000002', :'tid', 'eeeeeeee-0000-0000-0000-0000000000a1', 'dddddddd-0000-0000-0000-0000000000a1');
insert into kata_performances (event_id, entry_id, performance_no, judge1, judge2, judge3, judge4, judge5)
values ('99999999-0000-0000-0000-000000000002', 'e1e1e1e1-0000-0000-0000-000000000003', 1, 7.0, 7.5, 8.0, 6.5, 9.0);
select pg_temp.check((select total from kata_performances) = 22.5, 'kata total drops high and low');

-- Public scoreboard after publishing
update tournaments set is_published = true where id = :'tid';
select pg_temp.act_as(null);
select pg_temp.check((select count(*) from matches) = 2, 'anon reads published matches');
select pg_temp.check((select count(*) from public_competitors) = 3, 'anon reads competitor names');
select pg_temp.check((select count(*) from students) = 0, 'anon still cannot read students');

-- Storage: medical reports are private to the participant's people
select pg_temp.act_as('00000000-0000-0000-0000-000000000051');
insert into storage.objects (bucket_id, name) values ('medical-reports', '12121212-0000-0000-0000-000000000001/report.jpg');
select pg_temp.check(true, 'student uploads to own medical folder');
select pg_temp.act_as('00000000-0000-0000-0000-00000000000b');
select pg_temp.check((select count(*) from storage.objects where bucket_id = 'medical-reports') = 0, 'other association cannot read medical reports');
do $$ begin
  insert into storage.objects (bucket_id, name) values ('logos', 'tournaments/' || (select id from public.tournaments limit 1) || '/x.png');
  raise exception 'FAIL: B uploaded logo to A''s tournament';
exception when insufficient_privilege then raise notice 'ok: only tournament managers upload its logo'; end $$;

-- Entries: eligibility checks, participant rows, draw lock
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
insert into events (id, tournament_id, kind, name, gender) values ('99999999-0000-0000-0000-000000000003', :'tid', 'kumite', 'Male Kumite', 'male');
insert into events (id, tournament_id, kind, name) values ('99999999-0000-0000-0000-000000000004', :'tid', 'kumite', 'Open Kumite');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
do $$ begin
  insert into public.event_entries (event_id, tournament_id, student_id, dojo_id)
  select '99999999-0000-0000-0000-000000000003', tournament_id, 'eeeeeeee-0000-0000-0000-0000000000a2', 'dddddddd-0000-0000-0000-0000000000a1'
    from public.events where id = '99999999-0000-0000-0000-000000000003';
  raise exception 'FAIL: entered a student with no gender into a male event';
exception when raise_exception then
  if sqlerrm like 'FAIL%' then raise; end if;
  raise notice 'ok: ineligible entry refused (%)', sqlerrm;
end $$;
insert into event_entries (id, event_id, tournament_id, student_id, dojo_id) values
  ('e2e2e2e2-0000-0000-0000-000000000001', '99999999-0000-0000-0000-000000000004', :'tid', 'eeeeeeee-0000-0000-0000-0000000000a1', 'dddddddd-0000-0000-0000-0000000000a1'),
  ('e2e2e2e2-0000-0000-0000-000000000002', '99999999-0000-0000-0000-000000000004', :'tid', 'eeeeeeee-0000-0000-0000-0000000000a2', 'dddddddd-0000-0000-0000-0000000000a1');
select pg_temp.check((select participant_id is not null from event_entries where id = 'e2e2e2e2-0000-0000-0000-000000000002'), 'entry creates the tournament participant row');
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
insert into event_entries (id, event_id, tournament_id, student_id, dojo_id) values
  ('e2e2e2e2-0000-0000-0000-000000000003', '99999999-0000-0000-0000-000000000004', :'tid', 'eeeeeeee-0000-0000-0000-0000000000b1', 'dddddddd-0000-0000-0000-0000000000b1');

-- Draw generation: only managers, byes pass through, entries lock
\set plan '{"draws":[{"key":"main","draw_type":"single_elimination","role":"main","round_names":["Semi-Final","Final"],"short_names":["SF","F"],"matches_per_round":[2,1],"byes":1}],"matches":[{"key":"m11","draw_key":"main","round":1,"index":1,"p1":"e2e2e2e2-0000-0000-0000-000000000001","p2":null,"feed_key":"m21","feed_slot":1,"is_bye":true},{"key":"m12","draw_key":"main","round":1,"index":2,"p1":"e2e2e2e2-0000-0000-0000-000000000002","p2":"e2e2e2e2-0000-0000-0000-000000000003","feed_key":"m21","feed_slot":2,"is_bye":false},{"key":"m21","draw_key":"main","round":2,"index":1,"p1":null,"p2":null,"is_bye":false}],"kata":[]}'
select pg_temp.act_as('00000000-0000-0000-0000-00000000000b');
do $$ begin
  perform public.save_event_draw('99999999-0000-0000-0000-000000000004', '{}'::jsonb);
  raise exception 'FAIL: other association made a draw';
exception when insufficient_privilege then raise notice 'ok: only tournament managers make draws'; end $$;
select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
select pg_temp.check(save_event_draw('99999999-0000-0000-0000-000000000004', :'plan') = 3, 'manager saves a draw plan');
select pg_temp.check((select m.player1_entry_id from matches m join rounds r on r.id = m.round_id
                      where m.event_id = '99999999-0000-0000-0000-000000000004' and r.round_number = 2) = 'e2e2e2e2-0000-0000-0000-000000000001', 'bye player goes straight to the final');
select pg_temp.check((select count(*) from matches where event_id = '99999999-0000-0000-0000-000000000004' and feed_to_match_id is not null) = 2, 'feed links resolved');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
do $$ begin
  delete from public.event_entries where id = 'e2e2e2e2-0000-0000-0000-000000000002';
  update public.event_entries set student_id = 'eeeeeeee-0000-0000-0000-0000000000a2' where id = 'e2e2e2e2-0000-0000-0000-000000000001';
  raise exception 'FAIL: changed entries after the draw';
exception when raise_exception or foreign_key_violation then
  if sqlerrm like 'FAIL%' then raise; end if;
  raise notice 'ok: entries lock once the draw is made';
end $$;
select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
select pg_temp.check(save_event_draw('99999999-0000-0000-0000-000000000004', :'plan') = 3, 'draw can be regenerated before scoring starts');
select pg_temp.check((select count(*) from draws where event_id = '99999999-0000-0000-0000-000000000004') = 1, 'regenerating replaces the old draw');
update matches set status = 'ongoing' where event_id = '99999999-0000-0000-0000-000000000004' and not is_bye and player2_entry_id is not null and player1_entry_id is not null and feed_to_match_id is not null;
do $$ begin
  perform public.save_event_draw('99999999-0000-0000-0000-000000000004', '{}'::jsonb);
  raise exception 'FAIL: replaced a draw after scoring started';
exception when raise_exception then
  if sqlerrm like 'FAIL%' then raise; end if;
  raise notice 'ok: draw locked once scoring starts';
end $$;
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
delete from events where id = '99999999-0000-0000-0000-000000000004';
select pg_temp.check(not exists (select 1 from event_entries where event_id = '99999999-0000-0000-0000-000000000004'), 'deleting an event with a draw removes its entries');
reset role;
\echo 'All RLS tests passed'

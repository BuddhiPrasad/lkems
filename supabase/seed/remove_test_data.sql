-- Removes everything created by supabase/seed/test_data.sql:
-- records under "[TEST]" associations, organizers and tournaments, and the
-- lkems.test.*@example.com logins. Real data is not touched.
begin;

create temp table _t on commit drop as select id from public.tournaments where name like '[TEST]%';
create temp table _a on commit drop as select id from public.associations where name like '[TEST]%';
create temp table _o on commit drop as select id from public.event_organizers where organization_name like '[TEST]%';
create temp table _d on commit drop as select id from public.dojos where association_id in (select id from _a) or name like '[TEST]%';
create temp table _st on commit drop as select id from public.students where dojo_id in (select id from _d);
create temp table _u on commit drop as select id from auth.users where email like 'lkems.test.%@example.com';

-- tournaments
delete from public.match_scores where match_id in (select id from public.matches where event_id in (select id from public.events where tournament_id in (select id from _t)));
delete from public.kata_performances where event_id in (select id from public.events where tournament_id in (select id from _t));
delete from public.matches where event_id in (select id from public.events where tournament_id in (select id from _t));
delete from public.payments where tournament_id in (select id from _t);
delete from public.tournament_checkin_log where tournament_id in (select id from _t);
delete from public.event_entries where tournament_id in (select id from _t);
delete from public.teams where event_id in (select id from public.events where tournament_id in (select id from _t));
delete from public.draws where tournament_id in (select id from _t);
delete from public.tournament_participants where tournament_id in (select id from _t);
delete from public.events where tournament_id in (select id from _t);
delete from public.mats where tournament_id in (select id from _t);
update public.tournament_requests set tournament_id = null where tournament_id in (select id from _t);
delete from public.tournaments where id in (select id from _t);
delete from public.tournament_requests
 where name like '[TEST]%' or association_id in (select id from _a) or event_organizer_id in (select id from _o);

-- dojo operations and people
delete from public.payments where student_id in (select id from _st) or dojo_id in (select id from _d)
   or association_id in (select id from _a) or coach_id in (select id from public.coaches where association_id in (select id from _a));
delete from public.class_attendance where student_id in (select id from _st);
delete from public.class_meetings where dojo_id in (select id from _d);
delete from public.grading_nominees where dojo_id in (select id from _d);
delete from public.gradings where association_id in (select id from _a);
delete from public.students where id in (select id from _st);
delete from public.class_sessions where dojo_id in (select id from _d);
delete from public.coaches where association_id in (select id from _a);
delete from public.dojos where id in (select id from _d);
delete from public.subscription_cycles where association_id in (select id from _a);
delete from public.association_subscriptions where association_id in (select id from _a);
delete from public.notifications where association_id in (select id from _a);
delete from public.event_organizers where id in (select id from _o);
delete from public.referees where email like 'lkems.test.%@example.com';
delete from public.associations where id in (select id from _a);
delete from public.subscription_plans where name like '[TEST]%';

-- logins (profiles cascade)
delete from auth.users where id in (select id from _u);

commit;

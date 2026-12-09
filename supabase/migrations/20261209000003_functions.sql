-- Business logic that must run atomically on the server.

-- ---------------------------------------------------------------------------
-- Tournament requests
-- ---------------------------------------------------------------------------
create or replace function public.approve_request(p_request uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  r public.tournament_requests;
  v_tournament uuid;
begin
  if not public.is_super_admin() then
    raise exception 'Only a super admin can approve requests' using errcode = '42501';
  end if;

  select * into r from public.tournament_requests where id = p_request for update;
  if not found then raise exception 'Request not found'; end if;
  if r.status <> 'waiting_for_approval' then
    raise exception 'Only requests waiting for approval can be approved';
  end if;

  insert into public.tournaments (name, location, request_type, status, starts_at, ends_at,
                                  association_id, event_organizer_id, request_id)
  values (r.name, r.location, r.request_type, 'approved',
          r.preferred_start::timestamptz, r.preferred_end::timestamptz,
          r.association_id, r.event_organizer_id, r.id)
  returning id into v_tournament;

  update public.tournament_requests
     set status = 'approved', tournament_id = v_tournament, deny_reason = null
   where id = p_request;

  return v_tournament;
end $$;

create or replace function public.deny_request(p_request uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_super_admin() then
    raise exception 'Only a super admin can deny requests' using errcode = '42501';
  end if;
  if coalesce(trim(p_reason), '') = '' then
    raise exception 'A reason is required';
  end if;
  update public.tournament_requests
     set status = 'denied', deny_reason = p_reason
   where id = p_request and status = 'waiting_for_approval';
  if not found then raise exception 'Only requests waiting for approval can be denied'; end if;
end $$;

-- ---------------------------------------------------------------------------
-- QR check-in at the venue
-- ---------------------------------------------------------------------------
create or replace function public.check_in_participant(p_tournament uuid, p_qr uuid)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  p public.tournament_participants;
  v_name text;
  v_result text;
begin
  if not public.can_manage_tournament(p_tournament) then
    raise exception 'Not allowed to check in for this tournament' using errcode = '42501';
  end if;

  select * into p from public.tournament_participants
   where tournament_id = p_tournament and qr_token = p_qr for update;

  if not found then
    insert into public.tournament_checkin_log (tournament_id, participant_id, result) values (p_tournament, null, 'not_found');
    return jsonb_build_object('result', 'not_found');
  end if;

  select trim(s.first_name || ' ' || coalesce(s.last_name, '')) into v_name from public.students s where s.id = p.student_id;

  if p.is_attended then
    v_result := 'already_checked_in';
  elsif p.payment_status <> 'paid' then
    v_result := 'not_paid';
  else
    update public.tournament_participants set is_attended = true, attended_at = now() where id = p.id;
    update public.event_entries set is_attended = true where participant_id = p.id;
    v_result := 'checked_in';
  end if;

  insert into public.tournament_checkin_log (tournament_id, participant_id, result) values (p_tournament, p.id, v_result);
  return jsonb_build_object('result', v_result, 'participant_id', p.id, 'student_name', v_name,
                            'attended_at', coalesce(p.attended_at, now()));
end $$;

-- ---------------------------------------------------------------------------
-- Kata: total = sum of 5 judges - highest - lowest
-- ---------------------------------------------------------------------------
create or replace function public.compute_kata_total() returns trigger
language plpgsql as $$
declare
  marks numeric[];
begin
  marks := array_remove(array[new.judge1, new.judge2, new.judge3, new.judge4, new.judge5], null);
  if array_length(marks, 1) = 5 then
    new.highest := (select max(m) from unnest(marks) m);
    new.lowest  := (select min(m) from unnest(marks) m);
    new.total   := (select sum(m) from unnest(marks) m) - new.highest - new.lowest;
  else
    new.highest := null; new.lowest := null; new.total := null;
  end if;
  if new.is_disqualified then new.total := 0; end if;
  return new;
end $$;

create trigger compute_kata_total before insert or update on public.kata_performances
  for each row execute function public.compute_kata_total();

-- ---------------------------------------------------------------------------
-- Kumite: keep match totals and senshu in step with match_scores
-- ---------------------------------------------------------------------------
create or replace function public.refresh_match_score() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_match uuid := coalesce(new.match_id, old.match_id);
  m public.matches;
  v_first uuid;
begin
  select * into m from public.matches where id = v_match for update;

  -- senshu = first player to score; cleared if that score is cancelled out
  select s.entry_id into v_first
    from public.match_scores s
   where s.match_id = v_match and s.marks > 0
     and (select coalesce(sum(s2.marks), 0) from public.match_scores s2
           where s2.match_id = v_match and s2.entry_id = s.entry_id and s2.id <= s.id) > 0
   order by s.id limit 1;

  update public.matches set
    p1_score = coalesce((select sum(marks) from public.match_scores where match_id = v_match and entry_id = m.player1_entry_id), 0),
    p2_score = coalesce((select sum(marks) from public.match_scores where match_id = v_match and entry_id = m.player2_entry_id), 0),
    senshu_entry_id = v_first
  where id = v_match;
  return null;
end $$;

create trigger refresh_match_score after insert or update or delete on public.match_scores
  for each row execute function public.refresh_match_score();

-- ---------------------------------------------------------------------------
-- Finish a match and move the winner (and loser, for double elimination) on.
-- ---------------------------------------------------------------------------
create or replace function public.place_in_match(p_match uuid, p_slot smallint, p_entry uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_match is null or p_entry is null then return; end if;
  if p_slot = 1 then
    update public.matches set player1_entry_id = p_entry where id = p_match;
  else
    update public.matches set player2_entry_id = p_entry where id = p_match;
  end if;
end $$;

create or replace function public.complete_match(p_match uuid, p_winner uuid, p_decided_by text default 'referee')
returns void
language plpgsql security definer set search_path = '' as $$
declare
  m public.matches;
  v_loser uuid;
begin
  select * into m from public.matches where id = p_match for update;
  if not found then raise exception 'Match not found'; end if;
  if not public.can_score_event(m.event_id) then
    raise exception 'Not allowed to score this match' using errcode = '42501';
  end if;
  if m.status = 'completed' then raise exception 'Match is already completed'; end if;
  if p_winner is distinct from m.player1_entry_id and p_winner is distinct from m.player2_entry_id then
    raise exception 'Winner must be one of the two players';
  end if;

  v_loser := case when p_winner = m.player1_entry_id then m.player2_entry_id else m.player1_entry_id end;

  update public.matches
     set winner_entry_id = p_winner, status = 'completed', decided_by = p_decided_by,
         completed_at = now(), clock_started_at = null
   where id = p_match;

  perform public.place_in_match(m.feed_to_match_id, m.feed_to_slot, p_winner);
  perform public.place_in_match(m.loser_to_match_id, m.loser_to_slot, v_loser);

  -- Close the event once every real match is done.
  if not exists (select 1 from public.matches x where x.event_id = m.event_id and x.status <> 'completed' and not x.is_bye) then
    update public.events set status = 'complete' where id = m.event_id;
  end if;
end $$;

-- Applies WKF auto-decision rules after a score: 8-point lead wins immediately.
create or replace function public.check_points_lead(p_match uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  m public.matches;
begin
  select * into m from public.matches where id = p_match;
  if m.status = 'completed' then return m.winner_entry_id; end if;
  if m.p1_score - m.p2_score >= 8 then
    perform public.complete_match(p_match, m.player1_entry_id, 'points_lead');
    return m.player1_entry_id;
  elsif m.p2_score - m.p1_score >= 8 then
    perform public.complete_match(p_match, m.player2_entry_id, 'points_lead');
    return m.player2_entry_id;
  end if;
  return null;
end $$;

-- Time up: higher score wins, senshu breaks a tie, otherwise the referee decides (returns null).
create or replace function public.decide_on_time(p_match uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  m public.matches;
  v_winner uuid;
begin
  select * into m from public.matches where id = p_match;
  if m.p1_score > m.p2_score then v_winner := m.player1_entry_id;
  elsif m.p2_score > m.p1_score then v_winner := m.player2_entry_id;
  else v_winner := m.senshu_entry_id;
  end if;
  if v_winner is not null then
    perform public.complete_match(p_match, v_winner, case when m.p1_score = m.p2_score then 'senshu' else 'time_up' end);
  end if;
  return v_winner;
end $$;

-- Lock down: only signed-in users may call these RPCs (each checks its own permission).
revoke execute on function public.approve_request(uuid), public.deny_request(uuid, text),
  public.check_in_participant(uuid, uuid), public.complete_match(uuid, uuid, text),
  public.check_points_lead(uuid), public.decide_on_time(uuid), public.place_in_match(uuid, smallint, uuid)
  from public, anon;
grant execute on function public.approve_request(uuid), public.deny_request(uuid, text),
  public.check_in_participant(uuid, uuid), public.complete_match(uuid, uuid, text),
  public.check_points_lead(uuid), public.decide_on_time(uuid)
  to authenticated;
-- place_in_match is internal only.
revoke execute on function public.place_in_match(uuid, smallint, uuid) from authenticated;

-- Live scoreboards
alter publication supabase_realtime add table public.matches, public.match_scores, public.kata_performances;

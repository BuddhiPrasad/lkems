-- Live scoring helpers.

-- Clients compare their clock to the server's so every scoreboard shows the same match time.
create or replace function public.server_now() returns timestamptz
language sql stable set search_path = '' as $$ select now() $$;
grant execute on function public.server_now() to anon, authenticated;

-- Referees can't edit events, so starting the first match moves the event to "ongoing" here.
create or replace function public.mark_event_ongoing() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'ongoing' and old.status is distinct from 'ongoing' then
    update public.events set status = 'ongoing' where id = new.event_id and status in ('pending', 'paused');
  end if;
  return new;
end $$;
revoke execute on function public.mark_event_ongoing() from public, anon, authenticated;

create trigger mark_event_ongoing after update of status on public.matches
  for each row execute function public.mark_event_ongoing();

-- Same for kata: the first judged performance starts the event, and the event is complete
-- once every performance in its last round is judged.
create or replace function public.kata_event_progress() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_last uuid;
begin
  if new.status = 'completed' then
    update public.events set status = 'ongoing' where id = new.event_id and status in ('pending', 'paused');
    select d.id into v_last from public.draws d
     where d.event_id = new.event_id
     order by (d.role = 'super_8') desc, d.created_at desc limit 1;
    if v_last = new.draw_id and not exists (
      select 1 from public.kata_performances k where k.draw_id = v_last and k.status <> 'completed'
    ) and (select role from public.draws where id = v_last) = 'super_8' then
      update public.events set status = 'complete' where id = new.event_id;
    end if;
  end if;
  return new;
end $$;
revoke execute on function public.kata_event_progress() from public, anon, authenticated;

create trigger kata_event_progress after insert or update of status on public.kata_performances
  for each row execute function public.kata_event_progress();

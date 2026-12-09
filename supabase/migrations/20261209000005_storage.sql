-- Storage buckets and access rules.
--   logos            public read. tournaments/<tournament_id>/..., associations/<association_id>/...
--   medical-reports  private.     <participant_id>/...
--   documents        private.     requests/<request_id>/...

insert into storage.buckets (id, name, public) values
  ('logos', 'logos', true),
  ('medical-reports', 'medical-reports', false),
  ('documents', 'documents', false)
on conflict (id) do nothing;

create or replace function public.can_access_participant(p_participant uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.tournament_participants p
    where p.id = p_participant
      and (p.student_id in (select public.my_student_ids())
           or public.can_enter_for_dojo(p.dojo_id)
           or public.can_manage_tournament(p.tournament_id))
  )
$$;

create or replace function public.can_access_request(p_request uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_platform_admin() or exists (
    select 1 from public.tournament_requests r
    where r.id = p_request
      and (r.association_id in (select public.my_association_ids())
           or r.event_organizer_id in (select public.my_event_organizer_ids()))
  )
$$;

-- Safe uuid cast for folder names (a bad path must deny, not error).
create or replace function public.try_uuid(v text) returns uuid
language plpgsql immutable as $$
begin
  return v::uuid;
exception when others then
  return null;
end $$;

create or replace function public.can_write_logo(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select case (storage.foldername(p_name))[1]
    when 'tournaments' then public.can_manage_tournament(public.try_uuid((storage.foldername(p_name))[2]))
    when 'associations' then public.can_manage_association(public.try_uuid((storage.foldername(p_name))[2]))
    else public.is_platform_admin()
  end
$$;

create policy logos_read on storage.objects for select using (bucket_id = 'logos');
create policy logos_insert on storage.objects for insert to authenticated with check (bucket_id = 'logos' and public.can_write_logo(name));
create policy logos_update on storage.objects for update to authenticated using (bucket_id = 'logos' and public.can_write_logo(name));
create policy logos_delete on storage.objects for delete to authenticated using (bucket_id = 'logos' and public.can_write_logo(name));

create policy medical_read on storage.objects for select to authenticated using (
  bucket_id = 'medical-reports' and public.can_access_participant(public.try_uuid((storage.foldername(name))[1]))
);
create policy medical_insert on storage.objects for insert to authenticated with check (
  bucket_id = 'medical-reports' and public.can_access_participant(public.try_uuid((storage.foldername(name))[1]))
);
create policy medical_delete on storage.objects for delete to authenticated using (
  bucket_id = 'medical-reports' and public.can_access_participant(public.try_uuid((storage.foldername(name))[1]))
);

create policy documents_read on storage.objects for select to authenticated using (
  bucket_id = 'documents' and (storage.foldername(name))[1] = 'requests'
  and public.can_access_request(public.try_uuid((storage.foldername(name))[2]))
);
create policy documents_insert on storage.objects for insert to authenticated with check (
  bucket_id = 'documents' and (storage.foldername(name))[1] = 'requests'
  and public.can_access_request(public.try_uuid((storage.foldername(name))[2]))
);

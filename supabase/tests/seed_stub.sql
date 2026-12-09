-- Extra auth columns that the test-data seed writes (present on real Supabase).
alter table auth.users add column instance_id uuid, add column aud text, add column role text,
  add column encrypted_password text, add column email_confirmed_at timestamptz,
  add column created_at timestamptz, add column updated_at timestamptz,
  add column confirmation_token text, add column recovery_token text,
  add column email_change_token_new text, add column email_change text;
create table auth.identities (id uuid primary key default gen_random_uuid(), provider_id text not null,
  user_id uuid not null references auth.users on delete cascade, identity_data jsonb not null, provider text not null,
  created_at timestamptz, updated_at timestamptz);

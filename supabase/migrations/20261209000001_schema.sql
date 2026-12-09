-- LKEMS core schema
-- Replaces the Bubble app `zyntera0`. See docs/ARCHITECTURE.md for the mapping.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Enums (Bubble option sets)
-- ---------------------------------------------------------------------------
create type public.account_type as enum (
  'super_admin', 'admin_staff', 'association', 'dojo', 'coach',
  'event_organizer', 'event_organizer_staff', 'referee', 'student', 'parent'
);

create type public.staff_power as enum (
  'create_branch', 'update_branch', 'delete_branch',
  'add_staff', 'update_staff', 'delete_staff',
  'mark_attendance', 'issue_certificates'
);

create type public.approval_status as enum ('draft', 'waiting_for_approval', 'approved', 'denied');
create type public.request_type as enum ('in_association', 'all_island');
create type public.coach_type as enum ('training', 'assistant', 'junior', 'senior');
create type public.organization_type as enum ('type_1', 'type_2');
create type public.event_kind as enum ('kumite', 'kata');
create type public.event_status as enum ('pending', 'ongoing', 'paused', 'complete');
create type public.match_status as enum ('pending', 'ongoing', 'completed');
create type public.draw_type as enum ('single_elimination', 'single_elimination_repechage', 'double_elimination', 'round_robin');
create type public.draw_state as enum ('not_started', 'started', 'ended');
create type public.draw_role as enum ('main', 'loser', 'repechage_1', 'repechage_2', 'super_8');
create type public.foul as enum ('C', 'K', 'HC', 'H');
create type public.review_status as enum ('pending', 'approved', 'denied');
create type public.payment_type as enum ('student_fee', 'coach_payment', 'association_payment', 'ticket_purchase', 'subscription');
create type public.payment_status as enum ('pending', 'paid', 'failed', 'refunded');
create type public.billing_cycle as enum ('monthly', 'yearly');
create type public.meeting_status as enum ('scheduled', 'ongoing', 'complete', 'cancelled');
create type public.gender as enum ('male', 'female');
create type public.notification_type as enum ('announcement', 'system');
create type public.recipient_group as enum ('all_coaches', 'all_dojos', 'all_coaches_and_dojos', 'all_students', 'custom');

-- ---------------------------------------------------------------------------
-- Lookup tables (editable reference data)
-- ---------------------------------------------------------------------------
create table public.belts (
  id smallint primary key,
  name text not null unique,
  kyu smallint,                 -- null for black belt
  color_hex text not null,
  sort_order smallint not null unique  -- low = beginner
);

create table public.dan_levels (
  id smallint primary key,      -- 1..10
  name text not null unique,
  japanese_name text
);

create table public.strike_types (
  id smallint primary key,
  name text not null unique,
  marks smallint not null check (marks between 1 and 3)
);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- People and organisation tree
-- ---------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text,
  first_name text,
  last_name text,
  full_name text generated always as (trim(coalesce(first_name, '') || ' ' || coalesce(last_name, ''))) stored,
  contact_no text,
  address text,
  profile_pic text,
  role public.account_type not null default 'student',
  staff_powers public.staff_power[] not null default '{}',
  certifications text[] not null default '{}',
  is_blocked boolean not null default false,
  is_deleted boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.subscription_plans (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  monthly_price_lkr numeric(12,2) not null default 0,
  yearly_price_lkr numeric(12,2) not null default 0,
  yearly_discount_pct numeric(5,2) not null default 0,
  dojo_limit int,
  student_limit int,
  in_association_tournament_limit int,
  all_island_tournament_limit int,
  features text[] not null default '{}',
  is_deleted boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.associations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles (id) on delete set null,
  name text not null,
  email text,
  contact_no text,
  address text,
  logo text,
  registration_no text,
  subscription_plan_id uuid references public.subscription_plans (id),
  is_blocked boolean not null default false,
  is_deleted boolean not null default false,
  created_by uuid references public.profiles (id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.dojos (
  id uuid primary key default gen_random_uuid(),
  association_id uuid not null references public.associations (id),
  user_id uuid references public.profiles (id) on delete set null,
  name text not null,
  email text,
  contact_no text,
  address text,
  is_dojo boolean not null default true,          -- false = school
  coach_paid_by_association boolean not null default false,
  is_deleted boolean not null default false,
  created_by uuid references public.profiles (id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.coaches (
  id uuid primary key default gen_random_uuid(),
  association_id uuid not null references public.associations (id),
  home_dojo_id uuid references public.dojos (id),
  user_id uuid references public.profiles (id) on delete set null,
  first_name text not null,
  last_name text,
  email text,
  contact_no text,
  coach_type public.coach_type not null default 'training',
  belt_id smallint references public.belts (id),
  dan_level_id smallint references public.dan_levels (id),
  is_deleted boolean not null default false,
  created_by uuid references public.profiles (id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.coach_dojos (
  coach_id uuid not null references public.coaches (id) on delete cascade,
  dojo_id uuid not null references public.dojos (id) on delete cascade,
  primary key (coach_id, dojo_id)
);

create table public.class_sessions (
  id uuid primary key default gen_random_uuid(),
  dojo_id uuid not null references public.dojos (id),
  coach_id uuid references public.coaches (id),
  name text,
  day_of_week smallint not null check (day_of_week between 0 and 6),  -- 0 = Sunday
  start_time time not null check (extract(minute from start_time) in (0, 30) and start_time between '06:00' and '20:00'),
  end_time time not null check (extract(minute from end_time) in (0, 30) and end_time between '06:00' and '20:00'),
  is_deleted boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_time > start_time)
);

create table public.students (
  id uuid primary key default gen_random_uuid(),
  dojo_id uuid not null references public.dojos (id),
  coach_id uuid references public.coaches (id),
  session_id uuid references public.class_sessions (id) on delete set null,
  user_id uuid references public.profiles (id) on delete set null,
  first_name text not null,
  last_name text,
  email text,
  contact_no text,
  address text,
  gender public.gender,
  date_of_birth date,
  weight_kg numeric(5,2),
  belt_id smallint references public.belts (id),
  dan_level_id smallint references public.dan_levels (id),
  qr_token uuid not null default gen_random_uuid() unique,
  profile_pic text,
  is_deleted boolean not null default false,
  created_by uuid references public.profiles (id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Parent / guardian accounts that can act for a student in the mobile app.
create table public.student_guardians (
  student_id uuid not null references public.students (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  relationship text,
  primary key (student_id, user_id)
);

create table public.class_session_students (
  session_id uuid not null references public.class_sessions (id) on delete cascade,
  student_id uuid not null references public.students (id) on delete cascade,
  primary key (session_id, student_id)
);

create table public.event_organizers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles (id) on delete set null,
  organization_name text not null,
  organization_type public.organization_type,
  contact_person text,
  position text,
  email text,
  contact_no text,
  address text,
  association_reg_no text,
  is_blocked boolean not null default false,
  is_deleted boolean not null default false,
  created_by uuid references public.profiles (id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.event_organizer_staff (
  event_organizer_id uuid not null references public.event_organizers (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  powers public.staff_power[] not null default '{}',
  primary key (event_organizer_id, user_id)
);

-- Referee Council (Bubble `mat_crew`). user_id links a referee who signs in to score.
create table public.referees (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles (id) on delete set null,
  first_name text not null,
  last_name text,
  email text,
  contact_no text,
  address text,
  is_deleted boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Tournaments
-- ---------------------------------------------------------------------------
create table public.tournament_requests (
  id uuid primary key default gen_random_uuid(),
  association_id uuid references public.associations (id),
  event_organizer_id uuid references public.event_organizers (id),
  name text not null,
  description text,
  request_type public.request_type not null,
  preferred_start date,
  preferred_end date,
  location text,
  status public.approval_status not null default 'draft',
  deny_reason text,
  files text[] not null default '{}',
  tournament_id uuid,
  created_by uuid references public.profiles (id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (num_nonnulls(association_id, event_organizer_id) = 1)
);

create table public.tournaments (
  id uuid primary key default gen_random_uuid(),
  code text unique default upper(substr(md5(gen_random_uuid()::text), 1, 8)),
  name text not null,
  logo text,
  location text,
  request_type public.request_type not null default 'all_island',
  status public.approval_status not null default 'draft',
  is_published boolean not null default false,
  deny_reason text,
  starts_at timestamptz,
  ends_at timestamptz,
  day_start time,
  day_end time,
  assign_deadline timestamptz,
  medical_deadline timestamptz,
  payment_deadline timestamptz,
  final_due timestamptz,
  ticket_price_lkr numeric(12,2) not null default 0,
  draw_type public.draw_type not null default 'single_elimination',
  draw_state public.draw_state not null default 'not_started',
  wizard_step smallint not null default 1,
  is_completed boolean not null default false,
  association_id uuid references public.associations (id),
  event_organizer_id uuid references public.event_organizers (id),
  request_id uuid references public.tournament_requests (id),
  is_deleted boolean not null default false,
  created_by uuid references public.profiles (id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_at is null or starts_at is null or ends_at >= starts_at)
);

alter table public.tournament_requests
  add constraint tournament_requests_tournament_fk foreign key (tournament_id) references public.tournaments (id);

create table public.tournament_staff (
  tournament_id uuid not null references public.tournaments (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  powers public.staff_power[] not null default '{}',
  primary key (tournament_id, user_id)
);

create table public.mats (
  id uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references public.tournaments (id) on delete cascade,
  name text not null,
  manager_referee_id uuid references public.referees (id),
  third_umpire_referee_id uuid references public.referees (id),
  sort_order smallint not null default 0,
  created_at timestamptz not null default now(),
  unique (tournament_id, name)
);

create table public.mat_referees (
  mat_id uuid not null references public.mats (id) on delete cascade,
  referee_id uuid not null references public.referees (id),
  primary key (mat_id, referee_id)
);

create table public.events (
  id uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references public.tournaments (id) on delete cascade,
  kind public.event_kind not null,
  is_solo boolean not null default true,
  name text not null,
  gender public.gender,                 -- null = mixed
  age_from smallint,
  age_to smallint,
  belt_from_id smallint references public.belts (id),
  belt_to_id smallint references public.belts (id),
  merge_levels boolean not null default false,
  weight_from numeric(5,2),
  weight_to numeric(5,2),
  team_size smallint,                   -- team events only
  time_per_fight_sec int,
  time_whole_event_min int,
  mat_id uuid references public.mats (id) on delete set null,
  draw_type public.draw_type,           -- null = tournament default
  status public.event_status not null default 'pending',
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (age_to is null or age_from is null or age_to >= age_from),
  check (weight_to is null or weight_from is null or weight_to >= weight_from),
  check (kind = 'kumite' or (weight_from is null and weight_to is null)),
  check (is_solo or team_size is not null)
);

-- One row per student per tournament (Bubble `Tournament Attendance`).
create table public.tournament_participants (
  id uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references public.tournaments (id) on delete cascade,
  student_id uuid not null references public.students (id),
  dojo_id uuid not null references public.dojos (id),
  medical_reports text[] not null default '{}',
  medical_status public.review_status not null default 'pending',
  medical_note text,
  payment_status public.payment_status not null default 'pending',
  paid_at timestamptz,
  is_attended boolean not null default false,
  attended_at timestamptz,
  qr_token uuid not null default gen_random_uuid() unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tournament_id, student_id)
);

create table public.teams (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events (id) on delete cascade,
  dojo_id uuid not null references public.dojos (id),
  name text not null,
  created_at timestamptz not null default now()
);

create table public.team_members (
  team_id uuid not null references public.teams (id) on delete cascade,
  student_id uuid not null references public.students (id),
  primary key (team_id, student_id)
);

-- Bubble `Student Join Event`: one entry per competitor (student or team) per event.
create table public.event_entries (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events (id) on delete cascade,
  tournament_id uuid not null references public.tournaments (id) on delete cascade,
  student_id uuid references public.students (id),
  team_id uuid references public.teams (id) on delete cascade,
  participant_id uuid references public.tournament_participants (id) on delete cascade,
  dojo_id uuid not null references public.dojos (id),
  coach_id uuid references public.coaches (id),
  approval_status public.review_status not null default 'pending',
  is_paid boolean not null default false,
  is_attended boolean not null default false,
  seed smallint,
  rr_total int not null default 0,
  created_by uuid references public.profiles (id) default auth.uid(),
  created_at timestamptz not null default now(),
  check (num_nonnulls(student_id, team_id) = 1),
  unique (event_id, student_id),
  unique (event_id, team_id)
);

create table public.tournament_checkin_log (
  id bigint generated always as identity primary key,
  tournament_id uuid not null references public.tournaments (id) on delete cascade,
  participant_id uuid references public.tournament_participants (id) on delete cascade,
  result text not null,  -- 'checked_in' | 'already_checked_in' | 'not_found' | 'not_paid'
  scanned_by uuid references public.profiles (id) default auth.uid(),
  scanned_at timestamptz not null default now()
);

create table public.draws (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events (id) on delete cascade,
  tournament_id uuid not null references public.tournaments (id) on delete cascade,
  draw_type public.draw_type not null,
  role public.draw_role not null default 'main',
  parent_draw_id uuid references public.draws (id) on delete cascade,
  no_rounds smallint not null,
  matches_per_round smallint[] not null default '{}',
  round_names text[] not null default '{}',
  byes smallint not null default 0,
  created_at timestamptz not null default now()
);

create table public.rounds (
  id uuid primary key default gen_random_uuid(),
  draw_id uuid not null references public.draws (id) on delete cascade,
  round_number smallint not null,
  name text not null,
  short_name text,
  unique (draw_id, round_number)
);

create table public.matches (
  id uuid primary key default gen_random_uuid(),
  draw_id uuid not null references public.draws (id) on delete cascade,
  round_id uuid not null references public.rounds (id) on delete cascade,
  event_id uuid not null references public.events (id) on delete cascade,
  match_index smallint not null,
  feed_to_match_id uuid references public.matches (id),
  feed_to_slot smallint check (feed_to_slot in (1, 2)),
  loser_to_match_id uuid references public.matches (id),
  loser_to_slot smallint check (loser_to_slot in (1, 2)),
  parent_match_id uuid references public.matches (id) on delete cascade,  -- team bouts
  player1_entry_id uuid references public.event_entries (id),
  player2_entry_id uuid references public.event_entries (id),
  winner_entry_id uuid references public.event_entries (id),
  senshu_entry_id uuid references public.event_entries (id),
  p1_score smallint not null default 0,
  p2_score smallint not null default 0,
  p1_fouls public.foul[] not null default '{}',
  p2_fouls public.foul[] not null default '{}',
  team1_points smallint not null default 0,
  team2_points smallint not null default 0,
  is_bye boolean not null default false,
  decided_by text,  -- 'points_lead' | 'time_up' | 'senshu' | 'referee' | 'bye' | 'disqualification'
  status public.match_status not null default 'pending',
  -- match clock, stored so every scoreboard shows the same time
  clock_duration_ms int,
  clock_remaining_ms int,
  clock_started_at timestamptz,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (draw_id, round_id, match_index)
);

create table public.match_scores (
  id bigint generated always as identity primary key,
  match_id uuid not null references public.matches (id) on delete cascade,
  entry_id uuid not null references public.event_entries (id),
  strike_type_id smallint references public.strike_types (id),
  marks smallint not null check (marks between -3 and 3 and marks <> 0),
  created_by uuid references public.profiles (id) default auth.uid(),
  created_at timestamptz not null default now()
);

create table public.kata_performances (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events (id) on delete cascade,
  draw_id uuid references public.draws (id) on delete cascade,
  entry_id uuid not null references public.event_entries (id) on delete cascade,
  round_name text not null default 'Round 1',
  performance_no smallint not null,
  judge1 numeric(4,1), judge2 numeric(4,1), judge3 numeric(4,1), judge4 numeric(4,1), judge5 numeric(4,1),
  highest numeric(4,1),
  lowest numeric(4,1),
  total numeric(5,1),
  is_disqualified boolean not null default false,
  status public.match_status not null default 'pending',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (event_id, round_name, entry_id)
);

-- ---------------------------------------------------------------------------
-- Dojo operations
-- ---------------------------------------------------------------------------
create table public.class_meetings (
  id uuid primary key default gen_random_uuid(),
  dojo_id uuid not null references public.dojos (id),
  session_id uuid references public.class_sessions (id) on delete set null,
  coach_id uuid references public.coaches (id),
  meeting_date date not null,
  start_time time,
  end_time time,
  status public.meeting_status not null default 'scheduled',
  created_by uuid references public.profiles (id) default auth.uid(),
  created_at timestamptz not null default now()
);

create table public.class_attendance (
  id uuid primary key default gen_random_uuid(),
  meeting_id uuid not null references public.class_meetings (id) on delete cascade,
  student_id uuid not null references public.students (id),
  attended boolean not null default false,
  attended_at timestamptz,
  marked_by uuid references public.profiles (id),
  unique (meeting_id, student_id)
);

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  type public.payment_type not null,
  status public.payment_status not null default 'pending',
  amount_lkr numeric(12,2) not null check (amount_lkr >= 0),
  description text,
  order_id text unique,
  gateway_payment_id text,
  paid_at timestamptz,
  proof_image text,
  association_id uuid references public.associations (id),
  dojo_id uuid references public.dojos (id),
  coach_id uuid references public.coaches (id),
  student_id uuid references public.students (id),
  tournament_id uuid references public.tournaments (id),
  participant_id uuid references public.tournament_participants (id),
  subscription_cycle_id uuid,
  created_by uuid references public.profiles (id) default auth.uid(),
  created_at timestamptz not null default now()
);

create table public.gradings (
  id uuid primary key default gen_random_uuid(),
  association_id uuid not null references public.associations (id),
  title text,
  grading_date date not null,
  location text,
  time_from time,
  time_to time,
  created_at timestamptz not null default now()
);

create table public.grading_nominees (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students (id),
  dojo_id uuid not null references public.dojos (id),
  current_belt_id smallint references public.belts (id),
  promotion_belt_id smallint not null references public.belts (id),
  status text not null default 'nominated',  -- nominated | scheduled | passed | failed
  grading_id uuid references public.gradings (id) on delete set null,
  created_by uuid references public.profiles (id) default auth.uid(),
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Subscriptions, notifications, devices
-- ---------------------------------------------------------------------------
create table public.association_subscriptions (
  id uuid primary key default gen_random_uuid(),
  association_id uuid not null references public.associations (id),
  plan_id uuid not null references public.subscription_plans (id),
  billing_cycle public.billing_cycle not null,
  discount_pct numeric(5,2) not null default 0,
  total_lkr numeric(12,2) not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.subscription_cycles (
  id uuid primary key default gen_random_uuid(),
  subscription_id uuid not null references public.association_subscriptions (id) on delete cascade,
  association_id uuid not null references public.associations (id),
  period_start date not null,
  period_end date not null,
  amount_lkr numeric(12,2) not null,
  is_paid boolean not null default false,
  paid_at timestamptz
);

alter table public.payments
  add constraint payments_subscription_cycle_fk foreign key (subscription_cycle_id) references public.subscription_cycles (id);

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  type public.notification_type not null default 'announcement',
  headline text not null,
  content text,
  recipient_group public.recipient_group not null default 'custom',
  association_id uuid references public.associations (id),
  created_by uuid references public.profiles (id) default auth.uid(),
  created_at timestamptz not null default now()
);

create table public.notification_recipients (
  notification_id uuid not null references public.notifications (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  read_at timestamptz,
  primary key (notification_id, user_id)
);

create table public.devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  platform text not null,
  push_token text not null unique,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Indexes on foreign keys used by RLS and lists
-- ---------------------------------------------------------------------------
create index on public.associations (user_id);
create index on public.dojos (association_id);
create index on public.dojos (user_id);
create index on public.coaches (association_id);
create index on public.coaches (home_dojo_id);
create index on public.coaches (user_id);
create index on public.coach_dojos (dojo_id);
create index on public.students (dojo_id);
create index on public.students (coach_id);
create index on public.students (user_id);
create index on public.student_guardians (user_id);
create index on public.event_organizers (user_id);
create index on public.event_organizer_staff (user_id);
create index on public.referees (user_id);
create index on public.tournament_requests (association_id);
create index on public.tournament_requests (event_organizer_id);
create index on public.tournaments (association_id);
create index on public.tournaments (event_organizer_id);
create index on public.tournament_staff (user_id);
create index on public.mats (tournament_id);
create index on public.events (tournament_id);
create index on public.events (mat_id);
create index on public.tournament_participants (student_id);
create index on public.tournament_participants (dojo_id);
create index on public.event_entries (event_id);
create index on public.event_entries (tournament_id);
create index on public.event_entries (student_id);
create index on public.event_entries (dojo_id);
create index on public.draws (event_id);
create index on public.matches (event_id);
create index on public.matches (draw_id);
create index on public.match_scores (match_id);
create index on public.kata_performances (event_id);
create index on public.class_meetings (dojo_id);
create index on public.class_attendance (student_id);
create index on public.payments (association_id);
create index on public.payments (dojo_id);
create index on public.payments (student_id);
create index on public.payments (tournament_id);
create index on public.grading_nominees (dojo_id);
create index on public.notification_recipients (user_id);

-- updated_at triggers
do $$
declare t text;
begin
  foreach t in array array['profiles','subscription_plans','associations','dojos','coaches','class_sessions',
    'students','event_organizers','referees','tournament_requests','tournaments','events',
    'tournament_participants','kata_performances']
  loop
    execute format('create trigger set_updated_at before update on public.%I for each row execute function public.set_updated_at()', t);
  end loop;
end $$;

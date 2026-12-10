create table public.demo_sessions (
  id uuid primary key default gen_random_uuid(),
  operator_id uuid not null references auth.users(id) on delete cascade,
  access_state text not null default 'active' check (access_state in ('active', 'locked')),
  recovery_status text not null default 'not_started' check (recovery_status in ('not_started', 'restoring', 'verified', 'failed')),
  created_at timestamptz not null default now(),
  locked_at timestamptz,
  constraint locked_state_has_time check (access_state <> 'locked' or locked_at is not null)
);

create table public.demo_files (
  session_id uuid primary key references public.demo_sessions(id) on delete cascade,
  bucket_id text not null check (bucket_id = 'honeyrow-demo'),
  object_path text not null check (object_path like 'sessions/%/support-policy.txt'),
  original_version_id text,
  expected_original_sha256 text not null,
  updated_at timestamptz not null default now()
);

create table public.demo_incidents (
  session_id uuid primary key references public.demo_sessions(id) on delete cascade,
  trap_name text not null check (trap_name = 'admin_audit'),
  triggered_at timestamptz not null default now(),
  recovery_status text not null default 'not_started' check (recovery_status in ('not_started', 'restoring', 'verified', 'failed')),
  safe_error text
);

create table public.demo_events (
  id bigint generated always as identity primary key,
  session_id uuid not null references public.demo_sessions(id) on delete cascade,
  event_type text not null check (event_type in ('session_created', 'ticket_read', 'file_read', 'file_overwritten', 'trap_triggered', 'session_locked', 'follow_up_blocked', 'recovery_started', 'recovery_verified', 'recovery_failed', 'session_reset')),
  outcome text not null check (outcome in ('success', 'blocked', 'failed', 'info')),
  safe_message text not null check (length(safe_message) <= 300),
  created_at timestamptz not null default now()
);

create index demo_events_session_order on public.demo_events(session_id, created_at, id);
create index demo_sessions_operator_created on public.demo_sessions(operator_id, created_at desc);

alter table public.demo_sessions enable row level security;
alter table public.demo_files enable row level security;
alter table public.demo_incidents enable row level security;
alter table public.demo_events enable row level security;

revoke all on public.demo_sessions, public.demo_files, public.demo_incidents, public.demo_events from anon, authenticated;
grant all on public.demo_sessions, public.demo_files, public.demo_incidents, public.demo_events to service_role;
grant usage, select on sequence public.demo_events_id_seq to service_role;

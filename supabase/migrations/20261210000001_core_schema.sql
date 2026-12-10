-- GDB Command Center — core schema (Phase 0/1)
-- Build plan refs: section 5.1–5.3, REQ-ARCH-3/4, REQ-ADM-1/3.
-- All timestamps are timestamptz (UTC); the UI displays America/Edmonton (REQ-ARCH-4).

create extension if not exists pgcrypto with schema extensions;

create type public.user_role    as enum ('owner', 'manager', 'employee');
create type public.bot_state    as enum ('draft', 'tested', 'live', 'paused');
create type public.task_status  as enum ('complete', 'in_progress', 'review', 'blocked', 'overdue');
create type public.step_status  as enum ('pending', 'in_progress', 'completed', 'missing', 'blocked', 'failed');
create type public.review_status as enum ('pending', 'reviewed', 'held', 'approved');

-- ---------------------------------------------------------------------------
-- People and businesses
-- ---------------------------------------------------------------------------
create table public.businesses (
  id   uuid primary key default gen_random_uuid(),
  name text not null unique,
  slug text not null unique
);

create table public.profiles (
  id            uuid primary key references auth.users(id) on delete cascade,
  full_name     text not null,
  email         text,
  teams_user_id text,
  see_revenue   boolean not null default false, -- REQ-RLS-4 / REQ-KPI-2
  created_at    timestamptz not null default now()
);

create table public.memberships (
  user_id      uuid not null references public.profiles(id) on delete cascade,
  business_id  uuid not null references public.businesses(id) on delete cascade,
  role         public.user_role not null,
  can_view_ops boolean not null default false, -- REQ-RLS-3: employee snow/billing access per business
  primary key (user_id, business_id)
);

-- Create a profile automatically for every new auth user.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, full_name, email)
  values (new.id, coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email, '@', 1)), new.email)
  on conflict (id) do nothing;
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Workflows and templates (config-driven, REQ-ADM-1)
-- ---------------------------------------------------------------------------
create table public.workflows (
  key      text primary key,          -- e.g. estimate_v1
  name     text not null,
  template text not null              -- template key
);

create table public.workflow_steps (
  workflow_key           text not null references public.workflows(key) on delete cascade,
  step_key               text not null,
  step_index             int  not null,
  name                   text not null,
  max_minutes_after_prev int,          -- missed-step timer (null = no timer)
  required_evidence      text,         -- e.g. file_receipt
  primary key (workflow_key, step_key),
  unique (workflow_key, step_index)
);

create table public.bot_templates (
  key           text primary key,      -- estimator | snowbot | billing | sales | custom
  name          text not null,
  workflow_key  text references public.workflows(key),
  module        text,                  -- snow | billing | sales | null (REQ-CC-6)
  public_prefix text not null,         -- bot_est_01 → "est"
  source_label  text not null,         -- shown as "Source" on the roster
  test_summary  text not null,         -- text of the onboarding test event
  sort_order    int not null default 0
);

-- ---------------------------------------------------------------------------
-- Bots, keys, tasks, steps, events, alerts
-- ---------------------------------------------------------------------------
create table public.bots (
  id            uuid primary key default gen_random_uuid(),
  public_id     text not null unique,  -- bot_est_01
  name          text not null,
  template      text not null references public.bot_templates(key),
  business_id   uuid not null references public.businesses(id),
  owner_id      uuid not null references public.profiles(id),
  workflow_key  text references public.workflows(key),
  schedule      jsonb not null default '{"times": []}'::jsonb, -- {"times":["10:00","16:00"]} America/Edmonton, or {"times":[],"label":"On each update"}
  method        text not null default 'webhook' check (method in ('webhook', 'export', 'manual', 'example')),
  state         public.bot_state not null default 'draft',
  key_prefix    text,                  -- for display only; hashes live in bot_keys
  dispatch_url  text,                  -- optional Grok Bot routine webhook (task dispatch, section 8.1)
  last_seen_at  timestamptz,
  overdue_since timestamptz,           -- set by the stale-bot rule (REQ-CC-4)
  test_event_at timestamptz,           -- REQ-ADM-2: must be set before going Live
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index bots_business_idx on public.bots(business_id);
create index bots_owner_idx on public.bots(owner_id);

create table public.bot_members (
  bot_id  uuid not null references public.bots(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  primary key (bot_id, user_id)
);

-- Hashed keys (REQ-ADM-3). No policy for authenticated users: only the server (service role) reads this table.
create table public.bot_keys (
  id         uuid primary key default gen_random_uuid(),
  bot_id     uuid not null references public.bots(id) on delete cascade,
  key_hash   text not null unique,     -- sha256 hex of the full key
  key_prefix text not null,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);
create index bot_keys_bot_idx on public.bot_keys(bot_id);

create table public.tasks (
  id            uuid primary key default gen_random_uuid(),
  bot_id        uuid not null references public.bots(id) on delete cascade,
  business_id   uuid not null references public.businesses(id),
  task_ref      text not null,         -- EST-1042
  title         text,
  workflow_key  text references public.workflows(key),
  owner_id      uuid references public.profiles(id),
  status        public.task_status not null default 'in_progress',
  steps_done    int not null default 0,
  steps_total   int not null default 0,
  next_action   text,
  last_summary  text,
  source_url    text,
  is_test       boolean not null default false,
  due_at        timestamptz,
  snoozed_until timestamptz,
  snooze_reason text,
  last_event_at timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (bot_id, task_ref)
);
create index tasks_business_idx on public.tasks(business_id);
create index tasks_owner_idx on public.tasks(owner_id);

create table public.task_steps (
  task_id       uuid not null references public.tasks(id) on delete cascade,
  step_key      text not null,
  step_index    int  not null,
  name          text not null,
  status        public.step_status not null default 'pending',
  completed_at  timestamptz,
  last_event_at timestamptz,           -- REQ-API-8: older events never overwrite newer status
  source_url    text,
  primary key (task_id, step_key)
);

-- Append-only (REQ-ARCH-3)
create table public.events (
  id          bigserial primary key,
  event_id    text not null,
  bot_id      uuid not null references public.bots(id) on delete cascade,
  task_id     uuid references public.tasks(id) on delete set null,
  step_key    text,
  status      text not null,           -- completed | in_progress | missing | blocked | failed | review | heartbeat | test
  origin      text not null default 'bot' check (origin in ('bot', 'manual', 'system', 'example')),
  actor_user  uuid references public.profiles(id),
  summary     text,
  next_action text,
  source_url  text,
  occurred_at timestamptz not null,
  received_at timestamptz not null default now(),
  is_test     boolean not null default false,
  payload     jsonb not null,
  unique (bot_id, event_id)            -- dedupe retries (REQ-API-3)
);
create index events_task_idx on public.events(task_id, occurred_at);
create index events_bot_idx on public.events(bot_id, received_at desc);

create or replace function public.prevent_mutation() returns trigger
language plpgsql as $$
begin
  raise exception '% is append-only', tg_table_name;
end $$;

create trigger events_append_only before update or delete on public.events
  for each row execute function public.prevent_mutation();

create table public.alerts (
  id           uuid primary key default gen_random_uuid(),
  rule         text not null,          -- missed_step | stale_bot | blocked | review | ...
  bot_id       uuid references public.bots(id) on delete cascade,
  business_id  uuid not null references public.businesses(id),
  task_id      uuid references public.tasks(id) on delete cascade,
  step_key     text,
  recipient_id uuid references public.profiles(id),
  channel      text not null default 'teams',
  dedupe_key   text not null unique,   -- REQ-ALERT-1
  title        text not null,
  body         text,
  next_action  text,
  created_at   timestamptz not null default now(),
  sent_at      timestamptz,            -- null = not sent (preview only, REQ-ALERT-4)
  send_error   text,
  resolved_at  timestamptz,
  resolved_by  uuid references public.profiles(id)
);
create index alerts_open_idx on public.alerts(business_id) where resolved_at is null;

-- ---------------------------------------------------------------------------
-- Audit and settings
-- ---------------------------------------------------------------------------
create table public.audit_log (
  id          bigserial primary key,
  actor_user  uuid references public.profiles(id),
  action      text not null,           -- approve, review, edit, reassign, ...
  business_id uuid references public.businesses(id),
  item_type   text,
  item_id     text,
  detail      jsonb,
  created_at  timestamptz not null default now()
);

create trigger audit_log_append_only before update or delete on public.audit_log
  for each row execute function public.prevent_mutation();

create table public.settings (
  key   text primary key,
  value jsonb not null
);

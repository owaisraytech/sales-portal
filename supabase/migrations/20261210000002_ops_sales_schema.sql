-- Snow operations, billing review (section 4.3) and Sales Engine (sections 4.4–4.6)

-- ---------------------------------------------------------------------------
-- Snow and billing
-- ---------------------------------------------------------------------------
create table public.import_batches (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  kind        text not null check (kind in ('snow', 'billing', 'snapshot')),
  file_name   text,
  uploaded_by uuid references public.profiles(id),
  row_count   int not null default 0,
  created_at  timestamptz not null default now()
);

create table public.properties (
  id                 uuid primary key default gen_random_uuid(),
  business_id        uuid not null references public.businesses(id),
  name               text not null,     -- workbook tab name
  account_id         uuid,              -- → accounts (set once accounts exist)
  workbook_ref       text,
  is_active_contract boolean not null default true,
  unique (business_id, name)
);

-- One row per report (REQ-SNOW-2): flagged rows are grouped by report number.
create table public.snow_reports (
  id            uuid primary key default gen_random_uuid(),
  business_id   uuid not null references public.businesses(id),
  property_id   uuid references public.properties(id),
  batch_id      uuid references public.import_batches(id) on delete set null,
  site          text not null,
  report_no     text not null,          -- #374
  service_date  date not null,
  crew          text,
  equipment     text,
  issues        text[] not null default '{}',
  source_row    text,                   -- workbook!sheet!row, or event:<event_id>
  review_status public.review_status not null default 'pending',
  assignee_id   uuid references public.profiles(id),
  reviewed_by   uuid references public.profiles(id),
  reviewed_at   timestamptz,
  note          text,
  created_at    timestamptz not null default now(),
  unique (business_id, report_no, service_date)
);

-- One row per property per month: the workbook's own total (or its error) — REQ-SNOW-4.
create table public.billing_months (
  id             uuid primary key default gen_random_uuid(),
  business_id    uuid not null references public.businesses(id),
  property_id    uuid not null references public.properties(id),
  batch_id       uuid references public.import_batches(id) on delete set null,
  period         date not null,         -- first day of month
  workbook_total numeric(14, 4),        -- unrounded workbook value; null when the workbook returned an error
  formula_error  text,                  -- '#VALUE!' → Check formula · Hold for review
  source_cell    text,                  -- e.g. Carriage Lanes / E19
  review_status  public.review_status not null default 'pending',
  reviewed_by    uuid references public.profiles(id),
  reviewed_at    timestamptz,
  note           text,
  unique (property_id, period)
);

create table public.billing_lines (
  id               uuid primary key default gen_random_uuid(),
  billing_month_id uuid not null references public.billing_months(id) on delete cascade,
  item             text not null,       -- Icemelt, Sand Box Refill, Sand Box Rental
  qty              numeric,
  rate             numeric(12, 4),
  amount           numeric(14, 4),
  charge_type      text not null default 'extra' check (charge_type in ('extra', 'base')),
  source_cell      text,
  line_order       int not null default 0
);

-- ---------------------------------------------------------------------------
-- Sales Engine
-- ---------------------------------------------------------------------------
create type public.lead_stage as enum (
  'new_lead', 'draft_approved', 'contacted', 'replied', 'meeting_booked',
  'proposal_sent', 'negotiation', 'won', 'lost'
);

create table public.accounts (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  name        text not null,           -- management company / developer
  kind        text not null default 'property_manager' check (kind in ('property_manager', 'developer', 'contractor', 'other')),
  website     text,
  is_customer boolean not null default false,
  is_fictional boolean not null default false, -- REQ-OUT-3: demo leads are fictional
  created_at  timestamptz not null default now()
);
create unique index accounts_business_name_uq on public.accounts(business_id, lower(name));

alter table public.properties
  add constraint properties_account_fk foreign key (account_id) references public.accounts(id);

create table public.contacts (
  id             uuid primary key default gen_random_uuid(),
  account_id     uuid not null references public.accounts(id) on delete cascade,
  full_name      text,
  title          text,
  email          text,
  phone          text,
  consent_basis  text not null default 'none' check (consent_basis in ('express', 'implied', 'none')), -- REQ-OUT-4 (CASL)
  do_not_contact boolean not null default false,
  opted_out_at   timestamptz,
  created_at     timestamptz not null default now()
);

create table public.leads (
  id                uuid primary key default gen_random_uuid(),
  business_id       uuid not null references public.businesses(id),
  account_id        uuid not null references public.accounts(id),
  contact_id        uuid references public.contacts(id),
  stage             public.lead_stage not null default 'new_lead',
  flags             text[] not null default '{}', -- follow_up_required | dormant | opted_out
  owner_id          uuid references public.profiles(id),
  owner_bot_id      uuid references public.bots(id),
  source            text,
  service           text,                -- maintenance | snow | both
  properties_count  int,
  lost_reason       text,
  stage_changed_at  timestamptz not null default now(),
  next_follow_up_at timestamptz,
  last_activity_at  timestamptz not null default now(),
  meeting_at        timestamptz,
  created_at        timestamptz not null default now()
);
create index leads_business_idx on public.leads(business_id);
create index leads_owner_idx on public.leads(owner_id);

-- Money fields live apart so RLS can hide them (REQ-RLS-4).
create table public.lead_values (
  lead_id         uuid primary key references public.leads(id) on delete cascade,
  business_id     uuid not null references public.businesses(id),
  estimated_value numeric(12, 2)
);

create table public.activities (
  id          uuid primary key default gen_random_uuid(),
  lead_id     uuid not null references public.leads(id) on delete cascade,
  type        text not null,           -- stage_change | email_sent | email_received | call | meeting_booked | note | draft_created | opt_out
  direction   text,                    -- outbound | inbound
  actor_user  uuid references public.profiles(id),
  actor_bot   uuid references public.bots(id),
  summary     text,
  occurred_at timestamptz not null default now(),
  details     jsonb
);
create index activities_lead_idx on public.activities(lead_id, occurred_at desc);

create table public.approvals (
  id               uuid primary key default gen_random_uuid(),
  business_id      uuid not null references public.businesses(id),
  item_type        text not null check (item_type in ('outreach_draft', 'follow_up', 'reactivation', 'proposal', 'billing_review')),
  lead_id          uuid references public.leads(id) on delete cascade,
  contact_id       uuid references public.contacts(id),
  sequence_step    int not null default 1,
  requested_by_bot uuid references public.bots(id),
  subject          text,
  content          text not null,
  decision         text not null default 'pending' check (decision in ('pending', 'approved', 'edited_approved', 'rejected', 'cancelled')),
  final_content    text,                 -- REQ-OUT-1: final approved text
  decided_by       uuid references public.profiles(id),
  decided_at       timestamptz,
  created_at       timestamptz not null default now()
);
create index approvals_pending_idx on public.approvals(business_id) where decision = 'pending';

create table public.emails (
  id               uuid primary key default gen_random_uuid(),
  lead_id          uuid not null references public.leads(id) on delete cascade,
  approval_id      uuid references public.approvals(id),
  thread_id        text,
  graph_message_id text unique,
  direction        text not null check (direction in ('outbound', 'inbound')),
  to_address       text,
  subject          text,
  body             text,
  delivery_status  text not null default 'queued', -- queued | sent | delivered | bounced | received
  simulated        boolean not null default true,  -- REQ-OUT-3: test inbox / simulated until go-live
  sent_at          timestamptz,
  replied_at       timestamptz,
  created_at       timestamptz not null default now()
);

create table public.proposals (
  id               uuid primary key default gen_random_uuid(),
  lead_id          uuid not null references public.leads(id) on delete cascade,
  business_id      uuid not null references public.businesses(id),
  estimate_task_id uuid references public.tasks(id),
  title            text,
  value            numeric(12, 2),
  status           text not null default 'draft' check (status in ('draft', 'sent', 'viewed', 'accepted', 'rejected', 'expired')),
  sharepoint_url   text,
  sent_at          timestamptz,
  viewed_at        timestamptz,
  decided_at       timestamptz,
  created_at       timestamptz not null default now()
);

create table public.deals (
  id             uuid primary key default gen_random_uuid(),
  lead_id        uuid not null references public.leads(id) on delete cascade,
  business_id    uuid not null references public.businesses(id),
  proposal_id    uuid references public.proposals(id),
  contract_value numeric(12, 2),
  service_type   text check (service_type in ('maintenance', 'snow', 'supply')),
  won_at         timestamptz not null default now()
);

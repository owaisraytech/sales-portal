-- Sales engine phase 1: Grok research bot, research runs and the Research inbox.
-- The bot never writes here directly: the portal's server calls xAI, checks the answer and stores it.

insert into public.bot_templates (key, name, workflow_key, module, public_prefix, source_label, test_summary, sort_order) values
  ('research', 'Prospect researcher', null, 'research', 'research', 'Grok web and X search', 'Research connection checked.', 6)
on conflict (key) do nothing;

-- One research run = one call to Grok with the research brief.
create table public.research_runs (
  id                 uuid primary key default gen_random_uuid(),
  business_id        uuid not null references public.businesses(id),
  bot_id             uuid references public.bots(id),
  trigger            text not null check (trigger in ('schedule', 'manual')),
  requested_by       uuid references public.profiles(id),
  status             text not null default 'running' check (status in ('running', 'done', 'failed')),
  model              text,
  brief              jsonb not null,
  found              int not null default 0,   -- prospects Grok returned
  kept               int not null default 0,   -- new prospects put in the inbox
  removed_duplicates int not null default 0,   -- already known (account, lead or earlier finding)
  removed_customers  int not null default 0,   -- existing customers or do-not-contact
  removed_no_source  int not null default 0,   -- no valid source link
  cost_usd           numeric(10,4),            -- from xAI usage.cost_in_usd_ticks
  usage              jsonb,
  error              text,
  started_at         timestamptz not null default now(),
  finished_at        timestamptz
);
create index research_runs_business_idx on public.research_runs(business_id, started_at desc);

-- One prospect found by the bot, waiting for a person to accept or reject it.
create table public.research_findings (
  id            uuid primary key default gen_random_uuid(),
  run_id        uuid not null references public.research_runs(id) on delete cascade,
  business_id   uuid not null references public.businesses(id),
  name          text not null,
  property_type text not null,
  organisation  text,                 -- management company / owner, if different from the property name
  address       text,
  city          text,
  website       text,
  domain        text,                 -- normalised host of website, for duplicate checks
  size_note     text,
  signals       text[] not null default '{}',
  fit_score     int not null check (fit_score between 0 and 100),
  fit_reasons   text[] not null default '{}',
  contacts      jsonb not null default '[]',  -- [{name, role, email, phone, source_url}]
  sources       text[] not null,
  status        text not null default 'new' check (status in ('new', 'accepted', 'rejected')),
  reject_reason text,
  reject_note   text,
  decided_by    uuid references public.profiles(id),
  decided_at    timestamptz,
  lead_id       uuid references public.leads(id),
  created_at    timestamptz not null default now(),
  constraint research_findings_has_source check (cardinality(sources) >= 1)
);
create index research_findings_inbox_idx on public.research_findings(business_id, status, fit_score desc);
create index research_findings_domain_idx on public.research_findings(business_id, domain);
create index research_findings_name_idx on public.research_findings(business_id, lower(name));
create index research_findings_lead_idx on public.research_findings(lead_id);

-- Read access: members of the business (owners, managers and the sales team). Writes go through the server only.
alter table public.research_runs enable row level security;
alter table public.research_findings enable row level security;
revoke all on public.research_runs, public.research_findings from anon;
revoke insert, update, delete, truncate on public.research_runs, public.research_findings from authenticated;
grant select on public.research_runs, public.research_findings to authenticated;
create policy research_runs_read on public.research_runs for select to authenticated using (public.is_member_of(business_id));
create policy research_findings_read on public.research_findings for select to authenticated using (public.is_member_of(business_id));

alter publication supabase_realtime add table public.research_runs, public.research_findings;

-- Default research brief (all values are starting assumptions, editable in Sales → Research inbox → Research brief).
insert into public.settings (key, value) values
  ('research_brief', '{
    "business_slug": "gdb",
    "nightly": true,
    "run_time": "02:00",
    "per_run": 10,
    "service": "Commercial snow clearing: plowing, sanding and ice control on seasonal contracts (November to April)",
    "area": "Edmonton, St. Albert and Sherwood Park, Alberta, Canada",
    "property_types": [
      "Property management companies with several commercial sites",
      "Retail plazas and strip malls",
      "Industrial and warehouse parks",
      "New commercial buildings opening this winter (recent building permits)",
      "Public snow-clearing tenders",
      "Medical and office buildings"
    ],
    "min_size": "",
    "instructions": ""
  }')
on conflict (key) do nothing;

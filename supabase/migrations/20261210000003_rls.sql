-- Row Level Security (section 5.4, REQ-RLS-1..5, REQ-ARCH-2)
--
-- Model: signed-in users READ through RLS. Every WRITE goes through server code
-- (route handlers) that checks permission with the helper functions below and then
-- writes with the service role. Authenticated users therefore get SELECT only, and
-- anon gets nothing. Bots never have a database login (REQ-RLS-5).

-- ---------------------------------------------------------------------------
-- Helper functions (security definer so policies don't recurse)
-- ---------------------------------------------------------------------------
create or replace function public.my_role(p_business uuid) returns public.user_role
language sql stable security definer set search_path = public as $$
  select role from memberships where user_id = auth.uid() and business_id = p_business
$$;

create or replace function public.is_member_of(p_business uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from memberships where user_id = auth.uid() and business_id = p_business)
$$;

-- Owner or manager of the business (REQ-RLS-1, REQ-RLS-2)
create or replace function public.is_manager_of(p_business uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from memberships where user_id = auth.uid() and business_id = p_business and role in ('owner', 'manager'))
$$;

create or replace function public.is_owner_of(p_business uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from memberships where user_id = auth.uid() and business_id = p_business and role = 'owner')
$$;

create or replace function public.is_owner_any() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from memberships where user_id = auth.uid() and role = 'owner')
$$;

-- REQ-RLS-3: employees see bots they own or are shared on; managers see their business.
create or replace function public.can_see_bot(p_bot uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from bots b
    where b.id = p_bot
      and (public.is_manager_of(b.business_id)
           or b.owner_id = auth.uid()
           or exists (select 1 from bot_members m where m.bot_id = b.id and m.user_id = auth.uid()))
  )
$$;

create or replace function public.can_see_task(p_task uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from tasks t
    where t.id = p_task
      and (public.is_manager_of(t.business_id) or t.owner_id = auth.uid() or public.can_see_bot(t.bot_id))
  )
$$;

-- REQ-RLS-3: snow/billing only if granted for that business.
create or replace function public.can_view_ops(p_business uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from memberships
    where user_id = auth.uid() and business_id = p_business
      and (role in ('owner', 'manager') or can_view_ops)
  )
$$;

-- REQ-RLS-4 / REQ-KPI-2: owners, or members granted see_revenue.
create or replace function public.can_see_revenue(p_business uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_owner_of(p_business)
      or (public.is_member_of(p_business)
          and exists (select 1 from profiles where id = auth.uid() and see_revenue))
$$;

create or replace function public.can_see_lead(p_lead uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from leads l
    where l.id = p_lead and (public.is_manager_of(l.business_id) or l.owner_id = auth.uid())
  )
$$;

create or replace function public.can_see_account(p_account uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from accounts a
    where a.id = p_account
      and (public.is_manager_of(a.business_id)
           or exists (select 1 from leads l where l.account_id = a.id and l.owner_id = auth.uid()))
  )
$$;

create or replace function public.shares_business(p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select p_user = auth.uid() or exists (
    select 1 from memberships mine
    join memberships theirs on theirs.business_id = mine.business_id
    where mine.user_id = auth.uid() and theirs.user_id = p_user
  )
$$;

-- ---------------------------------------------------------------------------
-- Grants: read-only for authenticated, nothing for anon
-- ---------------------------------------------------------------------------
revoke all on all tables in schema public from anon;
revoke insert, update, delete, truncate on all tables in schema public from authenticated;
grant select on all tables in schema public to authenticated;
revoke all on public.bot_keys from authenticated;

alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke insert, update, delete, truncate on tables from authenticated;

-- ---------------------------------------------------------------------------
-- Enable RLS everywhere
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'businesses','profiles','memberships','workflows','workflow_steps','bot_templates',
    'bots','bot_members','bot_keys','tasks','task_steps','events','alerts','audit_log','settings',
    'import_batches','properties','snow_reports','billing_months','billing_lines',
    'accounts','contacts','leads','lead_values','activities','approvals','emails','proposals','deals'
  ] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Select policies
-- ---------------------------------------------------------------------------
create policy businesses_read on public.businesses for select to authenticated using (public.is_member_of(id));
create policy profiles_read on public.profiles for select to authenticated using (public.shares_business(id));
create policy memberships_read on public.memberships for select to authenticated
  using (user_id = auth.uid() or public.is_manager_of(business_id));

create policy workflows_read on public.workflows for select to authenticated using (true);
create policy workflow_steps_read on public.workflow_steps for select to authenticated using (true);
create policy bot_templates_read on public.bot_templates for select to authenticated using (true);
create policy settings_read on public.settings for select to authenticated using (true);

create policy bots_read on public.bots for select to authenticated using (public.can_see_bot(id));
create policy bot_members_read on public.bot_members for select to authenticated using (public.can_see_bot(bot_id));
-- bot_keys: no policy → no rows for any signed-in user.

create policy tasks_read on public.tasks for select to authenticated
  using (public.is_manager_of(business_id) or owner_id = auth.uid() or public.can_see_bot(bot_id));
create policy task_steps_read on public.task_steps for select to authenticated using (public.can_see_task(task_id));
create policy events_read on public.events for select to authenticated using (public.can_see_bot(bot_id));
create policy alerts_read on public.alerts for select to authenticated
  using (recipient_id = auth.uid() or public.is_manager_of(business_id) or (bot_id is not null and public.can_see_bot(bot_id)));
create policy audit_read on public.audit_log for select to authenticated
  using (actor_user = auth.uid() or public.is_owner_any());

create policy import_batches_read on public.import_batches for select to authenticated using (public.can_view_ops(business_id));
create policy properties_read on public.properties for select to authenticated using (public.can_view_ops(business_id));
create policy snow_reports_read on public.snow_reports for select to authenticated
  using (public.can_view_ops(business_id) or assignee_id = auth.uid());
create policy billing_months_read on public.billing_months for select to authenticated using (public.can_view_ops(business_id));
create policy billing_lines_read on public.billing_lines for select to authenticated
  using (exists (select 1 from billing_months m where m.id = billing_month_id and public.can_view_ops(m.business_id)));

create policy accounts_read on public.accounts for select to authenticated using (public.can_see_account(id));
create policy contacts_read on public.contacts for select to authenticated using (public.can_see_account(account_id));
create policy leads_read on public.leads for select to authenticated
  using (public.is_manager_of(business_id) or owner_id = auth.uid());
create policy lead_values_read on public.lead_values for select to authenticated using (public.can_see_revenue(business_id));
create policy activities_read on public.activities for select to authenticated using (public.can_see_lead(lead_id));
create policy approvals_read on public.approvals for select to authenticated
  using (public.is_manager_of(business_id) or (lead_id is not null and public.can_see_lead(lead_id)));
create policy emails_read on public.emails for select to authenticated using (public.can_see_lead(lead_id));
create policy proposals_read on public.proposals for select to authenticated using (public.can_see_lead(lead_id));
create policy deals_read on public.deals for select to authenticated using (public.can_see_revenue(business_id));

-- ---------------------------------------------------------------------------
-- Realtime: the roster refreshes when events or tasks change (RLS still applies)
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.events, public.tasks, public.alerts;
  end if;
end $$;

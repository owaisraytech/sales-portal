-- Sales timers (section 4.4–4.5, section 7 "Follow-up due" and "Dormant lead").
-- Drafts created here always wait in the approvals queue: nothing is sent (REQ-OUT-1).

create or replace function public.run_sales_checks(p_now timestamptz default now())
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_dormant_days int := coalesce((select (value)::text::int from settings where key = 'dormant_days'), 90);
  r              record;
  v_follow       int := 0;
  v_dormant      int := 0;
  v_signer       text;
begin
  -- Follow-up due: outreach sent, no reply by next_follow_up_at (REQ-OUT-2: replies/opt-outs clear the timer).
  for r in
    select l.*, a.name as account_name, p.full_name as owner_name
      from leads l
      join accounts a on a.id = l.account_id
      left join profiles p on p.id = l.owner_id
     where l.stage = 'contacted'
       and l.next_follow_up_at is not null and l.next_follow_up_at <= p_now
       and not ('follow_up_required' = any(l.flags))
       and not ('opted_out' = any(l.flags))
  loop
    v_signer := coalesce(r.owner_name, 'GDB Landscaping');
    update leads set flags = array_append(flags, 'follow_up_required') where id = r.id;
    if not exists (select 1 from approvals where lead_id = r.id and decision = 'pending') then
      insert into approvals (business_id, item_type, lead_id, contact_id, sequence_step, requested_by_bot, subject, content)
      values (r.business_id, 'follow_up', r.id, r.contact_id,
              1 + (select count(*) from emails e where e.lead_id = r.id and e.direction = 'outbound'),
              r.owner_bot_id, 'Following up',
              'Hi ' || r.account_name || ' team,' || E'\n\n' ||
              'Following up on my note about snow clearing and grounds maintenance. Would a short call or a site walk next week work?' ||
              E'\n\n' || v_signer || ' · GDB Landscaping');
    end if;
    insert into activities (lead_id, type, summary, details)
    values (r.id, 'follow_up_due', 'Follow-up due: no reply since outreach.', jsonb_build_object('due', r.next_follow_up_at));
    v_follow := v_follow + 1;
  end loop;

  -- Dormant: no activity for N days (REQ-SALES-4) → reactivation draft in the approvals queue.
  for r in
    select l.*, a.name as account_name, p.full_name as owner_name
      from leads l
      join accounts a on a.id = l.account_id
      left join profiles p on p.id = l.owner_id
     where l.stage not in ('won', 'lost')
       and l.last_activity_at < p_now - make_interval(days => v_dormant_days)
       and not ('dormant' = any(l.flags))
       and not ('opted_out' = any(l.flags))
  loop
    v_signer := coalesce(r.owner_name, 'GDB Landscaping');
    update leads set flags = array_append(flags, 'dormant') where id = r.id;
    if not exists (select 1 from approvals where lead_id = r.id and decision = 'pending') then
      insert into approvals (business_id, item_type, lead_id, contact_id, requested_by_bot, subject, content)
      values (r.business_id, 'reactivation', r.id, r.contact_id, r.owner_bot_id, 'Revisit a site walkthrough this year?',
              'Hi ' || r.account_name || ' team, we spoke about grounds maintenance last season. Would you like to revisit a site walkthrough for this year?' ||
              E'\n\n' || v_signer || ' · GDB Landscaping');
    end if;
    insert into activities (lead_id, type, summary)
    values (r.id, 'dormant', 'No activity for ' || v_dormant_days || ' days. Reactivation draft waiting for approval.');
    v_dormant := v_dormant + 1;
  end loop;

  return jsonb_build_object('follow_ups_due', v_follow, 'dormant', v_dormant);
end $$;

revoke all on function public.run_sales_checks(timestamptz) from public, anon, authenticated;
grant execute on function public.run_sales_checks(timestamptz) to service_role;

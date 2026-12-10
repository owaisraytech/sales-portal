-- Event engine: ingest one bot event atomically (section 6.9) and run the time-based
-- rules (section 7). Only the server (service role) may execute these functions.

-- ---------------------------------------------------------------------------
-- ingest_event — REQ-API-3..9, REQ-ALERT-1/2
-- p_event is the validated JSON body. Returns a JSON result:
--   { accepted, duplicate?, event_id, task_id, task_ref, task_progress, task_status,
--     new_alert_ids[], resolved_alert_ids[] }  or  { error, http_status, field, message }
-- ---------------------------------------------------------------------------
create or replace function public.ingest_event(
  p_bot_id  uuid,
  p_event   jsonb,
  p_is_test boolean default false,
  p_origin  text    default 'bot',
  p_actor   uuid    default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_bot          bots%rowtype;
  v_task         tasks%rowtype;
  v_step         task_steps%rowtype;
  v_event_id     text := p_event->>'event_id';
  v_status       text := p_event->>'status';
  v_step_key     text := nullif(p_event->'step'->>'key', '');
  v_task_ref     text := nullif(p_event->>'task_ref', '');
  v_occurred     timestamptz := coalesce((p_event->>'occurred_at')::timestamptz, now());
  v_is_test      boolean := p_is_test or (p_event->>'status') = 'test';
  v_workflow     text;
  v_event_row    bigint;
  v_step_applied boolean := false;
  v_newer        boolean := true;
  v_done         int;
  v_total        int;
  v_flagged      boolean;
  v_new_status   task_status;
  v_next_action  text := nullif(p_event->>'next_action', '');
  v_new_alerts   uuid[] := '{}';
  v_resolved     uuid[] := '{}';
  v_ids          uuid[];
  v_alert_id     uuid;
  v_step_name    text;
  v_exc          jsonb;
begin
  select * into v_bot from bots where id = p_bot_id;
  if not found then
    return jsonb_build_object('error', 'unauthorized', 'http_status', 401, 'message', 'Unknown bot');
  end if;

  -- REQ-API-2: paused bots are refused.
  if v_bot.state = 'paused' then
    return jsonb_build_object('error', 'forbidden', 'http_status', 403, 'message', 'Bot is paused');
  end if;

  -- REQ-ADM-2: until a bot is Live it may only send test events (manual updates are always allowed).
  if not v_is_test and p_origin = 'bot' and v_bot.state in ('draft', 'tested') then
    return jsonb_build_object('error', 'forbidden', 'http_status', 403,
      'message', 'Bot is not Live yet. Send a test event (?test=1) and set the bot Live in Admin.');
  end if;

  -- 403: the bot may only report for its own workflow (section 6.8).
  v_workflow := v_bot.workflow_key;
  if p_event->>'workflow' is not null and p_event->>'workflow' is distinct from v_bot.workflow_key then
    return jsonb_build_object('error', 'forbidden', 'http_status', 403, 'field', 'workflow',
      'message', 'Bot is not allowed to report for workflow ' || (p_event->>'workflow'));
  end if;

  -- 422: unknown step key.
  if v_step_key is not null and not v_is_test then
    if v_workflow is null or not exists (
      select 1 from workflow_steps where workflow_key = v_workflow and step_key = v_step_key
    ) then
      return jsonb_build_object('error', 'unprocessable', 'http_status', 422, 'field', 'step.key',
        'message', 'Unknown step key for workflow ' || coalesce(v_workflow, '(none)'));
    end if;
  end if;

  if v_is_test and v_task_ref is null then
    v_task_ref := 'TEST';
  end if;

  -- Serialise concurrent deliveries of the same event, then dedupe (REQ-API-3).
  perform pg_advisory_xact_lock(hashtextextended(p_bot_id::text || ':' || v_event_id, 0));
  if exists (select 1 from events where bot_id = p_bot_id and event_id = v_event_id) then
    return jsonb_build_object('accepted', false, 'duplicate', true, 'event_id', v_event_id);
  end if;

  -- Bot heartbeat / liveness.
  update bots
     set last_seen_at  = greatest(coalesce(last_seen_at, v_occurred), now()),
         overdue_since = null,
         test_event_at = case when v_is_test then now() else test_event_at end,
         state         = case when v_is_test and state = 'draft' then 'tested'::bot_state else state end,
         updated_at    = now()
   where id = p_bot_id;

  -- A fresh event clears any open stale-bot alert.
  with r as (
    update alerts set resolved_at = now()
     where bot_id = p_bot_id and rule = 'stale_bot' and resolved_at is null
    returning id
  ) select coalesce(array_agg(id), '{}') into v_ids from r;
  v_resolved := v_resolved || v_ids;

  -- Heartbeat with no task: record the event and stop.
  if v_task_ref is null then
    insert into events (event_id, bot_id, task_id, step_key, status, origin, actor_user, summary, next_action,
                        source_url, occurred_at, is_test, payload)
    values (v_event_id, p_bot_id, null, v_step_key, v_status, p_origin, p_actor, p_event->>'summary',
            v_next_action, p_event->>'source_url', v_occurred, v_is_test, p_event);
    return jsonb_build_object('accepted', true, 'event_id', v_event_id,
      'new_alert_ids', to_jsonb(v_new_alerts), 'resolved_alert_ids', to_jsonb(v_resolved));
  end if;

  -- REQ-API-4: upsert the task by (bot_id, task_ref); create steps from the workflow on first event.
  insert into tasks (bot_id, business_id, task_ref, title, workflow_key, owner_id, is_test, status)
  values (p_bot_id, v_bot.business_id, v_task_ref,
          coalesce(nullif(p_event->>'task_title', ''), case when v_is_test then 'Test update' else v_task_ref end),
          case when v_is_test then null else v_workflow end,
          v_bot.owner_id, v_is_test, 'in_progress')
  on conflict (bot_id, task_ref) do nothing;

  select * into v_task from tasks where bot_id = p_bot_id and task_ref = v_task_ref for update;

  if nullif(p_event->>'task_title', '') is not null and v_task.title is distinct from p_event->>'task_title' then
    update tasks set title = p_event->>'task_title' where id = v_task.id;
  end if;

  if v_task.workflow_key is not null and not exists (select 1 from task_steps where task_id = v_task.id) then
    insert into task_steps (task_id, step_key, step_index, name)
    select v_task.id, ws.step_key, ws.step_index, ws.name
      from workflow_steps ws where ws.workflow_key = v_task.workflow_key;
  end if;

  -- REQ-API-8: is this event newer than what the task has already seen?
  v_newer := v_task.last_event_at is null or v_occurred >= v_task.last_event_at;

  -- Store the event (append-only).
  insert into events (event_id, bot_id, task_id, step_key, status, origin, actor_user, summary, next_action,
                      source_url, occurred_at, is_test, payload)
  values (v_event_id, p_bot_id, v_task.id, v_step_key, v_status, p_origin, p_actor, p_event->>'summary',
          v_next_action, p_event->>'source_url', v_occurred, v_is_test, p_event)
  returning id into v_event_row;

  -- Step update (only if not older than the step's last event).
  if v_step_key is not null and not v_is_test and v_status in ('completed', 'in_progress', 'missing', 'blocked', 'failed') then
    select * into v_step from task_steps where task_id = v_task.id and step_key = v_step_key for update;
    if found and (v_step.last_event_at is null or v_occurred >= v_step.last_event_at) then
      update task_steps
         set status        = v_status::step_status,
             last_event_at = v_occurred,
             completed_at  = case when v_status = 'completed' then v_occurred else null end,
             source_url    = coalesce(nullif(p_event->>'source_url', ''), source_url)
       where task_id = v_task.id and step_key = v_step_key;
      v_step_applied := true;
      v_step_name := v_step.name;
    end if;
  end if;

  -- REQ-API-5: progress = number of completed steps.
  select count(*), count(*) filter (where status = 'completed'),
         bool_or(status in ('missing', 'blocked', 'failed'))
    into v_total, v_done, v_flagged
    from task_steps where task_id = v_task.id;
  v_flagged := coalesce(v_flagged, false);

  -- Task status.
  if v_is_test then
    v_new_status := 'complete';
  elsif v_total > 0 and v_done = v_total then
    v_new_status := 'complete';
  elsif v_flagged then
    v_new_status := 'blocked';
  elsif v_step_key is null and v_newer then
    v_new_status := case v_status
      -- a person marking the task done (REQ-CC-5) completes it even if bot steps are open
      when 'completed' then case when v_total = 0 or p_origin = 'manual' then 'complete' else 'in_progress' end
      when 'review'    then 'review'
      when 'blocked'   then 'blocked'
      when 'missing'   then 'blocked'
      when 'failed'    then 'blocked'
      when 'in_progress' then 'in_progress'
      else v_task.status::text
    end::task_status;
  elsif v_step_key is not null then
    v_new_status := 'in_progress';
  else
    v_new_status := v_task.status;
  end if;

  if v_new_status = 'complete' and v_next_action is null then
    v_next_action := case when v_is_test
      then 'Test update received. Set the bot Live in Admin when the owner confirms the source.'
      else 'No action required' end;
  end if;

  update tasks
     set status        = v_new_status,
         steps_done    = v_done,
         steps_total   = v_total,
         next_action   = case when v_newer or v_new_status = 'complete' then coalesce(v_next_action, next_action) else next_action end,
         last_summary  = case when v_newer then coalesce(nullif(p_event->>'summary', ''), last_summary) else last_summary end,
         source_url    = coalesce(nullif(p_event->>'source_url', ''), source_url),
         last_event_at = greatest(coalesce(last_event_at, v_occurred), v_occurred),
         updated_at    = now()
   where id = v_task.id
  returning * into v_task;

  -- Alerts (never for test events, REQ-API-9).
  if not v_is_test then
    -- REQ-API-6: a flagged step → one alert per task + step.
    if v_step_applied and v_status in ('missing', 'blocked', 'failed') then
      insert into alerts (rule, bot_id, business_id, task_id, step_key, recipient_id, dedupe_key, title, body, next_action)
      values ('missed_step', p_bot_id, v_task.business_id, v_task.id, v_step_key, v_task.owner_id,
              'missed_step:' || v_task.id || ':' || v_step_key,
              v_bot.name || ' · ' || coalesce(v_task.title, v_task.task_ref) || ' · ' || initcap(v_status) || ': ' || coalesce(v_step_name, v_step_key),
              p_event->>'summary', v_task.next_action)
      on conflict (dedupe_key) do update
         set resolved_at = null, resolved_by = null, sent_at = null, send_error = null,
             created_at = now(), body = excluded.body, next_action = excluded.next_action
       where alerts.resolved_at is not null   -- re-open only a resolved alert; an open one is never re-sent
      returning id into v_alert_id;
      if v_alert_id is not null then v_new_alerts := v_new_alerts || v_alert_id; end if;
      v_alert_id := null;
    end if;

    -- Task-level blocked / review (no step) → one alert per task + rule.
    if v_step_key is null and v_newer and v_status in ('blocked', 'missing', 'failed', 'review') then
      insert into alerts (rule, bot_id, business_id, task_id, recipient_id, dedupe_key, title, body, next_action)
      values (case when v_status = 'review' then 'review' else 'blocked' end,
              p_bot_id, v_task.business_id, v_task.id, v_task.owner_id,
              (case when v_status = 'review' then 'review:' else 'blocked:' end) || v_task.id,
              v_bot.name || ' · ' || coalesce(v_task.title, v_task.task_ref) || ' · ' || case when v_status = 'review' then 'Needs review' else 'Blocked' end,
              p_event->>'summary', v_task.next_action)
      on conflict (dedupe_key) do update
         set resolved_at = null, resolved_by = null, sent_at = null, send_error = null,
             created_at = now(), body = excluded.body, next_action = excluded.next_action
       where alerts.resolved_at is not null
      returning id into v_alert_id;
      if v_alert_id is not null then v_new_alerts := v_new_alerts || v_alert_id; end if;
      v_alert_id := null;
    end if;

    -- REQ-API-7 / REQ-ALERT-2: a completed step resolves its alert.
    if v_step_applied and v_status = 'completed' then
      with r as (
        update alerts set resolved_at = now()
         where task_id = v_task.id and step_key = v_step_key and resolved_at is null
        returning id
      ) select coalesce(array_agg(id), '{}') into v_ids from r;
      v_resolved := v_resolved || v_ids;
    end if;

    -- Task complete, or back to plain in-progress → resolve all remaining task alerts.
    if v_new_status = 'complete' or (v_newer and v_step_key is null and v_status in ('completed', 'in_progress') and not v_flagged) then
      with r as (
        update alerts set resolved_at = now()
         where task_id = v_task.id and resolved_at is null
        returning id
      ) select coalesce(array_agg(id), '{}') into v_ids from r;
      v_resolved := v_resolved || v_ids;
    end if;

    -- Snowbot exceptions → snow_reports (one row per report, REQ-SNOW-2).
    if jsonb_typeof(p_event->'exceptions') = 'array' then
      for v_exc in select * from jsonb_array_elements(p_event->'exceptions') loop
        insert into snow_reports (business_id, site, report_no, service_date, crew, equipment, issues, source_row)
        values (v_task.business_id,
                coalesce(v_exc->>'site', '(unknown site)'),
                v_exc->>'report_no',
                coalesce((v_exc->>'service_date')::date, (v_occurred at time zone 'America/Edmonton')::date),
                v_exc->>'crew', v_exc->>'equipment',
                array_remove(regexp_split_to_array(coalesce(v_exc->>'issue', ''), '\s*;\s*'), ''),
                'event:' || v_event_id)
        on conflict (business_id, report_no, service_date) do nothing;
      end loop;
    end if;
  end if;

  return jsonb_build_object(
    'accepted', true,
    'event_id', v_event_id,
    'task_id', v_task.id,
    'task_ref', v_task.task_ref,
    'task_progress', v_task.steps_done || '/' || v_task.steps_total,
    'task_status', v_task.status,
    'new_alert_ids', to_jsonb(v_new_alerts),
    'resolved_alert_ids', to_jsonb(v_resolved)
  );
end $$;

-- ---------------------------------------------------------------------------
-- run_checks — time-based rules (section 7): missed-step timers and stale bots.
-- Returns the ids of alerts created in this run (the server sends them to Teams).
-- ---------------------------------------------------------------------------
create or replace function public.run_checks(p_now timestamptz default now())
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  r            record;
  v_new        uuid[] := '{}';
  v_id         uuid;
  v_grace      int := coalesce((select (value)::text::int from settings where key = 'stale_grace_minutes'), 15);
  v_window     int := coalesce((select (value)::text::int from settings where key = 'checkin_window_minutes'), 60);
  v_slot       timestamptz;
  v_local_now  timestamp := p_now at time zone 'America/Edmonton';
  v_t          text;
  v_candidate  timestamptz;
  v_event_id   text;
  v_overdue    int := 0;
  v_missed     int := 0;
begin
  -- 1. Missed-step timer: the next pending step has not arrived within max_minutes_after_prev
  --    of the previous step completing (covers a bot that stops reporting, section 6.8).
  for r in
    select t.id as task_id, t.bot_id, t.business_id, t.owner_id, t.title, t.task_ref,
           s.step_key, s.name as step_name, ws.max_minutes_after_prev, prev.completed_at as prev_done,
           b.name as bot_name
      from tasks t
      join bots b on b.id = t.bot_id
      join task_steps s on s.task_id = t.id and s.status in ('pending', 'in_progress')
      join workflow_steps ws on ws.workflow_key = t.workflow_key and ws.step_key = s.step_key
      join task_steps prev on prev.task_id = t.id and prev.step_index = s.step_index - 1 and prev.status = 'completed'
     where t.status = 'in_progress' and not t.is_test and b.state = 'live'
       and ws.max_minutes_after_prev is not null
       and prev.completed_at + make_interval(mins => ws.max_minutes_after_prev) < p_now
       and not exists (select 1 from task_steps e where e.task_id = t.id and e.step_index < s.step_index and e.status <> 'completed')
  loop
    v_event_id := 'system-missed-' || r.task_id || '-' || r.step_key;
    if not exists (select 1 from events where bot_id = r.bot_id and event_id = v_event_id) then
      insert into events (event_id, bot_id, task_id, step_key, status, origin, summary, next_action, occurred_at, payload)
      values (v_event_id, r.bot_id, r.task_id, r.step_key, 'missing', 'system',
              r.step_name || ' not reported within ' || r.max_minutes_after_prev || ' minutes of the previous step.',
              'Complete: ' || r.step_name, p_now,
              jsonb_build_object('rule', 'missed_step_timer', 'step_key', r.step_key));
    end if;
    update task_steps set status = 'missing', last_event_at = p_now where task_id = r.task_id and step_key = r.step_key;
    update tasks set status = 'blocked', next_action = 'Complete: ' || r.step_name, updated_at = now() where id = r.task_id;

    insert into alerts (rule, bot_id, business_id, task_id, step_key, recipient_id, dedupe_key, title, body, next_action)
    values ('missed_step', r.bot_id, r.business_id, r.task_id, r.step_key, r.owner_id,
            'missed_step:' || r.task_id || ':' || r.step_key,
            r.bot_name || ' · ' || coalesce(r.title, r.task_ref) || ' · Missing: ' || r.step_name,
            r.step_name || ' not reported within ' || r.max_minutes_after_prev || ' minutes.',
            'Complete: ' || r.step_name)
    on conflict (dedupe_key) do nothing
    returning id into v_id;
    if v_id is not null then v_new := v_new || v_id; v_id := null; end if;
    v_missed := v_missed + 1;
  end loop;

  -- 2. Stale bot (REQ-CC-4): a Live webhook bot with check-in times that missed its latest slot.
  for r in
    select b.* from bots b
     where b.state = 'live' and b.method = 'webhook'
       and jsonb_typeof(b.schedule->'times') = 'array' and jsonb_array_length(b.schedule->'times') > 0
  loop
    v_slot := null;
    for v_t in select jsonb_array_elements_text(r.schedule->'times') loop
      -- today's and yesterday's occurrence of this check-in time, Edmonton local
      foreach v_candidate in array array[
        ((v_local_now::date + v_t::time) at time zone 'America/Edmonton'),
        (((v_local_now::date - 1) + v_t::time) at time zone 'America/Edmonton')
      ] loop
        if v_candidate + make_interval(mins => v_grace) <= p_now
           and v_candidate >= r.created_at
           and (v_slot is null or v_candidate > v_slot) then
          v_slot := v_candidate;
        end if;
      end loop;
    end loop;

    continue when v_slot is null;
    continue when r.last_seen_at is not null and r.last_seen_at >= v_slot - make_interval(mins => v_window);

    update bots set overdue_since = coalesce(overdue_since, v_slot) where id = r.id;

    v_event_id := 'system-stale-' || to_char(v_slot at time zone 'UTC', 'YYYYMMDD"T"HH24MI');
    if not exists (select 1 from events where bot_id = r.id and event_id = v_event_id) then
      insert into events (event_id, bot_id, status, origin, summary, next_action, occurred_at, payload)
      values (v_event_id, r.id, 'missing', 'system', 'Scheduled update missing. Work status unknown.',
              'Check whether the reporting connection is running.', p_now,
              jsonb_build_object('rule', 'stale_bot', 'slot', v_slot));
    end if;

    insert into alerts (rule, bot_id, business_id, recipient_id, dedupe_key, title, body, next_action)
    values ('stale_bot', r.id, r.business_id, r.owner_id,
            'stale_bot:' || r.id || ':' || to_char(v_slot at time zone 'UTC', 'YYYYMMDD"T"HH24MI'),
            r.name || ' · Scheduled update missing',
            'No update by the ' || to_char(v_slot at time zone 'America/Edmonton', 'HH12:MI AM') || ' check-in. Work status unknown.',
            'Check whether the reporting connection is running.')
    on conflict (dedupe_key) do nothing
    returning id into v_id;
    if v_id is not null then v_new := v_new || v_id; v_id := null; end if;
    v_overdue := v_overdue + 1;
  end loop;

  return jsonb_build_object('new_alert_ids', to_jsonb(v_new), 'missed_steps', v_missed, 'overdue_bots', v_overdue);
end $$;

revoke all on function public.ingest_event(uuid, jsonb, boolean, text, uuid) from public, anon, authenticated;
revoke all on function public.run_checks(timestamptz) from public, anon, authenticated;
grant execute on function public.ingest_event(uuid, jsonb, boolean, text, uuid) to service_role;
grant execute on function public.run_checks(timestamptz) to service_role;

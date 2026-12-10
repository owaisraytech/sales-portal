-- Static configuration seed. Users and demo data are created by `npm run seed`
-- (scripts/seed.ts), which needs the Auth admin API.

insert into public.businesses (name, slug) values
  ('GDB Landscaping', 'gdb'),
  ('Edmonton Landscape Centre', 'elc')
on conflict do nothing;

-- Workflows (section 6.4). Only estimate_v1 has named steps in the client files; the other
-- templates report task-level updates until their steps are confirmed (assumption).
insert into public.workflows (key, name, template) values
  ('estimate_v1',       'Estimate',             'estimator'),
  ('snow_check_v1',     'Snow route check',     'snowbot'),
  ('billing_review_v1', 'Monthly billing check', 'billing'),
  ('sales_outreach_v1', 'Sales outreach',       'sales'),
  ('custom_v1',         'Work updates',         'custom')
on conflict do nothing;

-- max_minutes_after_prev: 30 min for the SharePoint upload is an assumption (to confirm).
insert into public.workflow_steps (workflow_key, step_key, step_index, name, max_minutes_after_prev, required_evidence) values
  ('estimate_v1', 'pdf_takeoff',        1, 'PDF takeoff',        null, null),
  ('estimate_v1', 'measurement_check',  2, 'Measurement check',  null, null),
  ('estimate_v1', 'quickbooks_pricing', 3, 'QuickBooks pricing', null, null),
  ('estimate_v1', 'prepare_estimate',   4, 'Prepare estimate',   null, null),
  ('estimate_v1', 'sharepoint_upload',  5, 'SharePoint upload',  30,   'file_receipt')
on conflict do nothing;

-- Templates (section 4.2) — wording from the offline demo.
insert into public.bot_templates (key, name, workflow_key, module, public_prefix, source_label, test_summary, sort_order) values
  ('estimator', 'Estimator',       'estimate_v1',       null,      'est',   'Estimate queue',        'Checked new estimate requests.',            1),
  ('snowbot',   'Snowbot',         'snow_check_v1',     'snow',    'snow',  'Route checklist',       'Checked the route sheet for missing reports.', 2),
  ('billing',   'Billing bot',     'billing_review_v1', 'billing', 'bill',  'Winter workbook',       'Checked property totals for formula errors.', 3),
  ('sales',     'Sales assistant', 'sales_outreach_v1', 'sales',   'sales', 'Pipeline',              'Checked follow-ups and meeting requests.',   4),
  ('custom',    'Custom bot',      'custom_v1',         null,      'bot',   'Approved work updates', 'Received the first work update.',            5)
on conflict do nothing;

-- Thresholds. Values marked (assumption) need client confirmation (section 12).
insert into public.settings (key, value) values
  ('stale_grace_minutes',    '15'),                          -- (assumption)
  ('checkin_window_minutes', '60'),                          -- (assumption)
  ('follow_up_days',         '3'),                           -- prototype: 3 days
  ('dormant_days',           '90'),                          -- prototype: 90 days (to confirm)
  ('active_contracts',       '104'),                         -- winter workbook active rows
  ('property_target',        '250'),                         -- brief: 200–300 (assumption: 250)
  ('digest_times',           '["08:00", "12:00", "16:00"]')  -- (assumption) 2–3 times daily
on conflict do nothing;

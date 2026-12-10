# GDB Command Center

Private web app for **GDB Landscaping Ltd.** and **Edmonton Landscape Centre** (Edmonton, AB).
It shows what each Grok Bot is doing, raises alerts when work is missing, and holds the snow, billing, sales and KPI modules.
The source of truth is `GDB-Command-Center-Build-Plan.pdf`. Requirement IDs (REQ-…) in code comments refer to it.

Stack: Next.js 15 (App Router) + TypeScript + Tailwind v4, Supabase (Postgres + Auth + Realtime), Vercel (hosting + cron), Microsoft Teams incoming webhook.

---

## 1. Run it locally

Prerequisites: Node 20+, Docker Desktop (running).

```bash
npm install
npx supabase start -x studio,imgproxy,storage-api,edge-runtime,logflare,vector,supavisor,postgres-meta
cp .env.example .env.local      # then paste the URL / anon / service_role keys printed by `supabase start`
npx supabase db reset           # applies supabase/migrations + supabase/seed.sql
npm run seed                    # test users, example bots, Excel snapshot, fictional leads
npm run dev                     # http://localhost:3000
```

Checks:

```bash
npm run typecheck
npm run build                   # also runs ESLint
npm test                        # unit tests always; API + RLS tests when the app is running
# against another port: APP_BASE_URL=http://localhost:3100 npm test
```

## 2. Test logins (local/staging only)

Password for all of them: the `SEED_PASSWORD` value in `.env.local`.

| Login | Role (assumption, to confirm with the owner) | Sees |
|---|---|---|
| owner@gdb.test | Owner of both businesses, revenue access | Everything, including Settings |
| sheena@gdb.test | GDB employee, snow/billing access | Own and shared bots, Snow, Billing |
| keith@gdb.test | Employee in GDB and ELC, snow/billing access | Own and shared bots in both |
| lucas@gdb.test | GDB employee | Bots shared with him only |
| tyler@gdb.test | GDB employee | Owns the fictional sales leads |
| manager.elc@gdb.test | ELC manager | ELC only, no GDB data |

The roles are an assumption built from the demo. Roles live in the `memberships` table, and owners can view them under **Settings → General settings**.

## 3. Demo script (EST-1042, 4/5 → 5/5)

1. Sign in as **owner@gdb.test**.
2. **Settings → ＋ Add bot**: choose *Estimator*, business GDB Landscaping, owner Sheena. Copy the key shown (it is shown once). Click **Send test event →**, then **Set Live →**.
3. **Settings → Test a bot**: pick that bot.
   1. *Run steps 1–4.* The **Bots** page shows EST-1042 at **4/5, Working**.
   2. *Report SharePoint upload missing.* The task turns **Blocked**, and it appears at the top of **Home** with the next step *File estimate #1042 in SharePoint and confirm the document link*. With Teams off, the alert shows as a preview marked "not sent".
   3. *Re-send the last event.* The response is `duplicate: true` and nothing changes.
   4. *Send step 5 file receipt.* The task goes to **5/5 Done**, the next step reads *No action required*, and the alert resolves on its own.
4. Open the task to see the timeline, evidence links, snooze, reassign and manual update.
5. Other screens: **Snow** (4 exception reports from the 1 Dec export), **Billing** (October extras, rows with formula errors held; see the rounding question in section 8), **Sales** (3 fictional leads, drafts waiting in Approvals), **Reports** (KPIs with their formulas, linked from Home).

The simulator makes real `POST /api/events` calls with the bot's key. It never writes to the database directly.

## 4. What is live and what is simulated

| Area | Status |
|---|---|
| Bot event API, dedupe, progress, alerts, stale-bot and missed-step rules | Live |
| Teams alerts | Live when `ALERTS_ENABLED=true` and `TEAMS_WEBHOOK_URL` is set. Otherwise stored as previews marked "not sent" |
| Snow reports, billing months | Seeded from the Excel snapshot. Live import comes later (needs the workbooks or Graph access) |
| Sales emails | **Simulated.** "Send" records a simulated email. Nothing leaves the system, and every send needs a recorded human approval |
| Example bots (`method = example`) | Fixed demo data, labelled as examples in the UI |

## 5. How bots report (summary of section 6)

```
POST /api/events
Authorization: Bearer gdb_live_…
Content-Type: application/json

{ "event_id": "EST-1042-step4", "task_ref": "EST-1042", "task_title": "Estimate – Pine Creek",
  "workflow": "estimate_v1", "step": { "key": "prepare_estimate", "index": 4, "of": 5 },
  "status": "completed", "occurred_at": "2026-12-10T16:42:00Z",
  "summary": "Estimate prepared.", "next_action": "Upload to SharePoint" }
```

- Statuses: `completed`, `in_progress`, `missing`, `blocked`, `failed`, `review`, `heartbeat`, `test`.
- `estimate_v1` step keys: `pdf_takeoff`, `measurement_check`, `quickbooks_pricing`, `prepare_estimate`, `sharepoint_upload`.
- Responses: 200 `{accepted, task_progress, task_status}`; 200 `{duplicate:true}` for a repeated `event_id`; 401 for a bad or revoked key; 403 for a paused bot, wrong business or a non-test event before Live; 422 `{field, message}`; 429 when over 60 requests/min.

### Prospect research bot (Sales → Research inbox)

- Needs `XAI_API_KEY` (server only) and optionally `XAI_MODEL` (default `grok-4.7`). Grok uses xAI web and X search and answers in a fixed JSON format.
- Runs every night at the brief's time (Edmonton) through `/api/cron/checks`, or right away with **Run research now** (owners and managers). Each run takes 2–4 minutes. The first real run cost **US$1.46** for 10 prospects.
- The server drops prospects with no source URL, existing customers and anything already known (accounts, contacts, earlier findings). Contacts without a source page or on the do-not-contact list are removed. Grok is told never to guess email addresses.
- Owners and managers **accept** a prospect (this creates the account, contacts with consent basis `implied` when a published business email exists, and a lead with source "Research bot") or **reject** it with a reason. Recent reject reasons are fed back into the next run.
- Owners edit the brief (service, area, prospect types, size floor, prospects per run, nightly time, extra instructions) on the same page.
- The research bot is a normal bot (`bot_research_01`): it shows "Needs review" on Home and the Bots page until every prospect from the run is decided, and "Blocked" if a run fails.
- (assumption) A published business email counts as CASL implied consent only when the message is relevant to the person's role. The client should confirm this before any real outreach.

## 6. Deploying (staging, then production)

Staging and production are **separate** Supabase projects and separate Vercel environments.

1. Create a Supabase project (region: Canada if available). Run `npx supabase link --project-ref <ref>` and then `npx supabase db push`. Load `supabase/seed.sql` (reference data) through the SQL editor.
2. Staging only: run `ALLOW_REMOTE_SEED=1 npm run seed` with the staging env loaded. **Never run this against production.**
3. Production users: invite them from Supabase Auth, then insert their `memberships` rows.
4. Vercel: import the repo and set the variables from `.env.example` for each environment. `vercel.json` runs `/api/cron/checks` every 5 minutes. It sends `Authorization: Bearer $CRON_SECRET` and the route rejects anything else.
5. Teams: create a Workflows incoming webhook in a **test** channel, set `TEAMS_WEBHOOK_URL`, set `ALERTS_ENABLED=true`, then use **Settings → General settings → Send a Teams test message**.

## 7. Assumptions (to confirm)

- Roles of the test people (table above).
- Estimate step timer of 30 minutes between steps. Editable in Settings → General settings.
- Stale-bot grace of 15 min and check-in window of 60 min. Follow-up due after 3 days, dormant after 90 days. Digest at 08:00, 12:00 and 16:00 Edmonton.
- Property target of 250 (the plan says 200–300). Active contracts = 104, from the winter workbook.
- Revenue = sum of won deal contract values, split by service type.

## 8. Open questions for the client

- Access to the live snow/billing workbooks: OneDrive/SharePoint path, or Microsoft Graph app registration.
- Final roles and who gets revenue access.
- Teams channel(s) for alerts and digests, and whether alerts @mention the bot owner (needs Teams user IDs).
- Real outbound email (M365 mailbox + Graph `Mail.Send`) and the consent wording (CASL).
- October billing total: the exact sum is $7,418.405 (half a cent). The plan shows $7,418.40; the portal rounds normally and shows $7,418.41. Confirm which rounding rule to use.
- Which Grok Bots exist today, their schedules, and whether each can send webhooks or only exports.

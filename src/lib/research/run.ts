import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { ingestEvent } from "@/lib/events/ingest";
import { deliverAlerts } from "@/lib/alerts/teams";
import { edmontonToday, fmtDateTime, TZ } from "@/lib/format";
import { parseBrief, researchInstructions, RESEARCH_JSON_SCHEMA, type Brief } from "./brief";
import { answerSchema, companyDomainOfEmail, domainOf, normName, screenProspects, ticksToUsd, type Known } from "./normalize";
import { extractJson, xaiResearch, xaiModel, XaiError } from "./xai";

type Admin = ReturnType<typeof createAdminClient>;

export async function loadBrief(admin: Admin = createAdminClient()) {
  const { data } = await admin.from("settings").select("value").eq("key", "research_brief").maybeSingle();
  return parseBrief(data?.value);
}

async function businessId(admin: Admin, slug: string) {
  const { data } = await admin.from("businesses").select("id").eq("slug", slug).single();
  if (!data) throw new Error(`Unknown business ${slug}`);
  return data.id as string;
}

/** The research bot is a normal bot row, so it shows on the Bots page and raises alerts like any other. */
export async function ensureResearchBot(admin: Admin, bizId: string, brief: Brief) {
  const schedule = { times: brief.nightly ? [brief.run_time] : [], label: brief.nightly ? undefined : "On demand" };
  const { data: existing } = await admin.from("bots").select("id, schedule").eq("template", "research").eq("business_id", bizId).limit(1).maybeSingle();
  if (existing) {
    await admin.from("bots").update({ schedule }).eq("id", existing.id);
    return existing.id as string;
  }
  const { data: owner } = await admin.from("memberships").select("user_id").eq("business_id", bizId).eq("role", "owner").limit(1).single();
  const { count } = await admin.from("bots").select("id", { count: "exact", head: true }).like("public_id", "bot_research_%");
  const { data: bot, error } = await admin
    .from("bots")
    .insert({
      public_id: `bot_research_${String((count ?? 0) + 1).padStart(2, "0")}`,
      name: "Prospect researcher",
      template: "research",
      business_id: bizId,
      owner_id: owner!.user_id,
      method: "webhook",
      state: "live",
      schedule,
      test_event_at: new Date().toISOString(),
    })
    .select("id")
    .single();
  if (error || !bot) throw new Error("Could not create the research bot");
  return bot.id as string;
}

/** Start a run: returns immediately with the run id; call executeRun(runId) afterwards (e.g. in after()). */
export async function startRun(opts: { trigger: "schedule" | "manual"; userId?: string }) {
  const admin = createAdminClient();
  const brief = await loadBrief(admin);
  const bizId = await businessId(admin, brief.business_slug);

  // One run at a time; a run stuck for 15 minutes is treated as dead.
  const { data: running } = await admin.from("research_runs").select("id, started_at").eq("business_id", bizId).eq("status", "running").order("started_at", { ascending: false }).limit(1).maybeSingle();
  if (running && Date.now() - new Date(running.started_at).getTime() < 15 * 60_000) {
    return { runId: running.id as string, alreadyRunning: true };
  }
  if (running) await admin.from("research_runs").update({ status: "failed", error: "Timed out", finished_at: new Date().toISOString() }).eq("id", running.id);

  const botId = await ensureResearchBot(admin, bizId, brief);
  const { data: run, error } = await admin
    .from("research_runs")
    .insert({ business_id: bizId, bot_id: botId, trigger: opts.trigger, requested_by: opts.userId ?? null, brief, model: xaiModel() })
    .select("id")
    .single();
  if (error || !run) throw new Error("Could not start the research run");
  return { runId: run.id as string, alreadyRunning: false };
}

async function knownProspects(admin: Admin, bizId: string): Promise<Known & { exclude: string[] }> {
  const [{ data: accounts }, { data: findings }, { data: contacts }] = await Promise.all([
    admin.from("accounts").select("name, website, is_customer").eq("business_id", bizId),
    admin.from("research_findings").select("name, domain").eq("business_id", bizId),
    admin.from("contacts").select("email, do_not_contact, opted_out_at, account:accounts!inner(business_id, is_customer)").eq("account.business_id", bizId),
  ]);
  const k: Known = { domains: new Set(), names: new Set(), customerDomains: new Set(), customerNames: new Set(), blockedEmails: new Set() };
  const exclude: string[] = [];
  for (const a of accounts ?? []) {
    const d = domainOf(a.website);
    (a.is_customer ? k.customerNames : k.names).add(normName(a.name));
    if (d) (a.is_customer ? k.customerDomains : k.domains).add(d);
    exclude.push(d ? `${a.name} (${d})` : a.name);
  }
  for (const f of findings ?? []) {
    k.names.add(normName(f.name));
    if (f.domain) k.domains.add(f.domain);
    exclude.push(f.domain ? `${f.name} (${f.domain})` : f.name);
  }
  for (const c of (contacts ?? []) as unknown as { email: string | null; do_not_contact: boolean; opted_out_at: string | null; account: { is_customer: boolean } }[]) {
    const d = companyDomainOfEmail(c.email);
    if (d) (c.account.is_customer ? k.customerDomains : k.domains).add(d);
    if (c.email && (c.do_not_contact || c.opted_out_at)) k.blockedEmails.add(c.email.toLowerCase());
  }
  // Keep the prompt bounded: the newest 150 names are enough for Grok; the server still checks all of them.
  return { ...k, exclude: exclude.slice(-150) };
}

async function rejectedLessons(admin: Admin, bizId: string) {
  const { data } = await admin.from("research_findings").select("reject_reason, reject_note").eq("business_id", bizId).eq("status", "rejected").order("decided_at", { ascending: false }).limit(40);
  const counts = new Map<string, number>();
  for (const r of data ?? []) {
    const k = [r.reject_reason, r.reject_note].filter(Boolean).join(": ");
    if (k) counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, n]) => `${k} (${n}x)`);
}

function edmontonStamp() {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(new Date()).map((x) => [x.type, x.value]));
  return `${p.year}${p.month}${p.day}-${p.hour}${p.minute}`;
}

/** Report a run's outcome as a bot event (Bots page, Home "needs attention", Teams alert). */
async function reportRun(botId: string, runId: string, ev: { status: "review" | "completed" | "failed"; summary: string; next_action?: string; suffix: string; taskRef: string; title: string }) {
  const result = await ingestEvent({
    botId,
    origin: "system",
    event: {
      event_id: `research-${runId}-${ev.suffix}`,
      task_ref: ev.taskRef,
      task_title: ev.title,
      status: ev.status,
      occurred_at: new Date().toISOString(),
      summary: ev.summary,
      next_action: ev.next_action ?? "No action required",
    },
  });
  if ("accepted" in result && result.accepted && result.new_alert_ids.length) await deliverAlerts(result.new_alert_ids);
}

/** Do the work: call Grok, screen the answer, store new findings, report. Never throws. */
export async function executeRun(runId: string) {
  const admin = createAdminClient();
  const { data: run } = await admin.from("research_runs").select("id, business_id, bot_id, brief, started_at").eq("id", runId).single();
  if (!run) return;
  const brief = parseBrief(run.brief);
  const taskRef = `RESEARCH-${edmontonStamp()}`;
  const title = `Research run · ${fmtDateTime(run.started_at)}`;
  await admin.from("research_runs").update({ usage: { task_ref: taskRef } }).eq("id", runId);

  let lastUsage: Record<string, unknown> | null = null;
  try {
    const known = await knownProspects(admin, run.business_id);
    const lessons = await rejectedLessons(admin, run.business_id);
    const instructions = researchInstructions(brief, { today: edmontonToday(), exclude: known.exclude, rejectedLessons: lessons });
    const { text, usage, model } = await xaiResearch({
      instructions,
      input: `Find up to ${brief.per_run} new prospects for ${brief.service} in ${brief.area}. Return them in the required JSON format.`,
      schema: RESEARCH_JSON_SCHEMA,
    });

    lastUsage = usage;
    let parsed;
    try {
      parsed = answerSchema.parse(extractJson(text));
    } catch (e) {
      console.error("research answer not parsed", runId, { chars: text.length, start: text.slice(0, 160), issue: (e as Error).message.slice(0, 300) });
      throw new XaiError(502, "Grok's answer was not in the expected format.", usage);
    }
    if (parsed.invalid) console.warn("research run", runId, "dropped", parsed.invalid, "malformed prospects");
    const { keep, removed } = screenProspects(parsed.prospects, known);

    if (keep.length) {
      const { error } = await admin.from("research_findings").insert(
        keep.map((p) => ({
          run_id: runId, business_id: run.business_id, name: p.name, property_type: p.property_type, organisation: p.organisation,
          address: p.address, city: p.city, website: p.website, domain: p.domain, size_note: p.size_note, signals: p.signals,
          fit_score: p.fit_score, fit_reasons: p.fit_reasons, contacts: p.contacts, sources: p.sources,
        })),
      );
      if (error) throw new Error("Could not save the findings");
    }

    const cost = ticksToUsd(usage?.cost_in_usd_ticks);
    await admin.from("research_runs").update({
      status: "done", model, found: parsed.prospects.length + parsed.invalid, kept: keep.length,
      removed_duplicates: removed.duplicates, removed_customers: removed.customers, removed_no_source: removed.noSource + parsed.invalid,
      cost_usd: cost, usage: { ...(usage ?? {}), task_ref: taskRef }, finished_at: new Date().toISOString(),
    }).eq("id", runId);

    if (run.bot_id) await resolveEarlierFailures(admin, run.bot_id, run.business_id);
    const dropped = removed.duplicates + removed.customers + removed.noSource + parsed.invalid;
    const summary = `Found ${parsed.prospects.length + parsed.invalid} prospects; ${keep.length} new${dropped ? `, ${dropped} removed (already known, customer, or no source / incomplete)` : ""}.${cost !== null ? ` Cost about $${cost.toFixed(2)}.` : ""}`;
    if (run.bot_id) {
      await reportRun(run.bot_id, runId, keep.length
        ? { status: "review", summary, next_action: `Review ${keep.length} new prospect${keep.length === 1 ? "" : "s"} in the Research inbox`, suffix: "done", taskRef, title }
        : { status: "completed", summary, suffix: "done", taskRef, title });
    }
  } catch (e) {
    const message = e instanceof XaiError ? e.message : "The research run failed.";
    console.error("research run failed", runId, (e as Error).message);
    const usage = (e instanceof XaiError ? e.usage : null) ?? lastUsage;
    const cost = ticksToUsd(usage?.cost_in_usd_ticks);
    await admin.from("research_runs").update({ status: "failed", error: message, cost_usd: cost, usage: { ...(usage ?? {}), task_ref: taskRef }, finished_at: new Date().toISOString() }).eq("id", runId);
    if (run.bot_id) {
      await reportRun(run.bot_id, runId, { status: "failed", summary: `Research run failed: ${message}`, next_action: "Check the research brief and the xAI key, then run again", suffix: "failed", taskRef, title });
    }
  }
}

/** A successful run clears the "blocked" tasks left by earlier failed runs (their alerts resolve too). */
async function resolveEarlierFailures(admin: Admin, botId: string, bizId: string) {
  const { data: failed } = await admin.from("research_runs").select("id, started_at, usage").eq("business_id", bizId).eq("status", "failed").order("started_at", { ascending: false }).limit(20);
  for (const f of failed ?? []) {
    const u = (f.usage ?? {}) as { task_ref?: string; resolved?: boolean };
    if (!u.task_ref || u.resolved) continue;
    await reportRun(botId, f.id, { status: "completed", summary: "Resolved: a later research run succeeded.", suffix: "resolved", taskRef: u.task_ref, title: `Research run · ${fmtDateTime(f.started_at)}` });
    await admin.from("research_runs").update({ usage: { ...u, resolved: true } }).eq("id", f.id);
  }
}

/** After a decision: when nothing from the run is left to review, close the bot's task (clears the alert). */
export async function closeRunIfReviewed(runId: string) {
  const admin = createAdminClient();
  const { data: run } = await admin.from("research_runs").select("id, bot_id, started_at, usage").eq("id", runId).single();
  if (!run?.bot_id) return;
  const { data: rows } = await admin.from("research_findings").select("status").eq("run_id", runId);
  if (!rows?.length || rows.some((r) => r.status === "new")) return;
  const accepted = rows.filter((r) => r.status === "accepted").length;
  const taskRef = (run.usage as { task_ref?: string } | null)?.task_ref;
  if (!taskRef) return;
  await reportRun(run.bot_id, runId, {
    status: "completed",
    summary: `All ${rows.length} prospects reviewed: ${accepted} accepted, ${rows.length - accepted} rejected.`,
    suffix: "reviewed",
    taskRef,
    title: `Research run · ${fmtDateTime(run.started_at)}`,
  });
}

/** Called by the 5-minute cron: start tonight's run once, at or after the brief's run time (Edmonton). */
export async function maybeStartNightlyResearch() {
  const admin = createAdminClient();
  const brief = await loadBrief(admin);
  if (!brief.nightly || !process.env.XAI_API_KEY) return null;
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(new Date()).map((x) => [x.type, x.value]));
  const [h, m] = brief.run_time.split(":").map(Number);
  if (Number(p.hour) * 60 + Number(p.minute) < h * 60 + m) return null;

  const today = edmontonToday();
  const { data: last } = await admin.from("settings").select("value").eq("key", "research_last_night").maybeSingle();
  if (last?.value === today) return null;
  await admin.from("settings").upsert({ key: "research_last_night", value: today });
  const { runId, alreadyRunning } = await startRun({ trigger: "schedule" });
  return alreadyRunning ? null : runId;
}

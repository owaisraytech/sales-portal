/**
 * Integration tests: need local Supabase (npx supabase start + npm run seed) and the app
 * running at APP_BASE_URL (npm run dev or npm start). Skipped automatically if the app is down.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { generateBotKey } from "@/lib/keys";

const URL_ = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const APP = process.env.APP_BASE_URL ?? "http://localhost:3000";
const PASSWORD = process.env.SEED_PASSWORD!;

const appUp = await fetch(`${APP}/login`).then((r) => r.ok).catch(() => false);
const admin = createClient(URL_, SERVICE, { auth: { persistSession: false } });

const run = Date.now().toString(36);
const taskRef = `EST-T${run}`;
let botId = "";
let key = "";

async function post(body: unknown, k = key) {
  const res = await fetch(`${APP}/api/events`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${k}` },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

const STEPS = ["pdf_takeoff", "measurement_check", "quickbooks_pricing", "prepare_estimate", "sharepoint_upload"];
const stepEvent = (i: number, extra: Record<string, unknown> = {}) => ({
  event_id: `${taskRef}-s${i}`,
  task_ref: taskRef,
  task_title: "Test estimate",
  workflow: "estimate_v1",
  step: { key: STEPS[i - 1], index: i, of: 5 },
  status: "completed",
  occurred_at: new Date(Date.now() - (10 - i) * 60_000).toISOString(),
  summary: `Step ${i} done`,
  ...extra,
});

async function signIn(email: string): Promise<SupabaseClient> {
  const c = createClient(URL_, ANON, { auth: { persistSession: false } });
  const { error } = await c.auth.signInWithPassword({ email, password: PASSWORD });
  if (error) throw error;
  return c;
}

describe.skipIf(!appUp)("POST /api/events", () => {
  beforeAll(async () => {
    const { data: biz } = await admin.from("businesses").select("id").eq("slug", "gdb").single();
    const { data: owner } = await admin.from("profiles").select("id").eq("email", "sheena@gdb.test").single();
    const { data: bot, error } = await admin
      .from("bots")
      .insert({ public_id: `bot_test_${run}`, name: "Test estimator", template: "estimator", business_id: biz!.id, owner_id: owner!.id, workflow_key: "estimate_v1", method: "webhook", state: "live", test_event_at: new Date().toISOString() })
      .select("id")
      .single();
    if (error) throw error;
    botId = bot.id;
    const k = generateBotKey();
    key = k.key;
    await admin.from("bot_keys").insert({ bot_id: botId, key_hash: k.hash, key_prefix: k.prefix });
  });

  afterAll(async () => {
    // Events/tasks are append-only test data; pause the bot and revoke its key so it is inert.
    if (botId) {
      await admin.from("bot_keys").update({ revoked_at: new Date().toISOString() }).eq("bot_id", botId);
      await admin.from("bots").update({ state: "paused" }).eq("id", botId);
    }
  });

  it("401 without or with a wrong key", async () => {
    const res = await fetch(`${APP}/api/events`, { method: "POST", body: "{}" });
    expect(res.status).toBe(401);
    expect((await post(stepEvent(1), "gdb_live_wrong")).status).toBe(401);
  });

  it("422 names the failing field", async () => {
    const r = await post({ ...stepEvent(1), status: "finished" });
    expect(r.status).toBe(422);
    expect(r.body.field).toBe("status");
  });

  it("422 for a step key not in the workflow", async () => {
    const r = await post({ ...stepEvent(1), event_id: `${taskRef}-bad`, step: { key: "not_a_step", index: 1, of: 5 } });
    expect(r.status).toBe(422);
  });

  it("4/5 then 5/5 completes the task and clears the next action", async () => {
    for (let i = 1; i <= 4; i++) {
      const r = await post(stepEvent(i));
      expect(r.status, JSON.stringify(r.body)).toBe(200);
    }
    const four = await post(stepEvent(4));
    expect(four.body.duplicate).toBe(true);

    const { data: mid } = await admin.from("tasks").select("steps_done, steps_total, status").eq("bot_id", botId).eq("task_ref", taskRef).single();
    expect(mid).toMatchObject({ steps_done: 4, steps_total: 5 });
    expect(mid!.status).not.toBe("complete");

    const five = await post(stepEvent(5, { evidence: { file_receipt: "https://example.sharepoint.com/est.pdf" } }));
    expect(five.status).toBe(200);
    expect(five.body.task_progress).toBe("5/5");
    expect(five.body.task_status).toBe("complete");
    const { data: done } = await admin.from("tasks").select("next_action").eq("bot_id", botId).eq("task_ref", taskRef).single();
    expect(done!.next_action).toBe("No action required");
  });

  it("a missing step raises one alert (deduped) and its later completion resolves it", async () => {
    const ref = `${taskRef}-M`;
    const ev = { ...stepEvent(5), event_id: `${ref}-miss`, task_ref: ref, status: "missing", next_action: "Upload estimate" };
    const alerts = async () => {
      const { data: task } = await admin.from("tasks").select("id").eq("bot_id", botId).eq("task_ref", ref).single();
      const { data } = await admin.from("alerts").select("id, resolved_at, sent_at").eq("task_id", task!.id);
      return data ?? [];
    };
    const a = await post(ev);
    expect(a.status).toBe(200);
    expect(a.body.task_status).toBe("blocked");
    await post({ ...ev, event_id: `${ref}-miss2` });
    const open = await alerts();
    expect(open).toHaveLength(1); // deduped
    expect(open[0].resolved_at).toBeNull();
    const fixed = await post({ ...stepEvent(5), event_id: `${ref}-ok`, task_ref: ref, occurred_at: new Date().toISOString() });
    expect(fixed.status).toBe(200);
    const after = await alerts();
    expect(after[0].resolved_at).not.toBeNull();
  });

  it("events are append-only", async () => {
    const { error } = await admin.from("events").update({ summary: "edited" }).eq("bot_id", botId);
    expect(error).not.toBeNull();
  });
});

describe.skipIf(!appUp)("row-level security (section 9)", () => {
  it("anon sees nothing", async () => {
    const anon = createClient(URL_, ANON, { auth: { persistSession: false } });
    const { data } = await anon.from("bots").select("id");
    expect(data ?? []).toHaveLength(0);
  });

  it("an ELC manager cannot see GDB bots, snow reports or billing", async () => {
    const c = await signIn("manager.elc@gdb.test");
    const { data: gdb } = await admin.from("businesses").select("id").eq("slug", "gdb").single();
    for (const table of ["bots", "snow_reports", "billing_months", "leads"]) {
      const { data } = await c.from(table).select("id").eq("business_id", gdb!.id);
      expect(data ?? [], table).toHaveLength(0);
    }
  });

  it("an employee sees only bots they own or share, and no revenue", async () => {
    const c = await signIn("lucas@gdb.test");
    const { data: me } = await admin.from("profiles").select("id").eq("email", "lucas@gdb.test").single();
    const { data: bots } = await c.from("bots").select("id, owner_id, members:bot_members(user_id)");
    for (const b of (bots ?? []) as { owner_id: string; members: { user_id: string }[] }[]) {
      expect(b.owner_id === me!.id || b.members.some((m) => m.user_id === me!.id)).toBe(true);
    }
    const { data: deals } = await c.from("deals").select("id");
    expect(deals ?? []).toHaveLength(0);
    const { data: values } = await c.from("lead_values").select("estimated_value");
    expect(values ?? []).toHaveLength(0);
  });

  it("authenticated users cannot write directly", async () => {
    const c = await signIn("owner@gdb.test");
    const { error } = await c.from("settings").update({ value: 1 }).eq("key", "follow_up_days");
    const { data } = await admin.from("settings").select("value").eq("key", "follow_up_days").single();
    expect(error !== null || data!.value === 3).toBe(true);
    expect(data!.value).toBe(3);
  });

  it("nobody can read bot key hashes", async () => {
    const c = await signIn("owner@gdb.test");
    const { data } = await c.from("bot_keys").select("key_hash");
    expect(data ?? []).toHaveLength(0);
  });
});

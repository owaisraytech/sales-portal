import { z } from "zod";
import { apiCtx, isOwnerOf } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadRoster } from "@/lib/data/bots";
import { botSettingsSchema, checkMembers } from "@/lib/bots-admin";
import { audit } from "@/lib/audit";
import { fail, ok, readBody } from "@/lib/http";

/** GET /api/bots/{id} — one bot with its current task (RLS). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await apiCtx();
  if (ctx instanceof Response) return ctx;
  const { id } = await params;
  const roster = await loadRoster(await createClient());
  const bot = roster.find((b) => b.id === id || b.public_id === id);
  return bot ? ok({ bot }) : fail(404, "Bot not found");
}

const patchSchema = z.union([
  z.object({ action: z.literal("settings"), settings: botSettingsSchema }),
  z.object({ action: z.literal("set_state"), state: z.enum(["live", "paused"]) }),
]);

/** PATCH /api/bots/{id} — edit settings (REQ-ADM-4), set Live after test (REQ-ADM-2), pause/resume. */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await apiCtx();
  if (ctx instanceof Response) return ctx;
  const { id } = await params;
  const body = await readBody(req, patchSchema);
  if (body instanceof Response) return body;

  const admin = createAdminClient();
  const { data: bot } = await admin.from("bots").select("*").eq("id", id).maybeSingle();
  if (!bot) return fail(404, "Bot not found");
  if (!isOwnerOf(ctx, bot.business_id)) return fail(403, "Only an owner of this business can change bots");

  if (body.action === "set_state") {
    if (body.state === "live" && !bot.test_event_at) {
      return fail(409, "Send a test event first: a bot cannot go Live until its test update has arrived (REQ-ADM-2).");
    }
    await admin.from("bots").update({ state: body.state, overdue_since: null, updated_at: new Date().toISOString() }).eq("id", id);
    await audit({ actor: ctx.userId, action: `bot_${body.state}`, businessId: bot.business_id, itemType: "bot", itemId: id, detail: { before: bot.state, after: body.state } });
    return ok({ ok: true, state: body.state });
  }

  const s = body.settings;
  const teammates = [...new Set(s.teammates.filter((t) => t !== s.owner_id))];
  const missing = await checkMembers(bot.business_id, [s.owner_id, ...teammates]);
  if (missing.length) return fail(422, "Owner and teammates must have access to the bot's business", "teammates");

  const update = {
    name: s.name,
    owner_id: s.owner_id,
    method: s.method,
    dispatch_url: s.dispatch_url || null,
    schedule: s.schedule_times.length ? { times: s.schedule_times } : { times: [], label: "On each update" },
    updated_at: new Date().toISOString(),
  };
  const { error } = await admin.from("bots").update(update).eq("id", id);
  if (error) return fail(500, "Could not save settings");
  await admin.from("bot_members").delete().eq("bot_id", id);
  if (teammates.length) await admin.from("bot_members").insert(teammates.map((user_id) => ({ bot_id: id, user_id })));
  // Open tasks follow the bot's new owner.
  if (s.owner_id !== bot.owner_id) await admin.from("tasks").update({ owner_id: s.owner_id }).eq("bot_id", id).neq("status", "complete");

  await audit({
    actor: ctx.userId, action: "edit_bot", businessId: bot.business_id, itemType: "bot", itemId: id,
    detail: { before: { name: bot.name, owner_id: bot.owner_id, schedule: bot.schedule, method: bot.method }, after: { ...update, teammates } },
  });
  return ok({ ok: true });
}

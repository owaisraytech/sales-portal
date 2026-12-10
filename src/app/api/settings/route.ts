import { z } from "zod";
import { apiCtx, isOwnerAny } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { postTeamsText, alertsEnabled } from "@/lib/alerts/teams";
import { audit } from "@/lib/audit";
import { fail, ok, readBody } from "@/lib/http";

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const schema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("settings"),
    values: z.object({
      stale_grace_minutes: z.number().int().min(0).max(240),
      checkin_window_minutes: z.number().int().min(0).max(720),
      follow_up_days: z.number().int().min(1).max(60),
      dormant_days: z.number().int().min(7).max(730),
      active_contracts: z.number().int().min(0).max(10000),
      property_target: z.number().int().min(0).max(10000),
      digest_times: z.array(hhmm).min(1).max(4),
    }),
  }),
  z.object({
    action: z.literal("step_timer"),
    workflow_key: z.string().min(1),
    step_key: z.string().min(1),
    max_minutes_after_prev: z.number().int().min(1).max(10080).nullable(),
  }),
  z.object({ action: z.literal("teams_test") }),
]);

/** PATCH /api/settings — thresholds, workflow step timers, Teams test (owners only). */
export async function PATCH(req: Request) {
  const ctx = await apiCtx();
  if (ctx instanceof Response) return ctx;
  if (!isOwnerAny(ctx)) return fail(403, "Owners only");
  const body = await readBody(req, schema);
  if (body instanceof Response) return body;
  const admin = createAdminClient();

  if (body.action === "teams_test") {
    if (!alertsEnabled()) return fail(409, "Teams is not connected: set ALERTS_ENABLED=true and TEAMS_WEBHOOK_URL (test channel).");
    const sent = await postTeamsText("GDB portal · Teams test", [`Test message from ${ctx.fullName}. Alerts will arrive in this channel.`]).catch(() => false);
    return sent ? ok({ sent: true }) : fail(502, "The Teams webhook did not accept the message.");
  }

  if (body.action === "step_timer") {
    const { data: before } = await admin.from("workflow_steps").select("max_minutes_after_prev").eq("workflow_key", body.workflow_key).eq("step_key", body.step_key).maybeSingle();
    if (!before) return fail(404, "Step not found");
    await admin.from("workflow_steps").update({ max_minutes_after_prev: body.max_minutes_after_prev }).eq("workflow_key", body.workflow_key).eq("step_key", body.step_key);
    await audit({ actor: ctx.userId, action: "edit_step_timer", itemType: "workflow_step", itemId: `${body.workflow_key}.${body.step_key}`, detail: { before, after: body.max_minutes_after_prev } });
    return ok({ ok: true });
  }

  const { data: before } = await admin.from("settings").select("key, value");
  const rows = Object.entries(body.values).map(([key, value]) => ({ key, value }));
  const { error } = await admin.from("settings").upsert(rows);
  if (error) return fail(500, "Could not save settings");
  await audit({ actor: ctx.userId, action: "edit_settings", itemType: "settings", itemId: "global", detail: { before, after: body.values } });
  return ok({ ok: true });
}

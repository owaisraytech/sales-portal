import { randomUUID } from "node:crypto";
import { after } from "next/server";
import { z } from "zod";
import { apiCtx } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { ingestEvent } from "@/lib/events/ingest";
import { deliverAlerts } from "@/lib/alerts/teams";
import { audit } from "@/lib/audit";
import { fail, ok, readBody } from "@/lib/http";

const schema = z.object({
  status: z.enum(["completed", "in_progress", "review", "blocked"]),
  summary: z.string().trim().min(1).max(150),
  next_action: z.string().trim().min(1).max(130),
});

/** POST /api/tasks/{id}/updates — manual update (origin = manual, REQ-CC-5). */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await apiCtx();
  if (ctx instanceof Response) return ctx;
  const { id } = await params;
  const body = await readBody(req, schema);
  if (body instanceof Response) return body;

  // Visible through RLS = allowed to update (owner, teammate, or manager of the business).
  const supabase = await createClient();
  const { data: task } = await supabase.from("tasks").select("id, bot_id, business_id, task_ref").eq("id", id).maybeSingle();
  if (!task) return fail(404, "Task not found");

  const result = await ingestEvent({
    botId: task.bot_id,
    origin: "manual",
    actorUserId: ctx.userId,
    event: {
      event_id: `manual-${randomUUID()}`,
      task_ref: task.task_ref,
      status: body.status,
      occurred_at: new Date().toISOString(),
      summary: body.summary,
      next_action: body.next_action,
    },
  });
  if ("error" in result) return fail(result.http_status, result.message, result.field);
  if (result.accepted && result.new_alert_ids.length) after(() => deliverAlerts(result.new_alert_ids));

  await audit({ actor: ctx.userId, action: "manual_update", businessId: task.business_id, itemType: "task", itemId: task.id, detail: body });
  return ok(result);
}

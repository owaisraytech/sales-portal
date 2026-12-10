import { z } from "zod";
import { apiCtx, isManagerOf } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadTask } from "@/lib/data/bots";
import { audit } from "@/lib/audit";
import { fail, ok, readBody } from "@/lib/http";

/** GET /api/tasks/{id} — task detail with steps, timeline and alerts (RLS). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await apiCtx();
  if (ctx instanceof Response) return ctx;
  const { id } = await params;
  const detail = await loadTask(await createClient(), id);
  return detail ? ok(detail) : fail(404, "Task not found");
}

const patchSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("snooze"), until: z.iso.datetime({ offset: true }), reason: z.string().trim().min(3).max(200) }),
  z.object({ action: z.literal("unsnooze") }),
  z.object({ action: z.literal("reassign"), owner_id: z.uuid() }),
]);

/** PATCH /api/tasks/{id} — snooze with reason, or reassign (managers). "Mark done" is a manual update. */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await apiCtx();
  if (ctx instanceof Response) return ctx;
  const { id } = await params;
  const body = await readBody(req, patchSchema);
  if (body instanceof Response) return body;

  const supabase = await createClient();
  const { data: task } = await supabase.from("tasks").select("id, business_id, owner_id, snoozed_until").eq("id", id).maybeSingle();
  if (!task) return fail(404, "Task not found");

  const admin = createAdminClient();
  let change: Record<string, unknown>;
  if (body.action === "reassign") {
    if (!isManagerOf(ctx, task.business_id)) return fail(403, "Only an owner or manager can reassign");
    const { data: member } = await admin.from("memberships").select("user_id").eq("user_id", body.owner_id).eq("business_id", task.business_id).maybeSingle();
    if (!member) return fail(422, "That person has no access to this business", "owner_id");
    change = { owner_id: body.owner_id };
  } else if (body.action === "snooze") {
    change = { snoozed_until: body.until, snooze_reason: body.reason };
  } else {
    change = { snoozed_until: null, snooze_reason: null };
  }

  const { error } = await admin.from("tasks").update({ ...change, updated_at: new Date().toISOString() }).eq("id", id);
  if (error) return fail(500, "Could not update the task");
  await audit({ actor: ctx.userId, action: body.action, businessId: task.business_id, itemType: "task", itemId: id, detail: { before: { owner_id: task.owner_id, snoozed_until: task.snoozed_until }, after: change } });
  return ok({ ok: true });
}

import { apiCtx, isManagerOf } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/http";

/**
 * POST /api/tasks/{id}/dispatch — hand the task to the bot's Grok Bot routine webhook (section 8.1).
 * The exact webhook URL and payload format must come from the routine's settings; this is the
 * portal's proposed content. The bot then reports every step back to /api/events with task_ref.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await apiCtx();
  if (ctx instanceof Response) return ctx;
  const { id } = await params;
  const input = (await req.json().catch(() => ({}))) as Record<string, unknown>;

  const supabase = await createClient();
  const { data: task } = await supabase
    .from("tasks")
    .select("id, task_ref, title, business_id, owner_id, bot:bots(id, name, dispatch_url, state)")
    .eq("id", id)
    .maybeSingle();
  if (!task) return fail(404, "Task not found");
  if (task.owner_id !== ctx.userId && !isManagerOf(ctx, task.business_id)) return fail(403, "Only the task owner or a manager can dispatch");

  const bot = task.bot as unknown as { id: string; name: string; dispatch_url: string | null; state: string };
  if (!bot.dispatch_url) return fail(409, "This bot has no routine webhook configured (Admin → bot settings).");
  if (bot.state !== "live") return fail(409, "The bot must be Live before tasks can be dispatched.");

  const payload = {
    task_id: task.task_ref,
    type: typeof input.type === "string" ? input.type : "task.request",
    requested_by: ctx.fullName,
    input: typeof input.input === "object" && input.input ? input.input : {},
    callback: `${process.env.APP_BASE_URL ?? ""}/api/events`,
    approval_required: false,
  };

  let status = 0;
  try {
    const res = await fetch(bot.dispatch_url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10_000),
    });
    status = res.status;
  } catch {
    status = 0;
  }
  await audit({ actor: ctx.userId, action: "dispatch", businessId: task.business_id, itemType: "task", itemId: id, detail: { bot: bot.name, status } });
  if (status < 200 || status >= 300) return fail(502, `The bot's webhook did not accept the task (status ${status || "no response"}).`);
  return ok({ dispatched: true, payload });
}

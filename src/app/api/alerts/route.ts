import { apiCtx } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { ok } from "@/lib/http";

/** GET /api/alerts?open=1 — alerts the user can see (RLS). */
export async function GET(req: Request) {
  const ctx = await apiCtx();
  if (ctx instanceof Response) return ctx;
  const open = new URL(req.url).searchParams.get("open") === "1";
  const supabase = await createClient();
  let q = supabase
    .from("alerts")
    .select("id, rule, title, body, next_action, task_id, bot_id, step_key, created_at, sent_at, send_error, resolved_at, recipient:profiles!alerts_recipient_id_fkey(full_name)")
    .order("created_at", { ascending: false })
    .limit(200);
  if (open) q = q.is("resolved_at", null);
  const { data } = await q;
  return ok({ alerts: data ?? [] });
}

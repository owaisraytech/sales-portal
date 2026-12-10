import { apiCtx } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

const csv = (v: unknown) => {
  const s = v === null || v === undefined ? "" : String(v);
  // Quote everything; neutralise spreadsheet formula injection.
  const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
};

/** GET /api/events/export?bot=&q= — CSV of the events the user can see (RLS). */
export async function GET(req: Request) {
  const ctx = await apiCtx();
  if (ctx instanceof Response) return ctx;
  const sp = new URL(req.url).searchParams;
  const supabase = await createClient();
  let q = supabase
    .from("events")
    .select("event_id, status, origin, step_key, summary, next_action, source_url, occurred_at, received_at, is_test, bot:bots(name, public_id), task:tasks(task_ref)")
    .order("received_at", { ascending: false })
    .limit(5000);
  const bot = sp.get("bot");
  const text = sp.get("q");
  if (bot) q = q.eq("bot_id", bot);
  if (text) q = q.or(`summary.ilike.%${text.replace(/[%,()]/g, " ")}%,event_id.ilike.%${text.replace(/[%,()]/g, " ")}%`);
  const { data } = await q;

  const header = ["occurred_at", "received_at", "bot", "bot_id", "task_ref", "event_id", "step_key", "status", "origin", "is_test", "summary", "next_action", "source_url"];
  const rows = ((data ?? []) as unknown as Record<string, unknown>[]).map((e) => {
    const b = e.bot as { name: string; public_id: string } | null;
    const t = e.task as { task_ref: string } | null;
    return [e.occurred_at, e.received_at, b?.name, b?.public_id, t?.task_ref, e.event_id, e.step_key, e.status, e.origin, e.is_test, e.summary, e.next_action, e.source_url]
      .map(csv)
      .join(",");
  });
  return new Response([header.join(","), ...rows].join("\r\n"), {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="gdb-events.csv"' },
  });
}

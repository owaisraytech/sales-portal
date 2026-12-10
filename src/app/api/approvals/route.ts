import { apiCtx } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { ok } from "@/lib/http";

/** GET /api/approvals?status=pending — the central approvals inbox (RLS scoped). */
export async function GET(req: Request) {
  const ctx = await apiCtx();
  if (ctx instanceof Response) return ctx;
  const status = new URL(req.url).searchParams.get("status") ?? "pending";
  const { data } = await (await createClient())
    .from("approvals")
    .select("id, item_type, subject, content, decision, final_content, created_at, decided_at, lead:leads(id, stage, account:accounts(name)), bot:bots(name)")
    .eq("decision", status)
    .order("created_at");
  return ok({ approvals: data ?? [] });
}

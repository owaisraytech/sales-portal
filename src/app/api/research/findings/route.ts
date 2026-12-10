import { apiCtx } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { ok } from "@/lib/http";

/** GET /api/research/findings?status=new|accepted|rejected — prospects the user can see (RLS), best fit first. */
export async function GET(req: Request) {
  const ctx = await apiCtx();
  if (ctx instanceof Response) return ctx;
  const status = new URL(req.url).searchParams.get("status") ?? "new";
  const supabase = await createClient();
  const { data } = await supabase
    .from("research_findings")
    .select("id, run_id, name, property_type, organisation, address, city, website, size_note, signals, fit_score, fit_reasons, contacts, sources, status, reject_reason, lead_id, created_at")
    .eq("status", ["new", "accepted", "rejected"].includes(status) ? status : "new")
    .order("fit_score", { ascending: false })
    .limit(200);
  return ok({ findings: data ?? [] });
}

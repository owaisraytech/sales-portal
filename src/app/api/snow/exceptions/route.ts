import { apiCtx } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { ok } from "@/lib/http";

/** GET /api/snow/exceptions?date=YYYY-MM-DD&status=pending — one row per report (REQ-SNOW-2), RLS scoped. */
export async function GET(req: Request) {
  const ctx = await apiCtx();
  if (ctx instanceof Response) return ctx;
  const sp = new URL(req.url).searchParams;
  const supabase = await createClient();
  let q = supabase
    .from("snow_reports")
    .select("id, business_id, site, report_no, service_date, crew, equipment, issues, source_row, review_status, reviewed_at, note, assignee_id")
    .order("service_date", { ascending: false })
    .order("report_no");
  if (sp.get("date")) q = q.eq("service_date", sp.get("date")!);
  if (sp.get("status")) q = q.eq("review_status", sp.get("status")!);
  const { data } = await q;
  return ok({ reports: data ?? [] });
}

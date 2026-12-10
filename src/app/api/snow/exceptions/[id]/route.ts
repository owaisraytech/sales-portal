import { z } from "zod";
import { apiCtx, canViewOps } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { audit } from "@/lib/audit";
import { fail, ok, readBody } from "@/lib/http";

const schema = z.object({
  review_status: z.enum(["pending", "reviewed"]).optional(),
  note: z.string().trim().max(500).nullish(),
  assignee_id: z.uuid().nullish(),
});

/** PATCH /api/snow/exceptions/{id} — mark reviewed, assign to crew lead, add note (REQ-SNOW-5: persists). */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await apiCtx();
  if (ctx instanceof Response) return ctx;
  const { id } = await params;
  const body = await readBody(req, schema);
  if (body instanceof Response) return body;

  const supabase = await createClient();
  const { data: report } = await supabase.from("snow_reports").select("id, business_id, review_status, note, assignee_id").eq("id", id).maybeSingle();
  if (!report) return fail(404, "Report not found");
  if (!canViewOps(ctx, report.business_id) && report.assignee_id !== ctx.userId) return fail(403, "No snow access for this business");

  const change: Record<string, unknown> = {};
  if (body.review_status) {
    change.review_status = body.review_status;
    change.reviewed_by = body.review_status === "reviewed" ? ctx.userId : null;
    change.reviewed_at = body.review_status === "reviewed" ? new Date().toISOString() : null;
  }
  if (body.note !== undefined) change.note = body.note || null;
  if (body.assignee_id !== undefined) {
    if (body.assignee_id) {
      const { data: m } = await createAdminClient().from("memberships").select("user_id").eq("user_id", body.assignee_id).eq("business_id", report.business_id).maybeSingle();
      if (!m) return fail(422, "Assignee has no access to this business", "assignee_id");
    }
    change.assignee_id = body.assignee_id || null;
  }

  const { error } = await createAdminClient().from("snow_reports").update(change).eq("id", id);
  if (error) return fail(500, "Could not save the review");
  await audit({
    actor: ctx.userId, action: "snow_review", businessId: report.business_id, itemType: "snow_report", itemId: id,
    detail: { before: { review_status: report.review_status, note: report.note, assignee_id: report.assignee_id }, after: change },
  });
  return ok({ ok: true });
}

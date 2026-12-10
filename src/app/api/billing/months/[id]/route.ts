import { z } from "zod";
import { apiCtx, canViewOps } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { audit } from "@/lib/audit";
import { fail, ok, readBody } from "@/lib/http";

const schema = z.object({
  review_status: z.enum(["pending", "reviewed", "held", "approved"]),
  note: z.string().trim().max(500).nullish(),
});

/** PATCH /api/billing/months/{id} — approve for invoicing, hold, or flag; review only, no invoices (REQ-SNOW-6). */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await apiCtx();
  if (ctx instanceof Response) return ctx;
  const { id } = await params;
  const body = await readBody(req, schema);
  if (body instanceof Response) return body;

  const supabase = await createClient();
  const { data: row } = await supabase.from("billing_months").select("id, business_id, review_status, formula_error, note").eq("id", id).maybeSingle();
  if (!row) return fail(404, "Not found");
  if (!canViewOps(ctx, row.business_id)) return fail(403, "No billing access for this business");
  // REQ-SNOW-4: a total Excel could not compute is never approved for invoicing.
  if (row.formula_error && body.review_status === "approved") return fail(409, `Excel returned ${row.formula_error}. Fix the formula in the workbook and re-import before approving.`);

  const change = { review_status: body.review_status, note: body.note ?? row.note, reviewed_by: ctx.userId, reviewed_at: new Date().toISOString() };
  const { error } = await createAdminClient().from("billing_months").update(change).eq("id", id);
  if (error) return fail(500, "Could not save");
  await audit({ actor: ctx.userId, action: "billing_review", businessId: row.business_id, itemType: "billing_month", itemId: id, detail: { before: row.review_status, after: body } });
  return ok({ ok: true });
}

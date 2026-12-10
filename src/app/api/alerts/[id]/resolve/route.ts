import { apiCtx } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/http";

/** POST /api/alerts/{id}/resolve — manual resolve by anyone who can see the alert. */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await apiCtx();
  if (ctx instanceof Response) return ctx;
  const { id } = await params;
  const supabase = await createClient();
  const { data: alert } = await supabase.from("alerts").select("id, business_id, resolved_at").eq("id", id).maybeSingle();
  if (!alert) return fail(404, "Alert not found");
  if (alert.resolved_at) return ok({ ok: true, already: true });
  await createAdminClient().from("alerts").update({ resolved_at: new Date().toISOString(), resolved_by: ctx.userId }).eq("id", id);
  await audit({ actor: ctx.userId, action: "resolve_alert", businessId: alert.business_id, itemType: "alert", itemId: id });
  return ok({ ok: true });
}

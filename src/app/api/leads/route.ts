import { z } from "zod";
import { apiCtx, roleIn } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { createLead, SalesError } from "@/lib/sales";
import { fail, ok, readBody } from "@/lib/http";

/** GET /api/leads — pipeline the user can see (RLS: managers see their business, reps their own leads). */
export async function GET() {
  const ctx = await apiCtx();
  if (ctx instanceof Response) return ctx;
  const supabase = await createClient();
  const { data } = await supabase
    .from("leads")
    .select("id, business_id, stage, flags, owner_id, owner_bot_id, source, service, properties_count, stage_changed_at, next_follow_up_at, last_activity_at, meeting_at, lost_reason, account:accounts(name, is_customer), value:lead_values(estimated_value)")
    .order("last_activity_at", { ascending: false });
  return ok({ leads: data ?? [] });
}

const createSchema = z.object({
  business_id: z.uuid(),
  company: z.string().trim().min(2).max(120),
  contact_name: z.string().trim().max(120).optional(),
  email: z.email().max(200),
  consent_basis: z.enum(["express", "implied", "none"]),
  service: z.enum(["maintenance", "snow", "both"]).optional(),
  properties_count: z.number().int().min(0).max(10000).optional(),
  estimated_value: z.number().min(0).max(100_000_000).optional(),
});

/** POST /api/leads — create a lead after dedupe, existing-customer and do-not-contact checks (REQ-SALES-2). */
export async function POST(req: Request) {
  const ctx = await apiCtx();
  if (ctx instanceof Response) return ctx;
  const body = await readBody(req, createSchema);
  if (body instanceof Response) return body;
  if (!roleIn(ctx, body.business_id)) return fail(403, "No access to this business");
  try {
    return ok({ id: await createLead(ctx, body) }, 201);
  } catch (e) {
    if (e instanceof SalesError) return fail(e.status, e.message);
    throw e;
  }
}

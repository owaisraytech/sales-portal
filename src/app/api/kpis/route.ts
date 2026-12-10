import { apiCtx, canSeeRevenue } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import * as K from "@/lib/kpis";
import { ok } from "@/lib/http";

/** GET /api/kpis?period=30d&business=gdb — dashboard metrics (RLS; revenue only when permitted). */
export async function GET(req: Request) {
  const ctx = await apiCtx();
  if (ctx instanceof Response) return ctx;
  const sp = new URL(req.url).searchParams;
  const supabase = await createClient();
  const period = K.periodFrom(sp.get("period") ?? undefined);
  const biz = sp.get("business");
  const businessIds = ctx.memberships.filter((m) => !biz || m.business.slug === biz).map((m) => m.business_id);
  const q = { supabase, period, businessIds };
  const showRevenue = businessIds.some((b) => canSeeRevenue(ctx, b));
  const [leads, outreach, emails, proposals, deals, revenue, properties, ops, funnel, agents] = await Promise.all([
    K.leadsGenerated(q), K.outreachActivities(q), K.emailStats(q), K.proposalsSent(q), K.dealsClosed(q),
    showRevenue ? K.revenue(q) : Promise.resolve(null), K.propertiesUnderContract(q), K.opsHealth(q), K.funnel(q), K.agentPerformance(q),
  ]);
  return ok({
    period, leads, outreach, emails, deals, properties, ops, funnel, agents,
    proposals: showRevenue ? proposals : { count: proposals.count },
    ...(revenue ? { revenue } : {}),
  });
}

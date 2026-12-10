import { after } from "next/server";
import { apiCtx, isManagerOf } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { fail, ok } from "@/lib/http";
import { audit } from "@/lib/audit";
import { executeRun, loadBrief, startRun } from "@/lib/research/run";
import { xaiConfigured } from "@/lib/research/xai";

export const dynamic = "force-dynamic";
// A research run (Grok searching the web) can take a few minutes; it continues after the response.
export const maxDuration = 300;

/** GET /api/research/runs — latest runs the user can see (RLS). */
export async function GET() {
  const ctx = await apiCtx();
  if (ctx instanceof Response) return ctx;
  const supabase = await createClient();
  const { data } = await supabase
    .from("research_runs")
    .select("id, trigger, status, model, found, kept, removed_duplicates, removed_customers, removed_no_source, cost_usd, error, started_at, finished_at")
    .order("started_at", { ascending: false })
    .limit(20);
  return ok({ runs: data ?? [] });
}

/** POST /api/research/runs — start a research run now (owners and managers). Returns at once; the run continues in the background. */
export async function POST() {
  const ctx = await apiCtx();
  if (ctx instanceof Response) return ctx;
  if (!xaiConfigured()) return fail(503, "Grok is not connected: XAI_API_KEY is missing on the server.");
  const brief = await loadBrief();
  const { data: biz } = await createAdminClient().from("businesses").select("id").eq("slug", brief.business_slug).single();
  if (!biz || !isManagerOf(ctx, biz.id)) return fail(403, "Only owners and managers can start a research run");

  const { runId, alreadyRunning } = await startRun({ trigger: "manual", userId: ctx.userId });
  if (!alreadyRunning) {
    await audit({ actor: ctx.userId, action: "start_research_run", businessId: biz.id, itemType: "research_run", itemId: runId });
    after(() => executeRun(runId));
  }
  return ok({ run_id: runId, already_running: alreadyRunning }, 202);
}

import { apiCtx } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { buildDigest } from "@/lib/data/digest";
import { ok } from "@/lib/http";

/** GET /api/digests/latest?biz= — the daily report for the signed-in user (RLS scoped). */
export async function GET(req: Request) {
  const ctx = await apiCtx();
  if (ctx instanceof Response) return ctx;
  const biz = new URL(req.url).searchParams.get("biz") ?? undefined;
  const sections = await buildDigest(await createClient(), biz);
  return ok({ generated_at: new Date().toISOString(), sections });
}

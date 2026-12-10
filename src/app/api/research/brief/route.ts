import { apiCtx, isOwnerOf } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { fail, ok, readBody } from "@/lib/http";
import { audit } from "@/lib/audit";
import { briefSchema } from "@/lib/research/brief";
import { ensureResearchBot, loadBrief } from "@/lib/research/run";

/** PATCH /api/research/brief — owners edit what the research bot looks for. */
export async function PATCH(req: Request) {
  const ctx = await apiCtx();
  if (ctx instanceof Response) return ctx;
  const body = await readBody(req, briefSchema);
  if (body instanceof Response) return body;
  const admin = createAdminClient();
  const { data: biz } = await admin.from("businesses").select("id").eq("slug", body.business_slug).single();
  if (!biz || !isOwnerOf(ctx, biz.id)) return fail(403, "Only owners can change the research brief");

  const before = await loadBrief(admin);
  const { error } = await admin.from("settings").upsert({ key: "research_brief", value: body });
  if (error) return fail(500, "Could not save the research brief");
  await ensureResearchBot(admin, biz.id, body); // keeps the bot's check-in time in step with the nightly run
  await audit({ actor: ctx.userId, action: "edit_research_brief", businessId: biz.id, itemType: "settings", itemId: "research_brief", detail: { before, after: body } });
  return ok({ ok: true });
}

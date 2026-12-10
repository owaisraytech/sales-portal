import { apiCtx, isOwnerOf } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { issueKey } from "@/lib/bots-admin";
import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/http";

/**
 * POST /api/bots/{id}/rotate-key — new key, old key revoked; the plain key is returned once.
 * POST with ?revoke=1 revokes the active key without issuing a new one.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await apiCtx();
  if (ctx instanceof Response) return ctx;
  const { id } = await params;
  const admin = createAdminClient();
  const { data: bot } = await admin.from("bots").select("id, business_id, public_id").eq("id", id).maybeSingle();
  if (!bot) return fail(404, "Bot not found");
  if (!isOwnerOf(ctx, bot.business_id)) return fail(403, "Only an owner of this business can manage keys");

  if (new URL(req.url).searchParams.get("revoke") === "1") {
    await admin.from("bot_keys").update({ revoked_at: new Date().toISOString() }).eq("bot_id", id).is("revoked_at", null);
    await admin.from("bots").update({ key_prefix: null }).eq("id", id);
    await audit({ actor: ctx.userId, action: "revoke_key", businessId: bot.business_id, itemType: "bot", itemId: id });
    return ok({ revoked: true });
  }

  const apiKey = await issueKey(id, ctx.userId);
  await audit({ actor: ctx.userId, action: "rotate_key", businessId: bot.business_id, itemType: "bot", itemId: id });
  return ok({ bot_id: bot.public_id, api_key: apiKey });
}

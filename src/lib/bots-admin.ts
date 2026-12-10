import "server-only";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { generateBotKey } from "@/lib/keys";

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "use HH:MM (24h)");

export const botSettingsSchema = z.object({
  name: z.string().trim().min(1).max(40),
  owner_id: z.uuid(),
  teammates: z.array(z.uuid()).max(20).default([]),
  schedule_times: z.array(hhmm).max(6).default([]),
  method: z.enum(["webhook", "export", "manual"]),
  dispatch_url: z.union([z.url({ protocol: /^https$/ }).max(500), z.literal(""), z.null()]).optional(),
});

export const createBotSchema = botSettingsSchema.extend({
  template: z.string().min(1).max(32),
  business_id: z.uuid(),
});

/** Owner and teammates must belong to the bot's business. */
export async function checkMembers(businessId: string, userIds: string[]) {
  const admin = createAdminClient();
  const { data } = await admin.from("memberships").select("user_id").eq("business_id", businessId).in("user_id", userIds);
  const found = new Set((data ?? []).map((m) => m.user_id));
  return userIds.filter((u) => !found.has(u));
}

/** Issue a new key for a bot, revoking any active key (REQ-ADM-3: plain key returned once). */
export async function issueKey(botId: string, actor: string) {
  const admin = createAdminClient();
  const { key, hash, prefix } = generateBotKey();
  await admin.from("bot_keys").update({ revoked_at: new Date().toISOString() }).eq("bot_id", botId).is("revoked_at", null);
  const { error } = await admin.from("bot_keys").insert({ bot_id: botId, key_hash: hash, key_prefix: prefix, created_by: actor });
  if (error) throw error;
  await admin.from("bots").update({ key_prefix: prefix, updated_at: new Date().toISOString() }).eq("id", botId);
  return key;
}

/** bot_est_01, bot_est_02, … */
export async function nextPublicId(prefix: string) {
  const admin = createAdminClient();
  const { data } = await admin.from("bots").select("public_id").like("public_id", `bot\\_${prefix}\\_%`);
  const max = (data ?? []).reduce((m, b) => Math.max(m, Number(b.public_id.split("_").at(-1)) || 0), 0);
  return `bot_${prefix}_${String(max + 1).padStart(2, "0")}`;
}

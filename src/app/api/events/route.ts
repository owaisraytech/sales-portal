import { after, NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { hashKey } from "@/lib/keys";
import { eventSchema, firstIssue } from "@/lib/events/schema";
import { ingestEvent } from "@/lib/events/ingest";
import { deliverAlerts } from "@/lib/alerts/teams";
import { rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 32 * 1024;

const json = (body: unknown, status = 200, headers?: Record<string, string>) =>
  NextResponse.json(body, { status, headers });

/**
 * POST /api/events — the single endpoint every bot reports to (section 6).
 * Auth: Authorization: Bearer <bot key>. Responses are always JSON and never echo secrets (REQ-API-10).
 */
export async function POST(req: NextRequest) {
  // REQ-API-1: authenticate by hashing the bearer key.
  const header = req.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  if (!match) return json({ error: "unauthorized", message: "Missing bearer key" }, 401);

  const keyHash = hashKey(match[1]);
  const limit = rateLimit(keyHash);
  if (!limit.ok) return json({ error: "rate_limited" }, 429, { "Retry-After": String(limit.retryAfter ?? 60) });

  const admin = createAdminClient();
  const { data: keyRow } = await admin
    .from("bot_keys")
    .select("bot_id, revoked_at, bot:bots(id, public_id, business_id, state, business:businesses(name, slug))")
    .eq("key_hash", keyHash)
    .maybeSingle();

  const bot = keyRow?.bot as unknown as
    | { id: string; public_id: string; business_id: string; state: string; business: { name: string; slug: string } }
    | undefined;
  // REQ-API-2: revoked or unknown keys → 401.
  if (!keyRow || keyRow.revoked_at || !bot) return json({ error: "unauthorized", message: "Bad or revoked key" }, 401);

  // Parse + validate (422 with the failing field).
  const raw = await req.text();
  if (Buffer.byteLength(raw, "utf8") > MAX_BODY_BYTES) return json({ error: "payload_too_large" }, 413);
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return json({ error: "unprocessable", field: "body", message: "Body is not valid JSON" }, 422);
  }
  const parsed = eventSchema.safeParse(body);
  if (!parsed.success) return json({ error: "unprocessable", ...firstIssue(parsed.error) }, 422);
  const event = parsed.data;

  // REQ-API-1: the bot_id in the body must match the key's bot.
  if (event.bot_id && event.bot_id !== bot.public_id) {
    return json({ error: "forbidden", field: "bot_id", message: "bot_id does not match this key" }, 403);
  }
  // 403: bot not allowed for this business.
  if (event.business && ![bot.business.name, bot.business.slug].includes(event.business)) {
    return json({ error: "forbidden", field: "business", message: "Bot is not allowed for this business" }, 403);
  }

  const isTest = req.nextUrl.searchParams.get("test") === "1" || event.status === "test";
  const result = await ingestEvent({ botId: bot.id, event, isTest, origin: "bot" });

  if ("error" in result) {
    return json({ error: result.error, field: result.field, message: result.message }, result.http_status);
  }
  if (!result.accepted) {
    // REQ-API-3: duplicate → 200, nothing else happens.
    return json({ accepted: false, duplicate: true, event_id: result.event_id });
  }

  // Teams delivery runs after the response is sent; the alert row already exists.
  if (result.new_alert_ids.length) after(() => deliverAlerts(result.new_alert_ids));

  return json({
    accepted: true,
    event_id: result.event_id,
    task_ref: result.task_ref,
    task_progress: result.task_progress,
    task_status: result.task_status,
    is_test: isTest,
  });
}

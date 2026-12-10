import { apiCtx, isOwnerOf } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadRoster } from "@/lib/data/bots";
import { createBotSchema, checkMembers, issueKey, nextPublicId } from "@/lib/bots-admin";
import { audit } from "@/lib/audit";
import { fail, ok, readBody } from "@/lib/http";

/** GET /api/bots — roster the user can see (RLS). */
export async function GET(req: Request) {
  const ctx = await apiCtx();
  if (ctx instanceof Response) return ctx;
  const biz = new URL(req.url).searchParams.get("biz") ?? undefined;
  const roster = await loadRoster(await createClient(), { businessSlug: biz });
  return ok({ bots: roster.map(({ lastEvent, ...b }) => ({ ...b, last_update: lastEvent?.occurred_at ?? null, last_summary: lastEvent?.summary ?? null })) });
}

/** POST /api/bots — register a bot from "Add bot" (owners only). Returns the key once (REQ-ADM-3). */
export async function POST(req: Request) {
  const ctx = await apiCtx();
  if (ctx instanceof Response) return ctx;
  const body = await readBody(req, createBotSchema);
  if (body instanceof Response) return body;
  if (!isOwnerOf(ctx, body.business_id)) return fail(403, "Only an owner of this business can add bots");

  const admin = createAdminClient();
  const { data: tpl } = await admin.from("bot_templates").select("key, workflow_key, public_prefix").eq("key", body.template).maybeSingle();
  if (!tpl) return fail(422, "Unknown template", "template");

  const teammates = [...new Set(body.teammates.filter((t) => t !== body.owner_id))];
  const missing = await checkMembers(body.business_id, [body.owner_id, ...teammates]);
  if (missing.length) return fail(422, "Owner and teammates must have access to the bot's business", "teammates");

  let bot: { id: string; public_id: string } | null = null;
  for (let attempt = 0; attempt < 3 && !bot; attempt++) {
    const public_id = await nextPublicId(tpl.public_prefix);
    const { data, error } = await admin
      .from("bots")
      .insert({
        public_id,
        name: body.name,
        template: tpl.key,
        workflow_key: tpl.workflow_key,
        business_id: body.business_id,
        owner_id: body.owner_id,
        schedule: body.schedule_times.length ? { times: body.schedule_times } : { times: [], label: "On each update" },
        method: body.method,
        dispatch_url: body.dispatch_url || null,
        state: "draft",
      })
      .select("id, public_id")
      .single();
    if (data) bot = data;
    else if (error?.code !== "23505") return fail(500, "Could not create the bot");
  }
  if (!bot) return fail(409, "Could not allocate a bot id, try again");

  if (teammates.length) await admin.from("bot_members").insert(teammates.map((user_id) => ({ bot_id: bot.id, user_id })));
  const apiKey = await issueKey(bot.id, ctx.userId);
  await audit({ actor: ctx.userId, action: "create_bot", businessId: body.business_id, itemType: "bot", itemId: bot.id, detail: { ...body } });

  return ok({ id: bot.id, bot_id: bot.public_id, api_key: apiKey, test_url: "/api/events?test=1" }, 201);
}

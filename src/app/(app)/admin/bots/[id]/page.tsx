import Link from "next/link";
import { notFound } from "next/navigation";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireOwner, loadAdminOptions, SCHEDULES } from "@/lib/data/admin";
import { isOwnerOf } from "@/lib/auth";
import { fmtDateTime } from "@/lib/format";
import { PageHead } from "@/components/ui";
import { BotSettings } from "./settings-form";

export default async function BotSettingsPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireOwner();
  const { id } = await params;
  const admin = createAdminClient();
  const { data: bot } = await admin
    .from("bots")
    .select("*, tpl:bot_templates(name, test_summary), business:businesses(name), members:bot_members(user_id)")
    .eq("id", id)
    .maybeSingle();
  // Checked in server code before any service-role data is shown (REQ-ARCH-2).
  if (!bot || !isOwnerOf(ctx, bot.business_id)) notFound();

  const [{ data: keys }, options] = await Promise.all([
    admin.from("bot_keys").select("id, key_prefix, created_at, revoked_at").eq("bot_id", id).order("created_at", { ascending: false }),
    loadAdminOptions(ctx),
  ]);

  return (
    <div>
      <PageHead eyebrow={`Admin / Bots / ${bot.public_id}`} title={`${bot.name} settings`}>
        <Link className="btn" href={`/command-center?bot=${bot.public_id}`}>See on Bots page</Link>
        <Link className="btn" href="/admin/bots">← Bots</Link>
      </PageHead>
      <p className="muted mt-1">
        {bot.business.name} · {bot.tpl.name} template (locked) · created {fmtDateTime(bot.created_at)} · test update{" "}
        {bot.test_event_at ? `received ${fmtDateTime(bot.test_event_at)}` : "not received yet"}
      </p>
      <BotSettings
        bot={{
          id: bot.id,
          public_id: bot.public_id,
          name: bot.name,
          owner_id: bot.owner_id,
          business_id: bot.business_id,
          state: bot.state,
          method: bot.method,
          dispatch_url: bot.dispatch_url,
          schedule_times: bot.schedule?.times ?? [],
          teammates: (bot.members as { user_id: string }[]).map((m) => m.user_id).filter((u) => u !== bot.owner_id),
          tested: !!bot.test_event_at,
          test_summary: bot.tpl.test_summary,
        }}
        people={options.people.filter((p) => p.business_id === bot.business_id)}
        schedules={SCHEDULES}
        keys={keys ?? []}
      />
    </div>
  );
}

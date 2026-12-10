import { after, NextResponse, type NextRequest } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { deliverAlerts, postTeamsText, alertsEnabled } from "@/lib/alerts/teams";
import { buildDigest, digestLines } from "@/lib/data/digest";
import { TZ } from "@/lib/format";
import { executeRun, maybeStartNightlyResearch } from "@/lib/research/run";

export const dynamic = "force-dynamic";
// The nightly research run continues after the response (see after()).
export const maxDuration = 300;

function authorized(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const given = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * GET /api/cron/checks — run every 5 minutes (Vercel Cron or Supabase pg_cron + pg_net).
 * 1. Missed-step timers and stale bots (run_checks)   2. Follow-up due / dormant leads (run_sales_checks)
 * 3. Teams delivery for new alerts                     4. Digest at the configured Edmonton times (REQ-ALERT-3)
 * 5. Nightly prospect research (once a night, at the research brief run time)
 */
export async function GET(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const admin = createAdminClient();

  const [ops, sales] = await Promise.all([admin.rpc("run_checks"), admin.rpc("run_sales_checks")]);
  if (ops.error || sales.error) {
    return NextResponse.json({ error: "checks_failed", message: ops.error?.message ?? sales.error?.message }, { status: 500 });
  }
  const newAlerts: string[] = ops.data?.new_alert_ids ?? [];
  await deliverAlerts(newAlerts);

  const digest = await maybeSendDigest(admin, req.nextUrl.searchParams.get("digest") === "now");
  let research: string | null = null;
  try {
    research = await maybeStartNightlyResearch();
    if (research) after(() => executeRun(research!));
  } catch (e) {
    console.error("nightly research could not start", (e as Error).message);
  }
  return NextResponse.json({ ok: true, ...ops.data, ...sales.data, digest, research_run: research });
}

export const POST = GET;

/** Send the owner digest once per configured slot (default 08:00, 12:00, 16:00 Edmonton). */
async function maybeSendDigest(admin: ReturnType<typeof createAdminClient>, force: boolean) {
  const { data: rows } = await admin.from("settings").select("key, value").in("key", ["digest_times", "digest_last_slot"]);
  const times: string[] = (rows?.find((r) => r.key === "digest_times")?.value as string[]) ?? ["08:00", "12:00", "16:00"];
  const lastSlot = rows?.find((r) => r.key === "digest_last_slot")?.value as string | undefined;

  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false })
      .formatToParts(new Date())
      .map((p) => [p.type, p.value]),
  );
  const nowMin = Number(parts.hour) * 60 + Number(parts.minute);
  const slot = times.find((t) => {
    const [h, m] = t.split(":").map(Number);
    return nowMin >= h * 60 + m && nowMin < h * 60 + m + 15;
  });
  const slotId = `${parts.year}-${parts.month}-${parts.day} ${slot}`;
  if (!force && (!slot || slotId === lastSlot)) return { sent: false };

  // The cron digest is the owner copy: built with the service role, so it covers both businesses.
  const sections = await buildDigest(admin);
  const sent = alertsEnabled() ? await postTeamsText(`The Eye · Daily report (${slot ?? "on demand"})`, digestLines(sections)) : false;
  if (!force) await admin.from("settings").upsert({ key: "digest_last_slot", value: slotId });
  return { sent, slot: slot ?? "forced", owners: sections.length };
}

import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * KPI definitions (section 4.7). Every metric is computed from stored rows the signed-in
 * user can read (RLS), so each number traces back to its source records (REQ-KPI-3).
 * Definitions marked (to agree) need the owner's sign-off before they are final.
 */

export type Period = { from: string | null; label: string };

export function periodFrom(key: string | undefined): Period {
  const days = { "7d": 7, "30d": 30, "90d": 90 }[key ?? "30d"];
  if (!days) return { from: null, label: "All time" };
  return { from: new Date(Date.now() - days * 86400_000).toISOString(), label: `Last ${days} days` };
}

type Q = { supabase: SupabaseClient; period: Period; businessIds: string[] };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const inPeriod = <T,>(q: T, col: string, p: Period): T => (p.from ? (q as any).gte(col, p.from) : q);

/** Leads generated = count(leads.created_at in period) â€” by source and agent (CRM). */
export async function leadsGenerated({ supabase, period, businessIds }: Q) {
  const { data } = await inPeriod(supabase.from("leads").select("id, source, owner_id, owner_bot_id").in("business_id", businessIds), "created_at", period);
  return data?.length ?? 0;
}

/** Outreach activities = count(activities where type in email_sent, call, meeting_booked, in period). */
export async function outreachActivities({ supabase, period, businessIds }: Q) {
  const { data } = await inPeriod(
    supabase.from("activities").select("id, lead:leads!inner(business_id)").in("type", ["email_sent", "call", "meeting_booked"]).in("lead.business_id", businessIds),
    "occurred_at",
    period,
  );
  return data?.length ?? 0;
}

/**
 * Emails: sent = outbound with sent_at in period; delivered = sent âˆ’ bounced;
 * replied = sent emails with replied_at; reply rate = replied Ã· delivered.
 */
export async function emailStats({ supabase, period, businessIds }: Q) {
  const { data } = await inPeriod(
    supabase.from("emails").select("id, delivery_status, replied_at, lead:leads!inner(business_id)").eq("direction", "outbound").not("sent_at", "is", null).in("lead.business_id", businessIds),
    "sent_at",
    period,
  );
  const sent = data?.length ?? 0;
  const bounced = (data ?? []).filter((e) => e.delivery_status === "bounced").length;
  const replied = (data ?? []).filter((e) => e.replied_at).length;
  const delivered = sent - bounced;
  return { sent, delivered, bounced, replied, replyRate: delivered ? replied / delivered : null };
}

/** Proposals sent = count(proposals.sent_at in period); value = sum(value) (revenue-gated). */
export async function proposalsSent({ supabase, period, businessIds }: Q) {
  const { data } = await inPeriod(supabase.from("proposals").select("id, value").in("business_id", businessIds).not("sent_at", "is", null), "sent_at", period);
  return { count: data?.length ?? 0, value: (data ?? []).reduce((s, p) => s + Number(p.value ?? 0), 0) };
}

/** Deals: won = leads moved to won in period; lost likewise; win rate = won Ã· (won + lost). */
export async function dealsClosed({ supabase, period, businessIds }: Q) {
  const { data } = await inPeriod(supabase.from("leads").select("id, stage").in("stage", ["won", "lost"]).in("business_id", businessIds), "stage_changed_at", period);
  const won = (data ?? []).filter((l) => l.stage === "won").length;
  const lost = (data ?? []).filter((l) => l.stage === "lost").length;
  return { won, lost, winRate: won + lost ? won / (won + lost) : null };
}

/**
 * Revenue (to agree) = sum(deals.contract_value) for deals won in period, split by service type.
 * deals is readable only by owners and users granted see_revenue (REQ-RLS-4); others get 0 rows.
 */
export async function revenue({ supabase, period, businessIds }: Q) {
  const { data } = await inPeriod(supabase.from("deals").select("contract_value, service_type").in("business_id", businessIds), "won_at", period);
  const by = { maintenance: 0, snow: 0, supply: 0 };
  for (const d of data ?? []) {
    const k = (d.service_type ?? "maintenance") as keyof typeof by;
    if (k in by) by[k] += Number(d.contract_value ?? 0);
  }
  return { total: by.maintenance + by.snow + by.supply, ...by };
}

/** Properties under contract = winter-workbook active rows (settings.active_contracts, 104 today); target from settings (to agree). */
export async function propertiesUnderContract({ supabase }: Q) {
  const { data } = await supabase.from("settings").select("key, value").in("key", ["active_contracts", "property_target"]);
  const get = (k: string) => Number(data?.find((r) => r.key === k)?.value ?? 0);
  return { active: get("active_contracts"), target: get("property_target") };
}

/** Ops health = open alerts, overdue bots, snow reports not reviewed, billing rows held, alerts resolved in period. */
export async function opsHealth({ supabase, period, businessIds }: Q) {
  const [alerts, overdue, snow, billing, resolved] = await Promise.all([
    supabase.from("alerts").select("id", { count: "exact", head: true }).is("resolved_at", null).in("business_id", businessIds),
    supabase.from("bots").select("id", { count: "exact", head: true }).not("overdue_since", "is", null).in("business_id", businessIds),
    supabase.from("snow_reports").select("id", { count: "exact", head: true }).eq("review_status", "pending").in("business_id", businessIds),
    supabase.from("billing_months").select("id", { count: "exact", head: true }).not("formula_error", "is", null).neq("review_status", "reviewed").in("business_id", businessIds),
    inPeriod(supabase.from("alerts").select("id", { count: "exact", head: true }).not("resolved_at", "is", null).in("business_id", businessIds), "resolved_at", period),
  ]);
  return { openAlerts: alerts.count ?? 0, overdueBots: overdue.count ?? 0, snowToReview: snow.count ?? 0, billingHeld: billing.count ?? 0, alertsResolved: resolved.count ?? 0 };
}

/** Funnel counts per stage (current snapshot, not period-bound). */
export async function funnel({ supabase, businessIds }: Q) {
  const { data } = await supabase.from("leads").select("stage").in("business_id", businessIds);
  const counts: Record<string, number> = {};
  for (const l of data ?? []) counts[l.stage] = (counts[l.stage] ?? 0) + 1;
  return counts;
}

/**
 * Agent performance (per person and per bot): leads owned, contacted (email_sent activities),
 * replies (email_received), meetings (meeting_booked), won. Conversion = won Ã· leads.
 */
export async function agentPerformance({ supabase, period, businessIds }: Q) {
  const [{ data: leads }, { data: acts }] = await Promise.all([
    supabase.from("leads").select("id, stage, owner:profiles!leads_owner_id_fkey(full_name), bot:bots(name)").in("business_id", businessIds),
    inPeriod(supabase.from("activities").select("lead_id, type").in("type", ["email_sent", "email_received", "meeting_booked"]), "occurred_at", period),
  ]);
  type Row = { agent: string; kind: "person" | "bot"; leads: number; contacted: number; replies: number; meetings: number; won: number };
  const rows = new Map<string, Row>();
  const bump = (agent: string, kind: Row["kind"], key: keyof Omit<Row, "agent" | "kind">) => {
    const r = rows.get(`${kind}:${agent}`) ?? { agent, kind, leads: 0, contacted: 0, replies: 0, meetings: 0, won: 0 };
    r[key] += 1;
    rows.set(`${kind}:${agent}`, r);
  };
  const typed = (leads ?? []) as unknown as { id: string; stage: string; owner: { full_name: string } | null; bot: { name: string } | null }[];
  for (const l of typed) {
    const agents: [string, Row["kind"]][] = [];
    if (l.owner) agents.push([l.owner.full_name, "person"]);
    if (l.bot) agents.push([l.bot.name, "bot"]);
    for (const [a, k] of agents) {
      bump(a, k, "leads");
      if (l.stage === "won") bump(a, k, "won");
      for (const act of (acts ?? []).filter((x) => x.lead_id === l.id)) {
        bump(a, k, act.type === "email_sent" ? "contacted" : act.type === "email_received" ? "replies" : "meetings");
      }
    }
  }
  return [...rows.values()].sort((a, b) => a.kind.localeCompare(b.kind) || a.agent.localeCompare(b.agent));
}

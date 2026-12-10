import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

export type LeadCard = {
  id: string;
  business_id: string;
  stage: string;
  flags: string[];
  service: string | null;
  properties_count: number | null;
  stage_changed_at: string;
  next_follow_up_at: string | null;
  last_activity_at: string;
  meeting_at: string | null;
  lost_reason: string | null;
  account: { name: string; is_customer: boolean; is_fictional: boolean };
  owner: { full_name: string } | null;
  bot: { name: string } | null;
  value: { estimated_value: number | null } | null; // null when RLS hides revenue
  pending: { id: string; item_type: string }[];
  queued: { id: string }[];
};

export async function loadPipeline(supabase: SupabaseClient, businessSlug?: string) {
  const q = supabase
    .from("leads")
    .select(
      "id, business_id, stage, flags, service, properties_count, stage_changed_at, next_follow_up_at, last_activity_at, meeting_at, lost_reason, " +
        "account:accounts(name, is_customer, is_fictional), owner:profiles!leads_owner_id_fkey(full_name), bot:bots(name), value:lead_values(estimated_value), " +
        "pending:approvals(id, item_type, decision), queued:emails(id, delivery_status, direction), business:businesses(slug)",
    )
    .order("last_activity_at", { ascending: false });
  const { data, error } = await q;
  if (error) throw error;
  type Raw = Omit<LeadCard, "pending" | "queued"> & {
    pending: { id: string; item_type: string; decision: string }[];
    queued: { id: string; delivery_status: string; direction: string }[];
    business: { slug: string };
  };
  return ((data ?? []) as unknown as Raw[])
    .filter((l) => !businessSlug || l.business.slug === businessSlug)
    .map((l) => ({
      ...l,
      pending: l.pending.filter((p) => p.decision === "pending"),
      queued: l.queued.filter((e) => e.direction === "outbound" && e.delivery_status === "queued"),
    })) as LeadCard[];
}

/** The one next step shown on each card (prototype wording where it exists). */
export function nextStep(l: LeadCard) {
  if (l.flags.includes("opted_out")) return "Opted out Â· no outreach";
  if (l.pending.length) return l.pending[0].item_type === "reactivation" ? "Review the reactivation draft" : "Review the draft before outreach.";
  if (l.queued.length) return "Ready for the simulated send.";
  if (l.stage === "contacted" && l.next_follow_up_at) return "Follow-up due unless the prospect replies.";
  if (l.stage === "replied") return "Propose meeting times and book a site walk.";
  if (l.stage === "meeting_booked") return "Site walk â†’ Estimator â†’ proposal.";
  if (l.stage === "proposal_sent") return "Follow up on the proposal.";
  if (l.stage === "new_lead") return "Create an outreach draft.";
  if (l.stage === "lost") return `Lost Â· ${l.lost_reason ?? ""}`;
  return "â€”";
}

export const daysSince = (iso: string) => Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 86400_000));

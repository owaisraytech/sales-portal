import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { isManagerOf, type Ctx } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { domainOf, normName } from "./normalize";
import { closeRunIfReviewed } from "./run";

export const REJECT_REASONS = [
  "Too small",
  "Outside service area",
  "Wrong property type",
  "Existing customer",
  "Already in contact",
  "Information looks wrong",
  "Other",
] as const;

export class ResearchError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

type Contact = { name: string | null; role: string | null; email: string | null; phone: string | null; source_url: string };

const KIND: Record<string, string> = { property_management: "property_manager", new_build: "developer" };

async function loadForDecision(ctx: Ctx, id: string) {
  const admin = createAdminClient();
  const { data: f } = await admin.from("research_findings").select("*, run:research_runs(bot_id)").eq("id", id).maybeSingle();
  if (!f) throw new ResearchError(404, "Prospect not found");
  // Same rule as the Research inbox buttons: owners and managers decide.
  if (!isManagerOf(ctx, f.business_id)) throw new ResearchError(403, "Only owners and managers can decide on prospects");
  return { admin, f };
}

/** Accept: create the account, its contacts and a lead owned by `ownerId`, linked back to the finding. */
export async function acceptFinding(ctx: Ctx, id: string, ownerId: string) {
  const { admin, f } = await loadForDecision(ctx, id);
  if (f.status !== "new") throw new ResearchError(409, "This prospect was already decided.");
  const { data: m } = await admin.from("memberships").select("user_id").eq("business_id", f.business_id).eq("user_id", ownerId).maybeSingle();
  if (!m) throw new ResearchError(422, "The lead owner must belong to this business");

  // Customer and duplicate check at decision time (the inbox may be days old).
  const { data: accounts } = await admin.from("accounts").select("id, name, website, is_customer").eq("business_id", f.business_id);
  const name = normName(f.name);
  const match = (accounts ?? []).find((a) => normName(a.name) === name || (f.domain && domainOf(a.website) === f.domain));
  if (match?.is_customer) throw new ResearchError(409, `${match.name} is an existing customer and is excluded from outreach.`);
  if (match) {
    const { data: open } = await admin.from("leads").select("id").eq("account_id", match.id).not("stage", "in", "(won,lost)").limit(1);
    if (open?.length) throw new ResearchError(409, `${match.name} already has an open lead.`);
  }

  // Claim the finding first so a double click cannot create two leads.
  const now = new Date().toISOString();
  const { data: claimed } = await admin.from("research_findings").update({ status: "accepted", decided_by: ctx.userId, decided_at: now }).eq("id", id).eq("status", "new").select("id");
  if (!claimed?.length) throw new ResearchError(409, "This prospect was already decided.");

  try {
    const accountId =
      match?.id ??
      (await admin.from("accounts").insert({ business_id: f.business_id, name: f.name, kind: KIND[f.property_type] ?? "other", website: f.website }).select("id").single()).data?.id;
    if (!accountId) throw new Error("account");

    const contacts = (f.contacts as Contact[]) ?? [];
    let primary: string | null = null;
    for (const c of contacts) {
      const { data: row } = await admin
        .from("contacts")
        .insert({
          account_id: accountId, full_name: c.name, title: c.role, email: c.email, phone: c.phone,
          // A business address the organisation publishes itself = implied consent under CASL (conspicuous publication),
          // only for messages relevant to the person's role. Recorded with its source page.
          consent_basis: c.email ? "implied" : "none",
        })
        .select("id")
        .single();
      if (row && !primary && c.email) primary = row.id;
      if (row && !primary) primary = row.id;
    }

    const { data: lead, error } = await admin
      .from("leads")
      .insert({
        business_id: f.business_id, account_id: accountId, contact_id: primary, owner_id: ownerId,
        owner_bot_id: (f.run as { bot_id: string | null } | null)?.bot_id ?? null, source: "Research bot", service: "snow",
      })
      .select("id")
      .single();
    if (error || !lead) throw new Error("lead");
    await admin.from("lead_values").insert({ lead_id: lead.id, business_id: f.business_id, estimated_value: null });
    await admin.from("activities").insert({
      lead_id: lead.id, type: "created", actor_user: ctx.userId, actor_bot: (f.run as { bot_id: string | null } | null)?.bot_id ?? null,
      summary: `Found by the research bot (fit ${f.fit_score}) and accepted by ${ctx.fullName}.`,
      details: { finding_id: f.id, sources: f.sources },
    });
    await admin.from("research_findings").update({ lead_id: lead.id }).eq("id", id);
    await audit({ actor: ctx.userId, action: "accept_prospect", businessId: f.business_id, itemType: "research_finding", itemId: id, detail: { lead_id: lead.id, name: f.name } });
    await closeRunIfReviewed(f.run_id);
    return lead.id as string;
  } catch {
    // Put it back in the inbox; nothing half-made is left visible as accepted.
    await admin.from("research_findings").update({ status: "new", decided_by: null, decided_at: null }).eq("id", id);
    throw new ResearchError(500, "Could not create the lead. The prospect is back in the inbox.");
  }
}

export async function rejectFinding(ctx: Ctx, id: string, reason: string, note: string | null) {
  const { admin, f } = await loadForDecision(ctx, id);
  const { data } = await admin
    .from("research_findings")
    .update({ status: "rejected", reject_reason: reason, reject_note: note, decided_by: ctx.userId, decided_at: new Date().toISOString() })
    .eq("id", id)
    .eq("status", "new")
    .select("id");
  if (!data?.length) throw new ResearchError(409, "This prospect was already decided.");
  await audit({ actor: ctx.userId, action: "reject_prospect", businessId: f.business_id, itemType: "research_finding", itemId: id, detail: { reason, note } });
  await closeRunIfReviewed(f.run_id);
}

/** Undo a rejection: the prospect goes back to the inbox. */
export async function reopenFinding(ctx: Ctx, id: string) {
  const { admin, f } = await loadForDecision(ctx, id);
  const { data } = await admin
    .from("research_findings")
    .update({ status: "new", reject_reason: null, reject_note: null, decided_by: null, decided_at: null })
    .eq("id", id)
    .eq("status", "rejected")
    .select("id");
  if (!data?.length) throw new ResearchError(409, "Only rejected prospects can be put back.");
  await audit({ actor: ctx.userId, action: "reopen_prospect", businessId: f.business_id, itemType: "research_finding", itemId: id });
}

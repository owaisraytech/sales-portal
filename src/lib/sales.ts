import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { isManagerOf, type Ctx } from "@/lib/auth";
import { audit } from "@/lib/audit";

export const STAGES = [
  { key: "new_lead", label: "New lead" },
  { key: "draft_approved", label: "Draft approved" },
  { key: "contacted", label: "Contacted" },
  { key: "replied", label: "Replied / Interested" },
  { key: "meeting_booked", label: "Meeting / site walk booked" },
  { key: "proposal_sent", label: "Proposal sent" },
  { key: "negotiation", label: "Negotiation" },
  { key: "won", label: "Won" },
  { key: "lost", label: "Lost" },
] as const;
export type Stage = (typeof STAGES)[number]["key"];
export const stageLabel = (s: string) => STAGES.find((x) => x.key === s)?.label ?? s;
export const LOST_REASONS = ["Price", "Incumbent renewed", "Timing", "No response", "Other"];

export class SalesError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

type LeadRow = {
  id: string; business_id: string; account_id: string; contact_id: string | null; stage: Stage; flags: string[]; owner_id: string | null;
  owner_bot_id: string | null; next_follow_up_at: string | null;
  account: { name: string; is_customer: boolean };
  contact: { id: string; email: string | null; do_not_contact: boolean; opted_out_at: string | null; consent_basis: string } | null;
};

const db = () => createAdminClient();

export async function getLead(id: string) {
  const { data } = await db()
    .from("leads")
    .select("id, business_id, account_id, contact_id, stage, flags, owner_id, owner_bot_id, next_follow_up_at, account:accounts(name, is_customer), contact:contacts(id, email, do_not_contact, opted_out_at, consent_basis)")
    .eq("id", id)
    .maybeSingle();
  return data as unknown as LeadRow | null;
}

/** Lead owner or a manager/owner of the business may act on a lead (checked before service-role writes). */
export function assertCanAct(ctx: Ctx, lead: { business_id: string; owner_id: string | null }) {
  if (lead.owner_id !== ctx.userId && !isManagerOf(ctx, lead.business_id)) throw new SalesError(403, "Only the lead owner or a manager can do this");
}

async function activity(leadId: string, type: string, summary: string, actor: string | null, details?: Record<string, unknown>) {
  await db().from("activities").insert({ lead_id: leadId, type, summary, actor_user: actor, details: details ?? null });
}

/** REQ-SALES-3: every stage change records who moved it and when. */
export async function setStage(ctx: Ctx, lead: LeadRow, to: Stage, extra: Record<string, unknown> = {}) {
  if (lead.stage === to && !Object.keys(extra).length) return;
  const now = new Date().toISOString();
  const { error } = await db()
    .from("leads")
    .update({ stage: to, stage_changed_at: lead.stage === to ? undefined : now, last_activity_at: now, ...extra })
    .eq("id", lead.id);
  if (error) throw new SalesError(500, "Could not update the lead");
  if (lead.stage !== to) {
    await activity(lead.id, "stage_change", `${stageLabel(lead.stage)} → ${stageLabel(to)}`, ctx.userId, { from: lead.stage, to });
    await audit({ actor: ctx.userId, action: "stage_change", businessId: lead.business_id, itemType: "lead", itemId: lead.id, detail: { before: lead.stage, after: to, ...extra } });
  }
  lead.stage = to;
}

/** REQ-SALES-2 / REQ-OUT-4: never draft or send to customers, opted-out or do-not-contact contacts. */
export function assertContactable(lead: LeadRow) {
  if (lead.account.is_customer) throw new SalesError(409, `${lead.account.name} is an existing customer. Outreach is excluded.`);
  if (!lead.contact) throw new SalesError(409, "The lead has no contact.");
  if (lead.contact.do_not_contact || lead.contact.opted_out_at || lead.flags.includes("opted_out")) {
    throw new SalesError(409, "This contact opted out or is on the do-not-contact list.");
  }
  if (!lead.contact.email) throw new SalesError(409, "The contact has no email address.");
  if (lead.contact.consent_basis === "none") throw new SalesError(409, "Record a CASL consent basis (express or implied) for this contact before outreach.");
}

const without = (flags: string[], ...remove: string[]) => flags.filter((f) => !remove.includes(f));

export async function followUpDays() {
  const { data } = await db().from("settings").select("value").eq("key", "follow_up_days").maybeSingle();
  return Number(data?.value ?? 3);
}

// ---------------------------------------------------------------- actions

export async function createDraft(ctx: Ctx, lead: LeadRow, subject: string, content: string) {
  assertContactable(lead);
  const { data: pending } = await db().from("approvals").select("id").eq("lead_id", lead.id).eq("decision", "pending").limit(1);
  if (pending?.length) throw new SalesError(409, "A draft for this lead is already waiting for approval.");
  const { data, error } = await db()
    .from("approvals")
    .insert({ business_id: lead.business_id, item_type: "outreach_draft", lead_id: lead.id, contact_id: lead.contact_id, subject, content })
    .select("id")
    .single();
  if (error) throw new SalesError(500, "Could not create the draft");
  await activity(lead.id, "draft_created", "Outreach draft created for approval.", ctx.userId);
  return data.id as string;
}

/** REQ-OUT-1: the approval records approver, time and final text. Nothing is sent here. */
export async function decide(ctx: Ctx, approvalId: string, decision: "approve" | "reject", edited?: { subject?: string; content?: string }) {
  const { data: ap } = await db().from("approvals").select("*").eq("id", approvalId).maybeSingle();
  if (!ap) throw new SalesError(404, "Draft not found");
  if (ap.decision !== "pending") throw new SalesError(409, "This draft was already decided.");
  const lead = ap.lead_id ? await getLead(ap.lead_id) : null;
  if (!lead) throw new SalesError(404, "Lead not found");
  assertCanAct(ctx, lead);
  const now = new Date().toISOString();

  if (decision === "reject") {
    await db().from("approvals").update({ decision: "rejected", decided_by: ctx.userId, decided_at: now }).eq("id", approvalId);
    await activity(lead.id, "draft_rejected", "Draft rejected.", ctx.userId);
    await audit({ actor: ctx.userId, action: "reject", businessId: lead.business_id, itemType: "approval", itemId: approvalId });
    return { decision: "rejected" };
  }

  assertContactable(lead);
  const subject = edited?.subject?.trim() || ap.subject;
  const finalText = edited?.content?.trim() || ap.content;
  const wasEdited = finalText !== ap.content || subject !== ap.subject;
  await db()
    .from("approvals")
    .update({ decision: wasEdited ? "edited_approved" : "approved", final_content: finalText, subject, decided_by: ctx.userId, decided_at: now })
    .eq("id", approvalId);
  await db().from("emails").insert({
    lead_id: lead.id,
    approval_id: approvalId,
    direction: "outbound",
    to_address: lead.contact!.email,
    subject,
    body: finalText,
    delivery_status: "queued",
    simulated: true,
  });
  await activity(lead.id, "draft_approved", wasEdited ? "Draft edited and approved." : "Draft approved.", ctx.userId, { approval_id: approvalId });
  await audit({ actor: ctx.userId, action: "approve", businessId: lead.business_id, itemType: "approval", itemId: approvalId, detail: { edited: wasEdited, final_text: finalText } });
  if (lead.stage === "new_lead") await setStage(ctx, lead, "draft_approved");
  return { decision: wasEdited ? "edited_approved" : "approved" };
}

/** Simulated send (test inbox only until go-live, REQ-OUT-3). Starts the follow-up timer. */
export async function simulateSend(ctx: Ctx, lead: LeadRow) {
  assertCanAct(ctx, lead);
  assertContactable(lead);
  const { data: queued } = await db().from("emails").select("id, subject").eq("lead_id", lead.id).eq("direction", "outbound").eq("delivery_status", "queued").order("created_at").limit(1);
  if (!queued?.length) throw new SalesError(409, "No approved email is waiting to be sent. Approve a draft first.");
  const now = new Date();
  await db().from("emails").update({ delivery_status: "sent", sent_at: now.toISOString() }).eq("id", queued[0].id);
  await activity(lead.id, "email_sent", `Simulated: no email sent · “${queued[0].subject}”`, ctx.userId, { direction: "outbound", simulated: true });
  const due = new Date(now.getTime() + (await followUpDays()) * 86400_000).toISOString();
  const nextStage: Stage = ["new_lead", "draft_approved"].includes(lead.stage) ? "contacted" : lead.stage;
  await setStage(ctx, lead, nextStage, { next_follow_up_at: due, flags: without(lead.flags, "follow_up_required", "dormant") });
}

/** Simulated reply: follow-ups stop on reply (REQ-OUT-2). */
export async function simulateReply(ctx: Ctx, lead: LeadRow, text: string) {
  assertCanAct(ctx, lead);
  const now = new Date().toISOString();
  await db().from("emails").update({ replied_at: now }).eq("lead_id", lead.id).eq("direction", "outbound").is("replied_at", null).not("sent_at", "is", null);
  await db().from("emails").insert({ lead_id: lead.id, direction: "inbound", subject: "Re: outreach", body: text, delivery_status: "received", simulated: true, sent_at: now });
  await db().from("approvals").update({ decision: "cancelled", decided_at: now }).eq("lead_id", lead.id).eq("decision", "pending").in("item_type", ["follow_up", "reactivation"]);
  await activity(lead.id, "email_received", `Simulated reply: “${text}” Follow-up cancelled.`, ctx.userId, { direction: "inbound", simulated: true });
  const stage: Stage = ["new_lead", "draft_approved", "contacted"].includes(lead.stage) ? "replied" : lead.stage;
  await setStage(ctx, lead, stage, { next_follow_up_at: null, flags: without(lead.flags, "follow_up_required", "dormant") });
}

/** Meeting / site walk booked (simulated: no calendar event is created). */
export async function bookMeeting(ctx: Ctx, lead: LeadRow, at: string, note: string) {
  assertCanAct(ctx, lead);
  await activity(lead.id, "meeting_booked", `Simulated booking: ${note}`, ctx.userId, { at, simulated: true });
  await setStage(ctx, lead, "meeting_booked", { meeting_at: at, next_follow_up_at: null, flags: without(lead.flags, "follow_up_required", "dormant") });
}

/** Opt-out: honour immediately (CASL limit is 10 business days); cancel pending drafts. */
export async function optOut(ctx: Ctx, lead: LeadRow) {
  assertCanAct(ctx, lead);
  const now = new Date().toISOString();
  if (lead.contact) await db().from("contacts").update({ do_not_contact: true, opted_out_at: now }).eq("id", lead.contact.id);
  await db().from("approvals").update({ decision: "cancelled", decided_at: now }).eq("lead_id", lead.id).eq("decision", "pending");
  await db().from("emails").update({ delivery_status: "cancelled" }).eq("lead_id", lead.id).eq("delivery_status", "queued");
  await db().from("leads").update({ flags: [...without(lead.flags, "follow_up_required"), "opted_out"], next_follow_up_at: null, last_activity_at: now }).eq("id", lead.id);
  await activity(lead.id, "opt_out", "Contact opted out. All drafts and follow-ups stopped.", ctx.userId);
  await audit({ actor: ctx.userId, action: "opt_out", businessId: lead.business_id, itemType: "lead", itemId: lead.id });
}

export async function markLost(ctx: Ctx, lead: LeadRow, reason: string) {
  assertCanAct(ctx, lead);
  if (!reason.trim()) throw new SalesError(422, "Lost needs a reason");
  await db().from("approvals").update({ decision: "cancelled", decided_at: new Date().toISOString() }).eq("lead_id", lead.id).eq("decision", "pending");
  await setStage(ctx, lead, "lost", { lost_reason: reason, next_follow_up_at: null });
}

/** Won: creates the deal; the account becomes a customer (excluded from outreach from now on). */
export async function markWon(ctx: Ctx, lead: LeadRow, value: number | null, service: "maintenance" | "snow" | "supply") {
  assertCanAct(ctx, lead);
  await db().from("deals").insert({ lead_id: lead.id, business_id: lead.business_id, contract_value: value, service_type: service });
  await db().from("accounts").update({ is_customer: true }).eq("id", lead.account_id);
  await db().from("properties").update({ is_active_contract: true }).eq("account_id", lead.account_id);
  await setStage(ctx, lead, "won", { next_follow_up_at: null, flags: [] });
}

/** Create a lead with dedupe + existing-customer + do-not-contact checks (REQ-SALES-2). */
export async function createLead(
  ctx: Ctx,
  input: {
    business_id: string; company: string; contact_name?: string; email: string; consent_basis: "express" | "implied" | "none";
    service?: string; properties_count?: number; estimated_value?: number;
  },
) {
  const name = input.company.trim();
  const domain = input.email.split("@")[1]?.toLowerCase();
  const { data: accounts } = await db().from("accounts").select("id, name, is_customer").eq("business_id", input.business_id).ilike("name", name);
  const existing = accounts?.[0];
  if (existing?.is_customer) throw new SalesError(409, `${existing.name} is an existing customer and is excluded from outreach.`);
  if (existing) {
    const { data: open } = await db().from("leads").select("id").eq("account_id", existing.id).not("stage", "in", "(won,lost)").limit(1);
    if (open?.length) throw new SalesError(409, `Duplicate: ${existing.name} already has an open lead.`);
  }
  const { data: sameEmail } = await db().from("contacts").select("id, email, do_not_contact, account:accounts(name, business_id)").ilike("email", input.email.trim());
  if (sameEmail?.some((c) => c.do_not_contact)) throw new SalesError(409, "This email is on the do-not-contact list.");
  if (domain && !["gmail.com", "outlook.com", "hotmail.com", "yahoo.com", "icloud.com"].includes(domain)) {
    const { data: sameDomain } = await db().from("contacts").select("id, account:accounts(name, business_id, is_customer)").ilike("email", `%@${domain}`).limit(5);
    const match = (sameDomain ?? []).map((c) => c.account as unknown as { name: string; business_id: string; is_customer: boolean }).find((a) => a.business_id === input.business_id);
    if (match?.is_customer) throw new SalesError(409, `${domain} belongs to existing customer ${match.name}.`);
    if (match && match.name.toLowerCase() !== name.toLowerCase()) throw new SalesError(409, `Possible duplicate: ${domain} is already used by ${match.name}.`);
  }

  const accountId =
    existing?.id ??
    (await db().from("accounts").insert({ business_id: input.business_id, name }).select("id").single()).data?.id;
  if (!accountId) throw new SalesError(500, "Could not create the account");
  const { data: contact } = await db()
    .from("contacts")
    .insert({ account_id: accountId, full_name: input.contact_name || null, email: input.email.trim(), consent_basis: input.consent_basis })
    .select("id")
    .single();
  const { data: lead, error } = await db()
    .from("leads")
    .insert({
      business_id: input.business_id, account_id: accountId, contact_id: contact?.id, owner_id: ctx.userId, source: "Manual entry",
      service: input.service ?? null, properties_count: input.properties_count ?? null,
    })
    .select("id")
    .single();
  if (error || !lead) throw new SalesError(500, "Could not create the lead");
  await db().from("lead_values").insert({ lead_id: lead.id, business_id: input.business_id, estimated_value: input.estimated_value ?? null });
  await activity(lead.id, "created", "Lead created.", ctx.userId);
  await audit({ actor: ctx.userId, action: "create_lead", businessId: input.business_id, itemType: "lead", itemId: lead.id, detail: { company: name } });
  return lead.id as string;
}

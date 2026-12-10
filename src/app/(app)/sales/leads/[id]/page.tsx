import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireCtx, canSeeRevenue, isManagerOf } from "@/lib/auth";
import { STAGES, stageLabel, LOST_REASONS } from "@/lib/sales";
import { fmtDateTime, money } from "@/lib/format";
import { PageHead, Empty } from "@/components/ui";
import { LeadActions } from "./lead-actions";

const TRACK = ["new_lead", "draft_approved", "contacted", "replied", "meeting_booked"];

export default async function LeadPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireCtx();
  const { id } = await params;
  const supabase = await createClient();
  const { data } = await supabase
    .from("leads")
    .select(
      "id, business_id, stage, flags, source, service, properties_count, owner_id, stage_changed_at, next_follow_up_at, last_activity_at, meeting_at, lost_reason, created_at, " +
        "account:accounts(id, name, kind, is_customer, is_fictional, properties(name, is_active_contract)), contact:contacts(full_name, email, consent_basis, do_not_contact, opted_out_at), " +
        "owner:profiles!leads_owner_id_fkey(full_name), bot:bots(name), value:lead_values(estimated_value), business:businesses(name)",
    )
    .eq("id", id)
    .maybeSingle();
  if (!data) notFound();
  type L = {
    id: string; business_id: string; stage: string; flags: string[]; source: string | null; service: string | null; properties_count: number | null;
    owner_id: string | null; stage_changed_at: string; next_follow_up_at: string | null; last_activity_at: string; meeting_at: string | null; lost_reason: string | null; created_at: string;
    account: { id: string; name: string; kind: string; is_customer: boolean; is_fictional: boolean; properties: { name: string; is_active_contract: boolean }[] };
    contact: { full_name: string | null; email: string | null; consent_basis: string; do_not_contact: boolean; opted_out_at: string | null } | null;
    owner: { full_name: string } | null; bot: { name: string } | null; value: { estimated_value: number | null } | null; business: { name: string };
  };
  const lead = data as unknown as L;

  const [{ data: activities }, { data: emails }, { data: approvals }, { data: research }] = await Promise.all([
    supabase.from("activities").select("id, type, summary, occurred_at, actor:profiles(full_name), bot:bots(name)").eq("lead_id", id).order("occurred_at", { ascending: false }),
    supabase.from("emails").select("id, direction, subject, body, delivery_status, simulated, sent_at, replied_at, created_at").eq("lead_id", id).order("created_at", { ascending: false }),
    supabase.from("approvals").select("id, item_type, decision").eq("lead_id", id).eq("decision", "pending"),
    supabase.from("research_findings").select("fit_score, fit_reasons, signals, size_note, sources, created_at").eq("lead_id", id).maybeSingle(),
  ]);
  const queued = (emails ?? []).some((e) => e.direction === "outbound" && e.delivery_status === "queued");
  const trackIdx = TRACK.indexOf(lead.stage);
  const canAct = lead.owner_id === ctx.userId || isManagerOf(ctx, lead.business_id);

  return (
    <div>
      <PageHead eyebrow={`Sales Engine / ${lead.business.name}${lead.account.is_fictional ? " / Fictional lead" : ""}`} title={lead.account.name}>
        <Link className="btn" href="/sales">← Pipeline</Link>
      </PageHead>

      <div className="mt-4 grid items-start gap-4 lg:grid-cols-[3fr_2fr]">
        <div className="flex flex-col gap-4">
          <section className="panel">
            <div className="my-2 flex gap-1.5">
              {TRACK.map((s, i) => <i key={s} title={stageLabel(s)} className={`h-1.5 flex-1 rounded ${trackIdx >= i || ["proposal_sent", "negotiation", "won"].includes(lead.stage) ? "bg-[#56a276]" : "bg-line-soft"}`} />)}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className={lead.stage === "lost" ? "tag-red" : "tag-ok"}>{stageLabel(lead.stage)}</span>
              {lead.flags.includes("follow_up_required") && <span className="tag-red">Follow-up due</span>}
              {lead.flags.includes("dormant") && <span className="tag">Dormant · reconnect after 90 days</span>}
              {lead.flags.includes("opted_out") && <span className="tag-grey">Opted out</span>}
              {lead.account.is_customer && <span className="tag-ok">Existing customer</span>}
            </div>
            <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
              <dt className="muted">Contact</dt><dd>{lead.contact?.full_name ?? "—"} · {lead.contact?.email ?? "—"}</dd>
              <dt className="muted">CASL consent basis</dt><dd>{lead.contact?.consent_basis ?? "—"}{lead.contact?.do_not_contact ? " · do not contact" : ""}</dd>
              <dt className="muted">Owner</dt><dd>{lead.owner?.full_name ?? "—"}{lead.bot ? ` + ${lead.bot.name}` : ""}</dd>
              <dt className="muted">Service · properties</dt><dd>{lead.service ?? "—"} · {lead.properties_count ?? "—"}</dd>
              {canSeeRevenue(ctx, lead.business_id) && (<><dt className="muted">Estimated value</dt><dd>{money(lead.value?.estimated_value)}</dd></>)}
              <dt className="muted">In stage since</dt><dd>{fmtDateTime(lead.stage_changed_at)}</dd>
              <dt className="muted">Next follow-up</dt><dd>{lead.next_follow_up_at ? fmtDateTime(lead.next_follow_up_at) : "—"}</dd>
              {lead.meeting_at && (<><dt className="muted">Meeting / site walk</dt><dd>{fmtDateTime(lead.meeting_at)} (simulated)</dd></>)}
              {lead.lost_reason && (<><dt className="muted">Lost reason</dt><dd>{lead.lost_reason}</dd></>)}
              <dt className="muted">Source</dt><dd>{lead.source ?? "—"}</dd>
            </dl>
            {lead.account.properties.length > 0 && (
              <p className="mt-3 text-sm"><span className="muted">Properties managed · </span>{lead.account.properties.map((p) => p.name).join(", ")}</p>
            )}
          </section>

          {research && (
            <section className="panel">
              <h2 className="mb-2 font-bold">Research notes</h2>
              <p className="muted text-sm">Found by the research bot {fmtDateTime(research.created_at)} · fit {research.fit_score}/100{research.size_note ? ` · ${research.size_note}` : ""}</p>
              {research.fit_reasons.length > 0 && <ul className="mt-2 list-disc pl-5 text-sm">{research.fit_reasons.map((r: string, i: number) => <li key={i}>{r}</li>)}</ul>}
              {research.signals.length > 0 && <div className="mt-2 flex flex-wrap gap-1">{research.signals.map((s: string, i: number) => <span key={i} className="tag h-auto whitespace-normal py-1 leading-snug">{s}</span>)}</div>}
              <p className="muted mt-2 text-xs">
                Sources: {research.sources.map((u: string, i: number) => <span key={u}>{i > 0 && ", "}<a className="underline" href={u} target="_blank" rel="noopener noreferrer">{u.replace(/^https?:\/\/(www\.)?/, "").split("/")[0]}</a></span>)}
              </p>
            </section>
          )}

          <section className="panel">
            <h2 className="mb-2 font-bold">Emails</h2>
            {(emails ?? []).map((e) => (
              <details key={e.id} className="border-t border-line-soft py-2 text-sm">
                <summary className="cursor-pointer">
                  <b>{e.direction === "outbound" ? "→ Outbound" : "← Inbound"}</b> · {e.subject} ·{" "}
                  <span className="muted">{e.delivery_status}{e.simulated ? " (simulated)" : ""} · {fmtDateTime(e.sent_at ?? e.created_at)}{e.replied_at ? " · replied" : ""}</span>
                </summary>
                <pre className="mt-2 rounded-lg bg-soft p-3 font-sans text-sm whitespace-pre-wrap">{e.body}</pre>
              </details>
            ))}
            {!emails?.length && <Empty>No emails yet.</Empty>}
          </section>

          <section className="panel">
            <h2 className="mb-2 font-bold">Activity history</h2>
            {((activities ?? []) as unknown as { id: string; type: string; summary: string | null; occurred_at: string; actor: { full_name: string } | null; bot: { name: string } | null }[]).map((a) => (
              <div key={a.id} className="grid grid-cols-[110px_1fr] gap-2.5 border-t border-[#eef0eb] py-2 text-sm">
                <b className="tabular-nums text-[#517264]">{fmtDateTime(a.occurred_at)}</b>
                <span>{a.summary ?? a.type} <span className="muted">· {a.actor?.full_name ?? a.bot?.name ?? "system"}</span></span>
              </div>
            ))}
          </section>
        </div>

        {canAct ? (
          <LeadActions
            leadId={lead.id}
            stage={lead.stage}
            stages={STAGES.filter((s) => !["won", "lost"].includes(s.key)).map((s) => ({ key: s.key, label: s.label }))}
            lostReasons={LOST_REASONS}
            hasPending={(approvals ?? []).length > 0}
            queued={queued}
            optedOut={lead.flags.includes("opted_out") || !!lead.contact?.do_not_contact}
            accountName={lead.account.name}
            ownerName={lead.owner?.full_name ?? "GDB Landscaping"}
            closed={["won", "lost"].includes(lead.stage)}
          />
        ) : (
          <section className="panel"><p className="muted">Only the lead owner or a manager can change this lead.</p></section>
        )}
      </div>
    </div>
  );
}

import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { requireCtx } from "@/lib/auth";
import { fmtDateTime } from "@/lib/format";
import { PageHead, Empty } from "@/components/ui";
import { DraftCard } from "./draft-card";

const TYPE: Record<string, string> = { outreach_draft: "First outreach", follow_up: "Follow-up", reactivation: "Reactivation (dormant)", proposal: "Proposal", billing_review: "Billing" };

export default async function Approvals() {
  await requireCtx();
  const supabase = await createClient();
  const [{ data: pending }, { data: decided }] = await Promise.all([
    supabase
      .from("approvals")
      .select("id, item_type, subject, content, created_at, lead:leads(id, account:accounts(name), contact:contacts(full_name, email)), bot:bots(name)")
      .eq("decision", "pending")
      .order("created_at"),
    supabase
      .from("approvals")
      .select("id, item_type, subject, decision, decided_at, lead:leads(id, account:accounts(name)), decider:profiles(full_name)")
      .neq("decision", "pending")
      .order("decided_at", { ascending: false })
      .limit(15),
  ]);
  type P = { id: string; item_type: string; subject: string | null; content: string; created_at: string; lead: { id: string; account: { name: string }; contact: { full_name: string | null; email: string | null } | null }; bot: { name: string } | null };
  type D = { id: string; item_type: string; subject: string | null; decision: string; decided_at: string | null; lead: { id: string; account: { name: string } }; decider: { full_name: string } | null };

  return (
    <div>
      <PageHead eyebrow="Sales Engine / Central approvals inbox" title="Approve emails" subtitle="Read each draft, edit it if needed, then approve or reject. Nothing is sent without approval.">
        <Link className="btn" href="/sales">← Pipeline</Link>
      </PageHead>

      <div className="mt-4 flex flex-col gap-4">
        {((pending ?? []) as unknown as P[]).map((a) => (
          <DraftCard
            key={a.id}
            id={a.id}
            heading={`${a.lead.account.name} · ${TYPE[a.item_type] ?? a.item_type}`}
            meta={`To ${a.lead.contact?.email ?? "—"} · drafted ${a.bot ? `by ${a.bot.name}` : ""} ${fmtDateTime(a.created_at)}`}
            leadHref={`/sales/leads/${a.lead.id}`}
            subject={a.subject ?? ""}
            content={a.content}
          />
        ))}
        {!pending?.length && <div className="panel"><Empty>No drafts waiting for approval.</Empty></div>}
      </div>

      <section className="panel mt-6">
        <h2 className="mb-2 font-bold">Recently decided</h2>
        {((decided ?? []) as unknown as D[]).map((d) => (
          <div key={d.id} className="flex flex-wrap justify-between gap-2 border-t border-line-soft py-2 text-sm">
            <span><Link className="font-semibold hover:underline" href={`/sales/leads/${d.lead.id}`}>{d.lead.account.name}</Link> · {TYPE[d.item_type]} · {d.subject}</span>
            <span className="muted">{d.decision.replace("_", " ")} {d.decider ? `by ${d.decider.full_name}` : ""} · {fmtDateTime(d.decided_at)}</span>
          </div>
        ))}
        {!decided?.length && <p className="muted">Nothing yet.</p>}
      </section>
    </div>
  );
}

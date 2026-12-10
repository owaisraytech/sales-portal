import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { requireCtx, canSeeRevenue } from "@/lib/auth";
import { loadPipeline, nextStep, daysSince, type LeadCard } from "@/lib/data/sales";
import { STAGES } from "@/lib/sales";
import { money } from "@/lib/format";
import { PageHead, Empty } from "@/components/ui";
import { NewLead } from "./new-lead";

const STALL_DAYS = 14; // (assumption) "no activity past the threshold per stage" — threshold to confirm

function Flags({ l }: { l: LeadCard }) {
  return (
    <span className="flex flex-wrap gap-1">
      {l.flags.includes("follow_up_required") && <span className="tag-red">Follow-up due</span>}
      {l.flags.includes("dormant") && <span className="tag">Dormant · 90 days</span>}
      {l.flags.includes("opted_out") && <span className="tag-grey">Opted out</span>}
      {l.account.is_fictional && <span className="tag-grey">Fictional</span>}
    </span>
  );
}

export default async function SalesPage({ searchParams }: { searchParams: Promise<{ biz?: string }> }) {
  const ctx = await requireCtx();
  const { biz } = await searchParams;
  const supabase = await createClient();
  const leads = await loadPipeline(supabase, biz);
  const pendingCount = leads.reduce((n, l) => n + l.pending.length, 0);
  const open = leads.filter((l) => !["won", "lost"].includes(l.stage));
  const stalled = open.filter((l) => daysSince(l.last_activity_at) >= STALL_DAYS || l.flags.includes("dormant"));
  const showValue = canSeeRevenue(ctx);
  const { count: researchNew } = await supabase.from("research_findings").select("id", { count: "exact", head: true }).eq("status", "new");

  return (
    <div>
      <PageHead title="Sales" subtitle="Leads by stage. Emails stay drafts until someone approves them (test inbox only for now).">
        <Link className="btn" href="/sales/research">Research inbox{researchNew ? ` (${researchNew} new)` : ""}</Link>
        <Link className="btn-primary" href="/sales/approvals">Approve emails ({pendingCount})</Link>
      </PageHead>

      <div className="mt-4 grid gap-4 lg:grid-cols-[2fr_1fr]">
        <section className="panel">
          <h2 className="mb-2 font-bold">Stalled and dormant ({stalled.length})</h2>
          {stalled.map((l) => (
            <Link key={l.id} href={`/sales/leads/${l.id}`} className="flex flex-wrap items-center justify-between gap-2 border-t border-line-soft py-2 text-sm hover:underline">
              <span><b>{l.account.name}</b> · {daysSince(l.last_activity_at)} days without activity</span>
              <Flags l={l} />
            </Link>
          ))}
          {!stalled.length && <p className="muted">No stalled leads.</p>}
        </section>
        <NewLead businesses={ctx.memberships.map((m) => ({ id: m.business_id, name: m.business.name }))} />
      </div>

      <div className="mt-4 flex gap-3 overflow-x-auto pb-3">
        {STAGES.map((s) => {
          const col = leads.filter((l) => l.stage === s.key);
          return (
            <div key={s.key} className="w-64 shrink-0">
              <div className="mb-2 flex items-center justify-between px-1">
                <b className="text-sm">{s.label}</b>
                <span className="tag-grey">{col.length}</span>
              </div>
              <div className="flex flex-col gap-2">
                {col.map((l) => (
                  <Link key={l.id} href={`/sales/leads/${l.id}`} className="rounded-xl border border-line bg-white p-3 text-sm transition hover:border-primary">
                    <b className="block">{l.account.name}</b>
                    <small className="muted block">
                      {l.owner?.full_name ?? "Unassigned"}
                      {l.bot ? ` + ${l.bot.name}` : ""} · {daysSince(l.stage_changed_at)} d in stage
                    </small>
                    {(l.properties_count || (showValue && l.value?.estimated_value)) && (
                      <small className="muted block">
                        {l.properties_count ? `${l.properties_count} properties` : ""}
                        {showValue && l.value?.estimated_value ? ` · ${money(l.value.estimated_value)}` : ""}
                      </small>
                    )}
                    <p className="my-1.5">{nextStep(l)}</p>
                    <Flags l={l} />
                  </Link>
                ))}
                {!col.length && <Empty>—</Empty>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { requireCtx, canSeeRevenue } from "@/lib/auth";
import * as K from "@/lib/kpis";
import { STAGES } from "@/lib/sales";
import { money } from "@/lib/format";
import { Metric, PageHead } from "@/components/ui";
import { FilterSelect } from "@/components/filter-select";
import { loadRoster } from "@/lib/data/bots";
import { fmtRelative } from "@/lib/format";

const pct = (n: number | null) => (n === null ? "—" : `${Math.round(n * 100)}%`);

export default async function Reports({ searchParams }: { searchParams: Promise<{ period?: string; biz?: string }> }) {
  const ctx = await requireCtx();
  const sp = await searchParams;
  const supabase = await createClient();
  const period = K.periodFrom(sp.period);
  const businesses = ctx.memberships.filter((m) => !sp.biz || m.business.slug === sp.biz);
  const businessIds = businesses.map((m) => m.business_id);
  const q = { supabase, period, businessIds };
  const showRevenue = businessIds.some((b) => canSeeRevenue(ctx, b)); // REQ-KPI-2

  const [leads, outreach, emails, proposals, deals, rev, props, ops, fun, agents, roster] = await Promise.all([
    K.leadsGenerated(q), K.outreachActivities(q), K.emailStats(q), K.proposalsSent(q), K.dealsClosed(q),
    showRevenue ? K.revenue(q) : Promise.resolve(null), K.propertiesUnderContract(q), K.opsHealth(q), K.funnel(q), K.agentPerformance(q),
    loadRoster(supabase, { businessSlug: sp.biz }),
  ]);
  const maxFunnel = Math.max(1, ...Object.values(fun));

  return (
    <div>
      <PageHead title="Reports" subtitle={`Operations and sales numbers · ${period.label}`}>
        <FilterSelect param="period" label="Period" value={sp.period ?? "30d"} options={[{ value: "7d", label: "Last 7 days" }, { value: "30d", label: "Last 30 days" }, { value: "90d", label: "Last 90 days" }, { value: "all", label: "All time" }]} />
        {ctx.memberships.length > 1 && (
          <FilterSelect param="biz" label="Business" value={sp.biz ?? ""} options={[{ value: "", label: "Both businesses" }, ...ctx.memberships.map((m) => ({ value: m.business.slug, label: m.business.name }))]} />
        )}
      </PageHead>

      <h2 className="mt-6 mb-1 text-lg font-bold">Operations health</h2>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <Metric hero label="Open flags" value={ops.openAlerts} note="Missed steps, blocked, review" href="/command-center?attention=1" />
        <Metric label="Overdue bots" value={ops.overdueBots} note="Scheduled update missing" href="/command-center?attention=1" />
        <Metric label="Snow reports to review" value={ops.snowToReview} href="/snow" />
        <Metric label="Billing errors held" value={ops.billingHeld} note="#VALUE! · not computed" href="/billing" />
        <Metric label="Alerts resolved" value={ops.alertsResolved} note={period.label} />
      </div>

      <section className="mt-4 rounded-2xl bg-forest p-4 text-white">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
          <b className="text-xs tracking-[0.15em]">BOT HEALTH</b>
          {roster.map((b) => (
            <Link key={b.id} href={`/command-center?bot=${b.public_id}`} className="flex items-center gap-1.5 hover:underline">
              <i className={`inline-block h-2.5 w-2.5 rounded-full ${b.status === "overdue" || b.status === "blocked" ? "bg-[#ff8a75]" : b.status === "review" ? "bg-[#ffd27a]" : "bg-lime-2"}`} />
              {b.name} <span className="text-[#c4e9cf]">· {fmtRelative(b.lastEvent?.received_at ?? b.last_seen_at)}</span>
            </Link>
          ))}
        </div>
      </section>

      <h2 className="mt-6 mb-1 text-lg font-bold">Sales · {period.label}</h2>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Metric label="Leads generated" value={leads} />
        <Metric label="Outreach activities" value={outreach} note="Emails, calls, meetings logged" />
        <Metric label="Emails sent / replies" value={`${emails.sent} / ${emails.replied}`} note={`Reply rate ${pct(emails.replyRate)} · replies ÷ delivered`} />
        <Metric label="Deals closed" value={deals.won} note={`Win rate ${pct(deals.winRate)} · won ÷ (won + lost)`} />
        <Metric label="Proposals sent" value={proposals.count} note={showRevenue ? `${money(proposals.value)} total` : undefined} />
        {rev && <Metric hero label="Revenue (won, annual contract value)" value={money(rev.total)} note={`Maintenance ${money(rev.maintenance)} · Snow ${money(rev.snow)} · Supply ${money(rev.supply)}`} />}
        <Metric label="Properties under contract" value={`${props.active} / ${props.target}`} note="Winter workbook active rows vs target (200–300)" />
      </div>
      {!showRevenue && <p className="muted mt-2">Revenue totals are visible to owners and to people granted revenue access.</p>}

      <div className="mt-4 grid items-start gap-4 lg:grid-cols-2">
        <section className="panel">
          <h2 className="mb-3 font-bold">Pipeline by stage</h2>
          {STAGES.map((s) => (
            <div key={s.key} className="mb-2 grid grid-cols-[170px_1fr_32px] items-center gap-2 text-sm">
              <span>{s.label}</span>
              <div className="h-2.5 rounded bg-line-soft"><div className="h-2.5 rounded bg-[#56a276]" style={{ width: `${((fun[s.key] ?? 0) / maxFunnel) * 100}%` }} /></div>
              <b className="text-right tabular-nums">{fun[s.key] ?? 0}</b>
            </div>
          ))}
        </section>
        <section className="panel overflow-x-auto">
          <h2 className="mb-2 font-bold">Agent performance · {period.label}</h2>
          <table className="table">
            <thead><tr><th>Agent</th><th>Leads</th><th>Contacted</th><th>Replies</th><th>Meetings</th><th>Won</th><th>Conv.</th></tr></thead>
            <tbody>
              {agents.map((a) => (
                <tr key={`${a.kind}:${a.agent}`}>
                  <td className="font-semibold">{a.agent} <span className="tag-grey ml-1">{a.kind}</span></td>
                  <td>{a.leads}</td><td>{a.contacted}</td><td>{a.replies}</td><td>{a.meetings}</td><td>{a.won}</td>
                  <td>{a.leads ? pct(a.won / a.leads) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>
      <p className="muted mt-4">Metric definitions follow the build plan (section 4.7) and still need the owner’s sign-off; each number is computed from stored records.</p>
    </div>
  );
}

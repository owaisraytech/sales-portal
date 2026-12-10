import Link from "next/link";
import { requireCtx, isManagerOf, isOwnerOf } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { fmtDateTime, fmtRelative } from "@/lib/format";
import { PageHead, Empty } from "@/components/ui";
import { LiveRefresh } from "@/components/live-refresh";
import { PROPERTY_TYPE_LABEL, PROPERTY_TYPES } from "@/lib/research/normalize";
import { loadBrief } from "@/lib/research/run";
import { xaiConfigured } from "@/lib/research/xai";
import { REJECT_REASONS } from "@/lib/research/decide";
import { BriefForm, FindingActions, RunNowButton } from "./research-actions";

export const dynamic = "force-dynamic";

type Contact = { name: string | null; role: string | null; email: string | null; phone: string | null; source_url: string };
type Finding = {
  id: string; run_id: string; name: string; property_type: string; organisation: string | null; address: string | null; city: string | null;
  website: string | null; size_note: string | null; signals: string[]; fit_score: number; fit_reasons: string[]; contacts: Contact[];
  sources: string[]; status: "new" | "accepted" | "rejected"; reject_reason: string | null; reject_note: string | null; lead_id: string | null;
  created_at: string; decided_at: string | null; decider: { full_name: string } | null;
};
type Run = {
  id: string; trigger: string; status: string; model: string | null; found: number; kept: number; removed_duplicates: number;
  removed_customers: number; removed_no_source: number; cost_usd: number | null; error: string | null; started_at: string; finished_at: string | null;
};

const TABS = [
  { key: "new", label: "To review" },
  { key: "accepted", label: "Accepted" },
  { key: "rejected", label: "Rejected" },
] as const;

const host = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
};

function typeLabel(t: string) {
  return (PROPERTY_TYPES as readonly string[]).includes(t) ? PROPERTY_TYPE_LABEL[t as (typeof PROPERTY_TYPES)[number]] : t;
}

function FitBadge({ score }: { score: number }) {
  const cls = score >= 75 ? "bg-primary text-white" : score >= 50 ? "bg-amber-bg text-amber-ink" : "bg-soft text-muted";
  return (
    <span className={`inline-flex h-11 w-11 shrink-0 flex-col items-center justify-center rounded-xl text-sm font-bold ${cls}`} title="Fit score from Grok (0–100)">
      {score}
      <span className="text-[9px] font-normal uppercase leading-none opacity-80">fit</span>
    </span>
  );
}

function RunStrip({ run, running, canRun }: { run: Run | null; running: boolean; canRun: boolean }) {
  if (!run) return <p className="muted text-sm">No research runs yet.{canRun ? " Press “Run research now” to start the first one." : ""}</p>;
  if (running)
    return (
      <p className="text-sm">
        <span className="tag">Searching…</span> Grok started searching {fmtRelative(run.started_at)}. This usually takes 1–4 minutes; the page updates by itself.
      </p>
    );
  if (run.status === "failed")
    return (
      <p className="text-sm">
        <span className="tag-red">Last run failed</span> {fmtDateTime(run.started_at)} · {run.error ?? "Unknown error"}
      </p>
    );
  const removed = run.removed_duplicates + run.removed_customers + run.removed_no_source;
  return (
    <p className="text-sm">
      <span className="tag-grey">Last run {fmtDateTime(run.started_at)}</span> Grok found <b>{run.found}</b>, <b>{run.kept}</b> new
      {removed > 0 && (
        <>
          {" "}· removed {run.removed_duplicates ? `${run.removed_duplicates} already known` : ""}
          {run.removed_customers ? `${run.removed_duplicates ? ", " : ""}${run.removed_customers} existing customers` : ""}
          {run.removed_no_source ? `${run.removed_duplicates || run.removed_customers ? ", " : ""}${run.removed_no_source} without a source` : ""}
        </>
      )}
      {run.cost_usd !== null && <> · cost about ${Number(run.cost_usd).toFixed(2)}</>}
    </p>
  );
}

function FindingCard({ f, owners, canDecide, defaultOwner }: { f: Finding; owners: { id: string; name: string }[]; canDecide: boolean; defaultOwner: string }) {
  return (
    <article className="panel">
      <div className="flex gap-3">
        <FitBadge score={f.fit_score} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="text-base font-bold">{f.name}</h3>
            <span className="flex flex-wrap gap-1">
              <span className="tag-grey">{typeLabel(f.property_type)}</span>
              {f.city && <span className="tag-grey">{f.city}</span>}
            </span>
          </div>
          <p className="muted text-sm">
            {[f.organisation && f.organisation !== f.name ? f.organisation : null, f.address, f.size_note].filter(Boolean).join(" · ") || "No address published"}
            {f.website && (
              <>
                {" · "}
                <a className="underline" href={f.website} target="_blank" rel="noopener noreferrer">{host(f.website)}</a>
              </>
            )}
          </p>

          {f.fit_reasons.length > 0 && (
            <ul className="mt-2 list-disc pl-5 text-sm">
              {f.fit_reasons.map((r, i) => <li key={i}>{r}</li>)}
            </ul>
          )}
          {f.signals.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1">
              {f.signals.map((s, i) => <span key={i} className="tag h-auto whitespace-normal py-1 leading-snug">{s}</span>)}
            </div>
          )}

          <div className="mt-3 text-sm">
            <b className="block text-xs uppercase tracking-wide text-muted">People to contact</b>
            {f.contacts.length ? (
              <ul className="mt-1 space-y-1">
                {f.contacts.map((c, i) => (
                  <li key={i}>
                    {c.name ?? "General contact"}
                    {c.role ? <span className="muted"> · {c.role}</span> : null}
                    {c.email ? <> · <span className="font-mono text-[13px]">{c.email}</span></> : null}
                    {c.phone ? <> · {c.phone}</> : null}{" "}
                    <a className="muted underline" href={c.source_url} target="_blank" rel="noopener noreferrer">source: {host(c.source_url)}</a>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">No published contact found. Look up the property manager before reaching out.</p>
            )}
          </div>

          <p className="muted mt-2 text-xs">
            Sources:{" "}
            {f.sources.map((s, i) => (
              <span key={s}>
                {i > 0 && ", "}
                <a className="underline" href={s} target="_blank" rel="noopener noreferrer">{host(s)}</a>
              </span>
            ))}
            {" · "}found {fmtRelative(f.created_at)}
          </p>

          {f.status === "accepted" && (
            <p className="mt-2 text-sm">
              <span className="tag">Accepted</span> by {f.decider?.full_name ?? "—"} {fmtRelative(f.decided_at)}
              {f.lead_id && <> · <Link className="underline" href={`/sales/leads/${f.lead_id}`}>Open lead</Link></>}
            </p>
          )}
          {f.status === "rejected" && (
            <p className="mt-2 text-sm">
              <span className="tag-grey">Rejected</span> {f.reject_reason}
              {f.reject_note ? ` — ${f.reject_note}` : ""} · by {f.decider?.full_name ?? "—"} {fmtRelative(f.decided_at)}
            </p>
          )}

          {canDecide && f.status !== "accepted" && (
            <FindingActions id={f.id} status={f.status} owners={owners} defaultOwner={defaultOwner} reasons={[...REJECT_REASONS]} />
          )}
        </div>
      </div>
    </article>
  );
}

export default async function ResearchPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const ctx = await requireCtx();
  const { tab: rawTab } = await searchParams;
  const tab = TABS.some((t) => t.key === rawTab) ? (rawTab as Finding["status"]) : "new";

  const admin = createAdminClient();
  const brief = await loadBrief(admin);
  const { data: biz } = await admin.from("businesses").select("id, name").eq("slug", brief.business_slug).single();
  if (!biz || !ctx.memberships.some((m) => m.business_id === biz.id)) {
    return (
      <div>
        <PageHead title="Research inbox" />
        <Empty>Prospect research is set up for {biz?.name ?? "GDB"} only.</Empty>
      </div>
    );
  }

  const supabase = await createClient();
  const [{ data: findings }, { data: runs }, counts, { data: members }] = await Promise.all([
    supabase
      .from("research_findings")
      .select("id, run_id, name, property_type, organisation, address, city, website, size_note, signals, fit_score, fit_reasons, contacts, sources, status, reject_reason, reject_note, lead_id, created_at, decided_at, decider:profiles!research_findings_decided_by_fkey(full_name)")
      .eq("business_id", biz.id)
      .eq("status", tab)
      .order(tab === "new" ? "fit_score" : "decided_at", { ascending: false })
      .limit(100),
    supabase.from("research_runs").select("*").eq("business_id", biz.id).order("started_at", { ascending: false }).limit(6),
    Promise.all(
      TABS.map(async (t) => {
        const { count } = await supabase.from("research_findings").select("id", { count: "exact", head: true }).eq("business_id", biz.id).eq("status", t.key);
        return [t.key, count ?? 0] as const;
      }),
    ).then(Object.fromEntries) as Promise<Record<string, number>>,
    admin.from("memberships").select("user_id, role, profile:profiles(full_name)").eq("business_id", biz.id),
  ]);

  const list = (findings ?? []) as unknown as Finding[];
  const runList = (runs ?? []) as Run[];
  const latest = runList[0] ?? null;
  const running = latest?.status === "running" && Date.now() - new Date(latest.started_at).getTime() < 15 * 60_000;
  const canDecide = isManagerOf(ctx, biz.id);
  const canEditBrief = isOwnerOf(ctx, biz.id);
  const owners = ((members ?? []) as unknown as { user_id: string; role: string; profile: { full_name: string } | null }[])
    .filter((m) => m.role !== "employee")
    .map((m) => ({ id: m.user_id, name: m.profile?.full_name ?? "Unknown" }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const defaultOwner = owners.some((o) => o.id === ctx.userId) ? ctx.userId : (owners[0]?.id ?? "");
  const connected = xaiConfigured();
  const costs = runList.map((r) => r.cost_usd).filter((c) => c !== null).map(Number);
  const avgCost = costs.length ? costs.reduce((a, b) => a + b, 0) / costs.length : null;

  return (
    <div>
      <LiveRefresh tables={["research_runs", "research_findings"]} />
      <Link href="/sales" className="muted text-sm hover:underline">← Sales</Link>
      <PageHead
        title="Research inbox"
        subtitle="Grok searches the web for businesses that need commercial snow clearing. Accept the good ones to turn them into leads; reject the rest with a reason so the next search gets better."
      >
        {canDecide && <RunNowButton disabled={!connected || running} running={running} />}
      </PageHead>

      <div className="panel mt-4 flex flex-col gap-1">
        {!connected && <p className="text-sm"><span className="tag-red">Grok not connected</span> Add XAI_API_KEY on the server to turn research on.</p>}
        <RunStrip run={latest} running={running} canRun={canDecide} />
        <p className="muted text-xs">
          {brief.nightly ? `Runs by itself every night at ${brief.run_time} (Edmonton)` : "Runs only when someone presses Run research now"} ·{" "}
          {brief.per_run} prospects per run{avgCost !== null ? ` · average Grok cost $${avgCost.toFixed(2)} per run` : ""}
        </p>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <section className="min-w-0">
          <nav className="mb-3 flex gap-1">
            {TABS.map((t) => (
              <Link
                key={t.key}
                href={t.key === "new" ? "/sales/research" : `/sales/research?tab=${t.key}`}
                className={t.key === tab ? "btn-primary" : "btn"}
              >
                {t.label} ({counts[t.key] ?? 0})
              </Link>
            ))}
          </nav>
          <div className="flex flex-col gap-3">
            {list.map((f) => <FindingCard key={f.id} f={f} owners={owners} canDecide={canDecide} defaultOwner={defaultOwner} />)}
            {!list.length && (
              <Empty>
                {tab === "new" ? "Nothing to review. New prospects appear here after each research run." : tab === "accepted" ? "No accepted prospects yet." : "No rejected prospects."}
              </Empty>
            )}
          </div>
        </section>

        <aside className="flex flex-col gap-4">
          <BriefForm brief={brief} editable={canEditBrief} />
          <section className="panel">
            <h2 className="mb-2 font-bold">Recent runs</h2>
            {runList.map((r) => (
              <div key={r.id} className="flex items-center justify-between gap-2 border-t border-line-soft py-2 text-sm">
                <span>
                  {fmtDateTime(r.started_at)}
                  <span className="muted"> · {r.trigger === "schedule" ? "nightly" : "manual"}</span>
                </span>
                <span className="muted text-right">
                  {r.status === "done" ? `${r.kept} new of ${r.found}` : r.status === "running" ? "running" : "failed"}
                  {r.cost_usd !== null ? ` · $${Number(r.cost_usd).toFixed(2)}` : ""}
                </span>
              </div>
            ))}
            {!runList.length && <p className="muted text-sm">None yet.</p>}
          </section>
        </aside>
      </div>
    </div>
  );
}

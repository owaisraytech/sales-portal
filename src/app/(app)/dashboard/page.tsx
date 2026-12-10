import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { requireCtx, canViewOpsAny } from "@/lib/auth";
import { loadRoster, MODULE_LINKS } from "@/lib/data/bots";
import { opsHealth, periodFrom } from "@/lib/kpis";
import { fmtRelative, TZ } from "@/lib/format";
import { NEEDS_ATTENTION, StatusDot, StatusTag, statusSentence } from "@/components/ui";
import { LiveRefresh } from "@/components/live-refresh";

type Item = { key: string; urgent: boolean; title: string; detail?: string | null; href: string; action: string };

function greeting() {
  const h = Number(new Intl.DateTimeFormat("en-CA", { timeZone: TZ, hour: "numeric", hour12: false }).format(new Date()));
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Home: one list of what needs a person, then the bots at a glance. */
export default async function Home() {
  const ctx = await requireCtx();
  const supabase = await createClient();
  const businessIds = ctx.memberships.map((m) => m.business_id);
  const [roster, ops, approvals] = await Promise.all([
    loadRoster(supabase),
    opsHealth({ supabase, period: periodFrom("30d"), businessIds }),
    supabase.from("approvals").select("id", { count: "exact", head: true }).eq("decision", "pending"),
  ]);
  const seesOps = canViewOpsAny(ctx);

  const items: Item[] = [
    ...roster
      .filter((b) => NEEDS_ATTENTION.includes(b.status))
      .map((b) => ({
        key: b.id,
        urgent: b.status !== "review",
        title: `${b.name} ${statusSentence(b.status)}`,
        detail: b.overdue_since
          ? `No update since ${fmtRelative(b.overdue_since)}. Check that the bot is running.`
          : (b.task?.next_action ?? b.lastEvent?.summary),
        // A bot asking for review links straight to the page where the review happens (e.g. the Research inbox).
        href: b.status === "review" && b.tpl.module && MODULE_LINKS[b.tpl.module] ? MODULE_LINKS[b.tpl.module].href : `/command-center?bot=${b.public_id}`,
        action: b.status === "review" ? "Review" : "Open",
      })),
    ...(seesOps && ops.snowToReview
      ? [{ key: "snow", urgent: false, title: `${plural(ops.snowToReview, "snow report", "snow reports")} to review`, detail: "Missing photos or details from the crews.", href: "/snow", action: "Review" }]
      : []),
    ...(seesOps && ops.billingHeld
      ? [{ key: "billing", urgent: false, title: `${plural(ops.billingHeld, "billing row has", "billing rows have")} errors`, detail: "Held back until someone checks them.", href: "/billing", action: "Check" }]
      : []),
    ...(approvals.count
      ? [{ key: "approvals", urgent: false, title: `${plural(approvals.count, "email is", "emails are")} waiting for approval`, detail: "Nothing is sent until someone approves it.", href: "/sales/approvals", action: "Review" }]
      : []),
  ];

  return (
    <div className="max-w-[900px]">
      <LiveRefresh />
      <h1 className="text-[clamp(24px,3.5vw,30px)] font-bold tracking-[-0.03em]">
        {greeting()}, {ctx.fullName.split(" ")[0]}
      </h1>
      <p className="muted mt-0.5 text-sm">
        {items.length ? `${plural(items.length, "thing needs", "things need")} your attention.` : "All good. Nothing needs your attention right now."}
      </p>

      {items.length > 0 && (
        <section className="panel mt-5 p-0 sm:p-0">
          {items.map((it, i) => (
            <div key={it.key} className={`flex items-center gap-4 px-5 py-4 ${i ? "border-t border-line-soft" : ""}`}>
              <i className={`h-9 w-1 shrink-0 rounded ${it.urgent ? "bg-[#d4553f]" : "bg-[#e0a33a]"}`} />
              <div className="min-w-0 flex-1">
                <div className="font-semibold">{it.title}</div>
                {it.detail && <div className="muted truncate">{it.detail}</div>}
              </div>
              <Link className="btn shrink-0" href={it.href}>{it.action}</Link>
            </div>
          ))}
        </section>
      )}

      <div className="mt-8 mb-2 flex items-center justify-between">
        <h2 className="text-lg font-bold">Bots</h2>
        <Link className="text-sm font-semibold text-primary hover:underline" href="/command-center">See all →</Link>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        {roster.map((b) => (
          <Link key={b.id} href={`/command-center?bot=${b.public_id}`} className="flex items-center gap-3 rounded-xl border border-line bg-white px-4 py-3 transition hover:border-primary">
            <StatusDot status={b.status} />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <b className="truncate">{b.name}</b>
                <StatusTag status={b.status} />
              </div>
              <div className="muted truncate">
                {b.task ? `${b.task.title ?? b.task.task_ref}${b.task.steps_total ? ` · ${b.task.steps_done}/${b.task.steps_total}` : ""}` : "No task yet"}
                {" · "}
                {fmtRelative(b.lastEvent?.occurred_at ?? b.last_seen_at)}
              </div>
            </div>
          </Link>
        ))}
        {!roster.length && <p className="muted">No bots yet.</p>}
      </div>

      <div className="mt-8 flex flex-wrap gap-2 text-sm">
        <Link className="btn" href="/command-center/tasks">All open tasks</Link>
        <Link className="btn" href="/command-center/digest">Daily report</Link>
        <Link className="btn" href="/reports">Reports and numbers</Link>
      </div>
    </div>
  );
}

import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { requireCtx, canViewOpsAny } from "@/lib/auth";
import { loadPeople } from "@/lib/data/bots";
import { fmtDateTime, fmtRelative } from "@/lib/format";
import { PageHead, StatusTag, Progress, Empty } from "@/components/ui";
import { FilterSelect } from "@/components/filter-select";
import { LiveRefresh } from "@/components/live-refresh";

type SP = Promise<{ person?: string; biz?: string; snoozed?: string }>;

/** Today's tasks: every open task's owner and next action, plus approvals, follow-ups and snow reviews (section 4.1). */
export default async function TodaysTasks({ searchParams }: { searchParams: SP }) {
  const ctx = await requireCtx();
  const sp = await searchParams;
  const supabase = await createClient();

  let tq = supabase
    .from("tasks")
    .select("id, task_ref, title, status, steps_done, steps_total, next_action, owner_id, snoozed_until, snooze_reason, last_event_at, business:businesses(name, slug), owner:profiles!tasks_owner_id_fkey(full_name), bot:bots(name, public_id, overdue_since)")
    .neq("status", "complete")
    .eq("is_test", false)
    .order("updated_at", { ascending: false });
  if (sp.person) tq = tq.eq("owner_id", sp.person);

  const [{ data: tasksRaw }, people, { data: approvals }, { data: leads }, { data: snow }] = await Promise.all([
    tq,
    loadPeople(supabase),
    supabase.from("approvals").select("id, item_type, lead:leads(id, owner_id, account:accounts(name))").eq("decision", "pending"),
    supabase.from("leads").select("id, owner_id, next_follow_up_at, account:accounts(name), owner:profiles!leads_owner_id_fkey(full_name)").contains("flags", ["follow_up_required"]),
    canViewOpsAny(ctx)
      ? supabase.from("snow_reports").select("id, report_no, site, service_date, issues").eq("review_status", "pending")
      : Promise.resolve({ data: [] as { id: string; report_no: string; site: string; service_date: string; issues: string[] }[] }),
  ]);

  type T = {
    id: string; task_ref: string; title: string | null; status: string; steps_done: number; steps_total: number; next_action: string | null;
    owner_id: string | null; snoozed_until: string | null; snooze_reason: string | null; last_event_at: string | null;
    business: { name: string; slug: string }; owner: { full_name: string } | null; bot: { name: string; public_id: string; overdue_since: string | null };
  };
  const now = Date.now();
  const all = ((tasksRaw ?? []) as unknown as T[]).filter((t) => !sp.biz || t.business.slug === sp.biz);
  const snoozed = all.filter((t) => t.snoozed_until && Date.parse(t.snoozed_until) > now);
  const open = all.filter((t) => !snoozed.includes(t));
  const shown = sp.snoozed ? snoozed : open;
  const followUps = (leads ?? []) as unknown as { id: string; owner_id: string; next_follow_up_at: string | null; account: { name: string }; owner: { full_name: string } | null }[];

  return (
    <div>
      <LiveRefresh />
      <PageHead eyebrow="Command Center / Who needs to act next" title="Open tasks" subtitle="Everything not finished yet, and who needs to act.">
        <Link className="btn" href="/dashboard">← Home</Link>
      </PageHead>

      <div className="my-4 flex flex-wrap items-center gap-2">
        <FilterSelect param="person" label="Person" value={sp.person ?? ""} options={[{ value: "", label: "Everyone" }, ...people.map((p) => ({ value: p.id, label: p.full_name }))]} />
        <FilterSelect
          param="biz"
          label="Business"
          value={sp.biz ?? ""}
          options={[{ value: "", label: "Both businesses" }, ...ctx.memberships.map((m) => ({ value: m.business.slug, label: m.business.name }))]}
        />
        <Link className={`btn ${sp.snoozed ? "btn-on" : ""}`} href={sp.snoozed ? "/command-center/tasks" : "/command-center/tasks?snoozed=1"}>
          Snoozed ({snoozed.length})
        </Link>
      </div>

      <section className="panel">
        <h2 className="mb-2 text-lg font-bold">{sp.snoozed ? "Snoozed tasks" : "Open bot tasks"} ({shown.length})</h2>
        <div className="overflow-x-auto">
          <table className="table">
            <thead>
              <tr><th>Owner</th><th>Task</th><th>Progress</th><th>Status</th><th>Next action</th><th>Updated</th></tr>
            </thead>
            <tbody>
              {shown
                .sort((a, b) => Number(["blocked", "review", "overdue"].includes(b.status)) - Number(["blocked", "review", "overdue"].includes(a.status)))
                .map((t) => (
                  <tr key={t.id}>
                    <td className="font-semibold">{t.owner?.full_name ?? "—"}</td>
                    <td>
                      <Link className="font-semibold underline-offset-2 hover:underline" href={`/command-center/tasks/${t.id}`}>{t.title ?? t.task_ref}</Link>
                      <div className="muted">{t.bot.name} · {t.business.name}</div>
                    </td>
                    <td className="w-32">{t.steps_total ? <Progress done={t.steps_done} total={t.steps_total} /> : "—"}</td>
                    <td><StatusTag status={t.bot.overdue_since ? "overdue" : t.status} /></td>
                    <td>
                      {t.next_action ?? "—"}
                      {t.snoozed_until && <div className="muted">Snoozed until {fmtDateTime(t.snoozed_until)} · {t.snooze_reason}</div>}
                    </td>
                    <td className="muted whitespace-nowrap">{fmtRelative(t.last_event_at)}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
        {!shown.length && <Empty>No open tasks.</Empty>}
      </section>

      <div className="mt-4 grid gap-4 md:grid-cols-3">
        <section className="panel">
          <h2 className="font-bold">Approvals waiting ({approvals?.length ?? 0})</h2>
          <p className="muted mb-2">Drafts waiting for a person. Nothing is sent without approval.</p>
          <Link className="btn" href="/sales/approvals">Open approvals queue →</Link>
        </section>
        <section className="panel">
          <h2 className="mb-2 font-bold">Follow-ups due ({followUps.length})</h2>
          {followUps.map((l) => (
            <Link key={l.id} href={`/sales/leads/${l.id}`} className="block border-t border-line-soft py-2 text-sm hover:underline">
              <b>{l.owner?.full_name ?? "—"}</b> · {l.account.name}
            </Link>
          ))}
          {!followUps.length && <p className="muted">None due.</p>}
        </section>
        {canViewOpsAny(ctx) && (
          <section className="panel">
            <h2 className="mb-2 font-bold">Snow reports to review ({snow?.length ?? 0})</h2>
            {(snow ?? []).map((r) => (
              <Link key={r.id} href="/snow" className="block border-t border-line-soft py-2 text-sm hover:underline">
                <b>{r.site}</b> · {r.report_no} · {r.issues.join("; ")}
              </Link>
            ))}
          </section>
        )}
      </div>
    </div>
  );
}

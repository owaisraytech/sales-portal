import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { requireCtx, isOwnerAny, isOwnerOf, businessesOf } from "@/lib/auth";
import { loadRoster, loadTask, loadPeople, sharedWith, botIncludesPerson, MODULE_LINKS, type RosterBot } from "@/lib/data/bots";
import { fmtTime, fmtDateTime, fmtRelative } from "@/lib/format";
import { NEEDS_ATTENTION, PageHead, StatusTag, StatusDot, Progress, Empty } from "@/components/ui";
import { FilterSelect } from "@/components/filter-select";
import { LiveRefresh } from "@/components/live-refresh";
import { ManualUpdate } from "./manual-update";

type SP = Promise<{ biz?: string; person?: string; attention?: string; bot?: string }>;

const ORIGIN: Record<string, string> = { bot: "Webhook", manual: "Manual", system: "Portal check", example: "Example" };

export default async function CommandCenter({ searchParams }: { searchParams: SP }) {
  const ctx = await requireCtx();
  const sp = await searchParams;
  const supabase = await createClient();
  const [all, people] = await Promise.all([loadRoster(supabase, { businessSlug: sp.biz }), loadPeople(supabase)]);

  const flag = (b: RosterBot) => NEEDS_ATTENTION.includes(b.status);
  const byPerson = all.filter((b) => !sp.person || botIncludesPerson(b, sp.person));
  const list = byPerson.filter((b) => !sp.attention || flag(b));
  const chosen = list.find((b) => b.public_id === sp.bot) ?? list[0] ?? null;
  const detail = chosen?.task ? await loadTask(supabase, chosen.task.id) : null;
  const botEvents = chosen && !detail
    ? ((await supabase.from("events").select("id, summary, occurred_at, status, origin").eq("bot_id", chosen.id).order("occurred_at").limit(30)).data ?? [])
    : [];

  const q = (over: Record<string, string | undefined>) => {
    const p = new URLSearchParams();
    const merged = { biz: sp.biz, person: sp.person, attention: sp.attention, bot: sp.bot, ...over };
    Object.entries(merged).forEach(([k, v]) => v && p.set(k, v));
    return `/command-center?${p.toString()}`;
  };

  const businesses = businessesOf(ctx);
  const timeline = detail
    ? detail.events.map((e) => ({ id: String(e.id), time: fmtTime(e.occurred_at), text: e.summary ?? e.status, origin: e.is_test ? "Local test" : ORIGIN[e.origin], actor: e.actor?.full_name }))
    : botEvents.map((e) => ({ id: String(e.id), time: fmtTime(e.occurred_at), text: e.summary ?? e.status, origin: ORIGIN[e.origin], actor: undefined as string | undefined }));

  const attention = chosen ? NEEDS_ATTENTION.includes(chosen.status) : false;
  const nextStep = chosen?.overdue_since
    ? `No update since ${fmtDateTime(chosen.overdue_since)}. ${chosen.owner.full_name} should check that the bot is running.`
    : (chosen?.task?.next_action ?? "Nothing to do right now.");
  const recent = timeline.slice(-5).reverse();

  return (
    <div>
      <LiveRefresh />
      <PageHead title="Bots" subtitle="What each bot is working on. Click one to see details.">
        <Link className="btn" href="/command-center/history">History</Link>
        {isOwnerAny(ctx) && <Link className="btn-primary" href="/admin/bots/new">＋ Add bot</Link>}
      </PageHead>

      <div className="mt-4 mb-4 flex flex-wrap items-center gap-2">
        {businesses.length > 1 &&
          [{ slug: "", name: "All" }, ...businesses].map((b) => (
            <Link key={b.slug} href={q({ biz: b.slug || undefined, person: undefined, attention: undefined, bot: undefined })} className={`btn py-1.5 ${(sp.biz ?? "") === b.slug ? "btn-on" : ""}`}>
              {b.name}
            </Link>
          ))}
        <Link href={q({ attention: sp.attention ? undefined : "1", bot: undefined })} className={`btn py-1.5 ${sp.attention ? "btn-on" : ""}`}>
          Needs attention ({byPerson.filter(flag).length})
        </Link>
        {people.length > 1 && (
          <FilterSelect
            param="person"
            label="Person"
            value={sp.person ?? ""}
            reset={["bot"]}
            options={[{ value: "", label: "Everyone" }, ...people.map((p) => ({ value: p.id, label: p.full_name }))]}
          />
        )}
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[2fr_3fr]">
        <div className="flex flex-col gap-2">
          {list.map((b) => {
            const selected = b.id === chosen?.id;
            return (
              <Link
                key={b.id}
                href={q({ bot: b.public_id })}
                className={`flex items-center gap-3 rounded-xl border px-4 py-3 transition ${selected ? "border-primary bg-[#eef7e8]" : "border-line bg-white hover:border-primary"}`}
              >
                <StatusDot status={b.status} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <b className="truncate">{b.name}</b>
                    <StatusTag status={b.state === "live" ? b.status : b.state} />
                  </div>
                  <div className="muted truncate">
                    {b.task ? `${b.task.title ?? b.task.task_ref}${b.task.steps_total ? ` · ${b.task.steps_done}/${b.task.steps_total}` : ""}` : "No task yet"}
                  </div>
                  <div className="muted truncate text-xs">
                    {b.owner.full_name} · {fmtRelative(b.lastEvent?.occurred_at ?? b.last_seen_at)}
                  </div>
                </div>
              </Link>
            );
          })}
          {!list.length && <div className="panel"><Empty>No bots here.</Empty></div>}
        </div>

        {chosen && (
          <div className="panel">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xl font-bold tracking-tight">{chosen.name}</h2>
              <StatusTag status={chosen.state === "live" ? chosen.status : chosen.state} />
            </div>
            <p className="muted mb-4">
              {chosen.business.name} · Owner {chosen.owner.full_name}
              {sharedWith(chosen).length ? ` · Shared with ${sharedWith(chosen).map((m) => m.profile.full_name).join(", ")}` : ""}
              {chosen.method === "example" ? " · Example" : ""}
            </p>

            <div className={`rounded-xl p-4 ${attention ? "border border-[#f1c9bf] bg-red-bg/60" : "bg-soft"}`}>
              <div className="text-xs font-bold uppercase tracking-wide text-muted">Next step</div>
              <div className="mt-1 font-semibold">{nextStep}</div>
            </div>

            {detail && detail.steps.length > 0 && (
              <div className="mt-4">
                <div className="mb-2 flex items-center justify-between gap-3">
                  <b className="truncate">{detail.task.title ?? detail.task.task_ref}</b>
                  <div className="w-40"><Progress done={detail.task.steps_done} total={detail.task.steps_total} /></div>
                </div>
                {detail.steps.map((s) => {
                  const bad = ["missing", "blocked", "failed"].includes(s.status);
                  return (
                    <div key={s.step_key} className={`flex items-center gap-2 py-0.5 text-sm ${s.status === "completed" ? "" : bad ? "font-semibold text-red-ink" : "text-muted"}`}>
                      <span className="w-4 text-center">{s.status === "completed" ? "✓" : bad ? "!" : "○"}</span>
                      <span className="flex-1">{s.name}{bad ? " (missing)" : ""}</span>
                      {s.completed_at && <span className="muted tabular-nums">{fmtTime(s.completed_at)}</span>}
                    </div>
                  );
                })}
              </div>
            )}

            <div className="mt-5">
              <b className="text-sm">Latest updates</b>
              {recent.map((e) => (
                <div key={e.id} className="grid grid-cols-[52px_1fr] gap-2 border-t border-line-soft py-1.5 text-sm">
                  <span className="tabular-nums text-muted">{e.time}</span>
                  <span>
                    {e.text}
                    {e.actor && <span className="muted"> · by {e.actor}</span>}
                  </span>
                </div>
              ))}
              {!recent.length && <Empty>No updates yet.</Empty>}
            </div>

            <div className="mt-4 flex flex-wrap gap-2">
              {chosen.task && <Link className="btn-primary" href={`/command-center/tasks/${chosen.task.id}`}>Open task</Link>}
              {chosen.tpl.module && MODULE_LINKS[chosen.tpl.module] && (
                <Link className="btn" href={MODULE_LINKS[chosen.tpl.module].href}>Go to {MODULE_LINKS[chosen.tpl.module].label}</Link>
              )}
              {chosen.task && <ManualUpdate taskId={chosen.task.id} currentStatus={chosen.task.status} />}
              {isOwnerOf(ctx, chosen.business_id) && <Link className="btn" href={`/admin/bots/${chosen.id}`}>Bot settings</Link>}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

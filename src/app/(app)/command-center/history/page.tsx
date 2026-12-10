import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { requireCtx } from "@/lib/auth";
import { fmtDateTime } from "@/lib/format";
import { PageHead, Empty } from "@/components/ui";
import { FilterSelect } from "@/components/filter-select";

type SP = Promise<{ bot?: string; q?: string }>;

/** Activity history: the full event log per bot and task, with raw payload; search and CSV export. */
export default async function History({ searchParams }: { searchParams: SP }) {
  await requireCtx();
  const sp = await searchParams;
  const supabase = await createClient();
  const { data: bots } = await supabase.from("bots").select("id, name").order("name");

  let q = supabase
    .from("events")
    .select("id, event_id, status, origin, step_key, summary, occurred_at, received_at, is_test, payload, bot:bots(name), task:tasks(id, task_ref)")
    .order("received_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(300);
  if (sp.bot) q = q.eq("bot_id", sp.bot);
  if (sp.q) q = q.or(`summary.ilike.%${sp.q.replace(/[%,()]/g, " ")}%,event_id.ilike.%${sp.q.replace(/[%,()]/g, " ")}%`);
  const { data } = await q;
  const events = (data ?? []) as unknown as {
    id: number; event_id: string; status: string; origin: string; step_key: string | null; summary: string | null; occurred_at: string;
    received_at: string; is_test: boolean; payload: unknown; bot: { name: string }; task: { id: string; task_ref: string } | null;
  }[];

  const exportHref = `/api/events/export?${new URLSearchParams(Object.entries(sp).filter(([, v]) => v) as [string, string][]).toString()}`;

  return (
    <div>
      <PageHead eyebrow="Command Center / Activity history" title="History" subtitle="Every update from every bot.">
        <a className="btn" href={exportHref}>Export CSV</a>
        <Link className="btn" href="/command-center">← Bots</Link>
      </PageHead>
      <form className="my-4 flex flex-wrap gap-2" action="/command-center/history">
        <FilterSelect param="bot" label="Bot" value={sp.bot ?? ""} options={[{ value: "", label: "All bots" }, ...(bots ?? []).map((b) => ({ value: b.id, label: b.name }))]} />
        {sp.bot && <input type="hidden" name="bot" value={sp.bot} />}
        <input className="input w-64" name="q" defaultValue={sp.q} placeholder="Search summary or event_id" />
        <button className="btn">Search</button>
      </form>
      <section className="panel">
        {events.map((e) => (
          <details key={e.id} className="border-t border-line-soft py-2 text-sm first:border-0">
            <summary className="grid cursor-pointer grid-cols-[110px_130px_1fr] gap-2">
              <span className="tabular-nums text-[#517264]">{fmtDateTime(e.occurred_at)}</span>
              <b>{e.bot.name}</b>
              <span>
                {e.summary ?? "—"}
                <span className="muted"> · {e.is_test ? "test" : e.origin} · {e.status}{e.step_key ? ` · ${e.step_key}` : ""}{e.task ? ` · ${e.task.task_ref}` : ""}</span>
              </span>
            </summary>
            <pre className="mt-2 overflow-x-auto rounded-lg bg-soft p-3 text-xs">{JSON.stringify(e.payload, null, 2)}</pre>
            <p className="muted">event_id {e.event_id} · received {fmtDateTime(e.received_at)}{e.task && <> · <Link className="underline" href={`/command-center/tasks/${e.task.id}`}>open task</Link></>}</p>
          </details>
        ))}
        {!events.length && <Empty>No events match.</Empty>}
      </section>
    </div>
  );
}

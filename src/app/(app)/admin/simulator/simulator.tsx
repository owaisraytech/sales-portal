"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { SIM_KEY_STORAGE } from "../bots/key-panel";
import { edmontonIso } from "@/lib/format";

export type SimBot = {
  id: string; public_id: string; name: string; state: string; workflow_key: string | null; method: string;
  business: { name: string };
  steps: { key: string; index: number; name: string }[];
};

type Log = { at: string; request: unknown; status: number; response: unknown };

/** "09:42" today in Edmonton → ISO with that day's real offset. */
const edmontonAt = (time: string) => edmontonIso(time);

export function Simulator({ bots }: { bots: SimBot[] }) {
  const [botId, setBotId] = useState(bots[0]?.public_id ?? "");
  const bot = bots.find((b) => b.public_id === botId);
  const [key, setKey] = useState("");
  const [taskRef, setTaskRef] = useState("EST-1042");
  const [log, setLog] = useState<Log[]>([]);
  const [last, setLast] = useState<Record<string, unknown> | null>(null);
  const [busy, setBusy] = useState(false);
  const num = taskRef.replace(/\D/g, "") || "1042";

  useEffect(() => {
    setKey(sessionStorage.getItem(SIM_KEY_STORAGE(botId)) ?? "");
  }, [botId]);

  async function send(event: Record<string, unknown>, test = false) {
    const res = await fetch(`/api/events${test ? "?test=1" : ""}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key.trim()}`, "Content-Type": "application/json" },
      body: JSON.stringify(event),
    });
    const response = await res.json().catch(() => ({}));
    setLog((l) => [{ at: new Date().toLocaleTimeString(), request: event, status: res.status, response }, ...l].slice(0, 30));
    setLast(event);
    return res.ok;
  }

  async function run(events: Record<string, unknown>[], test = false) {
    setBusy(true);
    for (const e of events) if (!(await send(e, test))) break;
    setBusy(false);
  }

  const base = (step: SimBot["steps"][number] | null, status: string, time: string, summary: string, extra: Record<string, unknown> = {}) => ({
    event_id: `${taskRef.toLowerCase()}-${step ? `step${step.index}` : "task"}-${status}-0001`,
    bot_id: bot?.public_id,
    task_ref: taskRef,
    task_title: `Estimate #${num}`,
    workflow: bot?.workflow_key ?? undefined,
    ...(step ? { step: { key: step.key, index: step.index, of: bot!.steps.length } } : {}),
    status,
    occurred_at: edmontonAt(time),
    summary,
    ...extra,
  });

  const isEstimate = bot?.workflow_key === "estimate_v1";
  const s = (k: string) => bot?.steps.find((x) => x.key === k) ?? null;

  const demo = isEstimate
    ? {
        steps1to4: [
          base(s("pdf_takeoff"), "completed", "09:10:00", `Estimate #${num} · PDF received and takeoff completed.`),
          base(s("measurement_check"), "completed", "09:25:00", "Measurements checked."),
          base(s("quickbooks_pricing"), "completed", "09:25:30", "QuickBooks pricing retrieved."),
          base(s("prepare_estimate"), "completed", "09:42:00", "Estimate prepared from takeoff and QuickBooks pricing."),
        ],
        missing: base(s("sharepoint_upload"), "missing", "09:42:30", "Estimate prepared. SharePoint upload still missing.", {
          event_id: `${taskRef.toLowerCase()}-exc-0001`,
          next_action: `File estimate #${num} in SharePoint and confirm the document link.`,
        }),
        receipt: base(s("sharepoint_upload"), "completed", "10:05:00", `File receipt confirmed for #${num}. All five steps recorded.`, {
          source_url: `https://example.sharepoint.com/sites/Estimates/${taskRef}.pdf`,
          evidence: { type: "file_receipt", file_id: "simulated-graph-item-id" },
        }),
      }
    : null;

  if (!bots.length) {
    return (
      <div className="panel mt-4">
        No webhook bots yet. <Link className="underline" href="/admin/bots/new">Add a bot</Link> (e.g. the Estimator template), then come back here.
      </div>
    );
  }

  return (
    <div className="mt-4 grid items-start gap-4 lg:grid-cols-[2fr_3fr]">
      <section className="panel">
        <label className="label">
          Bot
          <select className="input mt-1" value={botId} onChange={(e) => setBotId(e.target.value)}>
            {bots.map((b) => <option key={b.public_id} value={b.public_id}>{b.name} · {b.public_id} · {b.business.name} · {b.state}</option>)}
          </select>
        </label>
        <label className="label">
          Bot API key <span className="muted font-normal">(shown once at creation or rotation)</span>
          <input className="input mt-1 font-mono" value={key} onChange={(e) => setKey(e.target.value)} placeholder="gdb_live_…" />
        </label>
        <label className="label">
          Task ref
          <input className="input mt-1" value={taskRef} onChange={(e) => setTaskRef(e.target.value.toUpperCase())} />
        </label>
        {bot && bot.state !== "live" && <p className="mb-3 text-sm text-amber-ink">This bot is {bot.state}: only test events are accepted until it is set Live.</p>}

        <div className="flex flex-col gap-2">
          <button className="btn" disabled={busy || !key} onClick={() => run([{ event_id: `test-${botId}-${Date.now()}`, bot_id: botId, task_ref: "TEST", status: "test", occurred_at: new Date().toISOString(), summary: "Test update received." }], true)}>
            Send test event
          </button>
          {demo && (
            <>
              <button className="btn-primary" disabled={busy || !key} onClick={() => run(demo.steps1to4)}>1 · Run steps 1–4 (09:10 → 09:42)</button>
              <button className="btn" disabled={busy || !key} onClick={() => run([demo.missing])}>2 · Report SharePoint upload missing</button>
              <button className="btn" disabled={busy || !key || !last} onClick={() => last && run([last])}>3 · Re-send the last event (duplicate)</button>
              <button className="btn-primary" disabled={busy || !key} onClick={() => run([demo.receipt])}>4 · Send step 5 file receipt (10:05)</button>
            </>
          )}
          <button className="btn" disabled={busy || !key} onClick={() => run([{ event_id: `hb-${Date.now()}`, bot_id: botId, status: "heartbeat", occurred_at: new Date().toISOString(), summary: "Heartbeat." }])}>
            Heartbeat (check-in)
          </button>
        </div>

        {bot && bot.steps.length > 0 && (
          <details className="mt-4">
            <summary className="cursor-pointer text-sm font-semibold">Single steps</summary>
            {bot.steps.map((st) => (
              <div key={st.key} className="mt-2 flex items-center justify-between gap-2 text-sm">
                <span>{st.index}. {st.name}</span>
                <span className="flex gap-1">
                  <button className="btn py-1" disabled={busy || !key} onClick={() => run([{ ...base(st, "completed", new Date().toTimeString().slice(0, 8), `${st.name} completed.`), event_id: `${taskRef.toLowerCase()}-step${st.index}-${Date.now()}`, occurred_at: new Date().toISOString() }])}>Done</button>
                  <button className="btn py-1" disabled={busy || !key} onClick={() => run([{ ...base(st, "missing", "00:00:00", `${st.name} missing.`), event_id: `${taskRef.toLowerCase()}-step${st.index}-miss-${Date.now()}`, occurred_at: new Date().toISOString() }])}>Missing</button>
                </span>
              </div>
            ))}
          </details>
        )}
        <p className="muted mt-4">
          <Link className="underline" href={`/command-center?bot=${botId}`}>Open this bot on the Bots page</Link> in another tab to watch it update live.
        </p>
      </section>

      <section className="panel">
        <h2 className="mb-2 text-lg font-bold">Requests and responses</h2>
        {log.map((l, i) => (
          <details key={i} open={i === 0} className="border-t border-line-soft py-2 text-sm">
            <summary className="cursor-pointer">
              <span className={l.status < 300 ? "tag-ok" : "tag-red"}>{l.status}</span>{" "}
              <b>{String((l.request as { status?: string }).status)}</b> {String((l.request as { step?: { key: string } }).step?.key ?? "")} ·{" "}
              {JSON.stringify(l.response)}
              <span className="muted"> · {l.at}</span>
            </summary>
            <pre className="mt-2 overflow-x-auto rounded-lg bg-soft p-3 text-xs">{JSON.stringify(l.request, null, 2)}</pre>
          </details>
        ))}
        {!log.length && <p className="muted">Nothing sent yet.</p>}
      </section>
    </div>
  );
}

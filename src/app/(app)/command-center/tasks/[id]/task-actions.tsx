"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";

async function call(url: string, method: string, body?: unknown) {
  const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.message ?? `Request failed (${res.status})`);
  return json;
}

export function TaskActions(props: {
  taskId: string;
  snoozed: boolean;
  canReassign: boolean;
  people: { id: string; full_name: string }[];
  ownerId: string | null;
  canDispatch: boolean;
  alertIds: string[];
}) {
  const router = useRouter();
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
      setMsg(done);
      router.refresh();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel">
      <h2 className="mb-3 font-bold">Task actions</h2>

      {props.snoozed ? (
        <button className="btn mb-3" disabled={busy} onClick={() => run(() => call(`/api/tasks/${props.taskId}`, "PATCH", { action: "unsnooze" }), "Snooze removed.")}>
          Remove snooze
        </button>
      ) : (
        <form
          className="mb-4"
          action={(f) =>
            run(
              () =>
                call(`/api/tasks/${props.taskId}`, "PATCH", {
                  action: "snooze",
                  until: new Date(Date.now() + Number(f.get("hours")) * 3600_000).toISOString(),
                  reason: f.get("reason"),
                }),
              "Snoozed.",
            )
          }
        >
          <div className="label mb-1">Snooze with reason</div>
          <div className="flex gap-2">
            <select name="hours" className="input w-28" defaultValue="4">
              <option value="1">1 hour</option>
              <option value="4">4 hours</option>
              <option value="24">1 day</option>
            </select>
            <input name="reason" className="input" required minLength={3} maxLength={200} placeholder="Waiting on the crew lead" />
            <button className="btn" disabled={busy}>Snooze</button>
          </div>
        </form>
      )}

      {props.canReassign && (
        <form className="mb-4" action={(f) => run(() => call(`/api/tasks/${props.taskId}`, "PATCH", { action: "reassign", owner_id: f.get("owner") }), "Reassigned.")}>
          <div className="label mb-1">Reassign</div>
          <div className="flex gap-2">
            <select name="owner" className="input" defaultValue={props.ownerId ?? ""}>
              {props.people.map((p) => (
                <option key={p.id} value={p.id}>{p.full_name}</option>
              ))}
            </select>
            <button className="btn" disabled={busy}>Reassign</button>
          </div>
        </form>
      )}

      {props.alertIds.length > 0 && (
        <button
          className="btn mb-3"
          disabled={busy}
          onClick={() => run(() => Promise.all(props.alertIds.map((a) => call(`/api/alerts/${a}/resolve`, "POST"))), "Alert resolved.")}
        >
          Resolve alert manually
        </button>
      )}

      {props.canDispatch && (
        <button className="btn mb-3 ml-2" disabled={busy} onClick={() => run(() => call(`/api/tasks/${props.taskId}/dispatch`, "POST", {}), "Sent to the bot's routine.")}>
          Send to Grok Bot
        </button>
      )}

      {msg && <p className="muted">{msg}</p>}
    </section>
  );
}

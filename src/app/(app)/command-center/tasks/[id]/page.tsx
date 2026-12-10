import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireCtx, isManagerOf } from "@/lib/auth";
import { loadTask, loadPeople, MODULE_LINKS } from "@/lib/data/bots";
import { fmtDateTime, fmtTime, scheduleLabel } from "@/lib/format";
import { PageHead, StatusTag, Progress, Empty } from "@/components/ui";
import { LiveRefresh } from "@/components/live-refresh";
import { ManualUpdate } from "../../manual-update";
import { TaskActions } from "./task-actions";

const ORIGIN: Record<string, string> = { bot: "Bot", manual: "Manual", system: "Portal check", example: "Example" };

export default async function TaskPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireCtx();
  const { id } = await params;
  const supabase = await createClient();
  const detail = await loadTask(supabase, id);
  if (!detail) notFound();
  const { task, steps, events, alerts } = detail;
  const people = isManagerOf(ctx, task.business_id) ? await loadPeople(supabase) : [];
  const openAlerts = alerts.filter((a) => !a.resolved_at);
  const moduleLink = task.bot.tpl.module ? MODULE_LINKS[task.bot.tpl.module] : null;

  return (
    <div>
      <LiveRefresh />
      <PageHead eyebrow={`Command Center / ${task.bot.name} / ${task.task_ref}`} title={task.title ?? task.task_ref}>
        <StatusTag status={task.status} />
        <Link className="btn" href={`/command-center?bot=${task.bot.public_id}`}>← Bots</Link>
      </PageHead>
      <p className="muted mt-1">
        {task.business.name} · Owner {task.owner?.full_name ?? "—"} · {task.bot.tpl.source_label} / {scheduleLabel(task.bot.schedule)}
        {task.snoozed_until && ` · Snoozed until ${fmtDateTime(task.snoozed_until)} (${task.snooze_reason})`}
      </p>

      <div className="mt-4 grid items-start gap-4 lg:grid-cols-[3fr_2fr]">
        <div className="flex flex-col gap-4">
          {steps.length > 0 && (
            <section className="panel">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-lg font-bold">Workflow steps</h2>
                <div className="w-48"><Progress done={task.steps_done} total={task.steps_total} /></div>
              </div>
              <table className="table">
                <thead>
                  <tr><th>#</th><th>Step</th><th>Status</th><th>Time</th><th>Proof</th></tr>
                </thead>
                <tbody>
                  {steps.map((s) => {
                    const bad = ["missing", "blocked", "failed"].includes(s.status);
                    const alert = alerts.find((a) => a.step_key === s.step_key);
                    return (
                      <tr key={s.step_key} className={bad ? "bg-red-bg/50" : ""}>
                        <td className="tabular-nums">{s.step_index}</td>
                        <td className="font-semibold">{s.name}<div className="muted font-mono text-xs">{s.step_key}</div></td>
                        <td>
                          {s.status === "completed" ? <span className="tag-ok">✓ Completed</span> : bad ? <span className="tag-red">{s.status[0].toUpperCase() + s.status.slice(1)}</span> : <span className="tag-grey">{s.status.replace("_", " ")}</span>}
                          {alert && (
                            <div className="muted mt-1">
                              Alert {alert.resolved_at ? "resolved" : alert.sent_at ? "sent to Teams" : "not sent (preview)"}
                            </div>
                          )}
                        </td>
                        <td className="tabular-nums">{fmtTime(s.completed_at ?? s.last_event_at)}</td>
                        <td>{s.source_url ? <a className="underline" href={s.source_url} target="_blank" rel="noreferrer">Open</a> : "—"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </section>
          )}

          <section className="panel">
            <h2 className="mb-2 text-lg font-bold">Event timeline</h2>
            {events.map((e) => (
              <details key={e.id} className="border-t border-[#eef0eb] py-2 text-sm">
                <summary className="grid cursor-pointer grid-cols-[110px_1fr] gap-2.5">
                  <b className="tabular-nums text-[#517264]">{fmtDateTime(e.occurred_at)}</b>
                  <span>
                    {e.summary ?? e.status}
                    <span className="muted">
                      {" "}· {e.is_test ? "Local test" : ORIGIN[e.origin]}
                      {e.actor ? ` by ${e.actor.full_name}` : ""} · {e.status}
                      {e.step_key ? ` · ${e.step_key}` : ""}
                    </span>
                  </span>
                </summary>
                <pre className="mt-2 overflow-x-auto rounded-lg bg-soft p-3 text-xs">{JSON.stringify(e.payload, null, 2)}</pre>
                <p className="muted">event_id {e.event_id} · received {fmtDateTime(e.received_at)}</p>
              </details>
            ))}
            {!events.length && <Empty>No events yet.</Empty>}
          </section>
        </div>

        <div className="flex flex-col gap-4">
          <section className="panel">
            <div className="eyebrow">Next action</div>
            <p className="font-semibold">{task.next_action ?? "—"}</p>
            {task.source_url && (
              <p className="mt-2 text-sm">
                Source · <a className="underline" href={task.source_url} target="_blank" rel="noreferrer">{task.source_url}</a>
              </p>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              {moduleLink && <Link className="btn-primary" href={moduleLink.href}>Open {moduleLink.label} →</Link>}
              <ManualUpdate taskId={task.id} currentStatus={task.status} />
            </div>
          </section>

          {openAlerts.map((a) => (
            <section key={a.id} className="panel">
              <div className="flex items-center justify-between">
                <h2 className="font-bold">Teams alert</h2>
                <span className={a.sent_at ? "tag-ok" : "tag"}>{a.sent_at ? `Sent ${fmtTime(a.sent_at)}` : "Not sent · preview"}</span>
              </div>
              <div className="action-box mt-2">
                <b>To {a.recipient?.full_name ?? "owner"} · {task.business.name}</b>
                <p className="my-1">{a.title}</p>
                {a.body && <p className="my-1">{a.body}</p>}
                {a.next_action}
              </div>
              {a.send_error && <p className="mt-2 text-sm text-red-ink">Last send failed: {a.send_error}</p>}
              {!a.sent_at && !a.send_error && <p className="muted mt-2">Teams is not connected (ALERTS_ENABLED=false). Production routing needs a confirmed channel.</p>}
            </section>
          ))}

          <TaskActions
            taskId={task.id}
            snoozed={!!task.snoozed_until}
            canReassign={isManagerOf(ctx, task.business_id)}
            people={people}
            ownerId={task.owner_id}
            canDispatch={!!task.bot.dispatch_url}
            alertIds={openAlerts.map((a) => a.id)}
          />
        </div>
      </div>
    </div>
  );
}

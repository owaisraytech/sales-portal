"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";

/** REQ-CC-5: a person posts status + outcome + next action; stored as an event with origin = manual. */
export function ManualUpdate({ taskId, currentStatus }: { taskId: string; currentStatus: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) {
    return (
      <button className="btn" onClick={() => setOpen(true)}>
        Add update
      </button>
    );
  }

  async function submit(form: FormData) {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/tasks/${taskId}/updates`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        status: form.get("status"),
        summary: form.get("summary"),
        next_action: form.get("next_action"),
      }),
    });
    setBusy(false);
    if (!res.ok) {
      setError((await res.json().catch(() => ({}))).message ?? "Could not save the update");
      return;
    }
    setOpen(false);
    router.refresh();
  }

  return (
    <form action={submit} className="mt-2 w-full rounded-xl border border-line p-4">
      <p className="muted mb-3">Enter an approved work summary. Avoid personal or confidential details.</p>
      <label className="label">
        Status
        <select name="status" className="input mt-1" defaultValue={["complete", "in_progress", "review", "blocked"].includes(currentStatus) ? (currentStatus === "complete" ? "completed" : currentStatus) : "in_progress"}>
          <option value="completed">Complete</option>
          <option value="in_progress">In progress</option>
          <option value="review">Review</option>
          <option value="blocked">Blocked</option>
        </select>
      </label>
      <label className="label">
        Outcome
        <input name="summary" className="input mt-1" required maxLength={150} placeholder="Checked the missing reports" />
      </label>
      <label className="label">
        Next action
        <input name="next_action" className="input mt-1" required maxLength={130} placeholder="Confirm the service type with the crew" />
      </label>
      {error && <p className="mb-2 text-sm text-red-ink">{error}</p>}
      <div className="flex gap-2">
        <button className="btn-primary" disabled={busy}>{busy ? "Saving…" : "Post update"}</button>
        <button type="button" className="btn" onClick={() => setOpen(false)}>Cancel</button>
      </div>
    </form>
  );
}

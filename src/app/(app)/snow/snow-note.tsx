"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";

/** Note + crew-lead assignment for a snow report (saved server-side, REQ-SNOW-5). */
export function SnowNote({ id, note, assigneeId, people }: { id: string; note: string | null; assigneeId: string | null; people: { id: string; full_name: string }[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const assignee = people.find((p) => p.id === assigneeId);

  if (!open) {
    return (
      <div className="mt-1 text-sm">
        {note && <p className="muted">Note · {note}</p>}
        {assignee && <p className="muted">Assigned to {assignee.full_name}</p>}
        <button className="text-xs font-semibold text-primary underline" onClick={() => setOpen(true)}>
          {note || assignee ? "Edit note / assignee" : "Add note or assign"}
        </button>
      </div>
    );
  }
  return (
    <form
      className="mt-2 flex flex-col gap-2"
      action={async (f) => {
        const res = await fetch(`/api/snow/exceptions/${id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ note: f.get("note") || null, assignee_id: f.get("assignee") || null }),
        });
        if (!res.ok) return setError((await res.json().catch(() => ({}))).message ?? "Failed");
        setOpen(false);
        router.refresh();
      }}
    >
      <input name="note" className="input" defaultValue={note ?? ""} maxLength={500} placeholder="e.g. Ron re-sending photos tonight" />
      <select name="assignee" className="input" defaultValue={assigneeId ?? ""}>
        <option value="">No assignee</option>
        {people.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
      </select>
      <div className="flex gap-2">
        <button className="btn-primary">Save</button>
        <button type="button" className="btn" onClick={() => setOpen(false)}>Cancel</button>
      </div>
      {error && <small className="text-red-ink">{error}</small>}
    </form>
  );
}

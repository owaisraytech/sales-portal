"use client";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { edmontonIso } from "@/lib/format";

/** Next Tuesday 10:00 Edmonton — the prototype's sample booking (offset resolved on submit). */
function nextTuesday10() {
  const d = new Date();
  d.setDate(d.getDate() + ((2 - d.getDay() + 7) % 7 || 7));
  return `${d.toISOString().slice(0, 10)}T10:00`;
}

export function LeadActions(p: {
  leadId: string; stage: string; stages: { key: string; label: string }[]; lostReasons: string[]; hasPending: boolean; queued: boolean;
  optedOut: boolean; accountName: string; ownerName: string; closed: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  async function act(body: Record<string, unknown>, done?: string) {
    setBusy(true);
    setMsg(null);
    const res = await fetch(`/api/leads/${p.leadId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const json = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setMsg(json.message ?? "Failed");
    if (done) setMsg(done);
    router.refresh();
  }

  const draft = `Hi ${p.accountName} team,\n\nAre you reviewing snow clearing or grounds maintenance contracts for any Edmonton properties? GDB can walk the sites with you and prepare a quote. Would a short call next week work?\n\n${p.ownerName} · GDB Landscaping`;

  return (
    <section className="panel flex flex-col gap-4">
      <div>
        <h2 className="font-bold">Next step</h2>
        <p className="muted">Simulated workflow · No emails sent or calendar events created.</p>
      </div>

      {!p.closed && !p.optedOut && (
        <div className="flex flex-col gap-2">
          {p.hasPending && <Link className="btn-primary" href="/sales/approvals">Review the draft before outreach →</Link>}
          {!p.hasPending && !p.queued && ["new_lead", "draft_approved", "contacted"].includes(p.stage) && (
            <button className="btn-primary" disabled={busy} onClick={() => act({ action: "draft", subject: "Snow clearing and grounds maintenance", content: draft }, "Draft created and waiting for approval.")}>
              Create outreach draft
            </button>
          )}
          {p.queued && <button className="btn-primary" disabled={busy} onClick={() => act({ action: "simulate_send" }, "Simulated send recorded. Follow-up due in 3 days unless the prospect replies.")}>Simulate send →</button>}
          {p.stage === "contacted" && <button className="btn" disabled={busy} onClick={() => act({ action: "simulate_reply", text: "Tuesday morning works." }, "“Tuesday morning works.” Follow-up cancelled.")}>Simulate reply →</button>}
          {p.stage === "replied" && (
            <form className="flex flex-col gap-2" action={(f) => { const [date, time] = String(f.get("at")).split("T"); return act({ action: "book_meeting", at: edmontonIso(time, date), note: f.get("note") }, "Meeting booked (simulated)."); }}>
              <label className="label mb-0">Meeting / site walk (Edmonton time)<input name="at" type="datetime-local" className="input mt-1" defaultValue={nextTuesday10()} required /></label>
              <input name="note" className="input" defaultValue="Tuesday · 10 AM Edmonton · Site assessment call" />
              <button className="btn-primary" disabled={busy}>Simulate booking →</button>
            </form>
          )}
        </div>
      )}

      {!p.closed && (
        <form className="flex gap-2" action={(f) => act({ action: "stage", stage: f.get("stage") }, "Stage updated.")}>
          <select name="stage" className="input" defaultValue={p.stage}>{p.stages.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}</select>
          <button className="btn" disabled={busy}>Move</button>
        </form>
      )}

      {!p.closed && (
        <details>
          <summary className="cursor-pointer text-sm font-semibold">Close the lead</summary>
          <form className="mt-2 flex gap-2" action={(f) => act({ action: "lost", reason: f.get("reason") })}>
            <select name="reason" className="input" required defaultValue="">
              <option value="" disabled>Lost reason (required)</option>
              {p.lostReasons.map((r) => <option key={r}>{r}</option>)}
            </select>
            <button className="btn-danger" disabled={busy}>Mark lost</button>
          </form>
          <form className="mt-2 flex gap-2" action={(f) => act({ action: "won", value: f.get("value") ? Number(f.get("value")) : null, service: f.get("service") })}>
            <input name="value" type="number" min={0} className="input" placeholder="Annual contract value" />
            <select name="service" className="input"><option value="maintenance">Maintenance</option><option value="snow">Snow</option><option value="supply">Supply</option></select>
            <button className="btn-primary" disabled={busy}>Mark won</button>
          </form>
        </details>
      )}

      {!p.optedOut && !p.closed && (
        <button className="btn-danger" disabled={busy} onClick={() => confirm("Record an opt-out? All drafts and follow-ups for this contact stop.") && act({ action: "opt_out" }, "Opt-out recorded.")}>
          Record opt-out (unsubscribe)
        </button>
      )}
      {msg && <p className="text-sm font-semibold">{msg}</p>}
    </section>
  );
}

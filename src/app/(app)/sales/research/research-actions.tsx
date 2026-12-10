"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import type { Brief } from "@/lib/research/brief";

async function send(url: string, method: string, body?: unknown) {
  const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const json = await res.json().catch(() => ({}));
  return res.ok ? { ok: true as const, json } : { ok: false as const, message: (json.message as string) ?? `Failed (${res.status})` };
}

export function RunNowButton({ disabled, running }: { disabled: boolean; running: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="inline-flex flex-col items-end">
      <button
        type="button"
        className="btn-primary"
        disabled={disabled || busy}
        onClick={async () => {
          setBusy(true);
          setError(null);
          const r = await send("/api/research/runs", "POST");
          setBusy(false);
          if (!r.ok) setError(r.message);
          router.refresh();
        }}
      >
        {running || busy ? "Searching…" : "Run research now"}
      </button>
      {error && <small className="mt-1 max-w-xs text-red-ink">{error}</small>}
    </span>
  );
}

export function FindingActions({
  id, status, owners, defaultOwner, reasons,
}: { id: string; status: "new" | "rejected" | "accepted"; owners: { id: string; name: string }[]; defaultOwner: string; reasons: string[] }) {
  const router = useRouter();
  const [mode, setMode] = useState<"idle" | "accept" | "reject">("idle");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function act(body: unknown) {
    setBusy(true);
    setError(null);
    const r = await send(`/api/research/findings/${id}`, "PATCH", body);
    setBusy(false);
    if (!r.ok) return setError(r.message);
    if (r.json.lead_id) router.push(`/sales/leads/${r.json.lead_id}`);
    else router.refresh();
  }

  if (status === "rejected")
    return (
      <div className="mt-3">
        <button type="button" className="btn" disabled={busy} onClick={() => act({ action: "reopen" })}>Put back to review</button>
        {error && <small className="ml-2 text-red-ink">{error}</small>}
      </div>
    );

  return (
    <div className="mt-3 border-t border-line-soft pt-3">
      {mode === "idle" && (
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-primary" onClick={() => setMode("accept")}>Accept as lead</button>
          <button type="button" className="btn" onClick={() => setMode("reject")}>Reject</button>
        </div>
      )}
      {mode === "accept" && (
        <form className="flex flex-wrap items-end gap-2" action={(f) => act({ action: "accept", owner_id: String(f.get("owner")) })}>
          <label className="label mb-0">
            Lead owner
            <select name="owner" className="input mt-1" defaultValue={defaultOwner}>
              {owners.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </select>
          </label>
          <button className="btn-primary" disabled={busy}>{busy ? "…" : "Create lead"}</button>
          <button type="button" className="btn" onClick={() => setMode("idle")}>Cancel</button>
        </form>
      )}
      {mode === "reject" && (
        <form
          className="flex flex-wrap items-end gap-2"
          action={(f) => act({ action: "reject", reason: String(f.get("reason")), note: String(f.get("note") ?? "").trim() || null })}
        >
          <label className="label mb-0">
            Reason
            <select name="reason" className="input mt-1" defaultValue={reasons[0]}>
              {reasons.map((r) => <option key={r}>{r}</option>)}
            </select>
          </label>
          <label className="label mb-0 min-w-48 flex-1">
            Note (optional, helps the next search)
            <input name="note" className="input mt-1" maxLength={300} placeholder="e.g. under 1 acre, gravel lot" />
          </label>
          <button className="btn-danger" disabled={busy}>{busy ? "…" : "Reject"}</button>
          <button type="button" className="btn" onClick={() => setMode("idle")}>Cancel</button>
        </form>
      )}
      {error && <p className="mt-1 text-sm text-red-ink">{error}</p>}
    </div>
  );
}

export function BriefForm({ brief, editable }: { brief: Brief; editable: boolean }) {
  const router = useRouter();
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!editable)
    return (
      <section className="panel text-sm">
        <h2 className="mb-2 font-bold">What the bot looks for</h2>
        <p><b>Service:</b> {brief.service}</p>
        <p className="mt-1"><b>Area:</b> {brief.area}</p>
        <p className="mt-1"><b>Types:</b> {brief.property_types.join("; ")}</p>
        {brief.min_size && <p className="mt-1"><b>Skip if smaller than:</b> {brief.min_size}</p>}
        <p className="muted mt-2 text-xs">Only owners can change this.</p>
      </section>
    );

  return (
    <form
      className="panel"
      action={async (f) => {
        setBusy(true);
        const next: Brief = {
          business_slug: brief.business_slug,
          nightly: f.get("nightly") === "on",
          run_time: String(f.get("run_time")),
          per_run: Number(f.get("per_run")),
          service: String(f.get("service")).trim(),
          area: String(f.get("area")).trim(),
          property_types: String(f.get("property_types")).split("\n").map((s) => s.trim()).filter(Boolean),
          min_size: String(f.get("min_size") ?? "").trim(),
          instructions: String(f.get("instructions") ?? "").trim(),
        };
        const r = await send("/api/research/brief", "PATCH", next);
        setBusy(false);
        setMsg(r.ok ? "Saved. The next run uses this." : r.message);
        if (r.ok) router.refresh();
      }}
    >
      <h2 className="mb-1 font-bold">What the bot looks for</h2>
      <p className="muted mb-3 text-xs">Owners only. Changes apply from the next run.</p>
      <label className="label">Service we sell<textarea name="service" className="input mt-1" rows={2} defaultValue={brief.service} /></label>
      <label className="label">Service area<input name="area" className="input mt-1" defaultValue={brief.area} /></label>
      <label className="label">
        Types of prospects, one per line, most important first
        <textarea name="property_types" className="input mt-1" rows={4} defaultValue={brief.property_types.join("\n")} />
      </label>
      <label className="label">Skip if smaller than (optional)<input name="min_size" className="input mt-1" defaultValue={brief.min_size} placeholder="e.g. lots under 1 acre" /></label>
      <div className="grid grid-cols-2 gap-2">
        <label className="label">Prospects per run<input name="per_run" type="number" min={3} max={25} className="input mt-1" defaultValue={brief.per_run} /></label>
        <label className="label">Nightly at (Edmonton)<input name="run_time" type="time" className="input mt-1" defaultValue={brief.run_time} /></label>
      </div>
      <label className="mb-3 flex items-center gap-2 text-sm">
        <input name="nightly" type="checkbox" defaultChecked={brief.nightly} /> Run by itself every night
      </label>
      <label className="label">
        Extra instructions for Grok (optional)
        <textarea name="instructions" className="input mt-1" rows={4} maxLength={4000} defaultValue={brief.instructions} placeholder="Paste your Grok bot's instructions here, e.g. focus on property managers with 5+ sites." />
      </label>
      <button className="btn-primary" disabled={busy}>{busy ? "Saving…" : "Save"}</button>
      {msg && <p className="mt-2 text-sm">{msg}</p>}
    </form>
  );
}

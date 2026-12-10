"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";

async function patch(body: unknown) {
  const res = await fetch("/api/settings", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const json = await res.json().catch(() => ({}));
  return res.ok ? null : (json.message ?? `Failed (${res.status})`);
}

type Values = {
  stale_grace_minutes: number; checkin_window_minutes: number; follow_up_days: number; dormant_days: number;
  active_contracts: number; property_target: number; digest_times: string[];
};

const FIELDS: [keyof Omit<Values, "digest_times">, string][] = [
  ["stale_grace_minutes", "Stale-bot grace after a check-in time (minutes)"],
  ["checkin_window_minutes", "Check-in window before the scheduled time (minutes)"],
  ["follow_up_days", "Follow-up due after (days without reply)"],
  ["dormant_days", "Dormant after (days without activity)"],
  ["active_contracts", "Active contract properties (winter workbook)"],
  ["property_target", "Property target"],
];

export function SettingsForm({ values }: { values: Values }) {
  const router = useRouter();
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <form
      className="panel"
      action={async (f) => {
        const next = Object.fromEntries(FIELDS.map(([k]) => [k, Number(f.get(k))])) as Omit<Values, "digest_times">;
        const digest_times = String(f.get("digest_times")).split(",").map((t) => t.trim()).filter(Boolean);
        const err = await patch({ action: "settings", values: { ...next, digest_times } });
        setMsg(err ?? "Saved.");
        if (!err) router.refresh();
      }}
    >
      <h2 className="mb-3 font-bold">Thresholds</h2>
      {FIELDS.map(([k, label]) => (
        <label key={k} className="label">{label}<input name={k} type="number" className="input mt-1" defaultValue={values[k]} /></label>
      ))}
      <label className="label">Digest times (Edmonton, HH:MM, comma-separated)<input name="digest_times" className="input mt-1" defaultValue={values.digest_times.join(", ")} /></label>
      <button className="btn-primary">Save</button>
      {msg && <p className="mt-2 text-sm">{msg}</p>}
    </form>
  );
}

export function StepTimer({ workflowKey, stepKey, label, value }: { workflowKey: string; stepKey: string; label: string; value: number | null }) {
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <form
      className="flex items-center justify-between gap-2 border-t border-line-soft py-2 text-sm"
      action={async (f) => {
        const raw = String(f.get("m") ?? "").trim();
        const err = await patch({ action: "step_timer", workflow_key: workflowKey, step_key: stepKey, max_minutes_after_prev: raw ? Number(raw) : null });
        setMsg(err ?? "Saved");
      }}
    >
      <span>{label}</span>
      <span className="flex items-center gap-2">
        <input name="m" type="number" min={1} className="input w-24 py-1" defaultValue={value ?? ""} placeholder="none" />
        <button className="btn py-1">Save</button>
        {msg && <small className="muted">{msg}</small>}
      </span>
    </form>
  );
}

export function TeamsTest({ enabled }: { enabled: boolean }) {
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <section className="panel">
      <h2 className="mb-1 font-bold">Microsoft Teams</h2>
      <p className="muted mb-3">
        {enabled ? "Connected: alerts post to the configured test channel." : "Not connected: alerts are stored as previews marked “not sent”."}
      </p>
      <button className="btn" onClick={async () => setMsg((await patch({ action: "teams_test" })) ?? "Test message sent.")}>Send a Teams test message</button>
      {msg && <p className="mt-2 text-sm">{msg}</p>}
    </section>
  );
}

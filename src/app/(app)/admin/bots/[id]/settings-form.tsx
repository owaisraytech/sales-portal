"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { fmtDateTime } from "@/lib/format";
import { KeyPanel } from "../key-panel";

type Bot = {
  id: string; public_id: string; name: string; owner_id: string; business_id: string; state: string; method: string;
  dispatch_url: string | null; schedule_times: string[]; teammates: string[]; tested: boolean; test_summary: string;
};

export function BotSettings({
  bot,
  people,
  schedules,
  keys,
}: {
  bot: Bot;
  people: { user_id: string; full_name: string }[];
  schedules: { label: string; times: string[] }[];
  keys: { id: string; key_prefix: string; created_at: string; revoked_at: string | null }[];
}) {
  const router = useRouter();
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [newKey, setNewKey] = useState<string | null>(null);
  const [ownerId, setOwnerId] = useState(bot.owner_id);
  const [teammates, setTeammates] = useState(bot.teammates);
  const scheduleIndex = Math.max(0, schedules.findIndex((s) => s.times.join() === bot.schedule_times.join()));

  async function call(url: string, method: string, body?: unknown) {
    setBusy(true);
    setMsg(null);
    const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    const json = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setMsg(json.message ?? `Failed (${res.status})`);
      return null;
    }
    router.refresh();
    return json;
  }

  return (
    <div className="mt-4 grid items-start gap-4 lg:grid-cols-[3fr_2fr]">
      <form
        className="panel"
        action={async (f) => {
          const r = await call(`/api/bots/${bot.id}`, "PATCH", {
            action: "settings",
            settings: {
              name: f.get("name"),
              owner_id: ownerId,
              teammates: teammates.filter((t) => t !== ownerId),
              schedule_times: schedules[Number(f.get("schedule"))].times,
              method: f.get("method"),
              dispatch_url: f.get("dispatch_url") || null,
            },
          });
          if (r) setMsg("Settings saved.");
        }}
      >
        <h2 className="mb-3 text-lg font-bold">Settings</h2>
        <label className="label">Bot name<input name="name" className="input mt-1" defaultValue={bot.name} maxLength={40} required /></label>
        <label className="label">
          Primary owner
          <select className="input mt-1" value={ownerId} onChange={(e) => setOwnerId(e.target.value)}>
            {people.map((p) => <option key={p.user_id} value={p.user_id}>{p.full_name}</option>)}
          </select>
        </label>
        <div className="label">
          Teammates
          <div className="mt-1 flex flex-wrap gap-2">
            {people.filter((p) => p.user_id !== ownerId).map((p) => (
              <label key={p.user_id} className={`btn ${teammates.includes(p.user_id) ? "btn-on" : ""}`}>
                <input type="checkbox" className="sr-only" checked={teammates.includes(p.user_id)}
                  onChange={(e) => setTeammates((t) => (e.target.checked ? [...t, p.user_id] : t.filter((x) => x !== p.user_id)))} />
                {p.full_name}
              </label>
            ))}
          </div>
        </div>
        <label className="label">
          Reporting schedule
          <select name="schedule" className="input mt-1" defaultValue={scheduleIndex}>
            {schedules.map((s, i) => <option key={s.label} value={i}>{s.label}</option>)}
          </select>
        </label>
        <label className="label">
          Reporting method
          <select name="method" className="input mt-1" defaultValue={bot.method === "example" ? "webhook" : bot.method}>
            <option value="webhook">Webhook</option>
            <option value="export">Scheduled export</option>
            <option value="manual">Manual updates</option>
          </select>
        </label>
        <label className="label">
          Grok Bot routine webhook <span className="muted font-normal">(optional · https · for “Send to Grok Bot”)</span>
          <input name="dispatch_url" type="url" className="input mt-1" defaultValue={bot.dispatch_url ?? ""} placeholder="https://…" />
        </label>
        <button className="btn-primary" disabled={busy}>Save settings</button>
        {msg && <p className="mt-2 text-sm">{msg}</p>}
      </form>

      <div className="flex flex-col gap-4">
        <section className="panel">
          <h2 className="mb-2 text-lg font-bold">State · {bot.state[0].toUpperCase() + bot.state.slice(1)}</h2>
          <p className="muted mb-3">Draft → Tested (test event received) → Live. Paused bots are refused by the API.</p>
          <div className="flex flex-wrap gap-2">
            {bot.state !== "live" && (
              <button className="btn-primary" disabled={busy || !bot.tested} onClick={() => call(`/api/bots/${bot.id}`, "PATCH", { action: "set_state", state: "live" })}>
                {bot.state === "paused" ? "Resume (Live)" : "Set Live"}
              </button>
            )}
            {bot.state === "live" && (
              <button className="btn-danger" disabled={busy} onClick={() => call(`/api/bots/${bot.id}`, "PATCH", { action: "set_state", state: "paused" })}>Pause</button>
            )}
          </div>
          {!bot.tested && <p className="muted mt-2">Waiting for the test event before this bot can go Live.</p>}
        </section>

        <section className="panel">
          <h2 className="mb-2 text-lg font-bold">API key</h2>
          {newKey ? (
            <KeyPanel apiKey={newKey} publicId={bot.public_id} ownerName={people.find((p) => p.user_id === ownerId)?.full_name ?? "owner"} testSummary={bot.test_summary} onTested={() => router.refresh()} />
          ) : (
            <div className="flex flex-wrap gap-2">
              <button className="btn" disabled={busy} onClick={async () => { const r = await call(`/api/bots/${bot.id}/rotate-key`, "POST"); if (r) setNewKey(r.api_key); }}>
                {keys.some((k) => !k.revoked_at) ? "Rotate key" : "Issue key"}
              </button>
              {keys.some((k) => !k.revoked_at) && (
                <button className="btn-danger" disabled={busy} onClick={() => confirm("Revoke the active key? The bot will get 401 until a new key is issued.") && call(`/api/bots/${bot.id}/rotate-key?revoke=1`, "POST")}>
                  Revoke key
                </button>
              )}
            </div>
          )}
          <table className="table mt-3">
            <thead><tr><th>Prefix</th><th>Created</th><th>Status</th></tr></thead>
            <tbody>
              {keys.map((k) => (
                <tr key={k.id}>
                  <td className="font-mono text-xs">{k.key_prefix}…</td>
                  <td>{fmtDateTime(k.created_at)}</td>
                  <td>{k.revoked_at ? <span className="tag-grey">Revoked {fmtDateTime(k.revoked_at)}</span> : <span className="tag-ok">Active</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>
    </div>
  );
}

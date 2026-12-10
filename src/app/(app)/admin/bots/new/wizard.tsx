"use client";
import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { AdminOptions } from "@/lib/data/admin";
import { KeyPanel } from "../key-panel";

const STEPS = ["Template", "Business & people", "Reporting", "Key & test", "Go live"];

export function AddBotWizard({ options, schedules }: { options: AdminOptions; schedules: { label: string; times: string[] }[] }) {
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [template, setTemplate] = useState(options.templates[0]?.key ?? "custom");
  const tpl = options.templates.find((t) => t.key === template)!;
  const [name, setName] = useState(tpl?.name ?? "");
  const [businessId, setBusinessId] = useState(options.businesses[0]?.id ?? "");
  const people = useMemo(() => options.people.filter((p) => p.business_id === businessId), [options.people, businessId]);
  const [ownerId, setOwnerId] = useState("");
  const [teammates, setTeammates] = useState<string[]>([]);
  const [schedule, setSchedule] = useState(0);
  const [method, setMethod] = useState<"webhook" | "export" | "manual">("webhook");
  const [created, setCreated] = useState<{ id: string; bot_id: string; api_key: string } | null>(null);
  const [tested, setTested] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const owner = people.find((p) => p.user_id === ownerId) ?? people[0];

  async function create() {
    setBusy(true);
    setError(null);
    const res = await fetch("/api/bots", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: name.trim() || tpl.name,
        template,
        business_id: businessId,
        owner_id: owner?.user_id,
        teammates: teammates.filter((t) => t !== owner?.user_id),
        schedule_times: schedules[schedule].times,
        method,
      }),
    });
    const json = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setError(json.message ?? "Could not create the bot");
    setCreated(json);
    setStep(3);
  }

  async function goLive() {
    if (!created) return;
    setBusy(true);
    const res = await fetch(`/api/bots/${created.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "set_state", state: "live" }),
    });
    const json = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setError(json.message ?? "Could not set Live");
    router.push(`/command-center?bot=${created.bot_id}`);
  }

  return (
    <div className="mt-4 grid items-start gap-4 lg:grid-cols-[220px_1fr]">
      <ol className="panel text-sm">
        {STEPS.map((s, i) => (
          <li key={s} className={`py-1.5 ${i === step ? "font-bold text-primary" : i < step ? "text-ok-ink" : "text-muted"}`}>
            {i < step ? "✓" : `${i + 1}.`} {s}
          </li>
        ))}
      </ol>

      <div className="panel">
        {step === 0 && (
          <>
            <h2 className="mb-3 text-lg font-bold">Pick a template</h2>
            <div className="grid gap-2 sm:grid-cols-2">
              {options.templates.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => {
                    setTemplate(t.key);
                    setName(t.name);
                  }}
                  className={`rounded-xl border p-3 text-left ${t.key === template ? "border-primary bg-[#e8f4df]" : "border-line hover:bg-lime/40"}`}
                >
                  <b>{t.name}</b>
                  <div className="muted">
                    {t.steps.length ? `${t.steps.length} steps: ${t.steps.join(" → ")}` : "Task-level updates"}
                    {t.module ? ` · opens ${t.module}` : ""}
                  </div>
                </button>
              ))}
            </div>
            <label className="label mt-4">
              Bot name
              <input className="input mt-1" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            <button className="btn-primary" onClick={() => setStep(1)} disabled={!name.trim()}>Next →</button>
          </>
        )}

        {step === 1 && (
          <>
            <h2 className="mb-3 text-lg font-bold">Business, owner and teammates</h2>
            <label className="label">
              Business
              <select className="input mt-1" value={businessId} onChange={(e) => { setBusinessId(e.target.value); setOwnerId(""); setTeammates([]); }}>
                {options.businesses.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </label>
            <label className="label">
              Primary owner <span className="muted font-normal">(gets the alerts)</span>
              <select className="input mt-1" value={owner?.user_id ?? ""} onChange={(e) => setOwnerId(e.target.value)}>
                {people.map((p) => <option key={p.user_id} value={p.user_id}>{p.full_name}</option>)}
              </select>
            </label>
            <div className="label">
              Teammates <span className="muted font-normal">(optional · can see the bot)</span>
              <div className="mt-1 flex flex-wrap gap-2">
                {people.filter((p) => p.user_id !== owner?.user_id).map((p) => (
                  <label key={p.user_id} className={`btn ${teammates.includes(p.user_id) ? "btn-on" : ""}`}>
                    <input
                      type="checkbox"
                      className="sr-only"
                      checked={teammates.includes(p.user_id)}
                      onChange={(e) => setTeammates((t) => (e.target.checked ? [...t, p.user_id] : t.filter((x) => x !== p.user_id)))}
                    />
                    {p.full_name}
                  </label>
                ))}
              </div>
            </div>
            <div className="flex gap-2">
              <button className="btn" onClick={() => setStep(0)}>← Back</button>
              <button className="btn-primary" onClick={() => setStep(2)} disabled={!owner}>Next →</button>
            </div>
          </>
        )}

        {step === 2 && (
          <>
            <h2 className="mb-3 text-lg font-bold">Reporting schedule and method</h2>
            <label className="label">
              Expected check-ins (Edmonton time)
              <select className="input mt-1" value={schedule} onChange={(e) => setSchedule(Number(e.target.value))}>
                {schedules.map((s, i) => <option key={s.label} value={i}>{s.label}</option>)}
              </select>
            </label>
            <label className="label">
              Reporting method
              <select className="input mt-1" value={method} onChange={(e) => setMethod(e.target.value as typeof method)}>
                <option value="webhook">Webhook · the bot posts events to /api/events</option>
                <option value="export">Scheduled export</option>
                <option value="manual">Manual updates</option>
              </select>
            </label>
            <p className="muted mb-3">A webhook bot that misses a check-in turns Overdue and its owner gets one Teams alert.</p>
            {error && <p className="mb-2 text-sm text-red-ink">{error}</p>}
            <div className="flex gap-2">
              <button className="btn" onClick={() => setStep(1)}>← Back</button>
              <button className="btn-primary" onClick={create} disabled={busy}>{busy ? "Creating…" : "Create bot and issue key →"}</button>
            </div>
          </>
        )}

        {step >= 3 && created && (
          <>
            <h2 className="mb-1 text-lg font-bold">{name} · {created.bot_id}</h2>
            <p className="muted mb-3">Owner {owner?.full_name} · {options.businesses.find((b) => b.id === businessId)?.name}</p>
            <KeyPanel
              apiKey={created.api_key}
              publicId={created.bot_id}
              ownerName={owner?.full_name ?? "the owner"}
              testSummary={tpl.test_summary}
              onTested={() => { setTested(true); setStep(4); }}
            />
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <button className="btn-primary" onClick={goLive} disabled={!tested || busy}>Set Live →</button>
              <Link className="btn" href={`/admin/bots/${created.id}`}>Bot settings</Link>
              {!tested && <span className="muted">Send the test event first (or run the curl from the bot’s computer, then set Live in settings).</span>}
            </div>
            {error && <p className="mt-2 text-sm text-red-ink">{error}</p>}
          </>
        )}
      </div>
    </div>
  );
}

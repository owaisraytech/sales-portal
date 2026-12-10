"use client";
import { useEffect, useState } from "react";
import Link from "next/link";

export const SIM_KEY_STORAGE = (publicId: string) => `gdb-sim-key:${publicId}`;

/**
 * Shows a freshly issued key once (REQ-ADM-3), a sample curl, and a button that sends the
 * onboarding test event through the real endpoint (REQ-ADM-2, REQ-API-9).
 */
export function KeyPanel({
  apiKey,
  publicId,
  ownerName,
  testSummary,
  onTested,
}: {
  apiKey: string;
  publicId: string;
  ownerName: string;
  testSummary: string;
  onTested?: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [origin, setOrigin] = useState("");

  useEffect(() => {
    setOrigin(window.location.origin);
    // Lets the simulator in this browser tab reuse the key (cleared when the tab closes).
    sessionStorage.setItem(SIM_KEY_STORAGE(publicId), apiKey);
  }, [apiKey, publicId]);

  const testEvent = {
    event_id: `test-${publicId}-${Date.now()}`,
    bot_id: publicId,
    task_ref: "TEST",
    status: "test",
    occurred_at: new Date().toISOString(),
    summary: testSummary || "Test update received.",
  };
  const curl = `curl -sS -X POST "${origin}/api/events?test=1" \\
  -H "Authorization: Bearer $GDB_BOT_KEY" \\
  -H "Content-Type: application/json" \\
  -d '${JSON.stringify({ ...testEvent, event_id: `test-${publicId}-0001` })}'`;

  async function sendTest() {
    setBusy(true);
    const res = await fetch("/api/events?test=1", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ ...testEvent, event_id: `test-${publicId}-${Date.now()}`, occurred_at: new Date().toISOString() }),
    });
    const json = await res.json().catch(() => ({}));
    setBusy(false);
    if (res.ok && json.accepted) {
      setResult(`Test update received (HTTP ${res.status}). It now shows under ${ownerName} with origin “Local test”.`);
      onTested?.();
    } else {
      setResult(`HTTP ${res.status}: ${json.message ?? json.error ?? "failed"}`);
    }
  }

  return (
    <div className="rounded-xl border border-amber-bg bg-[#fffaf0] p-4">
      <div className="eyebrow">API key · shown once</div>
      <div className="flex flex-wrap items-center gap-2">
        <code className="rounded bg-white px-2 py-1 font-mono text-sm break-all">{apiKey}</code>
        <button
          type="button"
          className="btn"
          onClick={() => {
            navigator.clipboard.writeText(apiKey);
            setCopied(true);
          }}
        >
          {copied ? "Copied ✓" : "Copy key"}
        </button>
      </div>
      <p className="muted mt-2">
        Store it in the bot’s own secret store as <code>GDB_BOT_KEY</code>. Only a hash is kept here; you can rotate it from bot settings.
      </p>
      <details className="mt-2">
        <summary className="cursor-pointer text-sm font-semibold">Sample curl (test event)</summary>
        <pre className="mt-2 overflow-x-auto rounded-lg bg-white p-3 text-xs">{curl}</pre>
      </details>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" className="btn-primary" disabled={busy} onClick={sendTest}>
          {busy ? "Sending…" : "Send test event →"}
        </button>
        <Link className="btn" href={`/command-center?bot=${publicId}`}>See it on the Bots page</Link>
      </div>
      {result && <p className="mt-2 text-sm font-semibold">{result}</p>}
    </div>
  );
}

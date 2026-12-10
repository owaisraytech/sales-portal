"use client";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

export function DraftCard(props: { id: string; heading: string; meta: string; leadHref: string; subject: string; content: string }) {
  const router = useRouter();
  const [subject, setSubject] = useState(props.subject);
  const [content, setContent] = useState(props.content);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function decide(decision: "approve" | "reject") {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/approvals/${props.id}/decision`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ decision, subject, content }),
    });
    setBusy(false);
    if (!res.ok) return setError((await res.json().catch(() => ({}))).message ?? "Failed");
    router.refresh();
  }

  return (
    <section className="panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-bold">{props.heading}</h2>
        <span className="tag">Pending approval</span>
      </div>
      <p className="muted">{props.meta} · <Link className="underline" href={props.leadHref}>open lead</Link></p>
      <input aria-label="Subject" className="input mt-3 font-semibold" value={subject} onChange={(e) => setSubject(e.target.value)} />
      <textarea aria-label="Email draft" className="input my-3 leading-relaxed" rows={7} value={content} onChange={(e) => setContent(e.target.value)} />
      <p className="muted mb-3">Sent emails carry sender identification and an unsubscribe link; opt-outs stop all drafts and follow-ups.</p>
      {error && <p className="mb-2 text-sm text-red-ink">{error}</p>}
      <div className="flex gap-2">
        <button className="btn-primary" disabled={busy} onClick={() => decide("approve")}>
          {content !== props.content || subject !== props.subject ? "Approve edited draft →" : "Approve draft →"}
        </button>
        <button className="btn-danger" disabled={busy} onClick={() => decide("reject")}>Reject</button>
      </div>
    </section>
  );
}

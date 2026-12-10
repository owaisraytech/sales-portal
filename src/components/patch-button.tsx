"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";

/** Sends one JSON request and refreshes the page; shows the server's message on failure. */
export function PatchButton({
  url,
  body,
  method = "PATCH",
  className = "btn",
  children,
  confirmText,
}: {
  url: string;
  body?: unknown;
  method?: string;
  className?: string;
  children: React.ReactNode;
  confirmText?: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="inline-flex flex-col">
      <button
        type="button"
        className={className}
        disabled={busy}
        onClick={async () => {
          if (confirmText && !confirm(confirmText)) return;
          setBusy(true);
          setError(null);
          const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
          setBusy(false);
          if (!res.ok) setError((await res.json().catch(() => ({}))).message ?? `Failed (${res.status})`);
          else router.refresh();
        }}
      >
        {busy ? "…" : children}
      </button>
      {error && <small className="mt-1 max-w-xs text-red-ink">{error}</small>}
    </span>
  );
}

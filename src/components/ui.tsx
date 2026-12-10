import Link from "next/link";
import type { ReactNode } from "react";

/** Page title with an optional one-line explanation. (`eyebrow` is accepted for old call sites but not shown.) */
export function PageHead({ title, subtitle, children }: { eyebrow?: string; title: string; subtitle?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-[clamp(24px,3.5vw,30px)] font-bold tracking-[-0.03em]">{title}</h1>
        {subtitle && <p className="muted mt-0.5 text-sm">{subtitle}</p>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="muted py-6 text-center">{children}</p>;
}

export function Metric({
  label,
  value,
  note,
  hero,
  href,
}: {
  label: string;
  value: ReactNode;
  note?: ReactNode;
  hero?: boolean;
  href?: string;
}) {
  const body = (
    <div className={`panel h-full ${hero ? "border-none bg-forest-2 text-white" : ""} ${href ? "transition hover:border-primary" : ""}`}>
      <div className="text-sm">{label}</div>
      <strong className="block text-[30px] leading-tight font-bold tracking-tight tabular-nums">{value}</strong>
      {note && <small className={hero ? "text-[#c4e9cf]" : "muted"}>{note}</small>}
    </div>
  );
  return href ? <Link href={href}>{body}</Link> : body;
}

/** Plain-language status words used everywhere. */
const STATUS: Record<string, { label: string; cls: string; dot: string }> = {
  complete: { label: "Done", cls: "tag-ok", dot: "bg-[#3f9a68]" },
  in_progress: { label: "Working", cls: "tag-ok", dot: "bg-[#3f9a68]" },
  review: { label: "Needs review", cls: "tag", dot: "bg-[#e0a33a]" },
  blocked: { label: "Blocked", cls: "tag-red", dot: "bg-[#d4553f]" },
  overdue: { label: "Late", cls: "tag-red", dot: "bg-[#d4553f]" },
  draft: { label: "Not live yet", cls: "tag-grey", dot: "bg-[#b9c4bd]" },
  tested: { label: "Not live yet", cls: "tag-grey", dot: "bg-[#b9c4bd]" },
  paused: { label: "Paused", cls: "tag-grey", dot: "bg-[#b9c4bd]" },
};

export function StatusTag({ status }: { status: string }) {
  const s = STATUS[status] ?? { label: status, cls: "tag-grey" };
  return <span className={s.cls}>{s.label}</span>;
}

export function StatusDot({ status }: { status: string }) {
  return <i className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ${STATUS[status]?.dot ?? "bg-[#b9c4bd]"}`} />;
}

/** One-line explanation of a status, for "needs attention" lists. */
export function statusSentence(status: string) {
  return (
    { blocked: "is blocked", review: "needs a review", overdue: "missed its scheduled update" } as Record<string, string>
  )[status] ?? "needs attention";
}

export const NEEDS_ATTENTION = ["blocked", "review", "overdue"]; // REQ-CC-3

export function Progress({ done, total }: { done: number; total: number }) {
  if (!total) return null;
  return (
    <div className="flex items-center gap-2">
      <div className="flex flex-1 gap-1">
        {Array.from({ length: total }).map((_, i) => (
          <i key={i} className={`h-1.5 flex-1 rounded ${i < done ? "bg-[#56a276]" : "bg-line-soft"}`} />
        ))}
      </div>
      <span className="text-xs font-semibold tabular-nums">
        {done}/{total}
      </span>
    </div>
  );
}

export function SimulatedNote({ children }: { children: ReactNode }) {
  return <p className="muted mt-1">{children}</p>;
}

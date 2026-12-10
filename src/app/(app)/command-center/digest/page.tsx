import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { requireCtx, isOwnerAny } from "@/lib/auth";
import { buildDigest } from "@/lib/data/digest";
import { fmtDateTime } from "@/lib/format";
import { PageHead, StatusTag, Empty } from "@/components/ui";

export default async function DigestPage({ searchParams }: { searchParams: Promise<{ biz?: string }> }) {
  const ctx = await requireCtx();
  const { biz } = await searchParams;
  const sections = await buildDigest(await createClient(), biz);
  return (
    <div>
      <PageHead eyebrow="Command Center / The Eye" title={`Daily report · ${isOwnerAny(ctx) ? "Owner copy" : "My copy"}`}>
        <Link className="btn" href="/dashboard">← Home</Link>
      </PageHead>
      <p className="muted mt-1">
        Generated {fmtDateTime(new Date().toISOString())} · Latest update by primary owner. Shared bots appear once. Sent to Teams at the digest times
        when alerts are enabled.
      </p>
      <div className="mt-4 grid gap-4 md:grid-cols-2">
        {sections.map((s) => (
          <section key={s.owner} className="panel">
            <h2 className="mb-2 text-lg font-bold">{s.owner}</h2>
            {s.bots.map((b) => (
              <div key={b.name} className="border-t border-line-soft py-2.5 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <b>{b.name}</b>
                  <StatusTag status={b.status} />
                </div>
                <p className="my-1">{b.latest}</p>
                <small className="muted">Next · {b.next} · {b.business}</small>
              </div>
            ))}
          </section>
        ))}
      </div>
      {!sections.length && <div className="panel mt-4"><Empty>No bots to report on.</Empty></div>}
    </div>
  );
}

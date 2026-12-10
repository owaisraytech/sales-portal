import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireCtx, canViewOpsAny } from "@/lib/auth";
import { loadPeople } from "@/lib/data/bots";
import { fmtDate, fmtDateTime } from "@/lib/format";
import { PageHead, Empty } from "@/components/ui";
import { FilterSelect } from "@/components/filter-select";
import { PatchButton } from "@/components/patch-button";
import { SnowNote } from "./snow-note";

type SP = Promise<{ date?: string; status?: string }>;

export default async function SnowPage({ searchParams }: { searchParams: SP }) {
  const ctx = await requireCtx();
  if (!canViewOpsAny(ctx)) notFound();
  const sp = await searchParams;
  const supabase = await createClient();

  let q = supabase
    .from("snow_reports")
    .select("id, site, report_no, service_date, crew, equipment, issues, source_row, review_status, reviewed_at, note, assignee_id, reviewer:profiles!snow_reports_reviewed_by_fkey(full_name), batch:import_batches(file_name, row_count, kind)")
    .order("service_date", { ascending: false })
    .order("report_no");
  if (sp.date) q = q.eq("service_date", sp.date);
  if (sp.status) q = q.eq("review_status", sp.status);

  const [{ data }, { data: dates }, { data: settings }, people] = await Promise.all([
    q,
    supabase.from("snow_reports").select("service_date"),
    supabase.from("settings").select("key, value").eq("key", "active_contracts"),
    loadPeople(supabase),
  ]);
  const reports = (data ?? []) as unknown as {
    id: string; site: string; report_no: string; service_date: string; crew: string | null; equipment: string | null; issues: string[];
    source_row: string | null; review_status: string; reviewed_at: string | null; note: string | null; assignee_id: string | null;
    reviewer: { full_name: string } | null; batch: { file_name: string; row_count: number; kind: string } | null;
  }[];
  const pending = reports.filter((r) => r.review_status !== "reviewed").length;
  const snapshot = reports.find((r) => r.batch?.kind === "snapshot")?.batch;
  const uniqueDates = [...new Set((dates ?? []).map((d) => d.service_date as string))].sort().reverse();

  return (
    <div>
      <PageHead
        title="Snow reports"
        subtitle={`${pending} ${pending === 1 ? "report needs" : "reports need"} a check · ${Number(settings?.[0]?.value ?? 0)} active contract properties`}
      >
        <FilterSelect param="date" label="Service date" value={sp.date ?? ""} options={[{ value: "", label: "All dates" }, ...uniqueDates.map((d) => ({ value: d, label: fmtDate(d) }))]} />
        <FilterSelect param="status" label="Review status" value={sp.status ?? ""} options={[{ value: "", label: "Any status" }, { value: "pending", label: "Not reviewed" }, { value: "reviewed", label: "Reviewed" }]} />
      </PageHead>

      <section className="panel mt-4">
        {reports.map((r) => (
          <div key={r.id} className="grid items-start gap-3 border-b border-line-soft py-4 last:border-0 md:grid-cols-[1.3fr_2fr_auto]">
            <div>
              <b>{r.site}</b>
              <small className="muted block">
                {r.report_no} · {[r.crew, r.equipment].filter(Boolean).join(" / ")} · {fmtDate(r.service_date)}
              </small>
            </div>
            <div>
              <span className="font-semibold">{r.issues.join("; ")}</span>
              <SnowNote id={r.id} note={r.note} assigneeId={r.assignee_id} people={people} />
            </div>
            <div className="flex flex-col items-end gap-1">
              {r.review_status === "reviewed" ? (
                <PatchButton url={`/api/snow/exceptions/${r.id}`} body={{ review_status: "pending" }} className="btn tag-ok">Reviewed ✓</PatchButton>
              ) : (
                <PatchButton url={`/api/snow/exceptions/${r.id}`} body={{ review_status: "reviewed" }}>Mark reviewed</PatchButton>
              )}
              {r.reviewed_at && <small className="muted">{r.reviewer?.full_name} · {fmtDateTime(r.reviewed_at)}</small>}
            </div>
          </div>
        ))}
        {!reports.length && <Empty>No snow reports match.</Empty>}
      </section>
      {snapshot && <p className="muted mt-3">Showing sample data from the Excel snapshot. Live workbooks will be connected later.</p>}
    </div>
  );
}

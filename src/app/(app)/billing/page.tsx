import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireCtx, canViewOpsAny } from "@/lib/auth";
import { loadBillingMonth, loadPeriods, summarise, periodLabel } from "@/lib/data/billing";
import { money } from "@/lib/format";
import { Metric, PageHead, Empty } from "@/components/ui";
import { FilterSelect } from "@/components/filter-select";
import { PatchButton } from "@/components/patch-button";

type SP = Promise<{ month?: string; property?: string }>;

const STATUS: Record<string, [string, string]> = {
  pending: ["Not reviewed", "tag-grey"],
  reviewed: ["Reviewed", "tag-ok"],
  approved: ["Approved for invoicing", "tag-ok"],
  held: ["Held for review", "tag"],
};

const qtyFmt = (n: number | null) => (n === null ? "—" : n.toLocaleString("en-CA", { maximumFractionDigits: 2 }));

export default async function BillingPage({ searchParams }: { searchParams: SP }) {
  const ctx = await requireCtx();
  if (!canViewOpsAny(ctx)) notFound();
  const sp = await searchParams;
  const supabase = await createClient();
  const periods = await loadPeriods(supabase);
  const period = sp.month ? `${sp.month}-01` : (periods.find((p) => p.startsWith("2026-10")) ?? periods[0]);
  if (!period) {
    return (
      <div>
        <PageHead title="Billing" />
        <div className="panel mt-4"><Empty>No billing data imported yet.</Empty></div>
      </div>
    );
  }
  const rows = await loadBillingMonth(supabase, period);
  const sum = summarise(rows);
  const selected = rows.find((r) => r.property.name === sp.property) ?? rows[0];
  const month = period.slice(0, 7);
  const link = (property: string) => `/billing?month=${month}&property=${encodeURIComponent(property)}`;

  return (
    <div>
      <PageHead title="Billing" subtitle="Extra charges per property for the month. For review only: no invoices are created.">
        <FilterSelect param="month" label="Month" value={month} reset={["property"]} options={periods.map((p) => ({ value: p.slice(0, 7), label: periodLabel(p) }))} />
        <a className="btn" href={`/api/billing/extras?month=${month}&format=csv`}>Export for invoicing (CSV)</a>
      </PageHead>

      <div className="mt-4 grid gap-4 sm:grid-cols-3">
        <Metric hero label={`Billable extras · ${periodLabel(period)}`} value={money(sum.total)} note={`${sum.properties} properties · rows with errors not included`} />
        <Metric label="Rows with errors" value={sum.errors} note="Need checking in Excel" />
        <Metric label="Approved" value={`${sum.approved} / ${rows.length - sum.errors}`} note="Ready for invoicing" />
      </div>

      <div className="mt-4 grid items-start gap-4 lg:grid-cols-[1fr_1.4fr]">
        <section className="panel">
          <h2 className="mb-2 text-lg font-bold">Property totals</h2>
          {rows.map((r) => (
            <Link
              key={r.id}
              href={link(r.property.name)}
              className={`mt-2 flex items-center justify-between gap-2 rounded-[9px] border px-3.5 py-2.5 text-sm ${r.id === selected?.id ? "border-transparent bg-lime" : "border-[#dbe3da] bg-white hover:bg-lime/40"}`}
            >
              <span>
                {r.property.name}
                {r.review_status !== "pending" && <span className="muted"> · {STATUS[r.review_status][0]}</span>}
              </span>
              <span className={r.formula_error ? "font-semibold text-red-ink" : "money"}>{r.formula_error ? "Check formula" : money(r.workbook_total)}</span>
            </Link>
          ))}
          {!rows.length && <Empty>No properties with extras this month.</Empty>}
        </section>

        {selected && (
          <div className="flex flex-col gap-4">
            <div className="panel border-none bg-forest-2 text-white">
              Selected extras
              <h2 className="text-[32px] font-bold tracking-tight">{selected.formula_error ? "Check formula" : money(selected.workbook_total)}</h2>
              {selected.property.name}
            </div>
            <section className="panel">
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-bold">Charge breakdown</h2>
                <span className={STATUS[selected.review_status][1]}>{STATUS[selected.review_status][0]}</span>
              </div>
              {selected.formula_error ? (
                <p className="my-3">
                  Excel returned <b>{selected.formula_error}</b>. Hold for review. Check quantities and rates in the property tab. No total is computed for this row.
                </p>
              ) : (
                <table className="table mt-2">
                  <thead><tr><th>Item</th><th>Qty × rate</th><th className="text-right">Amount</th></tr></thead>
                  <tbody>
                    {selected.lines.map((l, i) => (
                      <tr key={i}>
                        <td className="font-semibold">{l.item}</td>
                        <td className="tabular-nums">{qtyFmt(l.qty)} × {money(l.rate)}</td>
                        <td className="money text-right">{money(l.amount)}</td>
                      </tr>
                    ))}
                    <tr>
                      <td colSpan={2} className="font-semibold">Workbook total</td>
                      <td className="money text-right">{money(selected.workbook_total)}</td>
                    </tr>
                  </tbody>
                </table>
              )}
              <p className="muted mt-2">Source · {selected.source_cell ?? "—"} · CAD, rounded for display</p>
              <div className="mt-3 flex flex-wrap gap-2">
                {!selected.formula_error && selected.review_status !== "approved" && (
                  <PatchButton className="btn-primary" url={`/api/billing/months/${selected.id}`} body={{ review_status: "approved" }}>Approve for invoicing</PatchButton>
                )}
                {selected.review_status !== "held" && <PatchButton url={`/api/billing/months/${selected.id}`} body={{ review_status: "held" }}>Hold</PatchButton>}
                {selected.review_status !== "pending" && <PatchButton url={`/api/billing/months/${selected.id}`} body={{ review_status: "pending" }}>Reset</PatchButton>}
              </div>
              <small className="muted mt-3 block">Review only. No invoices created.</small>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}

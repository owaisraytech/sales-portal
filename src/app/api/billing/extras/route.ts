import { apiCtx } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { loadBillingMonth, summarise } from "@/lib/data/billing";
import { fail, ok } from "@/lib/http";

const csv = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;

/**
 * GET /api/billing/extras?month=2026-10[&format=csv] — monthly extras per property (RLS scoped).
 * CSV is the "Export for invoicing" file; it creates no invoices (REQ-SNOW-6).
 */
export async function GET(req: Request) {
  const ctx = await apiCtx();
  if (ctx instanceof Response) return ctx;
  const sp = new URL(req.url).searchParams;
  const month = sp.get("month");
  if (!month || !/^\d{4}-\d{2}$/.test(month)) return fail(422, "month=YYYY-MM is required", "month");
  const rows = await loadBillingMonth(await createClient(), `${month}-01`);

  if (sp.get("format") !== "csv") return ok({ month, summary: summarise(rows), properties: rows });

  const lines = [["property", "status", "item", "qty", "rate", "amount", "workbook_total", "source_cell"].join(",")];
  for (const r of rows) {
    if (r.formula_error) {
      lines.push([r.property.name, `HOLD: ${r.formula_error}`, "", "", "", "", "", r.source_cell].map(csv).join(","));
      continue;
    }
    for (const l of r.lines) {
      lines.push([r.property.name, r.review_status, l.item, l.qty, l.rate?.toFixed(2), l.amount?.toFixed(2), r.workbook_total?.toFixed(2), r.source_cell].map(csv).join(","));
    }
  }
  return new Response(lines.join("\r\n"), {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="gdb-extras-${month}.csv"` },
  });
}

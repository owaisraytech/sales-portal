import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

export type BillingMonth = {
  id: string;
  business_id: string;
  period: string;
  workbook_total: number | null;
  formula_error: string | null;
  source_cell: string | null;
  review_status: "pending" | "reviewed" | "held" | "approved";
  note: string | null;
  property: { name: string };
  lines: { item: string; qty: number | null; rate: number | null; amount: number | null; charge_type: string; source_cell: string | null; line_order: number }[];
};

/** Monthly extras per property (REQ-SNOW-3). Base charges are excluded from the extras view. */
export async function loadBillingMonth(supabase: SupabaseClient, period: string) {
  const { data } = await supabase
    .from("billing_months")
    .select("id, business_id, period, workbook_total, formula_error, source_cell, review_status, note, property:properties(name), lines:billing_lines(item, qty, rate, amount, charge_type, source_cell, line_order)")
    .eq("period", period);
  const rows = ((data ?? []) as unknown as BillingMonth[]).map((r) => ({
    ...r,
    workbook_total: r.workbook_total === null ? null : Number(r.workbook_total),
    lines: r.lines
      .filter((l) => l.charge_type === "extra")
      .sort((a, b) => a.line_order - b.line_order)
      .map((l) => ({ ...l, qty: l.qty === null ? null : Number(l.qty), rate: l.rate === null ? null : Number(l.rate), amount: l.amount === null ? null : Number(l.amount) })),
  }));
  // Errors first (held for review), then by total, largest first — as in the prototype.
  rows.sort((a, b) => {
    if (!!a.formula_error !== !!b.formula_error) return a.formula_error ? -1 : 1;
    return (b.workbook_total ?? 0) - (a.workbook_total ?? 0) || a.property.name.localeCompare(b.property.name);
  });
  return rows;
}

export async function loadPeriods(supabase: SupabaseClient) {
  const { data } = await supabase.from("billing_months").select("period").order("period", { ascending: false });
  return [...new Set((data ?? []).map((r) => r.period as string))];
}

/**
 * Month summary. Totals never include rows where Excel returned an error (REQ-SNOW-4):
 * those are counted as "held", not computed.
 */
export function summarise(rows: BillingMonth[]) {
  const ok = rows.filter((r) => !r.formula_error);
  return {
    total: ok.reduce((s, r) => s + (r.workbook_total ?? 0), 0),
    properties: ok.filter((r) => (r.workbook_total ?? 0) > 0).length,
    errors: rows.length - ok.length,
    approved: rows.filter((r) => r.review_status === "approved").length,
  };
}

export const periodLabel = (p: string) =>
  new Intl.DateTimeFormat("en-CA", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(p + "T12:00:00Z"));

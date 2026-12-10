import "server-only";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireCtx, isOwnerAny, type Ctx } from "@/lib/auth";

/** Admin pages are for owners only (section 4.2). Non-owners get a 404. */
export async function requireOwner(): Promise<Ctx> {
  const ctx = await requireCtx();
  if (!isOwnerAny(ctx)) notFound();
  return ctx;
}

export type AdminOptions = {
  templates: { key: string; name: string; workflow_key: string | null; module: string | null; source_label: string; test_summary: string; steps: string[] }[];
  businesses: { id: string; name: string }[];
  people: { user_id: string; business_id: string; full_name: string }[];
};

/** Templates, the businesses this owner administers, and the people in them. */
export async function loadAdminOptions(ctx: Ctx): Promise<AdminOptions> {
  const supabase = await createClient();
  const ownerBiz = ctx.memberships.filter((m) => m.role === "owner").map((m) => m.business);
  const [{ data: templates }, { data: steps }, { data: members }] = await Promise.all([
    supabase.from("bot_templates").select("key, name, workflow_key, module, source_label, test_summary").order("sort_order"),
    supabase.from("workflow_steps").select("workflow_key, name, step_index").order("step_index"),
    supabase.from("memberships").select("user_id, business_id, profile:profiles(full_name)").in("business_id", ownerBiz.map((b) => b.id)),
  ]);
  return {
    templates: (templates ?? []).map((t) => ({ ...t, steps: (steps ?? []).filter((s) => s.workflow_key === t.workflow_key).map((s) => s.name) })),
    businesses: ownerBiz.map((b) => ({ id: b.id, name: b.name })),
    people: ((members ?? []) as unknown as { user_id: string; business_id: string; profile: { full_name: string } }[])
      .map((m) => ({ user_id: m.user_id, business_id: m.business_id, full_name: m.profile.full_name }))
      .sort((a, b) => a.full_name.localeCompare(b.full_name)),
  };
}

export const SCHEDULES = [
  { label: "10 AM and 4 PM", times: ["10:00", "16:00"] },
  { label: "8 AM, noon and 4 PM", times: ["08:00", "12:00", "16:00"] },
  { label: "On each update", times: [] as string[] },
];

import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export type Role = "owner" | "manager" | "employee";

export type Membership = {
  business_id: string;
  role: Role;
  can_view_ops: boolean;
  business: { id: string; name: string; slug: string };
};

export type Ctx = {
  userId: string;
  email: string | null;
  fullName: string;
  seeRevenue: boolean;
  memberships: Membership[];
};

/** The signed-in user with their memberships (one DB round trip per request). */
export const getCtx = cache(async (): Promise<Ctx | null> => {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const [{ data: profile }, { data: memberships }] = await Promise.all([
    supabase.from("profiles").select("full_name, email, see_revenue").eq("id", user.id).maybeSingle(),
    supabase
      .from("memberships")
      .select("business_id, role, can_view_ops, business:businesses(id, name, slug)")
      .eq("user_id", user.id),
  ]);

  return {
    userId: user.id,
    email: user.email ?? null,
    fullName: profile?.full_name ?? user.email ?? "User",
    seeRevenue: profile?.see_revenue ?? false,
    memberships: (memberships ?? []) as unknown as Membership[],
  };
});

export async function requireCtx(): Promise<Ctx> {
  const ctx = await getCtx();
  if (!ctx) redirect("/login");
  return ctx;
}

/** For route handlers: the context, or a 401 JSON response. */
export async function apiCtx(): Promise<Ctx | NextResponse> {
  const ctx = await getCtx();
  if (!ctx) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  return ctx;
}

// ---- Server-side permission checks (REQ-ARCH-2: enforced again in server code) ----

export const roleIn = (ctx: Ctx, businessId: string): Role | null =>
  ctx.memberships.find((m) => m.business_id === businessId)?.role ?? null;

export const isOwnerOf = (ctx: Ctx, businessId: string) => roleIn(ctx, businessId) === "owner";

export const isOwnerAny = (ctx: Ctx) => ctx.memberships.some((m) => m.role === "owner");

export const isManagerOf = (ctx: Ctx, businessId: string) => {
  const r = roleIn(ctx, businessId);
  return r === "owner" || r === "manager";
};

export const isManagerAny = (ctx: Ctx) => ctx.memberships.some((m) => m.role !== "employee");

export const canViewOps = (ctx: Ctx, businessId: string) => {
  const m = ctx.memberships.find((x) => x.business_id === businessId);
  return !!m && (m.role !== "employee" || m.can_view_ops);
};

export const canViewOpsAny = (ctx: Ctx) => ctx.memberships.some((m) => m.role !== "employee" || m.can_view_ops);

export const canSeeRevenue = (ctx: Ctx, businessId?: string) =>
  businessId
    ? isOwnerOf(ctx, businessId) || (!!roleIn(ctx, businessId) && ctx.seeRevenue)
    : isOwnerAny(ctx) || ctx.seeRevenue;

export const businessesOf = (ctx: Ctx) => ctx.memberships.map((m) => m.business);

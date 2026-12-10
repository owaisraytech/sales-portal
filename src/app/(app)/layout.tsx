import Link from "next/link";
import { requireCtx, isOwnerAny, canViewOpsAny } from "@/lib/auth";
import { Nav, type NavItem } from "@/components/nav";
import { signOut } from "@/app/login/actions";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await requireCtx();
  const owner = isOwnerAny(ctx);

  // Hide what a role cannot use; the server and RLS enforce it regardless (REQ-ARCH-2).
  const items: NavItem[] = [
    { href: "/dashboard", label: "Home", icon: "home" },
    { href: "/command-center", label: "Bots", icon: "bots" },
    ...(canViewOpsAny(ctx)
      ? [
          { href: "/snow", label: "Snow", icon: "snow" } as NavItem,
          { href: "/billing", label: "Billing", icon: "billing" } as NavItem,
        ]
      : []),
    { href: "/sales", label: "Sales", icon: "sales" },
    ...(owner ? [{ href: "/admin/bots", label: "Settings", icon: "settings", match: "/admin" } as NavItem] : []),
  ];

  const roles = [...new Set(ctx.memberships.map((m) => m.role))];
  const roleLabel = roles.includes("owner") ? "Owner" : roles.includes("manager") ? "Manager" : "Team member";

  return (
    <div className="md:flex md:min-h-screen">
      {/* Sidebar (md and up) / top bar (small screens). The outer div keeps the green column full height; the inner one stays pinned while scrolling. */}
      <div className="bg-forest md:w-[232px] md:shrink-0">
      <aside className="text-white md:sticky md:top-0 md:flex md:h-screen md:flex-col">
        <div className="flex items-center justify-between gap-3 px-4 pt-4 pb-3 md:block md:px-5 md:pt-6 md:pb-6">
          <Link href="/dashboard" className="text-[20px] font-bold tracking-[-0.04em]">
            <span className="text-lime-2">◢</span> GDB <span className="font-normal">Operations</span>
          </Link>
          <form action={signOut} className="md:hidden">
            <button className="rounded-[9px] border border-white/30 px-3 py-1.5 text-sm text-white hover:bg-white/10">Sign out</button>
          </form>
        </div>

        <div className="px-3 pb-3 md:flex-1 md:pb-0">
          <Nav items={items} />
        </div>

        <div className="hidden border-t border-white/15 px-5 py-4 md:block">
          <div className="truncate text-sm font-semibold">{ctx.fullName}</div>
          <div className="mb-3 text-xs text-[#c4e9cf]">{roleLabel}</div>
          <form action={signOut}>
            <button className="w-full rounded-[9px] border border-white/30 px-3 py-1.5 text-sm text-white hover:bg-white/10">Sign out</button>
          </form>
        </div>
      </aside>
      </div>

      <main className="min-w-0 flex-1">
        <div className="mx-auto max-w-[1120px] px-4 py-6 sm:px-8 sm:py-8">
          {ctx.memberships.length === 0 ? (
            <div className="panel">
              <h2 className="text-lg font-bold">No business access yet</h2>
              <p className="muted">Ask an owner to add you to GDB Landscaping or Edmonton Landscape Centre.</p>
            </div>
          ) : (
            children
          )}
          <footer className="muted mt-10 border-t border-line pt-4">
            Times are Edmonton time. Bots report work results only. No private conversations, APEX or payroll.
          </footer>
        </div>
      </main>
    </div>
  );
}

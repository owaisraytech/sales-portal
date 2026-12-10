import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { requireOwner } from "@/lib/data/admin";
import { alertsEnabled } from "@/lib/alerts/teams";
import { fmtDateTime } from "@/lib/format";
import { PageHead } from "@/components/ui";
import { SettingsForm, StepTimer, TeamsTest } from "./settings-forms";

export default async function SettingsPage() {
  await requireOwner();
  const supabase = await createClient();
  const [{ data: settings }, { data: steps }, { data: members }, { data: auditRows }] = await Promise.all([
    supabase.from("settings").select("key, value"),
    supabase.from("workflow_steps").select("workflow_key, step_key, step_index, name, max_minutes_after_prev, required_evidence").order("workflow_key").order("step_index"),
    supabase.from("memberships").select("role, can_view_ops, user:profiles(full_name, email, see_revenue), business:businesses(name)"),
    supabase.from("audit_log").select("id, action, item_type, item_id, created_at, actor:profiles(full_name)").order("created_at", { ascending: false }).limit(25),
  ]);
  const s = Object.fromEntries((settings ?? []).map((r) => [r.key, r.value]));

  return (
    <div>
      <PageHead eyebrow="Admin / Settings" title="Settings">
        <Link className="btn" href="/admin/bots">← Bots</Link>
      </PageHead>

      <div className="mt-4 grid items-start gap-4 lg:grid-cols-2">
        <SettingsForm
          values={{
            stale_grace_minutes: Number(s.stale_grace_minutes ?? 15),
            checkin_window_minutes: Number(s.checkin_window_minutes ?? 60),
            follow_up_days: Number(s.follow_up_days ?? 3),
            dormant_days: Number(s.dormant_days ?? 90),
            active_contracts: Number(s.active_contracts ?? 104),
            property_target: Number(s.property_target ?? 250),
            digest_times: (s.digest_times as string[]) ?? ["08:00", "12:00", "16:00"],
          }}
        />
        <div className="flex flex-col gap-4">
          <TeamsTest enabled={alertsEnabled()} />
          <section className="panel">
            <h2 className="mb-2 font-bold">Workflow step timers</h2>
            <p className="muted mb-2">A step that does not arrive within this many minutes of the previous step is flagged Missing by the portal itself.</p>
            {(steps ?? []).map((st) => (
              <StepTimer key={`${st.workflow_key}.${st.step_key}`} workflowKey={st.workflow_key} stepKey={st.step_key} label={`${st.workflow_key} · ${st.step_index}. ${st.name}`} value={st.max_minutes_after_prev} />
            ))}
          </section>
        </div>
      </div>

      <section className="panel mt-4 overflow-x-auto">
        <h2 className="mb-2 font-bold">Users and roles</h2>
        <p className="muted mb-2">Roles are assigned in the database for now (see README). Owner sees both businesses; employees see only assigned work.</p>
        <table className="table">
          <thead><tr><th>Person</th><th>Business</th><th>Role</th><th>Snow/billing</th><th>Revenue</th></tr></thead>
          <tbody>
            {((members ?? []) as unknown as { role: string; can_view_ops: boolean; user: { full_name: string; email: string; see_revenue: boolean }; business: { name: string } }[]).map((m, i) => (
              <tr key={i}>
                <td className="font-semibold">{m.user.full_name}<div className="muted">{m.user.email}</div></td>
                <td>{m.business.name}</td>
                <td>{m.role}</td>
                <td>{m.role !== "employee" || m.can_view_ops ? "Yes" : "No"}</td>
                <td>{m.role === "owner" || m.user.see_revenue ? "Yes" : "No"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="panel mt-4">
        <h2 className="mb-2 font-bold">Audit log (latest)</h2>
        {((auditRows ?? []) as unknown as { id: number; action: string; item_type: string; item_id: string; created_at: string; actor: { full_name: string } | null }[]).map((a) => (
          <div key={a.id} className="border-t border-line-soft py-1.5 text-sm">
            <span className="tabular-nums text-[#517264]">{fmtDateTime(a.created_at)}</span> · <b>{a.actor?.full_name ?? "—"}</b> · {a.action} · <span className="muted">{a.item_type} {a.item_id}</span>
          </div>
        ))}
      </section>
    </div>
  );
}

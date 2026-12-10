import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { requireOwner } from "@/lib/data/admin";
import { PageHead } from "@/components/ui";
import { Simulator, type SimBot } from "./simulator";

export default async function SimulatorPage() {
  await requireOwner();
  const supabase = await createClient();
  const [{ data: bots }, { data: steps }] = await Promise.all([
    supabase.from("bots").select("id, public_id, name, state, workflow_key, method, business:businesses(name)").neq("method", "example").order("created_at"),
    supabase.from("workflow_steps").select("workflow_key, step_key, step_index, name").order("step_index"),
  ]);
  const list: SimBot[] = ((bots ?? []) as unknown as Omit<SimBot, "steps">[]).map((b) => ({
    ...b,
    steps: (steps ?? []).filter((s) => s.workflow_key === b.workflow_key).map((s) => ({ key: s.step_key, index: s.step_index, name: s.name })),
  }));
  return (
    <div>
      <PageHead eyebrow="Admin / Simulated bot" title="Bot simulator">
        <Link className="btn" href="/admin/bots">← Bots</Link>
      </PageHead>
      <p className="muted mt-1">
        Simulated: sends real <code>POST /api/events</code> calls over HTTP with the bot’s own key, exactly as a Grok Bot would with curl. Nothing is written to the
        database directly.
      </p>
      <Simulator bots={list} />
    </div>
  );
}

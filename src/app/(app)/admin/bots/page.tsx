import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { requireOwner } from "@/lib/data/admin";
import { loadRoster, sharedWith } from "@/lib/data/bots";
import { fmtRelative, scheduleLabel } from "@/lib/format";
import { PageHead, Empty } from "@/components/ui";

const STATE: Record<string, string> = { draft: "tag-grey", tested: "tag", live: "tag-ok", paused: "tag-red" };
const STATE_LABEL: Record<string, string> = { draft: "Set up", tested: "Ready to go live", live: "Live", paused: "Paused" };

export default async function BotsAdmin() {
  await requireOwner();
  const bots = await loadRoster(await createClient());
  return (
    <div>
      <PageHead title="Manage bots" subtitle="Add a bot, choose who can see it, pause it or change its key.">
        <Link className="btn" href="/admin/simulator">Test a bot</Link>
        <Link className="btn" href="/admin/settings">General settings</Link>
        <Link className="btn-primary" href="/admin/bots/new">＋ Add bot</Link>
      </PageHead>
      <section className="panel mt-4 overflow-x-auto">
        <table className="table">
          <thead>
            <tr><th>Bot</th><th>Business</th><th>People</th><th>Reports</th><th>Last update</th><th>State</th><th></th></tr>
          </thead>
          <tbody>
            {bots.map((b) => (
              <tr key={b.id}>
                <td>
                  <Link className="font-semibold hover:underline" href={`/admin/bots/${b.id}`}>{b.name}</Link>
                  {b.method === "example" && <span className="tag-grey ml-2">Example</span>}
                </td>
                <td>{b.business.name}</td>
                <td>{b.owner.full_name}{sharedWith(b).length ? <span className="muted"> + {sharedWith(b).length}</span> : null}</td>
                <td>{scheduleLabel(b.schedule)}</td>
                <td className="whitespace-nowrap">{fmtRelative(b.last_seen_at)}</td>
                <td><span className={STATE[b.state]}>{STATE_LABEL[b.state]}</span></td>
                <td className="text-right"><Link className="btn py-1" href={`/admin/bots/${b.id}`}>Edit</Link></td>
              </tr>
            ))}
          </tbody>
        </table>
        {!bots.length && <Empty>No bots yet.</Empty>}
      </section>
    </div>
  );
}

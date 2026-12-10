import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadRoster, type RosterBot } from "@/lib/data/bots";

export type DigestSection = { owner: string; bots: { name: string; status: string; latest: string; next: string; business: string }[] };

/**
 * The Eye daily report: latest update per primary owner. Shared bots are listed once,
 * under their primary owner (section 4.1).
 */
export async function buildDigest(supabase: SupabaseClient, businessSlug?: string): Promise<DigestSection[]> {
  const roster = await loadRoster(supabase, { businessSlug });
  const byOwner = new Map<string, RosterBot[]>();
  for (const b of roster) {
    const list = byOwner.get(b.owner.full_name) ?? [];
    list.push(b);
    byOwner.set(b.owner.full_name, list);
  }
  return [...byOwner.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([owner, bots]) => ({
      owner,
      bots: bots.map((b) => ({
        name: b.name,
        status: b.status,
        business: b.business.name,
        latest: b.overdue_since ? "Scheduled update missing. Work status unknown." : (b.lastEvent?.summary ?? b.task?.last_summary ?? "No updates yet."),
        next: b.overdue_since ? `${b.owner.full_name} to check whether the reporting connection is running.` : (b.task?.next_action ?? "—"),
      })),
    }));
}

export function digestLines(sections: DigestSection[]) {
  const label: Record<string, string> = { complete: "Complete", in_progress: "In progress", review: "Review", blocked: "Blocked", overdue: "Overdue" };
  return sections.flatMap((s) => [
    `**${s.owner}**`,
    ...s.bots.map((b) => `• ${b.name} — ${label[b.status] ?? b.status}: ${b.latest} Next: ${b.next}`),
  ]);
}

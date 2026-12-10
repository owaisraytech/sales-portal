import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

export type RosterBot = {
  id: string;
  public_id: string;
  name: string;
  template: string;
  business_id: string;
  owner_id: string;
  state: "draft" | "tested" | "live" | "paused";
  method: string;
  schedule: { times?: string[]; label?: string };
  last_seen_at: string | null;
  overdue_since: string | null;
  key_prefix: string | null;
  dispatch_url: string | null;
  created_at: string;
  business: { name: string; slug: string };
  owner: { full_name: string };
  members: { user_id: string; profile: { full_name: string } }[];
  tpl: { name: string; module: string | null; source_label: string };
  // derived
  status: string; // task_status or "overdue"
  task: TaskRow | null;
  lastEvent: EventRow | null;
};

export type TaskRow = {
  id: string;
  bot_id: string;
  business_id: string;
  task_ref: string;
  title: string | null;
  owner_id: string | null;
  status: string;
  steps_done: number;
  steps_total: number;
  next_action: string | null;
  last_summary: string | null;
  source_url: string | null;
  is_test: boolean;
  snoozed_until: string | null;
  snooze_reason: string | null;
  last_event_at: string | null;
  updated_at: string;
};

export type EventRow = {
  id: number;
  event_id: string;
  bot_id: string;
  task_id: string | null;
  step_key: string | null;
  status: string;
  origin: string;
  summary: string | null;
  next_action: string | null;
  source_url: string | null;
  occurred_at: string;
  received_at: string;
  is_test: boolean;
  payload: Record<string, unknown>;
};

const BOT_SELECT =
  "id, public_id, name, template, business_id, owner_id, state, method, schedule, last_seen_at, overdue_since, key_prefix, dispatch_url, created_at, " +
  "business:businesses(name, slug), owner:profiles!bots_owner_id_fkey(full_name), " +
  "members:bot_members(user_id, profile:profiles(full_name)), tpl:bot_templates(name, module, source_label)";

const TASK_SELECT =
  "id, bot_id, business_id, task_ref, title, owner_id, status, steps_done, steps_total, next_action, last_summary, source_url, is_test, snoozed_until, snooze_reason, last_event_at, updated_at";

/** Bots the user may see (RLS), each with its current task, latest event and display status. */
export async function loadRoster(supabase: SupabaseClient, opts: { businessSlug?: string } = {}) {
  const { data: bots, error } = await supabase.from("bots").select(BOT_SELECT).order("created_at");
  if (error) throw error;
  let list = (bots ?? []) as unknown as RosterBot[];
  if (opts.businessSlug) list = list.filter((b) => b.business.slug === opts.businessSlug);
  if (!list.length) return [];

  const ids = list.map((b) => b.id);
  const [{ data: tasks }, { data: events }] = await Promise.all([
    supabase.from("tasks").select(TASK_SELECT).in("bot_id", ids).order("updated_at", { ascending: false }).limit(500),
    supabase
      .from("events")
      .select("id, event_id, bot_id, task_id, step_key, status, origin, summary, next_action, source_url, occurred_at, received_at, is_test, payload")
      .in("bot_id", ids)
      .order("received_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(Math.max(200, ids.length * 20)),
  ]);

  return list.map((b) => {
    const botTasks = ((tasks ?? []) as TaskRow[]).filter((t) => t.bot_id === b.id);
    // Current task: the most recently updated real task; a test task only if nothing else exists.
    const task = botTasks.find((t) => !t.is_test) ?? botTasks[0] ?? null;
    const lastEvent = ((events ?? []) as EventRow[]).find((e) => e.bot_id === b.id) ?? null;
    const status = b.overdue_since ? "overdue" : (task?.status ?? (b.state === "live" ? "in_progress" : b.state));
    return { ...b, task, lastEvent, status };
  });
}

export function sharedWith(b: RosterBot) {
  return b.members.filter((m) => m.user_id !== b.owner_id);
}

/** REQ-CC-2: shared bots appear under each assigned person. */
export function botIncludesPerson(b: RosterBot, userId: string) {
  return b.owner_id === userId || b.members.some((m) => m.user_id === userId);
}

export async function loadTask(supabase: SupabaseClient, taskId: string) {
  const { data: task } = await supabase
    .from("tasks")
    .select(TASK_SELECT + ", owner:profiles!tasks_owner_id_fkey(full_name), business:businesses(name, slug), bot:bots(id, public_id, name, template, owner_id, business_id, schedule, state, dispatch_url, tpl:bot_templates(name, module, source_label))")
    .eq("id", taskId)
    .maybeSingle();
  if (!task) return null;
  const [{ data: steps }, { data: events }, { data: alerts }] = await Promise.all([
    supabase.from("task_steps").select("step_key, step_index, name, status, completed_at, last_event_at, source_url").eq("task_id", taskId).order("step_index"),
    supabase
      .from("events")
      .select("id, event_id, bot_id, task_id, step_key, status, origin, summary, next_action, source_url, occurred_at, received_at, is_test, payload, actor:profiles(full_name)")
      .eq("task_id", taskId)
      .order("occurred_at")
      .order("id"),
    supabase
      .from("alerts")
      .select("id, rule, step_key, title, body, next_action, created_at, sent_at, send_error, resolved_at, recipient:profiles!alerts_recipient_id_fkey(full_name)")
      .eq("task_id", taskId)
      .order("created_at", { ascending: false }),
  ]);
  return {
    task: task as unknown as TaskRow & {
      owner: { full_name: string } | null;
      business: { name: string; slug: string };
      bot: {
        id: string; public_id: string; name: string; template: string; owner_id: string; business_id: string;
        schedule: { times?: string[]; label?: string }; state: string; dispatch_url: string | null;
        tpl: { name: string; module: string | null; source_label: string };
      };
    },
    steps: (steps ?? []) as { step_key: string; step_index: number; name: string; status: string; completed_at: string | null; last_event_at: string | null; source_url: string | null }[],
    events: (events ?? []) as unknown as (EventRow & { actor: { full_name: string } | null })[],
    alerts: (alerts ?? []) as unknown as {
      id: string; rule: string; step_key: string | null; title: string; body: string | null; next_action: string | null;
      created_at: string; sent_at: string | null; send_error: string | null; resolved_at: string | null; recipient: { full_name: string } | null;
    }[],
  };
}

/** People the user can see (for filters and assignment), with their business ids. */
export async function loadPeople(supabase: SupabaseClient) {
  const { data } = await supabase.from("profiles").select("id, full_name").order("full_name");
  return (data ?? []) as { id: string; full_name: string }[];
}

export const MODULE_LINKS: Record<string, { href: string; label: string }> = {
  snow: { href: "/snow", label: "Snow" },
  billing: { href: "/billing", label: "Billing" },
  sales: { href: "/sales", label: "Sales" },
  research: { href: "/sales/research", label: "Research inbox" },
};

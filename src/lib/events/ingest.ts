import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";

export type IngestResult =
  | {
      accepted: true;
      event_id: string;
      task_id?: string;
      task_ref?: string;
      task_progress?: string;
      task_status?: string;
      new_alert_ids: string[];
      resolved_alert_ids: string[];
    }
  | { accepted: false; duplicate: true; event_id: string }
  | { error: string; http_status: number; field?: string; message: string };

/**
 * Run the atomic ingest function (dedupe, task/step upsert, progress, alerts).
 * Callers have already authenticated the bot or the user.
 */
export async function ingestEvent(args: {
  botId: string;
  event: Record<string, unknown>;
  isTest?: boolean;
  origin?: "bot" | "manual" | "system" | "example";
  actorUserId?: string | null;
}): Promise<IngestResult> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("ingest_event", {
    p_bot_id: args.botId,
    p_event: args.event,
    p_is_test: args.isTest ?? false,
    p_origin: args.origin ?? "bot",
    p_actor: args.actorUserId ?? null,
  });
  if (error) {
    // Bad timestamps or casts that slipped past validation surface as 422, everything else 500.
    const unprocessable = /invalid input|out of range|time zone/i.test(error.message);
    return {
      error: unprocessable ? "unprocessable" : "server_error",
      http_status: unprocessable ? 422 : 500,
      message: unprocessable ? error.message : "Could not store the event",
    };
  }
  return data as IngestResult;
}

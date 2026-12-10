import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";

/** Append one row to audit_log for every human action (approve, review, edit, reassign, ...). */
export async function audit(entry: {
  actor: string;
  action: string;
  businessId?: string | null;
  itemType: string;
  itemId: string;
  detail?: Record<string, unknown>;
}) {
  const admin = createAdminClient();
  const { error } = await admin.from("audit_log").insert({
    actor_user: entry.actor,
    action: entry.action,
    business_id: entry.businessId ?? null,
    item_type: entry.itemType,
    item_id: entry.itemId,
    detail: entry.detail ?? null,
  });
  if (error) console.error("audit_log insert failed", error.message);
}

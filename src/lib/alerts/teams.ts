import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";

export const alertsEnabled = () => process.env.ALERTS_ENABLED === "true" && !!process.env.TEAMS_WEBHOOK_URL;

type AlertRow = {
  id: string;
  rule: string;
  title: string;
  body: string | null;
  next_action: string | null;
  task_id: string | null;
  bot_id: string | null;
  created_at: string;
  business: { name: string } | null;
  recipient: { full_name: string } | null;
  bot: { name: string } | null;
};

/** Adaptive Card for a Teams Workflows incoming webhook (section 7 example text). */
export function buildCard(a: AlertRow) {
  const base = process.env.APP_BASE_URL ?? "";
  const link = a.task_id ? `${base}/command-center/tasks/${a.task_id}` : `${base}/command-center?bot=${a.bot_id ?? ""}`;
  return {
    type: "message",
    attachments: [
      {
        contentType: "application/vnd.microsoft.card.adaptive",
        content: {
          $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
          type: "AdaptiveCard",
          version: "1.4",
          body: [
            {
              type: "TextBlock",
              size: "Small",
              isSubtle: true,
              text: `To ${a.recipient?.full_name ?? "owner"} · ${a.business?.name ?? ""}`,
            },
            { type: "TextBlock", weight: "Bolder", wrap: true, text: a.title },
            ...(a.body ? [{ type: "TextBlock", wrap: true, text: a.body }] : []),
            ...(a.next_action ? [{ type: "TextBlock", wrap: true, text: `**Next action:** ${a.next_action}` }] : []),
          ],
          actions: [{ type: "Action.OpenUrl", title: "Open in portal", url: link }],
        },
      },
    ],
  };
}

/**
 * Send newly created alerts to Teams. With alerts disabled they stay stored as
 * previews with sent_at = null ("not sent", REQ-ALERT-4). Dedupe already happened
 * in the database (REQ-ALERT-1), so each id here is sent at most once.
 */
export async function deliverAlerts(ids: string[]) {
  if (!ids.length || !alertsEnabled()) return;
  const admin = createAdminClient();
  const { data } = await admin
    .from("alerts")
    .select(
      "id, rule, title, body, next_action, task_id, bot_id, created_at, business:businesses(name), recipient:profiles!alerts_recipient_id_fkey(full_name), bot:bots(name)",
    )
    .in("id", ids)
    .is("sent_at", null);

  for (const a of (data ?? []) as unknown as AlertRow[]) {
    try {
      const res = await fetch(process.env.TEAMS_WEBHOOK_URL!, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildCard(a)),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`Teams webhook returned ${res.status}`);
      await admin.from("alerts").update({ sent_at: new Date().toISOString(), send_error: null }).eq("id", a.id);
    } catch (err) {
      await admin.from("alerts").update({ send_error: String(err).slice(0, 300) }).eq("id", a.id);
    }
  }
}

/** Post a plain text message (digests, webhook test). Returns whether it was sent. */
export async function postTeamsText(title: string, lines: string[]) {
  if (!alertsEnabled()) return false;
  const res = await fetch(process.env.TEAMS_WEBHOOK_URL!, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      type: "message",
      attachments: [
        {
          contentType: "application/vnd.microsoft.card.adaptive",
          content: {
            type: "AdaptiveCard",
            version: "1.4",
            body: [
              { type: "TextBlock", weight: "Bolder", text: title, wrap: true },
              ...lines.map((text) => ({ type: "TextBlock", text, wrap: true })),
            ],
          },
        },
      ],
    }),
    signal: AbortSignal.timeout(10_000),
  });
  return res.ok;
}

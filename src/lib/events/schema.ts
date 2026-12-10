import { z } from "zod";

/** Statuses a bot may send (section 6.5–6.11). */
export const EVENT_STATUSES = [
  "completed",
  "in_progress",
  "missing",
  "blocked",
  "failed",
  "review",
  "heartbeat",
  "test",
] as const;

const shortText = (max: number) => z.string().trim().min(1).max(max);

/** Body of POST /api/events — the one contract every bot uses (section 6). */
export const eventSchema = z
  .object({
    event_id: shortText(200).regex(/^[A-Za-z0-9._:\-]+$/, "use letters, digits, . _ : -"),
    bot_id: shortText(64).optional(),
    business: shortText(120).optional(),
    task_ref: shortText(100).optional(),
    task_title: shortText(200).optional(),
    workflow: shortText(64).optional(),
    step: z
      .object({
        key: shortText(64),
        index: z.number().int().positive().optional(),
        of: z.number().int().positive().optional(),
      })
      .optional(),
    status: z.enum(EVENT_STATUSES),
    occurred_at: z.iso.datetime({ offset: true }),
    summary: z.string().trim().max(500).optional(),
    next_action: z.string().trim().max(300).nullish(),
    source_url: z.url({ protocol: /^https?$/ }).max(2000).nullish(),
    evidence: z.record(z.string(), z.unknown()).optional(),
    exceptions: z
      .array(
        z.object({
          report_no: shortText(32),
          site: shortText(200),
          issue: z.string().max(300).optional(),
          service_date: z.iso.date().optional(),
          crew: z.string().max(100).optional(),
          equipment: z.string().max(100).optional(),
        }),
      )
      .max(200)
      .optional(),
  })
  .loose() // unknown fields are kept in the stored payload
  .superRefine((e, ctx) => {
    const needsTask = !["heartbeat", "test"].includes(e.status);
    if (needsTask && !e.task_ref) {
      ctx.addIssue({ code: "custom", path: ["task_ref"], message: "task_ref is required for this status" });
    }
    if (Date.parse(e.occurred_at) > Date.now() + 24 * 3600 * 1000) {
      ctx.addIssue({ code: "custom", path: ["occurred_at"], message: "occurred_at is more than 24 hours in the future" });
    }
    if (e.step?.index && e.step?.of && e.step.index > e.step.of) {
      ctx.addIssue({ code: "custom", path: ["step", "index"], message: "step.index is greater than step.of" });
    }
  });

export type BotEvent = z.infer<typeof eventSchema>;

/** First failing field as "a.b" plus its message — returned with 422 (section 6.8). */
export function firstIssue(error: z.ZodError) {
  const issue = error.issues[0];
  return { field: issue?.path.join(".") || "body", message: issue?.message ?? "Invalid payload" };
}

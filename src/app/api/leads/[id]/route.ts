import { z } from "zod";
import { apiCtx } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import {
  assertCanAct, bookMeeting, createDraft, getLead, markLost, markWon, optOut, SalesError, setStage, simulateReply, simulateSend, STAGES,
  type Stage,
} from "@/lib/sales";
import { fail, ok, readBody } from "@/lib/http";

const stageKeys = STAGES.map((s) => s.key) as [Stage, ...Stage[]];

const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("stage"), stage: z.enum(stageKeys) }),
  z.object({ action: z.literal("draft"), subject: z.string().trim().min(1).max(200), content: z.string().trim().min(10).max(5000) }),
  z.object({ action: z.literal("simulate_send") }),
  z.object({ action: z.literal("simulate_reply"), text: z.string().trim().min(1).max(500) }),
  z.object({ action: z.literal("book_meeting"), at: z.iso.datetime({ offset: true }), note: z.string().trim().min(1).max(200) }),
  z.object({ action: z.literal("opt_out") }),
  z.object({ action: z.literal("lost"), reason: z.string().trim().min(1).max(200) }),
  z.object({ action: z.literal("won"), value: z.number().min(0).max(100_000_000).nullable(), service: z.enum(["maintenance", "snow", "supply"]) }),
]);

/** PATCH /api/leads/{id} — stage changes and the outreach workflow actions. */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await apiCtx();
  if (ctx instanceof Response) return ctx;
  const { id } = await params;
  const body = await readBody(req, schema);
  if (body instanceof Response) return body;

  // Must be visible to the user through RLS first.
  const supabase = await createClient();
  const { data: visible } = await supabase.from("leads").select("id").eq("id", id).maybeSingle();
  const lead = visible ? await getLead(id) : null;
  if (!lead) return fail(404, "Lead not found");

  try {
    assertCanAct(ctx, lead);
    switch (body.action) {
      case "stage":
        if (body.stage === "lost") return fail(422, "Use “Mark lost” — Lost needs a reason", "stage");
        if (body.stage === "won") return fail(422, "Use “Mark won” to record the deal", "stage");
        await setStage(ctx, lead, body.stage);
        break;
      case "draft":
        await createDraft(ctx, lead, body.subject, body.content);
        break;
      case "simulate_send":
        await simulateSend(ctx, lead);
        break;
      case "simulate_reply":
        await simulateReply(ctx, lead, body.text);
        break;
      case "book_meeting":
        await bookMeeting(ctx, lead, body.at, body.note);
        break;
      case "opt_out":
        await optOut(ctx, lead);
        break;
      case "lost":
        await markLost(ctx, lead, body.reason);
        break;
      case "won":
        await markWon(ctx, lead, body.value, body.service);
        break;
    }
    return ok({ ok: true });
  } catch (e) {
    if (e instanceof SalesError) return fail(e.status, e.message);
    throw e;
  }
}

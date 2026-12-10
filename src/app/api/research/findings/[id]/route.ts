import { z } from "zod";
import { apiCtx } from "@/lib/auth";
import { fail, ok, readBody } from "@/lib/http";
import { acceptFinding, rejectFinding, reopenFinding, REJECT_REASONS, ResearchError } from "@/lib/research/decide";

const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("accept"), owner_id: z.uuid() }),
  z.object({ action: z.literal("reject"), reason: z.enum(REJECT_REASONS), note: z.string().trim().max(300).nullish() }),
  z.object({ action: z.literal("reopen") }),
]);

/** PATCH /api/research/findings/{id} — accept (creates the lead), reject with a reason, or put a rejected prospect back. */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await apiCtx();
  if (ctx instanceof Response) return ctx;
  const { id } = await params;
  const body = await readBody(req, schema);
  if (body instanceof Response) return body;
  try {
    if (body.action === "accept") return ok({ lead_id: await acceptFinding(ctx, id, body.owner_id) });
    if (body.action === "reject") {
      await rejectFinding(ctx, id, body.reason, body.note || null);
      return ok({ ok: true });
    }
    await reopenFinding(ctx, id);
    return ok({ ok: true });
  } catch (e) {
    if (e instanceof ResearchError) return fail(e.status, e.message);
    throw e;
  }
}

import { z } from "zod";
import { apiCtx } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { decide, SalesError } from "@/lib/sales";
import { fail, ok, readBody } from "@/lib/http";

const schema = z.object({
  decision: z.enum(["approve", "reject"]),
  subject: z.string().trim().max(200).optional(),
  content: z.string().trim().max(5000).optional(),
});

/** POST /api/approvals/{id}/decision — approve (optionally edited) or reject a draft (REQ-OUT-1). */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await apiCtx();
  if (ctx instanceof Response) return ctx;
  const { id } = await params;
  const body = await readBody(req, schema);
  if (body instanceof Response) return body;
  const { data: visible } = await (await createClient()).from("approvals").select("id").eq("id", id).maybeSingle();
  if (!visible) return fail(404, "Draft not found");
  try {
    return ok(await decide(ctx, id, body.decision, { subject: body.subject, content: body.content }));
  } catch (e) {
    if (e instanceof SalesError) return fail(e.status, e.message);
    throw e;
  }
}

import { NextResponse } from "next/server";
import type { z } from "zod";

export const ok = (body: unknown, status = 200) => NextResponse.json(body, { status });
export const fail = (status: number, message: string, field?: string) =>
  NextResponse.json({ error: statusName(status), message, ...(field ? { field } : {}) }, { status });

function statusName(s: number) {
  return ({ 400: "bad_request", 401: "unauthorized", 403: "forbidden", 404: "not_found", 409: "conflict", 422: "unprocessable" } as Record<number, string>)[s] ?? "error";
}

/** Parse a JSON body with a Zod schema; returns data or a 422 response. */
export async function readBody<T extends z.ZodType>(req: Request, schema: T): Promise<z.infer<T> | NextResponse> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return fail(422, "Body is not valid JSON", "body");
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return fail(422, issue?.message ?? "Invalid body", issue?.path.join(".") || "body");
  }
  return parsed.data;
}

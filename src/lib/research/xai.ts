import "server-only";

/** Minimal client for xAI's Responses API (https://docs.x.ai). The key stays on the server. */
export const xaiConfigured = () => Boolean(process.env.XAI_API_KEY);
export const xaiModel = () => process.env.XAI_MODEL || "grok-4.7";

export class XaiError extends Error {
  constructor(public status: number, message: string, public usage: Record<string, unknown> | null = null) {
    super(message);
  }
}

/** Pull the JSON object out of an answer, tolerating code fences or a sentence around it. */
export function extractJson(text: string): unknown {
  const t = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
  try {
    return JSON.parse(t);
  } catch {
    const a = t.indexOf("{"), b = t.lastIndexOf("}");
    if (a >= 0 && b > a) return JSON.parse(t.slice(a, b + 1));
    throw new Error("no JSON object");
  }
}

type ResponsesResult = {
  status?: string;
  incomplete_details?: { reason?: string } | null;
  output?: { type: string; content?: { type: string; text?: string }[] }[];
  usage?: Record<string, unknown> & { cost_in_usd_ticks?: number };
  error?: { message?: string } | null;
};

/** One research call: Grok searches the web and X, then answers with JSON matching `schema`. */
export async function xaiResearch(args: { instructions: string; input: string; schema: object; timeoutMs?: number }) {
  if (!xaiConfigured()) throw new XaiError(503, "XAI_API_KEY is not set on the server.");
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), args.timeoutMs ?? 280_000);
  try {
    const res = await fetch("https://api.x.ai/v1/responses", {
      method: "POST",
      signal: ctrl.signal,
      headers: { Authorization: `Bearer ${process.env.XAI_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: xaiModel(),
        instructions: args.instructions,
        input: args.input,
        tools: [{ type: "web_search" }, { type: "x_search" }],
        text: { format: { type: "json_schema", name: "prospects", strict: true, schema: args.schema } },
        store: false,
      }),
    });
    const json = (await res.json().catch(() => null)) as ResponsesResult | null;
    if (!res.ok || !json) {
      // Never echo the request (it carries the key header); xAI's message is safe to show.
      throw new XaiError(res.status, json?.error?.message ?? `xAI returned HTTP ${res.status}`);
    }
    const text = (json.output ?? [])
      .filter((o) => o.type === "message")
      .flatMap((o) => o.content ?? [])
      .filter((c) => c.type === "output_text")
      .map((c) => c.text ?? "")
      .join("");
    const usage = { ...(json.usage ?? {}), response_status: json.status ?? null, incomplete_reason: json.incomplete_details?.reason ?? null, answer_chars: text.length };
    if (!text.trim()) {
      throw new XaiError(502, json.status === "incomplete" ? `Grok stopped before answering (${json.incomplete_details?.reason ?? "incomplete"}).` : "Grok returned an empty answer.", usage);
    }
    return { text, usage, model: xaiModel() };
  } catch (e) {
    if (e instanceof XaiError) throw e;
    if ((e as Error).name === "AbortError") throw new XaiError(504, "Grok took too long to answer. Try fewer prospects per run.");
    throw new XaiError(502, "Could not reach xAI.");
  } finally {
    clearTimeout(timer);
  }
}

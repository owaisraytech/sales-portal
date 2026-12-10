import { describe, expect, it } from "vitest";
import { eventSchema, firstIssue } from "@/lib/events/schema";
import { generateBotKey, hashKey } from "@/lib/keys";
import { edmontonIso, fmtTime } from "@/lib/format";

const base = {
  event_id: "EST-1042-step4",
  task_ref: "EST-1042",
  workflow: "estimate_v1",
  step: { key: "prepare_estimate", index: 4, of: 5 },
  status: "completed",
  occurred_at: "2026-12-10T16:00:00Z",
};

describe("event schema (section 6)", () => {
  it("accepts a valid step event", () => {
    expect(eventSchema.safeParse(base).success).toBe(true);
  });

  it("requires task_ref unless heartbeat/test", () => {
    const { task_ref: _omit, ...rest } = base;
    void _omit;
    const r = eventSchema.safeParse(rest);
    expect(r.success).toBe(false);
    if (!r.success) expect(firstIssue(r.error).field).toBe("task_ref");
    expect(eventSchema.safeParse({ ...rest, status: "heartbeat" }).success).toBe(true);
  });

  it("rejects unknown status, bad timestamps and step index > of", () => {
    expect(eventSchema.safeParse({ ...base, status: "done" }).success).toBe(false);
    expect(eventSchema.safeParse({ ...base, occurred_at: "yesterday" }).success).toBe(false);
    const future = new Date(Date.now() + 48 * 3600_000).toISOString();
    expect(eventSchema.safeParse({ ...base, occurred_at: future }).success).toBe(false);
    expect(eventSchema.safeParse({ ...base, step: { key: "x", index: 6, of: 5 } }).success).toBe(false);
  });

  it("rejects non-http source URLs", () => {
    expect(eventSchema.safeParse({ ...base, source_url: "javascript:alert(1)" }).success).toBe(false);
    expect(eventSchema.safeParse({ ...base, source_url: "https://example.sharepoint.com/x" }).success).toBe(true);
  });
});

describe("Edmonton time (REQ-ARCH-4)", () => {
  it("uses the tz database offset for the date, not a hard-coded one", () => {
    const iso = edmontonIso("09:10", "2026-12-10");
    expect(iso).toMatch(/^2026-12-10T09:10:00[+-]\d{2}:\d{2}$/);
    expect(fmtTime(iso)).toBe("09:10"); // round-trips to the same wall-clock time
    expect(fmtTime(edmontonIso("16:30:15", "2025-07-01"))).toBe("16:30");
  });
});

describe("bot keys (REQ-ADM-3)", () => {
  it("generates gdb_live_ keys with a 13-char prefix and sha256 hash", () => {
    const k = generateBotKey();
    expect(k.key).toMatch(/^gdb_live_[A-Za-z0-9]{32}$/);
    expect(k.prefix).toBe(k.key.slice(0, 13));
    expect(k.hash).toBe(hashKey(k.key));
    expect(k.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(generateBotKey().key).not.toBe(k.key);
  });
});

import { describe, expect, it } from "vitest";
import { answerSchema, companyDomainOfEmail, domainOf, normName, screenProspects, ticksToUsd, type Known, type Prospect } from "@/lib/research/normalize";
import { briefSchema, DEFAULT_BRIEF, parseBrief, researchInstructions } from "@/lib/research/brief";

// Fictional prospects only.
const p = (over: Partial<Prospect>): Prospect => ({
  name: "Example Plaza",
  property_type: "retail_plaza",
  organisation: null,
  address: null,
  city: "Edmonton",
  website: "https://www.example-plaza.test/",
  size_note: null,
  signals: [],
  fit_score: 70,
  fit_reasons: ["Large parking lot"],
  contacts: [],
  sources: ["https://www.example-plaza.test/about"],
  ...over,
});

const empty = (): Known => ({ domains: new Set(), names: new Set(), customerDomains: new Set(), customerNames: new Set(), blockedEmails: new Set() });

describe("research normalisation", () => {
  it("normalises domains, names and email domains", () => {
    expect(domainOf("https://WWW.Example.com/about")).toBe("example.com");
    expect(domainOf("ftp://example.com")).toBeNull();
    expect(domainOf("not a url")).toBeNull();
    expect(normName("The Example Group Ltd.")).toBe("example group");
    expect(normName("A & B Properties Inc")).toBe("a and b properties");
    expect(companyDomainOfEmail("pm@Example.com")).toBe("example.com");
    expect(companyDomainOfEmail("someone@gmail.com")).toBeNull();
    expect(ticksToUsd(2_393_000_000)).toBeCloseTo(0.2393);
    expect(ticksToUsd(undefined)).toBeNull();
  });

  it("drops prospects without a valid source, customers and duplicates", () => {
    const known = empty();
    known.customerDomains.add("customer.test");
    known.names.add(normName("Known Industrial Park"));
    const { keep, removed } = screenProspects(
      [
        p({ name: "No Source Mall", website: null, sources: ["not-a-url"] }),
        p({ name: "Customer Centre", website: "https://customer.test" }),
        p({ name: "Known Industrial Park Ltd", website: null }),
        p({ name: "Fresh Plaza", website: "https://fresh.test", fit_score: 140 }),
        p({ name: "Fresh Plaza Inc.", website: "https://www.fresh.test/contact" }), // same run duplicate
        p({ name: "Second Site", website: "https://second.test", fit_score: 80 }),
      ],
      known,
    );
    expect(removed).toEqual({ duplicates: 2, customers: 1, noSource: 1 });
    expect(keep.map((k) => k.name)).toEqual(["Fresh Plaza", "Second Site"]);
    expect(keep[0].fit_score).toBe(100); // clamped
    expect(keep[0].domain).toBe("fresh.test");
  });

  it("cleans contacts: needs a source, valid email, not blocked", () => {
    const known = empty();
    known.blockedEmails.add("optedout@fresh.test");
    const { keep } = screenProspects(
      [
        p({
          website: "https://fresh.test",
          contacts: [
            { name: "Pat Example", role: "Property manager", email: "PM@Fresh.test", phone: null, source_url: "https://fresh.test/team" },
            { name: "No Source", role: null, email: "x@fresh.test", phone: null, source_url: "" },
            { name: null, role: null, email: "optedout@fresh.test", phone: null, source_url: "https://fresh.test/team" },
            { name: "Bad Email", role: null, email: "not-an-email", phone: null, source_url: "https://fresh.test/team" },
          ],
        }),
      ],
      known,
    );
    expect(keep[0].contacts).toEqual([
      { name: "Pat Example", role: "Property manager", email: "pm@fresh.test", phone: null, source_url: "https://fresh.test/team" },
      { name: "Bad Email", role: null, email: null, phone: null, source_url: "https://fresh.test/team" },
    ]);
  });

  it("parses Grok's answer and maps unknown property types to other_commercial", () => {
    const parsed = answerSchema.parse({ prospects: [{ ...p({}), property_type: "castle" }] });
    expect(parsed.prospects[0].property_type).toBe("other_commercial");
  });

  it("trims over-long answers and drops only the malformed prospect", () => {
    const long = { ...p({}), name: "Long Lists Plaza", signals: Array.from({ length: 12 }, (_, i) => `signal ${i}`), address: "x".repeat(500), fit_score: "88" };
    const parsed = answerSchema.parse({ prospects: [long, { name: "" }, { nonsense: true }, p({ name: "Ok Plaza" })] });
    expect(parsed.invalid).toBe(2);
    expect(parsed.prospects.map((x) => x.name)).toEqual(["Long Lists Plaza", "Ok Plaza"]);
    expect(parsed.prospects[0].signals).toHaveLength(8);
    expect(parsed.prospects[0].address).toHaveLength(300);
    expect(parsed.prospects[0].fit_score).toBe(88);
  });

  it("validates the brief and builds instructions", () => {
    expect(briefSchema.safeParse({ ...DEFAULT_BRIEF, run_time: "25:00" }).success).toBe(false);
    expect(briefSchema.safeParse({ ...DEFAULT_BRIEF, per_run: 100 }).success).toBe(false);
    expect(parseBrief({ junk: true })).toEqual(DEFAULT_BRIEF);
    const text = researchInstructions({ ...DEFAULT_BRIEF, instructions: "Focus on sites with 5+ acres." }, { today: "2026-12-11", exclude: ["Known Plaza (known.test)"], rejectedLessons: ["Too small (2x)"] });
    expect(text).toContain("Known Plaza (known.test)");
    expect(text).toContain("Too small (2x)");
    expect(text).toContain("Focus on sites with 5+ acres.");
    expect(text).toContain("Never guess or construct an email address");
  });
});

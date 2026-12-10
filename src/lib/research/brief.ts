import { z } from "zod";
import { PROPERTY_TYPES } from "./normalize";

/** The research brief owners edit in the Research inbox. Defaults live in the 006 migration. */
export const briefSchema = z.object({
  business_slug: z.string().default("gdb"),
  nightly: z.boolean(),
  run_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  per_run: z.number().int().min(3).max(25),
  service: z.string().trim().min(5).max(400),
  area: z.string().trim().min(3).max(400),
  property_types: z.array(z.string().trim().min(2).max(160)).min(1).max(12),
  min_size: z.string().trim().max(300),
  instructions: z.string().trim().max(4000),
});
export type Brief = z.infer<typeof briefSchema>;

export const DEFAULT_BRIEF: Brief = {
  business_slug: "gdb",
  nightly: true,
  run_time: "02:00",
  per_run: 10,
  service: "Commercial snow clearing: plowing, sanding and ice control on seasonal contracts (November to April)",
  area: "Edmonton, St. Albert and Sherwood Park, Alberta, Canada",
  property_types: ["Property management companies with several commercial sites", "Retail plazas and strip malls", "Industrial and warehouse parks"],
  min_size: "",
  instructions: "",
};

export function parseBrief(value: unknown): Brief {
  const r = briefSchema.safeParse(value);
  return r.success ? r.data : DEFAULT_BRIEF;
}

/** System instructions sent to Grok. Plain rules first; the owner's own instructions are added at the end. */
export function researchInstructions(brief: Brief, ctx: { today: string; exclude: string[]; rejectedLessons: string[] }) {
  const lines = [
    "You are the prospect researcher for GDB Landscaping Ltd., a landscaping company in Edmonton, Alberta, Canada.",
    `GDB sells: ${brief.service}.`,
    `Today is ${ctx.today} (Edmonton time).`,
    "",
    "Task: use web search and X search to find NEW commercial prospects that are likely to buy this service. Return them in the required JSON format.",
    `Service area: ${brief.area}. Only include properties inside it.`,
    `Prospect types to look for, in priority order: ${brief.property_types.join("; ")}.`,
    brief.min_size ? `Skip anything smaller than: ${brief.min_size}.` : "",
    "",
    "Rules you must follow:",
    "1. Only include real organisations and properties you found in this run's searches. Never invent names, addresses, people or numbers.",
    "2. Every prospect needs at least one source URL you actually used. Every contact needs the URL of the public page where it is published.",
    "3. Contacts: only business contact details that the organisation publishes itself (its website, a public listing or a public tender). Never guess or construct an email address. Never use personal social media profiles. If no contact is published, return an empty contacts list.",
    "4. Prefer the person who decides on snow clearing: property manager, facility manager, operations manager, purchasing officer, or the management company.",
    "5. property_type must be one of: " + PROPERTY_TYPES.join(", ") + ".",
    "6. fit_score is 0 to 100: how likely this prospect needs and buys commercial snow clearing from a company like GDB. Give 1 to 4 short, specific fit_reasons.",
    "7. signals are concrete facts that make it timely, e.g. a recent building permit, a tender closing date, complaints about icy lots, a new manager, a large lot. Empty list if none.",
    "8. size_note: what is known about lot or building size, with 'estimate' if estimated; null if unknown.",
    "9. Use null when you do not know a value. Do not repeat a prospect.",
    ctx.exclude.length ? `10. Do not return any of these already-known names or websites: ${ctx.exclude.join("; ")}.` : "",
    ctx.rejectedLessons.length ? `11. People rejected earlier prospects for these reasons; avoid similar ones: ${ctx.rejectedLessons.join("; ")}.` : "",
    "",
    `Return up to ${brief.per_run} prospects, best fit first.`,
    brief.instructions ? `\nExtra instructions from GDB:\n${brief.instructions}` : "",
  ];
  return lines.filter((l) => l !== "").join("\n");
}

/** JSON schema for xAI structured output (strict: every field required, unknowns as null). */
export const RESEARCH_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["prospects"],
  properties: {
    prospects: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "property_type", "organisation", "address", "city", "website", "size_note", "signals", "fit_score", "fit_reasons", "contacts", "sources"],
        properties: {
          name: { type: "string" },
          property_type: { type: "string", enum: [...PROPERTY_TYPES] },
          organisation: { type: ["string", "null"] },
          address: { type: ["string", "null"] },
          city: { type: ["string", "null"] },
          website: { type: ["string", "null"] },
          size_note: { type: ["string", "null"] },
          signals: { type: "array", items: { type: "string" } },
          fit_score: { type: "integer" },
          fit_reasons: { type: "array", items: { type: "string" } },
          contacts: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["name", "role", "email", "phone", "source_url"],
              properties: {
                name: { type: ["string", "null"] },
                role: { type: ["string", "null"] },
                email: { type: ["string", "null"] },
                phone: { type: ["string", "null"] },
                source_url: { type: "string" },
              },
            },
          },
          sources: { type: "array", items: { type: "string" } },
        },
      },
    },
  },
} as const;

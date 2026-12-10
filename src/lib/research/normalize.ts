/** Pure helpers for research findings (no server imports, so they are unit-tested). */
import { z } from "zod";

/** "https://www.Example.com/about" → "example.com"; null for anything that is not an http(s) URL. */
export function domainOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url.trim());
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    return u.hostname.toLowerCase().replace(/^www\./, "") || null;
  } catch {
    return null;
  }
}

/** Lower-case, no punctuation, no trailing company words, for name duplicate checks. */
export function normName(name: string) {
  return name
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\b(the|inc|ltd|limited|corp|corporation|co|llc|lp)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function isHttpUrl(s: string) {
  return domainOf(s) !== null;
}

/** Free email hosts never identify a company. */
const FREE_MAIL = new Set(["gmail.com", "outlook.com", "hotmail.com", "yahoo.com", "icloud.com", "live.com", "shaw.ca", "telus.net"]);
export const companyDomainOfEmail = (email: string | null | undefined) => {
  const d = email?.split("@")[1]?.toLowerCase().trim();
  return d && !FREE_MAIL.has(d) ? d : null;
};

/** What Grok must return for each prospect (validated again here; the JSON schema sent to xAI mirrors it). */
/** Lenient field types: over-long text is cut and long lists are trimmed instead of failing the whole answer. */
const text = (max: number) => z.string().transform((v) => v.trim().slice(0, max));
const optText = (max: number) => z.string().nullish().transform((v) => (v == null ? null : v.trim().slice(0, max) || null));
const list = <T extends z.ZodType>(item: T, max: number) =>
  z.array(z.unknown()).nullish().transform((a) => (a ?? []).flatMap((x) => { const r = item.safeParse(x); return r.success ? [r.data as z.output<T>] : []; }).slice(0, max));

export const contactSchema = z.object({
  name: optText(120),
  role: optText(120),
  email: optText(200),
  phone: optText(40),
  source_url: text(2000),
});

export const PROPERTY_TYPES = [
  "property_management",
  "retail_plaza",
  "industrial_park",
  "new_build",
  "public_tender",
  "medical_office",
  "other_commercial",
] as const;

export const PROPERTY_TYPE_LABEL: Record<(typeof PROPERTY_TYPES)[number], string> = {
  property_management: "Property management",
  retail_plaza: "Retail plaza",
  industrial_park: "Industrial park",
  new_build: "New building",
  public_tender: "Public tender",
  medical_office: "Medical / office",
  other_commercial: "Other commercial",
};

export const prospectSchema = z.object({
  name: text(200).pipe(z.string().min(1)),
  property_type: z.enum(PROPERTY_TYPES).catch("other_commercial"),
  organisation: optText(200),
  address: optText(300),
  city: optText(120),
  website: optText(2000),
  size_note: optText(300),
  signals: list(text(300), 8),
  fit_score: z.coerce.number().catch(0),
  fit_reasons: list(text(300), 6),
  contacts: list(contactSchema, 5),
  sources: list(text(2000), 10),
});
/** The answer: prospects that fail validation are dropped one by one (counted as invalid), never the whole run. */
export const answerSchema = z.object({ prospects: z.array(z.unknown()).max(60) }).transform(({ prospects }) => {
  const ok: Prospect[] = [];
  let invalid = 0;
  for (const x of prospects) {
    const r = prospectSchema.safeParse(x);
    if (r.success) ok.push(r.data);
    else invalid++;
  }
  return { prospects: ok, invalid };
});
export type Prospect = z.infer<typeof prospectSchema>;

export type Known = {
  domains: Set<string>;         // accounts, earlier findings, contacts' company domains
  names: Set<string>;           // normName of accounts and earlier findings
  customerDomains: Set<string>; // existing customers
  customerNames: Set<string>;
  blockedEmails: Set<string>;   // do-not-contact / opted out (lower-case)
};

export type Screened = {
  keep: (Prospect & { domain: string | null })[];
  removed: { duplicates: number; customers: number; noSource: number };
};

/**
 * Drop prospects that have no valid source, are customers or do-not-contacts, or are already known
 * (also within the same answer). Contacts lose any field that has no source, and blocked emails are removed.
 */
export function screenProspects(prospects: Prospect[], known: Known): Screened {
  const keep: Screened["keep"] = [];
  const removed = { duplicates: 0, customers: 0, noSource: 0 };
  const seenDomains = new Set<string>();
  const seenNames = new Set<string>();

  for (const p of prospects) {
    const sources = [...new Set(p.sources.filter(isHttpUrl))];
    if (!sources.length) { removed.noSource++; continue; }

    const domain = domainOf(p.website);
    const name = normName(p.name);
    const org = p.organisation ? normName(p.organisation) : null;

    if ((domain && known.customerDomains.has(domain)) || known.customerNames.has(name) || (org && known.customerNames.has(org))) {
      removed.customers++;
      continue;
    }
    if ((domain && (known.domains.has(domain) || seenDomains.has(domain))) || known.names.has(name) || seenNames.has(name)) {
      removed.duplicates++;
      continue;
    }

    const contacts = p.contacts
      .filter((c) => isHttpUrl(c.source_url))
      .map((c) => ({ ...c, email: c.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.email) ? c.email.toLowerCase() : null }))
      .filter((c) => !(c.email && known.blockedEmails.has(c.email)))
      .filter((c) => c.name || c.role || c.email || c.phone);

    if (domain) seenDomains.add(domain);
    seenNames.add(name);
    keep.push({
      ...p,
      sources,
      contacts,
      domain,
      fit_score: Math.max(0, Math.min(100, Math.round(Number.isFinite(p.fit_score) ? p.fit_score : 0))),
    });
  }
  keep.sort((a, b) => b.fit_score - a.fit_score);
  return { keep, removed };
}

/** xAI reports cost in "USD ticks": 10^10 ticks = US$1. */
export const ticksToUsd = (ticks: unknown) => (typeof ticks === "number" && Number.isFinite(ticks) ? ticks / 1e10 : null);

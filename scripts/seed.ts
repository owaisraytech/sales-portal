/**
 * Demo seed: test logins, example bots (through the real ingest function), the Excel
 * snapshot from the offline demo, and fictional sales leads (REQ-OUT-3).
 *
 *   npx supabase db reset   # schema + static config
 *   npm run seed            # this script (reads .env.local)
 *
 * Every client-facing value comes from the offline demo / handoff. Roles of the named
 * team members are an assumption until the client confirms them (open question 7).
 */
import { config } from "dotenv";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { edmontonIso } from "../src/lib/format";

config({ path: ".env.local" });

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const password = process.env.SEED_PASSWORD;
if (!url || !serviceKey || !password) {
  console.error("Set NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and SEED_PASSWORD in .env.local");
  process.exit(1);
}
if (!/127\.0\.0\.1|localhost/.test(url) && process.env.ALLOW_REMOTE_SEED !== "1") {
  console.error(`Refusing to seed a non-local project (${url}). Set ALLOW_REMOTE_SEED=1 for staging.`);
  process.exit(1);
}

const db: SupabaseClient = createClient(url, serviceKey, { auth: { persistSession: false } });

/* eslint-disable @typescript-eslint/no-explicit-any -- untyped seed rows */
function must(res: { data: any; error: { message: string } | null }, what: string): any {
  if (res.error) throw new Error(`${what}: ${res.error.message}`);
  return res.data;
}

/** "08:05" today (or on `date`) in Edmonton as an ISO string with offset. */
function edmonton(time: string, date?: string) {
  return edmontonIso(time, date); // offset from the tz database, not hard-coded
}

async function main() {
  const businesses = must(await db.from("businesses").select("id, slug, name"), "businesses");
  const biz = Object.fromEntries(businesses.map((b: any) => [b.slug, b.id])) as Record<"gdb" | "elc", string>;
  if (!biz.gdb || !biz.elc) throw new Error("Run `npx supabase db reset` first (businesses missing).");

  // ---------------------------------------------------------------- users
  type U = { email: string; name: string; seeRevenue?: boolean; access: [string, "owner" | "manager" | "employee", boolean][] };
  const users: U[] = [
    { email: "owner@gdb.test", name: "Owner", seeRevenue: true, access: [[biz.gdb, "owner", true], [biz.elc, "owner", true]] },
    { email: "sheena@gdb.test", name: "Sheena", access: [[biz.gdb, "employee", true]] },
    { email: "keith@gdb.test", name: "Keith", access: [[biz.gdb, "employee", true], [biz.elc, "employee", true]] },
    { email: "lucas@gdb.test", name: "Lucas", access: [[biz.gdb, "employee", false]] },
    { email: "tyler@gdb.test", name: "Tyler", access: [[biz.gdb, "employee", false]] },
    { email: "manager.elc@gdb.test", name: "Supply Centre Manager", access: [[biz.elc, "manager", true]] },
  ];

  const existing = must(await db.auth.admin.listUsers({ perPage: 200 }), "listUsers").users;
  const ids: Record<string, string> = {};
  for (const u of users) {
    let id = existing.find((x: any) => x.email === u.email)?.id;
    if (!id) {
      const created = await db.auth.admin.createUser({
        email: u.email,
        password,
        email_confirm: true,
        user_metadata: { full_name: u.name },
      });
      if (created.error) throw created.error;
      id = created.data.user.id;
    }
    ids[u.name] = id;
    must(await db.from("profiles").upsert({ id, full_name: u.name, email: u.email, see_revenue: !!u.seeRevenue }), "profile");
    for (const [business_id, role, can_view_ops] of u.access) {
      must(await db.from("memberships").upsert({ user_id: id, business_id, role, can_view_ops }), "membership");
    }
  }
  console.log(`✓ ${users.length} test users (password from SEED_PASSWORD)`);

  // ---------------------------------------------------------------- Excel snapshot (snow + billing)
  await seedSnapshot(biz.gdb);

  // ---------------------------------------------------------------- example bots (offline demo)
  type Ev = { t: string; status: string; summary: string; next?: string; date?: string; extra?: Record<string, unknown> };
  type ExampleBot = {
    publicId: string; name: string; template: string; business: string; owner: string; shared?: string[];
    taskRef: string; title: string; events: Ev[]; overdue?: boolean;
  };
  const examples: ExampleBot[] = [
    {
      publicId: "bot_snow_01", name: "Snowbot", template: "snowbot", business: biz.gdb, owner: "Keith", shared: ["Lucas", "Tyler"],
      taskRef: "SNOW-2026-12-01", title: "Dec 1 route checklist",
      events: [
        { t: "08:05", date: "2026-12-01", status: "in_progress", summary: "Read the Dec 1 route checklist." },
        { t: "08:12", date: "2026-12-01", status: "in_progress", summary: "Grouped eight flagged rows into four reports." },
        {
          t: "08:14", date: "2026-12-01", status: "review",
          summary: "Four reports lack photos. Elmora #374 also needs a service type.",
          next: "Keith to check the four reports with the crews.",
          extra: {
            workflow: "snow_check_v1",
            exceptions: [
              { report_no: "#383", site: "Pine Creek", issue: "No photos", crew: "Azad", equipment: "Kubota South" },
              { report_no: "#377", site: "Edison West", issue: "No photos", crew: "Ron", equipment: "Kubota West" },
              { report_no: "#388", site: "Neuhaven", issue: "No photos", crew: "Ron", equipment: "Kubota West" },
              { report_no: "#374", site: "Elmora", issue: "No photos; Service blank in app", crew: "Ron", equipment: "Kubota West" },
            ],
          },
        },
      ],
    },
    {
      publicId: "bot_bill_01", name: "Billing bot", template: "billing", business: biz.gdb, owner: "Sheena",
      taskRef: "BILL-2026-10", title: "October extras",
      events: [
        { t: "08:30", status: "in_progress", summary: "Checked October extras separately from monthly contracts." },
        { t: "08:34", status: "in_progress", summary: "Verified Carriage Lanes extras of $2,162." },
        {
          t: "08:36", status: "blocked", summary: "Three property totals returned #VALUE!. Held those rows for review.",
          next: "Check the October formula on Holsome Place and two other tabs.",
        },
      ],
    },
    {
      publicId: "bot_sales_01", name: "Sales assistant", template: "sales", business: biz.gdb, owner: "Sheena",
      taskRef: "SALES-DORMANT", title: "Dormant lead check",
      events: [
        { t: "09:02", status: "in_progress", summary: "Checked the sample pipeline for dormant leads." },
        { t: "09:07", status: "completed", summary: "Prepared a Riverbend follow-up for approval. No email sent.", next: "Review the draft before outreach." },
      ],
    },
    {
      publicId: "bot_bot_01", name: "Quote follow-up", template: "custom", business: biz.elc, owner: "Keith",
      taskRef: "QUOTES", title: "Supply centre quote queue", overdue: true,
      events: [
        { t: "08:45", status: "in_progress", summary: "Checked the supply centre quote queue." },
        { t: "09:30", status: "in_progress", summary: "A contractor’s mulch quote has no follow-up logged.", next: "Check whether the contractor received the quote." },
      ],
    },
    {
      publicId: "bot_bot_02", name: "Subcontractor reports", template: "custom", business: biz.gdb, owner: "Lucas",
      taskRef: "SUBREPORTS", title: "Subcontractor reports",
      events: [
        { t: "09:30", status: "in_progress", summary: "Six subcontractor reports queued." },
        { t: "09:51", status: "in_progress", summary: "Four reports entered in GDB Workspace. Two waiting for validation.", next: "Verify the final two entries." },
      ],
    },
  ];

  const templates = must(await db.from("bot_templates").select("key, workflow_key"), "templates");
  for (const ex of examples) {
    const existingBot = must(await db.from("bots").select("id").eq("public_id", ex.publicId).maybeSingle(), "bot lookup");
    if (existingBot) continue;
    const bot = must(
      await db
        .from("bots")
        .insert({
          public_id: ex.publicId,
          name: ex.name,
          template: ex.template,
          business_id: ex.business,
          owner_id: ids[ex.owner],
          workflow_key: templates.find((t: any) => t.key === ex.template)?.workflow_key ?? null,
          schedule: { times: ["10:00", "16:00"] },
          method: "example",
          state: "live",
          test_event_at: new Date().toISOString(),
        })
        .select("id")
        .single(),
      "bot insert",
    );
    for (const m of ex.shared ?? []) must(await db.from("bot_members").insert({ bot_id: bot.id, user_id: ids[m] }), "bot member");
    let n = 0;
    for (const e of ex.events) {
      const res = await db.rpc("ingest_event", {
        p_bot_id: bot.id,
        p_event: {
          event_id: `${ex.publicId}-seed-${++n}`,
          task_ref: ex.taskRef,
          task_title: ex.title,
          status: e.status,
          occurred_at: edmonton(e.t, e.date),
          summary: e.summary,
          ...(e.next ? { next_action: e.next } : {}),
          ...(e.extra ?? {}),
        },
        p_is_test: false,
        p_origin: "example",
        p_actor: null,
      });
      if (res.error || res.data?.error) throw new Error(`ingest ${ex.name}: ${res.error?.message ?? res.data?.message}`);
    }
    if (ex.overdue) {
      // Demo state: scheduled update missing (the stale rule only runs for webhook bots).
      must(await db.from("bots").update({ overdue_since: edmonton("10:00") }).eq("id", bot.id), "overdue");
      await db.rpc("ingest_event", {
        p_bot_id: bot.id,
        p_event: {
          event_id: `${ex.publicId}-seed-missing`,
          status: "heartbeat",
          occurred_at: edmonton("10:15"),
          summary: "Scheduled update missing. Work status unknown.",
        },
        p_is_test: false,
        p_origin: "system",
        p_actor: null,
      });
      must(await db.from("bots").update({ overdue_since: edmonton("10:00"), last_seen_at: edmonton("09:30") }).eq("id", bot.id), "overdue");
    }
  }
  console.log(`✓ ${examples.length} example bots with events`);

  await seedSales(biz.gdb, ids);
  console.log("Done. Log in at http://localhost:3000 with owner@gdb.test (see README for all test logins).");
}

// ------------------------------------------------------------------ snapshot
// From the offline demo's embedded Excel snapshot: [property, month column (4 = Oct, 6 = Nov), workbook total, lines].
type Line = [item: string, qty: number, rate: number, amount: number];
const BILLS: [string, number, number | "#VALUE!", Line[]][] = [
  ["Carriage Lanes", 4, 2162, [["Icemelt", 1510, 1.2, 1812], ["Sand Box Refill", 5, 70, 350]]],
  ["Carriage Lanes", 6, 720, [["Icemelt", 600, 1.2, 720]]],
  ["Edison 50", 4, 373.75, [["Icemelt", 325, 1.15, 373.75]]],
  ["Edison 50", 6, 46, [["Icemelt", 40, 1.15, 46]]],
  ["Edison in the Park", 4, 45.54, [["Icemelt", 39.6, 1.15, 45.54]]],
  ["Edison West", 4, 713, [["Icemelt", 620, 1.15, 713]]],
  ["Edison West", 6, 253, [["Icemelt", 220, 1.15, 253]]],
  ["Elmora", 4, 805, [["Icemelt", 700, 1.15, 805]]],
  ["Elmora", 6, 230, [["Icemelt", 200, 1.15, 230]]],
  ["Esprit Living", 4, 143.75, [["Icemelt", 125, 1.15, 143.75]]],
  ["Garneau Mews", 4, 460, [["Icemelt", 400, 1.15, 460]]],
  ["Grandin Court", 4, 12.673, [["Icemelt", 11.02, 1.15, 12.673]]],
  ["Holsome Place", 4, "#VALUE!", [["Icemelt", 300, 1.15, 345]]],
  ["Holsome Place", 6, "#VALUE!", [["Icemelt", 360, 1.15, 414]]],
  ["Lake Summerside", 4, 1063.75, [["Icemelt", 925, 1.15, 1063.75]]],
  ["Lake Summerside", 6, 736, [["Icemelt", 640, 1.15, 736]]],
  ["Maxx Urban Condos", 4, 25.3575, [["Icemelt", 22.05, 1.15, 25.3575]]],
  ["Midtown", 4, 101.407, [["Icemelt", 88.18, 1.15, 101.407]]],
  ["Oakville Manor", 4, 140, [["Sand Box Refill", 2, 70, 140]]],
  ["Sora 1,2,3", 4, 752.5, [["Icemelt", 350, 1.15, 402.5], ["Sand Box Refill", 5, 70, 350]]],
  ["Sora 1,2,3", 6, 138, [["Icemelt", 120, 1.15, 138]]],
  ["Tamarack Gardens", 4, 242.65, [["Icemelt", 211, 1.15, 242.65]]],
  ["Tamarack Gardens", 6, 92, [["Icemelt", 80, 1.15, 92]]],
  ["Tamarack Manor", 4, 156.4, [["Icemelt", 136, 1.15, 156.4]]],
  ["Tamarack Manor", 6, 92, [["Icemelt", 80, 1.15, 92]]],
  ["Terrace of Griesbach", 4, 172.5, [["Icemelt", 150, 1.15, 172.5]]],
  ["Terrace of Griesbach 4321 Veter", 4, "#VALUE!", []],
  ["Terrace of Griesbach 4321 Veter", 6, "#VALUE!", []],
  ["The Metropol", 4, 25.3575, [["Icemelt", 22.05, 1.15, 25.3575]]],
  ["The Summit on Terwillegar", 4, "#VALUE!", [["Icemelt", 250, 1.15, 287.5], ["Sand Box Rental", 1, 150, 150], ["Sand Box Refill", 5, 70, 350]]],
  ["The Summit on Terwillegar", 6, "#VALUE!", [["Icemelt", 160, 1.15, 184]]],
  ["University Place", 6, 34.5, [["Icemelt", 30, 1.15, 34.5]]],
  ["West Hermitage Place", 4, 22.77, [["Icemelt", 19.8, 1.15, 22.77]]],
];

async function seedSnapshot(gdb: string) {
  const already = must(await db.from("import_batches").select("id").eq("kind", "snapshot").limit(1), "batch check");
  if (already.length) return;

  const batch = must(
    await db
      .from("import_batches")
      .insert({ business_id: gdb, kind: "snapshot", file_name: "GDB-Command-Center.html (embedded Excel snapshot)", row_count: 8 })
      .select("id")
      .single(),
    "batch",
  );

  const names = [...new Set([...BILLS.map((b) => b[0]), "Pine Creek", "Neuhaven"])];
  const props = must(
    await db
      .from("properties")
      .upsert(names.map((name) => ({ business_id: gdb, name, workbook_ref: "Winter workbook" })), { onConflict: "business_id,name" })
      .select("id, name"),
    "properties",
  );
  const pid = Object.fromEntries(props.map((p: any) => [p.name, p.id]));

  for (const [name, col, total, lines] of BILLS) {
    const isErr = typeof total !== "number";
    const month = must(
      await db
        .from("billing_months")
        .insert({
          business_id: gdb,
          property_id: pid[name],
          batch_id: batch.id,
          period: col === 4 ? "2026-10-01" : "2026-11-01",
          workbook_total: isErr ? null : total,
          formula_error: isErr ? total : null,
          source_cell: `${name} / ${col === 4 ? "E19" : "G19"}`,
          review_status: isErr ? "held" : "pending",
        })
        .select("id")
        .single(),
      "billing month",
    );
    if (lines.length) {
      must(
        await db.from("billing_lines").insert(
          lines.map(([item, qty, rate, amount], i) => ({ billing_month_id: month.id, item, qty, rate, amount, charge_type: "extra", line_order: i })),
        ),
        "billing lines",
      );
    }
  }

  // Dec 1 route checklist: 8 flagged rows → 4 reports (REQ-SNOW-2). Source rows are not in the snapshot.
  const reports = [
    ["#383", "Pine Creek", ["No photos"], "Azad", "Kubota South"],
    ["#377", "Edison West", ["No photos"], "Ron", "Kubota West"],
    ["#388", "Neuhaven", ["No photos"], "Ron", "Kubota West"],
    ["#374", "Elmora", ["No photos", "Service blank in app"], "Ron", "Kubota West"],
  ] as const;
  must(
    await db.from("snow_reports").insert(
      reports.map(([report_no, site, issues, crew, equipment]) => ({
        business_id: gdb,
        property_id: pid[site],
        batch_id: batch.id,
        site,
        report_no,
        service_date: "2026-12-01",
        crew,
        equipment,
        issues: [...issues],
        source_row: "Dec 1 route checklist (snapshot)",
      })),
    ),
    "snow reports",
  );

  const oct = BILLS.filter((b) => b[1] === 4 && typeof b[2] === "number").reduce((s, b) => s + (b[2] as number), 0);
  console.log(`✓ Excel snapshot: ${props.length} properties, October extras (excl. errors) = $${oct.toFixed(2)}`);
}

// ------------------------------------------------------------------ fictional sales leads
async function seedSales(gdb: string, ids: Record<string, string>) {
  const already = must(await db.from("accounts").select("id").eq("business_id", gdb).limit(1), "accounts check");
  if (already.length) return;
  const salesBot = must(await db.from("bots").select("id").eq("public_id", "bot_sales_01").single(), "sales bot");

  const draft = (name: string) =>
    `Hi ${name} team,\n\nAre you reviewing snow clearing or grounds maintenance contracts for any Edmonton properties? GDB can walk the sites with you and prepare a quote. Would a short call next week work?\n\nTyler · GDB Landscaping`;

  const leads = [
    { name: "Aspen Grove Management", slug: "aspen-grove", dormant: false },
    { name: "Prairie Court Properties", slug: "prairie-court", dormant: false },
    { name: "Riverbend Condo Group", slug: "riverbend", dormant: true },
  ];
  for (const l of leads) {
    const account = must(
      await db.from("accounts").insert({ business_id: gdb, name: l.name, is_fictional: true }).select("id").single(),
      "account",
    );
    const contact = must(
      await db
        .from("contacts")
        .insert({ account_id: account.id, full_name: `${l.name} team`, email: `${l.slug}@test-inbox.gdb.test`, consent_basis: "implied" })
        .select("id")
        .single(),
      "contact",
    );
    const last = l.dormant ? new Date(Date.now() - 95 * 86400_000).toISOString() : new Date().toISOString();
    const lead = must(
      await db
        .from("leads")
        .insert({
          business_id: gdb,
          account_id: account.id,
          contact_id: contact.id,
          owner_id: ids.Tyler,
          owner_bot_id: salesBot.id,
          source: "Fictional demo lead",
          service: "both",
          stage: l.dormant ? "contacted" : "new_lead",
          flags: l.dormant ? ["dormant"] : [],
          last_activity_at: last,
          stage_changed_at: last,
          created_at: last,
        })
        .select("id")
        .single(),
      "lead",
    );
    must(await db.from("lead_values").insert({ lead_id: lead.id, business_id: gdb, estimated_value: null }), "lead value");
    must(
      await db.from("approvals").insert({
        business_id: gdb,
        item_type: l.dormant ? "reactivation" : "outreach_draft",
        lead_id: lead.id,
        contact_id: contact.id,
        requested_by_bot: salesBot.id,
        subject: l.dormant ? "Revisit a site walkthrough this year?" : "Snow clearing and grounds maintenance",
        content: l.dormant
          ? "Hi Riverbend team, we spoke about grounds maintenance last season. Would you like to revisit a site walkthrough for this year?\n\nTyler · GDB Landscaping"
          : draft(l.name),
      }),
      "approval",
    );
    must(
      await db.from("activities").insert({
        lead_id: lead.id,
        type: "draft_created",
        actor_bot: salesBot.id,
        summary: l.dormant ? "Reactivation draft prepared for approval (90 days dormant)." : "First outreach draft prepared for approval.",
      }),
      "activity",
    );
  }
  console.log(`✓ ${leads.length} fictional leads with drafts waiting for approval`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

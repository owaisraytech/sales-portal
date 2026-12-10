"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";

/** New lead with dedupe, existing-customer and do-not-contact checks on the server (REQ-SALES-2). */
export function NewLead({ businesses }: { businesses: { id: string; name: string }[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!open) {
    return (
      <section className="panel">
        <h2 className="font-bold">Add a lead</h2>
        <p className="muted mb-3">Commercial property managers and developers. Existing customers and duplicates are refused.</p>
        <button className="btn" onClick={() => setOpen(true)}>＋ New lead</button>
      </section>
    );
  }

  return (
    <form
      className="panel"
      action={async (f) => {
        setBusy(true);
        setError(null);
        const num = (k: string) => (f.get(k) ? Number(f.get(k)) : undefined);
        const res = await fetch("/api/leads", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            business_id: f.get("business_id"),
            company: f.get("company"),
            contact_name: f.get("contact_name") || undefined,
            email: f.get("email"),
            consent_basis: f.get("consent_basis"),
            service: f.get("service") || undefined,
            properties_count: num("properties_count"),
            estimated_value: num("estimated_value"),
          }),
        });
        const json = await res.json().catch(() => ({}));
        setBusy(false);
        if (!res.ok) return setError(json.message ?? "Could not create the lead");
        router.push(`/sales/leads/${json.id}`);
      }}
    >
      <h2 className="mb-3 font-bold">New lead</h2>
      <select name="business_id" className="input mb-2">{businesses.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
      <input name="company" className="input mb-2" required minLength={2} placeholder="Management company / developer" />
      <input name="contact_name" className="input mb-2" placeholder="Contact name" />
      <input name="email" type="email" className="input mb-2" required placeholder="contact@company.com (test inbox until go-live)" />
      <select name="consent_basis" className="input mb-2" defaultValue="none">
        <option value="none">CASL consent basis: not recorded</option>
        <option value="implied">Implied (e.g. published business address, existing relationship)</option>
        <option value="express">Express (opted in)</option>
      </select>
      <div className="mb-2 grid grid-cols-3 gap-2">
        <select name="service" className="input"><option value="">Service</option><option value="maintenance">Maintenance</option><option value="snow">Snow</option><option value="both">Both</option></select>
        <input name="properties_count" type="number" min={0} className="input" placeholder="Properties" />
        <input name="estimated_value" type="number" min={0} className="input" placeholder="Est. value" />
      </div>
      {error && <p className="mb-2 text-sm text-red-ink">{error}</p>}
      <div className="flex gap-2">
        <button className="btn-primary" disabled={busy}>Create lead</button>
        <button type="button" className="btn" onClick={() => setOpen(false)}>Cancel</button>
      </div>
    </form>
  );
}

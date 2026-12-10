import Link from "next/link";
import { requireOwner, loadAdminOptions, SCHEDULES } from "@/lib/data/admin";
import { PageHead } from "@/components/ui";
import { AddBotWizard } from "./wizard";

export default async function NewBot() {
  const ctx = await requireOwner();
  const options = await loadAdminOptions(ctx);
  return (
    <div>
      <PageHead eyebrow="Admin / Add bot" title="Add a reporting bot">
        <Link className="btn" href="/admin/bots">← Bots</Link>
      </PageHead>
      <p className="muted mt-1">
        The bot reports task status, outcome and next action only. A bot cannot go Live until its test update has arrived under the right owner.
      </p>
      <AddBotWizard options={options} schedules={SCHEDULES} />
    </div>
  );
}

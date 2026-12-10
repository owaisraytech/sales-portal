import { redirect } from "next/navigation";
import { requireCtx } from "@/lib/auth";

export default async function Home() {
  await requireCtx();
  // Everyone starts on Home; what it lists is limited to what each person can see (RLS).
  redirect("/dashboard");
}

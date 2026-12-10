"use client";
import { useActionState } from "react";
import { signIn } from "./actions";

export function LoginForm({ next }: { next: string }) {
  const [state, action, pending] = useActionState(signIn, undefined);
  return (
    <form action={action}>
      <input type="hidden" name="next" value={next} />
      <label className="label">
        Email
        <input className="input mt-1" name="email" type="email" autoComplete="email" required />
      </label>
      <label className="label">
        Password
        <input className="input mt-1" name="password" type="password" autoComplete="current-password" required />
      </label>
      {state?.error && <p className="mb-3 text-sm text-red-ink">{state.error}</p>}
      <button className="btn-primary w-full" disabled={pending}>
        {pending ? "Signing in…" : "Sign in"}
      </button>
    </form>
  );
}

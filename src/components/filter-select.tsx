"use client";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

/** A <select> that writes its value into one search param (server pages re-render). */
export function FilterSelect({
  param,
  options,
  value,
  label,
  reset = [],
}: {
  param: string;
  options: { value: string; label: string }[];
  value: string;
  label: string;
  reset?: string[];
}) {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  return (
    <select
      aria-label={label}
      className="input w-auto py-1.5"
      value={value}
      onChange={(e) => {
        const next = new URLSearchParams(params.toString());
        if (e.target.value) next.set(param, e.target.value);
        else next.delete(param);
        reset.forEach((r) => next.delete(r));
        router.push(`${path}?${next.toString()}`);
      }}
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

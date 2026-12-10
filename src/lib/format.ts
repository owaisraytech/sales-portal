/** Display helpers. Stored times are UTC; everything is shown in Edmonton time (REQ-ARCH-4). */

export const TZ = "America/Edmonton";

export function fmtTime(iso: string | null | undefined) {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false }).format(
    new Date(iso),
  );
}

export function fmtDateTime(iso: string | null | undefined) {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ,
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(iso));
}

export function fmtDate(iso: string | null | undefined) {
  if (!iso) return "—";
  // Plain dates (YYYY-MM-DD) are calendar dates, not instants: format without shifting zones.
  const d = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(iso + "T12:00:00Z") : new Date(iso);
  return new Intl.DateTimeFormat("en-CA", { timeZone: /^\d{4}-\d{2}-\d{2}$/.test(iso) ? "UTC" : TZ, month: "short", day: "numeric", year: "numeric" }).format(d);
}

export function fmtRelative(iso: string | null | undefined, now = Date.now()) {
  if (!iso) return "never";
  const s = Math.round((now - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
}

export function money(n: number | string | null | undefined) {
  if (n === null || n === undefined || n === "") return "—";
  return Number(n).toLocaleString("en-CA", { style: "currency", currency: "CAD" });
}

/** Today's date in Edmonton as YYYY-MM-DD. */
export function edmontonToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(
    new Date(),
  );
}

/**
 * Edmonton wall-clock time on a date → ISO string with the correct UTC offset for that date,
 * taken from the time-zone database (Alberta's offset rules have changed; never hard-code -07:00).
 * date: YYYY-MM-DD (default: today in Edmonton); time: HH:MM or HH:MM:SS.
 */
export function edmontonIso(time: string, date = edmontonToday()) {
  const hms = time.length === 5 ? `${time}:00` : time;
  const noonUtc = new Date(`${date}T12:00:00Z`);
  const name = new Intl.DateTimeFormat("en-US", { timeZone: TZ, timeZoneName: "longOffset" })
    .formatToParts(noonUtc)
    .find((p) => p.type === "timeZoneName")?.value; // "GMT-06:00"
  const offset = name && name !== "GMT" ? name.slice(3) : "+00:00";
  return `${date}T${hms}${offset}`;
}

/** "10:00" → "10 AM"; "16:30" → "4:30 PM" */
export function fmtSlot(hhmm: string) {
  const [h, m] = hhmm.split(":").map(Number);
  const suffix = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  if (h === 12 && m === 0) return "noon";
  return m ? `${h12}:${String(m).padStart(2, "0")} ${suffix}` : `${h12} ${suffix}`;
}

export function scheduleLabel(schedule: { times?: string[]; label?: string } | null | undefined) {
  if (!schedule) return "—";
  if (schedule.times && schedule.times.length) {
    const parts = schedule.times.map(fmtSlot);
    return parts.length === 1 ? parts[0] : parts.slice(0, -1).join(", ") + " and " + parts.at(-1);
  }
  return schedule.label ?? "On each update";
}

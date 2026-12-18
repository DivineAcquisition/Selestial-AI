/** Words for figures, written by code. Rounding happens here, once, for presentation only. */

export function usd(cents: number): string {
  const sign = cents < 0 ? "−" : "";
  const abs = Math.abs(cents);
  const whole = abs % 100 === 0;
  return `${sign}$${(whole ? abs / 100 : abs / 100).toLocaleString("en-US", { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2 })}`;
}

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;
}

/** "32.0%" from a share; an em dash when there is no denominator. */
export function percent(share: number | null, digits = 1): string {
  return share === null ? "—" : `${(share * 100).toFixed(digits)}%`;
}

export function hours(minutes: number): string {
  const h = minutes / 60;
  return `${Number.isInteger(h) ? h.toLocaleString("en-US") : h.toLocaleString("en-US", { maximumFractionDigits: 1 })} h`;
}

export function dayWords(day: string): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" });
}

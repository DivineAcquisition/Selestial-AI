/**
 * Reading what someone types into a calculator, and writing money back. Money goes straight to whole cents, never through a
 * fraction of a dollar. Runs in the browser and sends nothing.
 */
export type Kind = "count" | "hours" | "minutes" | "money" | "percent" | "area";
export type Spec = { label: string; hint: string; kind: Kind; min: number; max: number; optional?: boolean };

export const dollars = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const shortDollars = (cents: number) => (cents % 100 === 0 ? `$${(cents / 100).toLocaleString("en-US")}` : dollars(cents));
export const plainHours = (value: number) => (Math.round(value * 100) / 100).toLocaleString("en-US");

/** "$1,250.50" as 125050. Null when it isn't an amount of money. */
export function centsFrom(text: string): number | null {
  const match = /^\$?\s*(\d{1,3}(?:,\d{3})+|\d{1,7})?(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (!match || (match[1] === undefined && match[2] === undefined)) return null;
  return Number((match[1] ?? "0").replace(/,/g, "")) * 100 + Number((match[2] ?? "0").padEnd(2, "0"));
}

function numberFrom(text: string): number | null {
  const clean = text.trim().replace(/%$/, "").trim();
  return /^(\d{1,3}(,\d{3})+|\d{1,7})(\.\d{1,2})?$|^\.\d{1,2}$/.test(clean) ? Number(clean.replace(/,/g, "")) : null;
}

/** One box, read. `value` is cents for money. An error is a sentence that says what to type. */
export function readSpec(spec: Spec, text: string): { value: number | null; error: string | null } {
  const { kind, min, max, optional } = spec;
  if (!text.trim()) return optional ? { value: null, error: null } : { value: null, error: min > 0 ? "Fill this in." : "Fill this in. Type 0 if it costs you nothing." };
  const value = kind === "money" ? centsFrom(text) : numberFrom(text);
  if (value === null) return { value: null, error: kind === "money" ? "Type an amount, like 25 or 25.50." : "Type a number, like 2 or 2.5." };
  if ((kind === "count" || kind === "area") && !Number.isInteger(value)) return { value: null, error: "Type a whole number." };
  const limit = (at: number) => (kind === "money" ? shortDollars(at) : kind === "percent" ? `${at}%` : at.toLocaleString("en-US"));
  if (value < min || value > max) return { value: null, error: `Type something from ${limit(min)} to ${limit(max)}.` };
  return { value, error: null };
}

/** Every box at once: its values, what's wrong, and whether everything that's needed is there. */
export function readForm<F extends string>(fields: Record<F, Spec>, form: Record<F, string>) {
  const errors: Partial<Record<F, string>> = {};
  const at = {} as Record<F, number | null>;
  let ready = true;
  for (const field of Object.keys(fields) as F[]) {
    const read = readSpec(fields[field], form[field]);
    if (read.error) errors[field] = read.error;
    at[field] = read.value;
    if (read.value === null && !fields[field].optional) ready = false;
  }
  return { at, errors, ready };
}

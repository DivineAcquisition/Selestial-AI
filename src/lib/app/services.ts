/**
 * Services, as the screens know it: its routes, the pages and windows of one service, and small helpers
 * for reading money people type. The record and every rule live in convex/lib/services.
 */

export const SERVICES_ROOT = "/app/services";

export const servicePath = (serviceId: string) => `${SERVICES_ROOT}/${serviceId}`;
export const changePath = (changeId: string) => `${SERVICES_ROOT}/changes/${changeId}`;
export const briefPath = (briefId: string) => `${SERVICES_ROOT}/research/${briefId}`;
export const importPath = (importId: string) => `${SERVICES_ROOT}/imports/${importId}`;
export const REVIEW_ALL_PATH = `${SERVICES_ROOT}/review`;

/**
 * The parts of one service, each a page of its own under it (`?part=`). `when` is when the price changes, reached from Price;
 * `guests` is only for a short-term rental; `finish` is what a draft still needs.
 */
export const PARTS = ["price", "when", "included", "extras", "team", "booking", "guests", "own", "costs", "history", "finish"] as const;
export type PartId = (typeof PARTS)[number];
/** The windows that open over a service (`?open=`). */
export const WINDOWS = ["review", "assistant", "words", "customers", "method", "back", "stop", "restore", "own", "conflict"] as const;
export type WindowId = (typeof WINDOWS)[number];
export const partPath = (serviceId: string, part?: PartId | null, open?: WindowId | null) => {
  const query = [part ? `part=${part}` : null, open ? `open=${open}` : null].filter(Boolean).join("&");
  return `${servicePath(serviceId)}${query ? `?${query}` : ""}`;
};

/** Where a check's field is edited: the page of the service it is on, and the window over it when it has one. */
export function placeOf(field: string | null | undefined): { part: PartId; open?: WindowId } | null {
  const f = field ?? "";
  if (f === "name" || f === "summary" || f === "basics" || f === "category" || f === "visitWord") return { part: "included", open: "words" };
  if (f === "scope" || f.startsWith("included") || f.startsWith("excluded")) return { part: "included" };
  if (f.startsWith("addOns") || f === "extras") return { part: "extras" };
  if (f.startsWith("modifiers")) return { part: "when" };
  if (f.startsWith("pricing")) return { part: "price" };
  if (f.startsWith("team") || f.startsWith("requirements")) return { part: "team" };
  if (f.startsWith("str")) return { part: "guests" };
  if (f.startsWith("questions") || f.startsWith("walkthrough")) return { part: "booking" };
  return null;
}

/** Older links: `#price`, `#service` and `#booking` were sections of one long page, `?panel=` a panel beside it and `?finish=1` a pop-up. */
export function olderPlace(hash: string, params: { get: (key: string) => string | null }): { part?: PartId; open?: WindowId } | null {
  if (params.get("finish") === "1") return { part: "finish" };
  const panel = params.get("panel");
  if (panel === "review" || panel === "assistant") return { open: panel };
  if (panel === "preview") return { open: "customers" };
  const old: Record<string, PartId> = { price: "price", service: "included", booking: "booking" };
  const part = old[hash.replace(/^#/, "")];
  return part ? { part } : null;
}

/** "12.50", "$1,200" or "120" to cents, or null when it is not an amount. */
export function centsFrom(input: string): number | null {
  const cleaned = input.trim().replace(/^\$/, "").replace(/,/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const [whole, fraction = ""] = cleaned.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}

/** A rate per square foot or meter, to millicents: "0.085" is 8500. */
export function millicentsFrom(input: string): number | null {
  const cleaned = input.trim().replace(/^\$/, "").replace(/,/g, "");
  if (!/^\d+(\.\d{1,5})?$/.test(cleaned)) return null;
  const [whole, fraction = ""] = cleaned.split(".");
  return Number(whole) * 100_000 + Number(fraction.padEnd(5, "0"));
}

export const dollarsText = (cents: number) => (cents / 100).toFixed(2);
export const rateText = (millicents: number) => (millicents / 100_000).toFixed(5).replace(/0{1,3}$/, "");

/** A short id for a new list item: unique within the list it joins. */
export function newId(label: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  const stem = label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 36) || "item";
  let id = stem;
  for (let i = 2; used.has(id); i += 1) id = `${stem}-${i}`;
  return id;
}

/** Where a change is, in the words the pages use. */
export const CHANGE_STATE_WORDS: Record<string, { label: string; tone: "info" | "warning" | "success" | "outline" | "error" }> = {
  in_review: { label: "Waiting", tone: "info" },
  approved: { label: "Said yes", tone: "success" },
  scheduled: { label: "Coming up", tone: "info" },
  published: { label: "Live", tone: "success" },
  returned: { label: "Sent back", tone: "outline" },
  withdrawn: { label: "Taken back", tone: "outline" },
  superseded: { label: "Replaced", tone: "outline" },
};

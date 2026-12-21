/**
 * History-only import: past sales and visit records brought in as evidence, never as live work
 * (docs/learning/00-architecture.md, "Importing history").
 *
 * The guided migration (convex/migration.ts) turns rows into live customers, properties, visits and plans, and holds
 * them until the Owner releases them. History is different: an old quote, a reminder sent two years ago, a decision, a
 * payment. Writing those through live tables would enqueue reminders, open approvals, count toward this period's
 * totals or make a balance payable. So history rows go only to `historyRecords`, which no live handler, sweep, queue,
 * report or agent tool reads. Outcomes are rebuilt from them by pure functions here, never by replaying event handlers.
 *
 * Pure: reading a mapped CSV, normalizing values, the preview, identities, links and outcome reconstruction.
 *   - A mapping is explicit. Suggestions (HighLevel's export headers among them) are only suggestions a person
 *     confirms; no export is assumed to have a fixed shape.
 *   - Money is integer minor units with its currency. A value with no currency takes the import's currency.
 *   - Times keep their precision. A date with no time is stored as a local date ("date" precision), at the start of
 *     that day on the company's clock, and never shown or ordered as if it had a time.
 *   - Event time (when it happened) and ingestion time (when Selestial read it) are separate fields.
 *   - Identity is company, source, entity type and external id. The same external id at two companies, or from two
 *     sources, is two records.
 */
import { atLocalMinute, startOfDate } from "../time";

export const HISTORY_ENTITIES = ["opportunity", "quote", "follow_up", "quote_decision", "booking", "visit", "payment", "refund"] as const;
export type HistoryEntity = (typeof HISTORY_ENTITIES)[number];

export type FieldDef = { key: string; label: string; kind: "id" | "ref" | "time" | "money" | "text" | "number" | "choice"; required?: boolean; choices?: readonly string[] };

const id = (key: string, label: string, required = false): FieldDef => ({ key, label, kind: "id", required });
const ref = (key: string, label: string): FieldDef => ({ key, label, kind: "ref" });
const time = (key: string, label: string, required = false): FieldDef => ({ key, label, kind: "time", required });

export const DECISIONS = ["accepted", "declined", "expired"] as const;

/** The fields each entity reads. `eventAt` is when it happened; times that describe a plan are named for the plan. */
export const HISTORY_FIELDS: Record<HistoryEntity, FieldDef[]> = {
  opportunity: [id("externalId", "Opportunity or lead ID", true), ref("customerId", "Contact or customer ID"), time("eventAt", "Created", true), { key: "service", label: "Service asked about", kind: "text" }, { key: "channel", label: "Channel", kind: "text" }],
  quote: [id("externalId", "Quote ID", true), { key: "version", label: "Quote version or revision", kind: "number" }, ref("opportunityId", "Opportunity or lead ID"), ref("customerId", "Contact or customer ID"), time("eventAt", "Sent", true), time("expiresAt", "Valid until (planned)"), { key: "amount", label: "Quoted amount", kind: "money", required: true }, { key: "service", label: "Service", kind: "text" }],
  follow_up: [id("externalId", "Follow-up or message ID", true), ref("quoteId", "Quote ID"), ref("opportunityId", "Opportunity or lead ID"), time("eventAt", "Sent", true), { key: "channel", label: "Channel", kind: "text" }, { key: "status", label: "Delivery status", kind: "text" }],
  quote_decision: [id("externalId", "Decision ID", true), ref("quoteId", "Quote ID"), time("eventAt", "Decided", true), { key: "decision", label: "Decision", kind: "choice", required: true, choices: DECISIONS }],
  booking: [id("externalId", "Booking or job ID", true), ref("quoteId", "Quote ID"), ref("customerId", "Contact or customer ID"), time("eventAt", "Booked", true), time("scheduledFor", "Scheduled for (planned)"), { key: "service", label: "Service", kind: "text" }],
  visit: [
    id("externalId", "Visit ID", true),
    ref("bookingId", "Booking or job ID"),
    ref("propertyId", "Property ID"),
    time("eventAt", "Visit date", true),
    time("actualStart", "Actual start (verified)"),
    time("actualEnd", "Actual finish (verified)"),
    { key: "workedMinutes", label: "Verified cleaner-minutes, summed across the crew", kind: "number" },
    { key: "crewSize", label: "Crew size", kind: "number" },
    { key: "plannedMinutes", label: "Planned minutes", kind: "number" },
    { key: "travelMinutes", label: "Travel minutes", kind: "number" },
    { key: "service", label: "Service", kind: "text" },
  ],
  payment: [id("externalId", "Payment ID", true), ref("bookingId", "Booking or job ID"), ref("quoteId", "Quote ID"), time("eventAt", "Paid", true), { key: "amount", label: "Amount", kind: "money", required: true }],
  refund: [id("externalId", "Refund ID", true), ref("paymentId", "Payment ID"), time("eventAt", "Refunded", true), { key: "amount", label: "Amount", kind: "money", required: true }],
};

/** Header words that often mean a field. A suggestion only: the person confirms or changes every column. */
const SUGGEST: Record<string, string[]> = {
  externalId: ["id", "opportunity id", "quote id", "estimate id", "message id", "booking id", "job id", "visit id", "payment id", "refund id", "transaction id", "decision id"],
  customerId: ["contact id", "customer id", "client id"],
  opportunityId: ["opportunity id", "lead id"],
  quoteId: ["quote id", "estimate id", "quote"],
  bookingId: ["booking id", "job id", "appointment id"],
  paymentId: ["payment id", "transaction id", "charge id"],
  propertyId: ["property id", "location id", "address id"],
  version: ["version", "revision", "quote version"],
  eventAt: ["date created", "created", "created at", "sent at", "date sent", "decided at", "paid at", "date", "visit date", "booked at", "refunded at"],
  expiresAt: ["valid until", "expires", "expiry date", "expiration"],
  scheduledFor: ["scheduled for", "scheduled date", "appointment date", "start date"],
  amount: ["amount", "monetary value", "total", "quote total", "value", "price"],
  service: ["service", "service type", "pipeline", "job type"],
  channel: ["channel", "type", "message type"],
  status: ["status", "delivery status"],
  decision: ["decision", "status", "outcome", "pipeline stage"],
  actualStart: ["actual start", "clock in", "checked in", "start time"],
  actualEnd: ["actual end", "actual finish", "clock out", "checked out", "end time"],
  workedMinutes: ["worked minutes", "labor minutes", "cleaner minutes", "total minutes worked"],
  crewSize: ["crew size", "cleaners", "team size"],
  plannedMinutes: ["planned minutes", "estimated minutes", "duration"],
  travelMinutes: ["travel minutes", "drive time"],
};

const norm = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Suggested column for each field, by header name. Unmatched fields stay unmapped. */
const OWN_ID: Record<HistoryEntity, string[]> = {
  opportunity: ["opportunity id", "lead id"],
  quote: ["quote id", "estimate id"],
  follow_up: ["follow up id", "message id"],
  quote_decision: ["decision id"],
  booking: ["booking id", "job id", "appointment id"],
  visit: ["visit id", "job id"],
  payment: ["payment id", "transaction id", "charge id"],
  refund: ["refund id"],
};

export function suggestMapping(header: string[], entity: HistoryEntity): Record<string, number> {
  const out: Record<string, number> = {};
  const used = new Set<number>();
  for (const field of HISTORY_FIELDS[entity]) {
    // The record's own id is named for its kind ("Quote ID" for a quote), so an "Opportunity ID" column is not taken for it.
    const words = field.key === "externalId" ? [...OWN_ID[entity], "id"] : (SUGGEST[field.key] ?? []);
    // The earlier a word is in the list, the better the match.
    const index = words.map((word) => header.findIndex((name, i) => !used.has(i) && norm(name) === word)).find((i) => i >= 0) ?? -1;
    if (index >= 0) {
      out[field.key] = index;
      used.add(index);
    }
  }
  return out;
}

// ── Values ───────────────────────────────────────────────────────────────────────────────────────

const MINOR_DIGITS: Record<string, number> = { USD: 2, CAD: 2, EUR: 2, GBP: 2, AUD: 2, NZD: 2, MXN: 2, JPY: 0 };
const SYMBOLS: Record<string, string> = { $: "USD", "€": "EUR", "£": "GBP" };

export type Money = { minor: number; currency: string };

/** "$1,234.50", "1234.5", "USD 320", "320.00 cad", "€45": integer minor units and a currency. */
export function parseMoney(raw: string, defaultCurrency: string): Money | { error: string } {
  let text = raw.trim();
  if (!text) return { error: "empty" };
  let currency: string | null = null;
  const code = /\b([A-Za-z]{3})\b/.exec(text);
  if (code) {
    currency = code[1]!.toUpperCase();
    text = text.replace(code[0], "");
  }
  const symbol = /[$€£]/.exec(text);
  if (symbol) {
    currency = currency ?? SYMBOLS[symbol[0]]!;
    text = text.replace(symbol[0], "");
  }
  currency = currency ?? defaultCurrency.toUpperCase();
  const digits = MINOR_DIGITS[currency];
  if (digits === undefined) return { error: `unknown currency ${currency}` };
  text = text.replace(/\s+/g, "");
  // A comma is read only as a thousands separator in whole groups of three ("1,234.50"); "320,00" is refused, never
  // read as 32,000.
  if (text.includes(",") && !/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(text)) return { error: "written with a comma that is not a thousands separator" };
  text = text.replace(/,/g, "");
  if (!/^-?\d+(\.\d+)?$/.test(text)) return { error: "not an amount" };
  const [whole, fraction = ""] = text.replace("-", "").split(".");
  if (fraction.length > digits) return { error: `more than ${digits} decimals` };
  const minor = Number(whole) * 10 ** digits + Number(fraction.padEnd(digits, "0") || "0");
  if (!Number.isSafeInteger(minor) || minor > 10_000_000_00) return { error: "out of range" };
  return { minor: text.startsWith("-") ? -minor : minor, currency };
}

export type When = { at: number; precision: "date" | "minute" | "second"; localDate: string };

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * A time from a cell. An instant with an offset or "Z" is exact. A local time without one is read on the company's
 * clock. A date alone keeps date precision. "03/04/2026" needs the date order; when both readings are possible and
 * none was chosen, it is refused as ambiguous rather than guessed.
 */
export function parseWhen(raw: string, timezone: string, dateOrder: "mdy" | "dmy" | null): When | { error: string } {
  const text = raw.trim();
  if (!text) return { error: "empty" };
  const exact = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/i.exec(text);
  if (exact) {
    const at = Date.parse(text.replace(" ", "T"));
    if (!Number.isFinite(at)) return { error: "not a time" };
    const local = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(at));
    return { at, precision: exact[4] ? "second" : "minute", localDate: local };
  }
  let date: string | null = null;
  let rest = "";
  const iso = /^(\d{4})-(\d{2})-(\d{2})(.*)$/.exec(text);
  const slash = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(.*)$/.exec(text);
  if (iso) {
    date = `${iso[1]}-${iso[2]}-${iso[3]}`;
    rest = iso[4]!;
  } else if (slash) {
    const a = Number(slash[1]);
    const b = Number(slash[2]);
    let order = dateOrder;
    if (!order) {
      if (a > 12 && b <= 12) order = "dmy";
      else if (b > 12 && a <= 12) order = "mdy";
      else if (a === b) order = "mdy";
      else return { error: "ambiguous date order" };
    }
    const [month, day] = order === "mdy" ? [a, b] : [b, a];
    date = `${slash[3]}-${pad(month)}-${pad(day)}`;
    rest = slash[4]!;
  } else return { error: "not a date" };
  const check = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(check.getTime()) || check.toISOString().slice(0, 10) !== date) return { error: "not a real date" };
  rest = rest.replace(/^[T\s]+/i, "").trim();
  if (!rest) return { at: startOfDate(date, timezone), precision: "date", localDate: date };
  const clock = /^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?$/i.exec(rest);
  if (!clock) return { error: "not a time of day" };
  let hour = Number(clock[1]);
  const minute = Number(clock[2]);
  if (clock[4]) {
    if (hour < 1 || hour > 12) return { error: "not a time of day" };
    hour = (hour % 12) + (clock[4].toLowerCase() === "pm" ? 12 : 0);
  }
  if (hour > 23 || minute > 59) return { error: "not a time of day" };
  const at = atLocalMinute(startOfDate(date, timezone), hour * 60 + minute, timezone) + (clock[3] ? Number(clock[3]) * 1000 : 0);
  return { at, precision: clock[3] ? "second" : "minute", localDate: date };
}

// ── Rows ────────────────────────────────────────────────────────────────────────────────────────

export type ImportSettings = { entity: HistoryEntity; source: string; mapping: Record<string, number>; timezone: string; dateOrder: "mdy" | "dmy" | null; currency: string };

export type NormalizedRecord = {
  entity: HistoryEntity;
  source: string;
  externalId: string;
  /** company-scoped identity: source, entity, external id (and quote version). */
  key: string;
  eventAt: number;
  precision: When["precision"];
  localDate: string;
  money?: Money;
  /** Other normalized values: times as instants with their precision, numbers, text, references. */
  fields: Record<string, string | number | null>;
  /** References to other records by their external id, for linking. */
  refs: Partial<Record<"opportunity" | "quote" | "booking" | "payment" | "customer" | "property", string>>;
};

export type RowResult = { index: number; state: "ready" | "duplicate" | "missing_id" | "invalid" | "excluded"; problems: string[]; record?: NormalizedRecord };

export const SOURCE_PATTERN = /^[a-z0-9][a-z0-9_-]{1,39}$/;

export function recordKey(source: string, entity: HistoryEntity, externalId: string, version?: number | null): string {
  return `${source}:${entity}:${externalId}${entity === "quote" ? `#v${version ?? 1}` : ""}`;
}

const REF_ENTITY: Record<string, keyof NormalizedRecord["refs"]> = { opportunityId: "opportunity", quoteId: "quote", bookingId: "booking", paymentId: "payment", customerId: "customer", propertyId: "property" };

/** One row, read with the mapping. */
export function readRow(cells: string[], index: number, settings: ImportSettings): RowResult {
  const fields = HISTORY_FIELDS[settings.entity];
  const cell = (key: string) => {
    const col = settings.mapping[key];
    return col === undefined ? "" : (cells[col] ?? "").trim();
  };
  if (cells.every((value) => !value.trim())) return { index, state: "excluded", problems: ["Empty row."] };
  const externalId = cell("externalId");
  if (!externalId) return { index, state: "missing_id", problems: ["No ID: the row cannot be matched again, so it is kept out."] };
  if (externalId.length > 120) return { index, state: "invalid", problems: ["The ID is longer than 120 characters."] };
  const problems: string[] = [];
  const out: NormalizedRecord = { entity: settings.entity, source: settings.source, externalId, key: "", eventAt: 0, precision: "date", localDate: "", fields: {}, refs: {} };
  for (const field of fields) {
    if (field.key === "externalId") continue;
    const raw = cell(field.key);
    if (!raw) {
      if (field.required) problems.push(`${field.label} is missing.`);
      continue;
    }
    if (field.kind === "time") {
      const when = parseWhen(raw, settings.timezone, settings.dateOrder);
      if ("error" in when) problems.push(`${field.label}: "${raw.slice(0, 40)}" is ${when.error}.`);
      else if (field.key === "eventAt") Object.assign(out, { eventAt: when.at, precision: when.precision, localDate: when.localDate });
      else {
        out.fields[field.key] = when.at;
        out.fields[`${field.key}Precision`] = when.precision;
      }
    } else if (field.kind === "money") {
      const money = parseMoney(raw, settings.currency);
      if ("error" in money) problems.push(`${field.label}: "${raw.slice(0, 40)}" is ${money.error}.`);
      else if (money.minor < 0) problems.push(`${field.label} is negative; record a refund as its own row.`);
      else out.money = money;
    } else if (field.kind === "number") {
      const value = Number(raw.replace(/,/g, ""));
      if (!Number.isFinite(value) || value < 0) problems.push(`${field.label}: "${raw.slice(0, 40)}" is not a number.`);
      else out.fields[field.key] = value;
    } else if (field.kind === "choice") {
      const value = norm(raw);
      const choice = field.choices?.find((c) => value === c || value.startsWith(c.slice(0, 5)));
      if (!choice) problems.push(`${field.label}: "${raw.slice(0, 40)}" is not one of ${field.choices?.join(", ")}.`);
      else out.fields[field.key] = choice;
    } else if (field.kind === "ref") out.refs[REF_ENTITY[field.key]!] = raw.slice(0, 120);
    else out.fields[field.key] = raw.slice(0, 200);
  }
  // Labor time is evidence only when it was recorded as it happened: both actual ends, and the finish after the start.
  if (settings.entity === "visit") {
    const start = out.fields.actualStart;
    const end = out.fields.actualEnd;
    if (typeof start === "number" && typeof end === "number" && end <= start) problems.push("The actual finish is not after the actual start.");
    if ((typeof start === "number") !== (typeof end === "number")) problems.push("Only one of the actual start and finish is recorded, so the visit's length is unknown.");
  }
  out.key = recordKey(settings.source, settings.entity, externalId, typeof out.fields.version === "number" ? out.fields.version : null);
  if (problems.length) return { index, state: "invalid", problems };
  return { index, state: "ready", problems: [], record: out };
}

// ── Preview ─────────────────────────────────────────────────────────────────────────────────────

export type Preview = {
  entity: HistoryEntity;
  timezone: string;
  mapped: { key: string; label: string; column: string | null; required: boolean }[];
  rows: number;
  ready: number;
  duplicates: { inFile: number; alreadyImported: number };
  missingIds: number;
  invalid: { count: number; byField: { field: string; count: number }[] };
  excluded: number;
  dateSpan: { from: string; to: string } | null;
  precision: { date: number; time: number };
  /** How many records could support each measure, once linked. */
  supports: { metric: string; records: number }[];
  samples: { index: number; problems: string[] }[];
};

export function preview(rows: string[][], header: string[], settings: ImportSettings, existingKeys: ReadonlySet<string>): { preview: Preview; results: RowResult[] } {
  const results = rows.map((cells, index) => readRow(cells, index, settings));
  const seen = new Set<string>();
  let inFile = 0;
  let already = 0;
  for (const row of results) {
    if (row.state !== "ready" || !row.record) continue;
    if (seen.has(row.record.key)) {
      row.state = "duplicate";
      row.problems = ["The same ID appears earlier in this file; the first row is used."];
      inFile += 1;
    } else {
      seen.add(row.record.key);
      // Already imported is not a problem: importing again updates it as a correction, once.
      if (existingKeys.has(row.record.key)) already += 1;
    }
  }
  const ready = results.filter((row) => row.state === "ready");
  const byField = new Map<string, number>();
  for (const row of results.filter((r) => r.state === "invalid")) for (const problem of row.problems) byField.set(problem.split(/[:.]/)[0]!, (byField.get(problem.split(/[:.]/)[0]!) ?? 0) + 1);
  const dates = ready.map((row) => row.record!.localDate).sort();
  const visitsWithLabor = ready.filter((row) => typeof row.record!.fields.workedMinutes === "number" || (typeof row.record!.fields.actualStart === "number" && typeof row.record!.fields.actualEnd === "number")).length;
  const supports: Preview["supports"] = {
    opportunity: [{ metric: "Leads to link quotes to", records: ready.length }],
    quote: [
      { metric: "Quote outcomes (with a decision file)", records: ready.length },
      { metric: "Quote revisions", records: ready.filter((row) => typeof row.record!.fields.version === "number").length },
    ],
    follow_up: [{ metric: "Follow-up timing", records: ready.filter((row) => row.record!.refs.quote || row.record!.refs.opportunity).length }],
    quote_decision: [{ metric: "Accepted, declined or expired", records: ready.filter((row) => row.record!.refs.quote).length }],
    booking: [{ metric: "Bookings after a quote", records: ready.filter((row) => row.record!.refs.quote).length }],
    visit: [
      { metric: "Completed visits", records: ready.length },
      { metric: "Labor estimates (verified cleaner-minutes only)", records: visitsWithLabor },
    ],
    payment: [{ metric: "Realized revenue", records: ready.filter((row) => row.record!.refs.booking || row.record!.refs.quote).length }],
    refund: [{ metric: "Refunds netted from revenue", records: ready.filter((row) => row.record!.refs.payment).length }],
  }[settings.entity];
  return {
    results,
    preview: {
      entity: settings.entity,
      timezone: settings.timezone,
      mapped: HISTORY_FIELDS[settings.entity].map((field) => ({ key: field.key, label: field.label, column: settings.mapping[field.key] === undefined ? null : (header[settings.mapping[field.key]!] ?? null), required: field.required === true })),
      rows: rows.length,
      ready: ready.length,
      duplicates: { inFile, alreadyImported: already },
      missingIds: results.filter((row) => row.state === "missing_id").length,
      invalid: { count: results.filter((row) => row.state === "invalid").length, byField: [...byField.entries()].map(([field, count]) => ({ field, count })).sort((a, b) => b.count - a.count).slice(0, 8) },
      excluded: results.filter((row) => row.state === "excluded").length,
      dateSpan: dates.length ? { from: dates[0]!, to: dates[dates.length - 1]! } : null,
      precision: { date: ready.filter((row) => row.record!.precision === "date").length, time: ready.filter((row) => row.record!.precision !== "date").length },
      supports,
      samples: results.filter((row) => row.state !== "ready").slice(0, 10).map((row) => ({ index: row.index, problems: row.problems })),
    },
  };
}

// ── Links ───────────────────────────────────────────────────────────────────────────────────────

export type StoredRecord = Pick<NormalizedRecord, "entity" | "source" | "externalId" | "key" | "eventAt" | "precision" | "localDate" | "money" | "fields" | "refs">;

export type LinkState = { key: string; links: Partial<Record<keyof NormalizedRecord["refs"], string>>; state: "linked" | "unmatched" | "needs_review" | "none"; notes: string[] };

/**
 * Links each record to what it names, within one company and one source. A reference to exactly one record links. A
 * reference to nothing stays unmatched and is kept. A quote reference that fits several revisions links to none and
 * waits for review: a person says which revision was decided.
 */
export function resolveLinks(records: StoredRecord[]): LinkState[] {
  const byEntity = new Map<string, StoredRecord[]>();
  for (const row of records) {
    const k = `${row.source}|${row.entity}|${row.externalId}`;
    byEntity.set(k, [...(byEntity.get(k) ?? []), row]);
  }
  const TARGET: Record<string, HistoryEntity> = { opportunity: "opportunity", quote: "quote", booking: "booking", payment: "payment" };
  return records.map((row) => {
    const out: LinkState = { key: row.key, links: {}, state: "none", notes: [] };
    for (const [name, external] of Object.entries(row.refs) as [keyof NormalizedRecord["refs"], string][]) {
      const entity = TARGET[name];
      if (!entity) continue; // Customer and property references are kept as written; they are not history records.
      const found = byEntity.get(`${row.source}|${entity}|${external}`) ?? [];
      if (found.length === 1) out.links[name] = found[0]!.key;
      else if (found.length === 0) out.notes.push(`No ${entity.replace("_", " ")} ${external} in this source yet.`);
      else out.notes.push(`${found.length} revisions of quote ${external}: choose which one this belongs to.`);
      if (found.length > 1) out.state = "needs_review";
      else if (found.length === 0 && out.state !== "needs_review") out.state = "unmatched";
      else if (out.state === "none") out.state = "linked";
    }
    return out;
  });
}

// ── Outcome reconstruction ──────────────────────────────────────────────────────────────────────

export type ReconstructedQuote = {
  quoteKey: string;
  externalId: string;
  sentAt: number;
  amount: Money | null;
  followUps: { key: string; at: number; precision: When["precision"] }[];
  decision: { kind: (typeof DECISIONS)[number]; at: number; precision: When["precision"] } | null;
  category: "accepted" | "declined" | "expired" | "still_open" | "missing_evidence" | "unresolved_after_window";
  chain: { booking: string | null; visit: string | null; payment: { key: string; amountMinor: number } | null; refundedMinor: number };
  /** Checks that history cannot support for this quote, and why. */
  unevaluable: { check: string; why: string }[];
};

/**
 * What happened to each quote, rebuilt from history alone. Live event handlers are never replayed. The window is the
 * live quote follow-up window (14 days) from the first follow-up, or from sending when there was none.
 */
export function reconstructQuotes(records: StoredRecord[], links: LinkState[], asOf: number, windowDays = 14): ReconstructedQuote[] {
  const linkOf = new Map(links.map((row) => [row.key, row]));
  const quotes = records.filter((row) => row.entity === "quote");
  // The latest revision of each quote id stands for it.
  const latest = new Map<string, StoredRecord>();
  for (const quote of quotes) {
    const prior = latest.get(`${quote.source}|${quote.externalId}`);
    if (!prior || Number(quote.fields.version ?? 1) > Number(prior.fields.version ?? 1)) latest.set(`${quote.source}|${quote.externalId}`, quote);
  }
  const linkedTo = (entity: HistoryEntity, name: keyof NormalizedRecord["refs"], key: string) => records.filter((row) => row.entity === entity && linkOf.get(row.key)?.links[name] === key);
  return [...latest.values()].map((quote) => {
    const unevaluable: ReconstructedQuote["unevaluable"] = [];
    const followUps = linkedTo("follow_up", "quote", quote.key).map((row) => ({ key: row.key, at: row.eventAt, precision: row.precision })).sort((a, b) => a.at - b.at);
    const decisions = linkedTo("quote_decision", "quote", quote.key).sort((a, b) => a.eventAt - b.eventAt);
    const decision = decisions.length ? { kind: decisions[0]!.fields.decision as (typeof DECISIONS)[number], at: decisions[0]!.eventAt, precision: decisions[0]!.precision } : null;
    if (decisions.length > 1 && new Set(decisions.map((row) => row.fields.decision)).size > 1) unevaluable.push({ check: "outcome", why: "The history holds contradictory decisions for this quote." });
    if (quote.fields.version === undefined) unevaluable.push({ check: "revision", why: "No revision recorded: whether a reminder named the current quote can't be checked." });
    if (quote.precision === "date" || followUps.some((row) => row.precision === "date") || decision?.precision === "date") unevaluable.push({ check: "timing", why: "Some times are dates only, so the order of events on the same day is unknown." });
    const start = followUps[0]?.at ?? quote.eventAt;
    const windowEnds = start + windowDays * 86_400_000;
    const expires = typeof quote.fields.expiresAt === "number" ? quote.fields.expiresAt : null;
    let category: ReconstructedQuote["category"];
    if (unevaluable.some((row) => row.check === "outcome")) category = "missing_evidence";
    else if (decision) category = decision.kind;
    else if (expires !== null && expires <= asOf) category = "expired";
    else if (windowEnds > asOf) category = "still_open";
    else category = expires === null ? "missing_evidence" : "unresolved_after_window";
    const booking = linkedTo("booking", "quote", quote.key)[0] ?? null;
    const visit = booking ? (linkedTo("visit", "booking", booking.key)[0] ?? null) : null;
    const payment = (booking ? linkedTo("payment", "booking", booking.key)[0] : undefined) ?? linkedTo("payment", "quote", quote.key)[0] ?? null;
    const refunds = payment ? linkedTo("refund", "payment", payment.key) : [];
    return {
      quoteKey: quote.key,
      externalId: quote.externalId,
      sentAt: quote.eventAt,
      amount: quote.money ?? null,
      followUps,
      decision,
      category,
      chain: { booking: booking?.key ?? null, visit: visit?.key ?? null, payment: payment ? { key: payment.key, amountMinor: payment.money?.minor ?? 0 } : null, refundedMinor: refunds.reduce((n, row) => n + (row.money?.minor ?? 0), 0) },
      unevaluable,
    };
  });
}

/** What history can say about labor. `importedHistory` (the migration's visit history) has a date, a service and a price, not labor time. */
export function laborEvidence(record: StoredRecord): { kind: "worked_minutes" | "elapsed_minutes"; minutes: number } | null {
  if (record.entity !== "visit") return null;
  if (typeof record.fields.workedMinutes === "number") return { kind: "worked_minutes", minutes: record.fields.workedMinutes };
  const start = record.fields.actualStart;
  const end = record.fields.actualEnd;
  if (typeof start === "number" && typeof end === "number" && end > start) return { kind: "elapsed_minutes", minutes: Math.round((end - start) / 60_000) };
  return null;
}

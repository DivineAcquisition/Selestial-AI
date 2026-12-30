/**
 * Organizing a price list that isn't one service per row: a grid of sizes and frequencies, headings, extras in a side
 * column, membership notes. A model says what belongs together; it never writes a number. Every number in the file is
 * given an id in code first ("⟦n3 $97.50⟧"), the model answers with ids, and code reads the amounts back from the file.
 * So a price can be put in the wrong place (a person checks that, beside the row it came from) but never misread or made up.
 *
 * Nothing here is a service: it is a proposal a person reviews. No model is called from this file (arranger.ts does that).
 */
import type { Doc } from "../../_generated/dataModel";
import { parseCsv } from "./imports";
import { blankSpec, CATEGORIES, defaultPricing, SCHEDULES, type AddOn, type Category, type Schedule, type Spec } from "./spec";

export type Arrangement = NonNullable<Doc<"serviceImports">["arrangement"]>;
export type ArrangedService = Arrangement["services"][number];
export type ArrangedExtra = Arrangement["extras"][number];
type Method = ArrangedService["method"];

/** The longest list Selestial organizes at once. Longer ones are still read row by row. */
export const ARRANGE_LIMITS = { characters: 40_000, services: 40, extras: 60, bands: 30 } as const;

// ── Numbers, tagged ─────────────────────────────────────────────────────────────────────────────────

export type Tag = {
  id: string;
  /** The plain number: 97.5 for "$97.50". */
  value: number;
  /** As written: "$97.50". */
  raw: string;
  /** "Row 2, column B" or "Line 4". */
  ref: string;
  percent: boolean;
  /** Written with a dollar sign. */
  dollar: boolean;
  /** Clearly an amount of money: a dollar sign, two decimals, or a spreadsheet cell holding nothing else. */
  money: boolean;
};

/** "$1,250.50", "140", ".12", "10%". */
const NUMBER = /(%\s*)?(\$\s*)?(?:(\d{1,3}(?:,\d{3})+(?!\d)|\d+)(\.\d+)?|(?<!\d)(\.\d+))(\s*%)?/g;

const columnName = (index: number): string => (index < 26 ? "" : columnName(Math.floor(index / 26) - 1)) + String.fromCharCode(65 + (index % 26));

/** The file as the model reads it, with every number carrying an id, and what each id stands for. */
export function tagNumbers(kind: "csv" | "text", source: string): { text: string; tags: Map<string, Tag> } {
  const tags = new Map<string, Tag>();
  const mark = (text: string, ref: string, cell: boolean) => {
    const clean = text.replace(/[⟦⟧]/g, "");
    const alone = cell && /^\s*\$?\s*(?:[\d,]+(\.\d+)?|\.\d+)\s*$/.test(clean);
    return clean.replace(NUMBER, (raw, before: string | undefined, dollar: string | undefined, whole: string | undefined, decimals: string | undefined, bare: string | undefined, after: string | undefined) => {
      const fraction = decimals ?? bare;
      const id = `n${tags.size + 1}`;
      const percent = Boolean(before || after);
      tags.set(id, { id, value: Number((whole ?? "0").replace(/,/g, "") + (fraction ?? "")), raw: raw.trim(), ref, percent, dollar: Boolean(dollar), money: !percent && (Boolean(dollar) || fraction?.length === 3 || alone) });
      return `⟦${id} ${raw.trim()}⟧`;
    });
  };
  const lines =
    kind === "csv"
      ? parseCsv(source).map((cells, row) => {
          const seen = cells.map((cell, column) => (cell ? `${columnName(column)}: ${mark(cell.replace(/\s+/g, " "), `Row ${row + 1}, column ${columnName(column)}`, true)}` : "")).filter(Boolean);
          return `Row ${row + 1} | ${seen.join(" | ")}`;
        })
      : source.split(/\r?\n/).flatMap((line, i) => (line.trim() ? [`Line ${i + 1} | ${mark(line.trim(), `Line ${i + 1}`, false)}`] : []));
  return { text: lines.join("\n"), tags };
}

// ── What the model answers ──────────────────────────────────────────────────────────────────────────

/** "hourly_unclear": an hourly price that doesn't say per cleaner or per crew. A person says which; it is never guessed. */
export const ARRANGED_METHODS = ["fixed", "size_bands", "bed_bath", "hourly_per_cleaner", "hourly_per_crew", "hourly_unclear", "per_area", "per_unit", "recurring_package", "custom_quote"] as const;

export type RawArrangement = {
  services: {
    name: string;
    category: string;
    summary: string;
    method: string;
    /** A number id, or "". */
    price: string;
    unitWord: string;
    /** For an hourly price: the stated minimum's id, or "". */
    minimumHours: string;
    bands: { from: string; to: string; price: string }[];
    rooms: { bedrooms: string; bathrooms: string; price: string }[];
    schedule: string;
    discounts: { schedule: string; percent: string }[];
    included: string[];
    excluded: string[];
    unclear: string[];
  }[];
  extras: { label: string; price: string; per: string; itemWord: string; services: number[] }[];
  left: { text: string; why: string; numbers: string[] }[];
  questions: string[];
};

const rows = <T>(value: T[] | undefined, max: number): T[] => (Array.isArray(value) ? value.slice(0, max) : []);
const cents = (tag: Tag) => Math.round(tag.value * 100);
const numbersIn = (value: string) => [...value.matchAll(/\d[\d,]*(?:\.\d+)?|\.\d+/g)].map((m) => Number(m[0].replace(/,/g, "")));

/**
 * Turns the model's answer into a proposal, keeping only what the file supports: amounts and sizes by id, wording whose
 * numbers are in the file, and tasks whose words are. What had to be dropped is said on the service it was dropped from.
 */
export function checkArrangement(raw: RawArrangement, tags: Map<string, Tag>, source: string): Omit<Arrangement, "state" | "run" | "startedAt"> {
  const used = new Set<string>();
  /** The model's wording, with each number it names by id ("up to ⟦n9⟧ bags") put back as the file has it. */
  const text = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/⟦\s*(n\d+)[^⟧]*⟧/g, (_, id: string) => tags.get(id)?.raw ?? "").replace(/[⟦⟧]/g, "").replace(/\s+/g, " ").trim().slice(0, max) : "");
  const known = new Set([...tags.values()].map((tag) => tag.value));
  const sourceWords = new Set((source.toLowerCase().match(/[a-z]{4,}/g) ?? []).map((word) => word.slice(0, 5)));
  const grounded = (value: string) => numbersIn(value).every((n) => known.has(n));
  /** At least half of a task's own words are in the file. */
  const stated = (value: string) => {
    const words = value.toLowerCase().match(/[a-z]{4,}/g) ?? [];
    return words.length > 0 && grounded(value) && words.filter((word) => sourceWords.has(word.slice(0, 5))).length * 2 >= words.length;
  };
  const amount = (id: unknown): Tag | null => {
    const tag = typeof id === "string" ? tags.get(id.trim()) : undefined;
    return tag && !tag.percent ? tag : null;
  };
  const size = (id: unknown): Tag | null => {
    const tag = amount(id);
    return tag && !tag.dollar ? tag : null;
  };

  const names = new Map<string, number>();
  const services: ArrangedService[] = [];
  /** The model's position of each service it named, for its extras: one without a name is left out of ours. */
  const byPosition = new Map<number, string>();
  rows(raw.services, ARRANGE_LIMITS.services).forEach((row, position) => {
    const given = text(row.name, 76);
    if (!given) return;
    const count = (names.get(given.toLowerCase()) ?? 0) + 1;
    names.set(given.toLowerCase(), count);
    const id = `s${services.length + 1}`;
    byPosition.set(position, id);
    const unclear = rows(row.unclear, 6).map((line) => text(line, 240)).filter((line) => line && grounded(line));
    let method: Method = (ARRANGED_METHODS as readonly string[]).includes(row.method) ? (row.method as Method) : "custom_quote";
    const price = amount(row.price);
    const bands = method === "size_bands" ? readBands(rows(row.bands, ARRANGE_LIMITS.bands), amount, size, unclear) : [];
    let needsPrice = false;
    const rooms = method === "bed_bath" ? readRooms(rows(row.rooms, 40), amount, unclear) : null;
    if (method === "bed_bath") {
      for (const room of rows(row.rooms, 40)) {
        const tag = amount(room.price);
        if (tag) used.add(tag.id);
      }
      if (!rooms) {
        method = "custom_quote";
        needsPrice = true;
      }
    } else if (method === "size_bands") {
      if (bands.length) for (const band of bands) used.add(band.tag);
      else {
        method = "custom_quote";
        needsPrice = true;
        unclear.push("No price for a size could be read from the file. Set the price in the editor.");
      }
    } else if (price) used.add(price.id);
    else if (method !== "custom_quote") {
      method = "custom_quote";
      needsPrice = true;
      unclear.push("The file states no price for this. Set it in the editor.");
    }
    const hourly = method === "hourly_unclear" || method === "hourly_per_cleaner" || method === "hourly_per_crew";
    const minimum = hourly ? amount(row.minimumHours) : null;
    const minimumHours = minimum && !minimum.dollar && minimum.value <= 24 ? minimum.value : null;
    if (hourly && minimumHours === null) unclear.push("The file states no minimum hours, so the usual 2 is used. Change it in the editor if yours differs.");
    const discounts = rows(row.discounts, 4).flatMap((d) => {
      const tag = typeof d.percent === "string" ? tags.get(d.percent.trim()) : undefined;
      if (!tag?.percent || tag.value > 100 || !(SCHEDULES as readonly string[]).includes(d.schedule)) return [];
      return [{ schedule: d.schedule as Schedule, percent: tag.value }];
    });
    const summary = text(row.summary, 400);
    services.push({
      id,
      name: count > 1 ? `${given} (${count})` : given,
      category: (CATEGORIES as readonly string[]).includes(row.category) ? (row.category as Category) : "residential",
      summary: grounded(summary) ? summary : "",
      method,
      price: price && method !== "size_bands" && method !== "bed_bath" && !needsPrice ? { amount: method === "per_area" ? Math.round(price.value * 100_000) : cents(price), ref: price.ref } : null,
      needsPrice,
      ...(method === "per_unit" ? { unitWord: text(row.unitWord, 30).toLowerCase() || "unit" } : {}),
      ...(minimumHours !== null ? { minimumHours } : {}),
      ...(rooms ? { rooms } : {}),
      bands: bands.map(({ from, to, amountCents, ref }) => ({ from, to, amountCents, ref })),
      schedule: (SCHEDULES as readonly string[]).includes(row.schedule) ? (row.schedule as Schedule) : null,
      discounts: discounts.filter((d, i) => discounts.findIndex((other) => other.schedule === d.schedule) === i),
      included: [...new Set(rows(row.included, 60).map((line) => text(line, 200)).filter(stated))],
      excluded: [...new Set(rows(row.excluded, 30).map((line) => text(line, 200)).filter(stated))],
      unclear: unclear.slice(0, 8),
      decision: "pending",
    });
  });

  const extras: ArrangedExtra[] = [];
  for (const row of rows(raw.extras, ARRANGE_LIMITS.extras)) {
    const label = text(row.label, 120);
    const price = amount(row.price);
    if (!label || !price || !grounded(label)) continue;
    used.add(price.id);
    const on = rows(row.services, ARRANGE_LIMITS.services).flatMap((position) => byPosition.get(position) ?? []);
    // With no service named, it goes on every service with a price; a person sees which and can leave it off.
    const fits = on.length ? on : services.filter((service) => service.method !== "custom_quote").map((service) => service.id);
    const per = row.per === "item" || row.per === "hour" ? row.per : "visit";
    extras.push({ id: `x${extras.length + 1}`, label, priceCents: cents(price), per, ...(per === "item" ? { itemWord: text(row.itemWord, 30).toLowerCase() || "item" } : {}), ref: price.ref, serviceIds: [...new Set(fits)] });
  }

  const left = rows(raw.left, 40).flatMap((row) => {
    const what = text(row.text, 300);
    if (!what) return [];
    for (const id of rows(row.numbers, 40)) if (tags.has(id)) used.add(id);
    return [{ text: what, why: text(row.why, 200) }];
  });
  const missed = [...tags.values()].filter((tag) => tag.money && !used.has(tag.id)).slice(0, 60).map((tag) => ({ text: tag.raw, ref: tag.ref }));
  return { services, extras, left, questions: rows(raw.questions, 10).map((line) => text(line, 300)).filter((line) => line && grounded(line)), missed };
}

type Band = { from: number; to: number | null; amountCents: number; ref: string; tag: string };

/**
 * Size ranges as people write them ("1001-1400", then "1401-1800") into bands that meet: a band runs up to where the next
 * begins. A real hole or overlap in the list is kept and said, never filled in.
 */
function readBands(raw: RawArrangement["services"][number]["bands"], amount: (id: unknown) => Tag | null, size: (id: unknown) => Tag | null, unclear: string[]): Band[] {
  const read: Band[] = [];
  let dropped = 0;
  for (const row of raw) {
    const price = amount(row.price);
    const from = size(row.from);
    const to = size(row.to);
    // An id that names no size in the file is a band of unknown size, not one that starts at zero.
    // Under 100 it is bedrooms or a count, not square feet.
    if (!price || (to ?? from ?? { value: 0 }).value < 100 || (row.from && !from) || (row.to && !to) || (!from && !to) || (from && to && to.value < from.value)) dropped += 1;
    else read.push({ from: from?.value ?? 0, to: to?.value ?? null, amountCents: cents(price), ref: price.ref, tag: price.id });
  }
  if (dropped) unclear.push(`${dropped} size${dropped === 1 ? "" : "s"} could not be matched to the file and ${dropped === 1 ? "is" : "are"} left out.`);
  read.sort((a, b) => a.from - b.from);
  read.forEach((band, i) => {
    const next = read[i + 1];
    if (band.to === null) {
      if (next) unclear.push(`The size from ${band.from.toLocaleString("en-US")} has no upper limit but other sizes follow it.`);
    } else if (next && next.from >= band.to && next.from - band.to <= 1) band.to = next.from;
    // The last size written "4501-5100" includes 5,100; "under 1,000" does not include 1,000.
    else {
      if (band.from > 0) band.to += 1;
      if (next && next.from > band.to) unclear.push(`The file has no price between ${band.to.toLocaleString("en-US")} and ${(next.from - 1).toLocaleString("en-US")} sq ft.`);
      else if (next && next.from < band.to) unclear.push(`Two sizes overlap at ${next.from.toLocaleString("en-US")} sq ft.`);
    }
  });
  return read;
}

type Rooms = NonNullable<ArrangedService["rooms"]>;

/**
 * Prices listed by bedrooms and bathrooms ("2bd/2ba 180") as Selestial's own rule: a base, plus an amount for each more
 * bedroom and bathroom. Kept only when that rule gives back every listed price exactly; otherwise the prices are said in
 * words for a person to settle, never rounded to fit.
 */
function readRooms(raw: RawArrangement["services"][number]["rooms"], amount: (id: unknown) => Tag | null, unclear: string[]): Rooms | null {
  const read = raw.flatMap((row) => {
    const beds = amount(row.bedrooms);
    const baths = amount(row.bathrooms);
    const price = amount(row.price);
    return beds && price && !beds.dollar && !baths?.dollar ? [{ beds: beds.value, baths: baths?.value ?? null, cents: cents(price), ref: price.ref }] : [];
  });
  const listed = read.map((row) => `${row.beds} bed${row.baths === null ? "" : ` / ${row.baths} bath`} $${(row.cents / 100).toFixed(2)}`).join("; ");
  const minBeds = Math.min(...read.map((row) => row.beds));
  const minBaths = Math.min(...read.map((row) => row.baths ?? 1));
  const points = read.map((row) => ({ b: row.beds - minBeds, t: (row.baths ?? minBaths) - minBaths, cents: row.cents }));
  const whole = read.every((row) => Number.isInteger(row.beds) && (row.baths === null || Number.isInteger(row.baths)));
  if (read.length > 1 && whole) {
    // Any three listed homes settle the rule when they settle it at all; it must then hold for every one.
    const holds = (base: number, bed: number, bath: number) => [base, bed, bath].every((n) => Number.isInteger(n) && n >= 0) && points.every((p) => base + p.b * bed + p.t * bath === p.cents);
    const rule = (base: number, perBedroomCents: number, perBathroomCents: number): Rooms => ({ bedrooms: minBeds, bathrooms: minBaths, baseCents: base, perBedroomCents, perBathroomCents, listed: read.map((row) => ({ bedrooms: row.beds, bathrooms: row.baths, amountCents: row.cents, ref: row.ref })) });
    for (const p of points)
      for (const q of points)
        for (const r of points) {
          const det = (q.b - p.b) * (r.t - p.t) - (r.b - p.b) * (q.t - p.t);
          if (!det) continue;
          const bed = ((q.cents - p.cents) * (r.t - p.t) - (r.cents - p.cents) * (q.t - p.t)) / det;
          const bath = ((q.b - p.b) * (r.cents - p.cents) - (r.b - p.b) * (q.cents - p.cents)) / det;
          const base = p.cents - p.b * bed - p.t * bath;
          if (holds(base, bed, bath)) return rule(base, bed, bath);
          unclear.push(`These prices don't follow one amount for each bedroom and bathroom, so set them in the editor: ${listed}.`);
          return null;
        }
    // Bedrooms and bathrooms always change together, so the list can't say which one adds the price.
    const [low, high] = [points.find((p) => p.b === 0), points.find((p) => p.b > 0)];
    const bed = low && high ? (high.cents - low.cents) / high.b : NaN;
    if (low && holds(low.cents, bed, 0)) {
      if (points.some((p) => p.t > 0)) unclear.push("The list never says what an extra bathroom alone adds, so the whole difference is on the bedroom. Check it.");
      return rule(low.cents, bed, 0);
    }
  }
  unclear.push(read.length ? `These prices by bedrooms and bathrooms need setting in the editor: ${listed}.` : "No price by bedrooms and bathrooms could be read from the file. Set it in the editor.");
  return null;
}

// ── A draft from one proposed service ───────────────────────────────────────────────────────────────

const slug = (label: string, taken: Set<string>) => {
  const stem = label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "") || "item";
  let id = stem;
  for (let i = 2; taken.has(id); i += 1) id = `${stem}-${i}`;
  taken.add(id);
  return id;
};

/** Minutes for a size, from the same 60 minutes per 1,000 sq ft a new per-area service starts with. The file states no times. */
const startingMinutes = (band: { from: number; to: number | null }) => Math.max(120, Math.round(((band.to ?? band.from) * 60) / 1000 / 15) * 15);

export function specFromArranged(service: ArrangedService, extras: ArrangedExtra[], input: { name: string; category: Category; hourly?: "hourly_per_cleaner" | "hourly_per_crew"; file: string }): Spec {
  const base = blankSpec(input.category);
  const amount = service.price?.amount ?? 0;
  const method = service.method === "hourly_unclear" ? (input.hourly ?? "hourly_per_cleaner") : service.method;
  const start = defaultPricing(method);
  let pricing: Spec["pricing"];
  switch (start.method) {
    case "fixed":
      pricing = { ...start, amountCents: amount };
      break;
    case "hourly_per_cleaner":
    case "hourly_per_crew":
      pricing = { ...start, rateCents: amount, ...(service.minimumHours !== undefined ? { minimumHours: service.minimumHours } : {}) };
      break;
    case "bed_bath":
      pricing = { ...start, baseCents: service.rooms?.baseCents ?? 0, includedBedrooms: service.rooms?.bedrooms ?? 1, includedBathrooms: service.rooms?.bathrooms ?? 1, perBedroomCents: service.rooms?.perBedroomCents ?? 0, perBathroomCents: service.rooms?.perBathroomCents ?? 0 };
      break;
    case "size_bands":
      pricing = { ...start, bands: service.bands.map((band) => ({ from: band.from, to: band.to, amountCents: band.amountCents, laborMinutes: startingMinutes(band) })) };
      break;
    case "per_area":
      pricing = { ...start, rateMillicents: amount };
      break;
    case "per_unit":
      pricing = { ...start, unitWord: service.unitWord ?? "unit", unitCents: amount };
      break;
    case "recurring_package":
      pricing = { ...start, monthlyCents: amount, ...(service.schedule ? { schedule: service.schedule } : {}) };
      break;
    default:
      pricing = { method: "custom_quote", fromCents: service.price ? amount : null, laborMinutes: null };
  }
  const taskIds = new Set<string>();
  const extraIds = new Set<string>();
  const addOns: AddOn[] = extras.map((extra) => ({ id: slug(extra.label, extraIds), label: extra.label, priceCents: extra.priceCents, per: extra.per, ...(extra.itemWord ? { itemWord: extra.itemWord } : {}), laborMinutes: 30, maxQuantity: extra.per === "visit" ? 1 : 20 }));
  // A price that is already the weekly one takes nothing more off; a discount the file states as a percentage does.
  const options = method === "recurring_package" || method === "custom_quote" ? [] : [...(service.schedule ? [{ schedule: service.schedule, discount: { kind: "percent" as const, value: 0 } }] : []), ...service.discounts.filter((d) => d.schedule !== service.schedule).map((d) => ({ schedule: d.schedule, discount: { kind: "percent" as const, value: d.percent } }))].slice(0, 4);
  const notes = [
    `Imported from "${input.file.slice(0, 120)}" and organized by Selestial.`,
    options.some((o) => o.discount.value === 0) ? "This price is for customers on this schedule, not for a single visit." : "",
    "The file states no visit times: the times here are starting guesses. Set your own.",
    ...service.unclear.map((line) => `To check: ${line}`),
  ].filter(Boolean);
  return {
    ...base,
    name: input.name,
    summary: service.summary,
    included: service.included.map((label) => ({ id: slug(label, taskIds), label, requiresPhoto: false })),
    excluded: service.excluded,
    pricing,
    modifiers: options.length ? { ...base.modifiers, recurring: { enabled: true, options } } : base.modifiers,
    addOns,
    teamNotes: notes.join("\n").slice(0, 2000),
    illustrative: service.needsPrice,
  };
}

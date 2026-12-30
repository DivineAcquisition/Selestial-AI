import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { quote } from "./engine";
import { checkArrangement, specFromArranged, tagNumbers, type RawArrangement, type Tag } from "./arrange";
import { arrangeWithModel } from "./arranger";
import { normalizeSpec } from "./store";

const GRID = readFileSync("tests/fixtures/price-grid.csv", "utf8");

const service = (over: Partial<RawArrangement["services"][number]> = {}): RawArrangement["services"][number] => ({ name: "Weekly cleaning", category: "residential", summary: "", method: "fixed", price: "", unitWord: "", minimumHours: "", bands: [], rooms: [], schedule: "", discounts: [], included: [], excluded: [], unclear: [], ...over });
const answer = (over: Partial<RawArrangement> = {}): RawArrangement => ({ services: [], extras: [], left: [], questions: [], ...over });
const idOf = (tags: Map<string, Tag>, raw: string, nth = 0) => [...tags.values()].filter((tag) => tag.raw === raw)[nth].id;

/** The grid's weekly prices, as a model would point at them. */
function weekly(tags: Map<string, Tag>) {
  return service({
    method: "size_bands",
    schedule: "every_7_days",
    bands: [
      { from: "", to: idOf(tags, "1,000"), price: idOf(tags, "$95.50") },
      { from: idOf(tags, "1001"), to: idOf(tags, "1400"), price: idOf(tags, "$112.35") },
      { from: idOf(tags, "1401"), to: idOf(tags, "1800"), price: idOf(tags, "$120.20") },
      { from: idOf(tags, "1801"), to: idOf(tags, "2400"), price: idOf(tags, "$130.05") },
    ],
  });
}

describe("numbers in a price list", () => {
  it("gives every number an id, where it came from, and whether it is money or a percentage", () => {
    const { text, tags } = tagNumbers("csv", 'Service,Price\n"Under 1,000 sq ft",$97.50\nWeekly,115\nClub,%5 off\nMonthly,10% off');
    expect(text.split("\n")[1]).toBe("Row 2 | A: Under ⟦n1 1,000⟧ sq ft | B: ⟦n2 $97.50⟧");
    expect([...tags.values()].map((t) => [t.value, t.ref, t.money, t.percent])).toEqual([
      [1000, "Row 2, column A", false, false],
      [97.5, "Row 2, column B", true, false],
      [115, "Row 3, column B", true, false],
      [5, "Row 4, column B", false, true],
      [10, "Row 5, column B", false, true],
    ]);
  });

  it("numbers lines of pasted text as a person counts them", () => {
    const { text } = tagNumbers("text", "Our prices\n\nDeep clean $280");
    expect(text).toBe("Line 1 | Our prices\nLine 3 | Deep clean ⟦n1 $280⟧");
  });
});

describe("checking what the model proposed", () => {
  it("turns a grid into one service with a price for each size, read from the file, whose sizes meet", () => {
    const { tags } = tagNumbers("csv", GRID);
    const out = checkArrangement(answer({ services: [weekly(tags)] }), tags, GRID);
    expect(out.services[0]).toMatchObject({ method: "size_bands", schedule: "every_7_days", needsPrice: false, unclear: [] });
    expect(out.services[0].bands).toEqual([
      { from: 0, to: 1001, amountCents: 9550, ref: "Row 2, column B" },
      { from: 1001, to: 1401, amountCents: 11235, ref: "Row 9, column B" },
      { from: 1401, to: 1801, amountCents: 12020, ref: "Row 16, column B" },
      { from: 1801, to: 2401, amountCents: 13005, ref: "Row 22, column B" },
    ]);
  });

  it("names every amount nothing uses, and not the ones it was told are something else", () => {
    const list = "Standard clean $150\nOven $30\nGift box worth $50\nMystery $12";
    const { tags } = tagNumbers("text", list);
    const out = checkArrangement(answer({ services: [service({ name: "Standard clean", price: "n1" })], extras: [{ label: "Oven", price: "n2", per: "visit", itemWord: "", services: [0] }], left: [{ text: "Gift box", why: "A membership benefit", numbers: ["n3"] }] }), tags, list);
    expect(out.missed).toEqual([{ text: "$12", ref: "Line 4" }]);
    expect(out.extras[0]).toMatchObject({ priceCents: 3000, serviceIds: ["s1"], ref: "Line 2" });
  });

  it("keeps nothing the file doesn't say: a made-up id, an amount in the wording, or tasks of its own", () => {
    const list = "Standard clean $150, kitchen and bathrooms\nHelp $60 per hour";
    const { tags } = tagNumbers("text", list);
    const out = checkArrangement(
      answer({ services: [service({ name: "Standard clean", price: "n99", summary: "A clean from $120.", included: ["Clean the kitchen", "Polish silverware", "Bathrooms"] }), service({ name: "Help", method: "hourly_unclear", price: "n2" })], extras: [{ label: "Windows", price: "$8", per: "item", itemWord: "window", services: [] }] }),
      tags,
      list,
    );
    expect(out.services[0]).toMatchObject({ method: "custom_quote", price: null, needsPrice: true, summary: "", included: ["Clean the kitchen", "Bathrooms"] });
    expect(out.services[1]).toMatchObject({ method: "hourly_unclear", price: { amount: 6000, ref: "Line 2" } });
    expect(out.extras).toEqual([]);
    expect(out.missed).toEqual([{ text: "$150", ref: "Line 1" }]);
  });

  it("says where sizes leave a hole or overlap, and never uses a price as a size", () => {
    const list = "0-1000 sq ft $100\n1500-2000 sq ft $200\n1900-2500 sq ft $300";
    const { tags } = tagNumbers("text", list);
    const bands = [
      { from: "n1", to: "n2", price: "n3" },
      { from: "n4", to: "n5", price: "n6" },
      { from: "n7", to: "n8", price: "n9" },
      { from: "n3", to: "", price: "n9" },
    ];
    const [found] = checkArrangement(answer({ services: [service({ method: "size_bands", bands })] }), tags, list).services;
    expect(found.bands).toHaveLength(3);
    expect(found.unclear.join(" ")).toMatch(/1 size could not be matched.*no price between 1,000 and 1,499 sq ft.*overlap at 1,900/);
  });

  it("points extras at the right services when one the model named is left out", () => {
    const list = "Deep clean $280\nOven $30";
    const { tags } = tagNumbers("text", list);
    const out = checkArrangement(answer({ services: [service({ name: "" }), service({ name: "Deep clean", price: "n1" })], extras: [{ label: "Oven", price: "n2", per: "visit", itemWord: "", services: [1] }] }), tags, list);
    expect(out.extras[0].serviceIds).toEqual([out.services[0].id]);
  });
});

describe("prices that aren't one amount per visit", () => {
  const rooms = (list: string, ids: [string, string, string][]) => {
    const { tags } = tagNumbers("text", list);
    return checkArrangement(answer({ services: [service({ method: "bed_bath", rooms: ids.map(([bedrooms, bathrooms, price]) => ({ bedrooms, bathrooms, price })) })] }), tags, list).services[0];
  };

  it("keeps bedroom and bathroom prices when one rule gives back every listed price", () => {
    const found = rooms("1bd/1ba 140, 2bd/2ba 200, 3bd/2ba 240", [["n1", "n2", "n3"], ["n4", "n5", "n6"], ["n7", "n8", "n9"]]);
    expect(found.rooms).toMatchObject({ bedrooms: 1, bathrooms: 1, baseCents: 14000, perBedroomCents: 4000, perBathroomCents: 2000 });
    const spec = normalizeSpec(specFromArranged(found, [], { name: "Regular", category: "residential", file: "x" }));
    expect([[1, 1], [2, 2], [3, 2]].map(([bedrooms, bathrooms]) => quote(spec, { bedrooms, bathrooms, addOns: [] }).totalCents)).toEqual([14000, 20000, 24000]);
  });

  it("never bends bedroom prices to fit: the listed ones are said and the price is left to a person", () => {
    const found = rooms("1bd/1ba 140, 2bd/1ba 170, 2bd/2ba 200, 3bd/2ba 275", [["n1", "n2", "n3"], ["n4", "n5", "n6"], ["n7", "n8", "n9"], ["n10", "n11", "n12"]]);
    expect(found).toMatchObject({ method: "custom_quote", needsPrice: true, price: null });
    expect(found.unclear[0]).toContain("3 bed / 2 bath $275.00");
  });

  it("says so when bathrooms never change on their own", () => {
    const found = rooms("1bd/1ba 140, 2bd/2ba 180", [["n1", "n2", "n3"], ["n4", "n5", "n6"]]);
    expect(found.rooms).toMatchObject({ perBedroomCents: 4000, perBathroomCents: 0 });
    expect(found.unclear[0]).toContain("bathroom alone");
  });

  it("never reads bedrooms as square feet", () => {
    const { tags } = tagNumbers("text", "1 bed 140, 2 bed 180");
    const found = checkArrangement(answer({ services: [service({ method: "size_bands", bands: [{ from: "n1", to: "n3", price: "n2" }] })] }), tags, "1 bed 140, 2 bed 180").services[0];
    expect(found).toMatchObject({ method: "custom_quote", needsPrice: true, bands: [] });
  });

  it("reads .12 a square foot as twelve cents, and a stated minimum of hours", () => {
    const list = "offices .12 a sq ft\nDeep clean $45/hr, 3 hour min";
    const { tags } = tagNumbers("text", list);
    const { services } = checkArrangement(answer({ services: [service({ name: "Offices", method: "per_area", price: "n1" }), service({ name: "Deep clean", method: "hourly_unclear", price: "n2", minimumHours: "n3" })] }), tags, list);
    expect(services[0].price?.amount).toBe(12_000);
    expect(normalizeSpec(specFromArranged(services[1], [], { name: "Deep clean", category: "residential", hourly: "hourly_per_crew", file: "x" })).pricing).toMatchObject({ method: "hourly_per_crew", rateCents: 4500, minimumHours: 3 });
  });

  it("puts a number the model names by id back into the wording", () => {
    const list = "Trash $30 up to 10 bags";
    const { tags } = tagNumbers("text", list);
    const out = checkArrangement(answer({ extras: [{ label: "Trash removal (up to ⟦n2⟧ bags)", price: "n1", per: "visit", itemWord: "", services: [] }] }), tags, list);
    expect(out.extras[0].label).toBe("Trash removal (up to 10 bags)");
  });
});

describe("a draft from a proposed service", () => {
  it("prices every size exactly as the file does, asks for an estimate above the largest, and takes nothing more off for the schedule", () => {
    const { tags } = tagNumbers("csv", GRID);
    const out = checkArrangement(answer({ services: [weekly(tags)], extras: [{ label: "Blinds", price: idOf(tags, "$5"), per: "item", itemWord: "blind", services: [0] }] }), tags, GRID);
    const spec = normalizeSpec(specFromArranged(out.services[0], out.extras, { name: "Weekly cleaning", category: "residential", file: "prices.csv" }));
    const total = (area: number) => quote(spec, { area, schedule: "every_7_days", addOns: [] }).totalCents;
    expect([999, 1000, 1001, 1400, 1401, 2400].map(total)).toEqual([9550, 9550, 11235, 11235, 12020, 13005]);
    expect(quote(spec, { area: 2401, addOns: [] }).outcome).toBe("walkthrough");
    expect(spec.addOns).toEqual([{ id: "blinds", label: "Blinds", priceCents: 500, per: "item", itemWord: "blind", laborMinutes: 30, maxQuantity: 20 }]);
    expect(spec.illustrative).toBe(false);
  });

  it("holds a service with no stated price as unfinished, and one priced after a visit as it is", () => {
    const list = "Office cleaning\nPost construction: we must assess the job";
    const { tags } = tagNumbers("text", list);
    const { services } = checkArrangement(answer({ services: [service({ name: "Office cleaning" }), service({ name: "Post-construction cleaning", method: "custom_quote" })] }), tags, list);
    const spec = (i: number) => normalizeSpec(specFromArranged(services[i], [], { name: services[i].name, category: "commercial", file: "x" }));
    expect(spec(0).illustrative).toBe(true);
    expect(spec(1)).toMatchObject({ illustrative: false, pricing: { method: "custom_quote", fromCents: null } });
  });
});

/** The real model on a grid like the ones companies send. Skipped unless AI_EVAL=1 and a key are set by hand. */
describe.skipIf(process.env.AI_EVAL !== "1")("live: organizing a price grid", () => {
  it("finds each frequency as a service with every size, and the extras", { timeout: 280_000 }, async () => {
    const { text, tags } = tagNumbers("csv", GRID);
    const outcome = await arrangeWithModel(text);
    if (!outcome.ok) throw new Error(outcome.why);
    const out = checkArrangement(outcome.raw, tags, GRID);
    const prices = out.services.filter((s) => s.method === "size_bands").map((s) => s.bands.map((b) => b.amountCents));
    for (const row of [[9550, 11235, 12020, 13005], [11025, 12145, 13590, 14895], [16075, 18060, 22055, 23085], [21540, 23015, 25065, 26035], [30010, 37070, 39080, 43015]]) expect(prices).toContainEqual(row);
    expect(prices).toHaveLength(5);
    expect(out.services.map((s) => s.schedule)).toEqual(expect.arrayContaining(["every_7_days", "every_14_days", "every_28_days"]));
    expect(out.extras.map((e) => e.priceCents)).toEqual(expect.arrayContaining([3000, 3500, 500, 800, 3200, 2800, 2500, 4000, 6500]));
    expect(out.missed).toEqual([]);
  });
});

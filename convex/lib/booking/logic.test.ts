import { describe, expect, it } from "vitest";

import { TEMPLATES } from "../services/templates";
import { defaultDefinition } from "./definition";
import { detailQuestions, price, quoteInputFor, sizeAnswer, sizeComplete, sizePlan, type Selection } from "./logic";

const chosen = (serviceKey: string): Selection => ({ serviceKey, addOns: [], answers: {} });
const money = { taxRateBps: 0, taxable: false, policy: null };
const HOME = { area: 1200, bedrooms: 3, bathrooms: 2, halfBaths: 1, beds: 4, units: 5 };

describe("what is asked once a service is chosen", () => {
  it("never asks a size, a room count or how many again, in any template", () => {
    for (const { id, spec: s } of TEMPLATES) {
      const asked = detailQuestions(defaultDefinition("residential"), s, { home: HOME, answers: {} }).map((q) => q.label);
      expect(asked.filter((label) => /sq ft|bedrooms|bathrooms|beds|units|loads|get in/i.test(label)), id).toEqual([]);
    }
  });

  it("answers a half bath, and leaves words that only mention a room alone", () => {
    const s = TEMPLATES[0]!.spec;
    expect(sizeAnswer(s, { kind: "number", label: "Bathrooms" }, HOME)).toBe(2.5);
    expect(sizeAnswer(s, { kind: "text", label: "Bedrooms to skip" }, HOME)).toBeUndefined();
    expect(sizeAnswer(s, { kind: "number", label: "Restrooms" }, HOME)).toBeUndefined();
    expect(sizeAnswer(s, { kind: "number", label: "Home size (sq ft)" }, {})).toBeUndefined();
  });

  it("asks the way in privately when the form has no access question of its own", () => {
    const def = defaultDefinition("residential");
    const s = TEMPLATES.find((t) => t.spec.questions.some((q) => q.label === "How will the crew get in"))!.spec;
    expect(detailQuestions(def, s, { home: HOME, answers: {} }).some((q) => /get in/.test(q.label))).toBe(false);
    def.behavior.questions = [];
    expect(detailQuestions(def, s, { home: HOME, answers: {} }).find((q) => /get in/.test(q.label))).toMatchObject({ purpose: "access", required: true });
  });
});

describe("a service priced by the unit", () => {
  const unit = TEMPLATES.find((t) => t.spec.pricing.method === "per_unit" && t.spec.pricing.unitWord === "window")!.spec;
  const rooms = TEMPLATES.find((t) => t.spec.pricing.method === "bed_bath")!.spec;

  it("has its count asked with the size, and is priced by it", () => {
    const plan = sizePlan([unit], [], null);
    expect(plan).toMatchObject({ needed: true, units: { word: "window", required: true } });
    expect([sizeComplete(plan, {}), sizeComplete(plan, { units: 10 })]).toEqual([false, true]);
    expect(price(unit, quoteInputFor(unit, { home: { units: 10 }, selection: chosen("w") }), money).grandTotalCents).toBeGreaterThan(0);
    expect(price(unit, quoteInputFor(unit, { home: {}, selection: chosen("w") }), money).grandTotalCents).toBeNull();
  });

  it("doesn't hold up a customer who may want another service", () => {
    const plan = sizePlan([rooms, unit], [], null);
    expect(plan.units).toMatchObject({ required: false, services: [unit.name] });
    expect(sizeComplete(plan, { area: 1501, sizeKey: "area-1501-2001", bedrooms: 2, bathrooms: 1 })).toBe(true);
  });

  it("asks a form of nothing but windows for no home's size", () => expect(sizePlan([unit], [], null).area).toBeNull());
});

describe("square feet on every home's form", () => {
  const by = (method: string) => TEMPLATES.find((t) => t.spec.pricing.method === method)!.spec;
  const [rooms, bands] = [by("bed_bath"), by("size_bands")];
  const office = { ...by("per_area"), category: "commercial" as const, name: "Office cleaning" };
  const cards = (plan: ReturnType<typeof sizePlan>) => (plan.area?.kind === "cards" ? plan.area.cards.map((c) => c.label) : plan.area);
  const total = (spec: typeof rooms, home: Parameters<typeof sizeComplete>[1]) => price(spec, quoteInputFor(spec, { home, selection: chosen("x") }), money).grandTotalCents;

  it("uses the usual ranges when no service has its own, and they change no price", () => {
    const plan = sizePlan([rooms], [], null);
    expect(cards(plan)).toEqual(["Under 1,000 sq ft", "1,000–1,500 sq ft", "1,501–2,000 sq ft", "2,001–2,500 sq ft", "2,501–3,000 sq ft", "3,001–3,500 sq ft", "3,501–4,000 sq ft", "4,001–4,500 sq ft", "4,501–5,000 sq ft", "5,001+ sq ft"]);
    const home = { bedrooms: 2, bathrooms: 1 };
    expect([sizeComplete(plan, home), sizeComplete(plan, { ...home, sizeKey: "area-5001-up", area: 5001 })]).toEqual([false, true]);
    // A booking under way when its form began to ask is still finished.
    expect(sizeComplete(plan, home, true)).toBe(true);
    expect(total(rooms, { ...home, sizeKey: "area-5001-up", area: 5001 })).toBe(total(rooms, home));
  });

  it("uses a service's own sizes when one has them, also beside an office priced by the square foot", () => {
    if (bands.pricing.method !== "size_bands") throw new Error("not bands");
    const own = bands.pricing.bands.length;
    for (const specs of [[bands], [rooms, bands], [rooms, bands, office]]) {
      const plan = sizePlan(specs, [], null);
      expect(plan.area).toMatchObject({ kind: "cards", usual: false });
      expect((cards(plan) as string[]).length).toBe(own);
    }
  });

  it("prices a square foot from the number typed, or the top of the range", () => {
    const plan = sizePlan([rooms, office], [], null);
    expect(plan.area).toMatchObject({ kind: "cards", usual: true, exactFor: ["Office cleaning"] });
    const range = { sizeKey: "area-1501-2001", area: 1501, areaTo: 2000, bedrooms: 1, bathrooms: 1 };
    expect(quoteInputFor(office, { home: range, selection: chosen("o") }).area).toBe(2000);
    expect(quoteInputFor(office, { home: { ...range, area: 1720, exact: true }, selection: chosen("o") }).area).toBe(1720);
    // The largest range has no top, so there the number is needed.
    const open = { sizeKey: "area-5001-up", area: 5001, bedrooms: 1, bathrooms: 1 };
    expect([sizeComplete(plan, open), sizeComplete(plan, { ...open, area: 7000, exact: true })]).toEqual([false, true]);
  });

  it("has an office alone type its size", () => expect(sizePlan([office], [], null).area).toEqual({ kind: "input", unit: "sq_ft" }));
});

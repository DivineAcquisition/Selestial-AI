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
    expect(sizeComplete(plan, { bedrooms: 2, bathrooms: 1 })).toBe(true);
  });
});

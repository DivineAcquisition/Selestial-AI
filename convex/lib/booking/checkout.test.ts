import { describe, expect, it } from "vitest";
import { bookingArea, bookingPostalCode } from "./area";
import { defaultDefinition } from "./definition";
import { matchesAcceptedPrice, stepsFor } from "./logic";
import { dueNow } from "./settings";
import { connectionTestText } from "../quo/testText";
import { serviceQuestion } from "../sales/words";

const radius = { id: "office", label: "Main", lat: 39.3, lng: -76.6, miles: 10 };
const rules = { serviceAreas: ["02108"], excludedAreas: ["21201"], radii: [radius] };
describe("public booking coverage", () => {
  it.each(["02108", "02108-1234", "021081234", " 02108 1234 "])("preserves an allowed ZIP in %s", (postalCode) => {
    expect(bookingArea(rules, { postalCode })).toBe(true);
  });
  it.each(["", "210", "902100", "hello", "02108-", "02108-22"])("rejects malformed ZIP %s", (code) => {
    expect(bookingPostalCode(code)).toBeNull();
  });
  it("blocks unlisted and excluded ZIPs even inside a circle", () => {
    expect(bookingArea(rules, { postalCode: "21202", ...radius })).toBe(false);
    expect(bookingArea({ ...rules, serviceAreas: [] }, { postalCode: "21201", ...radius })).toBe(false);
  });
  it("does not treat pending radius checks as covered", () => {
    const circles = { ...rules, serviceAreas: [] };
    expect(bookingArea(circles, { postalCode: "21202" })).toBeUndefined();
    expect(bookingArea(circles, { postalCode: "21202", ...radius })).toBe(true);
    expect(bookingArea({ ...circles, radii: [] }, { postalCode: "21202" })).toBe(true);
  });
});
describe("checkout", () => {
  const def = defaultDefinition("residential");
  def.behavior.detailsTiming = "after_payment";
  const facts = { mode: def.behavior.mode, sizeNeeded: false, outOfArea: false, request: false, pays: true };
  it("requires fresh approval if the deposit changes without a change in total", () => {
    const quote = { outcome: "firm", inputHash: "same", grandTotalCents: 14000, dueNowCents: 3500 };
    expect(matchesAcceptedPrice(quote, quote)).toBe(true);
    expect(matchesAcceptedPrice(quote, { ...quote, dueNowCents: 0 })).toBe(false);
  });
  it("stops outside the service area", () => {
    expect(stepsFor(def, { ...facts, outOfArea: true })).toEqual(["location"]);
  });
  it("respects payment first only when a payment can be collected", () => {
    expect(stepsFor(def, facts)).toEqual(["location", "service", "checkout", "details", "confirmation"]);
    for (const over of [{ request: true }, { pays: false }, { detailsFirst: true }]) {
      expect(stepsFor(def, { ...facts, ...over })).toEqual(["location", "service", "details", "checkout", "confirmation"]);
    }
  });
  it("computes the amount in cents for every rule, capping oversized deposits", () => {
    expect(dueNow({ kind: "deposit_percent", percent: 25 }, 14000)).toBe(3500);
    expect(dueNow({ kind: "deposit_fixed", cents: 3100 }, 14000)).toBe(3100);
    expect(dueNow({ kind: "deposit_fixed", cents: 15000 }, 14000)).toBe(14000);
    expect(dueNow({ kind: "full" }, 14000)).toBe(14000);
    expect(dueNow({ kind: "none" }, 14000)).toBe(0);
    expect(dueNow(null, 14000)).toBe(0);
  });
});
it("uses the business identity and a known first name, never a phone as a greeting", () => {
  const voice = { company: "Alpha Cleaning", tone: "warm", signature: null, firstContact: true, channel: "sms" } as const;
  expect(connectionTestText(voice.company)).toMatch(/^Alpha Cleaning/);
  const greeting = serviceQuestion("Dana Brown", voice, []);
  expect(greeting).toContain("Hi Dana, this is Alpha Cleaning");
  expect(greeting).toContain("STOP");
  expect(serviceQuestion("+14105550199", voice, [])).toContain("Hi there");
});

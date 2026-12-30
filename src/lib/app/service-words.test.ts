import { describe, expect, it } from "vitest";

import records from "../../../tests/fixtures/serviceScreens.json";
import { quote } from "../../../convex/lib/services/engine";
import { emptyCosts, profitability, type Costs } from "../../../convex/lib/services/profit";
import { blankSpec, type Spec } from "../../../convex/lib/services/spec";
import { sampleInputs } from "../../../convex/lib/services/store";
import { aboutHours, beforeAfter, changeSays, changeSteps, checked, concernSays, draftSteps, frontSays, inASentence, keepsSay, KIND_ORDER, leadsOf, priceSays, runOf, serviceSays, type Catalog, type View, type Waiting } from "./service-words";
import { olderPlace, partPath, placeOf } from "./services";

// What the server really answered (convex/serviceScreens.test.ts), at each moment and for each role.
const moments = records.moments as unknown as Record<string, { "services:catalog": Catalog; each: Record<string, { "services:service": View }> }>;
const catalog = (at: string) => moments[at]!["services:catalog"];
const one = (at: string, name: string) => (moments[at]!.each[name] ?? moments.waiting!.each[name])!["services:service"];
const day = () => "Jan 5";

describe("the front page's one answer", () => {
  it("says what needs the reader, in the words for who they are", () => {
    expect(frontSays(catalog("waiting"), false)).toBe("One price needs your yes.");
    expect(frontSays(catalog("several"), false)).toBe("3 prices need your yes.");
    expect(frontSays(catalog("manager"), false)).toBe("Rae has your new price.");
    expect(frontSays(catalog("office"), false)).toBe("What you can offer.");
    expect(frontSays(catalog("first"), false)).toBe("What do you sell?");
    expect(frontSays(catalog("first"), true)).toBe("Selestial is writing your services.");
  });

  it("says every price is live only when nothing waits and nothing is unfinished", () => {
    const clear = catalog("clear");
    expect(frontSays(clear, false)).toBe("Window cleaning isn’t finished.");
    expect(frontSays({ ...clear, services: clear.services.filter((row) => row.status !== "draft") }, false)).toBe("Every price is live.");
  });

  it("leads with what needs a yes, never shows office staff a change, and leaves one that changed since out of nothing", () => {
    expect(leadsOf(catalog("several")).map((lead) => lead.kind)).toEqual(["yes", "yes", "yes"]);
    expect(leadsOf(catalog("manager"))[0]).toMatchObject({ kind: "sent" });
    expect(leadsOf(catalog("office"))).toEqual([]);
    expect(catalog("office").services.every((row) => row.waiting === null && row.keeps === null)).toBe(true);
  });

  it("names the price that keeps the least, and what would be enough, to the Owner alone", () => {
    expect(keepsSay(catalog("waiting"))).toMatchObject({ good: false, title: "Linen service keeps too little", detail: "$8 of $54, $72 would keep 35%. 1 more" });
    expect(keepsSay(catalog("manager"))).toBeNull();
    expect(keepsSay(catalog("office"))).toBeNull();
    const all = catalog("waiting");
    expect(keepsSay({ ...all, services: all.services.filter((row) => row.keeps && !row.keeps.low) })).toMatchObject({ good: true, title: "They all keep at least 35%" });
    expect(keepsSay({ ...all, keepAtLeast: null })).toBeNull();
  });
});

describe("a change on its way", () => {
  const waiting = one("waiting", "std").waiting as Waiting;

  it("draws who changed it, who really checked it, whose yes it is, and what comes after", () => {
    const steps = changeSteps(waiting, { canPublish: true, owner: null }, day);
    expect(steps.map((step) => [step.label, step.at])).toEqual([["Dana changed it", "done"], ["Fits a day", "done"], ["Your yes", "now"], ["Live", "next"]]);
    // Sales and Retention don't check prices yet, so they are never drawn as if they had.
    expect(checked(waiting.checks).map((check) => check.agent)).toEqual(["dispatch"]);
    expect(waiting.checks.map((check) => check.agent)).toContain("sales");
  });

  it("puts the Owner's face on the yes for a Manager, and the date on what comes after", () => {
    const steps = changeSteps({ ...waiting, mine: true, effectiveAt: 1 }, { canPublish: false, owner: "Rae" }, day);
    expect(steps[0]!.label).toBe("You changed it");
    expect(steps.at(-2)).toMatchObject({ label: "Rae’s yes", face: { kind: "person", name: "Rae" }, at: "now" });
    expect(steps.at(-1)).toMatchObject({ label: "Live", under: "Jan 5" });
  });

  it("says the same amount on every job once, and the usual job when they move differently", () => {
    expect(changeSays(waiting)).toBe("$12 more on every job");
    expect(changeSays({ ...waiting, prices: [{ ...waiting.prices[0]!, after: 20000 }, waiting.prices[1]!] })).toBe("3 bed, 2 bath, $190 to $202");
    expect(changeSays({ ...waiting, kind: "archive" })).toBe("Stop offering it");
    expect(changeSays({ ...waiting, prices: waiting.prices.map((row) => ({ ...row, after: row.before })), usual: { label: "x", wasCents: 1, nowCents: 1 } })).toBe("Same price, other changes");
    expect(changeSays({ ...waiting, was: null })).toBe("A new service");
  });

  it("says what an agent isn't sure about from the change's own figures, and what would settle it", () => {
    const spec = one("waiting", "std").draft!.spec;
    const slow: Spec = { ...spec, pricing: { ...spec.pricing, baseLaborMinutes: 330 } as Spec["pricing"] };
    const check = { agent: "dispatch" as const, status: "concern" as const, title: "", detail: "", suggestion: { label: "Set the default crew to 2", field: "team.crewSize", value: 2 } };
    expect(concernSays(check, slow)).toMatchObject({ says: "Dispatch says it takes too long.", fix: { title: "Send 2 cleaners, and it takes about 3½ hours", yes: "Send 2", no: "Keep 1" } });
    expect(concernSays({ ...check, suggestion: null }, spec)).toEqual({ says: "Dispatch isn’t sure about it.", fix: null });
  });

  it("says who wrote a draft and the one thing next", () => {
    const base = { by: "Rae Owner", mine: true, isNew: true, prepared: true, priced: false, left: 2, checks: [], canPublish: true, owner: null };
    expect(draftSteps(base).map((step) => step.label)).toEqual(["Selestial wrote it", "Your price", "Live"]);
    expect(draftSteps({ ...base, priced: true }).map((step) => step.label)).toEqual(["Selestial wrote it", "2 things left", "Live"]);
    expect(draftSteps({ ...base, isNew: false, prepared: false, priced: true, left: 0, canPublish: false, owner: "Rae" }).map((step) => step.label)).toEqual(["You changed it", "Send it", "Rae’s yes", "Live"]);
  });

  it("reads a change line as what it is, what it was and what it becomes", () => {
    expect(beforeAfter("Base price: $140.00 → $152.50.")).toEqual({ label: "Base price", before: "$140", after: "$152.50" });
    expect(beforeAfter("Default crew: 1 → 2.")).toEqual({ label: "Default crew", before: "1", after: "2" });
    expect(beforeAfter("Rush switched on.")).toBeNull();
  });
});

describe("how a service runs", () => {
  const facts = (view: View, over: Partial<Parameters<typeof runOf>[1]> = {}) => ({ forms: view.forms, status: view.service.status, live: view.live !== null, costs: null, canSeeCosts: false, ...over });

  it("goes from booking to the clean, each from the service itself, and never shows a Manager what is left", () => {
    const view = one("waiting", "std");
    expect(runOf(view.live!.spec, facts(view)).map((step) => [step.title, step.big, step.detail])).toEqual([["They book", "Online", "2 booking forms"], ["They pay", "$190", "3 bed, 2 bath"], ["Dispatch sends", "1 cleaner", "About 3½ hours"], ["They clean", "6 tasks", "2 need a photo"]]);
    expect(runOf(view.live!.spec, facts(view, { canSeeCosts: true })).at(-1)).toMatchObject({ title: "You keep", big: "?", off: true });
  });

  it("asks for a price and looks first when that is how it is priced", () => {
    const view = one("waiting", "office");
    const quoted: Spec = { ...view.live!.spec, pricing: { method: "custom_quote", fromCents: null, laborMinutes: 180 } };
    expect(runOf(quoted, facts(view, { forms: [{ live: true }] })).slice(0, 3).map((step) => [step.title, step.big])).toEqual([["They ask", "For a price"], ["You look", "First"], ["They pay", "Your price"]]);
  });

  it("marks what a new one is missing, and everything about one that stopped", () => {
    const fresh = one("waiting", "windows");
    expect(runOf(fresh.draft!.spec, facts(fresh)).map((step) => step.big)).toEqual(["Not yet", "Set it", "1 cleaner", "5 tasks"]);
    const stopped = one("waiting", "gutter");
    expect(runOf(stopped.live!.spec, facts(stopped)).every((step) => step.off)).toBe(true);
    expect(runOf(stopped.live!.spec, facts(stopped))[0]).toMatchObject({ big: "Not now" });
  });

  it("says one sentence over it at every moment", () => {
    const std = one("waiting", "std");
    expect(serviceSays(std, std.draft!.spec, null)).toBe("$190 becomes $202?");
    expect(serviceSays(one("manager", "std"), std.draft!.spec, null)).toBe("Rae has your new price.");
    expect(serviceSays(one("clear", "std"), std.live!.spec, null)).toBe("How a standard clean runs.");
    expect(serviceSays({ ...std, waiting: null }, std.draft!.spec, { changes: 2, left: 0, priced: true })).toBe("2 changes so far.");
    const fresh = one("waiting", "windows");
    expect(serviceSays(fresh, fresh.draft!.spec, { changes: 1, left: 2, priced: false })).toBe("It needs a price.");
    expect(serviceSays(fresh, fresh.draft!.spec, { changes: 1, left: 0, priced: true })).toBe("It’s ready to go live.");
    expect(serviceSays(one("waiting", "gutter"), blankSpec("residential"), null)).toBe("You stopped offering it.");
  });

  it("puts names and time in plain words", () => {
    expect([inASentence("Standard clean"), inASentence("Office cleaning"), inASentence("Airbnb Turnover"), inASentence("Linen service")]).toEqual(["a standard clean", "office cleaning", "Airbnb Turnover", "linen service"]);
    expect([aboutHours(0), aboutHours(33), aboutHours(60), aboutHours(140), aboutHours(210)]).toEqual(["No time set", "About 35 minutes", "About 1 hour", "About 2½ hours", "About 3½ hours"]);
    expect(KIND_ORDER.slice(0, 3)).toEqual(["residential", "short_term_rental", "commercial"]);
  });
});

describe("a service's own addresses", () => {
  const params = (query: string) => new URLSearchParams(query);
  it("keeps every older link working, opening the page that does it now", () => {
    expect(olderPlace("", params("finish=1"))).toEqual({ part: "finish" });
    expect(olderPlace("", params("panel=review"))).toEqual({ open: "review" });
    expect(olderPlace("", params("panel=assistant"))).toEqual({ open: "assistant" });
    expect(olderPlace("", params("panel=preview"))).toEqual({ open: "customers" });
    expect([olderPlace("#price", params("")), olderPlace("#service", params("")), olderPlace("#booking", params(""))]).toEqual([{ part: "price" }, { part: "included" }, { part: "booking" }]);
    expect(olderPlace("", params("part=price"))).toBeNull();
  });
  it("sends each check to the page where it is fixed", () => {
    expect(["name", "included", "addOns.0", "modifiers.area", "pricing.bands", "team.crewSize", "requirements", "str.checkoutTime", "questions"].map((field) => placeOf(field)?.part)).toEqual(["included", "included", "extras", "when", "price", "team", "team", "guests", "booking"]);
    expect(placeOf("illustrative")).toBeNull();
    expect(partPath("s1", "price", "method")).toBe("/app/services/s1?part=price&open=method");
    expect(partPath("s1")).toBe("/app/services/s1");
  });
});

describe("whether a price is a good one", () => {
  const says = (cents: number, over: Partial<Costs>) => {
    const spec: Spec = { ...blankSpec("residential"), name: "Standard clean", pricing: { method: "fixed", amountCents: cents, laborMinutes: 120 } };
    const costs: Costs = { ...emptyCosts(), pay: { model: "hourly", hourlyCents: 2000, burdenPercent: 0 }, ...over };
    return priceSays(profitability(quote(spec, sampleInputs(spec)[0]!.input), costs)!, costs);
  };

  it("is fine only when it keeps enough and isn't smaller than the smallest job they'd take", () => {
    expect(says(10000, { floorMarginPercent: 35 })).toEqual({ low: false, title: "This price is fine", share: "It keeps 60% of the price, 150% on top of its costs." });
    expect(says(5000, { floorMarginPercent: 35 })).toMatchObject({ low: true, title: "It keeps 20%. You want 35%" });
    expect(says(10000, { floorMarginPercent: 35, minimumJobCents: 12000 })).toMatchObject({ low: true, title: "It’s under your smallest job, $120" });
  });

  it("says when a price loses money, and when no price could keep what they want", () => {
    expect(says(3000, { floorMarginPercent: 35 })).toMatchObject({ low: true, title: "It costs more than it brings", share: null });
    expect(says(10000, { pay: { model: "revenue_share", sharePercent: 70 }, floorMarginPercent: 35 })).toMatchObject({ low: true, title: "No price can keep 35%" });
  });

  it("doesn't judge a price nobody set a limit for", () => {
    expect(says(10000, {})).toMatchObject({ low: false, title: "It keeps 60%" });
  });
});

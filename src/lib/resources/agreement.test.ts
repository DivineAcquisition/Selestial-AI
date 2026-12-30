import { describe, expect, it } from "vitest";

import { clause } from "../../../convex/lib/agreements/clauses";
import { variable } from "../../../convex/lib/agreements/variables";
import { agreementText, BLANK, blanksOf, clauseText, pieces } from "./agreement";
import { AGREEMENTS } from "./agreement-text";
import { canOpen, publishedResources, RESOURCES } from "./content";

const page = RESOURCES["cleaning-service-agreement"];

describe("the cleaning service agreement", () => {
  it("is published, open on the live site, and led to from the pages before it", () => {
    expect(publishedResources().map((resource) => resource.id)).toContain(page.id);
    expect(canOpen(page, { VERCEL_ENV: "production" })).toBe(true);
    expect(publishedResources().filter((resource) => resource.related.includes(page.id)).map((resource) => resource.id)).toEqual(["commercial-cleaning-bid-calculator", "cleaning-quote-follow-up"]);
    // A draft of any other page still doesn't open there.
    expect(canOpen({ ...page, status: "draft" }, { VERCEL_ENV: "production" })).toBe(false);
    expect(canOpen({ ...page, status: "draft" }, { VERCEL_ENV: "preview" })).toBe(true);
  });

  it("says what it is: a general template, never advice, and never that a lawyer checked it", () => {
    const words = JSON.stringify([page, AGREEMENTS]);
    expect(page.questions.find((row) => row.q === "Is this legal advice?")!.a).toMatch(/^No\. It’s a general template/);
    expect(words).not.toMatch(/lawyer|attorney|reviewed by|legally binding|guarantee/i);
  });

  it("suggests the right thing for a single clean", () => {
    const [regular, once] = AGREEMENTS.map((agreement) => agreementText(agreement, {}));
    expect(regular).toContain("Service is [every two weeks]");
    expect(once).toContain("Service is [one time], during [9am to 1pm]");
    expect(once).not.toContain("every two weeks");
  });

  it("is the product's own wording, untouched", () => {
    for (const agreement of AGREEMENTS) for (const row of agreement.clauses) expect({ title: row.title, body: row.body }).toEqual({ title: clause(row.key).title, body: clause(row.key).body });
  });

  it("has a named blank for everything there is to fill in, and nothing left to confirm", () => {
    const used = new Set(AGREEMENTS.flatMap(blanksOf));
    for (const blank of used) {
      expect(BLANK[blank], blank).toBeDefined();
      expect(() => variable(blank), blank).not.toThrow();
    }
    expect(Object.keys(BLANK).filter((blank) => !used.has(blank))).toEqual([]);
    for (const agreement of AGREEMENTS) for (const row of agreement.clauses) expect(row.body, row.key).not.toMatch(/\[\[|TO CONFIRM/);
  });

  it("leaves out the terms whose rules differ most by state", () => {
    const keys = AGREEMENTS.flatMap((agreement) => agreement.clauses.map((row) => row.key));
    for (const key of ["auto_renewal", "deposit", "late_fee"]) expect(keys).not.toContain(key);
  });

  it("fills in what's typed, everywhere it appears, and brackets what isn't", () => {
    const parties = clause("parties").body;
    expect(clauseText(parties, { companyName: "Bright Oak LLC" })).toBe("This agreement is between Bright Oak LLC (the “Company”) and [customer’s name] (the “Customer”).");
    expect(pieces(parties).map((piece) => piece.text || `{{${piece.blank}}}`).join("")).toBe(parties);
    const copy = agreementText(AGREEMENTS[0], { companyName: "Bright Oak LLC" });
    expect(copy.startsWith("Cleaning service agreement: regular cleaning\n")).toBe(true);
    expect(copy.match(/Bright Oak LLC/g)!.length).toBeGreaterThan(1);
    expect(copy).not.toMatch(/\{\{|undefined/);
  });
});

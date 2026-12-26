import { describe, expect, it } from "vitest";

import { clause } from "../../../convex/lib/agreements/clauses";
import { variable } from "../../../convex/lib/agreements/variables";
import { agreementText, BLANK, blanksOf, clauseText, pieces } from "./agreement";
import { agreementFingerprint, AGREEMENTS, LEGAL_REVIEW } from "./agreement-text";
import { canOpen, publishedResources, RESOURCES } from "./content";

const page = RESOURCES["cleaning-service-agreement"];

describe("the cleaning service agreement", () => {
  it("can't be published until a lawyer has reviewed these exact words", () => {
    if (page.status === "published") {
      expect(LEGAL_REVIEW, "Record the legal review in agreement-text.ts first").not.toBeNull();
      expect(LEGAL_REVIEW!.fingerprint, "The wording changed after it was reviewed").toBe(agreementFingerprint());
    } else {
      expect(publishedResources().map((resource) => resource.id)).not.toContain(page.id);
      expect(canOpen(page, { VERCEL_ENV: "production" })).toBe(false);
      expect(canOpen(page, { VERCEL_ENV: "preview" })).toBe(true);
    }
    // Nothing on the live site leads to it before then.
    for (const resource of publishedResources()) if (page.status === "draft") expect(resource.related).not.toContain(page.id);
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
    const copy = agreementText(AGREEMENTS[0], { companyName: "Bright Oak LLC" }, "DRAFT");
    expect(copy.startsWith("DRAFT\n")).toBe(true);
    expect(copy.match(/Bright Oak LLC/g)!.length).toBeGreaterThan(1);
    expect(copy).not.toMatch(/\{\{|undefined/);
  });
});

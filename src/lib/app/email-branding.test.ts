import { describe, expect, it } from "vitest";

import { companyLetter } from "../../../convex/lib/email/templates/company";
import { choicesFrom, DEFAULT_DRAFT, draftFrom, draftProblems, isDefault, previewBrand } from "./email-branding";
import { mayOpen, menuSectionForPath, searchSections, sectionById, sectionForPath } from "./settings";

const brand = { name: "Alpha Cleaning", accent: "#0B5D3B", address: "1 Market St, San Francisco, CA 94105", logoUrl: "https://files.example/company.png" };

describe("the Email branding form", () => {
  it("round-trips what is saved, an empty color meaning the company's own", () => {
    const draft = draftFrom({ logoSource: "company", accent: "#0B5D3B", header: "dark", layout: "banner", logoAlign: "center" });
    expect(draft).toMatchObject({ accent: "#0B5D3B", button: "", logo: null });
    expect(choicesFrom(draft)).toEqual({ logoSource: "company", accent: "#0B5D3B", header: "dark", layout: "banner", logoAlign: "center" });
  });

  it("starts from, and goes back to, an email exactly like one with no branding", () => {
    expect(isDefault(draftFrom(null))).toBe(true);
    expect(isDefault({ ...DEFAULT_DRAFT, header: "dark" })).toBe(false);
    const input = { text: "Hello Sam.\n\nhttps://example.com/a", reason: "Why.", action: "Open" };
    expect(companyLetter({ brand: previewBrand(brand, DEFAULT_DRAFT, null), ...input })).toEqual(companyLetter({ brand, ...input }));
  });

  it("says why a draft can't be saved, and previews the company's own color until a typed one is usable", () => {
    expect(draftProblems(DEFAULT_DRAFT)).toEqual([]);
    expect(draftProblems({ ...DEFAULT_DRAFT, accent: "#FFFF66" })[0]).toMatch(/too light/);
    expect(draftProblems({ ...DEFAULT_DRAFT, button: "#12" })[0]).toMatch(/must be a color/);
    expect(draftProblems({ ...DEFAULT_DRAFT, logoSource: "custom" })[0]).toMatch(/Upload a logo/);
    expect(previewBrand(brand, { ...DEFAULT_DRAFT, accent: "#FFFF66" }, null).accent).toBe("#0B5D3B");
    expect(previewBrand(brand, { ...DEFAULT_DRAFT, accent: "#1F3A93" }, null).accent).toBe("#1F3A93");
  });

  it("is a page under Email & texting, for Owners and Managers, found by what people would type", () => {
    expect(sectionForPath("/app/settings/email-branding")?.id).toBe("email-branding");
    expect(menuSectionForPath("/app/settings/email-branding")?.id).toBe("messaging");
    for (const words of ["logo", "email color", "branding"]) expect(searchSections(words).map((row) => row.id), words).toContain("email-branding");
    const section = sectionById("email-branding")!;
    expect([mayOpen(section, "owner"), mayOpen(section, "manager"), mayOpen(section, "office")]).toEqual([true, true, false]);
  });
});

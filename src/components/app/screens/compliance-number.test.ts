import { describe, expect, it } from "vitest";

import { formatUsPhone } from "@/components/ui/fields";

import { e164 } from "../../../../convex/lib/compliance/profile";
import { internationalNumber, shownNumber } from "./compliance";

describe("the texting number", () => {
  it("is sent in the international form the texting provider stores", () => {
    expect(internationalNumber("(512) 555-0100")).toBe("+15125550100");
    expect(internationalNumber("+1 512 555 0100")).toBe("+15125550100");
    expect(internationalNumber("15125550100")).toBe("+15125550100");
    // Anything that isn't a US number is left as typed, for the server to explain.
    expect(internationalNumber(" +44 20 7946 0958 ")).toBe("+44 20 7946 0958");
    expect(internationalNumber("+65 1234 5678")).toBe("+65 1234 5678");
    expect(internationalNumber("")).toBe("");
  });
});

describe("a phone number in Company profile and Email & texting", () => {
  it("is shown the way the field writes it", () => {
    expect(shownNumber("+15125550100")).toBe("(512) 555-0100");
    expect(shownNumber("+6512345678")).toBe("+6512345678");
    expect(shownNumber(undefined)).toBe("");
  });

  it("is accepted however it was typed, after the field has rewritten it", () => {
    for (const typed of ["+15125550100", "5125550100", "512-555-0100", "1 (512) 555-0100"]) {
      expect(e164(internationalNumber(formatUsPhone(typed)), "The support phone")).toBe("+15125550100");
    }
  });
});

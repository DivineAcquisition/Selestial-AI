import { describe, expect, it } from "vitest";

import { internationalNumber } from "./compliance";

describe("the texting number", () => {
  it("is sent in the international form the texting provider stores", () => {
    expect(internationalNumber("(512) 555-0100")).toBe("+15125550100");
    expect(internationalNumber("+1 512 555 0100")).toBe("+15125550100");
    expect(internationalNumber("15125550100")).toBe("+15125550100");
    // Anything that isn't a US number is left as typed, for the server to explain.
    expect(internationalNumber(" +44 20 7946 0958 ")).toBe("+44 20 7946 0958");
    expect(internationalNumber("")).toBe("");
  });
});

import { describe, expect, it } from "vitest";

import type { PaymentPolicy } from "../../../convex/lib/booking/schema";
import { normalizePolicy } from "../../../convex/lib/booking/settings";
import { DEFAULT_HOLD, effectOf, presetOf, splitOf, withPreset } from "./protection";

const fixed: PaymentPolicy = { id: "own", label: "Own deposit", kind: "deposit_fixed", cents: 8000, balanceTerms: "After the visit." };
const later: PaymentPolicy = { id: "later", label: "Later", kind: "none", balanceTerms: "Invoiced after the visit." };

describe("presets", () => {
  it("keeps a deposit the Owner already chose, and adds 25% only when there is none", () => {
    expect(withPreset([fixed, later], "protected", DEFAULT_HOLD)).toEqual([{ ...fixed, hold: DEFAULT_HOLD }, later]);
    expect(withPreset([later], "protected", DEFAULT_HOLD)[1]).toMatchObject({ kind: "deposit_percent", percent: 25, hold: DEFAULT_HOLD });
  });
  it("moves between presets and back to exactly the policies there were", () => {
    const there = withPreset([fixed, later], "card_on_file", DEFAULT_HOLD);
    expect(there).toEqual([fixed, { ...later, hold: DEFAULT_HOLD }]);
    expect(presetOf(there, true)).toBe("card_on_file");
    expect(withPreset(there, "traditional", DEFAULT_HOLD)).toEqual([fixed, later]);
    expect(presetOf([fixed], undefined)).toBe("traditional");
    // A rule left on a policy means nothing while the switch is off.
    expect(presetOf(withPreset([fixed], "protected", DEFAULT_HOLD), undefined)).toBe("traditional");
  });
  it("splits $300 as checkout does", () => {
    expect(splitOf(withPreset([], "protected", DEFAULT_HOLD)[0]!, 30000)).toEqual({ todayCents: 7500, heldCents: 22500 });
    expect(splitOf(withPreset([], "card_on_file", DEFAULT_HOLD)[0]!, 30000)).toEqual({ todayCents: 0, heldCents: 30000 });
    expect(effectOf({ ...fixed, hold: DEFAULT_HOLD }, false)).toBe("$80.00 today. After the visit.");
  });
});

describe("saved terms", () => {
  it("get a new version when they change, and keep it when they don't", () => {
    const first = normalizePolicy({ ...fixed, hold: DEFAULT_HOLD });
    expect(first.hold).toEqual({ ...DEFAULT_HOLD, version: 1 });
    expect(normalizePolicy({ ...fixed, label: "Renamed", hold: DEFAULT_HOLD }, first).hold!.version).toBe(1);
    expect(normalizePolicy({ ...fixed, cents: 9000, hold: DEFAULT_HOLD }, first).hold!.version).toBe(2);
    expect(normalizePolicy({ ...fixed, hold: { ...DEFAULT_HOLD, leadHours: 24 } }, first).hold!.version).toBe(2);
    expect(() => normalizePolicy({ ...fixed, hold: { ...DEFAULT_HOLD, leadHours: 12 as never } })).toThrow("24, 48 or 72");
  });
});

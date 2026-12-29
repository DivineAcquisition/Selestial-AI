import { describe, expect, it } from "vitest";

import { badgeOf, fitsOneHold, HOLD_CHANGES, HOLD_STATES, holdDueAt, isProtected, nextTryAt, refusalOf, stageOf } from "./holdRules";

const HOUR = 3_600_000;
const at = Date.UTC(2027, 0, 20, 15);

describe("when a hold is tried", () => {
  it("is first due the lead time before arrival, in elapsed hours across a clock change, or now", () => {
    expect(holdDueAt(at, 48, at - 100 * HOUR)).toBe(at - 48 * HOUR);
    expect(holdDueAt(at, 48, at - 5 * HOUR)).toBe(at - 5 * HOUR);
    // March 14, 2027, New York: 9 am local is 48 elapsed hours after 8 am two days before.
    const spring = Date.UTC(2027, 2, 15, 13);
    expect(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", day: "numeric" }).format(holdDueAt(spring, 48, 0))).toContain("8");
  });

  it("tries again at 24 and 6 hours, three times at most, and never on short notice", () => {
    const first = at - 48 * HOUR;
    expect(nextTryAt({ startsAt: at, firstTryAt: first, lastTryAt: first, attempts: 1 })).toBe(at - 24 * HOUR);
    expect(nextTryAt({ startsAt: at, firstTryAt: first, lastTryAt: at - 24 * HOUR, attempts: 2 })).toBe(at - 6 * HOUR);
    expect(nextTryAt({ startsAt: at, firstTryAt: first, lastTryAt: at - 6 * HOUR, attempts: 3 })).toBeNull();
    // Booked 25 hours ahead: one hour later is too soon, so the last try is what is left.
    expect(nextTryAt({ startsAt: at, firstTryAt: at - 25 * HOUR, lastTryAt: at - 25 * HOUR, attempts: 1 })).toBe(at - 6 * HOUR);
    // The same day: one try, then a person.
    expect(nextTryAt({ startsAt: at, firstTryAt: at - 8 * HOUR, lastTryAt: at - 8 * HOUR, attempts: 1 })).toBeNull();
  });

  it("knows which visits fit inside the shortest hold a network keeps", () => {
    expect(fitsOneHold(at, at + 4 * HOUR, 72)).toBe(true);
    // Two visits a week apart never do.
    expect(fitsOneHold(at, at + 7 * 24 * HOUR, 48)).toBe(false);
  });
});

describe("what a refusal means", () => {
  it.each([
    [{ status: 402, code: "card_declined", declineCode: "insufficient_funds" }, "temporary"],
    [{ status: 402, code: "card_declined", declineCode: "insufficient_funds", adviceCode: "do_not_try_again" }, "card"],
    [{ status: 402, code: "card_declined", declineCode: "generic_decline", adviceCode: "try_again_later" }, "temporary"],
    [{ status: 402, code: "card_declined", declineCode: "generic_decline" }, "card"],
    [{ status: 402, code: "card_declined", declineCode: "stolen_card" }, "card"],
    [{ status: 402, code: "expired_card", declineCode: "expired_card" }, "card"],
    [{ status: 402, code: "authentication_required", declineCode: "authentication_required" }, "authentication"],
    [{ status: 400, code: "resource_missing" }, "no_card"],
    [{ status: 403, code: null }, "account"],
    [{ status: 400, code: "parameter_invalid_integer" }, "invalid"],
  ] as const)("%o is %s", (input, kind) => expect(refusalOf(input)).toBe(kind));
});

describe("what is shown", () => {
  const good = { state: "authorized" as const, capturableCents: 22500, captureBefore: at + 60 * HOUR, checkedAt: at };
  it("says protected only with the provider's word, a deadline late enough, and all of what is owed", () => {
    const end = at + 3 * HOUR;
    expect(isProtected(good, 22500, end, at)).toBe(true);
    for (const less of [{ checkedAt: undefined }, { capturableCents: 22499 }, { captureBefore: undefined }, { captureBefore: at - 1 }, { captureBefore: end + HOUR }, { block: { reason: "concern" as const } }, { state: "authorizing" as const }]) {
      expect(isProtected({ ...good, ...less }, 22500, end, at)).toBe(false);
      expect(badgeOf({ ...good, ...less }, 22500, end, at).label).not.toBe("Payment protected");
    }
  });
  it("has one ending that nothing follows, and a way out of every other state", () => {
    expect(HOLD_STATES.filter((state) => !HOLD_CHANGES[state].length)).toEqual(["captured"]);
    // Nothing that holds or may hold money lets the balance be asked for another way.
    expect(HOLD_STATES.filter((state) => stageOf(state) === undefined)).toEqual(["action_required", "released", "expired", "captured", "failed", "not_needed"]);
  });
});

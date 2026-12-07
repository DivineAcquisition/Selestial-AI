/**
 * Which addresses Prospector may write to, by verification state and where the address came from
 * (docs/prospector/02-architecture.md, Research and contacts). The send path asks the same question again
 * immediately before each email (lib/prospector/gate.ts).
 */
import { describe, expect, it } from "vitest";

import { currentVerification, eligibility, needsVerification } from "./contacts";
import { UNKNOWN_RECHECK_DAYS, VERIFICATION_TTL_DAYS, type EmailOrigin, type Verification } from "./spec";

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2027, 2, 1, 16, 0);

function contact(result: Verification | null, origin: EmailOrigin = "provider_found", daysAgo = 1, extra: { rechecked?: boolean; state?: "candidate" | "active" | "opted_out" | "bounced" | "do_not_contact" } = {}) {
  return {
    email: "pat.lee@harbor-dental.example",
    emailOrigin: origin,
    state: extra.state ?? ("candidate" as const),
    verification: result ? { result, provider: "hunter", checkedAt: NOW - daysAgo * DAY, ...(extra.rechecked ? { rechecked: true } : {}) } : undefined,
  };
}

describe("Prospector contacts: verification and eligibility", () => {
  it("writes only to a valid address, or to one stated on an accept-all domain", () => {
    expect(eligibility(contact("valid"), NOW)).toMatchObject({ ok: true, reason: "Verified." });
    expect(eligibility(contact("valid", "pattern"), NOW)).toMatchObject({ ok: true, reason: "Built from the domain's pattern and verified." });
    for (const origin of ["published", "provided", "provider_found"] as const) expect(eligibility(contact("accept_all", origin), NOW).ok).toBe(true);
    // An accept-all domain says yes to anything, so a guessed address proves nothing.
    expect(eligibility(contact("accept_all", "pattern"), NOW)).toMatchObject({ ok: false, reason: expect.stringContaining("only guessed") });
    expect(eligibility(contact("invalid"), NOW)).toMatchObject({ ok: false, reason: "The address is invalid." });
    expect(eligibility(contact("unknown"), NOW)).toMatchObject({ ok: false, reason: expect.stringContaining("couldn't be checked") });
    expect(eligibility(contact(null), NOW)).toMatchObject({ ok: false, reason: "Not verified yet." });
  });

  it("treats a check older than the limit as stale: not written to, and checked again", () => {
    const old = contact("valid", "provider_found", VERIFICATION_TTL_DAYS + 1);
    expect(currentVerification(old, NOW)).toBe("stale");
    expect(eligibility(old, NOW)).toMatchObject({ ok: false, reason: expect.stringContaining(`more than ${VERIFICATION_TTL_DAYS} days ago`) });
    expect(needsVerification(old, NOW)).toBe(true);
    expect(currentVerification(contact("accept_all", "published", VERIFICATION_TTL_DAYS + 1), NOW)).toBe("stale");
    // A fresh valid check isn't paid for again.
    expect(needsVerification(contact("valid", "provider_found", VERIFICATION_TTL_DAYS - 1), NOW)).toBe(false);
    // An invalid address stays invalid; it is never re-checked into use.
    expect(currentVerification(contact("invalid", "provider_found", VERIFICATION_TTL_DAYS + 1), NOW)).toBe("invalid");
    expect(needsVerification(contact("invalid", "provider_found", VERIFICATION_TTL_DAYS + 1), NOW)).toBe(false);
  });

  it("asks once more about an unknown address a week later, then leaves it alone", () => {
    expect(needsVerification(contact("unknown", "provider_found", UNKNOWN_RECHECK_DAYS - 1), NOW)).toBe(false);
    expect(needsVerification(contact("unknown", "provider_found", UNKNOWN_RECHECK_DAYS + 1), NOW)).toBe(true);
    expect(needsVerification(contact("unknown", "provider_found", UNKNOWN_RECHECK_DAYS + 30, { rechecked: true }), NOW)).toBe(false);
  });

  it("never writes to someone who asked not to be contacted or whose address bounced, however it verified", () => {
    expect(eligibility(contact("valid", "provided", 1, { state: "opted_out" }), NOW)).toMatchObject({ ok: false, reason: "Asked not to be contacted." });
    expect(eligibility(contact("valid", "provided", 1, { state: "do_not_contact" }), NOW)).toMatchObject({ ok: false, reason: "Asked not to be contacted." });
    expect(eligibility(contact("valid", "provided", 1, { state: "bounced" }), NOW)).toMatchObject({ ok: false, reason: expect.stringContaining("bounced") });
    expect(eligibility({ ...contact("valid"), email: undefined }, NOW)).toMatchObject({ ok: false, reason: "No email address yet." });
  });
});

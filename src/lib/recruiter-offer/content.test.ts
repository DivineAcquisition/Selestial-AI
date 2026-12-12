import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { AUTH, NEXT_PARAM, safeNext } from "@/lib/auth/routes";

import { RECRUITER_CTA, RECRUITER_FREE_BILLING, RECRUITER_FREE_CTA_PATH, RECRUITER_FREE_START, RECRUITER_INTRO_NOTE, recruiterFreeShown } from "./content";

describe("the Recruiter offer page's promises", () => {
  it("keeps the free start through sign-up: the destination survives the next= check, marked as free", () => {
    expect(RECRUITER_FREE_CTA_PATH.startsWith(AUTH.signup)).toBe(true);
    const next = new URL(RECRUITER_FREE_CTA_PATH, "https://x.invalid").searchParams.get(NEXT_PARAM);
    expect(safeNext(next)).toBe(RECRUITER_FREE_START);
    expect(new URL(RECRUITER_FREE_START, "https://x.invalid").searchParams.get("offer")).toBe("free");
    // The paid start is unmarked.
    expect(new URL(RECRUITER_CTA.path, "https://x.invalid").searchParams.get(NEXT_PARAM)).toBe("/app/recruiter-start");
  });

  it("reads the page's free switch on its own (Vercel); the workspace reads Convex's", () => {
    expect(recruiterFreeShown({ RECRUITER_FREE: "on" })).toBe(true);
    expect(recruiterFreeShown({})).toBe(false);
  });

  it("never promises the $29 month unconditionally", () => {
    expect(RECRUITER_INTRO_NOTE).toMatch(/Eligible new subscribers/);
    expect(RECRUITER_INTRO_NOTE).toMatch(/shown before you pay/);
  });

  it("does not claim a free messaging allowance the ledger doesn't have, or that credits pay for messages", () => {
    expect(RECRUITER_FREE_BILLING).not.toMatch(/free allowance/i);
    expect(RECRUITER_FREE_BILLING).toMatch(/separate messaging balance, never from your credits/);
  });

  it("guards the workspace: someone who came for free sees no paid start until they choose one", () => {
    const start = readFileSync("src/components/app/recruiter-start.tsx", "utf8");
    const guard = start.indexOf("cameForFree && !state.freeAvailable && !paidChosen");
    expect(guard).toBeGreaterThan(-1);
    // The guard comes before every paid start in the page.
    for (const paid of ["state.eligibility !== \"eligible\" && state.regular", "Start Recruiter for {usd(state.terms.firstMonthCents)}"]) expect(start.indexOf(paid), paid).toBeGreaterThan(guard);
  });
});

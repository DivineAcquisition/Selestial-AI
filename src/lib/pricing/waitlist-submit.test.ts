import { describe, expect, it, vi } from "vitest";

import { submitWaitlist, WAITLIST_ERRORS, WAITLIST_TRAP } from "./waitlist-submit";

const form = (fields: Record<string, string | string[]>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) for (const one of Array.isArray(value) ? value : [value]) data.append(key, one);
  return data;
};
const filled = { plan: "expand", name: "Dana Rivera", email: "dana@example.com", companyName: "Rivera Cleaning", teamSize: "30_74", locations: "2_3", platform: "jobber", reasons: ["new_locations", "other"], otherReason: "Franchise model", phone: "", utm_source: "google" };

describe("the waitlist form's server side", () => {
  it("sends the answers, the separate consent boxes and the campaign, and reports saved only when saved", async () => {
    const save = vi.fn(async () => ({ status: "saved" as const, already: false }));
    expect(await submitWaitlist(form({ ...filled, marketing: "yes" }), "visitor", save)).toEqual({ status: "done", already: false, plan: "expand" });
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ plan: "expand", reasons: ["new_locations", "other"], otherReason: "Franchise model", marketing: true, sms: false, phone: undefined, attribution: expect.objectContaining({ source: "google" }), visitorKey: "visitor" }));
  });

  it("shows the backend's own words for an answer it refused, and plain words for everything else", async () => {
    expect(await submitWaitlist(form(filled), "v", async () => ({ status: "invalid", problem: "Choose your current team size." }))).toEqual({ status: "error", message: "Choose your current team size." });
    expect(await submitWaitlist(form(filled), "v", async () => ({ status: "limited" }))).toEqual({ status: "error", message: WAITLIST_ERRORS.limited });
    expect(await submitWaitlist(form(filled), "v", async () => Promise.reject(new Error("down")))).toEqual({ status: "error", message: WAITLIST_ERRORS.failed });
    expect(await submitWaitlist(form(filled), "v", null)).toEqual({ status: "error", message: WAITLIST_ERRORS.closed });
  });

  it("tells an automated filler nothing and saves nothing", async () => {
    const save = vi.fn();
    expect(await submitWaitlist(form({ ...filled, [WAITLIST_TRAP]: "spam" }), "v", save)).toMatchObject({ status: "done" });
    expect(save).not.toHaveBeenCalled();
  });
});

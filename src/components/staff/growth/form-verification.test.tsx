/** Staff › Growth › Search, "Form checks (Turnstile)": says when there is nothing to go on, and never oversells a small number. */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/app/(product)/staff/growth/search/actions", () => ({ readVerificationSettings: async () => null }));
const { FormVerificationPanel, refusalWords } = await import("./form-verification");

const form = {
  form: "waitlist" as const,
  submissions: 5,
  tests: 1,
  automation: 2,
  outcomes: { passed: 3, missing: 1, unavailable: 1 },
  reasons: { ok: 3, no_token: 1, secret_rejected: 1 },
  business: { saved: 4, not_saved: 1 },
  observed: { saved: 4, wouldRefuse: 1 },
  savedThisWeek: 3,
  savedWeekBefore: 1,
  averageMs: 210,
  last: { at: Date.UTC(2026, 11, 22, 15), host: "www.selestial.io", deployment: "7e879f8" },
  lastPassed: { at: Date.UTC(2026, 11, 22, 14), host: "www.selestial.io", deployment: "7e879f8" },
};
const settings = { environment: "production", deployment: "7e879f8", testKeys: false, problems: [], forms: [{ form: "waitlist" as const, mode: "observe" as const, hosts: ["www.selestial.io"] }] };
const words = (data: { days: number; since: string; daysWithData: number; forms: (typeof form)[] }, site: typeof settings | null) => renderToStaticMarkup(<FormVerificationPanel data={data} settings={site} />).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const data = (forms: (typeof form)[]) => ({ days: 14, since: "2026-12-10", daysWithData: forms.length, forms });

describe("the form checks panel", () => {
  it("says there is no data yet for a form that takes part and has none", () => {
    const text = words(data([]), settings);
    expect(text).toContain("Observing, refuses nobody");
    expect(text).toContain("No verification data yet.");
    expect(text).toContain("Conversion isn’t shown");
  });

  it("shows raw counts, what became of them, what enforcing would have refused, and a key Cloudflare refused", () => {
    const text = words(data([form]), settings);
    for (const part of ["3 passed · 1 no token · 1 Cloudflare trouble", "4 saved · 1 failed to save", "1 of 4 saved while observing (25%). Too few to judge by", "1 labelled Selestial tests, 2 that filled in the hidden field", "Cloudflare refused the secret key (1)", "on www.selestial.io (site 7e879f8)"]) expect(text).toContain(part);
  });

  it("says when no check has ever passed, and when the settings can't be read", () => {
    expect(words(data([{ ...form, lastPassed: null as never }]), null)).toMatch(/No check has passed yet, so the keys are unproven.*settings couldn’t be read/);
    expect(refusalWords({ saved: 0, wouldRefuse: 0 })).toBe("Nothing saved while observing yet.");
    expect(refusalWords({ saved: 100, wouldRefuse: 2 })).toBe("Enforcing would have refused 2 of 100 saved while observing (2%).");
  });
});

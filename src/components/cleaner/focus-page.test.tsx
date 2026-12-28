/**
 * The focused cleaner pages, opened from their own texts: the checklist, and before or after photos. Each
 * shows when and where, the check-in and its one task, and never the way in or the pay.
 *
 * With VISUAL_OUT set, each page is also written as HTML there, to be looked at with the built styles.
 */
import { writeFileSync } from "node:fs";

import { getFunctionName } from "convex/server";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const NOW = Date.UTC(2027, 2, 2, 16, 5);
let answer: unknown = null;
vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => (args === "skip" || getFunctionName(ref) !== "links:job" ? undefined : answer),
  useMutation: () => async () => undefined,
}));
vi.mock("@/components/app/use-now", () => ({ useNow: () => NOW }));

const { FocusPage } = await import("./job-page");

function detail(checkedIn: boolean) {
  return {
    serviceType: "Standard clean",
    scope: "Kitchen, bathrooms, living areas",
    instructions: null,
    when: "Tue, Mar 2 at 10:00 AM",
    duration: "2 hours",
    mustFinishBy: null,
    place: ["3 bedrooms", "2 bathrooms", "About 1,600 sq ft"],
    startsAt: NOW,
    arrivalEndsAt: NOW,
    checkInOpensAt: NOW,
    customerFirstName: "Dana",
    address: { line1: "12 Elm St", line2: undefined, city: "Austin", region: "TX", postalCode: "78701", label: null },
    accessInstructions: null,
    role: "Solo job",
    crewSize: 1,
    crew: [{ name: "Lena", role: "lead", you: true, checkedIn, submitted: false }],
    estimatedPay: null,
    checkedInAt: checkedIn ? NOW : null,
    late: null,
    completion: null,
    returned: null,
    checklist: [
      { id: "i1", section: "Kitchen", label: "Counters wiped", requiresPhoto: false, state: "done", skipReason: null, by: "Lena" },
      { id: "i2", section: "Kitchen", label: "Inside the oven", requiresPhoto: true, state: "pending", skipReason: null, by: null },
      { id: "i3", section: "Bathrooms", label: "Mirror and sink", requiresPhoto: false, state: "pending", skipReason: null, by: null },
    ],
    photos: { before: [], after: [], item: [], issue: [] },
    required: { before: 2, after: 2 },
    reports: [],
    beforeSubmit: ["2 checklist items are not done or skipped."],
  };
}

const page = (purpose: "checklist" | "photos", photoKind: "before" | "after" | null, checkedIn: boolean) => {
  answer = {
    company: "Brightside Cleaning Co.",
    cleanerFirstName: "Lena",
    state: "active",
    asOf: NOW,
    focus: { purpose, photoKind, allowed: purpose === "checklist" ? ["check_in", "checklist", "photos", "complete"] : photoKind === "after" ? ["check_in", "photos", "complete"] : ["check_in", "photos"] },
    detail: detail(checkedIn),
  };
  return renderToStaticMarkup(<FocusPage token="t.k" />);
};

function keep(name: string, markup: string) {
  const out = process.env.VISUAL_OUT;
  if (out) writeFileSync(`${out}/${name}.html`, markup);
}

describe("focused cleaner pages", () => {
  it("the checklist page shows the list and the finish, and no way in or pay", () => {
    const html = page("checklist", null, true);
    keep("cleaner-checklist", html);
    for (const text of ["Your checklist", "Tue, Mar 2 at 10:00 AM", "12 Elm St, Austin", "3 bedrooms", "1 done · 0 skipped · 2 left", "1 of 3 reviewed", "Inside the oven", "Needs a photo", "Finish the job"]) expect(html, text).toContain(text);
    for (const text of ["Getting in", "Estimated pay", "Running late"]) expect(html, text).not.toContain(text);
  });

  it("says why a report came back, and points at the job link for a room's own photos", () => {
    page("checklist", null, true);
    const sent = answer as { detail: ReturnType<typeof detail> };
    answer = { ...(answer as object), detail: { ...sent.detail, returned: { note: "The oven photo is blurred.", at: NOW }, gaps: [{ code: "area_photos", text: "x" }] } };
    const html = renderToStaticMarkup(<FocusPage token="t.k" />);
    expect(html).toContain("The office sent your report back");
    expect(html).toContain("The oven photo is blurred.");
    expect(html).toContain("Before and after photos of a room are added from your job link.");
    expect(html).not.toContain("the photo link we text you");
  });

  it("asks for check-in before the checklist opens", () => {
    const html = page("checklist", null, false);
    expect(html).toContain("Check in");
    expect(html).toContain("The checklist opens when you check in");
    expect(html).not.toContain("Counters wiped");
  });

  it("a before-photos page adds before photos only, and an after-photos page can finish the job", () => {
    const before = page("photos", "before", true);
    keep("cleaner-before-photos", before);
    expect(before).toContain("Before photos");
    expect(before).toContain("0 received, 2 more needed");
    expect(before).not.toContain("After photos");
    expect(before).not.toContain("Finish the job");
    const after = page("photos", "after", true);
    keep("cleaner-after-photos", after);
    expect(after).toContain("After photos");
    expect(after).toContain("Finish the job");
    expect(after).not.toContain("Before photos");
  });
});

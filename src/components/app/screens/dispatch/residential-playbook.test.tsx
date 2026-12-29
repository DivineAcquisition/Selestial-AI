/** The Residential playbook's form over what the real queries answered (tests/fixtures/residentialScreens.json). */
import { readFileSync } from "node:fs";
import path from "node:path";

import { getFunctionName } from "convex/server";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { CompanyProvider } from "@/components/app/company";

import { saidWords } from "./live/logic";
import { draftOf, rulesOf, sameRules } from "./residential-draft";

type Rules = Parameters<typeof draftOf>[0];
const sample = JSON.parse(readFileSync(path.resolve(__dirname, "../../../../../tests/fixtures/residentialScreens.json"), "utf8")) as { now: Record<string, number>; off: { view: { preset: Rules; rules: Rules; reminders: string } & Record<string, unknown>; preview: unknown }; on: { view: { rules: Rules }; preview: unknown } };
let answers: Record<string, unknown> = {};
vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => (args === "skip" ? undefined : answers[getFunctionName(ref)]),
  useMutation: () => async () => undefined,
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/app/agents/dispatch/playbook", useRouter: () => ({ replace: () => undefined, push: () => undefined }), useSearchParams: () => new URLSearchParams() }));
vi.mock("@/components/app/use-now", () => ({ useNow: () => sample.now.planning }));
const { ResidentialPlaybook } = await import("./residential-playbook");

const page = (view: unknown, preview: unknown) => {
  answers = { "dispatchPlaybook:view": view, "dispatchPlaybook:preview": preview };
  const markup = renderToStaticMarkup(
    <CompanyProvider company={{ companyId: "c" as never, name: "Brightside Cleaning Co.", timezone: "America/Chicago", role: "owner" }}>
      <ResidentialPlaybook />
    </CompanyProvider>,
  );
  return markup.replace(/<[^>]+>/g, " ").replace(/&#x27;|&rsquo;|’/g, "'").replace(/\s+/g, " ");
};

describe("The Residential playbook's form", () => {
  it("sends back exactly what it was given when nothing is changed", () => {
    for (const rules of [sample.off.view.preset, sample.on.view.rules]) {
      const sent = rulesOf(draftOf(rules));
      expect(sameRules(rulesOf(draftOf(sent as Rules)), sent)).toBe(true);
      expect(sent.settings).toEqual({ offerWindowMinutes: 15, travelBufferMinutes: 60 });
      expect(sent.policy).toMatchObject({ backupOfferWindowMinutes: 10, reconfirmLeadMinutes: 1440, reminderLeadMinutes: 120, departureLeadMinutes: 30, departureFlagMinutes: 15, contactAfterMinutes: 10, alertAfterMinutes: 15, noShowAfterMinutes: 30, ranking: "weighted", driveTime: true });
    }
  });

  it("never asks for photos unless the Owner chose it, and never reads half a number as zero", () => {
    const draft = draftOf(sample.off.view.preset);
    expect(rulesOf(draft).policy).toMatchObject({ beforePhotosRequired: 0, afterPhotosRequired: 0, sendBeforePhotoLink: false, sendAfterPhotoLink: false });
    expect(rulesOf({ ...draft, afterPhotos: "ask" }).policy).toMatchObject({ afterPhotosRequired: 0, sendAfterPhotoLink: true });
    expect(rulesOf({ ...draft, afterPhotos: "require", afterCount: "3", photosEach: true }).policy).toMatchObject({ afterPhotosRequired: 3, sendAfterPhotoLink: true, photosPerCleaner: true });
    const typed = rulesOf({ ...draft, contactAfter: "", departureLead: "abc", weights: { ...draft.weights, rating: "" } });
    expect([typed.policy.contactAfterMinutes, typed.policy.departureLeadMinutes, typed.policy.weights!.rating]).toEqual([-1, -1, -1]);
    // A step that is off is sent as off, whatever its field still says.
    expect(rulesOf({ ...draft, departureOn: false, departureLead: "abc" }).policy.departureLeadMinutes).toBe(0);
  });

  it("says whether it is on, whether texts wait for approval, and what it would send, before anything changes", () => {
    const off = page(sample.off.view, sample.off.preview);
    for (const words of ["Off", "Turn on for homes", "Nothing is sent", "Still coming? · Alex, Sam", "6 texts for a visit that goes to plan, 7 at most. Today it's 4, and 5 at most.", "None of your published workflows message anyone"]) expect(off, words).toContain(words);
    expect(off).not.toContain("Save changes");
    expect(page({ ...sample.off.view, reminders: "propose" }, sample.off.preview)).toContain("each of these texts waits for your approval");
    const on = page(sample.on.view, sample.on.preview);
    for (const words of ["Save changes", "Turn off", "On since Mon, Mar 1"]) expect(on, words).toContain(words);
    expect(page({ ...sample.on.view, canEdit: false }, sample.on.preview)).toContain("Only the Owner changes these.");
    expect(page({ ...sample.on.view, canEdit: false }, sample.on.preview)).not.toContain("Turn off");
  });
});

describe("What a cleaner said before arriving", () => {
  it("keeps accepting, reconfirming and leaving apart, each with its own time and how it was said", () => {
    const words = saidWords({ acceptedAt: 1, reconfirmed: { at: 2, via: "link" }, departed: { at: 3, via: "text", etaAt: 4 } }, (at) => `day ${at}`, (at) => `${at}:00`);
    expect(words).toEqual(["Accepted day 1", "Said they’re still coming day 2, on their link", "Said they’re on the way day 3, by text, there about 4:00"]);
    expect(saidWords({ acceptedAt: null, reconfirmed: null, departed: null }, String, String)).toEqual([]);
  });
});

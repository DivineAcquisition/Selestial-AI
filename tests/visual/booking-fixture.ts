import { defaultDefinition } from "../../convex/lib/booking/definition";

/** One booking form part-way through an edit: customers see version 3, and the draft differs from it. Test pictures only. */
export const bookingAnswers = (now: number): Record<string, unknown> => ({
  "bookingExperiences:get": {
    experience: { id: "experience_1", name: "Homes in Evanston and Skokie", slug: "homes", kind: "residential", status: "published", publishedVersion: 3, publishedAt: now - 9 * 86_400_000, draftRevision: 12, draftSavedAt: now - 4 * 60_000, draftSavedBy: "Rae Owner", draftDiffers: true },
    draft: defaultDefinition("residential"),
    url: "https://book.example.test/harbor/homes",
    items: [{ severity: "warning", message: "Card payments aren’t connected, so customers book without paying.", fix: "stripe", link: null }],
    versions: [{ version: 3, publishedAt: now - 9 * 86_400_000, publishedBy: { id: "member_1", name: "Rae Owner" }, note: null, restoredFrom: null, current: true }],
    services: [],
    settings: { handle: "harbor", profile: { displayName: "Harbor Clean Co.", brandColor: "#0f6b6b", accentColor: "#0f6b6b", phone: "(312) 555-0100", email: "hello@example.test", logoUrl: null }, scheduling: { mode: "request", noticeHours: 24, horizonDays: 60, holdMinutes: 15 }, paymentPolicies: [], agreements: [], revision: 2 },
    heroUrl: null,
    templates: [],
    inherited: { timezone: "America/Chicago", serviceAreas: 4, hours: [], canPayByCard: false, stripeTestMode: false, plan: "operate" },
    canDraft: true,
    canPublish: true,
  },
});

import { defaultDefinition } from "../../convex/lib/booking/definition";

/** One booking form part-way through an edit: customers see version 3, and the draft differs from it. Test pictures only. */
const form = (n: number, name: string, kind: "residential" | "short_term_rental" | "commercial", brandColor: string, started: number, confirmed: number, extra: Record<string, unknown> = {}) => ({ id: `experience_${n}`, name, kind, kindLabel: { residential: "Homes", short_term_rental: "Short-term rentals", commercial: "Commercial" }[kind], status: "published", slug: name.toLowerCase(), url: "https://book.example.test/harbor/homes", publishedVersion: 3, draftDiffers: n === 1, updatedAt: 0, draftSavedBy: "Rae Owner", started, confirmed, requests: 0, mode: "instant", brandColor, services: 3, first: defaultDefinition(kind).steps[0].copy, ...extra });

export const bookingAnswers = (now: number): Record<string, unknown> => ({
  "bookingExperiences:overview": {
    handle: "harbor", linkBase: "https://book.example.test/", companyName: "Harbor Clean Co.", needsAttention: 1, plan: "operate", canDraft: true, canPublish: true,
    experiences: [form(1, "Homes in Evanston and Skokie", "residential", "#0f6b6b", 41, 12), form(2, "Lakefront rentals", "short_term_rental", "#a93d78", 16, 5), form(3, "Offices", "commercial", "#2465bf", 0, 0, { status: "draft", url: null, publishedVersion: null, mode: "walkthrough_request" })],
    archived: [{ id: "experience_4", name: "Spring special", kindLabel: "Campaign", archivedAt: now - 2 * 86_400_000, everPublished: false }],
  },
  // One customer paid, and the time they chose was taken before the money arrived.
  "bookingExperiences:sessions": [
    { id: "session_1", experienceId: "experience_1", test: false, status: "needs_attention", step: "checkout", name: "Dana Whitfield", hasEmail: true, service: "standard", totalCents: 14000, when: "Tue, Jan 5, 10:00 AM", states: { answers: "complete", quote: "firm", agreement: "not_required", payment: "succeeded", capacity: "expired", confirmation: "needs_attention" }, blockers: [], jobId: null, invoiceId: "invoice_1", taskId: "task_1", source: null, campaign: null, recoveryOfferedAt: null, confirmTime: { date: "2027-01-05", minute: 600 }, canRecover: false, createdAt: now - 3_600_000, updatedAt: now - 3_000_000 },
  ],
  // The full amount is set in the rules, one form uses it (not published yet) and one doesn't.
  "bookingExperiences:rules": {
    handle: "harbor", profile: { displayName: "Harbor Clean Co.", brandColor: "#0f6b6b", accentColor: "#0f6b6b", phone: "(312) 555-0100", email: "hello@example.test", logoUrl: null },
    scheduling: { mode: "capacity", noticeHours: 24, horizonDays: 60, slotMinutes: 60, holdMinutes: 15, defaultWindowMinutes: 60 },
    paymentPolicies: [{ id: "full", label: "Full payment", kind: "full", balanceTerms: "" }, { id: "deposit", label: "Deposit", kind: "deposit_percent", percent: 25, balanceTerms: "Invoiced after the visit." }],
    agreements: [], templates: [], limits: {}, revision: 2, canChange: true,
    paymentProvider: "stripe", paymentReady: true, paymentTestMode: false, paymentMinCents: 50, areaCounts: { listed: 4, excluded: 0, radii: 0 }, hasTimes: false,
    forms: [{ id: "experience_1", name: "Homes in Evanston and Skokie", instant: true, policyId: "full", published: true, liveInstant: true, livePolicyId: null, draftDiffers: true }, { id: "experience_2", name: "Lakefront rentals", instant: true, policyId: null, published: true, liveInstant: true, livePolicyId: null, draftDiffers: false }, { id: "experience_3", name: "Offices", instant: false, policyId: null, published: false, liveInstant: false, livePolicyId: null, draftDiffers: true }],
  },
  "bookingExperiences:get": {
    experience: { id: "experience_1", name: "Homes in Evanston and Skokie", slug: "homes", kind: "residential", status: "published", publishedVersion: 3, publishedAt: now - 9 * 86_400_000, draftRevision: 12, draftSavedAt: now - 4 * 60_000, draftSavedBy: "Rae Owner", draftDiffers: true },
    draft: defaultDefinition("residential"),
    url: "https://book.example.test/harbor/homes",
    items: [{ severity: "warning", message: "Card payments aren’t connected, so customers book without paying.", fix: "stripe", link: null }],
    versions: [{ version: 3, publishedAt: now - 9 * 86_400_000, publishedBy: "Rae Owner", note: null, restoredFrom: null, current: true }],
    services: [],
    settings: { handle: "harbor", profile: { displayName: "Harbor Clean Co.", brandColor: "#0f6b6b", accentColor: "#0f6b6b", phone: "(312) 555-0100", email: "hello@example.test", logoUrl: null }, scheduling: { mode: "request", noticeHours: 24, horizonDays: 60, holdMinutes: 15 }, paymentPolicies: [], agreements: [], revision: 2 },
    heroUrl: null,
    templates: [],
    inherited: { timezone: "America/Chicago", serviceAreas: 4, hours: [], canPayByCard: false, stripeTestMode: false, plan: "operate" },
    canDraft: true,
    canPublish: true,
  },
});

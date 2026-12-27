/** Made-up records for the Sales pages (docs/sales/02-pages.md): no real company, customer or price. */
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Bookings started in the office, at different points (convex/sales.ts bookingDrafts). */
export const bookingDrafts = (now: number) => {
  const row = (n: number, label: string | null, service: string | null, property: string | null, parts: [boolean, boolean, boolean, boolean], extra: Record<string, unknown> = {}) => ({ _id: `draft${n}`, label, property, service, kind: "one_time", parts: { who: parts[0], what: parts[1], when: parts[2], pay: parts[3] }, status: "open", statusWords: "Draft", quoteId: null, bookingId: null, updatedAt: now - n * HOUR, by: "Jo Park", ...extra });
  return [
    row(1, "Dana Reed", "Standard clean", "12 Elm St, Evanston", [true, true, false, false], { kind: "recurring" }),
    row(2, "Marcus Reed", "Deep clean", "880 Lake Ave, Wilmette", [true, true, true, true], { status: "requested", statusWords: "Awaiting confirmation" }),
    row(3, "Lena Brooks", "Move-out clean", null, [false, true, false, false], { status: "quoted", statusWords: "Quote saved" }),
    row(4, null, null, null, [false, false, false, false]),
  ];
};

export function salesAnswers(now: number) {
  const card = (n: number, customer: string, extra: Record<string, unknown> = {}) => ({
    opportunityId: `opp0000000${n}`, customer, kindWords: "Home", service: "Standard clean", stage: "qualifying", stageWords: "Qualifying", attention: "needs_review", attentionWords: "Needs you",
    nextAction: { what: "Call to arrange the walkthrough", by: "owner", dueAt: now - 2 * HOUR }, quote: null, source: "sms", sourceWords: "Text message", channel: "sms", receivedAt: now - 2 * DAY, lastInboundAt: now - HOUR, lastOutboundAt: now - 3 * HOUR,
    takenOver: false, working: false, followUpAt: null, deferredUntil: null, lostReason: null, bookingId: null, draftId: null, updatedAt: now - HOUR, ...extra,
  });
  const booking = (n: number, customer: string, service: string, startsAt: number, priceCents: number, extra: Record<string, unknown> = {}) => ({ opportunityId: `opp0000001${n}`, customer, service, startsAt, priceCents, bookingId: `b${n}`, recurring: false, wonAt: now - n * DAY, crew: "accepted", ...extra });
  const action = (n: number, customer: string, summary: string) => ({ actionId: `act${n}`, opportunityId: `opp0000001${n}`, customer, kind: "reply", kindWords: "Reply", channel: "sms", subject: null, body: "You're booked for Tuesday at 9 AM.", summary, reason: "The booking was confirmed.", evidence: [], writtenBy: "a company template", edited: false, status: "sent", result: null, nextStep: null, updatedAt: now - n * 6 * HOUR });
  const priya = card(1, "Priya Shah", { stage: "quote_sent", stageWords: "Quote sent", attention: "needs_review", attentionWords: "Reply to approve", nextAction: { what: "Approve the reply about Thursdays", by: "owner", dueAt: now + 3 * HOUR }, quote: { quoteId: "q1", status: "sent", totalCents: 16400, per: "a visit" } });
  const quote = { quoteId: "q1", number: 214, version: 2, status: "sent", totalCents: 16400 };
  return {
    "salesInquiries:overview": {
      built: true, paused: false, state: "needs_you", working: 0, reader: "rules", firstBatch: { decided: true, at: 1 },
      counts: { newInquiries: 2, awaitingDetails: 1, quotesForReview: 0, quotesWithCustomer: 3, bookingPending: 1, followUpsDue: 3, needsYou: 2, open: 7 },
      attention: [priya, card(2, "Lakeview Dental", { kindWords: "Commercial", service: "Office clean" })], openQuotes: [],
      recentBookings: [booking(1, "Marcus Reed", "Standard clean", now + 26 * HOUR, 14000), booking(2, "Chidi Okafor", "Deep clean", now + 54 * HOUR, 26000, { crew: "offered" }), booking(3, "Theo Grant", "Standard clean", now + 97 * HOUR, 12000, { recurring: true, crew: "not_yet" })],
      bookedThisWeek: 3,
      recentActions: [action(1, "Marcus Reed", "Confirmed Tuesday at 9 AM"), action(2, "Chidi Okafor", "Sent the booking steps")],
      measures: { days: 30, inquiries: 31, responded: 30, medianResponseMinutes: 2, qualified: 22, quotesSent: 17, quotesAccepted: 11, bookings: 9, quotedValueCents: 412000, bookedValueCents: 188000, collectedCents: 96000, lost: [{ reason: "price", count: 3 }, { reason: "no_response", count: 2 }], withPersonInvolved: 8, messagesSent: 96, deliveryFailures: 1 },
    },
    "salesInquiries:readiness": [
      { key: "services", ok: true, label: "Published services", detail: "6 published. The agent quotes only from these.", href: null, action: null },
      { key: "replies", ok: false, label: "Email replies", detail: "Replies to the agent's emails are not routed back to Selestial yet.", href: "/app/settings/integrations", action: "Set up" },
    ],
    "salesActions:waiting": {
      firstBatch: { decided: true, at: 1 }, ownerOnlyBatch: false, canDecide: true,
      pending: [{ actionId: "act9", opportunityId: "opp00000001", customer: "Priya Shah", kind: "reply", kindWords: "Reply", channel: "sms", subject: null, body: "Yes, Thursdays work. I have 9 AM or 1 PM on the 18th. Which suits you?", editable: "Yes, Thursdays work. I have 9 AM or 1 PM on the 18th. Which suits you?", recipient: { name: "Priya Shah", to: "(312) 555-0142", channel: "sms" }, quote: null, consequence: "Priya gets this text now, from your business number.", reason: "Priya asked to move the visits to Thursdays.", evidence: [{ label: "Schedule", detail: "Two times are open on December 18" }], writtenBy: "a company template", stale: null }],
    },
    "salesInquiries:opportunity": {
      card: priya, customer: { customerId: "customer1", name: "Priya Shah", email: "priya@example.test", phone: "(312) 555-0142" }, property: null, source: { kind: "sms", words: "Text message", campaign: null, medium: null, referrer: null },
      inquiry: "Hi, how much for a 3 bedroom every other week?", receivedAt: now - 2 * DAY, kind: "residential", kindWords: "Home", serviceKey: "standard", serviceName: "Standard clean, every 2 weeks", services: [{ key: "standard", name: "Standard clean" }],
      timing: { text: "Thursdays", slot: null },
      checklist: [
        { key: "bedrooms", label: "Bedrooms", why: "price", phase: "quote", type: "number", options: null, raw: 3, state: "known", value: "3", status: "known", source: { kind: "customer", excerpt: "a 3 bedroom" }, asked: null },
        { key: "zip", label: "ZIP code", why: "area", phase: "quote", type: "text", options: null, raw: "60201", state: "known", value: "60201", status: "known", source: { kind: "customer", excerpt: null }, asked: null },
        { key: "access", label: "How the crew gets in", why: "schedule", phase: "booking", type: "text", options: null, raw: null, state: "missing", value: null, status: null, source: null, asked: null },
      ],
      otherFacts: [], match: { state: "none", candidates: [] }, reach: { ok: true, words: null, code: null, channel: "sms" }, takeover: null, quote: null, draftId: null,
      thread: [
        { messageId: "m1", direction: "inbound", channel: "sms", author: "Customer", authorKind: "customer", subject: null, body: "Hi, how much for a 3 bedroom every other week?", at: now - 2 * DAY, delivery: null, failure: null },
        { messageId: "m2", direction: "outbound", channel: "sms", author: "Sales agent", authorKind: "agent", subject: null, body: "Hi Priya, $164 a visit for a standard clean. Your quote is here: [quote link]", at: now - 2 * DAY + HOUR, delivery: "delivered", failure: null },
        { messageId: "m3", direction: "inbound", channel: "sms", author: "Customer", authorKind: "customer", subject: null, body: "Can you do Thursdays instead?", at: now - HOUR, delivery: null, failure: null },
      ],
      actions: [action(1, "Priya Shah", "Sent the quote")], followUps: [{ followUpId: "f1", purpose: "quote", purposeWords: "Quote reminder", attempt: 1, maxAttempts: 2, dueAt: now + 2 * DAY, status: "scheduled", reason: "The quote is still with the customer.", stopReason: null, preview: "", doneAt: null }],
      booking: null, runs: [], working: false, queued: false, outcome: null, others: [], canManage: true, measures: { firstResponseMinutes: 2, humanTouches: 1 }, quoteRef: quote,
    },
  };
}

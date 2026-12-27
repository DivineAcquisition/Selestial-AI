/** Invented records for one client's page and one cleaner's page. Test pictures only. */
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

export function profileAnswers(now: number): Record<string, unknown> {
  const visit = (id: string, at: number, staffing: { state: string; words: string; handling: string | null }) => ({ id, startsAt: at, endsAt: at + 2 * HOUR, arrivalWindowMinutes: 30, service: "Standard clean", scope: "Kitchen, baths and floors", propertyId: "property_birch", property: "107 Birch Street", status: "scheduled", outcome: null, skipped: false, cancelReason: null, planId: "plan_1", staffing, priceCents: 16500 });
  const next = visit("job_next", now + 2 * DAY, { state: "partial", words: "1 of 2 cleaners accepted", handling: "Dispatch is finding a cleaner." });
  const event = (id: string, minutes: number, actor: string, text: string) => ({ id, at: now - minutes * MIN, actor, text, described: true, type: "visual" });
  const upcoming = (id: string, at: number, label: string, status: string, conflict: string | null) => ({ assignmentId: `assignment_${id}`, jobId: `job_${id}`, startsAt: at, endsAt: at + 3 * HOUR, label, status, conflict });
  // Every other week, a nine-week break in the late summer, and back after Retention's offer.
  const visits = Array.from({ length: 26 }, (_, n) => now - (358 - n * 14) * DAY).filter((at) => at < now - 150 * DAY || at > now - 88 * DAY);
  const broke = visits.findIndex((at, n) => n > 0 && at - visits[n - 1] > 20 * DAY);
  return {
    "clients:year": { from: now - 365 * DAY, to: now, visits, capped: false, breaks: [{ from: visits[broke - 1], to: visits[broke], invitedBack: true }], nextAt: now + 2 * DAY },
    "clients:profile": {
      id: "customer_hannah", name: "Hannah Morales", type: "person", kind: "residential", status: "active", relationship: "active", relationshipWords: "Active client", relationshipNote: null, relationshipAt: now - 200 * DAY,
      categories: [{ view: "residential", label: "Residential" }], email: "hannah@example.test", phone: "(312) 555-0142", preferences: "Unscented products. Shoes off inside.", communication: { preferredChannel: "sms", bestTime: "mornings" }, privateNotes: "Gate code is on the access card.", source: "booking",
      owner: { id: "member_1", name: "Rae Owner" },
      contacts: [{ id: "contact_1", name: "Hannah Morales", title: null, email: "hannah@example.test", phone: "(312) 555-0142", roles: ["primary", "billing"], propertyIds: [] }],
      properties: [{ id: "property_birch", customerId: "customer_hannah", name: "107 Birch Street", label: null, address: { line1: "107 Birch Street", city: "Evanston", region: "IL", postalCode: "60201" }, kind: "house", status: "active", timezone: null, details: {}, parking: "Driveway", crewNotes: null, clientNotes: null, siteContactId: null, hasAccessInstructions: true, accessInstructions: "Side door keypad", officeNotes: null, revision: 1, createdAt: now - 200 * DAY }],
      archivedAt: null, archivedReason: null, conversationHeld: null, revision: 2, createdAt: now - 210 * DAY, updatedAt: now - DAY, role: "owner", canManage: true, canSeeBilling: true,
    },
    "clients:summary": {
      upcoming: [next], nextVisit: next,
      recurring: { active: 0, other: 0 },
      plans: [{ id: "plan_1", kind: "recurring", state: "active", cadence: "every_2_weeks", service: "Standard clean", property: "107 Birch Street", propertyId: "property_birch", priceCents: 16500, nextAt: next.startsAt, pausedUntil: null }],
      handling: [{ id: "task_cover", agent: "dispatch", agentName: "Dispatch", agentWorking: true, title: "Find a second cleaner for Wednesday", owner: "Dispatch", state: "In progress", next: "Check who is free Wednesday morning", blocker: null, trigger: null, dueAt: now + DAY, createdAt: now - HOUR, about: { table: "jobs", id: "job_next" }, approvalId: null }],
      attention: [{ kind: "schedule", title: "Standard clean at 107 Birch Street is not fully staffed", detail: "1 of 2 cleaners accepted. Dispatch is finding a cleaner.", at: next.startsAt, action: "Open the visit", ref: { kind: "job", id: "job_next" } }],
      activity: [event("e1", 60, "Dispatch", "offered Wednesday’s visit to Grace Kim"), event("e2", 90, "Jo Park", "accepted Wednesday’s visit"), event("e3", 2 * 24 * 60, "Dana Cruz", "added a note about parking"), event("e4", 9 * 24 * 60, "Ana Silva", "finished the visit at 107 Birch Street")],
    },
    "clientSales:forClient": { deals: [], quotes: [], proposals: [], bookings: [], plans: [], newBooking: "/app/agents/sales/new?mode=booking", newProposal: "/app/agents/sales/new?mode=proposal" },
    "quality:forCustomer": { open: [], recent: [] },
    "quality:forCleaner": { waiting: [], answered: 0, pass: null, note: "Being asked for evidence or an account is not a finding about this cleaner." },
    "personnel:list": [],
    "cleanerFollowUps:forCleaner": [],
    "cleanerProfile:activity": [
      { id: "a1", at: now - 30 * MIN, who: "Dispatch", whoKind: "agent", text: "offered a visit on Thursday at 1:00 PM", tone: "message", jobId: "job_offer" },
      { id: "a2", at: now - 5 * HOUR, who: "Jo Park", whoKind: "cleaner", text: "accepted Lakeview Dental Group", tone: "event", jobId: "job_accepted" },
      { id: "a3", at: now - 3 * DAY, who: "Rae Owner", whoKind: "member", text: "approved their background check", tone: "decision", jobId: null },
      { id: "a4", at: now - 20 * DAY, who: "Recruiter", whoKind: "agent", text: "sent the welcome text", tone: "message", jobId: null },
    ],
    "cleanerProfile:profile": {
      cleanerId: "cleaner_jo", name: "Jo Park", initials: "JP", photoUrl: null, email: "jo@example.test", phone: "(312) 555-0190", engagement: "contractor", engagementWords: "Contractor", status: "ready", statusWords: "Active", statusChangedAt: now - 60 * DAY, createdAt: now - 80 * DAY,
      subcontractor: null, affiliations: [], hiredFrom: null, rehireRestricted: false,
      readiness: { state: "ready", eligible: true, summary: "Ready for work", nextStep: null, blockers: [], serviceBlockers: [], payoutReady: true, paymentBlockers: [], progress: { met: 6, total: 7 } },
      requirements: [], notAssigned: [],
      attention: [{ id: "attention_1", severity: "decide", title: "Two visits overlap on Thursday", detail: "Priya Shah starts 45 minutes before Lakeview Dental Group ends.", selestial: "Dispatch won’t offer more work on Thursday until this is settled.", section: "availability", evidence: [{ jobId: "job_accepted", label: "Lakeview Dental Group" }] }],
      areas: { serviceAreas: ["Evanston", "Skokie"], preferredAreas: [], maxTravelMinutes: 35 }, skills: ["Deep clean", "Office"], skillClaims: [],
      availability: { windows: [1, 2, 3, 4].map((weekday) => ({ weekday, startMinute: 480, endMinute: 960 })), summary: "Mon to Thu, 8:00 AM to 4:00 PM", confirmedAt: now - 12 * DAY, timeOff: [], exceptions: [] },
      upcoming: [upcoming("accepted", now + 3 * DAY, "Lakeview Dental Group, Office clean", "accepted", "Overlaps Priya Shah"), upcoming("offer", now + 4 * DAY, "Marcus Reed, Deep clean", "offered", null)],
      history: [], crews: [], pendingPersonnel: 0, viewer: { role: "owner", manager: true, owner: true },
    },
  };
}

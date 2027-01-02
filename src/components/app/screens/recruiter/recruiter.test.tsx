import { writeFileSync } from "node:fs";

import { getFunctionName } from "convex/server";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, describe, expect, it, vi } from "vitest";

import { AgentFrame } from "@/components/app/agent-home/frame";
import { CompanyProvider } from "@/components/app/company";

const data: Record<string, unknown> = {};
let search = "";
vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => (args === "skip" ? undefined : data[getFunctionName(ref)]),
  // Each of several reads at once, answered as one read would be.
  useQueries: (asked: Record<string, { query: Parameters<typeof getFunctionName>[0] }>) => Object.fromEntries(Object.entries(asked).map(([key, { query }]) => [key, data[getFunctionName(query)]])),
  useMutation: () => async () => undefined,
  useConvex: () => ({ query: async () => null }),
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/app/agents/recruiter", useRouter: () => ({ replace: () => undefined, push: () => undefined }), useSearchParams: () => new URLSearchParams(search) }));

// A side panel is drawn in place when it is open, so what it says can be read here; its opening and closing is a browser's.
vi.mock("@/components/ui/sheet", async (real) => ({
  ...(await real<object>()),
  Sheet: ({ open, children }: { open: boolean; children: React.ReactNode }) => (open ? <aside data-side>{children}</aside> : null),
  SheetPopup: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  SheetTitle: ({ children }: { children: React.ReactNode }) => <h2>{children}</h2>,
}));

const { RecruiterOverviewScreen } = await import("./overview");
const { ApplicantsScreen } = await import("./applicants");
const { ScreeningScreen } = await import("./screening");
const { InterviewsScreen } = await import("./interviews");
const { OffersScreen } = await import("./offers");
const { OnboardingScreen } = await import("./onboarding");
const { HiringNeedsScreen } = await import("./hiring-needs");
const { HiringSetupScreen } = await import("./hiring-setup");
const { HoldForm } = await import("./hold");
const { RolePage } = await import("./role");
const { Conversation } = await import("./record");
const { RecruiterHome } = await import("./home");
const { FormsHome } = await import("../../recruiter-forms/home");
const { FormBuilder } = await import("../../recruiter-forms/builder");
const { ApplicationForm } = await import("../../../applicant/form/application-form");
const { parseRecipients } = await import("../../recruiter-forms/send-dialog");
const { standardCleanerForm } = await import("../../../../../convex/lib/recruiter/formTemplates");
const { fieldsFor, sectionsFor } = await import("../../../../../convex/lib/recruiter/form");

const DAY = 86_400_000;
const T = Date.UTC(2026, 10, 16, 15);
const row = (id: string, name: string, stage: string, extra: Record<string, unknown> = {}) => ({
  applicationId: id,
  applicantId: `p${id}`,
  name,
  role: "House Cleaner",
  roleSeen: "House Cleaner",
  roleStatus: "open",
  source: "indeed",
  stage,
  appliedAt: T - 2 * DAY,
  contact: { status: "direct", words: "Email address given in the application.", address: `${name.split(" ")[0].toLowerCase()}@example.test`, bounced: false },
  completion: { invitedAt: T - 2 * DAY, startedAt: T - DAY, submittedAt: stage === "invited" ? null : T - DAY / 2 },
  nextAction: { by: "recruiter", what: "Send a reminder if the form is not finished", dueAt: T + DAY },
  withPerson: false,
  waitingOnReply: false,
  closure: null,
  detailsRemoved: false,
  ...extra,
});
const screening = {
  _id: "s1",
  _creationTime: T,
  companyId: "c",
  createdAt: T,
  applicationId: "a2",
  needId: "n1",
  summary: { experience: "3 years cleaning homes and offices", availability: "Weekdays 8–4", met: ["Transportation", "Experience"], concerns: ["Weekend availability unclear"], suggestedNextStep: "Invite to an interview this week." },
  results: [
    { key: "transport", label: "Has reliable transportation", source: "application form", outcome: "meets", evidence: "I have my own car", fixed: true },
    { key: "experience", label: "At least 1 year of cleaning", source: "application form", outcome: "meets", evidence: "3 years at Sparkle Co.", fixed: false },
    { key: "weekends", label: "Available some weekends", source: "application form", outcome: "needs_clarification", evidence: "Mostly weekdays", fixed: false },
  ],
  missing: [],
  contradictions: [],
  recommendation: "advance",
};
const rows = [
  row("a1", "Maria Lopez", "invited", { nextAction: { by: "applicant", what: "Finish the application form", dueAt: T + DAY }, waitingOnReply: true }),
  row("a2", "Dana Cole", "screening", { withPerson: true, nextAction: { by: "owner", what: "Decide whether to interview", dueAt: T + DAY } }),
  row("a3", "Lee Wong", "interview", { nextAction: { by: "recruiter", what: "Confirm the interview time" } }),
  row("a4", "Sam Ortiz", "received", { contact: { status: "relay", words: "Only a job-board relay address so far.", address: "x@indeedemail.com", bounced: false } }),
  row("a5", "Ava Chen", "offer_sent"),
  row("a6", "Noah Kim", "onboarding_handoff"),
];

function fill() {
  data["recruiter:overview"] = {
    asOf: T,
    openHiringNeeds: 2,
    newApplications: 1,
    contactNeeded: 0,
    invitationsAwaitingApproval: 0,
    incompleteNeedingFollowUp: 0,
    incompleteApplications: 1,
    awaitingScreening: 1,
    awaitingInterview: 1,
    decisionsAwaitingOwner: 1,
    offersOut: 1,
    awaitingOnboardingHandoff: 0,
    inOnboarding: 1,
    inbox: [{ connectionId: "m1", address: "hiring@alpha-cleaning.test", provider: "gmail", status: "connected", problem: null, lastSyncAt: T - 600_000, connectorBuilt: true, sendsApplicantEmail: true, discovery: "label", label: "Hiring" }],
    inboxConnected: true,
    failures: { messages: 0, flaggedMessages: 0, mailboxes: 0 },
    connections: { applicantLinks: true, email: "resend", texting: null, calendar: null, signing: null, reader: "claude" },
    paused: false,
    gmailAvailable: true,
  };
  data["applications:list"] = rows;
  // Screening by rules is off: the page lists the newest of each stage, as it always did.
  data["applicantSearch:state"] = { offered: false, ready: false, built: 0 };
  const finding = (id: string, applicationId: string, name: string, kind: string, status: string, extra: Record<string, unknown> = {}) => ({
    findingId: id,
    applicationId,
    kind,
    status,
    name,
    role: "House Cleaner",
    source: "ZipRecruiter",
    stage: "received",
    headline: `${name} applied for House Cleaner`,
    explanation: "ZipRecruiter. Not provided yet: availability.",
    reported: [`${name.split(" ")[0]} reports: "two years of cleaning experience".`],
    missing: ["Availability"],
    next: "Send your application link to collect their availability, experience and service area.",
    prepared: { kind: "application_link", channel: "email", to: `${name.split(" ")[0].toLowerCase()}@example.test`, toKind: "direct", subject: "Next step for your House Cleaner application at Alpha Cleaning", body: "Hi,\n\nPlease complete our application:\n{link}", preview: "Hi,\n\nPlease complete our application:\n[your application link]", link: "apply", reason: "Collects what you need.", limitation: null, writtenBy: "template" },
    scheduledFor: null,
    draft: null,
    outcome: null,
    automatic: false,
    delivery: null,
    discoveredAt: T - 3_600_000,
    updatedAt: T - 3_600_000,
    ...extra,
  });
  data["recruiterFindings:list"] = {
    open: [
      finding("f1", "a7", "Maria Ruiz", "new_application", "ready"),
      finding("f2", "a8", "Jo Park", "new_application", "ready"),
      finding("f3", "a4", "Sam Ortiz", "contact_needed", "needs_attention", { headline: "Sam Ortiz applied for House Cleaner, with no address to write to", next: "Open the application on the job board and enter the applicant's email address.", prepared: null }),
      finding("f4", "a1", "Maria Lopez", "incomplete_application", "scheduled", { headline: "Maria Lopez has not finished the House Cleaner application", scheduledFor: T + DAY, prepared: null }),
    ],
    outcomes: [finding("f5", "a5", "Ava Chen", "new_application", "sent", { outcome: "Accepted by the email service. Delivery is not confirmed yet.", delivery: { status: "sent", deliveredAt: null, bouncedAt: null } })],
  };
  data["recruiterFindings:forApplication"] = [finding("f9", "a2", "Dana Cole", "decision_needed", "needs_attention", { headline: "Dana Cole finished the House Cleaner application", next: "Review it and decide: interview, hold, offer or decline.", prepared: null })];
  data["hiringOffers:forApplicant"] = { mark: "m1", role: "House Cleaner", engagement: "contractor", pay: "$22.00 an hour", startConditions: "After onboarding.", expectations: "Weekdays, 8am to 4pm.", to: "dana@example.test", answerWithinDays: 7, openingsLeft: 2, status: null, sends: true };
  data["recruiterDrafts:forApplication"] = [];
  data["recruiter:inboxRuns"] = [{ connectionId: "m1", address: "hiring@alpha-cleaning.test", status: "connected", problem: null, lastSyncAt: T - 600_000, runs: [{ startedAt: T - 600_000, finishedAt: T - 590_000, outcome: "read", filed: 4, opened: 2, possible: 1, problem: null }] }];
  data["recruiterPossible:list"] = [{ sourceMessageId: "sm1", from: "pat@example.test", subject: "Quick question about a job", why: "The subject might be about work.", receivedAt: T - 7_200_000, expiresAt: T + 13 * DAY, mailbox: "hiring@alpha-cleaning.test", openUrl: "https://mail.google.com/mail/u/?authuser=hiring%40alpha-cleaning.test#all/abc" }];
  data["recruiterAutomation:list"] = {
    paused: false,
    items: [
      { key: "application_links", action: "recruiter.send_invitation", title: "Send application links to new applicants", trigger: "A new application arrives.", message: "Your application invitation.", stops: "Not sent when the address is unclear.", on: false, level: "Ask me first", limitation: null },
      { key: "routine_answers", action: "recruiter.answer_questions", title: "Answer routine questions", trigger: "An applicant asks something.", message: "A drafted reply (1 credit).", stops: "Never answers what isn't approved.", on: true, level: "Act automatically", limitation: null },
    ],
  };
  data["recruiter:playbook"] = { settings: { invitationMode: "review", followUpHours: [48, 120], maxFollowUps: 2, sendFromMinute: 540, sendUntilMinute: 1080, sendDays: [1, 2, 3, 4, 5], fromName: "Alpha Cleaning Hiring Team", replyTo: "hiring@alpha-cleaning.test", verifiedRelays: [], linkTtlDays: 14, offerTtlDays: 7, retentionDays: 365, interviewMinutes: 30, interviewReminderHours: 24, decideWithinHours: 48, onboardingRequirements: [{ key: "agreement", label: "Agreement completed" }], recruitingRules: null, communicationPolicy: null, escalationRules: null, hiringFaq: "Supplies: we provide all supplies." }, timezone: "America/Chicago", connections: {} };
  data["recruiter:staffingRequests"] = [{ taskId: "t1", kind: "urgent_hire", title: "Two cleaners needed for Saturday", what: "Coverage gap on three visits", dueAt: T + DAY, about: null }];
  data["permissions:list"] = { pausedAgents: [] };
  data["approvals:pending"] = [];
  data["applications:get"] = {
    ...rows[1],
    applicant: { name: "Dana Cole", email: "dana@example.test", phone: "+1 512 555 0101", location: "Austin, TX", mayBeTexted: true, doNotContact: null, possibleDuplicateOf: null },
    contactEvidence: [{ kind: "direct", address: "dana@example.test", where: "body: labelled Email" }],
    facts: [{ value: "3 years", from: "message", field: "Experience", where: "Indeed notification" }],
    form: { savedAt: T, submittedAt: T - DAY / 2, answers: [{ key: "car", label: "Do you have a car?", answer: "Yes, my own car" }], answered: 4, required: 4 },
    attachments: [{ attachmentId: "f1", kind: "resume", fileName: "Dana-Cole-resume.pdf", size: 52_000, uploadedAt: T, verified: false }],
    conversation: [
      { direction: "in", at: T - 2 * DAY, classification: "new_application", classifiedBy: "model", source: "indeed", subject: "New application for House Cleaner", excerpt: "Dana Cole applied to House Cleaner.", flag: null, attachments: [] },
      { direction: "out", at: T - 2 * DAY + 3_600_000, purpose: "application_invitation", channel: "email", subject: "Next step for your House Cleaner application", status: "delivered", sentAt: T - 2 * DAY, deliveredAt: T - 2 * DAY, bouncedAt: null, problem: null },
    ],
    remindersSent: 1,
    screening,
    interviews: [],
    offers: [],
    handoff: null,
    decisions: [],
  };
  data["applications:screeningQueue"] = [{ ...rows[1], screening }];
  data["hiringNeeds:list"] = [
    { _id: "n1", _creationTime: T, title: "House Cleaner", companyId: "c", createdBy: "m", createdAt: T, status: "open", location: "Austin, TX", questions: [], engagement: "contractor", requiredSkills: [], titleAliases: [], responsibilities: "Residential cleaning: kitchens, bathrooms, floors and dusting, following each home's checklist.", serviceTypes: ["standard"], coverageAreas: [], requiredAvailability: "Weekdays", openings: 3, criteria: screening.results.map((r) => ({ key: r.key, label: r.label, field: r.key, fixed: r.fixed, test: { kind: "person_reviews" } })), applications: 6, active: 5, hired: 1, compensation: { approvedBy: "m", approvedAt: T, pay: { kind: "hourly", hourlyCents: 2200 } } },
    { _id: "n2", _creationTime: T, title: "Deep-Clean Specialist", companyId: "c", createdBy: "m", createdAt: T, status: "paused", location: "Round Rock, TX", questions: [], engagement: "employee", requiredSkills: [], titleAliases: [], responsibilities: "Move-out and deep cleans.", serviceTypes: [], coverageAreas: [], requiredAvailability: "Weekends", openings: 1, criteria: [], applications: 0, active: 0, hired: 0 },
  ];
  data["interviews:board"] = {
    interviews: [
      { interviewId: "i1", applicationId: "a3", applicant: "Lee Wong", status: "confirmed", startsAt: T + DAY, endsAt: T + DAY + 1_800_000, interviewer: "Owner A", how: "Phone", reschedules: 0, reminderQueuedAt: null, feedback: null, inCalendar: false },
      { interviewId: "i2", applicationId: "a2", applicant: "Dana Cole", status: "awaiting_slots", startsAt: null, endsAt: null, interviewer: null, how: null, reschedules: 0, reminderQueuedAt: null, feedback: null, inCalendar: false },
    ],
    slots: [{ slotId: "sl1", interviewerId: "m", startsAt: T + 2 * DAY, endsAt: T + 2 * DAY + 1_800_000, status: "open" }],
    offerable: 1,
    calendar: null,
    timezone: "America/Chicago",
  };
  data["members:list"] = [{ id: "m", name: "Owner A", email: "a@example.test", role: "owner", status: "active" }];
  data["hiringOffers:board"] = {
    rows: [{ applicationId: "a5", applicant: "Ava Chen", role: "House Cleaner", stage: "offer_sent", approvedTerms: { engagement: "contractor", pay: "$22.00 an hour", approvedAt: T }, offers: [{ offerId: "o1", status: "sent", pay: "$22.00 an hour", terms: { role: "House Cleaner", engagement: "contractor", pay: { kind: "hourly", hourlyCents: 2200 }, startConditions: "After one shadow shift", expectations: "Three days a week" }, approvalId: null, sentAt: T, expiresAt: T + 5 * DAY, respondedAt: null, agreement: { status: "not_started" } }], handoff: null, nextAction: { by: "applicant", what: "Answer the offer" } }],
    signing: null,
  };
  data["portalAccess:access"] = {
    configured: true, channels: ["email"],
    links: [{ linkId: "pl1", purpose: "portal", label: "Portal", state: "active", issuedAt: T, expiresAt: T + 30 * DAY, revokeReason: null, lastActionAt: null, by: "Recruiter" }],
    messages: [{ messageId: "pm1", what: "Portal invitation", channel: "email", status: "not_sent", words: "Not sent", problem: "Email permission is needed.", at: T }],
  };
  data["onboarding:queue"] = [
    { handoffId: "h1", applicationId: "a6", applicant: "Noah Kim", role: "House Cleaner", approvedTerms: { payWords: "$22.00 an hour", role: "House Cleaner", engagement: "contractor", pay: { kind: "hourly", hourlyCents: 2200 }, startConditions: "", expectations: "" }, information: [], requirements: [{ key: "agreement", label: "Agreement signed", status: "done" }, { key: "background", label: "Background check recorded", status: "outstanding" }, { key: "availability", label: "Availability confirmed", status: "done" }], responsible: "Owner A", nextAction: "Record the background check", dueAt: T + 3 * DAY, status: "open", cleanerId: "cl1", workerStatus: "onboarding", dispatchReady: false,
      readiness: {
        items: [
          { key: "agreement", label: "Agreement signed", state: "approved", fromRecord: false, blocksWork: true, confirmedBy: "Owner A", confirmedAt: T - DAY, note: null },
          { key: "background", label: "Background check recorded", state: "received", fromRecord: false, blocksWork: true, confirmedBy: null, confirmedAt: null, note: null },
          { key: "availability", label: "Weekly availability", state: "approved", fromRecord: true, blocksWork: true, confirmedBy: null, confirmedAt: null, note: null },
          { key: "service_areas", label: "Service areas", state: "missing", fromRecord: true, blocksWork: true, confirmedBy: null, confirmedAt: null, note: null },
        ],
        decisions: [],
        skillsConfirmed: [],
        serviceAreas: [],
        canApprove: false,
        approved: false,
        stillNeeded: ["Background check recorded (received)", "Service areas (missing)"],
        dispatchEligible: false,
        summary: "Still needed before work: background check recorded, service areas.",
      },
    },
  ];  fillBrief();
}

/** One applicant's brief and an import waiting for review, as the server returns them. */
function fillBrief() {
  const doc = (id: string, fileName: string, status: string, statusWords: string, extra: Record<string, unknown> = {}) => ({ _id: id, importId: "imp0", fileName, size: 182_000, status, statusWords, note: null, docType: status === "read" ? "Resume" : null, format: "pdf", sensitive: null, legibility: "clear", version: 1, current: true, replaces: null, duplicate: false, origin: "upload", canOpen: true, canRetry: false, scanWords: null, canRemove: true, people: status === "read" ? 1 : null, dropped: 0, unclear: [], createdAt: T - DAY, readAt: T - DAY, ...extra });
  const src = (fileName: string, quote: string, version = 1) => ({ documentId: "d1", version, fileName, quote, page: null, start: 0, end: quote.length, segment: 0, readBy: "text", gone: false });
  const item = (section: string, field: string, fieldLabel: string, value: string, basisWords: string, sources: unknown[], extra: Record<string, unknown> = {}) => ({ key: `${section}.${field}.${value}`, section, field, label: value, fieldLabel, value, detail: null, basis: basisWords === "Confirmed by owner" ? "owner_confirmed" : basisWords === "Recorded in interview notes" ? "interview_recorded" : "applicant_stated", basisWords, state: "current", alternatives: [], original: null, sources, at: T - DAY, note: null, ...extra });
  data["applicantBriefs:forApplication"] = {
    application: { _id: "a2", stage: "screening", contactStatus: "missing", contactUsable: false, contactAddress: null, role: { _id: "n1", title: "House Cleaner" }, redacted: false },
    applicant: { name: "Dana Cole" },
    isOwner: false,
    documents: [
      doc("d1", "Dana-Cole-resume.pdf", "read", "Read", { version: 2, replaces: "d0", scanWords: "Checked for malware" }),
      doc("d2", "interview-notes.txt", "unreadable", "Couldn't read this file", { note: "This PDF is password-protected or locked. Save an unlocked copy and add it again." }),
      doc("d3", "Restricted file", "sensitive", "Kept for the Owner · not read", { canOpen: false, canRemove: false, note: "Kept for the Owner. Only the Owner can open it." }),
    ],
    pending: 0,
    brief: {
      revision: 4,
      updatedAt: T - DAY,
      sections: [
        { section: "contact", label: "Contact", items: [item("contact", "email", "Email", "dana@example.test", "Applicant stated", [src("Dana-Cole-resume.pdf", "dana@example.test", 2)]), item("contact", "phone", "Phone", "(512) 555-0142", "Confirmed by owner", [src("Dana-Cole-resume.pdf", "(512) 555-0142", 2)]), item("contact", "location", "Location", "", "Needs clarification", [], { state: "conflict", alternatives: [{ value: "Austin, TX", sources: [src("Dana-Cole-resume.pdf", "Austin, TX", 2)] }, { value: "Round Rock, TX", sources: [src("application.pdf", "Round Rock, TX")] }] })] },
        { section: "experience", label: "Experience", items: [item("experience", "role", "Role", "Housekeeper at Bright Homes, Jan 2021 – Present", "Applicant stated", [src("Dana-Cole-resume.pdf", "Housekeeper, Bright Homes, Jan 2021 – Present", 2)])] },
        { section: "cleaning", label: "Cleaning experience", items: [item("cleaning", "commercial", "Commercial cleaning", "Office buildings after hours", "Recorded in interview notes", [src("interview-notes.txt", "cleaned office buildings after hours")])] },
        { section: "skills", label: "Skills and training", items: [] },
        { section: "availability", label: "Availability", items: [item("availability", "statement", "Availability", "Weekdays", "Applicant stated", [src("Dana-Cole-resume.pdf", "Available weekdays", 2)])] },
        { section: "service_area", label: "Service area", items: [] },
      ],
      dismissed: [],
      proposals: [{ key: "p1", itemKey: "contact.phone", label: "Phone", value: "512.555.0177", replaces: "(512) 555-0142", sources: [src("Dana-Cole-resume.pdf", "512.555.0177", 2)], at: T - DAY }],
    },
    summary: "Dana Cole. 1 listed role. Cleaning experience listed: commercial. Availability stated: Weekdays. From 1 file; 2 questions to ask.",
    experience: { calculated: false, words: "Not calculated: a role is missing a start and end month." },
    review: [
      { key: "availability", requirement: "Availability: At least two weekdays, and Saturdays in busy weeks.", state: "needs_clarification", stateWords: "Needs clarification", note: "Weekdays stated; Saturdays not mentioned.", itemKeys: [] },
      { key: "skill.deep-cleaning", requirement: "Skill: Deep cleaning", state: "evidence_provided", stateWords: "Evidence provided", note: "“cleaned office buildings after hours”", itemKeys: [] },
      { key: "equipment", requirement: "Equipment: Own vacuum", state: "not_stated", stateWords: "Not stated", note: "", itemKeys: [] },
    ],
    questions: [
      { key: "q.availability", text: "Which days and hours can you work?", why: "Saturdays aren't mentioned." },
      { key: "q.location", text: "Where do you live: Austin or Round Rock?", why: "The files differ." },
    ],
    nextActions: [
      { kind: "review_conflicts", label: "Review details that disagree", why: "Two files say different things." },
      { kind: "confirm_contact", label: "Confirm how to reach them", why: "An email is in their file. Finding it isn't permission to message them; confirm it first." },
      { kind: "prepare_interview_questions", label: "Prepare interview questions", why: "Questions from the role and their history." },
      { kind: "create_follow_up_task", label: "Create follow-up task", why: "A reminder about this applicant, with a due date." },
    ],
    followUp: null,
    interviewQuestions: [{ text: "Walk me through how you clean a kitchen from start to finish.", why: "Standard work question." }],
    foundEmails: ["dana@example.test"],
    others: [{ role: "reference", name: "Sam Ortiz", fileName: "Dana-Cole-resume.pdf" }],
    price: { ok: true, perFile: 1, credits: 1, words: "1 credit per file read. Files that can't be read, sensitive files and duplicates are not charged." },
    supported: "PDF, Word (.docx), plain text (.txt), JPG and PNG, up to 10 MB each",
  };
  data["applicantBriefs:history"] = [{ _id: "h1", label: "Phone", before: "(512) 555-0142", after: "512.555.0177", kind: "accepted_update", via: "screen", who: "Owner A", fileName: null, at: T - DAY / 2 }];
  data["applicantBriefs:openImports"] = [];
  const group = (key: string, name: string, kind: string, extra: Record<string, unknown> = {}) => ({ key, units: [{ documentId: `f-${key}`, person: 0 }], identity: { name, email: `${key}@example.test` }, match: { kind, evidence: kind === "existing" ? ["Same email as an applicant already here."] : kind === "possible" ? ["Same name as Maria Lopez, who applied in October. Not joined on a name alone."] : ["No applicant here shares this email or phone."] }, decision: kind === "existing" ? "attach" : kind === "possible" ? "hold" : "create", attachTo: kind === "existing" ? "a1" : undefined, pieces: [{ documentId: `f-${key}`, person: 0, fileName: `${key}.pdf`, facts: 9, roles: ["Housekeeper at Bright Homes"], others: 1 }], target: kind === "existing" ? { applicationId: "a1", name: "Maria Lopez" } : null, ...extra });
  data["applicantBriefs:importDetail"] = {
    _id: "imp1",
    origin: "directory",
    status: "review",
    applicationId: null,
    role: { _id: "n1", title: "House Cleaner" },
    files: [doc("f-g1", "g1.pdf", "read", "Read"), doc("f-g2", "g2.pdf", "read", "Read"), doc("f-g3", "batch-of-two.pdf", "read", "Read", { people: 2 })],
    groups: [
      group("g1", "Maria Lopez", "existing"),
      group("g2", "Maria Lopez", "possible", { sameNameAs: ["g1"] }),
      group("g3", "Lee Wong", "new", { pieces: [{ documentId: "f-g3", person: 1, fileName: "batch-of-two.pdf", facts: 6, roles: [], others: 2 }] }),
    ],
    unread: 0,
    reading: 0,
    price: { ok: true, perFile: 1, credits: 0, words: "1 credit per file read. Files that can't be read, sensitive files and duplicates are not charged." },
    fromDrive: [],
    unplaced: 0,
  };
}

const html = (node: React.ReactNode) =>
  renderToStaticMarkup(
    <CompanyProvider company={{ companyId: "c" as never, name: "Alpha Cleaning", timezone: "America/Chicago", role: "owner" }}>{node}</CompanyProvider>,
  );

/** Writes each screen to a file when VISUAL_OUT is set, so it can be looked at with the built styles. */
function keep(name: string, markup: string) {
  const out = process.env.VISUAL_OUT;
  if (out) writeFileSync(`${out}/${name}.html`, markup);
}

describe("Recruiter's screens", () => {
  it("the overview answers what needs you, what Recruiter is working on, what it completed, and what to ask next", () => {
    fill();
    const page = html(<RecruiterOverviewScreen />);
    keep("overview", page);
    for (const text of [
      "Recruiter found three new applicants. Two are ready for an application link, one needs a contact method, and one is due a reminder.",
      "Needs you",
      "To decide or do",
      "Ready to send",
      "Send application link",
      "Edit message",
      "View source",
      "Dismiss",
      "To <span class=\"font-medium text-strong\">maria@example.test</span>",
      "Review and send all (2)",
      "Possibly hiring-related · 1",
      "Include in recruiting",
      "Open in Gmail",
      "Scheduled follow-ups · 1",
      "Working on",
      "Completed",
      "Sent · delivery not confirmed",
      "Find an applicant",
      "Ask Recruiter",
      "Show applicants waiting on me",
      "Two cleaners needed for Saturday",
    ])
      expect(page, text).toContain(text);
    // The four questions come in that order, with the way to applicants above them.
    const order = ["Find an applicant", "Needs you", "Working on", "Completed", "Ask Recruiter"].map((text) => page.indexOf(text));
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // No generic decisions queue, and no technical service names on the overview.
    for (const text of ["Waiting on a decision", "Reader:", "resend", "claude"]) expect(page, text).not.toContain(text);
  });

  it("lists everyone under views with their counts, and says so when nobody is there", () => {
    fill();
    search = "";
    const page = html(<ApplicantsScreen />);
    keep("everyone", page);
    for (const text of ["6 applicants", ">All<", "Needs you", "Search applicants by name or role", "Filters", "Maria Lopez", "Dana Cole", "Add applicants", "Board", "More for applicants"]) expect(page, text).toContain(text);
    const kept = data["applications:list"];
    data["applications:list"] = [];
    const none = html(<ApplicantsScreen />);
    expect(none).toContain("No applications yet.");
    expect(none).toContain("0 applicants");
    data["applications:list"] = kept;
    // A link that arrives already narrowed shows only them, and the count says out of how many.
    search = "who=you";
    const yours = html(<ApplicantsScreen />);
    search = "";
    expect(yours).toMatch(/\d of 6 applicants/);
    expect(yours).toContain("Dana Cole");
    expect(yours).not.toContain("Sam Ortiz");
  });

  it("the front page counts everyone once, leads with who waits, and says when messages are ready to send or mail can't be read", () => {
    fill();
    const frame = { agent: "recruiter", name: "Recruiter", root: "/app/agents/recruiter", state: null, responsibility: "", tools: [], composer: null, ask: () => undefined, operations: "/app/agents/recruiter?view=operations" };
    const home = () => html(<AgentFrame.Provider value={frame}><RecruiterHome create={() => undefined} /></AgentFrame.Provider>);
    const page = home();
    keep("front", page);
    for (const text of ["waiting on you.", "Applied", "Your call", "Offered", "Getting ready", "Working", "Dana", "2 messages are ready to send", 'href="/app/agents/recruiter?view=operations#findings-ready"', "Two cleaners needed for Saturday", "How it works"]) expect(page, text).toContain(text);
    expect(page).not.toContain("can’t be read");
    // Nobody to decide on, and messages still waiting for a press: never "nobody is waiting".
    data["applications:list"] = (data["applications:list"] as { nextAction: unknown }[]).map((entry) => ({ ...entry, withPerson: false, nextAction: { by: "recruiter", what: "Send a reminder" } }));
    expect(home()).toContain("2 messages are ready to send.");
    data["recruiterFindings:list"] = { open: [], outcomes: [] };
    expect(home()).toContain("Nobody is waiting on you.");
    const overview = data["recruiter:overview"] as { inbox: object[] };
    data["recruiter:overview"] = { ...overview, inbox: [{ ...overview.inbox[0], status: "expired" }] };
    expect(home()).toContain("A hiring inbox can’t be read, so new mail may be missing.");
    data["applications:list"] = [];
    data["hiringNeeds:list"] = (data["hiringNeeds:list"] as object[]).map((need) => ({ ...need, hired: 0 }));
    expect(home()).toContain("Who are you hiring next?");
    fill();
  });

  it("everything about applicants that isn't the list itself stays a press away, and hidden from who can't use it", () => {
    fill();
    search = "";
    const office = renderToStaticMarkup(<CompanyProvider company={{ companyId: "c" as never, name: "Alpha Cleaning", timezone: "America/Chicago", role: "office" }}><ApplicantsScreen /></CompanyProvider>);
    expect(office).toContain("Dana Cole");
    expect(office).not.toContain("Add applicants");
  });

  it("an applicant opens with where they are and what they need from you, and a person decides", () => {
    fill();
    search = "open=a2";
    const page = html(<ApplicantsScreen />);
    keep("applicants", page);
    search = "";
    for (const text of ["Dana Cole", "Applied", "Checked", "Getting ready", "Working", "Recruiter suggests an interview", "Your turn", "Offer Dana the role?", "Hold to offer", "Interview", "Hold", "Not a fit", "Answers", "Messages", "Files", "History"]) expect(page, text).toContain(text);
    for (const text of ["Read by the AI reader", "by rule", "application_invitation"]) expect(page, text).not.toContain(text);
    // Nothing about the offer is hidden behind the press that sends it.
    expect(page).toContain("A yes means:");
    expect(page).toContain("$22.00 an hour");
    expect(page).toContain("7 days to answer");
    // How Recruiter got here is under History, with the brief's own changes.
    search = "open=a2&tab=activity";
    const activity = html(<ApplicantsScreen />);
    search = "";
    for (const text of ["How Recruiter got here", "Found in the hiring inbox (Indeed)", "Application: “New application for House Cleaner”", "Recruiter suggests an interview", "Changes to the brief", "Phone: “(512) 555-0142” → “512.555.0177”", "Owner A · on screen"]) expect(activity, text).toContain(text);
    // What was said, each with whether it arrived, is under Messages.
    const said = html(<Conversation detail={data["applications:get"] as never} now={T} timezone="America/Chicago" />);
    for (const text of ["Application link · delivered", "Next step for your House Cleaner application", "Dana Cole applied to House Cleaner."]) expect(said, text).toContain(text);
    // The brief and the files keep a page of their own.
    search = "open=a2&tab=documents";
    const documents = html(<ApplicantsScreen />);
    search = "";
    for (const text of ["Applicant brief", "Next actions", "Dana-Cole-resume.pdf"]) expect(documents, text).toContain(text);
  });

  it("once somebody decides to interview them, booking it leads, and what was booked is said", () => {
    fill();
    const turn = (interview: Record<string, unknown>) => {
      data["applications:get"] = { ...(data["applications:get"] as object), stage: "interview", interviews: [{ _id: "i2", ...interview }] };
      search = "open=a2";
      const page = html(<ApplicantsScreen />);
      search = "";
      return page;
    };
    const asked = />\s*Interview\s*<\/button>/;
    const toBook = turn({ status: "awaiting_slots" });
    for (const text of ["Book Dana’s interview.", "Book the interview", "Offer the role anyway", "Recruiter suggested an interview"]) expect(toBook, text).toContain(text);
    expect(toBook).not.toMatch(asked);
    expect(toBook).not.toContain("Offer Dana the role?");
    const choosing = turn({ status: "proposed" });
    for (const text of ["Dana is choosing a time.", "Set a time yourself"]) expect(choosing, text).toContain(text);
    expect(choosing).not.toMatch(asked);
    const booked = turn({ status: "confirmed", startsAt: Date.UTC(2030, 0, 7, 16) });
    for (const text of ["Offer Dana the role?", "Hold to offer", "Mon, Jan 7"]) expect(booked, text).toContain(text);
    expect(booked).toMatch(/Interview (?:<!-- -->)*[^<]*(?:<!-- -->)*[^<]*at 10:00/);
    expect(booked).not.toMatch(asked);
    // One that fell through can be asked for again.
    expect(turn({ status: "cancelled" })).toMatch(asked);
  });

  it("an offer can't be made without approved pay, a way to reach them and the words that go in it", () => {
    fill();
    const press = (terms: Record<string, unknown>) => {
      data["hiringOffers:forApplicant"] = { ...(data["hiringOffers:forApplicant"] as object), ...terms };
      search = "open=a2";
      const page = html(<ApplicantsScreen />);
      search = "";
      const at = page.indexOf("Hold to offer");
      return page.slice(page.lastIndexOf("<button", at), at);
    };
    expect(press({})).not.toMatch(/\sdisabled=""/);
    for (const missing of [{ pay: null }, { pay: "$22.00 an hour", to: null }, { to: "dana@example.test", startConditions: "" }, { startConditions: "After onboarding.", expectations: " " }, { expectations: "Weekdays.", status: "awaiting_approval", sends: false }]) expect(press(missing), JSON.stringify(missing)).toMatch(/\sdisabled=""/);
  });

  it("is what it was for a company that doesn't screen by rules: no guided call, no hold with a day, no shortcuts or role sections", () => {
    fill();
    const opened = (byRules: boolean) => {
      data["applications:get"] = { ...(data["applications:get"] as object), byRules };
      search = "open=a2";
      const page = html(<ApplicantsScreen />);
      search = "";
      return page;
    };
    expect(opened(false)).not.toContain("Call with a guide");
    expect(opened(true)).toContain("Call with a guide");
    // Hold asks for a reason either way. A day, what is missing and the waitlist come with the rules.
    const hold = (plain: boolean) => html(<HoldForm applicationId={"a2" as never} onDone={() => undefined} plain={plain} />);
    expect(hold(true)).toContain("Reason");
    for (const text of ["Waitlist", "Look again on", "What&#x27;s missing"]) {
      expect(hold(true), text).not.toContain(text);
      expect(hold(false), text).toContain(text);
    }
    const need = (data["hiringNeeds:list"] as never[])[0];
    const role = (available: boolean) => {
      data["hiringPath:forRole"] = { companyOn: false, available, screeningOn: false, path: "interview_review", pathName: "Interview and review", paths: {}, policy: null, history: [], openings: { openings: 2, left: 1 }, canApprove: true, canPause: true };
      data["applicationForms:overview"] = { forms: [], roles: [] };
      data["screeningRules:forRole"] = { companyOn: false, available, rubric: null, canDraft: true };
      data["hiringAgreement:forRole"] = { available: false, asked: false, standing: null, canApprove: true };
      return html(<RolePage need={need} section={null} />);
    };
    expect(role(false)).not.toMatch(/Say what it requires|Interview first/);
    expect(role(true)).toMatch(/Say what it requires[\s\S]*Interview first/);
  });

  it("an applicant's documents: the brief with its sources and bases, the role without a score, and next steps a person takes", () => {
    fill();
    search = "open=a2&tab=documents";
    const page = html(<ApplicantsScreen />);
    keep("applicant-brief", page);
    search = "";
    for (const text of [
      "Brief",
      "Files · 3",
      "Add more files",
      "Dana-Cole-resume.pdf",
      "Ready to review",
      "Checked for malware",
      "interview-notes.txt",
      "Couldn&#x27;t read this file",
      "This PDF is password-protected or locked.",
      "Restricted file",
      "Summary",
      "Applicant stated",
      "Recorded in interview notes",
      "Confirmed by owner",
      "Files disagree",
      "This one is right",
      "A newer file says something different",
      "Use the new value",
      "Cleaning experience",
      "Commercial cleaning",
      "Not provided.",
      "Against the role: House Cleaner",
      "Needs clarification",
      "Evidence provided",
      "There is no score; you decide.",
      "Which days and hours can you work?",
      "Next actions",
      "Confirm how to reach them",
      "Nothing is sent because a file was read.",
      "Other people named in the files",
      "never contacted by Recruiter",
      "Files they sent with their application",
      "Read into the brief",
    ])
      expect(page, text).toContain(text);
    // Sources open the file; no score, ranking or "fit" anywhere.
    expect(page).toContain("Dana-Cole-resume.pdf v2");
    expect(page).not.toMatch(/\d+\s*%\s*fit|fit score|score:|ranked|ranking/i);
  });

  it("Import applicants: files, what each costs, and people put together only on an email or phone, for a person to decide", () => {
    fill();
    search = "import=imp1";
    const page = html(<ApplicantsScreen />);
    keep("applicant-import", page);
    search = "";
    for (const text of [
      "Import applicants",
      "Add more files",
      "PDF, Word (.docx), plain text (.txt), JPG and PNG",
      "3 people found",
      "Maria Lopez",
      "Already an applicant",
      "Possibly someone already here",
      "New applicant",
      "Same name as Maria Lopez, with no shared email or phone. Kept apart.",
      "They are the same person",
      "person 2 of 2 in this file",
      "Add to existing",
      "Decide later",
      "Apply 2 decisions",
      "Nothing is sent from an import.",
    ])
      expect(page, text).toContain(text);
    // Before the first file: the uploader, with the formats, limits and what reading costs; no Drive button that goes nowhere.
    search = "import=new";
    const fresh = html(<ApplicantsScreen />);
    keep("applicant-import-new", fresh);
    search = "";
    for (const text of ["Let Recruiter read the paperwork", "Add resumes, applications, or interview notes. Recruiter will organize the information and identify what still needs clarification.", "Choose files", "or drag and drop them here", "Up to 50 files at a time.", "Role they applied for"]) expect(fresh, text).toContain(text);
    expect(fresh).not.toMatch(/Google Drive|scanned for viruses/i);
    // With Google's chooser set up and Drive connected, the Owner can pick files there; files being fetched show as not read yet.
    for (const [name, value] of Object.entries({ NEXT_PUBLIC_GOOGLE_CLIENT_ID: "123456-abc.apps.googleusercontent.com", NEXT_PUBLIC_GOOGLE_PICKER_API_KEY: "AIzaTestTestTestTestTestTestTestTestTes", NEXT_PUBLIC_GOOGLE_CLOUD_PROJECT_NUMBER: "123456" })) vi.stubEnv(name, value);
    data["applicantBriefs:driveChooser"] = { email: "owner@alpha.test" };
    (data["applicantBriefs:importDetail"] as { fromDrive: unknown[] }).fromDrive = [
      { fileId: "d1", name: "Lee Wong resume.pdf", state: "fetching", problem: null },
      { fileId: "d2", name: "cv.pdf", state: "failed", problem: "Selestial can't open this file through the company's Google Drive connection (owner@alpha.test). Pick it while signed in to that Google account." },
    ];
    search = "import=imp1";
    const withDrive = html(<ApplicantsScreen />);
    keep("applicant-import-drive", withDrive);
    search = "";
    vi.unstubAllEnvs();
    for (const text of ["From Google Drive", "Sign in as owner@alpha.test", "Getting it from Google Drive · not read yet", "Couldn&#x27;t get this file from Google Drive", "Pick it while signed in to that Google account."]) expect(withDrive, text).toContain(text);
    // Everyone was added, but a file with nobody in it is still here: the import says so instead of finishing.
    const detail = data["applicantBriefs:importDetail"] as { groups: Record<string, unknown>[]; unplaced: number; fromDrive: unknown[] };
    detail.groups = detail.groups.map((g) => ({ ...g, appliedTo: "a1" }));
    detail.unplaced = 1;
    detail.fromDrive = [];
    data["applicantBriefs:openImports"] = [{ _id: "imp1", status: "review", files: 3, reading: 0, people: 3, waiting: 0, unplaced: 1, updatedAt: T }];
    search = "import=imp1";
    const loose = html(<ApplicantsScreen />);
    search = "";
    expect(loose).toContain("1 file here has nobody in it, so it wasn&#x27;t added to anyone. Remove it above, or discard the rest of this import.");
    expect(loose).not.toContain("Apply 0 decisions");
    const list = html(<ApplicantsScreen />);
    expect(list).toContain("1 file with nobody in it");
    expect(list).not.toContain("0 people to review");
  });

  it("screening shows each criterion with the applicant's words, and a person decides", () => {
    fill();
    const page = html(<ScreeningScreen />);
    keep("screening", page);
    for (const text of ["Recruiter&#x27;s reading", "Has reliable transportation", "“I have my own car”", "fixed requirement", "Needs clarification", "Invite to interview", "Decline"]) expect(page, text).toContain(text);
    expect(page).not.toMatch(/score/i);
  });

  it("interviews, offers and onboarding show where each one stands", () => {
    fill();
    const interviews = html(<InterviewsScreen />);
    const offers = html(<OffersScreen />);
    const needs = html(<HiringNeedsScreen />);
    keep("interviews", interviews);
    keep("offers", offers);
    keep("hiring-needs", needs);
    for (const text of ["Waiting for times", "Booked", "Lee Wong", "Open time", "Offer interview times"]) expect(interviews, text).toContain(text);
    for (const text of ["Ava Chen", "Accepted", "Agreement: not started", "1 new worker is onboarding", "Onboarding &amp; Readiness"]) expect(offers, text).toContain(text);
    // Onboarding is its own tab: each item's state and who confirmed it. Received is never shown as approved.
    const onboarding = html(<OnboardingScreen />);
    keep("onboarding-readiness", onboarding);
    for (const text of ["Noah Kim", "Not ready yet", "Background check recorded", "Received", "Approved", "Confirmed by Owner A", "On their record", "Add it on their record in Cleaners", "Still needed before work: Background check recorded (received), Service areas (missing)."]) expect(onboarding, text).toContain(text);
    expect(onboarding).not.toContain("Approve readiness</button>");
    for (const text of ["Portal and messages", "Send a new link", "Copy link", "Email permission is needed."]) expect(onboarding).toContain(text);
    for (const text of ["House Cleaner", "1/3", "$22 an hour", "Deep-Clean Specialist", "Paused", "Required: "]) expect(needs, text).toContain(text);
  });

  it("the Playbook holds the roles, the inbox boundary, the five messages in order with hiring decisions kept for a person, the FAQ and the services in plain words", () => {
    fill();
    const page = html(<HiringSetupScreen />);
    keep("hiring-setup", page);
    for (const text of ["The roles Recruiter hires for", "Where Recruiter looks for hiring mail", "A hiring inbox", "A Gmail label", "Find hiring emails in my business inbox", "It may miss an inquiry", "Recruiter doesn&#x27;t create labels", "Recent reads", "4 looked at · 2 opened · 1 possibly hiring-related", "Send the application link", "Ask me first", "You decide who moves forward", "You make the offer or decline", "never sends a hiring decision by itself", "Hiring answers", "More settings", "Supplies: we provide all supplies.", "Services Recruiter uses"]) expect(page, text).toContain(text);
    expect(page).toContain("Gmail&#x27;s read permission covers your whole mailbox");
  });
});

describe("Recruiter's application forms and board", () => {
  const form = standardCleanerForm();
  const look = { display: "one_at_a_time" as const, accentColor: "#6838ef", logoUrl: null, companyName: "Alpha Cleaning", copy: { title: "Apply for House Cleaner at Alpha Cleaning", intro: "It takes about five minutes.", submitLabel: "Submit application", thankYouTitle: "Your application is in", thankYouBody: "" } };
  const fillForms = () => {
    fill();
    data["applicationForms:overview"] = {
      forms: [{ id: "f1", name: "Cleaner application", template: "standard_cleaner", isDefault: true, publishedVersion: 2, draftDiffers: true, display: "one_at_a_time", questions: 24, accentColor: "#6838ef", usedBy: ["House Cleaner"], updatedAt: T, draftSavedBy: "Owner A" }],
      roles: [{ id: "n1", title: "House Cleaner", status: "open", formId: null, formName: "Cleaner application", publicApply: true, slug: "house-cleaner", url: "https://app.selestial.test/apply/alpha/house-cleaner" }],
      templates: [{ key: "standard_cleaner", name: "Cleaner application", blurb: "The full application." }],
      handle: "alpha",
      careersUrl: "https://app.selestial.test/apply/alpha",
      canDraft: true,
      canPublish: true,
    };
    data["applicationForms:get"] = {
      form: { id: "f1", name: "Cleaner application", template: "standard_cleaner", isDefault: true, publishedVersion: 2, publishedAt: T, archived: false, draftRevision: 4, draftSavedAt: T, draftSavedBy: "Owner A", draftDiffers: false },
      draft: form,
      versions: [{ version: 2, publishedAt: T, publishedBy: "Owner A", note: null, restoredFrom: null, current: true }],
      roles: [{ id: "n1", title: "House Cleaner", status: "open", publicApply: true, url: "https://app.selestial.test/apply/alpha/house-cleaner" }],
      sample: { title: "House Cleaner", coverageAreas: ["78701"], questions: [] },
      brand: { companyName: "Alpha Cleaning", brandColor: "#6838ef", logoUrl: null },
      catalog: { builtins: [{ id: "resume", name: "Resume", kind: "file", label: "Resume", help: "", locked: [] }], kinds: [{ kind: "text", label: "Short answer" }], displays: [{ id: "one_at_a_time", label: "One question at a time", blurb: "" }, { id: "sections", label: "One page with sections", blurb: "" }], workAuthorizedWording: "" },
      handle: "alpha",
      careersUrl: "https://app.selestial.test/apply/alpha",
      canDraft: true,
      canPublish: true,
    };
  };

  it("the board shows the pipeline's columns with each applicant, and a way to move them without dragging", () => {
    fillForms();
    search = "layout=board";
    const page = html(<ApplicantsScreen />);
    keep("applicants-board", page);
    search = "";
    for (const text of ["data-testid=\"board\"", "Inbox", "Invited", "Applying", "Screening", "Interview", "Decision", "Offer", "Onboarding", "Drop a card here to close the application.", "Maria Lopez", "Dana Cole", "Move to…", "Add applicants", "Search applicants by name or role", "List"]) expect(page, text).toContain(text);
  });

  it("from the board, an applicant opens on a page of their own, and the way back is the board", () => {
    fill();
    search = "layout=board&open=a2";
    const page = html(<ApplicantsScreen />);
    keep("applicants-board-open", page);
    search = "";
    expect(page).toContain('data-testid="applicant-record"');
    expect(page).toContain("Dana Cole");
    expect(page).toContain('href="/app/agents/recruiter/applicants?layout=board"');
  });

  it("application forms list the forms, which role uses which, and the public links", () => {
    fillForms();
    const page = html(<FormsHome />);
    keep("application-forms", page);
    for (const text of ["Application forms", "Cleaner application", "Default", "Published v2", "Unpublished changes", "Used by House Cleaner", "Careers page", "https://app.selestial.test/apply/alpha", "Anyone can apply", "New form"]) expect(page, text).toContain(text);
  });

  it("the builder draws the form as an applicant sees it, beside its sections and questions", () => {
    fillForms();
    const page = html(<FormBuilder formId={"f1" as never} />);
    keep("application-form-builder", page);
    for (const text of ["Layout and look", "Page words", "Invitation email", "Share and send", "Getting to jobs", "Do you have a car you can use to get to jobs?", "Ends the application on an answer", "Apply for House Cleaner at Alpha Cleaning", "1 of ", "Continue", "One question at a time"]) expect(page, text).toContain(text);
  });

  it("one question at a time: the first question, a progress bar, and lettered choices", () => {
    const need = { title: "House Cleaner", coverageAreas: [], questions: [] };
    const fields = fieldsFor(form, need, "Alpha Cleaning");
    const page = html(<ApplicationForm look={look} fields={fields} sections={sectionsFor(form, need)} answers={{}} onAnswer={() => undefined} attestation="True." onContinue={async () => true} onSubmit={() => undefined} busy={null} problem={null} saved={false} jumpTo={{ key: "f.own_car", n: 1 }} />);
    for (const text of ["Do you have a car you can use to get to jobs?", "data-letter=\"A\"", "Getting to jobs", "Continue"]) expect(page, text).toContain(text);
  });

  it("reads a pasted list of people to send the application to", () => {
    expect(parseRecipients("Maria Lopez <Maria@Example.test>\njames@example.test; Lee Chen, lee@example.test\nnot an address")).toEqual([
      { email: "maria@example.test", name: "Maria Lopez" },
      { email: "james@example.test" },
      { email: "lee@example.test", name: "Lee Chen" },
    ]);
  });
});

describe("Applicant search across views", () => {
  it("matches a name or role, ignores case and spaces, and keeps everyone when empty", async () => {
    const { matchesSearch } = await import("./shared");
    expect(matchesSearch("", "Maria Lopez")).toBe(true);
    expect(matchesSearch("  maria ", "Maria Lopez", "Cleaner")).toBe(true);
    expect(matchesSearch("clean", null, "House Cleaner")).toBe(true);
    expect(matchesSearch("dana", "Maria Lopez", "Cleaner")).toBe(false);
  });
});

describe("applicants over everyone, once the searchable list is whole", () => {
  const found = (id: string, name: string, extra: Record<string, unknown> = {}) => ({ applicationId: id, rev: 1, name, detailsRemoved: false, needId: "n1", role: "House Cleaner", roleSeen: null, stage: "screening", next: "you", source: "website", appliedAt: T - DAY, submittedAt: T - DAY, requirement: "none", standing: "not_scored", standingWords: "Not screened by rules", match: null, stale: false, rubricVersion: null, pending: [], nextAction: { by: "owner", what: "Decide the next step", dueAt: T + DAY }, hold: null, route: null, closure: null, contactStatus: "direct", bounced: false, withPerson: false, waitingOnReply: false, ...extra });
  const show = (rows: unknown[], count = { matched: rows.length, unresolved: 0 }) => {
    data["applicantSearch:state"] = { offered: true, ready: true };
    data["applicantSearch:page"] = { rows, next: null, done: true, looked: rows.length, unresolved: 0, search: { ready: true } };
    data["applicantSearch:count"] = { ...count, looked: rows.length, next: null, done: true, stages: { screening: rows.length }, standings: {}, search: { ready: true } };
    data["applicantSearch:views"] = { screening: true, presets: [{ key: "all", name: "All", words: "", filter: { open: true }, sort: "newest", count: rows.length }], next: null, done: true, ready: null, saved: [], canShare: true, search: { ready: true } };
  };
  afterAll(() => {
    data["applicantSearch:state"] = { offered: false, ready: false, built: 0 };
  });

  it("shows where each person stands and their points or range, and nothing like a score for a role without approved rules", () => {
    search = "";
    show([
      found("a1", "Dana Reyes", { requirement: "met", standing: "needs_information", match: { low: 80, high: 100, complete: false, words: "" }, musts: [{ key: "days", label: "Works weekends", state: "met" }, { key: "area", label: "Works in East", state: "unknown" }] }),
      found("a2", "Sam Lee", { requirement: "unmet", standing: "mismatch", match: { low: 79.6, high: 79.6, complete: true, words: "" }, musts: [{ key: "days", label: "Works weekends", state: "unmet" }] }),
      found("a3", "Nia Cole"),
    ]);
    const page = html(<ApplicantsScreen />);
    for (const words of ["Dana Reyes", "80% to 100%", "79.6%", "3 applicants", "Works in East"]) expect(page, words).toContain(words);
    const nia = page.slice(page.lastIndexOf('data-testid="found-row"'));
    expect(nia).toContain("Nia Cole");
    expect(nia).not.toMatch(/\d%|Not screened|role match/);
  });

  it("says who can't be told, and names a part of a link it couldn't read instead of ignoring it", () => {
    search = "days=Saturday,Sunday&daymatch=all&hours=600-900&jobs=3&stage=nonsense";
    show([], { matched: 0, unresolved: 4 });
    const page = html(<ApplicantsScreen />);
    expect(page).toContain("4 more can’t be told");
    const chips = page.slice(page.indexOf('data-testid="list-toolbar"')).replace(/<[^>]+>/g, " ");
    expect(chips).toMatch(/Can work both Saturday and Sunday, 10.*3/i);
    expect(chips).toMatch(/At least 3 jobs a week/i);
    expect(chips).toContain("Clear filters");
    expect(page).toContain("couldn’t be read (stage)");
    search = "";
  });

});

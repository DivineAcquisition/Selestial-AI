/**
 * Made-up Inbox records for the operator visual harness (tests/visual/app.mjs, screens "inbox*"). Every name, number
 * and address is invented (555 numbers, example.com and example.test addresses). The shapes follow what
 * convex/inbox.ts (`overview`, `thread`), convex/clientCare.ts (`forRecord`) and convex/managedEmail.ts (`threads`,
 * `thread`) return, so the real Inbox screens draw them the way they draw live answers.
 *
 * The main case: Hannah Morales asks what time the team is coming Friday. The visit card on the earlier reminder shows
 * the booked visit and its time, the Care agent's reply waits for an OK, and a teammate's note stays inside the team.
 */
import { NOW } from "./app-fixture";

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

const VIEW_WORDS = { needs_you: "Needs you", mine: "Mine", agents: "Agents handling", review: "Needs review", external: "Answered in Quo", snoozed: "Snoozed", done: "Done", opted_out: "Opted out", all: "All open" } as const;
const VIEWS = (Object.keys(VIEW_WORDS) as (keyof typeof VIEW_WORDS)[]).map((view) => ({ view, label: VIEW_WORDS[view] }));

function row(over: Record<string, unknown>) {
  return {
    conversationId: "conv_0",
    address: "+13125550100",
    name: "Someone",
    known: true,
    kinds: ["customer"],
    provider: "native",
    channel: "sms",
    owner: "agents",
    ownerWords: "Agents",
    ownerIsMe: false,
    agentsPaused: false,
    preview: { direction: "in", text: "Hello", at: NOW - HOUR },
    lastAt: NOW - HOUR,
    unread: false,
    waitingSince: null,
    snoozedUntil: null,
    done: false,
    optedOut: false,
    drafts: 0,
    mentionsMe: false,
    views: ["all"],
    here: [],
    blocked: null,
    ...over,
  };
}

const rows = [
  row({ conversationId: "conv_hannah", address: "+13125550142", name: "Hannah Morales", unread: true, waitingSince: NOW - 19 * MIN, drafts: 1, views: ["needs_you", "agents", "all"], preview: { direction: "in", text: "Hi! What time is the team coming Friday?", at: NOW - 19 * MIN }, lastAt: NOW - 19 * MIN, here: [{ name: "Dana Cruz", typing: false }] }),
  row({ conversationId: "conv_rosa", address: "+13125550187", name: "Rosa Diaz", kinds: ["cleaner"], owner: "member", ownerWords: "You", ownerIsMe: true, views: ["needs_you", "mine", "all"], preview: { direction: "out", text: "Can you take Thursday’s 1 PM at Lakeview?", at: NOW - 42 * MIN, failed: true }, lastAt: NOW - 42 * MIN }),
  row({ conversationId: "conv_owen", address: "+13125550163", name: "Owen Park", kinds: ["customer"], mentionsMe: true, waitingSince: NOW - 2 * HOUR, views: ["needs_you", "agents", "all"], preview: { direction: "in", text: "Is the deep clean quote still good for next month?", at: NOW - 2 * HOUR }, lastAt: NOW - 2 * HOUR }),
  row({ conversationId: "conv_unknown", address: "+13125550111", name: "+13125550111", known: false, kinds: [], waitingSince: NOW - 3 * HOUR, views: ["needs_you", "review", "all"], owner: "review", ownerWords: "Needs review", preview: { direction: "in", text: "Do you clean offices on weekends? Found you at https://example.com/a/very/long/link/that/keeps/going/and/going/without/a/break", at: NOW - 3 * HOUR }, lastAt: NOW - 3 * HOUR }),
  row({ conversationId: "conv_long", address: "+13125550175", name: "Maximiliana Alexandra Featherstonehaugh-Worthington", kinds: ["customer", "applicant"], provider: "quo", owner: "external", ownerWords: "Someone in the Quo app", views: ["external", "all"], blocked: "The Quo connection needs attention, so texts can’t be sent from this number.", preview: { direction: "out", text: "Thanks, see you then!", at: NOW - DAY }, lastAt: NOW - DAY }),
  row({ conversationId: "conv_stop", address: "+13125550198", name: "Jordan Blake", optedOut: true, views: ["opted_out"], preview: { direction: "in", text: "STOP", at: NOW - 2 * DAY }, lastAt: NOW - 2 * DAY }),
];

const counts = { needs_you: 4, mine: 1, agents: 2, review: 1, external: 1, snoozed: 0, done: 0, opted_out: 1, all: 5 };

export const inboxOverview = {
  me: "member_owner",
  myName: "Avery Stone",
  company: "Harbor Clean Co.",
  canManage: true,
  team: [
    { id: "member_owner", name: "Avery Stone" },
    { id: "member_dana", name: "Dana Cruz" },
    { id: "member_luis", name: "Luis Romero" },
  ],
  views: VIEWS,
  counts,
  rows,
  replies: [{ id: "reply_1", title: "On the way", body: "Hi {first}, your team from {company} is on the way.", mine: true }],
  ai: { available: true, why: null },
};

const base = {
  provider: "native",
  sender: "+13125550100",
  channel: "sms",
  owner: { kind: "agents" },
  ownerWords: "Agents",
  ownerReason: "New conversations are answered by the agents.",
  agentsPaused: false,
  snoozedUntil: null,
  doneAt: null,
  optedOut: false,
  blocked: null,
  drafts: [],
  here: [],
  assists: [],
  assistSkips: false,
  context: [],
  timezone: "America/Chicago",
  readAt: NOW - DAY,
  me: "member_owner",
  canDecide: true,
  photos: { allowed: true, words: "a JPEG, PNG or GIF up to 1 MB" },
  pricePerSegment: 300,
  pricePerPhoto: 1000,
};

const text = (over: Record<string, unknown>) => ({ kind: "text", direction: "out", body: "", by: null, byKind: null, mine: false, status: null, problem: null, retry: false, card: null, photos: [], ...over });

const FRIDAY = "Fri, Dec 18 · 9:00 AM – 11:00 AM";

export const hannahThread = {
  ...base,
  conversationId: "conv_hannah",
  address: "+13125550142",
  name: "Hannah Morales",
  firstName: "Hannah",
  people: [{ kind: "customer", id: "customer_hannah", name: "Hannah Morales" }],
  items: [
    text({ id: "msg_1", at: NOW - 3 * DAY - 2 * HOUR, body: `Your cleaning is booked for ${FRIDAY}. Reply here with any questions.`, by: "Selestial", byKind: "system", status: { key: "delivered", label: "Delivered", tone: "good" }, card: { kind: "visit", label: "Visit", title: FRIDAY, detail: "With Ana Ruiz", state: "Scheduled", tone: "info", open: { label: "Open visit", path: "/app/calendar?view=day&date=2026-12-18&item=jobs%3Ajob_hannah" }, fallback: `Your cleaning is booked for ${FRIDAY}.` } }),
    text({ id: "msg_2", direction: "in", at: NOW - 3 * DAY - 2 * HOUR + 4 * MIN, body: "Perfect, thank you!" }),
    text({ id: "msg_3", at: NOW - 3 * DAY - 2 * HOUR + 6 * MIN, body: "You’re welcome, Hannah. Ana will bring the unscented products you asked for.", by: "Care", byKind: "agent", status: { key: "delivered", label: "Delivered", tone: "good" } }),
    { kind: "note", id: "note_1", at: NOW - 3 * DAY, body: "@Luis she prefers a text 30 minutes before arrival. Gate code is on the client record.", by: "Dana Cruz", mine: false, mentions: ["Luis Romero"] },
    text({ id: "msg_4", direction: "in", at: NOW - 19 * MIN, body: "Hi! What time is the team coming Friday?" }),
  ],
  drafts: [{ approvalId: "approval_care", agent: "Care", summary: "Confirm Friday’s arrival window", body: "Hi Hannah! Ana arrives Friday between 9:00 and 11:00 AM. We’ll text you 30 minutes before she gets there.", at: NOW - 17 * MIN, segments: 1 }],
  here: [{ name: "Dana Cruz", typing: false }],
  context: [{ kind: "customer", id: "customer_hannah", name: "Hannah Morales", email: "hannah@example.test", address: null, upcoming: { id: "job_hannah", at: Date.UTC(2026, 11, 18, 15, 0), when: "Fri, Dec 18 · 9:00 AM – 11:00 AM", words: "Friday, December 18, between 9:00 AM and 11:00 AM", title: "Standard clean" }, last: { id: "job_prev", at: Date.UTC(2026, 11, 4, 15, 0), when: "Fri, Dec 4 · 9:00 AM – 11:00 AM", words: "Friday, December 4, between 9:00 AM and 11:00 AM", title: "Standard clean" }, owedCents: 0, since: "May 29, 2026", open: "/app/clients/customer_hannah", relationship: "active", quote: null, booking: null, offers: null, stage: null }],
  readAt: NOW - DAY,
};

export const rosaThread = {
  ...base,
  conversationId: "conv_rosa",
  address: "+13125550187",
  name: "Rosa Diaz",
  firstName: "Rosa",
  people: [{ kind: "cleaner", id: "cleaner_rosa", name: "Rosa Diaz" }],
  owner: { kind: "member", memberId: "member_owner" },
  ownerWords: "You",
  ownerReason: "Avery Stone took over the conversation.",
  items: [
    text({ id: "r1", at: NOW - 2 * DAY, body: "New visit offer: Thu, Dec 17 · 1:00 PM – 4:00 PM, deep clean in Lakeview. Reply YES to take it.", by: "Dispatch", byKind: "agent", status: { key: "delivered", label: "Delivered", tone: "good" }, card: { kind: "offer", label: "Job offer", title: "Thu, Dec 17 · 1:00 PM – 4:00 PM", detail: "To Rosa Diaz", state: "Offer open", tone: "info", open: { label: "Open visit", path: "/app/calendar?view=day&date=2026-12-17&item=jobs%3Ajob_rosa" }, fallback: "New visit offer." } }),
    text({ id: "r2", direction: "in", at: NOW - 2 * DAY + 30 * MIN, body: "Maybe, what's the address?" }),
    text({ id: "r3", at: NOW - 42 * MIN, body: "Can you take Thursday’s 1 PM at Lakeview?", by: "You", byKind: "member", mine: true, status: { key: "failed", label: "Not delivered", tone: "bad" }, problem: "The carrier refused the text. Check the number or try again.", retry: true }),
  ],
  context: [{ kind: "cleaner", id: "cleaner_rosa", name: "Rosa Diaz", email: "rosa@example.test", address: null, upcoming: { id: "job_rosa", at: Date.UTC(2026, 11, 16, 14, 0), when: "Wed, Dec 16 · 8:00 AM – 10:30 AM", words: "Wednesday, December 16, between 8:00 AM and 10:30 AM", title: "Standard clean" }, last: null, owedCents: 0, since: null, open: "/app/cleaners/cleaner_rosa", relationship: null, quote: null, booking: null, offers: { count: 2, next: { when: "Thu, Dec 17 · 1:00 PM – 3:00 PM", respondBy: "Wed 6:00 PM" } }, stage: null }],
};

export const owenThread = {
  ...base,
  conversationId: "conv_owen",
  address: "+13125550163",
  name: "Owen Park",
  firstName: "Owen",
  people: [{ kind: "customer", id: "customer_owen", name: "Owen Park" }],
  ownerReason: "Sales follows up with new leads.",
  items: [
    text({ id: "o1", at: NOW - 6 * DAY, body: "Here’s your deep clean quote. Open it to see the details.", by: "Sales", byKind: "agent", status: { key: "delivered", label: "Delivered", tone: "good" }, card: { kind: "quote", label: "Quote", title: "Quote sent", detail: null, state: "Link sent", tone: "info", open: null, fallback: "Here’s your quote." } }),
    text({ id: "o2", at: NOW - 5 * DAY, body: "Your invoice for the last visit: https://pay.example.com/i/1042", by: "Selestial", byKind: "system", status: { key: "delivered", label: "Delivered", tone: "good" }, card: { kind: "payment", label: "Invoice 1042", title: "$180", detail: null, state: "$130 still due", tone: "warning", open: { label: "Open invoice", path: "/app/invoices/inv_1042" }, fallback: "Your invoice." } }),
    { kind: "note", id: "o3", at: NOW - 3 * HOUR, body: "@Avery can you check the price before Sales replies?", by: "Luis Romero", mine: false, mentions: ["Avery Stone"] },
    text({ id: "o4", direction: "in", at: NOW - 2 * HOUR, body: "Is the deep clean quote still good for next month?" }),
  ],
  context: [{ kind: "customer", id: "customer_owen", name: "Owen Park", email: "owen@example.test", address: null, upcoming: null, last: null, owedCents: 0, since: "Dec 12, 2026", open: "/app/clients/customer_owen", relationship: "prospect", quote: { id: "quote_owen", state: "Sent", tone: "info", total: "$180", first: "$320", expires: "Tue, Dec 22" }, booking: { id: "booking_owen", state: "Waiting on the client", tone: "warning", when: "Mon, Jan 11 · 9:00 AM – 1:00 PM" }, offers: null, stage: null }],
};

export const unknownThread = {
  ...base,
  conversationId: "conv_unknown",
  address: "+13125550111",
  name: "+13125550111",
  firstName: null,
  people: [],
  owner: { kind: "review" },
  ownerWords: "Needs review",
  ownerReason: "Nobody on your records has this number, so a person decides who answers.",
  items: [text({ id: "u1", direction: "in", at: NOW - 3 * HOUR, body: "Do you clean offices on weekends? Found you at https://example.com/a/very/long/link/that/keeps/going/and/going/without/a/break" })],
};

export const longThread = {
  ...base,
  conversationId: "conv_long",
  address: "+13125550175",
  name: "Maximiliana Alexandra Featherstonehaugh-Worthington",
  firstName: "Maximiliana",
  people: [
    { kind: "customer", id: "customer_max", name: "Maximiliana Alexandra Featherstonehaugh-Worthington" },
    { kind: "applicant", id: "applicant_max", name: "Max Worthington" },
  ],
  provider: "quo",
  owner: { kind: "external" },
  ownerWords: "Someone in the Quo app",
  ownerReason: "Someone answered in the Quo app, so the agents stepped back.",
  blocked: "The Quo connection needs attention, so texts can’t be sent from this number.",
  photos: { allowed: false, words: "Photos can be sent only from your Selestial number." },
  pricePerSegment: null,
  pricePerPhoto: null,
  items: [
    text({ id: "l1", direction: "in", at: NOW - DAY - 10 * MIN, body: "Can you book us for the 22nd?" }),
    text({ id: "l2", at: NOW - DAY, body: "Thanks, see you then!", by: "Luis Romero", byKind: "member", status: { key: "delivered", label: "Delivered", tone: "good" }, card: { kind: "booking", label: "Booking", title: "Tue, Dec 22 · 10:00 AM – 1:00 PM", detail: null, state: "Scheduled", tone: "good", open: { label: "Open visit", path: "/app/calendar?view=day&date=2026-12-22&item=jobs%3Ajob_max" }, fallback: "Booked." } }),
  ],
  context: [
    { kind: "customer", id: "customer_max", name: "Maximiliana Alexandra Featherstonehaugh-Worthington", email: "max@example.test", address: null, upcoming: { id: "job_max", at: Date.UTC(2026, 11, 22, 16, 0), when: "Tue, Dec 22 · 10:00 AM – 2:00 PM", words: "Tuesday, December 22, between 10:00 AM and 2:00 PM", title: "Move-out clean" }, last: null, owedCents: 12_500, since: "Nov 15, 2026", open: "/app/clients/customer_max", relationship: "active", quote: null, booking: null, offers: null, stage: null },
    { kind: "applicant", id: "applicant_max", name: "Max Worthington", email: null, address: null, upcoming: null, last: null, owedCents: 0, since: null, open: "/app/agents/recruiter/applicants?q=Max%20Worthington", relationship: null, quote: null, booking: null, offers: null, stage: { words: "Interview", closed: false, applied: "Dec 2, 2026" } },
  ],
};

export const stopThread = {
  ...base,
  conversationId: "conv_stop",
  address: "+13125550198",
  name: "Jordan Blake",
  firstName: "Jordan",
  people: [{ kind: "customer", id: "customer_jordan", name: "Jordan Blake" }],
  optedOut: true,
  items: [text({ id: "s1", direction: "in", at: NOW - 2 * DAY, body: "STOP" })],
};

export const inboxThreads = [hannahThread, rosaThread, owenThread, unknownThread, longThread, stopThread];

export const careForHannah = {
  rows: [{ id: "care_1", open: true, status: "in_progress", statusWords: "In progress", categoryWords: "Visit and service questions", urgency: "normal", held: false, line: "Confirm Friday’s arrival time with Hannah.", visit: "Friday at 9:00 AM", updatedAt: NOW - 17 * MIN }],
  open: 1,
  paused: false,
};

// ── Email ────────────────────────────────────────────────────────────────────────────────────────

const emailRow = (over: Record<string, unknown>) => ({ id: "email_0", counterpart: "someone@example.test", counterpartName: null, subject: null, workflow: "general", team: "team", owner: "agents", ownerName: "Agents", ownerReason: "", agentsPaused: false, unread: false, activityAt: NOW - HOUR, lastInboundAt: null, lastOutboundAt: null, applicationId: null, customerId: null, ...over });

export const emailRows = [
  emailRow({ id: "email_kim", counterpart: "kim.lee@example.test", counterpartName: "Kim Lee", subject: "Interview times for house cleaner role", workflow: "hiring", owner: "review", ownerName: "Needs you", ownerReason: "The applicant asked a question the Recruiter agent can’t answer.", unread: true, activityAt: NOW - 35 * MIN, applicationId: "application_kim" }),
  emailRow({ id: "email_ben", counterpart: "ben@example.test", counterpartName: "Ben Ortiz", subject: "Invoice question", workflow: "finance", owner: "member", ownerName: "Dana Cruz", ownerReason: "Dana Cruz took over the conversation.", activityAt: NOW - 5 * HOUR }),
  emailRow({ id: "email_noname", counterpart: "facilities-team-with-a-very-long-address@offices.example.com", subject: null, workflow: "sales", owner: "agents", ownerName: "Agents", ownerReason: "Sales answers new enquiries.", agentsPaused: true, activityAt: NOW - 2 * DAY }),
];

const sent = (over: Record<string, unknown>) => ({ kind: "sent", id: "sent_0", at: NOW - DAY, from: "hiring@harborclean.example.com", subject: null, text: "", html: null, status: "delivered", problem: null, byAgent: null, byPerson: false, attachments: [], automatic: false, verified: true, handledBy: null, ...over });
const received = (over: Record<string, unknown>) => ({ kind: "received", id: "in_0", at: NOW - HOUR, from: "Someone <someone@example.test>", subject: null, text: "", html: null, status: "received", problem: null, byAgent: null, byPerson: false, attachments: [], automatic: false, verified: true, handledBy: null, ...over });

export const emailThreads: Record<string, unknown> = {
  email_kim: {
    id: "email_kim",
    counterpart: "kim.lee@example.test",
    counterpartName: "Kim Lee",
    subject: "Interview times for house cleaner role",
    workflow: "hiring",
    owner: "review",
    ownerName: "Needs you",
    timezone: "America/Chicago",
    recipients: [{ address: "kim.lee@example.test", label: "The address they wrote from" }, { address: "kim.lee.applies@example.test", label: "On the application" }],
    ownerReason: "The applicant asked a question the Recruiter agent can’t answer.",
    mine: false,
    agentsPaused: false,
    unread: true,
    sentFrom: "hiring@harborclean.example.com",
    linked: { applicationId: "application_kim", applicantId: "applicant_kim", applicationStage: "interview_scheduling", customerId: null, cleanerId: null },
    items: [
      sent({ id: "sent_kim", at: NOW - DAY, subject: "Interview times for house cleaner role", text: "Hi Kim,\n\nThanks for applying to Harbor Clean Co. Could you do a 20-minute call on Wednesday at 10:00 AM or Thursday at 2:00 PM?\n\nRecruiter, Harbor Clean Co.", byAgent: "recruiter" }),
      received({ id: "in_kim", at: NOW - 35 * MIN, from: "Kim Lee <kim.lee@example.test>", subject: "Re: Interview times for house cleaner role", text: "Thursday works. Do I need to bring my own supplies? I attached my references.", attachments: [{ name: "references.pdf", type: "application/pdf", state: "stored", why: null, index: 0, gate: "ready", retryId: null }, { name: "id-scan.heic", type: "image/heic", state: "stored", why: null, index: 1, gate: "unfinished", retryId: "storage_kim_2" }] }),
    ],
  },
  email_ben: {
    id: "email_ben",
    counterpart: "ben@example.test",
    counterpartName: "Ben Ortiz",
    subject: "Invoice question",
    workflow: "finance",
    owner: "member",
    ownerName: "Dana Cruz",
    timezone: "America/Chicago",
    recipients: [{ address: "ben@example.test", label: "The address they wrote from" }],
    ownerReason: "Dana Cruz took over the conversation.",
    mine: false,
    agentsPaused: false,
    unread: false,
    sentFrom: "billing@harborclean.example.com",
    linked: { applicationId: null, applicantId: null, applicationStage: null, customerId: "customer_ben", cleanerId: null },
    items: [received({ id: "in_ben", at: NOW - 5 * HOUR, from: "Ben Ortiz <ben@example.test>", subject: "Invoice question", text: "Hi, I was charged twice for last week. Can you check?", verified: false })],
  },
  email_noname: {
    id: "email_noname",
    counterpart: "facilities-team-with-a-very-long-address@offices.example.com",
    counterpartName: null,
    subject: null,
    workflow: "sales",
    owner: "agents",
    ownerName: "Agents",
    timezone: "America/Chicago",
    recipients: [{ address: "facilities-team-with-a-very-long-address@offices.example.com", label: "The address they wrote from" }],
    ownerReason: "Sales answers new enquiries.",
    mine: false,
    agentsPaused: true,
    unread: false,
    sentFrom: "hello@harborclean.example.com",
    linked: { applicationId: null, applicantId: null, applicationStage: null, customerId: null, cleanerId: null },
    items: [sent({ id: "sent_no", at: NOW - 2 * DAY, from: "hello@harborclean.example.com", text: "Thanks for reaching out about office cleaning. What size is the space?", byAgent: "sales", status: "not_sent", problem: "Paused before sending." })],
  },
};

/**
 * The answers the Inbox screens read, keyed the way the harness's "convex/react" stand-in looks them up: by function
 * name, or by function name and arguments for queries that answer per record.
 */
export function inboxAnswers(): Record<string, unknown> {
  const out: Record<string, unknown> = {
    "inbox:overview": inboxOverview,
    "managedEmail:threads": emailRows,
    "clientCare:forRecord": { rows: [], open: 0, paused: false },
  };
  for (const thread of inboxThreads) out[`inbox:thread#${JSON.stringify({ companyId: "company_visual", conversationId: thread.conversationId })}`] = thread;
  out[`clientCare:forRecord#${JSON.stringify({ companyId: "company_visual", conversationId: "conv_hannah" })}`] = careForHannah;
  for (const [id, thread] of Object.entries(emailThreads)) out[`managedEmail:thread#${JSON.stringify({ companyId: "company_visual", threadId: id })}`] = thread;
  out[`managedEmail:threads#${JSON.stringify({ companyId: "company_visual", filter: "needs_you" })}`] = emailRows.filter((r) => r.owner === "review" || r.unread);
  out[`managedEmail:threads#${JSON.stringify({ companyId: "company_visual", filter: "all" })}`] = emailRows;
  return out;
}

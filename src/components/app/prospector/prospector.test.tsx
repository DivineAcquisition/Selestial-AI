import { writeFileSync } from "node:fs";

import { getFunctionName } from "convex/server";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { CompanyProvider, type Role } from "@/components/app/company";

import type { Id } from "../../../../convex/_generated/dataModel";
import type { Onboarding, StartedOverview } from "./shared";

// ── Convex and Next, replaced by what each test hands them ──────────────────────────────────────────

let data: Record<string, unknown> = {};
vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => (args === "skip" ? undefined : data[getFunctionName(ref)]),
  useMutation: () => mutate,
  useAction: () => mutate,
}));
// Every mutation the screens could call goes through here, so a test can say none was made while rendering.
const mutate = vi.fn(async () => undefined);
vi.mock("next/navigation", () => ({ usePathname: () => "/app/agents/prospector", useRouter: () => ({ replace: () => undefined, push: () => undefined }), useSearchParams: () => new URLSearchParams() }));

const { ProspectorOverviewScreen } = await import("./overview");
const { ProspectorStrategyScreen } = await import("./strategy");

const companyId = "company1" as Id<"companies">;
function render(role: Role, node: React.ReactNode) {
  return renderToStaticMarkup(<CompanyProvider company={{ companyId, name: "Juniper Commercial Cleaning", timezone: "America/Chicago", role }}>{node}</CompanyProvider>);
}
/** With PROSPECTOR_SNAPSHOT_DIR set, each screen is also written out for a visual check in a browser. */
function snapshot(name: string, html: string) {
  const dir = process.env.PROSPECTOR_SNAPSHOT_DIR;
  if (dir) writeFileSync(`${dir}/${name}.html`, html);
  return html;
}
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .replace(/ ([,.])/g, "$1");

const serviceId = "service1" as Id<"services">;
const homeId = "service2" as Id<"services">;
const limits = { monthlyCreditCap: 1000, firstBatch: 50, dailyNew: 15, dailyNewAfterRamp: 30, followUps: 2, followUpDays: [3, 7], coolDownDays: 90, sendStartHour: 8, sendEndHour: 17 };

function onboarding(over: Partial<Onboarding> = {}): Onboarding {
  return {
    workspace: { ok: true },
    status: "not_started",
    settings: null,
    suggestions: {
      targets: ["offices"],
      services: [
        { id: serviceId, name: "Office cleaning", category: "commercial", commercial: true },
        { id: homeId, name: "Home cleaning", category: "residential", commercial: false },
      ],
      claims: [],
      senderName: "Juniper Commercial Cleaning",
      postalAddress: "100 Congress Ave, Austin, TX 78701",
      area: { zips: 3, radii: 0, excluded: 0, words: "Inside 3 ZIP codes in your service area." },
      from: ["targets", "services", "senderName", "postalAddress", "area"],
    },
    segments: [
      { key: "offices", label: "Offices", blurb: "Professional and corporate offices." },
      { key: "medical", label: "Medical offices", blurb: "Clinics and practices." },
    ],
    modes: [
      { key: "focused", label: "Focused research", summary: "About 10 to 25 well-researched accounts a week. You approve each first email before it goes." },
      { key: "broader", label: "Broader outreach", summary: "More accounts with lighter research. First emails go within your limits, and you're told what went." },
    ],
    sentence: null,
    essentials: [],
    outreachInbox: null,
    levels: {},
    providers: [
      { provider: "hunter", name: "Hunter", funding: "platform", capabilities: ["discovery", "contacts", "verification"], state: "awaiting_access", stateWords: "Awaiting access", words: "Selestial is waiting for Hunter's approval.", enabled: true, usable: false, account: null, connectable: false },
      { provider: "apollo", name: "Apollo", funding: "company", capabilities: ["discovery", "contacts"], state: "not_configured", stateWords: "Not configured", words: "Apollo isn't set up on this deployment.", enabled: false, usable: false, account: null, connectable: false },
      { provider: "data_axle", name: "Data Axle", funding: "platform", capabilities: ["discovery"], state: "not_configured", stateWords: "Not configured", words: "Data Axle needs a licensing agreement before Selestial can offer it. Nothing is called until then.", enabled: false, usable: false, account: null, connectable: false },
    ],
    isOwner: true,
    canManage: true,
    ...over,
  } as Onboarding;
}

const started: StartedOverview = {
  started: true,
  status: "active",
  workspace: { ok: true },
  agent: { ok: true },
  outreach: { ok: true },
  mode: { key: "focused", label: "Focused research", summary: "About 10 to 25 well-researched accounts a week." },
  objective: "Prospector will research offices within your service area and approach the people who buy cleaning there, using your approved business details, offering Office cleaning. You approve each first email before it goes.",
  targets: [{ key: "offices", label: "Offices" }],
  run: {
    id: "run1" as Id<"prospectorRuns">,
    kind: "first_batch",
    status: "blocked",
    steps: [
      { key: "find", state: "done", detail: "Found 5 businesses in your area.", label: "Finding businesses" },
      { key: "fit", state: "done", detail: "3 suitable, 2 set aside.", label: "Checking service fit" },
      { key: "contacts", state: "blocked", detail: "Waiting for an email verification source.", label: "Identifying contacts" },
      { key: "verify", state: "waiting", label: "Verifying email addresses" },
      { key: "prepare", state: "waiting", label: "Preparing outreach" },
      { key: "send", state: "waiting", label: "Sending eligible messages" },
      { key: "watch", state: "waiting", label: "Watching for replies" },
    ],
    counts: { found: 5, suitable: 3, setAside: 2, contacts: 0, verified: 0, prepared: 0, sent: 0 },
    blockedReason: "No email verification source is available yet.",
    result: null,
    queuedAt: Date.UTC(2026, 11, 7, 15),
    finishedAt: null,
  },
  outcomes: { discovered: 5, suitable: 3, active: 3, qualifiedReplies: 0, walkthroughs: 0, handedOff: 0, capped: false },
  stages: { new: { label: "Found", count: 0 }, suitable: { label: "Suitable", count: 3 }, set_aside: { label: "Set aside", count: 2 } },
  budget: { month: "2026-12", used: 0, reserved: 0, cap: 1000, remaining: 1000, byTask: {} },
  limits,
  blockers: [{ key: "run", words: "No email verification source is available yet." }],
  outreachPausedUntil: null,
  sending: {
    mailbox: { state: "connected", address: "outreach@juniper-cleaning.example", ok: true, words: "Sending from outreach@juniper-cleaning.example, your own mailbox." },
    today: { sent: 3, limit: 15, ramped: false, words: "3 of 15 new businesses today; rises to 30 after two clean weeks." },
    scheduled: 1,
    awaitingApproval: 2,
    following: 0,
  },
} as unknown as StartedOverview;

beforeEach(() => {
  data = {};
  mutate.mockClear();
});

describe("Prospector onboarding", () => {
  it("prefills from the company's records and authorizes nothing by rendering", () => {
    data = { "prospector:overview": { started: false, status: "not_started", workspace: { ok: true } }, "prospector:onboarding": onboarding() };
    const page = text(snapshot("onboarding", render("owner", <ProspectorOverviewScreen />)));
    expect(page).toContain("Your AI commercial acquisition agent");
    expect(page).toContain("Nothing is researched or sent until you confirm below");
    expect(page).toContain("From your company's records");
    expect(page).toContain("Office cleaning");
    // A residential service can't be offered to businesses.
    expect(page).toContain("A residential service. Prospector approaches businesses, so it isn't offered.");
    // No claims confirmed: none are made.
    expect(page).toContain("No claims are confirmed yet, so emails make none");
    // The real progress steps, listed without numbers of done or percentages.
    expect(page).toContain("Verifying email addresses");
    expect(page).not.toMatch(/\d+%/);
    expect(mutate).not.toHaveBeenCalled();
  });

  it("is read only for anyone but the Owner", () => {
    data = { "prospector:overview": { started: false, status: "not_started", workspace: { ok: true } }, "prospector:onboarding": onboarding({ isOwner: false, canManage: true }) };
    const page = text(render("manager", <ProspectorOverviewScreen />));
    expect(page).toContain("Only the company's Owner can set up Prospector");
    expect(page).not.toContain("Confirm and start");
    expect(page).not.toContain("Save for later");
  });

  it("says so when the plan doesn't include Prospector", () => {
    data = { "prospector:overview": { started: false, status: "not_started", workspace: { ok: false } }, "prospector:onboarding": onboarding({ workspace: { ok: false, code: "plan", reason: "Prospector is included in Operate. Your accounts and lists stay readable." } as Onboarding["workspace"] }) };
    const page = text(render("owner", <ProspectorOverviewScreen />));
    expect(page).toContain("Prospector is included in Operate");
    expect(page).not.toContain("Your strategy");
  });
});

describe("Prospector Overview", () => {
  it("leads with the objective, the outcomes that count, the real steps and what is in the way", () => {
    data = { "prospector:overview": started };
    const page = text(snapshot("overview", render("owner", <ProspectorOverviewScreen />)));
    expect(page).toContain(started.objective);
    for (const label of ["Qualified positive replies", "Walkthroughs booked", "Handed to Sales", "Suitable accounts"]) expect(page).toContain(label);
    expect(page).toContain("It isn't counted as Prospector's");
    expect(page).toContain("Found 5 businesses in your area.");
    expect(page).toContain("No email verification source is available yet.");
    expect(page).toContain("Waiting");
    expect(page).toContain("Find more");
    expect(page).toContain("Pause Prospector");
    expect(page).toContain("Adjust strategy");
    expect(page).toContain("Uploads cost no credits");
    // Sending: the company's own mailbox, today's limit and what is queued.
    expect(page).toContain("Sending from outreach@juniper-cleaning.example, your own mailbox.");
    expect(page).toContain("3 of 15 new businesses");
    expect(page).toContain("Rises to 30 a day after two weeks with few bounces.");
    expect(page).toContain("Waiting for your approval");
    expect(page).not.toContain("Waiting for a reply");
    expect(page).not.toMatch(/\d+%/);
    expect(mutate).not.toHaveBeenCalled();
  });

  it("says plainly when there is no mailbox to send from", () => {
    const none = { state: "none", address: null, ok: false, words: "No outreach mailbox. Emails are prepared and wait until you connect one in Settings › Integrations." };
    data = { "prospector:overview": { ...started, sending: { ...started.sending, mailbox: none, today: null } } };
    const page = text(render("owner", <ProspectorOverviewScreen />));
    expect(page).toContain("No outreach mailbox.");
    expect(page).toContain("Connect a mailbox");
    expect(page).not.toContain("new businesses");
  });

  it("gives office staff no controls", () => {
    const none = { state: "none", address: null, ok: false, words: "No outreach mailbox." };
    data = { "prospector:overview": { ...started, sending: { ...started.sending, mailbox: none } } };
    const page = text(render("office", <ProspectorOverviewScreen />));
    expect(page).not.toContain("Connect a mailbox");
    expect(page).not.toContain("Find more");
    expect(page).not.toContain("Pause Prospector");
    expect(page).not.toContain("Choose a CSV file");
  });
});

describe("Adjust strategy", () => {
  const active = onboarding({
    status: "active",
    sentence: started.objective,
    settings: {
      mode: "focused",
      targets: ["offices"],
      customSegments: [],
      roles: [],
      serviceIds: [serviceId],
      claims: [],
      excludedPostalCodes: ["78702"],
      minEmployees: null,
      maxEmployees: null,
      limits,
      senderName: "Juniper Commercial Cleaning",
      postalAddress: "100 Congress Ave, Austin, TX 78701",
      sources: { hunter: true, apollo: false, dataAxle: false },
      prefilled: [],
      confirmedAt: Date.UTC(2026, 11, 7),
      outreachPausedUntil: null,
    },
  });

  it("holds the advanced controls and every source's honest state", () => {
    data = { "prospector:onboarding": active };
    const html = snapshot("strategy", render("owner", <ProspectorStrategyScreen />));
    const page = text(html);
    for (const words of ["Who to write to", "Pace", "Follow-ups", "Area and size", "Where it finds businesses", "Awaiting access", "Not configured", "Agent Controls", "Widening is shown to you first"]) expect(page).toContain(words);
    expect(html).toContain('value="78702"');
  });

  it("shows onboarding instead until the Owner has confirmed", () => {
    data = { "prospector:onboarding": onboarding({ status: "draft" }) };
    const page = text(render("owner", <ProspectorStrategyScreen />));
    expect(page).toContain("Nothing is researched or sent until you confirm below");
  });
});

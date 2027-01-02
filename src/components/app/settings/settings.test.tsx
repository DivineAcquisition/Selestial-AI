import { readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

import { getFunctionName } from "convex/server";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { CompanyProvider, type Role } from "@/components/app/company";
import { menuSections, SETTINGS_SECTIONS, SETTINGS_SHORTCUTS, sectionsFor } from "@/lib/app/settings";

import type { Id } from "../../../../convex/_generated/dataModel";

// ── The Convex and Next hooks, replaced by what a test hands them ───────────────────────────────────

const calls: { name: string; args: unknown }[] = [];
let data: Record<string, unknown> = {};

vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
    const name = getFunctionName(ref);
    calls.push({ name, args });
    return args === "skip" ? undefined : data[name];
  },
  useQueries: (reads: Record<string, { query: Parameters<typeof getFunctionName>[0]; args: unknown }>) =>
    Object.fromEntries(
      Object.entries(reads).map(([key, { query, args }]) => {
        const name = getFunctionName(query);
        calls.push({ name, args });
        return [key, data[name]];
      }),
    ),
  usePaginatedQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
    calls.push({ name: getFunctionName(ref), args });
    return { results: [], status: args === "skip" ? "LoadingFirstPage" : "Exhausted", loadMore: () => undefined };
  },
  useMutation: () => async () => undefined,
}));
let search = "";
vi.mock("next/navigation", () => ({ usePathname: () => "/app/settings/business", useRouter: () => ({ replace: () => undefined }), useSearchParams: () => new URLSearchParams(search) }));

const { BusinessDraftProvider } = await import("@/components/app/settings/business-draft");
const { BusinessSection } = await import("@/components/app/settings/business-sections");
const { PlanBilling } = await import("@/components/app/settings/billing");
const { settingsCards, setupStatus } = await import("@/components/app/settings/overview");
const { navResults, SettingsNavList } = await import("@/components/app/settings/nav");
const { ChildLinksList, childLinksFor } = await import("@/components/app/settings/section-links");

const companyId = "company1" as Id<"companies">;
const business = (over: Record<string, unknown> = {}) => ({
  revision: 3,
  name: "Elm Cleaning",
  timezone: "America/Chicago",
  serviceAreas: ["78701"],
  hours: [{ weekday: 1, startMinute: 480, endMinute: 1020 }],
  services: [],
  configured: true,
  canEdit: true,
  ...over,
});

const coverage = (over: Record<string, unknown> = {}) => ({
  revision: 3,
  serviceAreas: ["78701"],
  excludedAreas: [],
  radii: [],
  limits: { areas: 2500, excluded: 500, radii: 10, miles: { min: 0.5, max: 150 } },
  canEdit: true,
  canOverride: true,
  ...over,
});

function page(role: Role, node: React.ReactNode) {
  return renderToStaticMarkup(
    <CompanyProvider company={{ companyId, name: "Elm Cleaning", timezone: "America/Chicago", role }}>
      <BusinessDraftProvider>{node}</BusinessDraftProvider>
    </CompanyProvider>,
  );
}

beforeEach(() => {
  calls.length = 0;
  data = {};
});

describe("business settings forms", () => {
  it("shows the Owner editable fields and a save control", () => {
    data["settings:business"] = business();
    data["coverage:view"] = coverage({ serviceAreas: ["78701", "78702", "78703", "78704", "78705"], excludedAreas: ["78719"], radii: [{ id: "r1", label: "Downtown office", lat: 30.2672, lng: -97.7431, miles: 12 }] });
    const html = page("owner", <BusinessSection />);
    // With VISUAL_OUT set, written out to be looked at with the built styles.
    if (process.env.VISUAL_OUT) writeFileSync(`${process.env.VISUAL_OUT}/settings-coverage.html`, `<div class="@container/main p-6">${html}</div>`);
    expect(html).toContain("Elm Cleaning");
    expect(html).toContain("78701");
    expect(html).toContain("Add ZIP codes you serve");
    expect(html).toContain("Save changes");
    expect(html).toContain("All changes saved.");
    expect(html).not.toMatch(/<input[^>]*disabled=""[^>]*value="Elm Cleaning"/);
    // The time zone is shown by its place, never as its identifier alone.
    expect(html).toContain("Central Time (Chicago, Dallas, Houston)");
    expect(html).not.toContain("IANA");
  });

  it("shows everyone else the same values, read only", () => {
    data["settings:business"] = business({ canEdit: false });
    data["coverage:view"] = coverage({ canEdit: false });
    const html = page("office", <BusinessSection />);
    expect(html).toContain("Elm Cleaning");
    expect(html).not.toContain("Save changes");
    expect(html).toMatch(/<input[^>]*disabled=""[^>]*value="Elm Cleaning"/);
    expect(html).toContain("Monday: 8:00 AM to 5:00 PM");
    expect(html).toContain("78701");
    expect(html).not.toContain("Add ZIP codes you serve");
  });

  it("says empty hours and areas mean no limit, not closed", () => {
    data["settings:business"] = business({ hours: [], serviceAreas: [], configured: false });
    data["coverage:view"] = coverage({ serviceAreas: [] });
    const html = page("owner", <BusinessSection />);
    expect(html).toMatch(/<input[^>]*type="radio"[^>]*checked=""[^>]*>[\s\S]*?Customers can book at any time/);
    expect(html).toContain("You accept every address.");
    data["settings:business"] = business({ hours: [], serviceAreas: [], configured: false, canEdit: false });
    const readOnly = page("office", <BusinessSection />);
    expect(readOnly).toContain("Customers can book at any time. There is no company-wide limit.");
  });

  it("shows set hours by day, with closed days said plainly", () => {
    data["settings:business"] = business();
    const html = page("owner", <BusinessSection />);
    expect(html).toContain("Only during the hours below");
    expect(html).toContain("Monday");
    expect(html).toContain("Closed for booking");
    expect(html).toContain('aria-label="Monday opens"');
  });
});

describe("plan and usage", () => {
  const catalog = {
      plans: [
        { id: "operate", name: "Operate", monthlyCents: 29900, positioning: "", summary: "Keep sales, hiring, dispatch, and retention moving from one workspace.", onSale: true },
      ],
      bothInclude: ["Company Chat"],
      agents: [
        { agent: "dispatch", name: "Dispatch", department: "operations", released: true, operate: true, expand: true, here: false },
        { agent: "quality", name: "Quality", department: "operations", released: false, operate: false, expand: true, here: false },
      ],
      features: [{ feature: "customer_portal", name: "Customer portal", built: false, expandOnly: true, here: false }],
    };

  it("never asks the server for billing unless the person is the Owner", () => {
    data["billing:planAndUsage"] = { connected: false, message: "Billing is not connected.", plan: null, catalog };
    for (const role of ["manager", "office"] as const) {
      const html = renderToStaticMarkup(
        <CompanyProvider company={{ companyId, name: "Elm", timezone: "UTC", role }}>
          <PlanBilling />
        </CompanyProvider>,
      );
      expect(html).toContain("is for the Owner");
    }
    const asked = calls.filter((call) => call.name === "billing:planAndUsage");
    expect(asked.length).toBeGreaterThan(0);
    expect(asked.every((call) => call.args === "skip")).toBe(true);
  });

  it("without billing connected, shows the plan on sale and labels what is unreleased, with nothing to buy", () => {
    data["billing:planAndUsage"] = { connected: false, message: "Billing is not connected on this deployment, so AI work is paused.", plan: null, catalog };
    const html = renderToStaticMarkup(
      <CompanyProvider company={{ companyId, name: "Elm", timezone: "UTC", role: "owner" }}>
        <PlanBilling />
      </CompanyProvider>,
    );
    expect(html).toContain("$299<");
    expect(html).not.toContain("$699");
    expect(html).not.toContain("Expand");
    expect(html).toContain("available for your account yet");
    expect(html).not.toContain("deployment");
    expect(html).toContain("not released yet");
    expect(html).not.toContain("Included when released");
    expect(html).toContain("not available yet");
    expect(html).not.toMatch(/Choose Operate|Choose Expand|Add \d|Confirm and pay/);
  });
});

describe("the early-user price", () => {
  const plans = [
    { id: "essentials", name: "Launch", monthlyCents: 12900, positioning: "", summary: "", onSale: true },
    { id: "operate", name: "Operate", monthlyCents: 29900, positioning: "", summary: "", onSale: true },
  ];
  const card = (html: string, id: string) => html.slice(html.indexOf(`aria-labelledby="plan-card-${id}"`)).split("</section>")[0];

  it("is shown on Operate only, never on Launch", () => {
    search = "tab=plan";
    data["billing:planAndUsage"] = { connected: true, env: "sandbox", problem: null, rateCard: null, plan: null, catalog: { plans, bothInclude: [], agents: [], features: [] }, account: null, usage: [], recent: [], topUps: { packs: [], validity: "", consumption: "" }, pendingIntent: null, operateTrialDays: null, holidayOffer: null, operateOffer: null };
    for (const offer of [
      { kind: "available", placesLeft: 20, places: 25, monthlyCents: 19900, fullCents: 29900, months: 12 },
      { kind: "reserved", until: Date.UTC(2026, 11, 20), monthlyCents: 19900, fullCents: 29900, months: 12 },
    ]) {
      data["earlyOffer:mine"] = offer;
      const html = renderToStaticMarkup(
        <CompanyProvider company={{ companyId, name: "Elm", timezone: "UTC", role: "owner" }}>
          <PlanBilling />
        </CompanyProvider>,
      );
      const launch = card(html, "essentials");
      const operate = card(html, "operate");
      expect(launch).toContain("$129<");
      expect(launch).not.toMatch(/Early-user|\$199|line-through|first 12 months/);
      expect(operate).toContain("Early-user plan");
      expect(operate).toContain("$199<");
      expect(operate).toContain("For your first 12 months, then $299.");
    }
    // With no place open, Operate shows its own price too.
    data["earlyOffer:mine"] = { kind: "none" };
    const html = renderToStaticMarkup(
      <CompanyProvider company={{ companyId, name: "Elm", timezone: "UTC", role: "owner" }}>
        <PlanBilling />
      </CompanyProvider>,
    );
    expect(html).not.toMatch(/Early-user|\$199/);
    expect(card(html, "operate")).toContain("$299<");
    delete data["earlyOffer:mine"];
    search = "";
  });
});

describe("the Usage tab", () => {
  const connected = {
    connected: true,
    env: "sandbox",
    problem: null,
    rateCard: null,
    plan: "operate",
    catalog: { plans: [], bothInclude: [], agents: [], features: [] },
    account: { plan: "operate", subscription: { pastDue: false, startedAt: 1, periodEnd: 2, endsAt: null, scheduledPlan: null, scheduledAt: null }, credits: null, reserved: 0, controls: { alertPercents: [80], autoTopUp: { enabled: false } }, notices: [], invoices: [], syncedAt: 1, syncProblem: null },
    usage: [],
    recent: [],
    topUps: { packs: [], validity: "", consumption: "" },
    pendingIntent: null,
  };
  const base = {
    connected: true,
    env: "sandbox",
    problem: null,
    range: { from: Date.UTC(2026, 10, 1), to: Date.UTC(2026, 10, 4) },
    cycles: [{ from: Date.UTC(2026, 10, 1), to: Date.UTC(2026, 11, 1), label: "Current cycle" }],
    series: [
      { day: "2026-11-01", byAgent: { chat: 3, recruiter: 2 }, byTask: { chat_response_standard: 3, hiring_message_reading: 2 }, total: 5 },
      { day: "2026-11-02", byAgent: {}, byTask: {}, total: 0 },
      { day: "2026-11-03", byAgent: { recruiter: 1 }, byTask: { hiring_message_reading: 1 }, total: 1 },
    ],
    previous: [0, 0, 0],
    forecast: null,
    pace: null,
    upcoming: [],
    creative: null,
    byAgent: [
      { key: "chat", label: "Company Chat", units: 3, credits: 3, share: 50 },
      { key: "recruiter", label: "Recruiter", units: 3, credits: 3, share: 50 },
      { key: "dispatch", label: "Dispatch", units: 0, credits: 0, share: 0 },
    ],
    byTask: [
      { key: "chat_response_standard", label: "Chat response", units: 3, credits: 3, share: 50 },
      { key: "hiring_message_reading", label: "Hiring email read by AI", units: 3, credits: 3, share: 50 },
    ],
    delivered: [{ agent: "Recruiter", task: "Hiring email read by AI", units: 3, credits: 3, link: { label: "Hiring inbox", path: "/app/settings/recruiting" } }],
    activity: [{ id: "e1", at: Date.UTC(2026, 10, 3, 15, 42), agent: "Recruiter", agentKey: "recruiter", origin: "Automatic", action: "Hiring email read by AI", record: { label: "Hiring inbox", path: "/app/settings/recruiting" }, status: "Completed", credits: 1, held: false, initiatedBy: "Recruiting workflow" }],
    truncated: false,
    filters: { agents: [], tasks: [], statuses: ["Completed"], members: [] },
    ledger: null,
    communication: { sms: { total: 4, sent: 4, failed: 0 }, email: { total: 2, sent: 2, failed: 0 }, voice: null },
    controls: { alertPercents: [50, 80, 100], autoTopUp: { enabled: false } },
    budgetAgents: [{ key: "chat", label: "Company Chat" }],
    priceList: { version: "2026-11", fixture: false, rows: [{ task: "video_generation", label: "Video generated", unit: "", credits: 200, startingAt: true, model: "veo", setup: "One 6-second clip" }], free: ["Opening and answering cleaner text-message links"] },
  };
  const render = () =>
    renderToStaticMarkup(
      <CompanyProvider company={{ companyId, name: "Elm", timezone: "UTC", role: "owner" }}>
        <PlanBilling />
      </CompanyProvider>,
    );

  it("says 'Updating usage' instead of showing an unverified zero", () => {
    search = "tab=usage";
    data["billing:planAndUsage"] = connected;
    data["billingUsage:usage"] = { ...base, overview: { updating: true, syncedAt: null, available: null, usedThisCycle: null, reserved: 0, nextResetAt: null, monthly: null, purchased: null, plan: "operate", zero: false, aiWork: { state: "open", words: null, resumesOn: "December 1" } } };
    const html = render();
    expect(html).toContain("Updating usage");
    expect(html).not.toContain("No credits left");
    search = "";
  });

  it("shows the balance, where credits went, the work delivered, activity, the price list and texts apart from credits", () => {
    search = "tab=usage";
    data["billing:planAndUsage"] = connected;
    data["billingUsage:usage"] = { ...base, overview: { updating: false, syncedAt: 1, available: 4994, usedThisCycle: 6, reserved: 2, nextResetAt: Date.UTC(2026, 11, 1), monthly: { granted: 5000, remaining: 4994 }, purchased: { granted: 0, remaining: 0, expiresAt: null }, plan: "operate", zero: false, aiWork: { state: "open", words: null, resumesOn: "December 1" } } };
    const html = render();
    for (const text of ["Available", "4,994", "credits left", "Used this cycle", "Reserved", "Resets", "Monthly credits", "Purchased credits", "Buy credits", "Manage spending", "Usage over time", "Agents at work", "Company Chat", "Recruiter", "Work delivered", "Activity and credit history", "Recruiting workflow", "Spending controls", "Hard limits", "What costs credits?", "From 200 credits", "Texts, email and calls"]) expect(html, text).toContain(text);
    // Credits and money are never added together.
    expect(html).not.toMatch(/\$\d/);
    search = "";
  });

  it("at zero credits says what pauses and what keeps working", () => {
    search = "tab=usage";
    data["billing:planAndUsage"] = connected;
    data["billingUsage:usage"] = { ...base, overview: { updating: false, syncedAt: 1, available: 0, usedThisCycle: 5000, reserved: 0, nextResetAt: Date.UTC(2026, 11, 1), monthly: { granted: 5000, remaining: 0 }, purchased: { granted: 0, remaining: 0, expiresAt: null }, plan: "operate", zero: true, aiWork: { state: "open", words: null, resumesOn: "December 1" } } };
    const html = render();
    expect(html).toContain("No credits left. New AI work is paused.");
    expect(html).toContain("cleaner text-message links");
    search = "";
  });
});

describe("the Messaging tab", () => {
  const plan = {
    connected: true,
    env: "sandbox",
    problem: null,
    rateCard: null,
    plan: "operate",
    catalog: { plans: [{ id: "operate", name: "Operate", monthlyCents: 29900, positioning: "", summary: "" }], bothInclude: [], agents: [], features: [] },
    account: { plan: "operate", subscription: { pastDue: false, startedAt: 1, periodEnd: 2, endsAt: null, scheduledPlan: null, scheduledAt: null }, credits: { granted: 5000, remaining: 4000, used: 1000, nextResetAt: null, included: { granted: 5000 } }, reserved: 0, controls: { alertPercents: [80], autoTopUp: { enabled: false } }, notices: [], invoices: [], syncedAt: 1, syncProblem: null },
    usage: [],
    recent: [],
    topUps: { packs: [], validity: "", consumption: "" },
    pendingIntent: null,
  };
  const rateCard = {
    version: "msg-2026-11",
    effectiveFrom: Date.UTC(2026, 10, 18),
    rows: [
      { kind: "sms_out", label: "Outbound text", per: "segment", price: 250 },
      { kind: "sms_in", label: "Inbound text", per: "segment", price: 150 },
      { kind: "mms_out", label: "Outbound picture message", per: "message", price: 500 },
      { kind: "mms_in", label: "Inbound picture message", per: "message", price: 400 },
      { kind: "email_out", label: "Business email (Selestial delivery)", per: "recipient", price: 20 },
    ],
    numberMonthly: 30000,
    included: ["Approval alerts and daily digests", "Email sent through your connected Gmail (Google delivers it)"],
    unavailable: ["International numbers, including Canada"],
  };
  const overview = (over: Record<string, unknown> = {}) => ({
    connected: true,
    metering: true,
    env: "sandbox",
    hasPlan: true,
    balance: { available: 182_500, reserved: 500, purchased: 182_500, promotional: { remaining: 0, expiresAt: null }, negative: false, overdraftFloor: -100_000, at: 1 },
    month: { from: Date.UTC(2026, 10, 1), outbound: 67_500, inbound: 1_500, fees: 0, credits: 0, total: 69_000, byKind: [{ kind: "sms_out", label: "Outbound text", count: 270, amount: 67_500 }, { kind: "sms_in", label: "Inbound text", count: 10, amount: 1_500 }, { kind: "email_out", label: "Business email (Selestial delivery)", count: 0, amount: 0 }], byAgent: [{ key: "sales", label: "Sales", amount: 50_000, count: 200 }, { key: "inbound", label: "Replies and incoming texts", amount: 1_500, count: 10 }], limit: 100_000 },
    controls: { monthlyLimit: 100_000, batchLimit: null, lowBalance: 50_000, agentLimits: [{ agent: "sales", label: "Sales", limit: 50_000, spent: 50_000 }], autoTopUp: { enabled: false, threshold: 50_000, amount: 250_000, monthlyMax: 1_000_000, authorizedAt: null, authorizedBy: null, usedThisMonth: 0 } },
    held: [{ key: "sales", label: "Sales", reason: "messaging_balance", count: 18, stale: 0, estimate: 4_500, words: "Add messaging funds to send them." }],
    recent: [{ at: Date.UTC(2026, 10, 18, 15), what: "Message to a client", kind: "Outbound text", detail: "2 segments", who: "Sales", status: "Charged", amount: 500, final: true }],
    payments: [{ at: Date.UTC(2026, 10, 2), source: "Added by you", cents: 2_500, amount: 250_000, status: "Paid", problem: null, receipt: "https://pay.example/r1", returned: 0 }],
    rateCard,
    options: { presets: [2_500, 5_000, 10_000], minCents: 1_000, maxCents: 100_000 },
    ...over,
  });
  const render = () =>
    renderToStaticMarkup(
      <CompanyProvider company={{ companyId, name: "Elm", timezone: "UTC", role: "owner" }}>
        <PlanBilling />
      </CompanyProvider>,
    );

  it("shows the balance, what is set aside, held work, funds, auto top-up, spend, controls, charges, payments, prices and the statement", () => {
    search = "tab=messaging";
    data["billing:planAndUsage"] = plan;
    data["messagingUsage:overview"] = overview();
    data["messagingUsage:statement"] = { company: "Elm", month: "2026-11", timezone: "UTC", lines: [], funds: [], totals: { charged: 0, added: 0 } };
    const html = render();
    for (const text of [
      "Messaging balance",
      "$18.25",
      "Set aside for sending",
      "$0.05",
      "$6.75 of $10.00",
      "Sales prepared 18 messages. Add messaging funds to send them.",
      "About $0.45 to send now",
      "Add funds",
      "Whole dollars from $10 to $1,000",
      "Automatic top-up",
      "Off unless you turn it on",
      "I authorize Selestial to charge my saved payment method $25.00",
      "Turn on automatic top-up",
      "This month",
      "Replies and incoming texts",
      "Taxes, if any, are on your receipts",
      "Spending controls",
      "never give anyone permission to send",
      "Monthly limit for each agent",
      "Recent charges",
      "2 segments",
      "Funds added",
      "Receipt",
      "Messaging prices",
      "$0.025",
      "per segment",
      "$0.002",
      "per recipient",
      "$3.00",
      "At cost, shown before you agree",
      "This message uses 2 SMS segments. Estimated cost: $0.05.",
      "Included, never charged",
      "International numbers",
      "Download statement (CSV)",
    ])
      expect(html, text).toContain(text);
    // The authorization box starts unticked, so turning automatic top-up on is a deliberate act.
    expect(html).not.toMatch(/type="checkbox"[^>]*checked/);
    // No developer references in what the Owner reads.
    expect(html.replace(/<[^>]+>/g, " ")).not.toMatch(/msg-2026|lock|provider|_id/i);
    search = "";
  });

  it("at a negative balance says outgoing is paused, replies still arrive, and the number is kept", () => {
    search = "tab=messaging";
    data["billing:planAndUsage"] = plan;
    data["messagingUsage:overview"] = overview({ balance: { available: -1_500, reserved: 0, purchased: 0, promotional: { remaining: 0, expiresAt: null }, negative: true, overdraftFloor: -100_000, at: 1 } });
    const html = render();
    expect(html).toContain("-$0.15");
    expect(html).toContain("Outgoing texts and business email are paused and kept as drafts");
    expect(html).toContain("opt-outs always work");
    expect(html).toContain("never released for a low balance");
    search = "";
  });

  it("shows a Recruiter subscriber only Recruiter as theirs, and an upgrade that starts now rather than at renewal", () => {
    search = "tab=plan";
    const agent = (id: string, name: string, recruiter: boolean) => ({ agent: id, name, department: "growth", released: true, operate: true, expand: true, recruiter, here: recruiter });
    data["billing:planAndUsage"] = {
      ...plan,
      plan: "recruiter",
      catalog: {
        plans: [
          { id: "operate", name: "Operate", monthlyCents: 29900, positioning: "", summary: "", onSale: true, details: { credits: 5_000, limits: { office_users: 5, active_cleaners: 25, locations: 1 }, objectives: 10, objectivesBuilt: false, features: ["Creative Studio"] } },
          { id: "recruiter", name: "Recruiter", monthlyCents: 6900, positioning: "", summary: "Recruiter-only access.", onSale: false, details: { credits: 500, limits: null, objectives: null, objectivesBuilt: false, features: [] } },
        ],
        bothInclude: [],
        agents: [agent("sales", "Sales", false), agent("recruiter", "Recruiter", true), agent("dispatch", "Dispatch", false)],
        features: [],
      },
      account: { ...plan.account, plan: "recruiter" },
    };
    const html = render();
    const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    expect(text).toContain("Recruiter working for you");
    expect(text).not.toMatch(/Sales, Recruiter, Dispatch working for you/);
    expect(text).toContain("Cancel subscription");
    expect(text).toContain("Upgrade to Operate");
    expect(text).not.toContain("Move to Operate at renewal");
    expect(text).toContain("prorated");
    // The Recruiter card lists Recruiter alone; Operate's card lists all three.
    expect(text).toMatch(/1 agent\b/);
    // Who works on each plan is named on its card.
    expect(text).toMatch(/3 agents\s+Sales, Recruiter, Dispatch/);
    // Operate's card says exactly what moving to it adds over Recruiter, not a generic list.
    expect(text).toContain("What changes on Operate");
    expect(text).toContain("2 more agents");
    expect(text).toContain("Sales, Dispatch");
    expect(text).toMatch(/Selestial Credits a month\s*500\s*5,000/);
    expect(text).toContain("Creative Studio");
    search = "";
  });

  it("shows the plan, AI credits and messaging balance as three separate things on the Plan tab", () => {
    search = "tab=plan";
    data["billing:planAndUsage"] = plan;
    data["messagingUsage:overview"] = overview();
    const html = render();
    for (const text of ["What you pay for", "AI credits", "4,000 left", "Sending a ready message never uses credits", "Messaging balance", "$18.25", "Never expires", "Cancel subscription"]) expect(html, text).toContain(text);
    search = "";
  });
});

function pagePatterns(dir: string, segments: string[] = []): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) out.push(...pagePatterns(full, /^\(.*\)$/.test(name) ? segments : [...segments, name]));
    else if (name === "page.tsx") out.push(`/${segments.join("/")}`);
  }
  return out;
}

describe("the Billing tab", () => {
  const plan = (card: unknown) => ({
    connected: true,
    env: "production",
    problem: null,
    rateCard: null,
    plan: "operate",
    catalog: { plans: [{ id: "operate", name: "Operate", monthlyCents: 29900, positioning: "", summary: "" }], bothInclude: [], agents: [], features: [] },
    account: { plan: "operate", subscription: { pastDue: false, startedAt: 1, periodEnd: 2, endsAt: null, scheduledPlan: null, scheduledAt: null }, credits: null, reserved: 0, controls: { alertPercents: [80], autoTopUp: { enabled: false } }, notices: [], invoices: [], syncedAt: 1, syncProblem: null, card },
    usage: [],
    recent: [],
    topUps: { packs: [], validity: "", consumption: "" },
    pendingIntent: null,
  });
  const render = (card: unknown, overview: unknown = { available: false, reason: "Billing isn’t connected yet." }) => {
    search = "tab=billing";
    data["billing:planAndUsage"] = plan(card);
    data["billingWorkspace:overview"] = overview;
    const html = renderToStaticMarkup(
      <CompanyProvider company={{ companyId, name: "Elm", timezone: "UTC", role: "owner" }}>
        <PlanBilling />
      </CompanyProvider>,
    );
    search = "";
    return html;
  };

  it("shows the native billing workspace when Stripe can be read: methods, billing details and what is owed", () => {
    data["billingWorkspace:invoices"] = [];
    const html = render({ status: "valid", details: null }, {
      available: true,
      fetchedAt: Date.now(),
      hasCustomer: true,
      methods: [
        { id: "pm_1", kind: "card", brand: "visa", last4: "4242", expMonth: 8, expYear: 2028, isDefault: true },
        { id: "pm_2", kind: "link", brand: "link", last4: "", expMonth: null, expYear: null, isDefault: false },
      ],
      details: { name: "Elm Cleaning", email: "billing@elm.test", address: { line1: "1 Main St", line2: "", city: "Austin", state: "TX", postalCode: "78701", country: "US" }, taxIds: [] },
      taxStatus: null,
      problem: null,
      moreInvoices: false,
      outstanding: [{ invoiceId: "in_1", number: "A-1", createdAt: 1, status: "open", label: "Monthly subscription", currency: "usd", totalCents: 29900, dueCents: 29900, refundedCents: 0 }],
      locked: false,
    });
    delete data["billingWorkspace:invoices"];
    expect(html).toContain("Payment methods");
    expect(html).toContain("4242");
    expect(html).toContain("Elm Cleaning");
    expect(html).toContain("Monthly subscription");
    expect(html).not.toContain("Not checked yet");
  });

  it("shows the card on file by brand, last four digits and expiry, with a way to update it", () => {
    const html = render({ status: "valid", details: { brand: "visa", last4: "4242", expMonth: 8, expYear: 2028 } });
    expect(html).toContain("Card on file");
    expect(html).toContain("Visa •••• 4242 · expires 08/28");
    expect(html).toContain("Update card");
    expect(html).not.toContain("Add a card");
    expect(html).not.toContain("bg-white");
  });

  it("says when there is no card, with a way to add one", () => {
    const html = render({ status: "none", details: null });
    expect(html).toContain("No card on file");
    expect(html).toContain("Add a card");
  });

  it("flags an expired card", () => {
    const html = render({ status: "expired", details: { brand: "mastercard", last4: "5555", expMonth: 3, expYear: 2025 } });
    expect(html).toContain("Mastercard •••• 5555 · expired 03/25");
    expect(html).toContain("Expired 03/25. Update it so charges don&#x27;t fail.");
    expect(html).toContain("Update card");
  });

  it("asks for a refresh when the card was never read", () => {
    const html = render({ status: "unknown", details: null });
    expect(html).toContain("Not checked yet");
    expect(html).not.toMatch(/Add a card|Update card/);
  });
});

describe("the overview and navigation", () => {
  const pages = pagePatterns(path.join(process.cwd(), "src/app"));
  const listed = SETTINGS_SECTIONS.filter((row) => !row.oldAddress);

  it("reaches every page the Owner may open, from the menu or from the page above it, and each one is a real page", () => {
    // Settings › Jobber became an old address on December 11, 2026: it opens only for an earlier connection.
    // Import & Migration joined on December 21, 2026, when Move to Selestial left the sidebar.
    // Assistants joined on December 26, 2026, and Email branding, under Email & texting, on December 30.
    expect(listed).toHaveLength(17);
    expect(listed.some((row) => row.id === "jobber")).toBe(false);
    const menu = renderToStaticMarkup(<SettingsNavList sections={menuSections(sectionsFor("owner"))} activeId={undefined} />);
    for (const section of listed) {
      const html = section.parent ? renderToStaticMarkup(<ChildLinksList rows={childLinksFor(section.parent, "owner")} />) : menu;
      expect(html, section.id).toContain(`href="${section.path}"`);
      expect(html, section.id).toContain(section.label.replace("&", "&amp;"));
      expect(pages, section.path).toContain(section.path);
    }
    for (const shortcut of SETTINGS_SHORTCUTS) expect(pages, shortcut.href).toContain(shortcut.href);
  });

  it("leaves the Owner-only pages out for everyone else", () => {
    for (const role of ["manager", "office"] as const) {
      const html = renderToStaticMarkup(<SettingsNavList sections={navResults("", role).sections} activeId={undefined} />);
      expect(html).not.toContain("/app/settings/billing");
      expect(html).toContain("/app/settings/business");
      expect(childLinksFor("security", role).map((row) => row.id)).toEqual(["agreements"]);
      expect(navResults("audit", role).sections).toEqual([]);
    }
    expect(childLinksFor("security", "owner").map((row) => row.id)).toEqual(["support-access", "activity", "agreements"]);
  });

  it("marks the current page and says when a search finds nothing", () => {
    const html = renderToStaticMarkup(<SettingsNavList sections={SETTINGS_SECTIONS} activeId="people" />);
    expect(html).toMatch(/href="\/app\/settings\/people"[^>]*aria-current="page"|aria-current="page"[^>]*href="\/app\/settings\/people"/);
    expect(renderToStaticMarkup(<SettingsNavList sections={[]} activeId={undefined} />)).toContain("No settings match that");
  });

  it("groups the menu around owners' tasks, with each agent's own rules in its workspace", () => {
    const html = renderToStaticMarkup(<SettingsNavList sections={navResults("", "owner").sections} activeId={undefined} />);
    for (const group of ["Business", "Automation &amp; communication", "Subscription", "Account &amp; security"]) expect(html).toContain(group);
    for (const label of ["Company profile", "Office team &amp; access", "Agent permissions", "Email &amp; texting", "Connected apps", "Plan &amp; usage", "My account &amp; security", "Notifications", "Privacy &amp; data"]) expect(html).toContain(label);
    // Reached from the page above them, not listed in the menu.
    for (const id of ["support-access", "activity", "agreements", "company-messages", "email-branding", "ai", "dispatch", "recruiting"]) expect(html).not.toContain(`href="/app/settings/${id}"`);
  });

  it("finds pages beneath others, and settings kept in other workspaces, by what people call them", () => {
    expect(navResults("audit log", "owner").sections.map((row) => row.id)).toEqual(["activity"]);
    expect(navResults("quiet hours", "owner").sections.map((row) => row.id)).toEqual(["messaging"]);
    expect(navResults("ein", "owner").sections.map((row) => row.id)).toContain("business");
    expect(navResults("no-show", "office").shortcuts.map((row) => row.href)).toEqual(["/app/agents/dispatch/playbook"]);
    expect(navResults("hiring inbox", "owner").shortcuts.map((row) => row.href)).toContain("/app/agents/recruiter/playbook");
    // Customer invoicing is the Owner's; Selestial's own invoices are Plan & usage.
    expect(navResults("invoices", "office").shortcuts).toEqual([]);
    expect(navResults("invoices", "owner").sections.map((row) => row.id)).toContain("billing");
    expect(navResults("", "owner").shortcuts).toEqual([]);
    const html = renderToStaticMarkup(<SettingsNavList sections={[]} shortcuts={navResults("no-show", "owner").shortcuts} activeId={undefined} />);
    expect(html).toContain("Elsewhere in Selestial");
    expect(html).not.toContain("No settings match that");
  });

  it("draws one card for each page of the menu a role may open, and finds the common jobs by their words", () => {
    const owner = settingsCards("owner", []);
    expect(owner.map((card) => card.id)).toEqual(navResults("", "owner").sections.map((row) => row.id));
    expect(settingsCards("office", []).map((card) => card.id)).toEqual(navResults("", "office").sections.map((row) => row.id));
    // Every card says what its page holds in a few words of its own, and flags nothing by itself.
    for (const card of owner) {
      expect(card.detail.length, card.id).toBeLessThan(45);
      expect(card.flag).toBeNull();
    }
    for (const [words, id] of [["booking hours", "business"], ["invite", "people"], ["permissions", "agents"], ["texting", "messaging"], ["credits", "billing"]] as const) expect(navResults(words, "owner").sections.map((row) => row.id), words).toContain(id);
    expect(navResults("prices", "owner").shortcuts.map((row) => row.href)).toContain("/app/services");
  });
});

describe("the setup status", () => {
  const ready = (key: string) => ({ key, state: "ready" as const, label: key, blockers: [] });

  it("says it is checking instead of guessing while facts load", () => {
    const rows = setupStatus({ role: "owner", configured: undefined, operations: undefined, appIssues: undefined });
    expect(rows.map((row) => row.state)).toEqual(["checking", "checking", "checking", "checking"]);
  });

  it("names the first missing piece, and points legal gaps at Company profile", () => {
    const rows = setupStatus({
      role: "owner",
      configured: true,
      operations: [
        { key: "sms", state: "blocked", label: "Texting is not set up", blockers: [{ words: "The company's legal name is missing.", href: "/app/settings/business#identity" }] },
        ready("email"),
        { key: "agents", state: "attention", label: "Agents need attention", blockers: [{ words: "Dispatch is paused and sends nothing.", href: "/app/settings/agents" }] },
        { key: "agreements", state: "attention", label: "Terms need acceptance", blockers: [{ words: "The Owner has not accepted the terms." }] },
      ],
      appIssues: 2,
    });
    expect(rows).toEqual([
      { section: "business", state: "attention", words: "The company's legal name is missing." },
      { section: "messaging", state: "incomplete", words: "The company's legal name is missing." },
      { section: "agents", state: "attention", words: "Dispatch is paused and sends nothing." },
      { section: "connected-apps", state: "attention", words: "2 connections need attention." },
      { section: "agreements", state: "attention", words: "The Owner has not accepted the terms." },
    ]);
    const cards = settingsCards("owner", rows);
    const card = (id: string) => cards.find((row) => row.id === id)!;
    expect(card("messaging")).toMatchObject({ flag: "Finish", detail: "The company's legal name is missing.", path: "/app/settings/messaging" });
    expect(card("agents")).toMatchObject({ flag: "Fix", detail: "Dispatch is paused and sends nothing." });
    expect(card("billing").flag).toBeNull();
    // A page from beneath another one gets a card only while it needs someone.
    expect(cards.slice(0, 5).every((row) => row.flag)).toBe(true);
    expect(cards[5]!.flag).toBeNull();
    expect(cards[0]).toMatchObject({ id: "agreements", flag: "Fix" });
  });

  it("says ready plainly, and shows office staff no connection status they cannot see", () => {
    const rows = setupStatus({ role: "office", configured: true, operations: [ready("sms"), ready("email"), ready("agents"), { key: "agreements", state: "attention", label: "Terms", blockers: [] }], appIssues: null });
    expect(rows.map((row) => [row.section, row.state])).toEqual([
      ["business", "ready"],
      ["messaging", "ready"],
      ["agents", "ready"],
      ["connected-apps", "none"],
    ]);
    expect(setupStatus({ role: "owner", configured: false, operations: [], appIssues: 0 })[0].state).toBe("incomplete");
    // A check that has not run is never shown as ready.
    const unchecked = setupStatus({ role: "owner", configured: true, operations: [], appIssues: 0 });
    expect(unchecked.find((row) => row.section === "messaging")?.state).toBe("none");
    expect(unchecked.find((row) => row.section === "agents")?.state).toBe("none");
    expect(setupStatus({ role: "owner", configured: true, operations: [ready("sms")], appIssues: 0 }).find((row) => row.section === "messaging")?.words).toContain("Email hasn't been checked yet");
  });
});

describe("when a part of Settings cannot load", () => {
  it("says what to do, and never shows what went wrong inside", async () => {
    const { Unavailable } = await import("@/components/app/settings/guard");
    const html = renderToStaticMarkup(<Unavailable error={new Error("Could not find public function for 'settings:business'\nstack...")} />);
    expect(html).toContain("couldn&#x27;t load right now");
    expect(html).toContain("Refresh the page");
    expect(html).not.toMatch(/Convex|function|stack|deploy/i);
  });
});

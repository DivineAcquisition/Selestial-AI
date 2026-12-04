/**
 * Settings › Jobber, rendered with made-up data (docs/integrations/jobber/phase-3.md). Mocked: no Convex,
 * no Jobber. With JOBBER_SNAPSHOT_DIR set, each screen is also written out for a visual check in a browser.
 */
import { writeFileSync } from "node:fs";

import { getFunctionName } from "convex/server";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { CompanyProvider, type Role } from "@/components/app/company";

import type { Id } from "../../../../convex/_generated/dataModel";

let data: Record<string, unknown> = {};
vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => (args === "skip" ? undefined : data[getFunctionName(ref)]),
  useMutation: () => mutate,
}));
const mutate = vi.fn(async () => undefined);
vi.mock("next/navigation", () => ({ usePathname: () => "/app/settings/jobber", useRouter: () => ({ replace: () => undefined, push: () => undefined }), useSearchParams: () => new URLSearchParams() }));

const { JobberWorkspace } = await import("./workspace");
const { FindingsPanel } = await import("./findings");
const { ActionsPanel } = await import("./actions");
const { RecordsPanel, ReviewPanel } = await import("./records");

const companyId = "company1" as Id<"companies">;
function render(role: Role, node: React.ReactNode, name?: string) {
  const html = renderToStaticMarkup(<CompanyProvider company={{ companyId, name: "Elm Cleaning", timezone: "America/Chicago", role }}>{node}</CompanyProvider>);
  if (name && process.env.JOBBER_SNAPSHOT_DIR) writeFileSync(`${process.env.JOBBER_SNAPSHOT_DIR}/${name}.html`, html);
  return html;
}

const base = {
  health: "not_connected",
  canManage: true,
  available: true,
  invited: true,
  planReady: true,
  connected: false,
  setup: null,
  startedAt: null,
  account: null,
  syncing: false,
  problem: null,
  lastSyncAt: null,
  counts: null,
  toReview: 0,
  recordChoice: null,
  progress: null,
};

const NOT_VERIFIED = "Not available yet. Selestial offers a change to Jobber only after checking that Jobber's API supports it, on a Jobber testing account. That check hasn't been done for this one.";
const OFFERS_OFF = {
  offers: { assign_visit: { available: false, why: NOT_VERIFIED }, reschedule_visit: { available: false, why: NOT_VERIFIED }, quote_follow_up: { available: false, why: "Off in Agent permissions. The Owner can turn it on." } },
  canPrepare: true,
  actions: [],
};

const FINDINGS = {
  findings: [
    {
      id: "f1",
      kind: "quote_follow_up",
      agent: "sales",
      headline: "Quote #12 for Avery Test may need a follow-up",
      why: "Open quotes are booked work that hasn't been confirmed yet.",
      evidence: ["Jobber shows it as awaiting a response.", "It was made 20 days ago: Deep clean."],
      missing: ["Jobber doesn't share its emails, texts or calls with Selestial, so whether anyone has been in touch isn't known."],
      records: [{ kind: "quote", jobberId: "Q1", label: "Quote #12" }],
      customer: "Avery Test",
      next: { words: "Check your messages with Avery Test, then decide whether to follow up", href: "/app/clients/c1" },
      needs: "decision",
      detectedAt: 0,
      action: { kind: "quote_follow_up", recordId: "r9", preparedId: null, preparedStatus: null },
    },
    {
      id: "f2",
      kind: "clients_to_review",
      agent: null,
      headline: "2 Jobber clients may already be in Selestial",
      why: "Until you decide, these clients aren't linked.",
      evidence: ["2 clients share an email, phone or name with a Selestial client."],
      missing: ["Selestial doesn't merge clients on a guess."],
      records: [],
      customer: null,
      next: { words: "Review them", href: "/app/settings/jobber?tab=review" },
      needs: "decision",
      detectedAt: 0,
      action: null,
    },
  ],
  agents: ["sales", "dispatch", "retention", "care"],
  byAgent: { sales: 1, dispatch: 0, retention: 0, care: 0 },
  resolvedRecently: 0,
  canDismiss: true,
};

describe("Settings › Jobber", () => {
  beforeEach(() => {
    data = {};
    mutate.mockClear();
  });

  it("starts with what connecting means, in plain words, and offers to connect only to the Owner", () => {
    data = { "jobberSync:status": base };
    const html = render("owner", <JobberWorkspace />, "1-connect");
    expect(html).toContain("Connect Jobber. Give your AI team the context to get to work.");
    expect(html).toContain("Selestial doesn&#x27;t change anything in Jobber.");
    expect(html).not.toMatch(/OAuth|GraphQL|webhook|scope/i);
    expect(html).toMatch(/Connect Jobber<\/button>/);
    // The server says who may manage it; a Manager is told who can.
    data = { "jobberSync:status": { ...base, canManage: false } };
    expect(render("manager", <JobberWorkspace />)).toContain("Only the Owner can connect Jobber.");
    expect(mutate).not.toHaveBeenCalled();
  });

  it("tells a company that isn't invited how to bring Jobber records in instead, with no connect button", () => {
    data = { "jobberSync:status": { ...base, invited: false } };
    const html = render("owner", <JobberWorkspace />, "0-invite-only");
    expect(html).toContain("Live Jobber sync is invite-only for now");
    expect(html).toContain("Import a Jobber export");
    expect(html).toContain("/app/setup?step=records");
    expect(html).not.toMatch(/Connect Jobber<\/button>/);
  });

  it("after signing in, confirms the business Jobber reported", () => {
    data = { "jobberSync:status": { ...base, health: "connected", connected: true, account: "Test Cleaning Co" } };
    const html = render("owner", <JobberWorkspace />, "2-confirm");
    expect(html).toContain("Is this your business?");
    expect(html).toContain("Test Cleaning Co");
  });

  it("shows real progress while importing, and the counts once done", () => {
    data = { "jobberSync:status": { ...base, health: "importing", connected: true, syncing: true, account: "Test Cleaning Co", progress: [{ kind: "client", done: true, fetched: 212, problem: null }, { kind: "visit", done: false, fetched: 40, problem: null }] }, "jobberFindings:list": FINDINGS };
    const importing = render("owner", <JobberWorkspace />, "3-importing");
    expect(importing).toContain("Importing your records");
    expect(importing).toContain("212");
    data = { ...data, "jobberSync:status": { ...base, health: "partially_synced", connected: true, syncing: true, account: "Test Cleaning Co", counts: { client: 212, visit: 1180 }, problem: "Some invoice details couldn't be read." } };
    const partial = render("owner", <JobberWorkspace />, "4-partial");
    expect(partial).toContain("Partly synced");
    expect(partial).toContain("1,180");
    expect(partial).toContain("Some invoice details couldn&#x27;t be read.");
  });

  it("explains each finding with its evidence, what isn't known, the agent, and a next step that sends nothing", () => {
    data = { "jobberFindings:list": FINDINGS, "jobberActions:list": OFFERS_OFF };
    const html = render("owner", <FindingsPanel />, "5-findings");
    expect(html).toContain("What the records show");
    expect(html).toContain("What isn");
    expect(html).toContain("Sales · Needs your decision");
    expect(html).toContain("For you · Needs your decision");
    expect(html).toContain("A finding never contacts anyone by itself");
    expect(html).not.toMatch(/>Send|>Text them|>Email them/);
    // Off in Agent permissions: the card says so instead of offering to prepare it.
    expect(html).toContain("A follow-up: Off in Agent permissions.");
    expect(html).not.toContain("Prepare a follow-up");
    // Turned on: an Owner or Manager may prepare it.
    data["jobberActions:list"] = { ...OFFERS_OFF, offers: { ...OFFERS_OFF.offers, quote_follow_up: { available: true, why: null } } };
    expect(render("owner", <FindingsPanel />, "5b-findings-on")).toContain("Prepare a follow-up");
  });

  it("shows each action with what changes, where, whether a client is contacted, and where it stands", () => {
    data = {
      "jobberActions:list": {
        ...OFFERS_OFF,
        offers: { ...OFFERS_OFF.offers, quote_follow_up: { available: true, why: null } },
        actions: [
          { id: "a1", kind: "quote_follow_up", agent: "sales", record: "Quote #13", customer: "Avery Test", platform: "Selestial email", contactsCustomer: true, change: ["Subject: Your quote from Elm Cleaning", "Hi Avery, it's Elm Cleaning. Just checking in on the quote we sent for Window clean."], status: { state: "waiting", words: "Waiting for approval" }, approvalId: "ap1", preparedBy: "agent", createdAt: 0, updatedAt: 0 },
          { id: "a2", kind: "assign_visit", agent: "dispatch", record: "Biweekly clean", customer: null, platform: "Jobber", contactsCustomer: false, change: ["Team on the visit: Sam Crew"], status: { state: "unknown", words: "Not known yet whether Jobber made the change: Jobber didn't answer in time. Selestial checks the visit before trying anything again." }, approvalId: null, preparedBy: "person", createdAt: 0, updatedAt: 0 },
        ],
      },
    };
    const html = render("owner", <ActionsPanel />, "8-actions");
    expect(html).toContain("What will change");
    expect(html).toContain("Selestial email");
    expect(html).toContain("Yes, by email");
    expect(html).toContain("Waiting for approval");
    expect(html).toContain("Approve");
    // A write Jobber didn't answer isn't shown as done.
    expect(html).toContain("Being checked");
    expect(html).toContain("Selestial checks the visit before trying anything again.");
    expect(html).toContain("never from Jobber");
    expect(html).toContain(NOT_VERIFIED.replace(/'/g, "&#x27;"));
    // An Office member sees the actions without deciding them.
    data["jobberActions:list"] = { ...(data["jobberActions:list"] as object), canPrepare: false };
    expect(render("office", <ActionsPanel />)).not.toContain(">Approve");
  });

  it("lists records with Jobber's own status, and lets a person settle held clients and team matches", () => {
    data = {
      "jobberReview:records": { kinds: ["client", "property", "job", "visit"], total: 3, limited: false, rows: [{ id: "r1", label: "Biweekly clean", client: "Avery Test", customerId: "c1", status: "upcoming", startsAt: Date.UTC(2027, 2, 3, 15), allDay: false, unscheduled: false, recurring: true, assigned: 0, amount: null, balance: null, held: false, removed: null, snapshot: false, updatedAt: 0 }] },
      "jobberReview:review": { clients: [{ recordId: "j1", name: "Avery Test", email: "avery@example.test", phone: null, address: null, match: { customerId: "c9", name: "Avery T.", reason: "same email" } }], team: [{ recordId: "u1", name: "Sam Crew", email: null, linked: null, suggested: { id: "cl1", name: "Sam" } }], cleaners: [{ id: "cl1", name: "Sam" }], canResolve: true, canLink: true },
    };
    const records = render("owner", <RecordsPanel />, "6-records");
    expect(records).toContain("Recurring");
    expect(records).toContain("No one assigned");
    expect(records).toContain("Kept in Jobber: change them there.");
    const review = render("owner", <ReviewPanel />, "7-review");
    expect(review).toContain("Same client");
    expect(review).toContain("Looks like Sam");
    // An Office member sees the same, without the decisions.
    data["jobberReview:review"] = { ...(data["jobberReview:review"] as object), canResolve: false, canLink: false };
    expect(render("office", <ReviewPanel />)).not.toContain("Same client");
  });

  it("says plainly when access ended and offers to reconnect", () => {
    data = { "jobberSync:status": { ...base, health: "reconnect_required", account: "Test Cleaning Co", syncing: true }, "jobberFindings:list": FINDINGS };
    const html = render("owner", <JobberWorkspace />);
    expect(html).toContain("Reconnect required");
    expect(html).toContain("Reconnect Jobber");
  });
});

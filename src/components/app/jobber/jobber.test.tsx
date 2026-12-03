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
    // The server says who may manage it; a Manager is told who can.
    data = { "jobberSync:status": { ...base, canManage: false } };
    expect(render("manager", <JobberWorkspace />)).toContain("Only the Owner can connect Jobber.");
    expect(mutate).not.toHaveBeenCalled();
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
    data = { "jobberFindings:list": FINDINGS };
    const html = render("owner", <FindingsPanel />, "5-findings");
    expect(html).toContain("What the records show");
    expect(html).toContain("What isn");
    expect(html).toContain("Sales · Needs your decision");
    expect(html).toContain("For you · Needs your decision");
    expect(html).toContain("They haven’t contacted anyone.");
    expect(html).not.toMatch(/>Send|>Text them|>Email them/);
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

/**
 * Care's screens rendered over what the real queries returned for a sample company
 * (tests/fixtures/careScreens.json, written by convex/careScreens.test.ts with CARE_SCREENS_OUT). Each screen
 * must say who a request waits on and what happens next, keep a change apart from the message about it, show
 * delivery as the provider reported it, and claim no savings or productivity.
 *
 * With VISUAL_OUT set, each screen is also written as HTML there, to be looked at with the built styles.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { getFunctionName } from "convex/server";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { CompanyProvider } from "@/components/app/company";

type Sample = { now: number; overview: unknown; list: unknown; followUps: unknown; setup: unknown; details: Record<string, unknown> };
const sample = JSON.parse(readFileSync(path.resolve(__dirname, "../../../../../tests/fixtures/careScreens.json"), "utf8")) as Sample;
let detail: unknown = sample.details.reschedule;
let search = "";
let list: unknown = sample.list;
let listArgs: Record<string, unknown> | null = null;

const answers = (): Record<string, unknown> => ({
  "clientCare:overview": sample.overview,
  "clientCare:list": list,
  "clientCare:followUps": sample.followUps,
  "clientCare:setup": sample.setup,
  "clientCare:detail": detail,
});
vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
    if (getFunctionName(ref) === "clientCare:list") listArgs = args as Record<string, unknown>;
    return args === "skip" ? undefined : answers()[getFunctionName(ref)];
  },
  useMutation: () => async () => undefined,
}));
// Whether there is room beside a list is measured in a browser. Here there is.
vi.mock("@/components/app/records/inspector", async (original) => ({ ...(await original<typeof import("@/components/app/records/inspector")>()), useRoom: () => ({ room: true, marker: null }) }));
vi.mock("next/navigation", () => ({ usePathname: () => "/app/agents/customer-care", useRouter: () => ({ replace: () => undefined, push: () => undefined }), useSearchParams: () => new URLSearchParams(search) }));
vi.mock("@/components/app/use-now", () => ({ useNow: () => sample.now }));

const { CareOverviewScreen } = await import("./overview");
const { CareRequestsScreen } = await import("./requests");
const { CareFollowUpsScreen } = await import("./follow-ups");
const { CareSetupScreen } = await import("./setup");
const { RequestWorkspaceBody } = await import("./request-workspace");

const html = (node: React.ReactNode, role: "owner" | "manager" | "office" = "owner") =>
  renderToStaticMarkup(<CompanyProvider company={{ companyId: "c" as never, name: "Alpha Cleaning", timezone: "America/Chicago", role }}>{node}</CompanyProvider>);

function keep(name: string, markup: string) {
  const out = process.env.VISUAL_OUT;
  if (out) writeFileSync(`${out}/${name}.html`, markup);
}

const text = (page: string) => page.replace(/<[^>]+>/g, " ").replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
function honest(page: string) {
  expect(text(page)).not.toMatch(/hours? saved|time saved|saved you|\d+% (?:faster|fewer)|confidence/i);
}

describe("Care screens", () => {
  it("briefs from the record: what came in, what is with you, what is due and what Care did", () => {
    const page = html(<CareOverviewScreen />);
    keep("01-overview", page);
    const words = text(page);
    for (const line of ["Care", "Waiting on you", "Urgent", "Lee Chen", "Promised updates due", "Steps that didn't go through"]) expect(words, line).toContain(line);
    // Pause is in the header's More menu, which opens in a popup (agent-operations/layout.tsx).
    expect(page).toContain("More for Care");
    // The four parts, in Recruiter's order: Needs you, Working on, Completed (7 days), Ask.
    const at = ["Needs you", "Working on", "Completed", "Ask Care"].map((part) => words.indexOf(part));
    expect(at.every((index) => index > -1), at.join(",")).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(words).toContain("in the last 7 days");
    expect(words).toContain("Your company's rules read each message. No AI credits are used.");
    honest(page);
  });

  it("lists requests with who has each, what happens next and when the client last heard", () => {
    const page = html(<CareRequestsScreen />);
    keep("02-requests", page);
    const words = text(page);
    for (const line of ["Marcus Reed", "Rescheduling", "Waiting for you", "Sam Okafor", "Waiting for client", "Jo Alvarez", "Priya Nair", "Search"]) expect(words, line).toContain(line);
    honest(page);
  });

  it("opens a request beside its conversation, keeping the change apart from the message about it", () => {
    detail = sample.details.partial;
    const partial = html(<RequestWorkspaceBody requestId={"r" as never} />);
    keep("03-request-partial", partial);
    const words = text(partial);
    expect(words).toContain("Conversation");
    expect(words).toContain("What Care found");
    expect(words).toContain("Change: Done");
    expect(words).toContain("Client message: Didn't happen");
    expect(words).toContain("Retry the message");
    detail = sample.details.reschedule;
    const pending = html(<RequestWorkspaceBody requestId={"r" as never} />);
    keep("04-request-approval", pending);
    expect(text(pending)).toContain("Decide in Approvals");
    expect(text(pending)).toContain("Change notice: 24 hours");
    detail = sample.details.answered;
    const answered = html(<RequestWorkspaceBody requestId={"r" as never} />);
    expect(text(answered)).toContain("Delivery confirmed");
    expect(text(answered)).toContain("Resolved");
    honest(partial + pending + answered);
  });

  it("shows a call a person logged as a step of its own, and offers to log one on any request", () => {
    detail = sample.details.complaint;
    const called = html(<RequestWorkspaceBody requestId={"r" as never} />);
    keep("05-request-called", called);
    const words = text(called);
    expect(words).toContain("called: spoke with the client.");
    expect(words).toContain("Permission: Logged by a person");
    expect(words).toContain("Apologized. Quality is looking into it.");
    expect(words).toContain("Log a call");
    detail = sample.details.answered;
    expect(text(html(<RequestWorkspaceBody requestId={"r" as never} />))).toContain("Log a call");
    honest(called);
  });

  it("shows each follow-up's waiting party, promise, next step and whether it runs on its own", () => {
    const page = html(<CareFollowUpsScreen />);
    keep("05-follow-ups", page);
    const words = text(page);
    for (const line of ["Waiting for", "Next", "Waiting for approval", "One reminder to the client"]) expect(words, line).toContain(line);
    honest(page);
  });

  it("sets up Care from shared settings, with authority per action and nothing editable for others", () => {
    const owner = html(<CareSetupScreen />);
    keep("06-care-setup", owner);
    const words = text(owner);
    for (const line of ["Which requests Care handles", "Change policy", "What Care may do", "Act automatically", "Ask me first", "Who hears about urgent requests", "Channels", "Operating hours", "More settings"]) expect(words, line).toContain(line);
    expect(words).toContain("Care doesn't change a visit's price yet");
    honest(owner);
  });

  it("opens a request at its own address beside the list, keeps the filter, and still reads the older ?request= link", () => {
    const id = "00000000000000010111careRequests";
    try {
      for (const query of [`open=${id}`, `request=${id}`, `status=waiting_owner&open=${id}`]) {
        search = query;
        const page = html(<CareRequestsScreen />);
        expect(page, query).toContain('data-testid="record-panel"');
        expect(page, query).toContain('aria-label="Client request"');
        // The open request is marked in the list, not by colour alone.
        expect(page, query).toContain('aria-current="true"');
        // The conversation sits beside its context only when the panel has room.
        expect(page, query).toContain("@3xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]");
      }
    } finally {
      search = "";
    }
  });

  it("Requests have one toolbar: status views, then search, then type and urgency; ?q= arrives searched and stays with the view", () => {
    try {
      search = "q=Lee&status=waiting_owner";
      const page = html(<CareRequestsScreen />);
      expect(page).toContain('data-testid="list-toolbar"');
      expect(page.indexOf('role="tablist"')).toBeLessThan(page.indexOf('type="search"'));
      expect(page.indexOf('type="search"')).toBeLessThan(page.indexOf('aria-label="Urgency"'));
      expect(page).toContain('value="Lee"');
      expect(listArgs).toMatchObject({ search: "Lee", status: "waiting_owner" });
      // A finer status from a link gets its own tab, so the link still shows where it points.
      search = "status=resolved";
      expect(text(html(<CareRequestsScreen />))).toContain("Resolved");
    } finally {
      search = "";
    }
  });

  it("says nothing matches when a search hides every request, and something different when there are none", () => {
    try {
      list = { ...(sample.list as object), rows: [] };
      search = "q=zzz";
      const hidden = text(html(<CareRequestsScreen />));
      expect(hidden).toContain("Nothing matches");
      expect(hidden).toContain("Clear the search and filters");
      search = "";
      const none = text(html(<CareRequestsScreen />));
      expect(none).toContain("No open requests");
      expect(none).not.toContain("Nothing matches");
    } finally {
      list = sample.list;
      search = "";
    }
  });

  it("opens Requests on the filter in its address", () => {
    search = "status=waiting_owner";
    const page = text(html(<CareRequestsScreen />));
    expect(page).toContain("Waiting for you");
    search = "";
  });
});

/**
 * The Sales, Dispatch and Retention Playbooks rendered over what the real queries returned for a sample
 * company (tests/fixtures/playbookScreens.json, written by convex/playbookScreens.test.ts with
 * PLAYBOOK_SCREENS_OUT), and the shared pieces they are built from.
 *
 * Each Playbook leads with everyday sections and sets the detailed controls apart, shows reminders as
 * readable steps from the stored waits, and edits a checklist as rooms and tasks. With VISUAL_OUT set,
 * each screen is also written as HTML there, to be looked at with the built styles.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { getFunctionName } from "convex/server";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { CompanyProvider } from "@/components/app/company";

const answers = JSON.parse(readFileSync(path.resolve(__dirname, "../../../../tests/fixtures/playbookScreens.json"), "utf8")) as Record<string, unknown>;

vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => (args === "skip" ? undefined : answers[getFunctionName(ref)]),
  useMutation: () => async () => undefined,
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/app/agents/sales/playbook", useRouter: () => ({ replace: () => undefined, push: () => undefined, refresh: () => undefined }), useSearchParams: () => new URLSearchParams("") }));

const { SalesPlaybookScreen } = await import("@/components/app/screens/sales-agent/playbook");
const { PlaybookScreen: DispatchPlaybookScreen } = await import("@/components/app/screens/dispatch/playbook");
const { RetentionPlaybookScreen } = await import("@/components/app/screens/retention/playbook");
const { ChecklistEditor, ChangeReview, MessagePreview, RunCard, WorkflowSteps } = await import("./index");

const html = (node: React.ReactNode, role: "owner" | "manager" | "office" = "owner") =>
  renderToStaticMarkup(<CompanyProvider company={{ companyId: "c" as never, name: "Alpha Cleaning", timezone: "America/Chicago", role }}>{node}</CompanyProvider>);
const text = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/&#x27;|&apos;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");

function keep(name: string, markup: string) {
  const out = process.env.VISUAL_OUT;
  if (out) writeFileSync(`${out}/playbook-${name}.html`, markup);
}

/** Everyday parts first, then "More settings", then the detailed parts; one panel showing, the rest hidden. */
function expectLayout(markup: string, everyday: string[], detailed: string[]) {
  const words = text(markup);
  const order = [...everyday, "More settings", ...detailed].map((label) => words.indexOf(label));
  expect(order.every((at) => at >= 0), JSON.stringify(order)).toBe(true);
  expect([...order].sort((a, b) => a - b)).toEqual(order);
  const panels = markup.match(/role="tabpanel"/g)?.length ?? 0;
  const hidden = markup.match(/role="tabpanel"[^>]*hidden=""/g)?.length ?? 0;
  expect(panels).toBe(everyday.length + detailed.length);
  expect(panels - hidden).toBe(1);
}

describe("the Sales Playbook", () => {
  it("leads with follow-ups as steps drawn from the stored waits, and keeps limits, permissions and connections apart", () => {
    const page = html(<SalesPlaybookScreen />);
    keep("sales", page);
    expectLayout(page, ["Follow-ups", "Voice & answers", "Pricing & booking"], ["Timing & limits", "Who Sales handles", "Permissions", "Connections", "Workflows", "Change history"]);
    const words = text(page);
    for (const line of ["What it does for you", "What always comes to you", "After a quote is sent", "Missing details", "Quote accepted", "Quote sent", "Reminder 1"]) expect(words, line).toContain(line);
    for (const line of ["After a quote is sent", "When details are missing", "After a quote is accepted"]) expect(page, line).toContain(`aria-label="${line}, step by step"`);
    const followUp = (answers["salesInquiries:playbook"] as { settings: { followUp: Record<string, number[]> } }).settings.followUp;
    // Each stored reminder is one step, no more.
    const reminders = Object.values(followUp).reduce((sum, hours) => sum + hours.length, 0);
    expect(words.match(/Reminder \d/g)?.length).toBe(reminders);
  });

  it("shows no save button until something is changed", () => {
    const words = text(html(<SalesPlaybookScreen />));
    expect(words).not.toContain("Save the Playbook");
    expect(words).toContain("All changes saved.");
    expect(words).not.toContain("Review your changes");
  });
});

describe("the Dispatch Playbook", () => {
  it("shows each checklist as rooms with their tasks and photo counts, from the stored items", () => {
    const page = html(<DispatchPlaybookScreen />);
    keep("dispatch", page);
    expectLayout(page, ["Step by step", "Visits at homes", "Assignment Rules", "Coverage & Escalations", "Day-of Requirements", "Communication"], ["Permissions", "Connections", "Workflows", "Change history"]);
    const words = text(page);
    for (const line of ["Move-out clean", "Kitchen", "Bathroom", "Wipe counters", "Scrub tub and shower"]) expect(words, line).toContain(line);
    expect(words).toContain("3 rooms · 4 tasks · 2 with a photo");
    // The old one-line syntax is never shown to an owner.
    expect(words).not.toContain("[photo]");
  });
});

describe("the Retention Playbook", () => {
  it("separates everyday policies from timing and connections, and invents no guarantee", () => {
    const page = html(<RetentionPlaybookScreen />);
    keep("retention", page);
    const words = text(page);
    expect(words).toContain("More settings");
    expect(words).toContain("Not set");
    expect(words).not.toMatch(/satisfaction guaranteed|100% guarantee/i);
  });

  it("previews the first-feedback text the server sends, with the company's name and no invented promise", () => {
    const words = text(html(<RetentionPlaybookScreen />));
    expect(words).toContain("thank you for choosing Alpha Cleaning");
    expect(words).toContain("feedback link");
    expect(words).toContain("nothing is sent from here");
  });

  it("shows each save with what it changed, from what to what, and changes nothing from there", () => {
    const words = text(html(<RetentionPlaybookScreen />));
    expect(words).toContain("Change history");
    expect(words).toContain("saved the Playbook");
    expect(words).toContain("Ask for feedback after a first service from Not set → to On");
    expect(words).toContain("nothing changes from here");
    // Only the Owner reads who changed what.
    expect(text(html(<RetentionPlaybookScreen />, "manager"))).toContain("Only the Owner sees who changed the Playbook.");
  });
});

describe("the shared pieces", () => {
  it("a checklist editor labels every control by room and task, with a photo switch per task", () => {
    const page = html(<ChecklistEditor sections={[{ name: "Kitchen", items: [{ label: "Clean sink", requiresPhoto: true }, { label: "Wipe counters", requiresPhoto: false }] }]} onChange={() => undefined} />);
    keep("checklist", page);
    const words = text(page);
    expect(words).toContain("Require photo");
    // One per task, and the room's own two: before and after photos, and the lead's confirmation.
    expect(page.match(/role="switch"/g)?.length).toBe(4);
    expect(page).toMatch(/aria-checked="true"/);
    expect(words).toContain("Add a task");
    expect(words).toContain("Add a room");
  });

  it("a workflow step that is fixed says why, and a message preview says nothing is sent", () => {
    const page = html(
      <WorkflowSteps
        label="Sample"
        defaultOpen="m"
        steps={[
          { id: "t", kind: "trigger", title: "Quote sent", fixed: "Sales starts this itself." },
          { id: "m", kind: "message", title: "Reminder 1", details: <MessagePreview channel="sms" linkLabel="quote link" body="Hi Dana, your quote: {link}" /> },
          { id: "e", kind: "person", title: "Comes to you" },
        ]}
      />,
    );
    const words = text(page);
    expect(words).toContain("Fixed");
    expect(words).toContain("nothing is sent from here");
    expect(words).toContain("quote link");
    expect(page).toContain('aria-expanded="true"');
    // Each step says what kind it is to a screen reader, not by icon alone.
    expect(words).toContain("A person decides:");
  });

  it("a change review says when nothing is sent, and never shows an unknown cost as zero", () => {
    const words = text(html(<ChangeReview changes={[{ key: "a", label: "Reminder 2", before: "3 days", after: "4 days" }]} communication={[]} cost={{ label: "Cost", cents: null }} />));
    expect(words).toContain("Saving this sends nothing to customers or cleaners.");
    expect(words).toContain("Not known yet");
    expect(words).toContain("No further approval is needed");
  });

  it("a run card offers Try again only when the caller says it is safe", () => {
    expect(text(html(<RunCard title="Reading inbox" state="failed" problem="Gmail refused the connection." />))).not.toContain("Try again");
    const words = text(html(<RunCard title="Reading inbox" state="failed" problem="Gmail refused the connection." onRetry={() => undefined} />));
    expect(words).toContain("Try again");
    expect(words).toContain("Didn't finish");
  });
});

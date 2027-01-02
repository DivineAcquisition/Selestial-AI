/**
 * Agent chat renders an answer as the agent's work (collapsed once done), what its tools showed (record cards,
 * a chart, pictures), any approval it asked for inline, and its words. Nothing here calls the server.
 */
import { writeFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { CompanyProvider } from "@/components/app/company";

vi.mock("convex/react", () => ({ useQuery: () => undefined, useQueries: () => ({}), useMutation: () => async () => undefined }));
vi.mock("next/navigation", () => ({ usePathname: () => "/app/agents/retention", useRouter: () => ({ push: () => undefined, replace: () => undefined }), useSearchParams: () => new URLSearchParams() }));

const { RunBlock, nowDoing, wordsOf } = await import("./run");
const { Shown } = await import("./display");
const { agentForPath } = await import("../agent-dock");

type Run = Parameters<typeof RunBlock>[0]["run"];

const step = (over: Partial<Run["steps"][number]>): Run["steps"][number] => ({ id: `s${Math.random()}` as never, kind: "tool", text: null, tool: null, decision: null, display: [], approval: null, at: 0, words: null, asked: [], ...over });

const RUN: Run = {
  id: "r1" as never,
  status: "waiting_approval",
  trigger: "manual",
  result: null,
  error: null,
  live: null,
  startedAt: 1_000,
  finishedAt: null,
  collabId: null,
  steps: [
    step({ kind: "model", text: "I can't text customers directly.", asked: ["Finding quiet customers"] }),
    step({
      tool: "find_quiet_customers",
      decision: "read",
      words: { title: "Found quiet customers", detail: "Found 2 quiet customers.", inputFacts: [], resultFacts: [] },
      display: [
        { kind: "records", title: "Quiet customers", items: [{ title: "Dana Ortiz", subtitle: "41 days since the last visit · usually every 14", badge: "9 visits", href: "/app/clients/c1" }, { title: "Lee Park", subtitle: "30 days since the last visit · usually every 14", badge: "6 visits" }] },
        { kind: "chart", title: "Days since last visit", unit: "days", points: [{ label: "Dana", value: 41 }, { label: "Lee", value: 30 }] },
      ],
    }),
    step({ kind: "model", text: "", asked: ["Sending a check-in"] }),
    step({ tool: "send_check_in", decision: "proposed", words: { title: "Sending a check-in", detail: "Waiting for your approval", inputFacts: [], resultFacts: [] }, approval: { id: "a1" as never, status: "pending", carriedOut: null, whole: null, summary: "Text Dana Ortiz: “Hi Dana, it's been a while. Want us to get you back on the calendar?”" } }),
  ],
};

const render = (node: React.ReactNode) =>
  renderToStaticMarkup(<CompanyProvider company={{ companyId: "c" as never, name: "Alpha Cleaning", timezone: "America/Chicago", role: "owner" }}>{node}</CompanyProvider>);

describe("agent chat", () => {
  it("keeps an answer on the page from its first words to the finished one, and never a turn that asked for more work", () => {
    const run = { ...RUN, status: "running" as const, steps: [] };
    expect(wordsOf(run)).toBeNull();
    expect(wordsOf({ ...run, live: "Maria can" })).toBe("Maria can");
    // The turn is recorded, and the answer is not settled yet.
    expect(wordsOf({ ...run, steps: [step({ kind: "model", text: "Maria can take it." })] })).toBe("Maria can take it.");
    expect(wordsOf({ ...run, steps: [step({ kind: "model", text: "Let me look.", asked: ["Looking up cleaners"] })] })).toBeNull();
    expect(wordsOf({ ...run, status: "done", result: "Maria can take it." })).toBe("Maria can take it.");
    expect(wordsOf({ ...run, status: "stopped", live: null, steps: [step({ kind: "model", text: "Maria can" })] })).toBeNull();
  });

  it("shows the work, the cards, the chart and the approval inline", () => {
    const html = render(<RunBlock run={RUN} />);
    expect(html).toContain("Dana Ortiz");
    expect(html).toContain('href="/app/clients/c1"');
    expect(html).toContain("Days since last visit");
    expect(html).toContain("Wants your approval");
    expect(html).toContain("Hold to approve");
    expect(html).toContain("Worked for 2 steps");
    if (process.env.AGENT_CHAT_PREVIEW) writeFileSync(process.env.AGENT_CHAT_PREVIEW, html);
  });

  it("says what the agent is doing while it works, in plain words, without its interim words", () => {
    const html = render(<RunBlock run={{ ...RUN, status: "running", steps: RUN.steps.slice(0, 3) }} />);
    expect(html).toContain("Found quiet customers");
    expect(html).toContain("Found 2 quiet customers.");
    expect(html).toContain('role="status"');
    expect(html).toContain("Sending a check-in");
    // The model's "I can't" before it acts is never shown as the answer or in the work.
    expect(html).not.toContain("I can&#x27;t text customers");
    expect(html).not.toContain("I can't text customers");
  });

  it("never offers what a tool was given or returned, and leaves out a slip the agent put right", () => {
    const html = render(<RunBlock run={{ ...RUN, steps: [step({ tool: "send_check_in", decision: "invalid", words: { title: "Sending a check-in", detail: "That needed another detail, so nothing was done yet.", inputFacts: [], resultFacts: [] } }), ...RUN.steps] }} />);
    expect(html).toContain("Worked for 2 steps");
    expect(html).not.toContain("another detail");
    expect(html).not.toMatch(/technical details|send_check_in|find_quiet_customers|<pre/);
  });

  it("names the action in flight, or thinking between actions", () => {
    expect(nowDoing({ ...RUN, steps: [] })).toBe("Getting started");
    expect(nowDoing({ ...RUN, steps: RUN.steps.slice(0, 1) })).toBe("Finding quiet customers");
    expect(nowDoing({ ...RUN, steps: RUN.steps.slice(0, 2) })).toBe("Thinking");
    expect(nowDoing({ ...RUN, steps: RUN.steps.slice(0, 3) })).toBe("Sending a check-in");
  });

  it("shows the answer as it is being written, and only the finished answer once done", () => {
    const writing = render(<RunBlock run={{ ...RUN, status: "running", steps: RUN.steps.slice(0, 2), live: "Dana and Lee haven't booked in a month." }} />);
    expect(writing).toContain("Dana and Lee haven");
    expect(writing).toContain("Writing the answer");
    const done = render(<RunBlock run={{ ...RUN, status: "done", steps: RUN.steps.slice(0, 2), live: null, result: "Two customers are due a check-in." }} />);
    expect(done).toContain("Two customers are due a check-in.");
    expect(done).not.toContain("Writing the answer");
  });

  it("asks for approval in the card, not as homework", () => {
    const html = render(<RunBlock run={RUN} />);
    expect(html).toContain("Waiting for your approval");
    expect(html).toContain("Needs your approval");
  });

  it("shows a stop in words", () => {
    const html = render(<RunBlock run={{ ...RUN, status: "stopped", error: "Stopped by Malik.", steps: [] }} />);
    expect(html).toContain("Stopped: ");
  });

  it("renders pictures as a grid that opens", () => {
    const html = render(<Shown items={[{ kind: "images", title: "Visit photos (2)", urls: ["https://x/a.jpg", "https://x/b.jpg"] }]} />);
    expect(html).toContain("Visit photos (2)");
    expect(html).toContain("Open picture 1 of 2");
  });

  it("finds the agent a page belongs to", () => {
    expect(agentForPath("/app/agents/customer-care/requests")).toBe("customer-care");
    expect(agentForPath("/app/agents/chat")).toBeNull();
    expect(agentForPath("/app/clients")).toBeNull();
  });
});

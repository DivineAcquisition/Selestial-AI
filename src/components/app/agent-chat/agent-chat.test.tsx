/**
 * Agent chat renders an answer as the agent's work (collapsed once done), what its tools showed (record cards,
 * a chart, pictures), any approval it asked for inline, and its words. Nothing here calls the server.
 */
import { writeFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { CompanyProvider } from "@/components/app/company";

vi.mock("convex/react", () => ({ useQuery: () => undefined, useMutation: () => async () => undefined }));
vi.mock("next/navigation", () => ({ usePathname: () => "/app/agents/retention", useRouter: () => ({ push: () => undefined, replace: () => undefined }), useSearchParams: () => new URLSearchParams() }));

const { RunBlock, toolWords } = await import("./run");
const { Shown } = await import("./display");
const { agentForPath } = await import("./panel");

type Run = Parameters<typeof RunBlock>[0]["run"];

const step = (over: Partial<Run["steps"][number]>): Run["steps"][number] => ({ id: `s${Math.random()}` as never, kind: "tool", text: null, tool: null, decision: null, why: null, input: null, output: null, display: [], approval: null, at: 0, ...over });

const RUN: Run = {
  id: "r1" as never,
  status: "waiting_approval",
  trigger: "manual",
  result: null,
  error: null,
  startedAt: 1_000,
  finishedAt: null,
  steps: [
    step({ kind: "model", text: "Let me find who's gone quiet." }),
    step({
      tool: "find_quiet_customers",
      decision: "read",
      input: "{}",
      output: '{"ok":true,"summary":"Found 2 quiet customers."}',
      display: [
        { kind: "records", title: "Quiet customers", items: [{ title: "Dana Ortiz", subtitle: "41 days since the last visit · usually every 14", badge: "9 visits", href: "/app/clients/c1" }, { title: "Lee Park", subtitle: "30 days since the last visit · usually every 14", badge: "6 visits" }] },
        { kind: "chart", title: "Days since last visit", unit: "days", points: [{ label: "Dana", value: 41 }, { label: "Lee", value: 30 }] },
      ],
    }),
    step({ tool: "send_check_in", decision: "proposed", why: "Ask me first", approval: { id: "a1" as never, status: "pending", summary: "Text Dana Ortiz: “Hi Dana, it's been a while. Want us to get you back on the calendar?”" } }),
  ],
};

const render = (node: React.ReactNode) =>
  renderToStaticMarkup(<CompanyProvider company={{ companyId: "c" as never, name: "Alpha Cleaning", timezone: "America/Chicago", role: "owner" }}>{node}</CompanyProvider>);

describe("agent chat", () => {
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

  it("says what the agent is doing while it works", () => {
    const html = render(<RunBlock run={{ ...RUN, status: "running", steps: RUN.steps.slice(0, 2) }} />);
    expect(html).toContain("Find quiet customers");
    expect(html).toContain('role="status"');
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

  it("names tools in words and finds the agent a page belongs to", () => {
    expect(toolWords("list_waiting_opportunities")).toBe("List waiting opportunities");
    expect(agentForPath("/app/agents/customer-care/requests")).toBe("customer-care");
    expect(agentForPath("/app/agents/chat")).toBeNull();
    expect(agentForPath("/app/clients")).toBeNull();
  });
});

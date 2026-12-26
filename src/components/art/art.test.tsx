import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { readByRule } from "../../../convex/lib/clientCare/read";
import type { Id } from "../../../convex/_generated/dataModel";
import type { Described } from "../../../convex/lib/eventWords";
import { AGENT_PAGE_IDS, AGENT_PAGES } from "@/lib/marketing/agent-pages";
import { availabilityOf } from "@/lib/marketing/catalog";
import { ONE_TEXT } from "@/lib/marketing/content";
import { AgentJourney, EightSignatures, OneText } from "./marketing";
import { nightEvents, TeamArc, teamDay, todayEvents } from "./night";
import { THREAD_ORDER } from "./threads";
import { YearRing } from "./year-ring";

vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: () => undefined }), useSearchParams: () => new URLSearchParams() }));

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 7, 15);

describe("the thread drawings", () => {
  it("shows a client text the product itself reads as those three requests", () => {
    const text = ONE_TEXT.parts.map((part) => part.before + part.words + part.after).join(" ");
    expect(readByRule(text, NOW, "America/Chicago").intents.map((intent) => intent.category)).toEqual(ONE_TEXT.parts.map((part) => part.asks));
    const html = renderToStaticMarkup(<OneText />);
    for (const part of ONE_TEXT.parts) expect(html).toContain(part.does);
    // The note names the plan Care really comes with.
    expect(availabilityOf("customer-care").label).toContain("Operate");
  });

  it("links every agent's signature to its page, and names each one", () => {
    expect([...THREAD_ORDER].sort()).toEqual([...AGENT_PAGE_IDS].sort());
    const html = renderToStaticMarkup(<EightSignatures />);
    for (const id of AGENT_PAGE_IDS) expect(html).toContain(`>${AGENT_PAGES[id].name}<`);
    expect(html.match(/href="\/agents\//g)).toHaveLength(8);
  });

  it("tells each agent's example in four different moments", () => {
    for (const id of AGENT_PAGE_IDS) {
      const html = renderToStaticMarkup(<AgentJourney agent={AGENT_PAGES[id]} />);
      expect(html.match(/<li /g)).toHaveLength(4);
    }
  });

  it("draws only agents' own events in the night, and one heading", () => {
    const event = (agent: Described["actor"]["agent"], id: string): Described => ({ id: id as Id<"events">, at: NOW, type: "x", actor: { kind: agent ? "agent" : "member", label: agent ?? "Rae", agent }, text: "did a thing.", described: true, ref: null });
    const events = nightEvents([event("dispatch", "a"), event(null, "b"), event("sales", "c")], (agent) => agent !== "sales");
    expect(events.map((row) => row.id)).toEqual(["a"]);
    const html = renderToStaticMarkup(
      <TeamArc day={{ part: "night", events }} timezone="America/Chicago" onOpen={() => undefined}>
        <h1>Good morning.</h1>
      </TeamArc>,
    );
    expect(html.match(/<h1>/g)).toHaveLength(1);
    expect(html).toContain("worked overnight");
  });

  it("keeps the arc all day: what each agent last did today, then the team with nothing claimed", () => {
    const at = (agent: string, id: string, hoursAgo: number) => ({ id, at: NOW - hoursAgo * 3_600_000, type: "x", actor: { kind: "agent", label: agent, agent }, text: `did ${id}`, described: true, ref: null }) as never;
    // NOW is 9 AM in Chicago: yesterday's work isn't today's, and an agent stands once, for the latest thing it did.
    const today = todayEvents([at("sales", "new", 1), at("dispatch", "cover", 2), at("sales", "old", 3), at("retention", "yesterday", 12)], NOW, "America/Chicago");
    expect(today.map((row) => row.id)).toEqual(["cover", "new"]);
    expect(teamDay({ night: [], today, agents: ["sales"] }).part).toBe("today");
    const quiet = renderToStaticMarkup(
      <TeamArc day={teamDay({ night: [], today: [], agents: [...THREAD_ORDER] })} timezone="America/Chicago" onOpen={() => undefined}>
        <h1>Good afternoon.</h1>
      </TeamArc>,
    );
    expect(quiet).toContain("are on your team.");
    expect(quiet).not.toMatch(/worked|NaN/);
    expect(quiet.match(/<li /g)).toHaveLength(THREAD_ORDER.length);
  });

  it("draws a client's ring from their first day", () => {
    const ring = (visits: number[], nextAt: number | null = null) => renderToStaticMarkup(<YearRing name="Dana" timezone="America/Chicago" year={{ from: NOW - 365 * DAY, to: NOW, visits, capped: false, nextAt, breaks: [] }} />);
    expect(ring([], NOW + DAY)).toContain("No visits in the last 12 months");
    expect(ring([], NOW + DAY)).toContain("Next visit");
    expect(ring([NOW - 5 * DAY])).toContain("On December 2.");
    expect(ring([NOW - 20 * DAY, NOW - 5 * DAY])).toContain("2 visits completed");
    for (const page of [ring([]), ring([NOW - 5 * DAY])]) expect(page).not.toMatch(/NaN|Invalid/);
  });

  it("credits Retention for a client's return only when the record says so", () => {
    const visits = [300, 286, 272, 100, 86].map((d) => NOW - d * DAY);
    const ring = (invitedBack: boolean) => renderToStaticMarkup(<YearRing name="Dana" timezone="America/Chicago" year={{ from: NOW - 365 * DAY, to: NOW, visits, capped: false, nextAt: null, breaks: [{ from: visits[2], to: visits[3], invitedBack }] }} />);
    expect(ring(true)).toContain("Came back after Retention");
    expect(ring(false)).not.toContain("Retention");
    expect(ring(false)).toContain("A break of 25 weeks");
  });
});

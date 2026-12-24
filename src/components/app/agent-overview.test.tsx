import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { AgentOverviewProvider } from "@/components/app/agent-overview";
import { PageHeader } from "@/components/app/shell";

// The agent gate (components/app/billing/entitlements.tsx) hands its profile and cards to the page's own header, so
// they sit in the page's column: the title inside the profile, the cards under it, and one title only.
describe("agent overview placement", () => {
  it("draws the page title inside the agent’s profile and the cards under it", () => {
    const html = renderToStaticMarkup(
      <AgentOverviewProvider header={(page) => <header>PROFILE <h1>{page.title}</h1></header>} cards={<p>CARDS</p>}>
        <PageHeader title="Prospector" lead="Your AI commercial acquisition agent" />
        <p>BODY</p>
      </AgentOverviewProvider>,
    );
    const band = html.indexOf("PROFILE");
    const title = html.indexOf("Prospector");
    const cards = html.indexOf("CARDS");
    const body = html.indexOf("BODY");
    expect(band).toBeGreaterThan(-1);
    expect(band).toBeLessThan(title);
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(title).toBeLessThan(cards);
    expect(cards).toBeLessThan(body);
    // No inset of its own: the page's gutter is the only one.
    expect(html).not.toMatch(/px-4 pt-4/);
  });

  it("adds nothing to a page outside an agent overview", () => {
    const html = renderToStaticMarkup(<PageHeader title="Settings" />);
    expect(html).not.toContain("data-agent-overview");
  });
});

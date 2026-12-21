import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { AgentOverviewProvider } from "@/components/app/agent-overview";
import { PageHeader } from "@/components/app/shell";

// The agent gate (components/app/billing/entitlements.tsx) hands its band and cards to the page's own header, so
// they sit in the page's column: the band above the title, the cards under it, never on top of the title.
describe("agent overview placement", () => {
  it("puts the band above the page title and the cards under it", () => {
    const html = renderToStaticMarkup(
      <AgentOverviewProvider band={<p>BAND</p>} cards={<p>CARDS</p>}>
        <PageHeader title="Prospector" lead="Your AI commercial acquisition agent" />
        <p>BODY</p>
      </AgentOverviewProvider>,
    );
    const band = html.indexOf("BAND");
    const title = html.indexOf("Prospector");
    const cards = html.indexOf("CARDS");
    const body = html.indexOf("BODY");
    expect(band).toBeGreaterThan(-1);
    expect(band).toBeLessThan(title);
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

/**
 * What staff see when a company sends an assistant conversation to the team: the summary the person sent,
 * whether they shared the conversation and account status, and the assistant's cards as plain read facts.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("convex/react", () => ({ useQuery: () => undefined, useMutation: () => async () => undefined }));
vi.mock("next/navigation", () => ({ useParams: () => ({}), usePathname: () => "/staff/support", useRouter: () => ({ push: () => undefined, replace: () => undefined }) }));

const { DeskCards, EscalationSummary } = await import("./support-desk");

const AT = Date.parse("2026-12-03T15:00:00Z");
const escalation = { at: AT - 120_000, issue: "A text to a client failed.", checked: ["Email connection: An inbox needs reconnecting."], unknown: "Why the number can't receive texts.", impact: "", nextStep: "Check the number with the carrier.", sharedConversation: false, sharedStatus: true };

describe("Staff › Support desk › from the assistant", () => {
  it("shows the summary as the person sent it, and says when the conversation wasn't shared", () => {
    const html = renderToStaticMarkup(<EscalationSummary escalation={escalation} now={AT} />);
    expect(html).toContain("Sent from the support assistant");
    expect(html).toContain("the assistant can be wrong");
    expect(html).toContain("A text to a client failed.");
    expect(html).toContain("Email connection: An inbox needs reconnecting.");
    expect(html).toContain("Check the number with the carrier.");
    // An empty field isn't shown as if it said something.
    expect(html).not.toContain("Effect on their business");
    expect(html).toContain("didn’t share their conversation with the assistant");
    expect(html).toContain("Account status was recorded with it.");
    // Label and value rows sit in a <dl>, so a screen reader reads them as pairs.
    expect(html.slice(html.indexOf("<dl"), html.indexOf("</dl>"))).toContain(">The issue</dt>");

    const shared = renderToStaticMarkup(<EscalationSummary escalation={{ ...escalation, sharedConversation: true, sharedStatus: false }} now={AT} />);
    expect(shared).toContain("it’s in the thread below");
    expect(shared).toContain("chose not to send account status");
  });

  it("lists what the assistant showed as facts read at the time", () => {
    const html = renderToStaticMarkup(
      <DeskCards
        cards={[
          { kind: "status", key: "email", label: "Email connection", tone: "problem", summary: "An inbox needs reconnecting.", details: [], checkedAt: AT, stale: false, fix: null, guide: null, canCheck: false, noCheck: null },
          { kind: "facts", topic: "delivery", title: "Messages", summary: "1 didn't go out.", rows: [{ label: "Text", value: "Failed", tone: "problem", at: AT }], link: null, readAt: AT },
          { kind: "guide", id: "connect-email", title: "Connect your email", purpose: "" },
          { kind: "team", reason: "Our team can check the number." },
        ]}
      />,
    );
    expect(html).toContain("Email connection:");
    expect(html).toContain("last confirmed");
    expect(html).toContain("Text: Failed");
    expect(html).toContain("Showed the guide");
    expect(html).toContain("Suggested talking to the team: Our team can check the number.");
  });
});

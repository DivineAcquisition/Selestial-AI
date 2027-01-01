/**
 * The support assistant in Help & Support, rendered with fixed data: who is offered what, that an answer is
 * labelled as an AI answer and never as a fix, that cards show what was read and when, that the team is always
 * one step away, and that the summary for the team is shown and editable before anything is sent.
 */
import { getFunctionName } from "convex/server";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Id } from "../../../../convex/_generated/dataModel";

let data: Record<string, unknown> = {};
const AT = Date.parse("2026-12-03T15:00:00Z");

vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => (args === "skip" ? undefined : data[getFunctionName(ref)]),
  useMutation: () => async () => undefined,
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/app/help", useRouter: () => ({ push: () => undefined, replace: () => undefined }) }));
vi.mock("@/components/app/use-now", () => ({ useNow: () => AT }));

const { AssistantAnswers, EscalationSheet } = await import("./assistant");

const companyId = "company1" as Id<"companies">;
const requestId = "request1" as Id<"supportRequests">;
const noop = () => undefined;

const on = (accountTools: boolean, billingTools: boolean) => ({ state: "on", accountTools, billingTools });

function answers(conversationId: Id<"supportRequests"> | null = null) {
  return renderToStaticMarkup(<AssistantAnswers companyId={companyId} conversationId={conversationId} onConversation={noop} onAskTeam={noop} onOpenRequest={noop} />);
}

const statusCard = {
  kind: "status",
  key: "email",
  label: "Email connection",
  tone: "problem",
  summary: "An inbox needs reconnecting.",
  details: ["Gmail · hiring@…: Reconnect needed"],
  checkedAt: AT - 3_600_000,
  stale: false,
  fix: { label: "Reconnect", href: "/app/settings/connected-apps?tool=gmail" },
  guide: null,
  canCheck: true,
  noCheck: null,
};
const factsCard = {
  kind: "facts",
  topic: "delivery",
  title: "Messages in the last 7 days",
  summary: "2 didn't go out.",
  rows: [{ label: "Text to Dana P.", value: "Failed: the number can't receive texts", tone: "problem", at: AT - 7_200_000 }],
  link: { label: "Open Messages", href: "/app/messages" },
  readAt: AT - 60_000,
};

function conversation(overrides: Record<string, unknown> = {}) {
  return {
    id: requestId,
    title: "Why didn't a message go out?",
    startedAt: AT - 600_000,
    updatedAt: AT - 60_000,
    escalated: null,
    writing: false,
    draft: null,
    messages: [
      { id: "m1", author: "person", body: "Why didn't a message to a client go out?", at: AT - 600_000, state: "done", cards: [], notice: null, feedback: null },
      {
        id: "m2",
        author: "assistant",
        body: "**What I checked:** your inbox and recent messages.",
        at: AT - 60_000,
        state: "done",
        cards: [statusCard, factsCard, { kind: "guide", id: "connect-email", title: "Connect your email", purpose: "Reconnect an inbox." }, { kind: "team", reason: "Our team can look at the failed text with you." }],
        notice: "The assistant was busy, so a backup finished this answer.",
        feedback: null,
      },
    ],
    ...overrides,
  };
}

describe("Support assistant: starting", () => {
  beforeEach(() => {
    data = { "supportAssistant:conversations": [{ id: requestId, title: "Credits this month", startedAt: AT - 86_400_000, updatedAt: AT - 86_400_000 }] };
  });

  it("offers the Owner account questions, says it changes nothing, and keeps the team on screen", () => {
    data["supportAssistant:availability"] = on(true, true);
    const html = answers();
    expect(html).toContain("Ask anything about Selestial.");
    expect(html).toContain("It can&#x27;t change anything");
    expect(html).toContain("What used our credits this month?");
    expect(html).toContain("Why didn&#x27;t a message to a client go out?");
    expect(html).toContain("Don’t share passwords, codes or card numbers. Answers are written by AI and can be wrong.");
    expect(html).toContain("Talk to our team");
    expect(html).toContain("You don&#x27;t have to ask the assistant first.");
    // Recent conversations are the person's own, and say how long they're kept.
    expect(html).toContain("Credits this month");
    expect(html).toContain("deleted 90 days after you last used them");
  });

  it("never offers a Manager a billing question, nor Office an account check", () => {
    data["supportAssistant:availability"] = on(true, false);
    const manager = answers();
    expect(manager).not.toContain("credits");
    expect(manager).toContain("Why is an agent waiting instead of acting?");

    data["supportAssistant:availability"] = on(false, false);
    const office = answers();
    expect(office).not.toContain("Why is an agent waiting");
    expect(office).toContain("How do I connect our email inbox?");
    expect(office).toContain("Checking the account itself is for the Owner and Managers");
  });

  it("falls back to the guides and the team, saying why, when the assistant can't answer", () => {
    data["supportAssistant:availability"] = { state: "limited", words: "You've asked a lot this hour. Search the guides, or talk to our team." };
    const html = answers();
    expect(html).toContain("You&#x27;ve asked a lot this hour.");
    expect(html).not.toContain("Ask anything about Selestial.");
    expect(html).toContain("Talk to our team");
  });
});

describe("Support assistant: an answer", () => {
  beforeEach(() => {
    data = { "supportAssistant:availability": on(true, true), "supportAssistant:conversation": conversation() };
  });

  it("is labelled an AI answer, never a confirmed fix", () => {
    const html = answers(requestId);
    expect(html).toContain("Support assistant");
    expect(html).toContain("AI answer, not a confirmed fix");
    expect(html).toMatch(/<strong[^>]*>What I checked:<\/strong>/);
    expect(html).toContain("a backup finished this answer");
    expect(html).toContain("Was this helpful?");
  });

  it("shows each check as read, with when it was last confirmed and a real way to fix it", () => {
    const html = answers(requestId);
    expect(html).toContain("Email connection");
    expect(html).toContain("Reconnect needed");
    expect(html).toContain('href="/app/settings/connected-apps?tool=gmail"');
    expect(html).toContain("Last confirmed");
    expect(html).toContain("Check again");
    // Facts carry their own time, and say they were read earlier rather than live.
    expect(html).toContain("Failed: the number can&#x27;t receive texts");
    expect(html).toContain("Read ");
    expect(html).toContain('href="/app/messages"');
    expect(html).toContain("Connect your email");
    expect(html).toContain("Our team can look at the failed text with you.");
  });

  it("says a status was never confirmed rather than implying it was", () => {
    data["supportAssistant:conversation"] = conversation({
      messages: [{ id: "m2", author: "assistant", body: "", at: AT, state: "done", cards: [{ ...statusCard, checkedAt: null, canCheck: false }], notice: null, feedback: null }],
    });
    const html = answers(requestId);
    expect(html).toContain("Not confirmed yet.");
    expect(html).not.toContain("Last confirmed");
  });

  it("shows a failed answer as failed, with no feedback buttons", () => {
    data["supportAssistant:conversation"] = conversation({
      messages: [{ id: "m2", author: "assistant", body: "", at: AT, state: "failed", cards: [], notice: "The assistant couldn't finish this answer. Try again, or talk to our team.", feedback: null }],
    });
    const html = answers(requestId);
    expect(html).toContain('role="alert"');
    expect(html).toContain("couldn&#x27;t finish this answer");
    expect(html).not.toContain("Was this helpful?");
  });

  it("once sent to the team, points to the request and stops taking questions", () => {
    data["supportAssistant:conversation"] = conversation({ escalated: { reference: "SR-1042", at: AT } });
    const html = answers(requestId);
    expect(html).toContain("Sent to our team as SR-1042");
    expect(html).toContain("Open the request");
    expect(html).not.toContain("Ask a follow-up");
    expect(html).not.toContain("<textarea");
    // The team card no longer offers a second request.
    expect(html.match(/Talk to our team/g) ?? []).toHaveLength(0);
  });
});

describe("Support assistant: the summary for our team", () => {
  it("waits for the draft without sending anything", () => {
    const html = renderToStaticMarkup(<EscalationSheet companyId={companyId} conversation={conversation({ draft: { state: "writing" } }) as never} onCancel={noop} onSent={noop} />);
    expect(html).toContain("Preparing a summary for our team");
    expect(html).toContain("can change it before anything is sent");
    expect(html).not.toContain("Send to our team</button>");
  });

  it("shows every field to edit, the checks as read-only, and what will be shared", () => {
    const draft = { state: "ready", by: "assistant", area: "messaging", issue: "A text to a client failed.", checked: ["Email connection: An inbox needs reconnecting."], unknown: "Why the number can't receive texts.", impact: "A client missed a reminder.", nextStep: "Check the number with the carrier." };
    const html = renderToStaticMarkup(<EscalationSheet companyId={companyId} conversation={conversation({ draft }) as never} onCancel={noop} onSent={noop} />);
    expect(html).toContain("The assistant drafted this from your conversation. Change anything before you send it.");
    expect(html).toContain(">A text to a client failed.</textarea>");
    expect(html).toContain(">A client missed a reminder.</textarea>");
    expect(html).toContain("Email connection: An inbox needs reconnecting.");
    expect(html).toContain("Read from your account by Selestial, not written by the assistant.");
    expect(html).toContain("Let our team read this conversation");
    expect(html).toContain("Others in your company never see it.");
    expect(html).toContain("no messages or client details");
    expect(html).toContain("Send to our team");
    expect(html).toContain("Not now");
    // Both share boxes start on; the person can turn either off.
    expect(html.match(/<input[^>]*type="checkbox"[^>]*>/g)?.filter((box) => box.includes('checked=""'))).toHaveLength(2);
  });
});

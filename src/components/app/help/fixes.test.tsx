/**
 * Help & Support fixes, rendered with fixed data: a fix shows what it does, now and after, and changes nothing
 * until Confirm; staff are asked why; someone who can't make it is told who can; Help lists open issues with
 * their next step; and a confirmed fix shows in the assistant conversation as a note, not as the assistant's words.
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

const { FixCard, FixHistory, OpenIssues } = await import("./fixes");
const { AssistantAnswers } = await import("./assistant");

const companyId = "company1" as Id<"companies">;
const target = { kind: "retry_first_work" as const, taskId: "task1" as Id<"activationTasks"> };

const ready = {
  kind: "retry_first_work",
  title: 'Try "Make a booking page" again',
  state: "ready",
  does: "Queues this work again through the Sales agent. Anything it already finished is kept and never redone.",
  before: [{ label: "State", value: "Failed after 3 tries" }],
  after: [{ label: "State", value: "Queued again: it goes through the same checks as before" }],
  notes: [],
  words: null,
  link: { label: "Review your agents' work", href: "/app/first-work" },
  fingerprint: "failed:1",
  reasonRequired: false,
};

describe("Help & Support fixes", () => {
  beforeEach(() => {
    data = {};
  });

  it("previews what changes, now and after, with Confirm and a way to the page instead", () => {
    data["supportFixes:preview"] = ready;
    const html = renderToStaticMarkup(<FixCard companyId={companyId} target={target} via="assistant" defaultOpen />);
    expect(html).toContain("nothing changes until you confirm");
    expect(html).toContain("Failed after 3 tries");
    expect(html).toContain("Queued again");
    expect(html).toMatch(/>Confirm</);
    expect(html).toContain('href="/app/first-work"');
    // The company's own people aren't asked for a reason.
    expect(html).not.toContain("Why you&rsquo;re making this fix");
    expect(html).not.toContain("<textarea");
  });

  it("asks staff why, tells them the Owner sees it, and holds Confirm until they say", () => {
    data["supportFixes:preview"] = { ...ready, reasonRequired: true };
    const html = renderToStaticMarkup(<FixCard companyId={companyId} target={target} via="help" defaultOpen />);
    expect(html).toContain("<textarea");
    expect(html).toContain("Owner sees this with the fix");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Confirm/);
  });

  it("tells someone who can't make it who can, with no Confirm", () => {
    data["supportFixes:preview"] = { ...ready, state: "not_allowed", words: "Only the Owner can do this. Ask them, or talk to our team." };
    const html = renderToStaticMarkup(<FixCard companyId={companyId} target={target} via="assistant" defaultOpen />);
    expect(html).toContain("Only the Owner can do this");
    expect(html).not.toMatch(/>Confirm</);
    expect(html).not.toContain("Queued again");
  });

  it("starts folded in Help's list, with the title and Review", () => {
    data["supportFixes:preview"] = ready;
    const html = renderToStaticMarkup(<FixCard companyId={companyId} target={target} via="help" />);
    expect(html).toContain("Try &quot;Make a booking page&quot; again");
    expect(html).toMatch(/Review/);
    expect(html).not.toMatch(/>Confirm</);
  });

  it("lists open issues with their next step, then the fixes; nothing when nothing is wrong", () => {
    data["operations:issues"] = { open: [], fixed: [] };
    data["supportFixes:available"] = [];
    expect(renderToStaticMarkup(<OpenIssues companyId={companyId} />)).toBe("");

    data["operations:issues"] = {
      open: [
        { id: "inc1", title: "Your inbox needs reconnecting", affected: "Agents can't read new mail in this inbox.", tone: "action", action: { kind: "link", label: "Reconnect Gmail", href: "/app/settings/connected-apps?tool=gmail" } },
        { id: "inc2", title: "We're checking whether a message was sent", affected: "One text isn't confirmed.", tone: "info", action: { kind: "none" } },
      ],
      fixed: [],
    };
    data["supportFixes:available"] = [{ target, preview: ready }];
    data["supportFixes:preview"] = ready;
    const html = renderToStaticMarkup(<OpenIssues companyId={companyId} />);
    expect(html).toContain("Open issues");
    expect(html).toContain("Your inbox needs reconnecting");
    expect(html).toContain('href="/app/settings/connected-apps?tool=gmail"');
    expect(html).toContain("Selestial is handling it");
    expect(html).toContain("Fixes you can make");
    expect(html).toContain("Make a booking page");
  });

  it("shows the Owner who made each fix, why, and what happened", () => {
    const html = renderToStaticMarkup(
      <FixHistory
        timezone="America/Chicago"
        rows={[
          { id: "f1", title: 'Try "Make a booking page" again', who: "Selestial Support", bySupport: true, via: "help", reason: "Booking page failed on a provider timeout", before: [{ label: "State", value: "Failed" }], after: [{ label: "State", value: "Queued again" }], result: "started", words: "Queued again.", at: AT, request: { id: "r1", reference: "S-ABC234" } },
        ]}
      />,
    );
    expect(html).toContain("Selestial Support");
    expect(html).toContain("Why: Booking page failed on a provider timeout");
    expect(html).toContain("request S-ABC234");
    expect(html).toContain("Before: State Failed");
  });

  it("an offered fix renders under the answer, and a confirmed one as a note", () => {
    data["supportAssistant:availability"] = { state: "on", accountTools: true, billingTools: true };
    data["supportAssistant:conversations"] = [];
    data["supportFixes:preview"] = ready;
    data["supportAssistant:conversation"] = {
      id: "request1",
      title: "Booking page",
      startedAt: AT,
      updatedAt: AT,
      escalated: null,
      writing: false,
      draft: null,
      messages: [
        { id: "m1", author: "person", body: "Why didn't my booking page get made?", at: AT, state: "done", cards: [], notice: null, feedback: null },
        { id: "m2", author: "assistant", body: "It failed. You can try it again from the card below.", at: AT, state: "done", cards: [{ kind: "fix", target, title: ready.title }], notice: null, feedback: null },
        { id: "m3", author: "system", body: 'Alex confirmed a fix: Try "Make a booking page" again. Queued again.', at: AT, state: "done", cards: [], notice: null, feedback: null },
      ],
    };
    const html = renderToStaticMarkup(<AssistantAnswers companyId={companyId} conversationId={"request1" as Id<"supportRequests">} onConversation={() => undefined} onAskTeam={() => undefined} onOpenRequest={() => undefined} />);
    expect(html).toContain("nothing changes until you confirm");
    expect(html).toContain("Alex confirmed a fix");
    // The note isn't labelled as the assistant's answer.
    expect(html.match(/Answer from the support assistant/g)).toHaveLength(1);
  });
});

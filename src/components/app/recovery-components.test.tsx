/**
 * Section 26: the shared customer-facing recovery components. Each shows only what the system knows: the form's own
 * save state, a real interruption, tasks really done and really waiting, the server's health notice, recorded steps.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("convex/react", () => ({ useConvexConnectionState: () => ({ isWebSocketConnected: true, hasInflightRequests: false }) }));

const { SaveIndicator, saveLook, SAVE_WORDS } = await import("./save-indicator");
const { ReconnectingNotice, CONNECTION_WORDS } = await import("./connection-notice");
const { PartialCompletion, partialOf } = await import("./partial-completion");
const { IntegrationRecoveryCard } = await import("./integration-recovery");
const { OperationProgress } = await import("./operation-progress");

const waiting = { words: "Connect Gmail so Recruiter can watch the inbox.", action: { label: "Connect Gmail", href: "/app/integrations?open=gmail" } };

describe("the save indicator", () => {
  it("says one of four things, and waits for the connection instead of claiming to save while offline", () => {
    expect(saveLook("saving", true).words).toBe("Saving…");
    expect(saveLook("saved", true).words).toBe("Saved");
    expect(saveLook("attention", true).words).toBe("Changes need attention");
    expect(saveLook("unsaved", true).words).toBe(SAVE_WORDS.unsaved);
    expect(saveLook("saving", false).words).toBe("Waiting for connection");
    expect(saveLook("unsaved", false).words).toBe("Waiting for connection");
    // A saved form stays saved offline, and a problem stays a problem.
    expect(saveLook("saved", false).words).toBe("Saved");
    expect(saveLook("attention", false).words).toBe("Changes need attention");
  });

  it("is announced politely, keeps the form's own saved words, and gives the reason for attention", () => {
    expect(renderToStaticMarkup(<SaveIndicator state="saved" saved="Draft saved 2:14 PM" />)).toMatch(/role="status"[^>]*aria-live="polite"[\s\S]*Draft saved 2:14 PM/);
    expect(renderToStaticMarkup(<SaveIndicator state="attention" detail="a newer version exists" />)).toContain("Changes need attention: a newer version exists");
    expect(renderToStaticMarkup(<SaveIndicator state="saving" detail="ignored while saving" />)).not.toContain("ignored");
  });
});

describe("the connection notice", () => {
  it("says it is reconnecting, and warns against submitting twice only while a request is on its way", () => {
    const calm = renderToStaticMarkup(<ReconnectingNotice pending={false} />);
    expect(calm).toContain(CONNECTION_WORDS.title);
    expect(calm).toContain("We&#x27;ll continue once you&#x27;re back online.");
    expect(calm).not.toContain("submitting again");
    expect(renderToStaticMarkup(<ReconnectingNotice pending />)).toContain("wait before submitting again");
  });
});

describe("the partial completion card", () => {
  it("counts tasks really done against those that will run, and names the one thing still waiting", () => {
    const tasks = [
      { state: "completed", agentName: "Recruiter" },
      { state: "ready_for_review", agentName: "Recruiter" },
      { state: "completed", agentName: "Sales" },
      { state: "waiting_connection", agentName: "Recruiter", blocker: waiting },
      { state: "unavailable", agentName: "Dispatch" },
    ];
    expect(partialOf(tasks)).toEqual({ done: 3, total: 4, summary: "Recruiter and Sales finished their tasks.", next: waiting.words, action: waiting.action });
    const html = renderToStaticMarkup(<PartialCompletion tasks={tasks} />);
    expect(html).toContain("3 of 4");
    expect(html).toContain("tasks completed");
    expect(html).toContain('href="/app/integrations?open=gmail"');
  });

  it("shows nothing unless something is done and something is waiting with a way forward", () => {
    expect(partialOf([{ state: "completed", agentName: "Sales" }])).toBeNull();
    expect(partialOf([{ state: "waiting_connection", agentName: "Sales", blocker: waiting }])).toBeNull();
    expect(partialOf([{ state: "completed", agentName: "Sales" }, { state: "failed", agentName: "Sales" }])).toBeNull();
    expect(renderToStaticMarkup(<PartialCompletion tasks={[{ state: "working", agentName: "Sales" }]} />)).toBe("");
  });
});

describe("the integration recovery card", () => {
  it("has the provider's mark, where it stands, why, what is paused, and the action", () => {
    const html = renderToStaticMarkup(
      <IntegrationRecoveryCard id="gmail" name="Gmail" status="Gmail needs reconnecting" explanation="Recruiter can still accept applications." affected="Inbox monitoring" action={<button type="button">Reconnect</button>} />,
    );
    expect(html).toContain('data-integration-mark="gmail"');
    expect(html).toContain("Gmail needs reconnecting");
    expect(html).toContain("Recruiter can still accept applications.");
    expect(html).toMatch(/Paused:<\/span> Inbox monitoring/);
    expect(html).toContain("Reconnect</button>");
  });
});

describe("operation progress", () => {
  it("lists only recorded steps, says how each went for a screen reader, and never shows a percentage", () => {
    const html = renderToStaticMarkup(
      <OperationProgress
        steps={[
          { at: 1, words: "Read 12 applicants", kind: "done" },
          { at: 2, words: "Waiting for Gmail", kind: "waiting" },
        ]}
        when={() => "just now"}
      />,
    );
    expect(html).toContain('aria-label="Steps taken"');
    expect(html).toContain("Done: </span>Read 12 applicants");
    expect(html).toContain("Waiting: </span>Waiting for Gmail");
    expect(html).not.toMatch(/\d+%/);
    expect(renderToStaticMarkup(<OperationProgress steps={[]} when={() => ""} />)).toBe("");
  });
});

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type { DeskItem } from "../../../../convex/lib/deskPreview";
import type { Decision } from "../../../../convex/overview";
import { DeskCard } from "./desk";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }), usePathname: () => "/app/approvals" }));

const NOW = Date.UTC(2026, 11, 28, 16);
const HOUR = 3_600_000;
const decision = (shows: DeskItem | null, over: Partial<Decision> = {}) =>
  ({ ref: { kind: "approval", id: "a1" }, agent: "sales", agentName: "Sales", department: "Growth", title: "Reply to Maria", situation: "Maria asked this morning.", recommended: "Reply to Maria", authorizes: "Sending this text once.", ifWaiting: "Nothing is sent.", deadline: NOW + 2 * HOUR, context: [], objective: null, canDecide: true, carriesOut: true, run: [], reasons: { skip: [{ code: "not_now", label: "Not now" }], change: [] }, oneByOne: false, shows, ...over }) as unknown as Decision;
const draw = (item: Decision, { next = true, filled = true } = {}) =>
  renderToStaticMarkup(<DeskCard decision={item} next={next} filled={filled} now={NOW} timezone="America/Chicago" onApprove={() => undefined} onSkip={async () => undefined} onOpen={() => undefined} selected={false} onSelect={() => undefined} />);
const words = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");

describe("a decision on the desk", () => {
  it("shows the text itself, the question it answers, and what a yes does; the agent is a name tag", () => {
    const html = draw(decision({ kind: "message", channel: "text", to: "Maria Reyes", subject: null, body: "Yes, we do. It’s $35 extra.", asked: "Do you do inside the fridge?" }));
    for (const part of ["Maria Reyes", "Text message", "Do you do inside the fridge?", "Yes, we do. It’s $35 extra.", "A yes means: Sending this text once.", "Hold to send", "Change it", "Skip", "Why Sales asks", "Maria asked this morning.", "If you wait: Nothing is sent."]) expect(words(html), part).toContain(part);
    expect(html).not.toMatch(/agents\/bust/);
  });

  it("shows each other thing with its own facts", () => {
    const cases: [DeskItem, string[]][] = [
      [{ kind: "price", who: "Erin Lane", what: "First visit", totalCents: 16500, wasCents: 18500, per: null }, ["Erin Lane", "$185", "$165", "Hold to approve"]],
      [{ kind: "visit", cleaner: "Priya Shah", customer: "Hannah Morales", service: "Deep clean", startsAt: NOW, endsAt: NOW + 3 * HOUR, payCents: 7500, answerMinutes: 120 }, ["10:00 AM", "Priya Shah", "until 1:00 PM", "$75", "Has 2 hours to answer."]],
      [{ kind: "interview", who: "Dana Cole", times: [NOW + 24 * HOUR] }, ["Dana Cole", "10:00 AM", "Hold to invite"]],
      [{ kind: "interview", who: "Dana Cole", times: [] }, ["No open interview times right now."]],
      [{ kind: "offer", who: "Jordan Ellis", role: "Cleaner", pay: "$25.00 an hour", engagement: "contractor" }, ["Offer for Jordan Ellis", "$25.00 an hour", "independent contractor"]],
      [{ kind: "person", who: "Theo James", line: "Weekday mornings" }, ["Theo James", "Weekday mornings"]],
    ];
    for (const [item, parts] of cases) for (const part of parts) expect(words(draw(decision(item))), `${item.kind}: ${part}`).toContain(part);
  });

  it("falls back to the agent's own words, and to its default on what a yes does", () => {
    const text = words(draw(decision(null, { title: "Move Friday’s clean", authorizes: null, ifWaiting: null, context: [{ label: "Client", value: "Dana", ref: null }] })));
    for (const part of ["Move Friday’s clean", "Client", "Dana", "Sales carries out exactly this, and nothing else.", "It is never treated as approved.", "Hold to approve"]) expect(text, part).toContain(part);
  });

  it("a task handed to a person asks them to decide, with no approving, skipping or selecting", () => {
    const html = draw(decision(null, { ref: { kind: "task", id: "t1" } as never, reasons: null, recommended: null, authorizes: null }));
    expect(words(html)).toContain("Decide");
    expect(words(html)).toContain("Maria asked this morning.");
    expect(html).not.toMatch(/Hold to|>Skip<|checkbox/);
  });

  it("outlines the next decision and fills its button; every other is the same held press without the fill", () => {
    const [next, other] = [draw(decision(null)), draw(decision(null), { next: false, filled: false })];
    expect(next).toContain('aria-current="true"');
    expect(next).toContain("ui-btn-primary");
    expect(other).not.toMatch(/aria-current|ui-btn-primary/);
    expect(words(other)).toContain("Hold to approve");
    expect(other).toContain('title="Press and hold"');
  });

  it("keeps customer text as text", () => {
    expect(draw(decision({ kind: "message", channel: "text", to: "X", subject: null, body: "<img src=x onerror=alert(1)>", asked: null }))).not.toContain("<img src=x");
  });
});

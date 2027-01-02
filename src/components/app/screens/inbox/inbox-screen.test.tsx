import { writeFileSync } from "node:fs";

import { getFunctionName } from "convex/server";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { CompanyProvider } from "@/components/app/company";

const data: Record<string, unknown> = {};
let search = "c=s1";
vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => (args === "skip" ? undefined : data[getFunctionName(ref)]),
  useMutation: () => async () => undefined,
  useConvex: () => ({ query: async () => null }),
}));
// The screen's clock, fixed to the fixtures' time (the real one reads 0 while rendering on a server).
vi.mock("@/components/app/use-now", () => ({ useNow: () => Date.UTC(2026, 10, 22, 15, 0) }));
vi.mock("next/navigation", () => ({ usePathname: () => "/app/inbox", useRouter: () => ({ replace: () => undefined, push: () => undefined }), useSearchParams: () => new URLSearchParams(search) }));

const { ConversationsScreen } = await import("../inbox");
const { rowReason, visibleRows } = await import("./list");
const { shortAgo, snoozeChoices, waited, phone, initials } = await import("./shared");

const T = Date.UTC(2026, 10, 22, 15, 0);
const html = (node: React.ReactNode, role: "owner" | "office" = "owner") => renderToStaticMarkup(<CompanyProvider company={{ companyId: "c" as never, name: "Alpha Cleaning", timezone: "America/Chicago", role }}>{node}</CompanyProvider>);
function keep(name: string, markup: string) {
  const out = process.env.VISUAL_OUT;
  if (out) writeFileSync(`${out}/${name}.html`, markup);
}

const VIEWS = (["needs_you", "mine", "agents", "review", "external", "snoozed", "done", "opted_out", "all"] as const).map((view) => ({ view, label: { needs_you: "Needs you", mine: "Mine", agents: "Agents handling", review: "Needs review", external: "Answered in Quo", snoozed: "Snoozed", done: "Done", opted_out: "Opted out", all: "All open" }[view] }));

function row(over: Record<string, unknown>) {
  return { conversationId: "s0", address: "+15125550000", name: "Someone", known: true, kinds: ["customer"], provider: "native", channel: "sms", owner: "agents", ownerWords: "Agents", ownerIsMe: false, agentsPaused: false, preview: { direction: "in", text: "Hello", at: T }, lastAt: T, unread: false, waitingSince: null, snoozedUntil: null, done: false, optedOut: false, drafts: 0, mentionsMe: false, views: ["all"], here: [], blocked: null, ...over };
}

const overview = {
  me: "m1",
  myName: "Owner A",
  company: "Alpha Cleaning",
  canManage: true,
  team: [
    { id: "m1", name: "Owner A" },
    { id: "m2", name: "Dana Cruz" },
  ],
  views: VIEWS,
  counts: { needs_you: 2, mine: 0, agents: 1, review: 0, external: 1, snoozed: 0, done: 0, opted_out: 1, all: 3 },
  rows: [
    row({ conversationId: "s1", address: "+15125557777", name: "Maria Lopez", unread: true, waitingSince: T - 40 * 60_000, drafts: 1, views: ["needs_you", "agents", "all"], here: [{ name: "Dana Cruz", typing: false }], preview: { direction: "in", text: "Can you come at 10 instead?", at: T } }),
    row({ conversationId: "s2", address: "+15125553333", name: "Rosa Diaz", kinds: ["cleaner"], provider: "quo", owner: "external", ownerWords: "Someone in the Quo app", mentionsMe: true, views: ["needs_you", "external", "all"], preview: { direction: "out", text: "See you Tuesday", at: T - 3600_000, failed: true } }),
    row({ conversationId: "s3", address: "+15125554444", name: "+15125554444", known: false, kinds: [], optedOut: true, views: ["opted_out"], preview: { direction: "in", text: "STOP", at: T - 86400_000 } }),
  ],
  replies: [{ id: "r1", title: "Running late", body: "Hi {first}, we're running about 15 minutes late.", mine: true }],
  ai: { available: true, why: null },
};

const thread = {
  conversationId: "s1",
  address: "+15125557777",
  name: "Maria Lopez",
  firstName: "Maria",
  people: [{ kind: "customer", id: "k1", name: "Maria Lopez" }],
  provider: "native",
  sender: "+15125551000",
  channel: "sms",
  owner: { kind: "agents" },
  ownerWords: "Agents",
  ownerReason: "New conversations are answered by the agents.",
  agentsPaused: false,
  snoozedUntil: null,
  doneAt: null,
  optedOut: false,
  blocked: null,
  items: [
    { kind: "text", id: "o1", direction: "out", at: T - 2 * 3600_000, body: "Your cleaning is confirmed for Tuesday at 9:00 AM.", by: "Dispatch", byKind: "agent", mine: false, status: { key: "delivered", label: "Delivered", tone: "good" }, problem: null, retry: false, card: { kind: "visit", label: "Visit", title: "Tue, Nov 24 · 9:00 AM", detail: "Standard clean · Ana", state: "Confirmed", tone: "good", open: { label: "Open the visit", path: "/app/schedule/j1" }, fallback: "Your cleaning is confirmed." }, photos: [] },
    { kind: "text", id: "i1", direction: "in", at: T - 3600_000, body: "Can you come at 10 instead?", by: null, byKind: null, mine: false, status: null, problem: null, retry: false, card: null, photos: [{ id: "p1", url: "https://files.example.test/p1.jpg", state: "stored", reason: null }, { id: "p2", url: null, state: "refused", reason: "Only photos are kept from texts." }] },
    { kind: "note", id: "n1", at: T - 50 * 60_000, body: "@Dana can we move Ana to 10?", by: "You", mine: true, mentions: ["Dana Cruz"] },
    { kind: "text", id: "o2", direction: "out", at: T - 40 * 60_000, body: "Checking with Ana now!", by: "You", byKind: "member", mine: true, status: { key: "failed", label: "Failed", tone: "bad" }, problem: "The carrier refused the text.", retry: true, card: null, photos: [] },
  ],
  drafts: [{ approvalId: "a1", agent: "Dispatch", summary: "Move the visit to 10:00 AM", body: "Yes! Ana can be there at 10:00 AM Tuesday.", at: T - 30 * 60_000, segments: 1 }],
  here: [{ name: "Dana Cruz", typing: true }],
  assists: [{ id: "x1", kind: "summary", label: "Summarize the conversation", state: "done", text: "Maria asked to move Tuesday's visit to 10:00 AM.", problem: null, at: T - 60_000 }],
  assistSkips: false,
  context: [{ kind: "customer", id: "k1", name: "Maria Lopez", email: "maria@example.test", address: null, upcoming: { id: "j1", at: T + 2 * 86400_000, when: "Tue, Nov 24 · 9:00 AM – 11:00 AM", words: "Tuesday, November 24, between 9:00 AM and 11:00 AM", title: "Standard clean" }, last: null, owedCents: 12_500, since: "Aug 26, 2026", open: "/app/clients/k1", relationship: "active", quote: { id: "q1", state: "Sent", tone: "info", total: "$180", first: "$320", expires: "Tue, Dec 1" }, booking: null, offers: null, stage: null }],
  timezone: "America/Chicago",
  readAt: T - 2 * 3600_000,
  me: "m1",
  canDecide: true,
  photos: { allowed: true, words: "a JPEG, PNG or GIF up to 1 MB" },
  pricePerSegment: 500,
  pricePerPhoto: 500,
};

describe("Inbox screen", () => {
  it("shows the queue with its count, the list with what each conversation waits for, and one conversation in full", () => {
    data["inbox:overview"] = overview;
    data["inbox:thread"] = thread;
    search = "c=s1";
    const page = html(<ConversationsScreen />);
    keep("inbox", page);
    for (const text of [
      // the heading's count, the queue and the list
      "2 people are waiting for you.",
      "View: Needs you, 2 conversations. Choose another view",
      "Maria Lopez",
      // each row leads with one reason, in order; everything else is in its spoken description
      "Draft to OK",
      "unread, an agent draft to OK, waiting 40 min, answered by Agents, Dana Cruz has it open",
      "Not delivered:",
      "last text not delivered, you were mentioned, answered by Quo",
      // the conversation
      "Dispatch agent",
      "Delivered",
      "Tue, Nov 24 · 9:00 AM",
      "Open the visit",
      "Photo they sent",
      "Only photos are kept from texts.",
      "Note from You · only your team sees this",
      "Failed",
      "The carrier refused the text.",
      "Send again",
      "Dispatch wrote this. Send it?",
      "Waiting for OK",
      "1 segment · about",
      "Send it",
      "Change it",
      "Skip",
      "Dana Cruz is writing a reply",
      "Maria asked to move Tuesday",
      "Dana Cruz is here",
      // the composer
      "Text Maria…",
      "Saved replies",
      "Writing help",
      "Attach a photo",
      "Internal note",
      "Sending takes this conversation for you",
      // details
      "Answered by Agents",
      "Answered by: Agents",
      "Open client",
      "Balance due",
      // record facts, already in words on the company's clock
      // the visit's day and time on their own lines in the narrow column
      "Tue, Nov 24\n9:00 AM – 11:00 AM",
      "$180 a visit, first visit $320",
      "Sent · good until Tue, Dec 1",
      // the next visit's time can go into a reply in one click
      "Put the next visit&#x27;s time in the reply: Tuesday, November 24, between 9:00 AM and 11:00 AM",
      "Take over conversation",
      "Pause agent replies",
      "Assign to",
      "$125.00",
      "Next visit",
      "RCS (rich messages with read receipts) will be used here once it is turned on",
      "Keyboard shortcuts",
    ])
      expect(page, text).toContain(text);
    // A @name in a note is highlighted when it names a teammate.
    expect(page).toMatch(/<mark[^>]*>@Dana<\/mark>/);
    // The phone's view opens the conversation, not the list, when one is in the address.
    expect(page).toMatch(/aria-label="Conversations" class="[^"]*\bhidden\b/);
    // The row's single reason: the draft to OK, not "Waiting" and "@ you" as well.
    expect(page).not.toContain(">Waiting 40 min<");
    expect(page).not.toContain(">@ you<");
    // Message text is the body size (type-body, 15/22) at every width, with the time inside the bubble.
    expect(page).toMatch(/data-bubble="in"[^>]*>[\s\S]*?type-body/);
    expect(page).not.toMatch(/leading-snug[^"]*sm:text-sm/);
    expect(page).not.toContain("text-[15px]");
    // The heading sits in the list pane: the name, Texts or Email, the verified count.
    expect(page).toMatch(/aria-label="Conversations"[\s\S]*<h1[^>]*>Inbox<\/h1>[\s\S]*role="tablist"/);
    // A person's reply, an automated one and a note are drawn apart; notes are marked private.
    expect(page).toContain('data-bubble="human"');
    expect(page).toContain('data-bubble="automated"');
    expect(page).toContain('data-bubble="in"');
    expect(page).toContain("data-note");
    // The visit card leads with its day and time, its state beside it, then its one link.
    expect(page).toMatch(/data-card-kind="visit"[\s\S]*Tue, Nov 24 · 9:00 AM[\s\S]*Confirmed[\s\S]*Open the visit/);
    // No column of views takes width from the conversation; the frame's tracks are fixed from 68rem on.
    expect(page).not.toContain("@[84rem]/main:grid-cols");
    expect(page).toContain("@[68rem]/main:grid-cols-[clamp(17.5rem,25cqi,21rem)_minmax(0,1fr)_clamp(16.25rem,23cqi,20rem)]");
  });

  it("on a phone with no conversation chosen, the list shows and the thread waits", () => {
    data["inbox:overview"] = overview;
    data["inbox:thread"] = thread;
    search = "";
    const page = html(<ConversationsScreen />);
    keep("inbox-list", page);
    expect(page).toMatch(/aria-label="Conversation" class="[^"]*\bhidden\b/);
    expect(page).not.toMatch(/aria-label="Conversations" class="[^"]*\bhidden\b/);
  });

  it("a teammate who isn't a Manager sees drafts waiting but can't decide them; opted-out and closed states say what happens", () => {
    data["inbox:overview"] = { ...overview, canManage: false };
    data["inbox:thread"] = { ...thread, canDecide: false, optedOut: true, doneAt: T, owner: { kind: "external" }, ownerWords: "Someone in the Quo app", provider: "quo", photos: { allowed: false, words: "Photos can be sent only from your Selestial number." }, pricePerSegment: null };
    search = "c=s1";
    const page = html(<ConversationsScreen />, "office");
    for (const text of ["Waiting for an Owner or Manager to OK it.", "They texted STOP", "Marked done. A new text from them opens it again.", "Reopen", "Photos can be sent only from your Selestial number.", "Return to agent"]) expect(page, text).toContain(text);
    expect(page).not.toContain("Send it");
    expect(page).not.toContain("Assign to a teammate");
  });

  it("an Inbox with no conversations says how to start", () => {
    data["inbox:overview"] = { ...overview, rows: [], counts: Object.fromEntries(VIEWS.map((v) => [v.view, 0])) };
    const page = html(<ConversationsScreen />);
    expect(page).toContain("No text conversations yet.");
    expect(page).toContain("Set up texting in Connected apps");
  });
});

describe("Inbox helpers", () => {
  it("a row leads with one reason, in a fixed order: can't send, not delivered, draft, mention, waiting", () => {
    const base = overview.rows[0] as unknown as Parameters<typeof rowReason>[0];
    const at = (over: Record<string, unknown>) => rowReason({ ...base, waitingSince: null, drafts: 0, mentionsMe: false, optedOut: false, blocked: null, preview: { direction: "in", text: "Hi", at: T }, ...over } as never, T)?.label ?? null;
    expect(at({ optedOut: true, blocked: "No number", drafts: 1, mentionsMe: true, waitingSince: T - 60_000 })).toBe("Opted out");
    expect(at({ blocked: "No number", drafts: 1 })).toBe("Can’t send");
    expect(at({ preview: { direction: "out", text: "x", at: T, failed: true }, drafts: 1 })).toBe("Not delivered");
    expect(at({ drafts: 2, mentionsMe: true })).toBe("2 drafts to OK");
    expect(at({ mentionsMe: true, waitingSince: T - 60_000 })).toBe("@ you");
    expect(at({ waitingSince: T - 40 * 60_000 })).toBe("Waiting 40 min");
    expect(at({ waitingSince: T - 40 * 60_000, done: true })).toBeNull();
    expect(at({})).toBeNull();
  });

  const rows = overview.rows as unknown as Parameters<typeof visibleRows>[0];
  it("a view shows its own rows; search looks across every view", () => {
    // Needs you: the longest wait first.
    expect(visibleRows(rows, "needs_you", "").map((r) => r.conversationId)).toEqual(["s1", "s2"]);
    expect(visibleRows(rows, "opted_out", "").map((r) => r.conversationId)).toEqual(["s3"]);
    expect(visibleRows(rows, "needs_you", "rosa").map((r) => r.conversationId)).toEqual(["s2"]);
    expect(visibleRows(rows, "mine", "555-4444").map((r) => r.conversationId)).toEqual(["s3"]);
    expect(visibleRows(rows, "mine", "tuesday").map((r) => r.conversationId)).toEqual(["s2"]);
  });

  it("times read the way a phone shows them", () => {
    expect(shortAgo(T - 20_000, T)).toBe("now");
    expect(shortAgo(T - 7 * 60_000, T)).toBe("7m");
    expect(waited(T - 3 * 3600_000, T)).toBe("3 h");
    expect(waited(T - 2 * 86400_000, T)).toBe("2 days");
    expect(phone("+15125557777")).toBe("(512) 555-7777");
    expect(phone("+447700900123")).toBe("+447700900123");
    expect(initials("Maria de la Lopez")).toBe("ML");
    expect(initials("+15125550000")).toBe("#");
  });

  it("snooze choices are all in the future, in order, and within the 60-day limit", () => {
    const choices = snoozeChoices(T);
    expect(choices).toHaveLength(4);
    for (const [i, c] of choices.entries()) {
      expect(c.until).toBeGreaterThan(T + 60_000);
      expect(c.until).toBeLessThan(T + 60 * 86400_000);
      if (i > 0) expect(c.until).toBeGreaterThanOrEqual(choices[i - 1]!.until);
    }
  });
});

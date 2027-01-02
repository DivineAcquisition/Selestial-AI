/**
 * @vitest-environment edge-runtime
 *
 * What a customer reads in a text: the company's public name (never its account name, another company's or
 * Selestial's), their own first name when somebody told us it, and no merge field, phone number or address in its
 * place. Two companies text through two Quo accounts at once, both stand-ins (tests/fakeQuo.ts): nothing is sent.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fakeQuo, QUO_NUMBER, QUO_SECOND } from "../tests/fakeQuo";
import { company, start, type T } from "../tests/harness";
import { flush, homeSpec, publish } from "../tests/salesHarness";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { textFor } from "./lib/finance/templates";
import { greetingName, knownFirstName } from "./lib/greeting";
import { firstFeedbackMessage } from "./lib/retention/messages";
import { followUpWords, offerWords } from "./lib/retention/returnOfferRule";
import { acceptWording, bookingConfirmedMessage, quoteMessage, serviceQuestion, type Voice } from "./lib/sales/words";
import { compose, MESSAGE_SPECS } from "./lib/workflows/messageDesign";

const OWNER_PHONE = "+16175559999";
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

// The first test of a run also loads every server function, which takes seconds on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

describe("who a message greets", () => {
  it.each([
    ["Dana Whitfield", "Dana"],
    ["  José  Álvarez ", "José"],
    ["+16175550199", null],
    ["(617) 555-0199", null],
    ["Caller 617-555-0199", null],
    ["dana@example.com", null],
    ["{first_name}", null],
    ["{{name}}", null],
    ["Unknown", null],
    ["New lead", null],
    ["", null],
    [undefined, null],
  ])("%s is greeted as %s", (name, first) => {
    expect(knownFirstName(name)).toBe(first);
    expect(greetingName(name)).toBe(first ?? "there");
  });
});

/** One rendered example of every kind of customer text, for a known person and for a number nobody has named. */
const voice = (company: string, firstContact = false): Voice => ({ company, tone: "warm", signature: null, firstContact, channel: "sms" });
const producers: Record<string, (name: string, company: string) => string> = {
  "Sales: first question": (name, company) => serviceQuestion(name, voice(company, true), []),
  "Sales: quote": (name, company) => quoteMessage(name, voice(company, true), { service: "Standard clean", totalCents: 14000, per: "visit", estimate: false, validUntil: "Mar 12" }),
  "Sales: booked": (name, company) => bookingConfirmedMessage(name, voice(company, true), { service: "Standard clean", when: "Tuesday, March 2 at 9:00 AM", where: null }),
  "Workflow: quote reminder": (name, company) => compose({ mode: "exact", body: "Hi {first_name}, this is {company} about your {service} quote ({price}). It's open until {valid_until}: {link}" }, MESSAGE_SPECS.quote_reminder, { "{first_name}": knownFirstName(name), "{service}": "Standard clean", "{price}": "$140.00", "{valid_until}": "Mar 12", "{company}": company }).body,
  "Retention: first feedback": (name, company) => firstFeedbackMessage({ customerName: name, companyName: company }),
  "Retention: return offer": (name, company) => offerWords({ name, company, lastService: "Standard clean" }),
  "Retention: follow-up": (name, company) => followUpWords({ name, company }),
  "Revenue: invoice": (name, company) => textFor("invoice", { company, customer: name, invoice: { number: "INV-1", memo: undefined } as never, requestedCents: 3500, totalCents: 14000, restCents: 10500, deposit: true, dueWords: null, forWhat: null, now: 0, dueAt: null }),
};

describe("each kind of customer text", () => {
  it.each(Object.entries(producers))("%s names the company and the person, or greets naturally without a name", (_kind, write) => {
    const known = write("Dana Whitfield", "Alpha Cleaning");
    expect(known).toContain("Alpha Cleaning");
    if (/^Hi|^Hello/.test(known)) expect(known).toMatch(/^(Hi|Hello) Dana\b/);
    for (const name of ["+16175550199", "dana@example.com", "{first_name}"]) {
      const unknown = write(name, "Beta Bright");
      expect(unknown).toContain("Beta Bright");
      if (/^Hi|^Hello/.test(known)) expect(unknown).toMatch(/^(Hi|Hello) there\b/);
      expect(unknown).not.toContain(name);
      // The private link is filled in at the moment of sending; nothing else may still be waiting.
      expect(unknown.replaceAll("{link}", "")).not.toMatch(/[{}]|undefined|null|Alpha|Selestial/);
    }
  });

  it("keeps an AI rewording only when it still says which company is writing", () => {
    const draft = serviceQuestion("Dana", voice("Alpha Cleaning", true), []);
    expect(acceptWording(draft, "Hi Dana, this is your cleaning company's assistant. Which service would you like? Reply STOP to opt out.", "sms", "Alpha Cleaning")).toBeNull();
    const kept = "Hi Dana, Alpha Cleaning's assistant here. Which service would you like? Reply STOP to opt out.";
    expect(acceptWording(draft, kept, "sms", "Alpha Cleaning")).toBe(kept);
  });
});

describe("two companies texting through Quo", () => {
  const alphaQuo = () => fakeQuo({ key: "quo_alpha_key_0123456789" });
  const betaQuo = () => fakeQuo({ key: "quo_beta_key_00123456789" });
  let quos: Record<string, ReturnType<typeof fakeQuo>>;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.UTC(2027, 2, 2, 17, 0));
    vi.stubEnv("MAILBOX_TOKEN_KEY", btoa(String.fromCharCode(...new Uint8Array(32).map((_, i) => i + 7))));
    vi.stubEnv("CONVEX_SITE_URL", "https://deployment.convex.site.test");
    const a = alphaQuo();
    const b = betaQuo();
    quos = { [a.state.key]: a, [b.state.key]: b };
    vi.stubGlobal("fetch", (input: string | URL, init: RequestInit = {}) => quos[new Headers(init.headers).get("authorization") ?? ""]!.fetcher(input, init));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  async function connected(t: T, owner: string, account: string, displayName: string, handle: string, key: string, number: typeof QUO_NUMBER) {
    const quo = quos[key]!;
    const { as, companyId } = await company(t, owner, account);
    await t.run(async (ctx) => void (await ctx.db.insert("bookingSettings", { companyId, handle, profile: { displayName, brandColor: "#1f5fbf", accentColor: "#1f5fbf" }, scheduling: { mode: "capacity", noticeHours: 24, horizonDays: 45, slotMinutes: 60, holdMinutes: 15, defaultWindowMinutes: 60 }, paymentPolicies: [], agreements: [], revision: 1, updatedAt: Date.now() })));
    await as.mutation(api.quo.connect, { companyId, apiKey: key });
    await settle(t);
    await as.mutation(api.quo.selectNumbers, { companyId, numberIds: [number.id] });
    await settle(t);
    // What the Owner reads before pressing Send is what arrives on their phone.
    const shown = (await as.query(api.quo.connection, { companyId })) as { testPreview: string };
    await as.mutation(api.quo.sendTest, { companyId, to: OWNER_PHONE, fromNumberId: number.id, ownNumber: true });
    await settle(t);
    expect(quo.posts().at(-1)!.body).toMatchObject({ from: number.id, content: shown.testPreview });
    expect(shown.testPreview).toMatch(new RegExp(`^${displayName}`));
    expect(shown.testPreview).not.toContain("Holdings");
    const event = await quo.event("message.received", quo.incoming(number.id, OWNER_PHONE, "Got it"));
    await t.fetch(event.path, event.init);
    await settle(t);
    await as.mutation(api.quo.setAgents, { companyId, agents: ["dispatch", "sales"] });
    await as.mutation(api.quo.setUseForNew, { companyId, use: true });
    // Sales has something to sell, and asks before it sends.
    await publish(as, companyId, homeSpec());
    await t.run(async (ctx) => ctx.db.patch(companyId, { sales: { ...(await ctx.db.get(companyId))!.sales, firstBatchDecidedAt: Date.now() } }));
    await as.mutation(api.permissions.set, { companyId, action: "sales.reply_and_quote", level: "propose" });
    return { as, companyId, quo, number };
  }

  const drafts = (t: T, companyId: Id<"companies">) => t.run(async (ctx) => (await ctx.db.query("salesActions").collect()).filter((a) => a.companyId === companyId && a.body));
  async function text(t: T, c: Awaited<ReturnType<typeof connected>>, from: string, words: string) {
    const event = await c.quo.event("message.received", c.quo.incoming(c.number.id, from, words));
    expect((await t.fetch(event.path, event.init)).status).toBe(200);
    await flush(t);
  }

  it("answers each customer as their own company, delivers the approved words unchanged, and stops at STOP", async () => {
    const t = start();
    const a = await connected(t, "owner-a", "Alpha Cleaning Holdings LLC", "Alpha Cleaning", "alpha-clean", "quo_alpha_key_0123456789", QUO_NUMBER);
    const b = await connected(t, "owner-b", "Beta Holdings LLC", "Beta Bright", "beta-bright", "quo_beta_key_00123456789", QUO_SECOND);
    await text(t, a, "+16175550111", "Hi, how much to clean my house?");
    await text(t, b, "+16175550222", "Hi, how much to clean my house?");

    for (const [c, name, other, to] of [[a, "Alpha Cleaning", "Beta", "+16175550111"], [b, "Beta Bright", "Alpha", "+16175550222"]] as const) {
      const [draft] = await drafts(t, c.companyId);
      expect(draft, `${name} has a draft`).toBeTruthy();
      expect(draft!.body).toMatch(new RegExp(`^Hi there, this is ${name}'s assistant`));
      expect(draft!.body).toContain("Reply STOP");
      expect(draft!.body).not.toMatch(new RegExp(`${other}|Holdings|Selestial|[{}]|\\+1617`));
      // Nothing goes until a person says so; then exactly those words go, from that company's own number.
      expect(c.quo.posts().filter((p) => (p.body!.to as string[]).includes(to))).toHaveLength(0);
      const before = draft!.body!;
      await c.as.mutation(api.salesActions.decide, { companyId: c.companyId, actionId: draft!._id, decision: "send", body: before });
      await flush(t);
      const sent = c.quo.posts().filter((p) => (p.body!.to as string[]).includes(to));
      expect(sent).toHaveLength(1);
      expect(sent[0]!.body).toMatchObject({ from: c.number.id, to: [to], content: before });
    }
    expect(quos[a.quo.state.key]!.posts().some((p) => JSON.stringify(p.body).includes("Beta"))).toBe(false);

    // STOP is kept, and a person's approval can't get past it.
    await text(t, a, "+16175550111", "STOP");
    const posts = a.quo.posts().length;
    for (const row of (await drafts(t, a.companyId)).filter((r) => r.status === "awaiting_approval" || r.status === "prepared")) await a.as.mutation(api.salesActions.decide, { companyId: a.companyId, actionId: row._id, decision: "send", body: row.body! }).catch(() => undefined);
    await flush(t);
    expect(a.quo.posts().slice(posts).every((p) => !JSON.stringify(p.body).includes("assistant"))).toBe(true);
  }, 30_000);
});

/**
 * @vitest-environment edge-runtime
 *
 * Sales' part of a company's own workflows, through the real functions: a commercial proposal followed up at most
 * twice between 9 and 5 with the Owner's approval above $2,000, and a home quote. Email and texting are stand-ins.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AREA, HOUR, type T } from "../tests/harness";
import { agentSetup, agentTestEnv, flush, PROSPECT, publish } from "../tests/salesHarness";
import { studio } from "../tests/workflowHarness";
import { api } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { addSuppression } from "./lib/compliance/permissions";
import { mockOutbox } from "./lib/messaging/provider";
import { blankSpec, type Spec } from "./lib/services/spec";
import { atLocalMinute, startOfDate } from "./lib/time";
import { COMMERCIAL_FOLLOW_UP } from "./lib/workflows/custom/fixtures";
import { TEMPLATES } from "./lib/workflows/custom/templates";
import type { Definition } from "./lib/workflows/custom/types";
import { mockWriter } from "./lib/workflows/messageWriter";

const TZ = "America/Chicago";
const local = (date: string, hour: number, minute = 0) => atLocalMinute(startOfDate(date, TZ), hour * 60 + minute, TZ);
const OPS = "ops@northwind.example";
const quoteWorkflow = (() => {
  const template = TEMPLATES.find((row) => row.key === "follow_up_open_quote")!;
  if (template.status !== "ready") throw new Error("The template isn't ready.");
  return template.definition;
})();

function officeSpec(): Spec {
  return {
    ...blankSpec("commercial"),
    name: "Office cleaning",
    summary: "Nightly office cleaning.",
    included: [{ id: "trash", label: "Empty trash and recycling", section: "Every visit", requiresPhoto: false }],
    excluded: ["Window exteriors"],
    pricing: { method: "per_area", unit: "sq_ft", rateMillicents: 10_000, laborMinutesPer1000: 30, walkthroughAbove: 20_000 },
    modifiers: { ...blankSpec("commercial").modifiers, recurring: { enabled: true, options: [{ schedule: "every_7_days", discount: { kind: "percent", value: 0 } }] } },
  };
}

const later = async (t: T, ms: number) => {
  vi.advanceTimersByTime(ms);
  await flush(t);
};
/** Moves to a moment, letting everything due on the way run in order. */
const until = async (t: T, at: number) => {
  while (Date.now() < at) await later(t, Math.min(6 * HOUR, at - Date.now()));
  await flush(t);
};

async function setup() {
  const s = await agentSetup({ autonomous: true });
  const w = studio(s);
  await w.enable();
  const office = await publish(s.as, s.companyId, officeSpec());
  /** A commercial proposal, sent now, that comes to this much a month. */
  const propose = async (monthlyCents: number, allowed = true) => {
    const { as, companyId, t } = s;
    const customerId = await as.mutation(api.customers.create, { companyId, name: "Northwind Offices", kind: "commercial", email: OPS });
    if (allowed) await as.mutation(api.consent.record, { companyId, recipient: { kind: "customer", id: customerId }, channel: "email", category: "operational", status: "granted", source: "verbal", evidence: "Asked for the proposal by email." });
    const propertyId = await as.mutation(api.properties.create, { companyId, customerId, kind: "commercial", address: { line1: "1 Main St", city: "Austin", region: "TX", postalCode: AREA } });
    const draftId = await as.mutation(api.sales.startDraft, { companyId, mode: "proposal", segment: "commercial", customerId });
    const save = async () => (await as.query(api.sales.draft, { companyId, draftId })).draft;
    const draft = await save();
    await as.mutation(api.sales.saveDraft, { companyId, draftId, revision: draft.revision, body: { ...draft.body, proposal: { sites: [{ key: "s1", propertyId, label: "HQ", serviceKey: office, input: { area: 5000 }, cadence: { kind: "weekly", weekdays: [2] } }], terms: { invoiceFrequency: "monthly" } } } });
    const version = await as.mutation(api.proposals.saveVersion, { companyId, draftId, revision: (await save()).revision });
    // The amount the test is about, on the version that is sent.
    await price(version.proposalId, monthlyCents);
    const sent = await as.mutation(api.proposals.send, { companyId, proposalId: version.proposalId, version: version.version });
    await flush(t);
    return { proposalId: version.proposalId, customerId, token: sent.url!.split("/c/proposal/")[1]! };
  };
  const price = (proposalId: Id<"proposals">, monthlyCents: number) =>
    s.t.run(async (ctx) => {
      const row = (await ctx.db.query("proposalVersions").withIndex("by_proposal_version", (q) => q.eq("proposalId", proposalId)).order("desc").first())!;
      const content = row.content as { totals: { fixedMonthlyEstimateCents: number | null; initialCents: number }; sites: { priceCents: number | null }[] };
      await ctx.db.patch(row._id, { content: { ...content, totals: { ...content.totals, fixedMonthlyEstimateCents: monthlyCents, initialCents: 0 }, sites: content.sites.map((site) => ({ ...site, priceCents: Math.round(monthlyCents / 5) })) } });
    });
  const respond = async (token: string, kind: "accept" | "decline" | "changes") => {
    const page = (await s.t.query(api.proposals.publicView, { token }))!;
    await s.t.mutation(api.proposals.respond, { token, version: page.version, hash: page.hash, kind, name: "Jo Park", authorized: true, ...(kind === "changes" ? { note: "Can you do Thursdays?" } : {}) });
    await flush(s.t);
  };
  const approvals = async (): Promise<Doc<"approvals">[]> => s.t.run(async (ctx) => (await ctx.db.query("approvals").collect()).filter((row) => row.status === "pending" && row.proposal?.kind === "workflow_step"));
  const decide = async (id: Id<"approvals">, decision: "approved" | "skipped" = "approved") => {
    const out = await s.as.mutation(api.approvals.decide, { companyId: s.companyId, approvalId: id, decision });
    await flush(s.t);
    return out;
  };
  return { ...s, w, propose, price, respond, approvals, decide };
}

describe("Own workflows: follow up a commercial proposal", () => {
  let undo: () => void;
  beforeEach(() => {
    undo = agentTestEnv();
    // Monday, March 8, 2027, 2:00 PM in Chicago.
    vi.setSystemTime(local("2027-03-08", 14));
  });
  afterEach(() => {
    undo();
    mockWriter.answer = null;
  });

  it("follows up after 24 hours, at most twice, between 9 and 5, then gives a person the call", async () => {
    const s = await setup();
    await s.w.live("Commercial follow-up", COMMERCIAL_FOLLOW_UP);
    await s.propose(1_450_00);
    const [run] = await s.w.runs();
    expect(run, "a run").toBeTruthy();
    await until(s.t, local("2027-03-09", 13, 59));
    expect(await s.w.messages()).toHaveLength(0);
    await until(s.t, local("2027-03-09", 14, 5));
    expect(await s.w.messages(), (await s.w.story(run.id)).join("\n")).toHaveLength(1);
    await until(s.t, local("2027-03-31", 12));
    const sent = await s.w.messages();
    expect(sent.map((row) => [row.status, row.problem, row.refusal])).toEqual([[expect.stringMatching(/sent|delivered/), undefined, undefined], [expect.stringMatching(/sent|delivered/), undefined, undefined]]);
    for (const row of sent) {
      const hour = Number(new Intl.DateTimeFormat("en-US", { timeZone: TZ, hour: "numeric", hourCycle: "h23" }).format(row.sentAt ?? row.queuedAt));
      expect(hour).toBeGreaterThanOrEqual(9);
      expect(hour).toBeLessThan(17);
      // The proposal's own link, and never another price.
      expect(row.body).toMatch(/\/c\/proposal\/|\{link/);
      expect(row.body).not.toMatch(/discount|% off/i);
    }
    expect((await s.w.runs())[0].status).toBe("completed");
    const tasks = await s.t.run(async (ctx) => (await ctx.db.query("tasks").collect()).filter((row) => row.title.startsWith("Call about the proposal")));
    expect(tasks).toHaveLength(1);
  });

  it.each([
    [1_999_99, false],
    [2_000_00, false],
    [2_000_01, true],
  ])("at %i cents a month, asks the Owner first: %s", async (cents, asks) => {
    const s = await setup();
    await s.w.live("Commercial follow-up", COMMERCIAL_FOLLOW_UP);
    await s.propose(cents);
    await until(s.t, local("2027-03-09", 15));
    expect(await s.approvals()).toHaveLength(asks ? 1 : 0);
    expect((await s.w.messages()).length).toBe(asks ? 0 : 1);
  });

  it("sends what was approved, and asks again when the amount changed after the approval was asked for", async () => {
    const s = await setup();
    await s.w.live("Commercial follow-up", COMMERCIAL_FOLLOW_UP);
    const { proposalId } = await s.propose(2_500_00);
    await until(s.t, local("2027-03-09", 15));
    const [first] = await s.approvals();
    await s.price(proposalId, 3_100_00);
    await s.decide(first._id);
    expect(await s.w.messages()).toHaveLength(0);
    const [run] = await s.w.runs();
    expect((await s.w.story(run.id)).join("\n")).toMatch(/\$2,500.*\$3,100|changed/);
    await later(s.t, 60_000);
    const [second] = await s.approvals();
    expect(second._id).not.toBe(first._id);
    await s.decide(second._id);
    expect(await s.w.messages()).toHaveLength(1);
  });

  it("doesn't send when the Owner says no, and says who did", async () => {
    const s = await setup();
    await s.w.live("Commercial follow-up", COMMERCIAL_FOLLOW_UP);
    await s.propose(2_500_00);
    await until(s.t, local("2027-03-09", 15));
    await s.decide((await s.approvals())[0]._id, "skipped");
    expect(await s.w.messages()).toHaveLength(0);
    const [run] = await s.w.runs();
    expect((await s.w.story(run.id)).join("\n")).toContain("owner-a");
  });

  it("stops for good when they accept, even while an approval waits", async () => {
    const s = await setup();
    await s.w.live("Commercial follow-up", COMMERCIAL_FOLLOW_UP);
    const { token } = await s.propose(2_500_00);
    await until(s.t, local("2027-03-09", 15));
    const [approval] = await s.approvals();
    await s.respond(token, "accept");
    expect((await s.w.runs())[0]).toMatchObject({ status: "stopped", words: expect.stringContaining("accepted") });
    expect((await s.t.run((ctx) => ctx.db.get(approval._id)))!.status).toBe("expired");
    await until(s.t, local("2027-03-20", 12));
    expect(await s.w.messages()).toHaveLength(0);
  });

  it("stops when they ask for changes during a wait", async () => {
    const s = await setup();
    await s.w.live("Commercial follow-up", COMMERCIAL_FOLLOW_UP);
    const { token } = await s.propose(1_450_00);
    await until(s.t, local("2027-03-09", 15));
    expect(await s.w.messages()).toHaveLength(1);
    await s.respond(token, "changes");
    await until(s.t, local("2027-03-20", 12));
    expect(await s.w.messages()).toHaveLength(1);
    expect((await s.w.runs())[0].status).toBe("stopped");
  });

  it("stops when the proposal is withdrawn, or they unsubscribe", async () => {
    const s = await setup();
    await s.w.live("Commercial follow-up", COMMERCIAL_FOLLOW_UP);
    const { proposalId, customerId } = await s.propose(1_450_00);
    await s.t.run((ctx) => ctx.db.patch(proposalId, { status: "withdrawn" }));
    await until(s.t, local("2027-03-09", 15));
    expect(await s.w.messages()).toHaveLength(0);
    expect((await s.w.runs())[0]).toMatchObject({ status: "stopped", words: expect.stringContaining("no longer open") });

    await s.t.run((ctx) => ctx.db.patch(customerId, { email: "ops-old@northwind.example" }));
    const next = await s.propose(1_450_00);
    await s.t.run((ctx) => addSuppression(ctx, { companyId: s.companyId, channel: "email", address: OPS, scope: "all", reason: "unsubscribe", at: Date.now(), actor: { kind: "system" } }));
    await until(s.t, local("2027-03-11", 15));
    expect(await s.w.messages()).toHaveLength(0);
    const run = (await s.w.runs()).find((row) => row.status === "stopped" && row.words.includes("asked not to be contacted"));
    expect(run, JSON.stringify(await s.w.runs())).toBeTruthy();
    void next;
  });

  it("goes to a person, with the reason, when nobody recorded that they may be emailed", async () => {
    const s = await setup();
    await s.w.live("Commercial follow-up", COMMERCIAL_FOLLOW_UP);
    await s.propose(1_450_00, false);
    await until(s.t, local("2027-03-09", 15));
    const [run] = await s.w.runs();
    expect(run).toMatchObject({ status: "needs_person", words: expect.stringContaining("no recorded permission") });
    expect((await s.w.attention())[0]).toMatchObject({ kind: "decision", records: 1, next: { href: expect.stringContaining(run.id) } });
  });
});

describe("Own workflows: follow up a home quote", () => {
  let undo: () => void;
  beforeEach(() => {
    undo = agentTestEnv();
    vi.setSystemTime(local("2027-03-08", 14));
  });
  afterEach(() => {
    undo();
    mockWriter.answer = null;
    mockWriter.seen.length = 0;
  });
  const quoted = async (s: Awaited<ReturnType<typeof setup>>) => {
    await s.text(PROSPECT.phone, `House cleaning please, 3 bed 2 bath, ${AREA}`, `evt-q-${Date.now()}`);
    await flush(s.t);
    return (await s.opportunities()).at(-1)!;
  };
  const sentTexts = async (s: Awaited<ReturnType<typeof setup>>) => (await s.w.messages()).filter((row) => row.status === "sent" || row.status === "delivered");

  it("has the quote from the moment it is sent: Sales plans no reminder of its own", async () => {
    const s = await setup();
    await s.w.live("Quote follow-up", quoteWorkflow);
    await quoted(s);
    expect(await s.w.runs()).toHaveLength(1);
    expect((await s.followUps()).filter((row) => row.status === "scheduled" && row.purpose === "quote")).toHaveLength(0);
    await until(s.t, local("2027-03-24", 12));
    expect(await sentTexts(s)).toHaveLength(2);
    expect((await s.w.runs())[0].status).toBe("completed");
  });

  it("stops when a person takes the conversation over", async () => {
    const s = await setup();
    await s.w.live("Quote follow-up", quoteWorkflow);
    const opportunity = await quoted(s);
    await s.as.mutation(api.salesInquiries.takeOver, { companyId: s.companyId, opportunityId: opportunity._id });
    await flush(s.t);
    await until(s.t, local("2027-03-20", 12));
    expect(await sentTexts(s)).toHaveLength(0);
    expect((await s.w.runs())[0]).toMatchObject({ status: "stopped", words: expect.stringContaining("person took it over") });
  });

  it("stops the moment they reply, and Sales answers them", async () => {
    const s = await setup();
    await s.w.live("Quote follow-up", quoteWorkflow);
    await quoted(s);
    await until(s.t, local("2027-03-09", 9));
    await s.text(PROSPECT.phone, "Does that include inside the fridge?", "evt-reply");
    await flush(s.t);
    expect((await s.w.runs())[0]).toMatchObject({ status: "stopped", words: expect.stringContaining("replied") });
    await until(s.t, local("2027-03-20", 12));
    expect(await sentTexts(s)).toHaveLength(0);
  });

  it("sends the owner's exact words with the quote's facts, and AI's line only where the owner left room", async () => {
    const s = await setup();
    const wording = (message: object): Definition => ({ ...quoteWorkflow, steps: quoteWorkflow.steps.map((step) => (step.id === "first" ? { ...step, message } : step)) }) as Definition;
    await s.w.live("Quote follow-up", wording({ mode: "personalize", subject: "Your quote", body: "Hi {first_name}! Your {service} quote for {price} is open until {valid_until}. {personal_line} {link}", instructions: "One friendly sentence about their home." }));
    process.env.SALES_MODEL = "mock";
    mockWriter.answer = () => "Happy to help with the three bedrooms.";
    await quoted(s);
    await until(s.t, local("2027-03-09", 15));
    const [message] = await sentTexts(s);
    expect(message.body).toContain("Happy to help with the three bedrooms.");
    expect(message.body).toContain("$185");
    // What reached the phone has the real link and no field left unfilled.
    const texted = mockOutbox.at(-1)!.body;
    expect(texted).toMatch(/\/c\/quote\//);
    expect(texted).not.toMatch(/\{[a-z_]+\}/);
  });

  it("goes without AI's line when AI promises something it may not, and says so", async () => {
    const s = await setup();
    const design = { mode: "personalize" as const, subject: "Your quote", body: "Hi {first_name}! Your {service} quote for {price} is open until {valid_until}. {personal_line} {link}", instructions: "One friendly sentence." };
    await s.w.live("Quote follow-up", { ...quoteWorkflow, steps: quoteWorkflow.steps.map((step) => (step.id === "first" ? { ...step, message: design } : step)) } as Definition);
    process.env.SALES_MODEL = "mock";
    mockWriter.answer = () => "Book today and get 20% off for $99!";
    await quoted(s);
    await until(s.t, local("2027-03-09", 15));
    const [message] = await sentTexts(s);
    expect(message.body).not.toMatch(/20%|\$99/);
    const [run] = await s.w.runs();
    expect((await s.w.story(run.id)).join("\n")).toMatch(/without the personal line/);
  });

  it("holds a text for the workflow's hours", async () => {
    const s = await setup();
    await s.w.live("Quote follow-up", quoteWorkflow);
    vi.setSystemTime(local("2027-03-08", 19));
    await quoted(s);
    await until(s.t, local("2027-03-09", 23));
    expect(await sentTexts(s)).toHaveLength(0);
    await until(s.t, local("2027-03-10", 9, 5));
    expect(await sentTexts(s)).toHaveLength(1);
  });

  it("tells a person when a message can't be sent, instead of trying forever", async () => {
    const s = await setup();
    await s.w.live("Quote follow-up", quoteWorkflow);
    await quoted(s);
    delete process.env.MESSAGING_PROVIDER;
    delete process.env.EMAIL_PROVIDER;
    await until(s.t, local("2027-03-09", 16));
    const [run] = await s.w.runs();
    expect(run.status, (await s.w.story(run.id)).join("\n")).toBe("needs_person");
    expect((await s.w.attention()).map((row) => row.kind)).toContain("decision");
    process.env.MESSAGING_PROVIDER = "mock";
    process.env.EMAIL_PROVIDER = "mock";
    await s.as.mutation(api.workflowStudio.decide, { companyId: s.companyId, runId: run.id, choice: "retry" });
    await until(s.t, local("2027-03-09", 16, 30));
    expect(await sentTexts(s)).toHaveLength(1);
  });
});

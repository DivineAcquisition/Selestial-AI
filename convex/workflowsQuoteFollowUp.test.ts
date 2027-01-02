/**
 * @vitest-environment edge-runtime
 *
 * "Follow up a sent quote" through the real functions (docs/workflows/04-quote-follow-up.md): the owner's rule
 * "For homes, follow up the next business day, then once more after three days. Stop when they reply or book."
 * A fictional prospect gets a quote on Friday at 4 PM. Sales' own planner, due-time check and sender do the work;
 * the Test run's simulator (lib/workflows/quoteSim.ts) must tell the same story.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, AREA, person, refusal, staffWith, workflowsOffByDefault } from "../tests/harness";
import { agentSetup, agentTestEnv, flush, PROSPECT } from "../tests/salesHarness";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { atLocalMinute, startOfDate } from "./lib/time";
import type { MessageDesign } from "./lib/workflows/messageDesign";
import { mockWriter } from "./lib/workflows/messageWriter";
import type { QuoteFollowUpSettings } from "./lib/workflows/quoteWords";
import { simulateQuote, type QuoteScenario } from "./lib/workflows/quoteSim";

const TZ = "America/Chicago";
const local = (date: string, hour: number, minute = 0) => atLocalMinute(startOfDate(date, TZ), hour * 60 + minute, TZ);
const FRIDAY_4PM = local("2027-03-05", 16);
const MONDAY_9AM = local("2027-03-08", 9);
const THURSDAY_9AM = local("2027-03-11", 9);

const HOMES: QuoteFollowUpSettings = { kinds: ["residential"], steps: [{ wait: 1, unit: "business_days" }, { wait: 3, unit: "days" }] };
/** Sales' own words: the first reminder, one in the middle, and the last. */
const REMINDER = /Checking in on your|did you go with someone else|No worries if the timing isn't right/;

type S = Awaited<ReturnType<typeof agentSetup>>;

async function setup() {
  const s = await agentSetup({ autonomous: true });
  const staff = person("staff-ada");
  await staffWith(s.t, staff, []);
  const staffAs = s.t.withIdentity(staff);
  const enable = (enabled = true) => staffAs.mutation(api.workflows.setEnabled, { companyId: s.companyId, enabled });
  const view = () => s.as.query(api.workflowsSales.quoteFollowUp, { companyId: s.companyId });
  /** Saves, tests and publishes a draft as the Owner. */
  const publish = async (settings: QuoteFollowUpSettings) => {
    const current = await view();
    const { version } = await s.as.mutation(api.workflowsSales.saveDraft, { companyId: s.companyId, settings, expectedVersion: current.draft?.version ?? null });
    const run = await s.as.mutation(api.workflowsSales.testRun, { companyId: s.companyId, draftVersion: version });
    expect(run.passed, JSON.stringify(run.runs.filter((row) => !row.passed).map((row) => row.broken))).toBe(true);
    return (await s.as.mutation(api.workflowsSales.publish, { companyId: s.companyId, draftVersion: version })).revision;
  };
  const executions = () => s.t.run(async (ctx) => (await ctx.db.query("aiExecutions").collect()).filter((row) => row.task === "follow_up_draft"));
  /** Sends the reminder that is due now, as its wake-up would. */
  const due = async (followUpId: Id<"salesFollowUps">) => {
    await s.t.mutation(internal.salesFollowUps.due, { followUpId });
    await flush(s.t);
  };
  return { ...s, enable, view, publish, executions, due };
}

/** The owner's own words for every reminder: the price, service and date are the quote's, filled in by Sales. */
const OWN_WORDS: MessageDesign = { mode: "exact", subject: "About your {service} quote", body: "Hi {first_name}, your {service} quote for {price} is open until {valid_until}: {link} Reply here with any questions." };
/** The owner's template with one sentence AI writes. */
const PERSONAL: MessageDesign = { mode: "personalize", subject: "Your quote from {company}", body: "Hi {first_name}! Your {service} quote for {price} is open until {valid_until}. {personal_line} You can accept it here: {link}", instructions: "Say they can reply with any question about what's included." };

/** A prospect who has been sent a quote, by text, at the current time. */
async function quoted(s: S) {
  await s.text(PROSPECT.phone, `House cleaning please, 3 bed 2 bath, ${AREA}`, `evt-q-${Date.now()}`);
  await flush(s.t);
  return (await s.opportunities()).at(-1)!;
}

const scheduled = async (s: S) => (await s.followUps()).filter((row) => row.status === "scheduled");
const reminders = (s: S) => s.textsTo(PROSPECT.phone).filter((body) => REMINDER.test(body));

/** The same quote, as the Test run's simulator sees it. */
function simulated(settings: QuoteFollowUpSettings, sentAt: number, events: QuoteScenario["events"] = []) {
  return simulateQuote(settings, {
    key: "real",
    title: "real",
    timezone: TZ,
    voice: { company: "Alpha Cleaning", tone: "warm", signature: null, firstContact: false, channel: "sms" },
    customer: { name: "Maria Lopez", phone: PROSPECT.phone },
    kind: "residential",
    service: "Standard clean",
    totalCents: 18000,
    sentAt,
    validDays: 14,
    level: "execute",
    hours: [],
    playbookSteps: [{ wait: 48, unit: "hours" }, { wait: 120, unit: "hours" }],
    events,
    expect: ["with_person", "stopped"],
  });
}

describe("Workflows: follow up a sent quote, through Sales' own functions", () => {
  let undo: () => void;
  beforeEach(() => {
    undo = agentTestEnv();
  });
  afterEach(() => {
    undo();
    mockWriter.answer = null;
    mockWriter.seen.length = 0;
  });

  it("needs the staff switch to publish, and changes nothing for Sales until it is published", async () => {
    workflowsOffByDefault();
    const s = await setup();
    const view = await s.view();
    // What is live is read from Sales' Playbook: its quote timing, for every kind of work.
    expect(view.live).toMatchObject({ revision: 0, settings: { kinds: ["residential", "commercial", "short_term_rental"], steps: [{ wait: 24, unit: "hours" }, { wait: 72, unit: "hours" }, { wait: 144, unit: "hours" }] } });
    const { version } = await s.as.mutation(api.workflowsSales.saveDraft, { companyId: s.companyId, settings: HOMES, expectedVersion: null });
    await s.as.mutation(api.workflowsSales.testRun, { companyId: s.companyId, draftVersion: version });
    expect(await refusal(s.as.mutation(api.workflowsSales.publish, { companyId: s.companyId, draftVersion: version }))).toMatch(/aren't switched on/);
    vi.setSystemTime(FRIDAY_4PM);
    await quoted(s);
    // Drafted and tested, not published: the Playbook's 48 hours.
    const [first] = await scheduled(s);
    expect(first).toMatchObject({ purpose: "quote", attempt: 1 });
    expect(Math.abs(first.dueAt - (FRIDAY_4PM + 24 * 3_600_000))).toBeLessThan(60_000);
    expect(first.rule).toBeUndefined();
  });

  it("follows up the next business day, then three days later, then leaves it with a person, as the Test run says", async () => {
    const s = await setup();
    await s.enable();
    expect(await s.publish(HOMES)).toBe(1);
    vi.setSystemTime(FRIDAY_4PM);
    const sentAt = Date.now();
    const opportunity = await quoted(s);
    const sim = simulated(HOMES, sentAt);

    // Friday's quote: the first reminder is Monday at 9 AM, the company's opening time with no hours listed.
    const [first] = await scheduled(s);
    expect(first).toMatchObject({ purpose: "quote", attempt: 1, maxAttempts: 2, dueAt: MONDAY_9AM, rule: { revision: 1 } });
    expect(sim.trace.filter((entry) => entry.step === "remind").map((entry) => entry.at)).toEqual([MONDAY_9AM, THURSDAY_9AM]);

    // The screen says what is under way before anyone pauses, deletes or publishes over it.
    expect((await s.view()).inFlight).toMatchObject({ count: 1, more: false, words: "1 quote reminder is running under a published revision and will finish on it." });

    // A revision published now changes quotes sent from now on, not this one.
    await s.publish({ kinds: ["residential"], steps: [{ wait: 1, unit: "business_days" }] });

    vi.setSystemTime(MONDAY_9AM + 1000);
    await s.t.mutation(internal.salesFollowUps.due, { followUpId: first._id });
    // The wake-up firing twice sends it once.
    await s.t.mutation(internal.salesFollowUps.due, { followUpId: first._id });
    await flush(s.t);
    expect(reminders(s)).toHaveLength(1);
    const [second] = await scheduled(s);
    expect(second).toMatchObject({ attempt: 2, maxAttempts: 2, rule: { revision: 1 } });
    // Three days after Monday's reminder went (it went a moment after 9 AM).
    expect(Math.abs(second.dueAt - THURSDAY_9AM)).toBeLessThan(60_000);

    vi.setSystemTime(second.dueAt + 1000);
    await s.t.mutation(internal.salesFollowUps.due, { followUpId: second._id });
    await flush(s.t);
    expect(reminders(s)).toHaveLength(2);
    expect(await scheduled(s)).toHaveLength(0);
    expect((await s.view()).inFlight.count).toBe(0);
    expect((await s.opportunity(opportunity._id)).card.nextAction).toMatchObject({ by: "owner" });
    expect(sim.outcome.kind).toBe("with_person");
  });

  it("lists the waiting reminder on All workflows, where a person cancels it, and Sales sends nothing", async () => {
    const s = await setup();
    await s.enable();
    await s.publish(HOMES);
    vi.setSystemTime(FRIDAY_4PM);
    const opportunity = await quoted(s);
    const [first] = await scheduled(s);
    const overview = () => s.as.query(api.workflowsActivity.overview, { companyId: s.companyId });
    const quote = async () => (await overview()).workflows.find((row) => row.name === "quote_follow_up")!;
    expect((await overview()).workflows.map((row) => row.name)).toEqual(["callout_cover", "quote_follow_up", "application_reminders", "complaint_handling", "return_offers"]);
    expect((await quote()).running).toEqual([expect.objectContaining({ kind: "quote_reminder", id: first._id, record: opportunity._id, when: MONDAY_9AM, revision: 1, next: "Quote reminder 1 of 2." })]);

    // Cancelling is Sales' own cancel, checked by Sales: the reminder is gone and the deal waits on a person.
    await s.as.mutation(api.salesFollowUps.cancel, { companyId: s.companyId, followUpId: first._id, note: "Calling them myself." });
    expect((await quote()).running).toEqual([]);
    expect((await quote()).inFlight.count).toBe(0);
    vi.setSystemTime(MONDAY_9AM + 1000);
    await s.t.mutation(internal.salesFollowUps.due, { followUpId: first._id });
    await flush(s.t);
    expect(reminders(s)).toEqual([]);
    expect((await s.opportunity(opportunity._id)).card.nextAction).toMatchObject({ by: "owner" });
  });

  it("sends a person's own words for one waiting reminder, checked first, with no AI, and the next reminder goes back to the workflow's words", async () => {
    // AI writing is priced and paid for, so only the person's words keep AI out of this reminder.
    process.env.BILLING_RATE_CARD = "2026-12w";
    const s = await setup();
    billing.seed(s.companyId, { plan: "operate", grant: 50 });
    await s.enable();
    await s.publish({ ...HOMES, message: PERSONAL });
    mockWriter.answer = (input) => (input.part === "line" ? "This should never be used." : null);
    vi.setSystemTime(FRIDAY_4PM);
    await quoted(s);
    const [first] = await scheduled(s);
    const quote = async () => (await s.as.query(api.workflowsActivity.overview, { companyId: s.companyId })).workflows.find((row) => row.name === "quote_follow_up")!;
    // The page offers the published template to start from, without the AI line.
    expect((await quote()).running[0]).toMatchObject({ canSkip: true, wording: { edited: false, subject: PERSONAL.subject, body: "Hi {first_name}! Your {service} quote for {price} is open until {valid_until}. You can accept it here: {link}" } });

    // The words are checked like a published message: the link stays, and the price is never typed.
    const edit = (body: string | null) => s.as.mutation(api.salesFollowUps.editWording, { companyId: s.companyId, followUpId: first._id, body });
    expect(await refusal(edit("Hi {first_name}, are you still interested?"))).toMatch(/must include \{link\}/);
    expect(await refusal(edit("Hi {first_name}, it's $180 here: {link}"))).toMatch(/Use \{price\}/);
    await edit("Hi {first_name}, I held Tuesday for you. Your {service} quote is here: {link}");
    expect((await quote()).running[0]).toMatchObject({ next: "Quote reminder 1 of 2. In a person's own words.", wording: { edited: true, editedBy: expect.any(String) } });
    // An Office member can't change it.
    const office = await addMember(s.t, s.as, s.companyId, "office-o", "office");
    expect(await refusal(office.mutation(api.salesFollowUps.editWording, { companyId: s.companyId, followUpId: first._id, body: null }))).toBeTruthy();

    // Monday: the person's words go, filled in from the quote; AI writes nothing and nothing is charged.
    vi.setSystemTime(MONDAY_9AM + 1000);
    await s.due(first._id);
    const [sent] = s.textsTo(PROSPECT.phone).slice(-1);
    expect(sent).toMatch(/^Hi there, I held Tuesday for you\. Your .+ quote is here: https?:\/\/\S+$/);
    expect(mockWriter.seen).toHaveLength(0);
    expect(await s.executions()).toEqual([]);

    // The next reminder is the workflow's again; once sent, words can't be changed.
    const [second] = await scheduled(s);
    expect(second.personWording).toBeUndefined();
    expect(await refusal(edit("Too late {link}"))).toMatch(/already been sent/);
  });

  it("skips one waiting reminder: the next one is planned under the same revision, and the last one can only be cancelled", async () => {
    const s = await setup();
    await s.enable();
    await s.publish(HOMES);
    vi.setSystemTime(FRIDAY_4PM);
    await quoted(s);
    const [first] = await scheduled(s);
    // A revision published now doesn't change the sequence being skipped through.
    await s.publish({ kinds: ["residential"], steps: [{ wait: 1, unit: "business_days" }] });

    vi.setSystemTime(FRIDAY_4PM + 60_000);
    const skipped = await s.as.mutation(api.salesFollowUps.skip, { companyId: s.companyId, followUpId: first._id });
    const rows = await s.followUps();
    expect(rows.find((row) => row._id === first._id)).toMatchObject({ status: "skipped", stopReason: "Skipped by a person." });
    const [second] = await scheduled(s);
    expect(second).toMatchObject({ attempt: 2, maxAttempts: 2, rule: { revision: 1 } });
    expect(skipped.nextDueAt).toBe(second.dueAt);
    // Monday's wake-up for the skipped one sends nothing.
    vi.setSystemTime(MONDAY_9AM + 1000);
    await s.due(first._id);
    expect(reminders(s)).toEqual([]);

    // The last reminder can't be skipped: there is nothing after it.
    expect(await refusal(s.as.mutation(api.salesFollowUps.skip, { companyId: s.companyId, followUpId: second._id }))).toMatch(/last reminder/);
    const page = (await s.as.query(api.workflowsActivity.overview, { companyId: s.companyId })).workflows.find((row) => row.name === "quote_follow_up")!;
    expect(page.running[0]).toMatchObject({ id: second._id, canSkip: false });
    vi.setSystemTime(second.dueAt + 1000);
    await s.due(second._id);
    expect(reminders(s)).toHaveLength(1);
    const events = (await s.t.run((ctx) => ctx.db.query("events").collect())).map((row) => row.type);
    expect(events).toContain("follow_up.skipped");
  });

  it("stops the pending reminder the moment the customer replies, and sends nothing on Monday", async () => {
    const s = await setup();
    await s.enable();
    await s.publish(HOMES);
    vi.setSystemTime(FRIDAY_4PM);
    await quoted(s);
    const [pending] = await scheduled(s);
    expect(pending.dueAt).toBe(MONDAY_9AM);

    // Saturday morning, a question about the quote.
    const replyAt = local("2027-03-06", 10, 12);
    vi.setSystemTime(replyAt);
    await s.text(PROSPECT.phone, "Does that include inside the fridge?", "evt-reply");
    await flush(s.t);

    // Monday 9 AM comes. The reminder planned before the reply does not go.
    vi.setSystemTime(MONDAY_9AM + 1000);
    await s.t.mutation(internal.salesFollowUps.due, { followUpId: pending._id });
    await flush(s.t);
    expect(reminders(s)).toHaveLength(0);
    const row = (await s.followUps()).find((followUp) => followUp._id === pending._id)!;
    expect(row.status).not.toBe("scheduled");
    expect(row.status).not.toBe("sent");
    expect(row.stopReason ?? "").toMatch(/replied|answer|conversation|Replaced/i);
    // The Test run tells the same story.
    const sim = simulated(HOMES, FRIDAY_4PM, [{ at: replyAt, kind: "reply" }]);
    expect(sim.outcome.kind).toBe("stopped");
    expect(sim.texts).toBe(0);
  });

  it("goes back to the Playbook for the next reminder when staff switch Workflows off, even mid-sequence", async () => {
    const s = await setup();
    await s.enable();
    await s.publish(HOMES);
    // The Playbook's Follow-ups say which quotes the published rule times, while Workflows are on.
    const playbook = async () => (await s.as.query(api.salesInquiries.playbook, { companyId: s.companyId })).quoteRule;
    expect(await playbook()).toEqual({ revision: 1, kinds: "homes", allKinds: false, steps: "The next business day, then 3 days later" });
    vi.setSystemTime(FRIDAY_4PM);
    await quoted(s);
    const [first] = await scheduled(s);

    // Switched off: the next reminder Sales plans follows the Playbook again, even for a sequence that began under the rule.
    await s.enable(false);
    vi.setSystemTime(MONDAY_9AM + 1000);
    await s.t.mutation(internal.salesFollowUps.due, { followUpId: first._id });
    await flush(s.t);
    const [second] = await scheduled(s);
    expect(second.rule).toBeUndefined();
    expect(await playbook()).toBeNull();
    expect(Math.abs(second.dueAt - (MONDAY_9AM + 72 * 3_600_000))).toBeLessThan(60_000);
  });

  it("sends the owner's own words, keeps a sequence on the words it started with, and goes back to Sales' words when Workflows are switched off", async () => {
    const s = await setup();
    await s.enable();
    await s.publish({ ...HOMES, message: OWN_WORDS });
    vi.setSystemTime(FRIDAY_4PM);
    await quoted(s);
    const [first] = await scheduled(s);
    expect(first.rule).toEqual({ revision: 1, steps: HOMES.steps, message: OWN_WORDS });

    // Revision 2 goes back to Sales' standard words: the quote already being followed up keeps the owner's.
    await s.publish(HOMES);
    expect((await s.view()).live.settings.message).toEqual({ mode: "standard" });
    vi.setSystemTime(MONDAY_9AM + 1000);
    await s.due(first._id);
    // The prospect texted without a name, so the greeting uses the fallback.
    const [sent] = s.textsTo(PROSPECT.phone).slice(-1);
    expect(sent).toMatch(/^Hi there, your .+ quote for \$[\d,.]+ is open until [A-Z][a-z]{2} \d{1,2}: https?:\/\/\S+ Reply here with any questions\.$/);
    expect(sent).not.toMatch(/[{}]/);
    // The Test run showed the same words, with the link as "[secure link]".
    const sim = simulated({ ...HOMES, message: OWN_WORDS }, FRIDAY_4PM);
    expect(sim.trace.find((entry) => entry.step === "remind")!.message!.body).toMatch(/^Hi Maria, your Standard clean quote for \$180\.00 is open until [A-Z][a-z]{2} \d{1,2}: \[secure link\] Reply here with any questions\.$/);

    // Switched off: the next reminder goes in Sales' own words at once, though its sequence was pinned.
    const [second] = await scheduled(s);
    expect(second.rule).toMatchObject({ revision: 1, message: OWN_WORDS });
    await s.enable(false);
    vi.setSystemTime(second.dueAt + 1000);
    await s.due(second._id);
    expect(s.textsTo(PROSPECT.phone).slice(-1)[0]).toMatch(REMINDER);
  });

  it("has AI write one checked sentence of a personalized reminder, from no personal details, and charges it once", async () => {
    process.env.SALES_MODEL = "mock";
    // The production card with the owner's price for it: 1 credit per reminder AI writes.
    process.env.BILLING_RATE_CARD = "2026-12w";
    const s = await setup();
    billing.seed(s.companyId, { plan: "operate", grant: 50 });
    await s.enable();
    expect((await s.view()).message.ai).toEqual({ ready: true, credits: 1, why: null });
    await s.publish({ ...HOMES, message: PERSONAL });
    // The Test run showed a labeled example and called no writer.
    expect(mockWriter.seen).toHaveLength(0);
    mockWriter.answer = (input) => (input.part === "line" ? "If anything about the visit has changed, just reply and I'll adjust it." : null);
    vi.setSystemTime(FRIDAY_4PM);
    await quoted(s);
    const [first] = await scheduled(s);
    vi.setSystemTime(MONDAY_9AM + 1000);
    await s.due(first._id);

    // The writer saw the service and the owner's words: no name, number, price, date or link.
    expect(mockWriter.seen).toHaveLength(1);
    const asked = JSON.stringify(mockWriter.seen[0]);
    expect(asked).toContain("Service: ");
    expect(asked).toContain("reply with any question");
    expect(asked).not.toMatch(/Maria|5550107070|\$\d|\/c\//);
    const [sent] = s.textsTo(PROSPECT.phone).slice(-1);
    expect(sent).toMatch(/^Hi there! Your .+ quote for \$[\d,.]+ is open until [A-Z][a-z]{2} \d{1,2}\. If anything about the visit has changed, just reply and I'll adjust it\. You can accept it here: https?:\/\/\S+$/);
    expect((await s.executions()).map((row) => [row.state, row.completedUnits, row.rateCardVersion, row.credits])).toEqual([["completed", 1, "2026-12w", 1]]);
  });

  it("does not use or charge AI's words that fail the checks: the reminder goes without the line, and says why", async () => {
    process.env.SALES_MODEL = "mock";
    const s = await setup();
    billing.seed(s.companyId, { plan: "operate", grant: 50 });
    await s.enable();
    await s.publish({ ...HOMES, message: PERSONAL });
    mockWriter.answer = () => "Book by Friday and get 10% off!";
    vi.setSystemTime(FRIDAY_4PM);
    await quoted(s);
    const [first] = await scheduled(s);
    vi.setSystemTime(MONDAY_9AM + 1000);
    await s.due(first._id);
    const [sent] = s.textsTo(PROSPECT.phone).slice(-1);
    expect(sent).toMatch(/is open until [A-Z][a-z]{2} \d{1,2}\. You can accept it here: https?:\/\/\S+$/);
    expect(sent).not.toMatch(/10%|off/);
    expect((await s.executions()).every((row) => row.state !== "completed")).toBe(true);
    const reminder = (await s.actions()).find((row) => row.followUpId === first._id)!;
    expect(JSON.stringify(reminder.evidence)).toMatch(/10%.*It goes without the personal line/);
  });

  it("sends the reminder without AI's line while AI writing has no approved price, and says so before publishing", async () => {
    process.env.SALES_MODEL = "mock";
    process.env.BILLING_RATE_CARD = "2026-11d";
    const s = await setup();
    await s.enable();
    const { version } = await s.as.mutation(api.workflowsSales.saveDraft, { companyId: s.companyId, settings: { ...HOMES, message: PERSONAL }, expectedVersion: null });
    const view = await s.view();
    expect(view.message.ai).toMatchObject({ ready: false, why: expect.stringMatching(/no approved credit price/) });
    expect(view.notes.join(" ")).toMatch(/no approved credit price yet.*Until it can, the reminder goes without the line/);
    const run = await s.as.mutation(api.workflowsSales.testRun, { companyId: s.companyId, draftVersion: version });
    const quiet = run.runs.find((row) => row.scenario === "dana_no_reply")!;
    expect(quiet.aiWrites).toBe(2);
    expect(quiet.trace.find((entry) => entry.step === "remind")!.message!.fixture).toEqual({ part: "line", text: "If your plans have changed, just reply and I can adjust it." });
    await s.as.mutation(api.workflowsSales.publish, { companyId: s.companyId, draftVersion: version });
    mockWriter.answer = () => "This should never be asked for.";
    vi.setSystemTime(FRIDAY_4PM);
    await quoted(s);
    const [first] = await scheduled(s);
    vi.setSystemTime(MONDAY_9AM + 1000);
    await s.due(first._id);
    expect(s.textsTo(PROSPECT.phone).slice(-1)[0]).toMatch(/\. You can accept it here: https?:\/\/\S+$/);
    expect(mockWriter.seen).toHaveLength(0);
    expect(await s.executions()).toHaveLength(0);
  });

  it("previews the words with a real customer's open quote, sending nothing", async () => {
    const s = await setup();
    vi.setSystemTime(FRIDAY_4PM);
    const opportunity = await quoted(s);
    const before = s.textsTo(PROSPECT.phone).length;
    const view = await s.view();
    expect(view.previewable).toEqual([{ id: opportunity._id, label: `${PROSPECT.phone} · by text` }]);
    const preview = await s.as.query(api.workflowsSales.reminderPreview, { companyId: s.companyId, opportunityId: opportunity._id, message: OWN_WORDS });
    // They texted without a name: the preview says what the greeting uses instead.
    expect(preview).toMatchObject({ to: PROSPECT.phone, channel: "sms", subject: null, missing: [{ token: "{first_name}", label: "Customer first name", used: "there" }], note: null });
    expect(preview!.body).toMatch(/^Hi there, your .+ quote for \$[\d,.]+ is open until [A-Z][a-z]{2} \d{1,2}: \[secure link\] Reply here with any questions\.$/);
    // Words that don't pass the checks show Sales' standard words, and say why.
    const broken = await s.as.query(api.workflowsSales.reminderPreview, { companyId: s.companyId, opportunityId: opportunity._id, message: { mode: "exact", subject: "Quote", body: "Your quote is $150." } });
    expect(broken!.note).toMatch(/Use \{price\} instead of typing a price|must include \{link\}/);
    expect(broken!.body).toMatch(REMINDER);
    expect(s.textsTo(PROSPECT.phone)).toHaveLength(before);
  });
});

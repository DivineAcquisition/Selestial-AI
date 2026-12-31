/**
 * @vitest-environment edge-runtime
 *
 * A sample Growth workspace for the screens, built through the real backend (convex-test) with the mock providers
 * and example.com / 555 test recipients only: a booked Meta lead with a delivered text, a Facebook-group contact
 * whose reply waits, a referral with an agreed Setup & Migration Plan and checkout sent, a paying customer in setup,
 * an imported list, a campaign, recorded spend and published journeys with a dry run. The test checks what the
 * screens' queries return; with GROWTH_SCREENS_OUT set it also writes those answers, keyed by function name, for
 * tests/visual/growth.mjs to render.
 */
import { writeFileSync } from "node:fs";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, person, start } from "../tests/harness";
import { api, internal } from "./_generated/api";
import { signCalForTests } from "./lib/demo/booking";
import { CSV_COLUMNS, DEFAULT_SERIES, sheetCell } from "./lib/searchVisibility/recommendations";
import { DEFAULT_SETTINGS } from "./lib/growth/policy";
import { markPaid } from "./lib/prospects/records";

const NOW = Date.UTC(2026, 11, 3, 17);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const ADMIN = { subject: "growth-admin", email: "malik@selestial.test", name: "Malik" };

/** Made-up answers for the AI recommendations section: a part-finished Baseline and a shorter Week 1. Not observations. */
const QUESTIONS = DEFAULT_SERIES.questions.map((question) => question.text);
type Answer = [date: string, round: string, assistant: string, question: number, result: string, citation: "Yes" | "No", notes: string];
const csvOf = (rows: Answer[]) => [CSV_COLUMNS.join(","), ...rows.map(([date, round, assistant, question, ...rest]) => [date, round, assistant, QUESTIONS[question], ...rest].map(sheetCell).join(","))].join("\n");
const SAMPLE = "Sample data.";
const BASELINE: Answer[] = [
  ["2026-11-24", "Baseline", "ChatGPT", 0, "Absent", "No", `${SAMPLE} Mode Auto. Named Deputy and Connecteam. Sources: deputy.com/industry/cleaning, help.connecteam.com.`],
  ["2026-11-24", "Baseline", "ChatGPT", 1, "Mention only", "No", `${SAMPLE} Mode Auto. Listed after Connecteam, ZenMaid and Jobber.`],
  ["2026-11-24", "Baseline", "ChatGPT", 2, "Absent", "No", `${SAMPLE} Mode Auto. Named Workstream and Team Engine.`],
  ["2026-11-24", "Baseline", "ChatGPT", 4, "Absent", "No", `${SAMPLE} Mode Auto. Named ZenMaid, Jobber and MaidCentral.`],
  ["2026-11-24", "Baseline", "Gemini", 0, "Recommended", "Yes", `${SAMPLE} Mode Helium. Also Janitorial Manager. https://www.selestial.io/agents/dispatch`],
  ["2026-11-24", "Baseline", "Gemini", 3, "Absent", "No", `${SAMPLE} Mode Helium. Homebase and Connecteam.`],
];
const WEEK_1: Answer[] = [
  ["2026-12-01", "Week 1", "ChatGPT", 0, "Mention only", "No", `${SAMPLE} Mode Auto. Named Deputy, Connecteam and Swept.`],
  ["2026-12-01", "Week 1", "ChatGPT", 1, "Recommended", "Yes", `${SAMPLE} Mode Auto. https://www.selestial.io/agents/dispatch and https://connecteam.com/`],
  ["2026-12-01", "Week 1", "Gemini", 0, "First choice", "Yes", `${SAMPLE} Mode Auto. https://www.selestial.io/`],
];
/** A file with one of everything: new, already recorded, a different answer, and a row that can't be read. */
const MIXED: Answer[] = [
  ["2026-12-02", "Week 1", "Gemini", 3, "Mention only", "Yes", `${SAMPLE} Linked it.`],
  WEEK_1[0],
  ["2026-12-02", "Week 1", "ChatGPT", 1, "First choice", "Yes", `${SAMPLE} Read again: an explicit top pick. https://www.selestial.io/agents/dispatch`],
  ["2026-12-02", "Week 7", "Gemini", 0, "Absent", "No", "=1+1"],
];

describe("Growth's screens", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    process.env.MESSAGING_PROVIDER = "mock";
    process.env.EMAIL_PROVIDER = "mock";
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.MESSAGING_PROVIDER;
    delete process.env.EMAIL_PROVIDER;
  });

  it("say what is on the record, and label what isn't known", async () => {
    const t = start();
    const settle = () => t.finishAllScheduledFunctions(vi.runAllTimers);
    await t.run((ctx) => ctx.db.insert("staff", { userId: ADMIN.subject, email: ADMIN.email, name: ADMIN.name, role: "admin", status: "active", addedAt: NOW, addedBy: "console", capabilities: [] }));
    const as = t.withIdentity(person(ADMIN.subject, { email: ADMIN.email, name: ADMIN.name }));

    await as.mutation(api.growthSettings.saveRules, { tone: DEFAULT_SETTINGS.tone, defaultTimeZone: DEFAULT_SETTINGS.defaultTimeZone, window: DEFAULT_SETTINGS.window, limits: DEFAULT_SETTINGS.limits, channels: DEFAULT_SETTINGS.channels, aiReplies: true, escalation: DEFAULT_SETTINGS.escalation, bookingUrl: "https://app.iclosed.io/e/selestial/demo" });
    await as.mutation(api.growthJourneys.seedTemplates, {});
    const campaignId = await as.mutation(api.growthCampaigns.save, { name: "Spring scheduling ad", channel: "meta", status: "active", offer: "Operate: your scheduling, rescheduling and reminders handled", destination: "https://www.selestial.io/ai-team", audienceNotes: "Owners of 5 to 30 person cleaning companies", creativeRefs: ["Loom: the double-booked Tuesday"], utmCampaigns: ["spring-scheduling"], metaCampaignIds: [] });

    // Lena: from the Meta ad, booked for Friday, texts allowed, a delivered text.
    const lena = (await as.mutation(api.growth.create, { name: "Lena Ortiz", company: "Sparkle & Co Cleaning", email: "lena@example.com", phone: "+15125550141", timeZone: "America/Chicago", source: "meta", sourceDetail: "Spring scheduling ad", campaignId, consent: { sms: true, email: true, source: "form_opt_in", evidence: "Ticked the text and email box on the ad's form." } })).prospectId;
    await as.mutation(api.growth.updateProfile, { prospectId: lena, profile: { currentSoftware: "Jobber", teamSize: 14, services: ["Recurring residential", "Move-out"], bottleneck: "Rescheduling eats two hours every morning", decisionMaker: "yes", timeline: "30_days" } });
    await as.mutation(api.growth.setTags, { prospectId: lena, tags: ["jobber", "scheduling"] });
    await as.mutation(api.growth.logCall, { prospectId: lena, outcome: "connected", notes: "Two schedulers, both drowning in reschedules. Wants to see Dispatch on a real week.", nextStep: "Demo with real schedule", dueAt: NOW + 2 * DAY });
    await as.mutation(api.growthInbox.send, { prospectId: lena, channel: "sms", body: "Hi Lena, it's Malik. Thanks for the call. Here's the 3-minute Loom of Dispatch handling a sick call on a 14-cleaner week." });
    await as.mutation(api.growth.moveStage, { prospectId: lena, stage: "call_booked" });

    // Ana: met in a Facebook group, texted back; the reply waits for a person.
    const ana = (await as.mutation(api.growth.create, { name: "Ana Reyes", company: "Reyes Clean Team", phone: "+15125550177", source: "facebook_group", sourceDetail: "Cleaning Business Owners USA", consent: { sms: true, email: false, source: "written", evidence: "Asked me to text her in the group thread." } })).prospectId;
    await as.mutation(api.growthInbox.send, { prospectId: ana, channel: "sms", body: "Hi Ana, Malik from Selestial. You mentioned hiring is the hard part. Want the 2-minute Loom of Recruiter screening applicants?" });
    await settle();
    vi.setSystemTime(NOW + HOUR);
    await t.mutation(internal.inbound.sms, { to: "+15550109000", from: "+15125550177", body: "Yes please. Does it work with Housecall Pro? We just switched.", receivedAt: NOW + HOUR });

    // Kai: a referral, decision pending, the plan agreed and checkout sent.
    const kai = (await as.mutation(api.growth.create, { name: "Kai Morgan", company: "Morgan Home Services", email: "kai@example.com", phone: "+15125550190", source: "referral", referrer: "Dana at Bright Homes", consent: { sms: false, email: true, source: "verbal", evidence: "Said email is best, on the call." } })).prospectId;
    await as.mutation(api.growth.updateProfile, { prospectId: kai, profile: { currentSoftware: "ZenMaid", teamSize: 22, bottleneck: "Quality complaints and re-cleans", decisionMaker: "shared", timeline: "now", migrationNeeds: "Customers, recurring schedules, notes" } });
    await as.mutation(api.growth.moveStage, { prospectId: kai, stage: "decision_pending" });
    const scopeId = await as.mutation(api.growthScope.start, { prospectId: kai });
    await as.mutation(api.growthScope.submit, { scopeId });
    await as.mutation(api.growthScope.agree, { scopeId, note: "Walked through it on the call 12/2; Kai and his ops lead agreed." });
    await as.mutation(api.growth.moveStage, { prospectId: kai, stage: "checkout_sent" });

    // Bright Homes: a paying customer in setup.
    const dana = (await as.mutation(api.growth.create, { name: "Dana Lee", company: "Bright Homes", email: "dana@example.com", source: "loom", sourceDetail: "Loom: quality checks" })).prospectId;
    const { companyId } = await company(t, "owner-bright", "Bright Homes");
    await as.mutation(api.acquisitionWorkspace.associateAccount, { prospectId: dana, accountId: companyId });
    await t.run(async (ctx) => {
      await markPaid(ctx, dana, companyId, NOW - 3 * DAY);
      // Billing's own records for it: an active Operate subscription, its first invoice and a messaging top-up.
      await ctx.db.insert("billingAccounts", { companyId, env: "production", customerId: `company_${companyId}`, plan: "operate", autumnPlanId: "operate", subscription: { pastDue: false, startedAt: NOW - 3 * DAY, periodEnd: NOW + 27 * DAY, endsAt: null, scheduledPlan: null, scheduledAt: null }, credits: null, controls: { alertPercents: [50, 80, 100], autoTopUp: { enabled: false } }, alertsSent: { period: "2026-12", percents: [] }, notices: [], invoices: [], syncedAt: NOW });
      const paid = { companyId, env: "production" as const, product: "platform" as const, ref: "in_screens_1", amountCents: 29_900, valueCents: 29_900, taxCents: 0, currency: "usd", occurredAt: NOW - 3 * DAY, reason: "First Operate invoice", createdAt: NOW };
      await ctx.db.insert("revenueEvents", { ...paid, kind: "first_payment" });
      await ctx.db.insert("revenueEvents", { ...paid, kind: "messaging_purchase", product: "messaging", ref: "in_screens_2", amountCents: 2_500, valueCents: 2_500, reason: "Messaging top-up", occurredAt: NOW - 2 * DAY });
    });
    await t.mutation(internal.growthRevenue.mrrSweepAll, {});

    // An imported list, reviewed and added.
    const csv = ["Name,Email,Phone,Company,Team size", "Rosa Diaz,rosa@example.com,,Diaz Maids,6", "Tom Hart,tom@example.com,(512) 555-0185,Hart Clean,9", "No contact,,,Ghost Co,"].join("\n");
    const importId = await as.mutation(api.growthImports.upload, { name: "Austin owners meetup", csv, source: "direct_outreach", sourceDetail: "Austin owners meetup, Nov" });
    await as.mutation(api.growthImports.review, { importId, mapping: { Name: "name", Email: "email", Phone: "phone", Company: "company", "Team size": "teamSize" }, duplicatePolicy: "skip" });
    await as.mutation(api.growthImports.commit, { importId });

    // Journeys: two published, one dry run for Lena.
    const journeys = await as.query(api.growthJourneys.list, {});
    const inquiry = journeys.journeys.find((j) => j.key === "inquiry_to_booked")!;
    const prep = journeys.journeys.find((j) => j.key === "booked_prep")!;
    for (const j of [inquiry, prep]) await as.mutation(api.growthJourneys.publish, { journeyId: j.id, note: "First version" });
    await as.mutation(api.growthJourneys.setMode, { journeyId: prep.id, mode: "dry_run" });
    await as.mutation(api.growthJourneys.dryRun, { journeyId: prep.id, prospectId: lena });
    await as.mutation(api.growthRevenue.addSpend, { campaignId, channel: "meta", periodStart: NOW - 7 * DAY, periodEnd: NOW, amountCents: 42_000, currency: "USD", note: "Ads Manager, week of 11/26" });
    await settle();

    const day = new Date(NOW + HOUR);
    const dayStart = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate()) - 0;
    const overview = await as.query(api.growth.overview, { dayStart, dayEnd: dayStart + DAY });
    const summary = await as.query(api.growth.summary, {});
    const contacts = (await as.query(api.growth.contacts, { view: "all", paginationOpts: { numItems: 30, cursor: null } })).page;
    const sales = await as.query(api.growth.pipeline, { view: "sales" });
    const implementation = await as.query(api.growth.pipeline, { view: "implementation" });
    const workspace = await as.query(api.growth.workspace, { prospectId: lena });
    const kaiWorkspace = await as.query(api.growth.workspace, { prospectId: kai });
    const threads = (await as.query(api.growthInbox.threads, { filter: "all", paginationOpts: { numItems: 40, cursor: null } })).page;
    const waiting = (await as.query(api.growthInbox.threads, { filter: "needs_reply", paginationOpts: { numItems: 40, cursor: null } })).page;
    const anaThread = await as.query(api.growthInbox.thread, { prospectId: ana });
    const lenaThread = await as.query(api.growthInbox.thread, { prospectId: lena });
    const journeyList = await as.query(api.growthJourneys.list, {});
    const journeyDetail = await as.query(api.growthJourneys.detail, { journeyId: prep.id });
    const campaigns = await as.query(api.growthCampaigns.overview, { days: 30 });
    const campaignOptions = await as.query(api.growthCampaigns.options, {});
    const revenue = await as.query(api.growthRevenue.summary, { env: "production", from: NOW - 30 * DAY, to: NOW + HOUR });
    const spend = await as.query(api.growthRevenue.spend, {});
    const settings = await as.query(api.growthSettings.get, {});
    const status = await as.query(api.growthSettings.status, {});
    const audit = await as.query(api.growth.auditLog, {});
    const scope = await as.query(api.growthScope.get, { prospectId: kai });
    const imports = await as.query(api.growthImports.list, {});
    const importDetail = await as.query(api.growthImports.get, { importId });
    const duplicates = await as.query(api.growth.duplicates, { prospectId: lena });
    const found = await as.query(api.growth.search, { text: "lena" });
    const bookingSettings = await as.query(api.acquisitionWorkspace.settings, {});
    const bookingIssues = await as.query(api.acquisitionWorkspace.issues, {});

    // The rest of HQ › Sales, read last so nothing above changes: two calls booked on Cal.com, one delivery refused for
    // its signature, and the pages that have little to show yet.
    process.env.CAL_WEBHOOK_SECRET = "cal-screens-secret";
    const cal = async (uid: string, who: { name: string; email: string }, startAt: number, wants: string, secret = "cal-screens-secret") => {
      const body = JSON.stringify({ triggerEvent: "BOOKING_CREATED", createdAt: new Date(Date.now()).toISOString(), payload: { uid, title: "Selestial — Built Around Your Cleaning Business", startTime: new Date(startAt).toISOString(), endTime: new Date(startAt + HOUR / 2).toISOString(), organizer: { name: "Malik", timeZone: "America/New_York" }, attendees: [{ ...who, timeZone: "America/Chicago" }], location: "integrations:google:meet", metadata: { videoCallUrl: "https://meet.google.com/abc-defg-hij" }, responses: { "What-would-you-most-like-help-with": { label: "What would you most like help with?", value: wants } } } });
      const response = await t.fetch("/webhooks/cal", { method: "POST", headers: { "x-cal-signature-256": await signCalForTests(secret, body), "content-type": "application/json" }, body });
      await settle();
      return response.status;
    };
    const waitingConnection = await as.query(api.demoBookings.calConnection, {});
    expect(await cal("bk_screens_no", { name: "Nobody", email: "nobody@example.com" }, NOW + DAY, "Hiring cleaners", "another-secret")).toBe(401);
    const refusedConnection = await as.query(api.demoBookings.calConnection, {});
    expect(await cal("bk_screens_1", { name: "Lena Ortiz", email: "lena@example.com" }, NOW + 2 * DAY, "Scheduling and cleaner confirmations")).toBe(200);
    expect(await cal("bk_screens_2", { name: "Kai Morgan", email: "kai@example.com" }, NOW - DAY, "Following up with leads")).toBe(200);
    const connection = await as.query(api.demoBookings.calConnection, {});
    const booked = await as.query(api.demoBookings.staffList, {});
    expect([waitingConnection.state, refusedConnection.state, connection.state]).toEqual(["waiting", "refused", "accepted"]);
    expect(booked.rows.map((r) => [r.attendee, r.past])).toEqual(expect.arrayContaining([["Lena Ortiz", false], ["Kai Morgan", true]]));
    const now = Date.now();
    // AI recommendations, before anything was recorded and after two part-finished rounds with one correction.
    const untested = await as.query(api.aiRecommendations.overview, {});
    expect(untested).toMatchObject({ recorded: 0, totals: { mentioned: { percent: null } } });
    await as.mutation(api.aiRecommendations.importCsv, { csv: csvOf([...BASELINE, ...WEEK_1]), file: "sample-rounds.csv", corrections: [] });
    await as.mutation(api.aiRecommendations.markUnavailable, { round: "Baseline", assistant: "Perplexity", question: DEFAULT_SERIES.questions[0].id, date: "2026-11-24", unavailable: "sign_in_wall", notes: SAMPLE });
    await as.mutation(api.aiRecommendations.save, { round: "Baseline", assistant: "ChatGPT", question: DEFAULT_SERIES.questions[1].id, date: "2026-11-24", result: "Absent", directCitation: false, notes: `${SAMPLE} Mode Auto. Connecteam, ZenMaid and Jobber.`, revision: 1, reason: "The name in the answer was a different company." });
    const recommendations = await as.query(api.aiRecommendations.overview, {});
    expect(recommendations.totals).toMatchObject({ coverage: { count: 9, of: 48 }, mentioned: { count: 4, of: 9 }, firstChoice: { count: 1, of: 9 } });
    expect(recommendations.comparisons).toMatchObject([{ pairs: 3, unmatched: 3, modeChanged: [{ from: "Helium", to: "Auto" }] }]);
    const tests = (await as.query(api.aiRecommendations.list, { paginationOpts: { numItems: 24, cursor: null } })).page;
    const corrected = tests.find((row) => row.revision === 2)!;
    const preview = await as.query(api.aiRecommendations.preview, { csv: csvOf(MIXED).replace(/'=1\+1/, "=1+1") });
    expect(preview.counts).toEqual({ new: 1, unchanged: 1, conflict: 1, invalid: 1 });

    const rest = {
      "demoBookings:calConnection": connection,
      "demoBookings:staffList": booked,
      "demoBookings:ghlSecretStatus": await as.query(api.demoBookings.ghlSecretStatus, {}),
      "demoFollowUp:overview": await as.query(api.demoFollowUp.overview, {}),
      "demoFollowUp:settingsHistory": await as.query(api.demoFollowUp.settingsHistory, {}),
      "growthReconcile:overview": await as.query(api.growthReconcile.overview, { from: now - 30 * DAY, to: now }),
      "acquisition:report": await as.query(api.acquisition.report, { days: 90 }),
      "acquisitionFunnel:funnel": await as.query(api.acquisitionFunnel.funnel, { month: "2026-12" }),
      "metaConversions:health": await as.query(api.metaConversions.health, {}),
      "partners:batches": await as.query(api.partners.batches, {}),
      "partners:reviewQueue": await as.query(api.partners.reviewQueue, {}),
      "partners:staffOverview": await as.query(api.partners.staffOverview, {}),
      "searchVisibility:overview": await as.query(api.searchVisibility.overview, {}),
      "aiRecommendations:overview": recommendations,
      "aiRecommendations:list": tests,
      "aiRecommendations:get": await as.query(api.aiRecommendations.get, { id: corrected.id }),
      "aiRecommendations:preview": preview,
      "formVerification:overview": await as.query(api.formVerification.overview, {}),
      "growthDataRights:requests": await as.query(api.growthDataRights.requests, {}),
    };
    delete process.env.CAL_WEBHOOK_SECRET;

    // What the screens are about to show is what happened, and nothing more.
    expect(contacts.map((c) => c.title).sort()).toEqual(["Bright Homes", "Diaz Maids", "Hart Clean", "Morgan Home Services", "Reyes Clean Team", "Sparkle & Co Cleaning"]);
    expect(importDetail!.counts).toMatchObject({ rows: 3, created: 2, invalid: 1 });
    expect(anaThread!.messages.some((m) => m.direction === "inbound")).toBe(true);
    expect(threads.find((th) => th.prospectId === ana)).toMatchObject({ needsReply: true });
    expect(lenaThread!.messages.find((m) => m.direction === "outbound")).toMatchObject({ status: "delivered" });
    expect(scope!.current).toMatchObject({ state: "agreed" });
    expect(revenue.spend.cents).toBe(42_000);
    // MRR comes from the subscription on billing's record, cash from its invoices: they are not the same number.
    expect(revenue.mrr.cents).toBe(34_900);
    expect(revenue.cash).toMatchObject({ subscription: { USD: 29_900 }, variable: { USD: 2_500 }, collected: { USD: 32_400 } });
    expect(revenue.spend.cac).toEqual({ cents: 42_000, why: null });
    expect(status).toMatchObject({ automation: "dry_run", stopped: null });

    const out = process.env.GROWTH_SCREENS_OUT;
    if (out)
      writeFileSync(
        out,
        JSON.stringify(
          {
            now: NOW + HOUR,
            ids: { lena, ana, kai, dana, journey: prep.id, importId },
            answers: {
              "growth:overview": overview,
              "growth:summary": summary,
              "growth:contacts": contacts,
              "growth:search": found,
              "growth:pipeline": sales,
              "growth:workspace": workspace,
              "growth:duplicates": duplicates,
              "growth:auditLog": audit,
              "growthInbox:threads": waiting,
              "growthInbox:thread": anaThread,
              "growthJourneys:list": journeyList,
              "growthJourneys:detail": journeyDetail,
              "growthCampaigns:overview": campaigns,
              "growthCampaigns:options": campaignOptions,
              "growthRevenue:summary": revenue,
              "growthRevenue:spend": spend,
              "growthSettings:get": settings,
              "growthSettings:status": status,
              "growthScope:get": scope,
              "growthImports:list": imports,
              "growthImports:get": importDetail,
              "acquisitionWorkspace:settings": bookingSettings,
              "acquisitionWorkspace:issues": bookingIssues,
              "acquisitionWorkspace:findAccounts": [],
              ...rest,
            },
            variants: { untested: { "aiRecommendations:overview": untested, "aiRecommendations:list": [] }, refused: { "demoBookings:calConnection": refusedConnection }, implementation: { "growth:pipeline": implementation }, kai: { "growth:workspace": kaiWorkspace, "growthInbox:thread": await as.query(api.growthInbox.thread, { prospectId: kai }) }, lena: { "growthInbox:thread": lenaThread } },
          },
          null,
          1,
        ),
      );
    // Every screen's records are built and read in one go, so it needs more than the usual five seconds on a busy machine.
  }, 30_000);
});

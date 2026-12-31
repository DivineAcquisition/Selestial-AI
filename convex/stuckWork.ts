/**
 * Work whose job died. A scheduled action runs once: when it throws, loses its last write or its machine stops, nothing runs
 * it again, and the record it was working on would say "sending" or "turning off" for good. Every ten minutes this looks for
 * such records and either asks again or tells a person. The rules, for every kind:
 *
 *   - Asked again only as the same request: the same key at the provider, or its own record is read first. Never a second
 *     charge, cancellation, refund or post.
 *   - A choice someone has since replaced is not carried out.
 *   - Something old is never acted on by itself. It is closed, says so, and a person decides. A charge is old within hours.
 *   - Nothing happens while a restored backup is being checked (convex/restoration.ts).
 *
 * Each pass reads a bounded number of rows and gives each one a step of its own, so one bad row never holds up the others.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx } from "./_generated/server";
import { planRequestReplaced, UNKNOWN_RETRY } from "./billing";
import { JOB_QUIET_MS, lookAgain } from "./singleSignOn";
import { continuePurchase, RETRY as CARD_RETRY, UNVERIFIED_WORDS } from "./billingCardCheck";
import { noticeInApp } from "./lib/activation/notices";
import { carryOn } from "./jobberActions";
import { accountFor, billingState } from "./lib/billing/access";
import { logged } from "./lib/foundingPartners/grants";
import { recordTarget, settle, SPENDS } from "./lib/marketing/execution";
import { restoredAt } from "./lib/operations/restored";
import { literals } from "./lib/statuses";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** Longer than any wait a healthy job leaves between two writes. */
const QUIET = 20 * MINUTE;
const AT_ONCE = 50;

const PASSES = ["contracts", "ads", "posts", "topUps", "purchases", "cardChecks", "taxForms", "texts", "leads", "topUpsOn", "offers", "jobber", "notices", "invitations", "photos", "quo", "replies", "marketing", "drafting", "receipts", "deletions", "requests", "briefs", "looks", "demos", "readings", "starts", "teammates", "files", "websites", "domains", "signOns"] as const;
const passValidator = literals(PASSES);
type Pass = (typeof PASSES)[number];

/** How long ago, for deciding what is old. What waited in a restored backup may have been done since the backup, so it is old whatever its age. */
const ago = (now: number, at: number, restored: number) => (at <= restored ? Number.POSITIVE_INFINITY : now - at);

export const sweep = internalMutation({
  args: {},
  handler: async (ctx): Promise<null> => {
    if ((await restoredAt(ctx)) === null) return null;
    for (const pass of PASSES) await ctx.scheduler.runAfter(0, internal.stuckWork.look, { pass });
    return null;
  },
});

export const look = internalMutation({
  args: { pass: passValidator },
  handler: async (ctx, args): Promise<number> => {
    const found = await FIND[args.pass](ctx, Date.now());
    for (const id of found) await ctx.scheduler.runAfter(0, internal.stuckWork.one, { pass: args.pass, id });
    return found.length;
  },
});

/** One row, read again: whatever moved since it was found is left alone. */
export const one = internalMutation({
  args: { pass: passValidator, id: v.string() },
  handler: async (ctx, args): Promise<null> => {
    const restored = await restoredAt(ctx);
    if (restored !== null) await MOVE[args.pass](ctx, args.id, Date.now(), restored);
    return null;
  },
});

const FIND: Record<Pass, (ctx: MutationCtx, now: number) => Promise<string[]>> = {
  contracts: async (ctx, now) => {
    const waiting = await ctx.db.query("enterpriseContracts").withIndex("by_state_cancel", (q) => q.eq("state", "ended").eq("cancelState", "waiting").lt("updatedAt", now - QUIET)).take(AT_ONCE);
    // Ended before this was kept. Each is looked at once.
    const unknown = await ctx.db.query("enterpriseContracts").withIndex("by_state_cancel", (q) => q.eq("state", "ended").eq("cancelState", undefined)).take(AT_ONCE);
    return [...waiting, ...unknown].map((row) => row._id);
  },
  ads: async (ctx, now) => {
    const queued = await ctx.db.query("marketingActions").withIndex("by_state_run", (q) => q.eq("state", "queued")).take(200);
    return queued.filter((row) => row.updatedAt < now - QUIET).slice(0, AT_ONCE).map((row) => row._id);
  },
  posts: async (ctx, now) => {
    const running = await ctx.db.query("marketingActions").withIndex("by_state_run", (q) => q.eq("state", "running")).take(200);
    return running.filter((row) => row.kind === "publish_post" && row.updatedAt < now - QUIET).slice(0, AT_ONCE).map((row) => row._id);
  },
  topUps: async (ctx, now) => {
    const rows = await ctx.db.query("billingAccounts").withIndex("by_turning_off", (q) => q.gt("messagingControls.autoTopUp.turningOffAt", 0).lte("messagingControls.autoTopUp.turningOffAt", now - TURNING_OFF)).take(AT_ONCE);
    return rows.map((row) => row._id);
  },
  purchases: (ctx, now) => intentsAt(ctx, "submitting", now),
  cardChecks: (ctx, now) => intentsAt(ctx, "checking_card", now),
  taxForms: async (ctx, now) => (await ctx.db.query("taxDocuments").withIndex("by_status_updated", (q) => q.eq("status", "preparing").lt("updatedAt", now - QUIET)).take(AT_ONCE)).map((row) => row._id),
  texts: async (ctx, now) => (await ctx.db.query("providerReceipts").withIndex("by_waiting", (q) => q.gt("waiting.lookAt", 0).lte("waiting.lookAt", now)).take(AT_ONCE)).map((row) => row._id),
  leads: async (ctx, now) => (await ctx.db.query("googleLeads").withIndex("by_filing", (q) => q.gt("filing.lookAt", 0).lte("filing.lookAt", now)).take(AT_ONCE)).map((row) => row._id),
  topUpsOn: async (ctx, now) => ids(await ctx.db.query("billingAccounts").withIndex("by_turning_on", (q) => q.gt("messagingControls.autoTopUp.turningOnAt", 0).lte("messagingControls.autoTopUp.turningOnAt", now - QUIET)).take(AT_ONCE)),
  offers: async (ctx, now) => ids(await ctx.db.query("enterpriseContracts").withIndex("by_state_cancel", (q) => q.eq("state", "creating").eq("cancelState", undefined).lt("updatedAt", now - QUIET)).take(AT_ONCE)),
  jobber: async (ctx, now) => {
    const at = (status: "queued" | "sending" | "unconfirmed") => ctx.db.query("jobberActions").withIndex("by_status_updated", (q) => q.eq("status", status).lt("updatedAt", now - QUIET)).take(200);
    // A follow-up whose message is written waits with the message, which has its own checks.
    return ids([...(await at("queued")), ...(await at("sending")), ...(await at("unconfirmed"))].filter((row) => !row.messageId).slice(0, AT_ONCE));
  },
  notices: async (ctx, now) => {
    const at = (status: "queued" | "sending") => ctx.db.query("platformMessages").withIndex("by_status_queued", (q) => q.eq("status", status).lt("queuedAt", now - QUIET)).take(200);
    return ids([...(await at("queued")), ...(await at("sending"))].filter((row) => noticeAt(row) < now - QUIET).slice(0, AT_ONCE));
  },
  invitations: async (ctx, now) => ids(await ctx.db.query("foundingPartnerGrants").withIndex("by_delivery", (q) => q.eq("delivery.state", "queued").lt("delivery.at", now - QUIET)).take(AT_ONCE)),
  photos: async (ctx, now) => ids(await ctx.db.query("inboxMedia").withIndex("by_state_at", (q) => q.eq("state", "fetching").lt("at", now - QUIET)).take(AT_ONCE)),
  quo: async (ctx, now) => ids(await ctx.db.query("quoConnections").withIndex("by_webhook_due", (q) => q.gt("webhookDue", 0).lt("webhookDue", now - QUIET)).take(AT_ONCE)),
  replies: async (ctx, now) => {
    const at = (state: "queued" | "working") => ctx.db.query("growthAiRuns").withIndex("by_state", (q) => q.eq("state", state).lt("createdAt", now - QUIET)).take(AT_ONCE);
    return ids([...(await at("queued")), ...(await at("working"))]);
  },
  marketing: async (ctx, now) => {
    const at = (state: "queued" | "running") => ctx.db.query("marketingRuns").withIndex("by_state_queued", (q) => q.eq("state", state).lt("queuedAt", now - QUIET)).take(200);
    return ids([...(await at("queued")), ...(await at("running"))].filter((row) => marketingStopped(row, now)).slice(0, AT_ONCE));
  },
  drafting: async (ctx, now) => ids(await ctx.db.query("knowledgeExtractions").withIndex("by_drafting", (q) => q.eq("drafting", true).lt("updatedAt", now - QUIET)).take(AT_ONCE)),
  receipts: async (ctx, now) => ids(await ctx.db.query("expenseReceipts").withIndex("by_reading", (q) => q.eq("reading.state", "pending").lt("createdAt", now - QUIET)).take(AT_ONCE)),
  deletions: async (ctx, now) => ids((await ctx.db.query("companyDeletions").withIndex("by_status", (q) => q.eq("status", "running")).take(200)).filter((row) => deletionStopped(row, now))),
  requests: async (ctx, now) => ids((await ctx.db.query("trustRequests").withIndex("by_notify", (q) => q.eq("notify.state", "pending").lt("receivedAt", now - QUIET)).take(200)).filter((row) => (row.notify.lastAt ?? 0) < now - QUIET).slice(0, AT_ONCE)),
  briefs: async (ctx, now) => {
    const at = (state: "queued" | "running") => ctx.db.query("researchBriefs").withIndex("by_state", (q) => q.eq("state", state).lt("createdAt", now - QUIET)).take(AT_ONCE);
    return ids([...(await at("queued")), ...(await at("running"))]);
  },
  looks: async (ctx, now) => {
    const at = (state: "queued" | "running") => ctx.db.query("publicResearchRuns").withIndex("by_state", (q) => q.eq("state", state).lt("createdAt", now - QUIET)).take(AT_ONCE);
    return ids([...(await at("queued")), ...(await at("running"))]);
  },
  demos: async (ctx, now) => ids((await ctx.db.query("demoResearch").withIndex("by_at", (q) => q.gt("at", now - 7 * DAY).lt("at", now - QUIET)).take(200)).filter((row) => row.state === "queued" || row.state === "running")),
  starts: startsFailed,
  teammates: async (ctx, now) => ids(await ctx.db.query("invitations").withIndex("by_delivery", (q) => q.eq("delivery.state", "queued").lt("delivery.at", now - QUIET)).take(AT_ONCE)),
  files: async (ctx, now) => ids(await ctx.db.query("migrationFiles").withIndex("by_status_created", (q) => q.eq("status", "reading").lt("createdAt", now - QUIET)).take(AT_ONCE)),
  websites: async (ctx, now) => {
    const at = (status: "queued" | "reading") => ctx.db.query("websiteReads").withIndex("by_status_started", (q) => q.eq("status", status).lt("startedAt", now - QUIET)).take(AT_ONCE);
    return ids([...(await at("queued")), ...(await at("reading"))]);
  },
  signOns: async (ctx, now) => ids(await ctx.db.query("ssoConnections").withIndex("by_job", (q) => q.gt("job.at", 0).lt("job.at", now - JOB_QUIET_MS)).take(AT_ONCE)),
  domains: async (ctx, now) => ids((await ctx.db.query("emailDomains").withIndex("by_status", (q) => q.eq("status", "creating")).take(200)).filter((row) => row.updatedAt < now - ADDING_DOMAIN).slice(0, AT_ONCE)),
  readings: async (ctx, now) => ids(await ctx.db.query("replyReadings").withIndex("by_status_received", (q) => q.eq("status", "reading").lt("receivedAt", now - QUIET)).take(AT_ONCE)),
};

const ids = (rows: { _id: string }[]): string[] => rows.map((row) => row._id);

async function intentsAt(ctx: MutationCtx, stage: "submitting" | "checking_card", now: number): Promise<string[]> {
  const state = billingState();
  if (!state.connected) return [];
  const rows = await ctx.db.query("billingIntents").withIndex("by_env_stage", (q) => q.eq("env", state.env).eq("stage", stage).lt("updatedAt", now - QUIET)).take(AT_ONCE);
  return rows.map((row) => row._id);
}

const MOVE: Record<Pass, (ctx: MutationCtx, id: string, now: number, restored: number) => Promise<void>> = { contracts: contract, ads: adStep, posts: post, topUps: topUpOff, purchases: purchase, cardChecks: cardCheck, taxForms: taxForm, texts: text, leads: lead, topUpsOn: topUpOn, offers: offer, jobber: jobberAction, notices: notice, invitations: invitation, photos: photo, quo: quoWebhook, replies: growthReply, marketing: marketingRun, drafting: knowledgeDraft, receipts: receiptReading, deletions: deletion, requests: requestEmail, briefs: brief, looks: publicLook, demos: demoLook, readings: cleanerReading, starts: agentStart, teammates: teammateInvitation, files: importFile, websites: websiteRead, domains: sendingDomain, signOns: (ctx, id, now) => lookAgain(ctx, id as Id<"ssoConnections">, now) };

// ── An ended Enterprise contract Autumn may still be billing (convex/enterprise.ts) ─────────────

async function contract(ctx: MutationCtx, id: string, now: number, restored: number) {
  const row = await ctx.db.get(id as Id<"enterpriseContracts">);
  if (!row || row.state !== "ended") return;
  if (row.cancelState === undefined) {
    const answered = row.history.some((entry) => entry.action === "cancelled_in_autumn") ? "done" : row.history.some((entry) => entry.action === "cancel_failed") ? "staff" : null;
    const needed = row.activatedAt !== undefined && row.autumnPlanId !== undefined && row.endReason !== "subscription_ended" && row.endReason !== "replaced";
    if (answered || !needed) return void (await ctx.db.patch(row._id, { cancelState: answered ?? "none" }));
  } else if (row.cancelState !== "waiting" || row.updatedAt >= now - QUIET) return;
  if (ago(now, row.endedAt ?? row.updatedAt, restored) > DAY)
    return void (await ctx.db.patch(row._id, { cancelState: "staff", problem: "Nothing confirms that Autumn ended this subscription. Access has ended here. Check it in Autumn, and cancel it there if it is still running.", updatedAt: now }));
  await ctx.db.patch(row._id, { cancelState: "waiting", updatedAt: now });
  await ctx.scheduler.runAfter(0, internal.enterprise.cancelInAutumn, { contractId: row._id });
}

// ── A step for Meta or a post that no worker picked up (convex/marketingExecution.ts) ────────────

/** An approved post or a start that waited longer than this was for another moment. */
const POST_IN_TIME = 3 * HOUR;
const SPEND_IN_TIME = HOUR;

async function adStep(ctx: MutationCtx, id: string, now: number, restored: number) {
  const step = await ctx.db.get(id as Id<"marketingActions">);
  if (!step || step.state !== "queued" || step.updatedAt >= now - QUIET) return;
  const waited = ago(now, step.updatedAt, restored);
  const campaign = step.campaignId ? await ctx.db.get(step.campaignId) : null;
  // A Google step waits in Google's own queue, which looks after it (convex/googleWork.ts).
  if (step.kind !== "publish_post" && !step.metaPlan && campaign?.execution?.platform !== "meta") return;
  if (step.kind === "publish_post" && waited > POST_IN_TIME) return settle(ctx, step, "failed", "Selestial didn't publish this in time, and nothing was posted. Publish it again if you still want it.");
  if (SPENDS.includes(step.kind) && waited > SPEND_IN_TIME) return settle(ctx, step, "cancelled", "Selestial didn't get to this in time, so nothing was changed. Ask for it again if you still want it.");
  if (waited > DAY) {
    const ex = campaign?.execution;
    if (step.kind === "pause" && campaign && ex) {
      await ctx.db.patch(campaign._id, { execution: { ...ex, pauseWantedAt: undefined, pauseCause: undefined, pauseWhy: undefined, pauseToldAt: undefined } });
      if (ex.state === "active") await noticeInApp(ctx, { companyId: step.companyId, kind: "needs_information", agent: "marketing", headline: `Check whether "${campaign.name}" should be off`, summary: "Selestial was asked to pause it and the request never reached Meta, so it may still be spending. Pause it from its Launch page, or in Meta Ads Manager.", target: { table: "marketingCampaigns", id: campaign._id, label: campaign.name, href: `/app/agents/marketing/campaigns/${campaign._id}` }, key: `pause_lost:${step._id}` });
    }
    if (step.kind === "create_paused" && campaign && ex?.state === "creating") await ctx.db.patch(campaign._id, { execution: { ...ex, state: "failed", updatedAt: now }, updatedAt: now });
    return settle(ctx, step, "failed", step.kind === "pause" ? "The request never reached Meta. Check that the campaign is off." : "Selestial didn't get to this in time. Nothing is on. Try again if you still want it.");
  }
  await ctx.scheduler.runAfter(0, internal.marketingExecution.dispatch, { actionId: step._id });
}

/** A post whose worker went quiet: it may be on the page. The platform is looked at before anything is posted again. */
async function post(ctx: MutationCtx, id: string, now: number, restored: number) {
  const step = await ctx.db.get(id as Id<"marketingActions">);
  if (!step || step.state !== "running" || step.kind !== "publish_post" || step.updatedAt >= now - QUIET) return;
  const item = step.contentItemId ? await ctx.db.get(step.contentItemId) : null;
  const heard = new Set((item?.publishing?.results ?? []).filter((row) => row.at >= step.createdAt).map((row) => row.target));
  // Google Business Profile is posted by Google's own queue, which reports back by itself.
  const silent = (step.targets ?? []).filter((target) => target !== "google_business" && !heard.has(target));
  const inTime = ago(now, step.updatedAt, restored) <= POST_IN_TIME;
  for (const target of silent) await recordTarget(ctx, (await ctx.db.get(step._id))!, target, { state: inTime ? "uncertain" : "failed", problem: inTime ? "Selestial stopped before it heard back. It looks for the post first." : "Selestial stopped before it heard back. Check the page before posting it again." });
}

// ── Turning automatic messaging top-up off (convex/messagingFunds.ts) ───────────────────────────

/** Its own tries take 81 minutes. */
const TURNING_OFF = 2 * HOUR;
/** Past its own last wait, so one more unanswered try ends it and the Owner is told it is still on. */
const LAST_TRY = 99;

async function topUpOff(ctx: MutationCtx, id: string, now: number, restored: number) {
  const account = await ctx.db.get(id as Id<"billingAccounts">);
  const since = account?.messagingControls?.autoTopUp.turningOffAt;
  const state = billingState();
  if (!account || since === undefined || since > now - TURNING_OFF || !state.connected || account.env !== state.env) return;
  if (ago(now, since, restored) > DAY) return void (await ctx.runMutation(internal.messagingFunds.autoTopUpStillOn, { companyId: account.companyId, version: since, attempt: LAST_TRY, refused: true }));
  await ctx.scheduler.runAfter(0, internal.messagingFunds.applyAutoTopUp, { companyId: account.companyId, version: since, attempt: LAST_TRY });
}

// ── A purchase or a plan change on its way to billing (convex/billing.ts runIntent) ──────────────

/**
 * Anything that charges is sent again only soon after it was asked for: a card charged hours after "Buy" is a surprise, and
 * billing forgets a request's key after 24 hours, when the same request would be a second charge. Both are counted, since each
 * try writes the row again.
 */
const CHARGE_AGAIN = HOUR;
const CHARGE_AT_ALL = 6 * HOUR;

async function purchase(ctx: MutationCtx, id: string, now: number, restored: number) {
  const intent = await ctx.db.get(id as Id<"billingIntents">);
  if (!intent || intent.stage !== "submitting" || intent.updatedAt >= now - QUIET) return;
  const fail = (problem: string) => ctx.runMutation(internal.billing.intentAnswered, { intentId: intent._id, stage: "failed", problem });
  // A page nobody is waiting for any more.
  if (intent.kind === "portal" || intent.kind === "payment_method") return void (await fail("That page didn’t open. Try again."));
  const tries = intent.attempts ?? 0;
  if (intent.kind === "cancel" || intent.kind === "uncancel") {
    const account = await accountFor(ctx, intent.companyId, intent.env);
    const ending = !!account?.subscription.endsAt;
    // Billing's own record already says so.
    if (intent.kind === "cancel" ? !account?.plan || ending : !ending && !account?.subscription.scheduledPlan) return void (await ctx.runMutation(internal.billing.intentAnswered, { intentId: intent._id, stage: "done" }));
    if (await planRequestReplaced(ctx, intent)) return void (await fail("You made another change to your plan after this one, so this one wasn’t sent."));
    if (ago(now, intent.createdAt, restored) <= DAY && tries < UNKNOWN_RETRY.length) {
      await ctx.db.patch(intent._id, { attempts: tries + 1, updatedAt: now });
      return void (await ctx.scheduler.runAfter(0, internal.billing.runIntent, { intentId: intent._id }));
    }
  } else if (ago(now, intent.updatedAt, restored) <= CHARGE_AGAIN && now - intent.createdAt <= CHARGE_AT_ALL) {
    // The same purchase again, as after any lost answer.
    if (await ctx.runMutation(internal.billing.intentUnknown, { intentId: intent._id })) return;
    return lostPurchase(ctx, intent, now);
  }
  // Nothing more is sent. It ends as billing's own lost answers do: not known, so nothing it reserved is given back, the Owner
  // isn't told that nothing was charged, and another automatic purchase waits.
  await ctx.db.patch(intent._id, { attempts: Math.max(tries, UNKNOWN_RETRY.length) });
  await ctx.runMutation(internal.billing.intentUnknown, { intentId: intent._id });
  await lostPurchase(ctx, intent, now);
}

/** What else follows a purchase that ended unconfirmed. */
async function lostPurchase(ctx: MutationCtx, intent: Doc<"billingIntents">, now: number) {
  if (intent.kind === "messaging_top_up") await ctx.runMutation(internal.messagingFunds.purchaseAnswered, { intentId: intent._id, paid: false, problem: "We couldn’t confirm whether this went through. Check your invoices on the Billing tab before trying again." });
  if (intent.offer !== "founding_partner") return;
  // The link isn't given back while the plan may have started: staff look, and revoke it to invite again if it didn't.
  const grant = (await ctx.db.query("foundingPartnerGrants").withIndex("by_company", (q) => q.eq("companyId", intent.companyId)).take(5)).find((row) => row.intentId === intent._id && row.state === "activating");
  if (grant) await ctx.db.patch(grant._id, { log: logged(grant, now, "Billing never confirmed the activation. Look in Autumn: if the plan isn't there, revoke this and invite them again."), updatedAt: now });
}

/** The $1.00 check before a plan starts, stopped part way: read again with its own key, or the plan isn't started. */
async function cardCheck(ctx: MutationCtx, id: string, now: number, restored: number) {
  const intent = await ctx.db.get(id as Id<"billingIntents">);
  if (!intent || intent.stage !== "checking_card" || intent.updatedAt >= now - QUIET) return;
  const refuse = () => ctx.runMutation(internal.billing.intentAnswered, { intentId: intent._id, stage: "failed", problem: UNVERIFIED_WORDS });
  const check = intent.cardCheckId ? await ctx.db.get(intent.cardCheckId) : null;
  // A plan is not started, or charged for, hours after someone pressed the button.
  if (!check || ago(now, check.createdAt, restored) > CHARGE_AT_ALL) return void (await refuse());
  if (check.status === "authenticating") {
    if (now > (check.authExpiresAt ?? check.updatedAt) + QUIET) await ctx.scheduler.runAfter(0, internal.billingCardCheck.authenticationEnded, { checkId: check._id });
    return;
  }
  if (check.status !== "pending" && check.status !== "releasing") return continuePurchase(ctx, check, check.status);
  if (now > check.updatedAt + (CARD_RETRY[check.attempts - 1] ?? 0) + QUIET) await ctx.scheduler.runAfter(0, internal.billingCardCheck.run, { checkId: check._id });
}

// ── A worker's certified tax form whose document was never made (convex/cleanerOnboarding.ts) ────

/** Nothing leaves Selestial: the same certified answers are made into the document again. After two hours the office has "Try again". */
async function taxForm(ctx: MutationCtx, id: string, now: number) {
  const doc = await ctx.db.get(id as Id<"taxDocuments">);
  if (!doc || doc.status !== "preparing" || doc.updatedAt >= now - QUIET) return;
  if (now - doc.updatedAt > 2 * HOUR) return void (await ctx.runMutation(internal.cleanerOnboarding.taxPrepared, { docId: doc._id, problem: "The document was never finished. Try again." }));
  await ctx.scheduler.runAfter(0, internal.cleanerOnboarding.prepareTaxDocument, { docId: doc._id });
}

// ── A text or a Google lead that was taken in and never handled (convex/inbound.ts, convex/googleAds.ts) ─────

/** How often one is tried again before a person gets it, and the wait after a try, under one sweep. Moving it on lets newer ones have their turn. */
const LOOKS = 3;
const LOOK_AGAIN = 5 * MINUTE;

function looked<W extends { lookAt?: number; tries?: number }>(waiting: W, now: number): W {
  const tries = waiting.tries ?? 0;
  return { ...waiting, lookAt: tries < LOOKS ? now + LOOK_AGAIN : undefined, tries: tries + 1 };
}

/** Within the hour it is handled as if it had just come. Later an answer from an agent would be a surprise, so a person reads it. */
async function text(ctx: MutationCtx, id: string, now: number, restored: number) {
  const receipt = await ctx.db.get(id as Id<"providerReceipts">);
  if (!receipt?.waiting?.lookAt || receipt.waiting.lookAt > now) return;
  const waiting = looked(receipt.waiting, now);
  await ctx.db.patch(receipt._id, { waiting });
  if (waiting.lookAt === undefined) return void (await ctx.scheduler.runAfter(0, internal.inbound.telnyxUnhandled, { receiptId: receipt._id }));
  await ctx.scheduler.runAfter(0, internal.inbound.telnyxWaiting, { receiptId: receipt._id, late: ago(now, waiting.since, restored) > HOUR });
}

/** A lead is filed however late it is found. After a day Sales doesn't write first: a person decides. */
async function lead(ctx: MutationCtx, id: string, now: number, restored: number) {
  const row = await ctx.db.get(id as Id<"googleLeads">);
  if (!row?.filing?.lookAt || row.filing.lookAt > now) return;
  const filing = looked(row.filing, now);
  await ctx.db.patch(row._id, { filing });
  if (filing.lookAt === undefined) return void (await ctx.scheduler.runAfter(0, internal.googleAds.leadUnfiled, { leadId: row._id }));
  await ctx.scheduler.runAfter(0, internal.googleAds.fileKept, { leadId: row._id, late: ago(now, filing.since, restored) > DAY });
}

// ── The rest: carried on while that is still what the person wants, and closed with a reason after ─────────────

/** A few hours is still the same errand. What waited in a restored backup never is (`ago`). */
const SAME_ERRAND = 3 * HOUR;

/** The Owner's choice to top up. The setting is sent again, never a charge; later it is turned off in Autumn too and they choose again. */
async function topUpOn(ctx: MutationCtx, id: string, now: number, restored: number) {
  const account = await ctx.db.get(id as Id<"billingAccounts">);
  const since = account?.messagingControls?.autoTopUp.turningOnAt;
  if (!account || since === undefined || since > now - QUIET || !billingState().connected) return;
  if (ago(now, since, restored) > SAME_ERRAND) await ctx.scheduler.runAfter(0, internal.messagingFunds.autoTopUpNeverOn, { companyId: account.companyId, version: since });
  else await ctx.scheduler.runAfter(0, internal.messagingFunds.applyAutoTopUp, { companyId: account.companyId, version: now });
}

/** Making a contract's plan in Autumn is one request under one key, and nothing is charged by it. */
async function offer(ctx: MutationCtx, id: string, now: number, restored: number) {
  const row = await ctx.db.get(id as Id<"enterpriseContracts">);
  if (!row || row.state !== "creating" || row.updatedAt >= now - QUIET) return;
  if (ago(now, row.updatedAt, restored) > SAME_ERRAND) await ctx.runMutation(internal.enterprise.afterCreate, { contractId: row._id, ok: false, problem: "Making the plan never finished. Offer it again." });
  else await ctx.scheduler.runAfter(0, internal.enterprise.createInAutumn, { contractId: row._id });
}

async function jobberAction(ctx: MutationCtx, id: string, now: number, restored: number) {
  const row = await ctx.db.get(id as Id<"jobberActions">);
  if (row && row.updatedAt < now - QUIET && (row.leaseUntil ?? 0) <= now) await carryOn(ctx, row._id, ago(now, row.updatedAt, restored) <= SAME_ERRAND);
}

/** When one of Selestial's own texts was to go. One written before that was kept may have waited for someone's quiet hours, a day at most. */
const noticeAt = (row: Doc<"platformMessages">) => row.sendAt ?? row.queuedAt + DAY;

/** One never handed over goes now, or not at all once it is old news; a code never does. One that was handed over may have gone. */
async function notice(ctx: MutationCtx, id: string, now: number, restored: number) {
  const row = await ctx.db.get(id as Id<"platformMessages">);
  if (!row || (row.status !== "queued" && row.status !== "sending") || noticeAt(row) >= now - QUIET) return;
  const close = (problem: string, uncertain: boolean) => ctx.runMutation(internal.platformSms.settle, { id: row._id, provider: "none", result: { ok: false, retryable: false, problem, ...(uncertain ? { uncertain } : {}) } });
  if (row.status === "sending") return void (await close("The job sending it stopped, so it isn't known whether the text went. It was not sent again.", true));
  if (row.kind === "auth_code" || !row.body || ago(now, noticeAt(row), restored) > SAME_ERRAND) return void (await close("The job sending it stopped before it went. It was not sent.", false));
  await ctx.scheduler.runAfter(0, internal.platformSms.deliverNotice, { id: row._id });
}

/** The email service keeps a send's key for a day, so within half of one the same send can't arrive twice. */
async function invitation(ctx: MutationCtx, id: string, now: number, restored: number) {
  const row = await ctx.db.get(id as Id<"foundingPartnerGrants">);
  if (!row || row.delivery.state !== "queued" || row.delivery.at >= now - QUIET) return;
  const send = { grantId: row._id, sendNumber: row.delivery.sendNumber };
  if (ago(now, row.delivery.at, restored) <= 12 * HOUR) await ctx.scheduler.runAfter(0, internal.foundingPartners.deliver, send);
  else await ctx.runMutation(internal.foundingPartners.settleDelivery, { ...send, outcome: { kind: "failed", retryable: false, problem: "It never finished, so it isn't known whether the email went. Check the email service before sending again." } });
}

/** The email inviting someone to the company's team (convex/invitations.ts). The same send again, under the same key; the Owner is told when it is too late for that. */
async function teammateInvitation(ctx: MutationCtx, id: string, now: number, restored: number) {
  const row = await ctx.db.get(id as Id<"invitations">);
  if (!row || row.delivery.state !== "queued" || (row.delivery.at ?? 0) >= now - QUIET) return;
  const send = { invitationId: row._id, publicId: row.publicId };
  if (row.status === "pending" && row.expiresAt > now && ago(now, row.delivery.at ?? 0, restored) <= 12 * HOUR) return void (await ctx.scheduler.runAfter(0, internal.invitations.deliver, send));
  await ctx.runMutation(internal.invitations.settle, { ...send, attempt: 1, outcome: { kind: "failed", retryable: false, problem: "It never finished, so it isn't known whether the email went. Send it again." } });
}

/** A file brought into an import (convex/migration.ts). Reading it again adds no row twice. While it says "reading" it can't even be removed, so after an hour it ends. */
async function importFile(ctx: MutationCtx, id: string, now: number, restored: number) {
  const file = await ctx.db.get(id as Id<"migrationFiles">);
  if (!file || file.status !== "reading" || file.createdAt >= now - QUIET) return;
  if (file.storageId && ago(now, file.createdAt, restored) <= HOUR) return void (await ctx.scheduler.runAfter(0, internal.migration.readFile, { fileId: file._id }));
  await ctx.runMutation(internal.migration.fileFailed, { fileId: file._id, why: "Selestial couldn't finish reading this file. Remove it and upload it again. If it is large, split it into smaller files first." });
}

/** The company's website, read during setup (convex/setupWebsite.ts). Asking for the same site again only answered that it was already being read. */
async function websiteRead(ctx: MutationCtx, id: string, now: number) {
  const read = await ctx.db.get(id as Id<"websiteReads">);
  if (!read || (read.status !== "queued" && read.status !== "reading") || read.startedAt >= now - QUIET) return;
  await ctx.runMutation(internal.setupWebsite.finish, { readId: read._id, ok: false, problem: "Selestial didn't finish reading this website. Try again, or enter your details yourself.", findings: [], services: [], reader: "rules" });
}

/** Its own tries take 81 minutes. */
const ADDING_DOMAIN = 2 * HOUR;

/** An approved sending domain the email service never heard about (convex/emailDomains.ts). Asked once more; whatever it answers ends it. */
async function sendingDomain(ctx: MutationCtx, id: string, now: number, restored: number) {
  const row = await ctx.db.get(id as Id<"emailDomains">);
  if (!row || row.status !== "creating" || row.updatedAt >= now - ADDING_DOMAIN) return;
  if (ago(now, row.decidedAt ?? row.updatedAt, restored) > DAY) return void (await ctx.runMutation(internal.emailDomains.providerFailed, { domainId: row._id, problem: "Adding this domain never finished. Remove it and ask again, or contact Selestial support." }));
  await ctx.db.patch(row._id, { updatedAt: now });
  await ctx.scheduler.runAfter(0, internal.emailDomains.createAtProvider, { domainId: row._id, attempt: LAST_TRY });
}

async function photo(ctx: MutationCtx, id: string, now: number, restored: number) {
  const row = await ctx.db.get(id as Id<"inboxMedia">);
  if (!row || row.state !== "fetching" || row.at >= now - QUIET) return;
  if (ago(now, row.at, restored) <= SAME_ERRAND) await ctx.scheduler.runAfter(0, internal.inboxMedia.fetchInbound, { mediaId: row._id });
  else await ctx.runMutation(internal.inboxMedia.settle, { mediaId: row._id, outcome: { ok: false, reason: "The picture was never fetched. Ask them to send it again." } });
}

/** Quo is told which numbers to report on: the same words however often. Until it is, replies to them don't arrive, so it is tried for a day, and then the connection says so. */
async function quoWebhook(ctx: MutationCtx, id: string, now: number, restored: number) {
  const row = await ctx.db.get(id as Id<"quoConnections">);
  if (!row?.webhookDue || row.webhookDue >= now - QUIET) return;
  if (row.status !== "disconnected" && ago(now, row.webhookDue, restored) <= DAY) return void (await ctx.scheduler.runAfter(0, internal.quo.askWebhook, { connectionId: row._id, due: row.webhookDue }));
  await ctx.db.patch(row._id, { webhookDue: undefined });
  await ctx.runMutation(internal.quo.recordProblem, { connectionId: row._id, failure: { kind: "webhook", words: "Selestial never finished telling Quo which numbers to report on, so replies may not arrive. Check the connection again." } });
}

/** Someone who wrote to Selestial about buying it. Within the hour the reply is written again; nothing was sent. Later a person answers. */
async function growthReply(ctx: MutationCtx, id: string, now: number, restored: number) {
  const run = await ctx.db.get(id as Id<"growthAiRuns">);
  if (!run || (run.state !== "queued" && run.state !== "working") || run.createdAt >= now - QUIET) return;
  if (ago(now, run.createdAt, restored) <= HOUR) return void (await ctx.scheduler.runAfter(0, internal.growthAi.assess, { runId: run._id }));
  const source = run.sourceMessageId ? await ctx.db.get(run.sourceMessageId) : null;
  const why = "The AI never finished, so a person answers";
  await ctx.runMutation(internal.growthAi.finish, { runId: run._id, decision: run.trigger === "staff_draft" ? "draft" : "escalate", channel: source?.channel === "email" ? "email" : "sms", escalation: why, rules: [], references: [], error: "It stopped part way" });
}

/** The last moment a run moved. Keyword ideas wait for Google, which may take hours. */
function marketingStopped(run: Doc<"marketingRuns">, now: number): boolean {
  if (run.state !== "queued" && run.state !== "running") return false;
  const moved = Math.max(run.queuedAt, run.startedAt ?? 0, ...run.steps.map((step) => step.at));
  return moved < now - (run.key.startsWith("keyword_ideas:") ? DAY : QUIET);
}

/** Nothing it made was kept, so nothing is charged, and the person starts it again if they still want it. */
async function marketingRun(ctx: MutationCtx, id: string, now: number) {
  const run = await ctx.db.get(id as Id<"marketingRuns">);
  if (run && marketingStopped(run, now)) await ctx.runMutation(internal.marketingWork.endRun, { runId: run._id, reason: "It stopped part way, and nothing was charged. Start it again." });
}

async function knowledgeDraft(ctx: MutationCtx, id: string, now: number) {
  const row = await ctx.db.get(id as Id<"knowledgeExtractions">);
  if (row?.drafting && row.updatedAt < now - QUIET) await ctx.runMutation(internal.knowledgeSources.organizeEnded, { extractionId: row._id, note: "Drafting stopped part way, and nothing was charged. Try again." });
}

async function receiptReading(ctx: MutationCtx, id: string, now: number, restored: number) {
  const row = await ctx.db.get(id as Id<"expenseReceipts">);
  if (!row || row.reading.state !== "pending" || row.createdAt >= now - QUIET) return;
  if (ago(now, row.createdAt, restored) <= SAME_ERRAND) await ctx.scheduler.runAfter(0, internal.expenseReading.read, { receiptId: row._id });
  else await ctx.runMutation(internal.expenseReading.done, { receiptId: row._id, state: "failed", note: "The receipt was never read. The file is kept: enter the details yourself." });
}

const deletionStopped = (row: Doc<"companyDeletions">, now: number) => row.status === "running" && (row.leaseUntil ?? 0) <= now && (row.lastProgressAt ?? row.startedAt ?? now) < now - QUIET;

/** Staff started it and nobody stopped it, so it goes on from its last step. After a restore it is theirs to start again. */
async function deletion(ctx: MutationCtx, id: string, now: number, restored: number) {
  const row = await ctx.db.get(id as Id<"companyDeletions">);
  if (row && deletionStopped(row, now) && (row.lastProgressAt ?? row.startedAt ?? 0) > restored) await ctx.scheduler.runAfter(0, internal.companyDeletion.run, { deletionId: row._id });
}

/** The email to Selestial's own inbox about a privacy or security request: one key for every try. The request itself is in the queue. */
async function requestEmail(ctx: MutationCtx, id: string, now: number, restored: number) {
  const row = await ctx.db.get(id as Id<"trustRequests">);
  if (!row || row.notify.state !== "pending" || Math.max(row.receivedAt, row.notify.lastAt ?? 0) >= now - QUIET) return;
  const attempt = row.notify.attempts + 1;
  if (ago(now, row.receivedAt, restored) <= 12 * HOUR) await ctx.scheduler.runAfter(0, internal.requests.notify, { requestId: row._id, attempt });
  else await ctx.runMutation(internal.requests.settleNotify, { requestId: row._id, attempt, outcome: { kind: "failed", retryable: false, problem: "The email never went. The request is in the queue." } });
}

async function brief(ctx: MutationCtx, id: string, now: number) {
  const row = await ctx.db.get(id as Id<"researchBriefs">);
  if (row && (row.state === "queued" || row.state === "running") && row.createdAt < now - QUIET) await ctx.runMutation(internal.servicesResearch.endWithout, { briefId: row._id, reason: "The search stopped part way, and nothing was charged.", failed: true });
}

async function publicLook(ctx: MutationCtx, id: string, now: number) {
  const row = await ctx.db.get(id as Id<"publicResearchRuns">);
  if (row && (row.state === "queued" || row.state === "running") && row.createdAt < now - QUIET) await ctx.runMutation(internal.grokResearch.mark, { researchId: row._id, state: "failed", why: "The research stopped part way. Nothing was charged." });
}

/** Research before a demo is a help, never needed: without it the demo goes ahead as planned. */
async function demoLook(ctx: MutationCtx, id: string, now: number) {
  const row = await ctx.db.get(id as Id<"demoResearch">);
  if (row && (row.state === "queued" || row.state === "running") && row.at < now - QUIET) await ctx.db.patch(row._id, { state: "nothing", fallback: "It stopped part way", finishedAt: now });
}

/** A cleaner's text nobody finished reading. The person's to-do says so: they have the words already. */
async function cleanerReading(ctx: MutationCtx, id: string, now: number) {
  const row = await ctx.db.get(id as Id<"replyReadings">);
  if (row && row.status === "reading" && row.receivedAt < now - QUIET) await ctx.runMutation(internal.dispatchReplies.decide, { readingId: row._id, options: [], answer: { intent: "other", ref: null, etaMinutes: null, clear: false, reason: "the reading never finished", reader: "none" } });
}

// ── An agent's run whose start failed (convex/agents/triggers/after.ts) ─────────────────────────

const START = "agents/triggers/after:start";
/** Tries in all. Failing this often has operations told already (lib/operations/detectors.ts, scheduled_functions). */
const STARTS = 3;
const JOBS_READ = 1000;

/**
 * An event with no run proves nothing: the agent may be off, or a person may have the work. So this reads Convex's own record of
 * jobs for the start itself, and only one whose every try failed. The last minute is left out: jobs are still being added to it.
 */
async function startsFailed(ctx: MutationCtx, now: number): Promise<string[]> {
  const jobs = await ctx.db.system.query("_scheduled_functions").withIndex("by_creation_time", (q) => q.gt("_creationTime", now - SAME_ERRAND).lt("_creationTime", now - MINUTE)).order("desc").take(JOBS_READ);
  const tries = new Map<string, number>();
  for (const job of jobs) {
    if (job.name.replace(".js:", ":") !== START) continue;
    const { eventId } = job.args[0] as { eventId: string };
    tries.set(eventId, (tries.get(eventId) ?? 0) + (job.state.kind === "failed" ? 1 : STARTS));
  }
  return [...tries].filter(([, failed]) => failed < STARTS).map(([eventId]) => eventId).slice(0, AT_ONCE);
}

/** Its run is keyed by the event, so starting it twice makes one. */
async function agentStart(ctx: MutationCtx, id: string, now: number, restored: number) {
  const event = await ctx.db.get(id as Id<"events">);
  if (event && ago(now, event._creationTime, restored) <= SAME_ERRAND) await ctx.scheduler.runAfter(0, internal.agents.triggers.after.start, { eventId: event._id });
}

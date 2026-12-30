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
import { continuePurchase, RETRY as CARD_RETRY, UNVERIFIED_WORDS } from "./billingCardCheck";
import { noticeInApp } from "./lib/activation/notices";
import { accountFor, billingState } from "./lib/billing/access";
import { logged } from "./lib/foundingPartners/grants";
import { recordTarget, settle, SPENDS } from "./lib/marketing/execution";
import { restoredAt } from "./lib/operations/restored";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** Longer than any wait a healthy job leaves between two writes. */
const QUIET = 20 * MINUTE;
const AT_ONCE = 50;

const PASSES = ["contracts", "ads", "posts", "topUps", "purchases", "cardChecks", "taxForms", "texts", "leads"] as const;
const passValidator = v.union(v.literal("contracts"), v.literal("ads"), v.literal("posts"), v.literal("topUps"), v.literal("purchases"), v.literal("cardChecks"), v.literal("taxForms"), v.literal("texts"), v.literal("leads"));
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
};

async function intentsAt(ctx: MutationCtx, stage: "submitting" | "checking_card", now: number): Promise<string[]> {
  const state = billingState();
  if (!state.connected) return [];
  const rows = await ctx.db.query("billingIntents").withIndex("by_env_stage", (q) => q.eq("env", state.env).eq("stage", stage).lt("updatedAt", now - QUIET)).take(AT_ONCE);
  return rows.map((row) => row._id);
}

const MOVE: Record<Pass, (ctx: MutationCtx, id: string, now: number, restored: number) => Promise<void>> = { contracts: contract, ads: adStep, posts: post, topUps: topUpOff, purchases: purchase, cardChecks: cardCheck, taxForms: taxForm, texts: text, leads: lead };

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
